const net = require('net');

const config = {
  port: parseInt(process.env.SIMULATOR_PORT) || 5002,
  host: '0.0.0.0',
  vesselCount: 30,
  intervalMs: 200
};

const SHIP_NAMES = [
  'EVERGREEN ACE', 'COSCO SHIPPING', 'MAERSK EMDEN', 'CMA CGM',
  'MSC OSCAR', 'CSCL GLOBE', 'OOCL HONG KONG', 'NYK VEGA',
  'HMM ALGECIRAS', 'EVER GIVEN', 'MSC GULSUN', 'CMA CGM JACQUES',
  'MSC MINA', 'EVER APAL', 'COSCO SHIPPING UNIVERSE', 'MOL TREASURE',
  'HYUNDAI DREAM', 'HANJIN GREEN', 'KOTA LAWA', 'UASC ZAMZAM',
  'APL RAFFLES', 'ZM SAN FRANCISCO', 'ONE APUS', 'YANTIAN EXPRESS',
  'GUANGZHOU EXPRESS', 'DUSSELDORF EXPRESS', 'EDISON', 'MAGNOLIA',
  'BLUE MOON', 'OCEAN STAR', 'SEA WAVE', 'SKY VOYAGER'
];

const SHIP_TYPES = [
  70, 71, 72, 73, 74, 75, 76, 77, 78, 79,
  80, 81, 82, 83, 84, 85, 86, 87, 88, 89,
  60, 61, 62, 63, 64, 65, 66, 67, 68, 69
];

class AISSimulator {
  constructor() {
    this.vessels = [];
    this.server = null;
    this.clients = new Set();
    this.interval = null;
    this.initVessels();
  }

  initVessels() {
    const baseLat = 31.23;
    const baseLon = 122.23;

    for (let i = 0; i < config.vesselCount; i++) {
      let lat, lon, cog, sog;

      if (i < 6) {
        const t = i / 6;
        lat = baseLat + 0.3;
        lon = baseLon - 0.5 + t * 1.0;
        cog = 90 + (Math.random() - 0.5) * 20;
        sog = 10 + Math.random() * 8;
      } else if (i < 12) {
        const t = (i - 6) / 6;
        lat = baseLat - 0.3;
        lon = baseLon + 0.5 - t * 1.0;
        cog = 270 + (Math.random() - 0.5) * 20;
        sog = 10 + Math.random() * 8;
      } else {
        const angle = (i / config.vesselCount) * Math.PI * 2;
        const radius = 0.5 + Math.random() * 1.5;
        lat = baseLat + Math.sin(angle) * radius + (Math.random() - 0.5) * 0.2;
        lon = baseLon + Math.cos(angle) * radius * 1.5 + (Math.random() - 0.5) * 0.3;
        cog = Math.random() * 360;
        sog = 5 + Math.random() * 20;
      }

      this.vessels.push({
        mmsi: String(413000000 + i),
        name: SHIP_NAMES[i % SHIP_NAMES.length],
        shipType: SHIP_TYPES[i % SHIP_TYPES.length],
        latitude: lat,
        longitude: lon,
        cog,
        sog,
        heading: Math.floor(cog),
        navStatus: i % 5 === 0 ? 1 : 0,
        speed: sog * 0.0001 + 0.0005,
        turnRate: i < 12 ? (Math.random() - 0.5) * 0.3 : (Math.random() - 0.5) * 2
      });
    }
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => {
        console.log(`[Sim] Client connected: ${socket.remoteAddress}:${socket.remotePort}`);
        this.clients.add(socket);

        socket.on('end', () => {
          console.log('[Sim] Client disconnected');
          this.clients.delete(socket);
        });

        socket.on('error', (err) => {
          console.error('[Sim] Socket error:', err.message);
          this.clients.delete(socket);
        });
      });

      this.server.on('listening', () => {
        console.log(`[Sim] AIS Simulator server listening on ${config.host}:${config.port}`);
        console.log(`[Sim] Simulating ${config.vesselCount} vessels`);
        this.startBroadcast();
        resolve();
      });

      this.server.on('error', (err) => {
        reject(err);
      });

      this.server.listen(config.port, config.host);
    });
  }

  startBroadcast() {
    this.interval = setInterval(() => {
      if (this.clients.size === 0) return;

      for (const vessel of this.vessels) {
        this.updateVesselPosition(vessel);

        if (Math.random() < 0.3) {
          const sentence = this.generatePositionReport(vessel);
          for (const client of this.clients) {
            if (client.writable) {
              client.write(sentence + '\r\n');
            }
          }
        }
      }
    }, config.intervalMs);

    setInterval(() => {
      if (this.clients.size === 0) return;

      for (const vessel of this.vessels) {
        if (Math.random() < 0.1) {
          const sentence = this.generateStaticReport(vessel);
          for (const client of this.clients) {
            if (client.writable) {
              client.write(sentence + '\r\n');
            }
          }
        }
      }
    }, 5000);
  }

  updateVesselPosition(vessel) {
    vessel.cog += vessel.turnRate;
    if (vessel.cog >= 360) vessel.cog -= 360;
    if (vessel.cog < 0) vessel.cog += 360;

    const rad = (vessel.cog - 90) * Math.PI / 180;
    vessel.latitude += Math.sin(rad) * vessel.speed;
    vessel.longitude += Math.cos(rad) * vessel.speed * 1.5;

    if (vessel.latitude > 33) vessel.latitude = 33;
    if (vessel.latitude < 29) vessel.latitude = 29;
    if (vessel.longitude > 125) vessel.longitude = 125;
    if (vessel.longitude < 120) vessel.longitude = 120;

    vessel.heading = Math.floor(vessel.cog + (Math.random() - 0.5) * 5);
    if (vessel.heading < 0) vessel.heading += 360;
    if (vessel.heading >= 360) vessel.heading -= 360;
  }

  generatePositionReport(vessel) {
    const payload = this.encodePositionReport(vessel);
    const checksum = this.calculateChecksum(payload);
    return `!AIVDM,1,1,,A,${payload},${this.getFillBits(payload)}*${checksum}`;
  }

  generateStaticReport(vessel) {
    const payload = this.encodeStaticReport(vessel);
    const checksum = this.calculateChecksum(payload);
    return `!AIVDM,1,1,,A,${payload},${this.getFillBits(payload)}*${checksum}`;
  }

  encodePositionReport(vessel) {
    const bits = [];

    this.appendBits(bits, 1, 6);
    this.appendBits(bits, 0, 2);
    this.appendBits(bits, parseInt(vessel.mmsi), 30);
    this.appendBits(bits, vessel.navStatus, 4);
    this.appendBits(bits, 0, 8);
    this.appendBits(bits, Math.round(vessel.sog * 10), 10);
    this.appendBits(bits, 0, 1);

    const lonRaw = Math.round(vessel.longitude * 600000);
    this.appendSignedBits(bits, lonRaw, 28);

    const latRaw = Math.round(vessel.latitude * 600000);
    this.appendSignedBits(bits, latRaw, 27);

    this.appendBits(bits, Math.round(vessel.cog * 10), 12);
    this.appendBits(bits, vessel.heading, 9);
    this.appendBits(bits, Math.floor(Math.random() * 60), 6);
    this.appendBits(bits, 0, 2);
    this.appendBits(bits, 0, 3);
    this.appendBits(bits, 0, 1);
    this.appendBits(bits, 0, 19);

    return this.bitsTo6BitASCII(bits);
  }

  encodeStaticReport(vessel) {
    const bits = [];

    this.appendBits(bits, 5, 6);
    this.appendBits(bits, 0, 2);
    this.appendBits(bits, parseInt(vessel.mmsi), 30);
    this.appendBits(bits, 0, 2);
    this.appendBits(bits, 0, 30);

    this.appendStringBits(bits, vessel.mmsi.slice(-7), 42);
    this.appendStringBits(bits, vessel.name, 120);

    this.appendBits(bits, vessel.shipType, 8);
    this.appendBits(bits, 0, 9);
    this.appendBits(bits, 0, 9);
    this.appendBits(bits, 0, 6);
    this.appendBits(bits, 0, 6);
    this.appendBits(bits, 1, 4);
    this.appendBits(bits, 0, 4);
    this.appendBits(bits, 0, 5);
    this.appendBits(bits, 0, 5);
    this.appendBits(bits, 0, 6);
    this.appendBits(bits, 0, 8);
    this.appendStringBits(bits, '', 120);
    this.appendBits(bits, 0, 1);
    this.appendBits(bits, 0, 1);

    return this.bitsTo6BitASCII(bits);
  }

  appendBits(bits, value, length) {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >> i) & 1);
    }
  }

  appendSignedBits(bits, value, length) {
    const signBit = value < 0 ? 1 : 0;
    const absValue = Math.abs(value);
    const maxVal = (1 << (length - 1)) - 1;
    const clampedVal = Math.min(absValue, maxVal);

    let encoded;
    if (signBit) {
      encoded = (1 << length) - clampedVal;
    } else {
      encoded = clampedVal;
    }

    for (let i = length - 1; i >= 0; i--) {
      bits.push((encoded >> i) & 1);
    }
  }

  appendStringBits(bits, str, totalBits) {
    const charCount = Math.floor(totalBits / 6);
    const padded = (str || '').padEnd(charCount, ' ').substring(0, charCount).toUpperCase();

    for (let i = 0; i < charCount; i++) {
      let charCode = padded.charCodeAt(i);
      if (charCode >= 64 && charCode <= 95) {
        charCode -= 64;
      } else if (charCode >= 32 && charCode <= 63) {
        charCode -= 32;
      } else {
        charCode = 32;
      }
      this.appendBits(bits, charCode, 6);
    }
  }

  bitsTo6BitASCII(bits) {
    let result = '';
    const byteCount = Math.ceil(bits.length / 6);

    for (let i = 0; i < byteCount; i++) {
      let value = 0;
      for (let b = 0; b < 6; b++) {
        const bitIdx = i * 6 + b;
        if (bitIdx < bits.length) {
          value = (value << 1) | bits[bitIdx];
        } else {
          value = value << 1;
        }
      }
      value += value < 40 ? 48 : 56;
      result += String.fromCharCode(value);
    }

    return result;
  }

  getFillBits(payload) {
    const totalBits = payload.length * 6;
    const remainder = totalBits % 8;
    return remainder === 0 ? 0 : 8 - remainder;
  }

  calculateChecksum(payload) {
    const sentence = `AIVDM,1,1,,A,${payload},${this.getFillBits(payload)}`;
    let checksum = 0;
    for (let i = 0; i < sentence.length; i++) {
      checksum ^= sentence.charCodeAt(i);
    }
    return checksum.toString(16).toUpperCase().padStart(2, '0');
  }

  stop() {
    return new Promise((resolve) => {
      if (this.interval) {
        clearInterval(this.interval);
        this.interval = null;
      }
      if (this.server) {
        this.server.close(() => {
          for (const client of this.clients) {
            client.destroy();
          }
          this.clients.clear();
          console.log('[Sim] Simulator stopped');
          resolve();
        });
      } else {
        resolve();
      }
    });
  }
}

const sim = new AISSimulator();

process.on('SIGINT', async () => {
  await sim.stop();
  process.exit(0);
});

sim.start().catch(err => {
  console.error('Failed to start simulator:', err);
  process.exit(1);
});
