require('dotenv').config();

const AISDecoder = require('./aisDecoder');
const { TCPServer, TCPClient } = require('./tcpServer');
const Database = require('./database');
const WebSocketServer = require('./websocketServer');
const TrajectoryPredictor = require('./trajectoryPredictor');
const CollisionDetector = require('./collisionDetector');

const config = {
  tcpPort: parseInt(process.env.TCP_PORT) || 5000,
  tcpHost: process.env.TCP_HOST || '0.0.0.0',
  aisReceiverHost: process.env.AIS_RECEIVER_HOST || null,
  aisReceiverPort: parseInt(process.env.AIS_RECEIVER_PORT) || 0,
  wsPort: parseInt(process.env.WS_PORT) || 8080,
  dbHost: process.env.DB_HOST || 'localhost',
  dbPort: parseInt(process.env.DB_PORT) || 5432,
  dbName: process.env.DB_NAME || 'ais_tracker',
  dbUser: process.env.DB_USER || 'postgres',
  dbPassword: process.env.DB_PASSWORD || 'postgres',
  enableDb: process.env.ENABLE_DB === 'true',
  useTcpClient: process.env.USE_TCP_CLIENT === 'true',
  predictionIntervalMs: parseInt(process.env.PREDICTION_INTERVAL_MS) || 10000,
  collisionCheckIntervalMs: parseInt(process.env.COLLISION_CHECK_INTERVAL_MS) || 15000,
  trajectoryCleanupIntervalMs: parseInt(process.env.TRAJECTORY_CLEANUP_MS) || 60000
};

class AISTrackerServer {
  constructor() {
    this.decoder = new AISDecoder();
    this.db = null;
    this.tcpServer = null;
    this.tcpClient = null;
    this.wsServer = null;
    this.trajectoryPredictor = new TrajectoryPredictor();
    this.collisionDetector = new CollisionDetector(this.trajectoryPredictor);
    this.predictionInterval = null;
    this.collisionInterval = null;
    this.trajectoryCleanupInterval = null;
    this.stats = {
      sentencesReceived: 0,
      messagesDecoded: 0,
      positionsProcessed: 0,
      collisionAlerts: 0,
      startTime: Date.now()
    };
  }

  async start() {
    console.log('=== Maritime AIS Tracker Server ===');
    console.log('Starting services...\n');

    if (config.enableDb) {
      try {
        this.db = new Database({
          host: config.dbHost,
          port: config.dbPort,
          database: config.dbName,
          user: config.dbUser,
          password: config.dbPassword
        });
        await this.db.init();
        console.log('[DB] Database initialized successfully');
      } catch (err) {
        console.error('[DB] Failed to initialize database:', err.message);
        console.log('[DB] Continuing without database persistence...');
        this.db = null;
      }
    } else {
      console.log('[DB] Database persistence disabled');
    }

    this.wsServer = new WebSocketServer(config.wsPort);
    await this.wsServer.start();

    if (config.useTcpClient && config.aisReceiverHost && config.aisReceiverPort) {
      this.tcpClient = new TCPClient(config.aisReceiverHost, config.aisReceiverPort);
      this.tcpClient.on('ais_sentence', (sentence) => {
        this.handleAISSentence(sentence);
      });
      try {
        await this.tcpClient.connect();
        console.log('[TCP] Connected to AIS receiver');
      } catch (err) {
        console.error('[TCP] Failed to connect to AIS receiver:', err.message);
      }
    } else {
      this.tcpServer = new TCPServer(config.tcpPort, config.tcpHost);
      this.tcpServer.on('ais_sentence', (sentence, clientId) => {
        this.handleAISSentence(sentence);
      });
      await this.tcpServer.start();
    }

    this.startPredictionEngine();
    this.startCollisionDetection();
    this.startTrajectoryCleanup();
    this.printStatsPeriodically();

    console.log('\n=== Server started successfully ===');
    console.log(`WebSocket: ws://localhost:${config.wsPort}`);
    if (this.tcpServer) {
      console.log(`TCP Server: ${config.tcpHost}:${config.tcpPort}`);
    }
    if (this.tcpClient) {
      console.log(`TCP Client: connecting to ${config.aisReceiverHost}:${config.aisReceiverPort}`);
    }
    console.log(`[Predict] Trajectory prediction: every ${config.predictionIntervalMs / 1000}s`);
    console.log(`[Collision] Collision detection: every ${config.collisionCheckIntervalMs / 1000}s`);
  }

  startPredictionEngine() {
    this.predictionInterval = setInterval(() => {
      try {
        const highRiskMmsis = this.trajectoryPredictor.getHighRiskVessels();
        const predictions = [];

        for (const mmsi of highRiskMmsis) {
          const prediction = this.trajectoryPredictor.predictTrajectory(mmsi);
          if (prediction && prediction.points.length > 0) {
            const info = this.trajectoryPredictor.getVesselInfo(mmsi);
            predictions.push({
              mmsi: prediction.mmsi,
              model: prediction.model,
              trajectory: prediction.points.map(p => ({
                lon: p.lon,
                lat: p.lat,
                timeOffset: p.timeOffset
              })),
              name: info ? info.name : null,
              shipType: info ? info.shipType : null,
              generatedAt: prediction.generatedAt
            });
          }
        }

        if (predictions.length > 0 && this.wsServer.getClientCount() > 0) {
          this.wsServer.broadcast({
            type: 'trajectory_predictions',
            predictions,
            timestamp: Date.now(),
            serverTime: Date.now()
          });
        }
      } catch (err) {
        console.error('[Predict] Prediction error:', err.message);
      }
    }, config.predictionIntervalMs);

    if (this.predictionInterval.unref) {
      this.predictionInterval.unref();
    }
  }

  startCollisionDetection() {
    this.collisionInterval = setInterval(() => {
      try {
        const newAlerts = this.collisionDetector.detectCollisions();

        if (newAlerts.length > 0) {
          this.stats.collisionAlerts += newAlerts.length;

          for (const alert of newAlerts) {
            console.log(`[ALERT] Collision warning: ${alert.vessel1.name}(${alert.vessel1.mmsi}) <-> ${alert.vessel2.name}(${alert.vessel2.mmsi}) | Time diff: ${(alert.timeDiff / 60).toFixed(1)}min | Distance: ${alert.distance.toFixed(2)}nm | Severity: ${alert.severity}`);
          }

          this.wsServer.broadcast({
            type: 'collision_alerts',
            alerts: newAlerts,
            timestamp: Date.now(),
            serverTime: Date.now()
          });
        }
      } catch (err) {
        console.error('[Collision] Detection error:', err.message);
      }
    }, config.collisionCheckIntervalMs);

    if (this.collisionInterval.unref) {
      this.collisionInterval.unref();
    }
  }

  startTrajectoryCleanup() {
    this.trajectoryCleanupInterval = setInterval(() => {
      this.trajectoryPredictor.cleanup();
    }, config.trajectoryCleanupIntervalMs);

    if (this.trajectoryCleanupInterval.unref) {
      this.trajectoryCleanupInterval.unref();
    }
  }

  handleAISSentence(sentence) {
    this.stats.sentencesReceived++;

    try {
      const decoded = this.decoder.decodeAIVDM(sentence);
      if (!decoded || !decoded.decoded) return;

      this.stats.messagesDecoded++;

      if (decoded.type === 'position' || decoded.type === 'position_extended') {
        this.handlePositionReport(decoded);
      } else if (decoded.type === 'static' || decoded.type === 'static_part') {
        this.handleStaticReport(decoded);
      }
    } catch (err) {
      console.error('[AIS] Decoding error:', err.message, 'Sentence:', sentence.substring(0, 50));
    }
  }

  handlePositionReport(data) {
    this.stats.positionsProcessed++;

    const vesselData = {
      mmsi: data.mmsi,
      latitude: data.latitude,
      longitude: data.longitude,
      sog: data.sog,
      cog: data.cog,
      heading: data.heading,
      navStatus: data.navStatus,
      rot: data.rot,
      timestamp: data.timestamp_received
    };

    if (data.name) {
      vesselData.name = data.name;
    }
    if (data.shipType !== undefined) {
      vesselData.shipType = data.shipType;
    }

    this.wsServer.updateVessel(vesselData);

    this.trajectoryPredictor.updateVessel(data.mmsi, vesselData);

    if (this.db) {
      this.db.insertPosition(data).catch(err => {
        console.error('[DB] Position insert error:', err.message);
      });
    }
  }

  handleStaticReport(data) {
    const staticData = {
      mmsi: data.mmsi,
      name: data.name || null,
      callsign: data.callsign || null,
      imo: data.imo || null,
      shipType: data.shipType,
      dimensions: data.dimensions || null,
      class: data.class || 'A'
    };

    const wsData = {
      mmsi: data.mmsi,
      name: data.name || null,
      shipType: data.shipType,
      timestamp: data.timestamp_received || Date.now()
    };
    this.wsServer.updateVessel(wsData);

    this.trajectoryPredictor.updateVessel(data.mmsi, wsData);

    if (this.db) {
      this.db.upsertVessel(data.mmsi, staticData).catch(err => {
        console.error('[DB] Vessel upsert error:', err.message);
      });
    }
  }

  printStatsPeriodically() {
    setInterval(() => {
      const uptimeSec = Math.floor((Date.now() - this.stats.startTime) / 1000);
      const rate = this.stats.sentencesReceived / Math.max(uptimeSec, 1);
      const decoderStats = this.decoder.getStats();
      console.log(`[Stats] Sentences: ${this.stats.sentencesReceived} | Decoded: ${this.stats.messagesDecoded} | ` +
        `Positions: ${this.stats.positionsProcessed} | Rate: ${rate.toFixed(1)}/s | ` +
        `Vessels: ${this.wsServer.getVesselCount()} | WS Clients: ${this.wsServer.getClientCount()} | ` +
        `Tracked: ${this.trajectoryPredictor.vessels.size} | Alerts: ${this.stats.collisionAlerts} | ` +
        `Decoder pending: ${decoderStats.pendingMessages}`);
    }, 10000);
  }

  async stop() {
    console.log('\nShutting down server...');

    if (this.predictionInterval) clearInterval(this.predictionInterval);
    if (this.collisionInterval) clearInterval(this.collisionInterval);
    if (this.trajectoryCleanupInterval) clearInterval(this.trajectoryCleanupInterval);

    this.decoder.destroy();

    if (this.tcpServer) await this.tcpServer.stop();
    if (this.tcpClient) this.tcpClient.disconnect();
    if (this.wsServer) await this.wsServer.stop();
    if (this.db) await this.db.close();
    console.log('Server stopped.');
  }
}

const server = new AISTrackerServer();

process.on('SIGINT', async () => {
  await server.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  await server.stop();
  process.exit(0);
});

server.start().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
