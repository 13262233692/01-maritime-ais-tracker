require('dotenv').config();

const AISDecoder = require('./aisDecoder');
const { TCPServer, TCPClient } = require('./tcpServer');
const Database = require('./database');
const WebSocketServer = require('./websocketServer');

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
  useTcpClient: process.env.USE_TCP_CLIENT === 'true'
};

class AISTrackerServer {
  constructor() {
    this.decoder = new AISDecoder();
    this.db = null;
    this.tcpServer = null;
    this.tcpClient = null;
    this.wsServer = null;
    this.stats = {
      sentencesReceived: 0,
      messagesDecoded: 0,
      positionsProcessed: 0,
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

    this.printStatsPeriodically();

    console.log('\n=== Server started successfully ===');
    console.log(`WebSocket: ws://localhost:${config.wsPort}`);
    if (this.tcpServer) {
      console.log(`TCP Server: ${config.tcpHost}:${config.tcpPort}`);
    }
    if (this.tcpClient) {
      console.log(`TCP Client: connecting to ${config.aisReceiverHost}:${config.aisReceiverPort}`);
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
      console.log(`[Stats] Sentences: ${this.stats.sentencesReceived} | Decoded: ${this.stats.messagesDecoded} | ` +
        `Positions: ${this.stats.positionsProcessed} | Rate: ${rate.toFixed(1)}/s | ` +
        `Vessels: ${this.wsServer.getVesselCount()} | WS Clients: ${this.wsServer.getClientCount()}`);
    }, 10000);
  }

  async stop() {
    console.log('\nShutting down server...');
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
