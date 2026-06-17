const WebSocket = require('ws');
const EventEmitter = require('events');

class WebSocketServer extends EventEmitter {
  constructor(port, options = {}) {
    super();
    this.port = port;
    this.server = null;
    this.clients = new Set();
    this.clientInfo = new WeakMap();
    this.vesselCache = new Map();
    this.broadcastInterval = null;
    this.broadcastMs = options.broadcastMs || 500;
    this.pingIntervalMs = options.pingIntervalMs || 15000;
    this.pingTimeoutMs = options.pingTimeoutMs || 30000;
    this.vesselExpiryMs = options.vesselExpiryMs || 30 * 60 * 1000;
    this.cleanupIntervalMs = options.cleanupIntervalMs || 60000;
    this.pingInterval = null;
    this.cleanupInterval = null;
    this.stats = {
      totalConnections: 0,
      totalDisconnections: 0,
      pingTimeouts: 0
    };
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server = new WebSocket.Server({ port: this.port });

      this.server.on('connection', (ws, req) => {
        const clientId = req.socket.remoteAddress + ':' + req.socket.remotePort;
        console.log(`[WS] Client connected: ${clientId}`);

        this.clients.add(ws);
        this.stats.totalConnections++;

        this.clientInfo.set(ws, {
          id: clientId,
          connectedAt: Date.now(),
          lastPongAt: Date.now(),
          missedPings: 0
        });

        ws.on('pong', () => {
          const info = this.clientInfo.get(ws);
          if (info) {
            info.lastPongAt = Date.now();
            info.missedPings = 0;
          }
        });

        ws.on('message', (data) => {
          try {
            const msg = JSON.parse(data.toString());
            if (msg.type === 'pong') {
              const info = this.clientInfo.get(ws);
              if (info) {
                info.lastPongAt = Date.now();
                info.missedPings = 0;
              }
            } else {
              this.emit('message', msg, ws);
            }
          } catch (e) {
            console.error('[WS] Failed to parse message:', e.message);
          }
        });

        ws.on('close', () => {
          this.clients.delete(ws);
          this.stats.totalDisconnections++;
          console.log(`[WS] Client disconnected: ${clientId}. Total: ${this.clients.size}`);
        });

        ws.on('error', (err) => {
          console.error('[WS] WebSocket error:', err.message);
          this.clients.delete(ws);
        });

        const snapshot = this.getVesselSnapshot();
        ws.send(JSON.stringify({
          type: 'snapshot',
          vessels: snapshot,
          timestamp: Date.now(),
          serverTime: Date.now()
        }));
      });

      this.server.on('listening', () => {
        console.log(`[WS] WebSocket server listening on port ${this.port}`);
        this.startBroadcast();
        this.startHeartbeat();
        this.startCleanup();
        resolve();
      });

      this.server.on('error', (err) => {
        reject(err);
      });
    });
  }

  startHeartbeat() {
    if (this.pingInterval) return;

    this.pingInterval = setInterval(() => {
      const now = Date.now();

      for (const ws of this.clients) {
        if (ws.readyState !== WebSocket.OPEN) continue;

        const info = this.clientInfo.get(ws);
        if (!info) continue;

        if (now - info.lastPongAt > this.pingTimeoutMs) {
          this.stats.pingTimeouts++;
          console.log(`[WS] Ping timeout for client ${info.id}, terminating`);
          ws.terminate();
          this.clients.delete(ws);
          continue;
        }

        try {
          ws.ping();
        } catch (err) {
          console.error('[WS] Ping error:', err.message);
        }
      }
    }, this.pingIntervalMs);

    if (this.pingInterval.unref) {
      this.pingInterval.unref();
    }
  }

  stopHeartbeat() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  startCleanup() {
    if (this.cleanupInterval) return;

    this.cleanupInterval = setInterval(() => {
      this.cleanupExpiredVessels();
    }, this.cleanupIntervalMs);

    if (this.cleanupInterval.unref) {
      this.cleanupInterval.unref();
    }
  }

  stopCleanup() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
  }

  cleanupExpiredVessels() {
    const now = Date.now();
    let expiredCount = 0;

    for (const [mmsi, vessel] of this.vesselCache) {
      const lastUpdate = vessel._lastUpdate || 0;
      if (now - lastUpdate > this.vesselExpiryMs) {
        this.vesselCache.delete(mmsi);
        expiredCount++;
      }
    }

    if (expiredCount > 0) {
      console.log(`[WS] Cleaned up ${expiredCount} expired vessels from cache`);
    }
  }

  startBroadcast() {
    if (this.broadcastInterval) return;

    this.broadcastInterval = setInterval(() => {
      if (this.vesselCache.size > 0 && this.clients.size > 0) {
        const updates = this.getAndClearUpdates();
        if (updates.length > 0) {
          this.broadcast({
            type: 'updates',
            vessels: updates,
            timestamp: Date.now(),
            serverTime: Date.now()
          });
        }
      }
    }, this.broadcastMs);
  }

  stopBroadcast() {
    if (this.broadcastInterval) {
      clearInterval(this.broadcastInterval);
      this.broadcastInterval = null;
    }
  }

  updateVessel(data) {
    const existing = this.vesselCache.get(data.mmsi);
    const shouldUpdate = !existing || this.hasSignificantChange(existing, data);

    if (shouldUpdate) {
      this.vesselCache.set(data.mmsi, {
        ...data,
        _dirty: true,
        _lastUpdate: Date.now()
      });
    } else if (existing) {
      existing._lastUpdate = Date.now();
    }
  }

  hasSignificantChange(oldData, newData) {
    const posThreshold = 0.0001;
    const cogThreshold = 1;
    const sogThreshold = 0.5;

    const latDiff = Math.abs((oldData.latitude || 0) - (newData.latitude || 0));
    const lonDiff = Math.abs((oldData.longitude || 0) - (newData.longitude || 0));
    const cogDiff = Math.abs((oldData.cog || 0) - (newData.cog || 0));
    const sogDiff = Math.abs((oldData.sog || 0) - (newData.sog || 0));

    return latDiff > posThreshold || lonDiff > posThreshold ||
           cogDiff > cogThreshold || sogDiff > sogThreshold ||
           !oldData._lastUpdate || (Date.now() - oldData._lastUpdate > 10000);
  }

  getVesselSnapshot() {
    const snapshot = [];
    for (const [mmsi, data] of this.vesselCache) {
      snapshot.push(this.stripInternalFields(data));
    }
    return snapshot;
  }

  getAndClearUpdates() {
    const updates = [];
    for (const [mmsi, data] of this.vesselCache) {
      if (data._dirty) {
        updates.push(this.stripInternalFields(data));
        data._dirty = false;
      }
    }
    return updates;
  }

  stripInternalFields(data) {
    const { _dirty, _lastUpdate, ...clean } = data;
    return clean;
  }

  broadcast(message) {
    const data = JSON.stringify(message);
    for (const ws of this.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data, (err) => {
          if (err) {
            console.error('[WS] Broadcast error:', err.message);
          }
        });
      }
    }
  }

  sendTo(ws, message) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  stop() {
    return new Promise((resolve) => {
      this.stopBroadcast();
      this.stopHeartbeat();
      this.stopCleanup();

      if (this.server) {
        this.server.close(() => {
          for (const ws of this.clients) {
            ws.terminate();
          }
          this.clients.clear();
          console.log('[WS] Server stopped');
          resolve();
        });
      } else {
        resolve();
      }
    });
  }

  getClientCount() {
    return this.clients.size;
  }

  getVesselCount() {
    return this.vesselCache.size;
  }

  getStats() {
    return {
      ...this.stats,
      activeConnections: this.clients.size,
      cachedVessels: this.vesselCache.size
    };
  }
}

module.exports = WebSocketServer;
