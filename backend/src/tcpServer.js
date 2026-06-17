const net = require('net');
const EventEmitter = require('events');

class TCPServer extends EventEmitter {
  constructor(port, host = '0.0.0.0') {
    super();
    this.port = port;
    this.host = host;
    this.server = null;
    this.clients = new Map();
    this.bufferData = new Map();
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => {
        const clientId = `${socket.remoteAddress}:${socket.remotePort}`;
        console.log(`[TCP] Client connected: ${clientId}`);

        this.clients.set(clientId, socket);
        this.bufferData.set(clientId, '');

        socket.on('data', (data) => {
          const buffer = this.bufferData.get(clientId) + data.toString('ascii');
          const lines = buffer.split(/\r?\n/);
          this.bufferData.set(clientId, lines.pop());

          for (const line of lines) {
            if (line.trim()) {
              this.emit('ais_sentence', line.trim(), clientId);
            }
          }
        });

        socket.on('error', (err) => {
          console.error(`[TCP] Socket error from ${clientId}:`, err.message);
        });

        socket.on('end', () => {
          console.log(`[TCP] Client disconnected: ${clientId}`);
          this.clients.delete(clientId);
          this.bufferData.delete(clientId);
        });

        socket.on('close', () => {
          this.clients.delete(clientId);
          this.bufferData.delete(clientId);
        });
      });

      this.server.on('error', (err) => {
        reject(err);
      });

      this.server.listen(this.port, this.host, () => {
        console.log(`[TCP] Server listening on ${this.host}:${this.port}`);
        resolve();
      });
    });
  }

  stop() {
    return new Promise((resolve) => {
      if (this.server) {
        this.server.close(() => {
          for (const [id, socket] of this.clients) {
            socket.destroy();
          }
          this.clients.clear();
          console.log('[TCP] Server stopped');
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
}

class TCPClient extends EventEmitter {
  constructor(host, port) {
    super();
    this.host = host;
    this.port = port;
    this.socket = null;
    this.buffer = '';
    this.reconnectDelay = 3000;
    this.connected = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.socket = net.createConnection(this.port, this.host, () => {
        this.connected = true;
        console.log(`[TCP] Connected to AIS receiver at ${this.host}:${this.port}`);
        this.emit('connected');
        resolve();
      });

      this.socket.on('data', (data) => {
        this.buffer += data.toString('ascii');
        const lines = this.buffer.split(/\r?\n/);
        this.buffer = lines.pop();

        for (const line of lines) {
          if (line.trim()) {
            this.emit('ais_sentence', line.trim());
          }
        }
      });

      this.socket.on('error', (err) => {
        console.error(`[TCP] Connection error:`, err.message);
        this.connected = false;
        reject(err);
      });

      this.socket.on('close', () => {
        this.connected = false;
        console.log('[TCP] Connection closed. Reconnecting...');
        this.emit('disconnected');
        setTimeout(() => this.connect(), this.reconnectDelay);
      });

      this.socket.on('end', () => {
        this.connected = false;
      });
    });
  }

  disconnect() {
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
      this.connected = false;
    }
  }

  isConnected() {
    return this.connected;
  }
}

module.exports = { TCPServer, TCPClient };
