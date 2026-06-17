class AISDecoder {
  constructor(options = {}) {
    this.partialMessages = new Map();
    this.timeoutMs = options.timeoutMs || 10000;
    this.maxPartialMessages = options.maxPartialMessages || 100;
    this.cleanupIntervalMs = options.cleanupIntervalMs || 2000;
    this.stats = {
      totalFragments: 0,
      completedMessages: 0,
      timedOutMessages: 0,
      evictedMessages: 0
    };

    this._startCleanupTimer();
  }

  _startCleanupTimer() {
    this._cleanupInterval = setInterval(() => {
      this._cleanupExpired();
    }, this.cleanupIntervalMs);

    if (this._cleanupInterval.unref) {
      this._cleanupInterval.unref();
    }
  }

  _cleanupExpired() {
    const now = Date.now();
    let expiredCount = 0;

    for (const [key, msg] of this.partialMessages) {
      if (now - msg.lastUpdated > this.timeoutMs) {
        this.partialMessages.delete(key);
        expiredCount++;
      }
    }

    if (expiredCount > 0) {
      this.stats.timedOutMessages += expiredCount;
    }

    if (this.partialMessages.size > this.maxPartialMessages) {
      const entriesToDelete = this.partialMessages.size - this.maxPartialMessages;
      const keys = Array.from(this.partialMessages.keys()).slice(0, entriesToDelete);
      for (const key of keys) {
        this.partialMessages.delete(key);
      }
      this.stats.evictedMessages += entriesToDelete;
    }
  }

  getPartialMessageCount() {
    return this.partialMessages.size;
  }

  getStats() {
    return {
      ...this.stats,
      pendingMessages: this.partialMessages.size
    };
  }

  decodeAIVDM(sentence) {
    const parsed = this.parseNMEASentence(sentence);
    if (!parsed || parsed.type !== 'VDM') return null;

    const { fragmentCount, fragmentNumber, messageId, channel, payload, fillBits } = parsed;

    if (fragmentCount > 1) {
      return this.handleMultiFragment(messageId, fragmentCount, fragmentNumber, payload, fillBits, channel);
    }

    const bits = this.decode6BitASCII(payload, fillBits);
    return this.decodeMessage(bits, channel);
  }

  parseNMEASentence(sentence) {
    const trimmed = sentence.trim();
    if (!trimmed.startsWith('!') && !trimmed.startsWith('$')) return null;

    const starIdx = trimmed.lastIndexOf('*');
    if (starIdx === -1) return null;

    const dataPart = trimmed.substring(1, starIdx);
    const checksumStr = trimmed.substring(starIdx + 1);

    if (checksumStr.length < 2) return null;

    const checksum = parseInt(checksumStr, 16);
    if (isNaN(checksum)) return null;

    let calcChecksum = 0;
    for (let i = 0; i < dataPart.length; i++) {
      calcChecksum ^= dataPart.charCodeAt(i);
    }

    if (calcChecksum !== checksum) return null;

    const fields = dataPart.split(',');
    if (fields.length < 7) return null;

    const talker = fields[0].substring(0, 2);
    const type = fields[0].substring(2);

    const fragCount = parseInt(fields[1], 10);
    const fragNum = parseInt(fields[2], 10);

    if (isNaN(fragCount) || isNaN(fragNum)) return null;
    if (fragCount < 1 || fragCount > 9) return null;
    if (fragNum < 1 || fragNum > fragCount) return null;

    return {
      talker,
      type,
      fragmentCount: fragCount,
      fragmentNumber: fragNum,
      messageId: fields[3] || '0',
      channel: fields[4],
      payload: fields[5],
      fillBits: parseInt(fields[6], 10) || 0
    };
  }

  handleMultiFragment(messageId, fragmentCount, fragmentNumber, payload, fillBits, channel) {
    const key = `${messageId}_${channel}_${fragmentCount}`;
    const now = Date.now();

    this.stats.totalFragments++;

    let msg = this.partialMessages.get(key);

    if (!msg) {
      if (this.partialMessages.size >= this.maxPartialMessages) {
        this._cleanupExpired();
        if (this.partialMessages.size >= this.maxPartialMessages) {
          return null;
        }
      }

      msg = {
        fragments: new Array(fragmentCount).fill(null),
        total: fragmentCount,
        received: 0,
        createdAt: now,
        lastUpdated: now
      };
      this.partialMessages.set(key, msg);
    } else {
      if (msg.total !== fragmentCount) {
        msg.fragments = new Array(fragmentCount).fill(null);
        msg.received = 0;
        msg.total = fragmentCount;
      }
      msg.lastUpdated = now;
    }

    const idx = fragmentNumber - 1;
    if (msg.fragments[idx] === null) {
      msg.fragments[idx] = payload;
      msg.received++;
    }

    if (msg.received >= msg.total) {
      this.partialMessages.delete(key);
      this.stats.completedMessages++;

      const fullPayload = msg.fragments.join('');
      const bits = this.decode6BitASCII(fullPayload, fillBits);
      return this.decodeMessage(bits, channel);
    }

    return null;
  }

  decode6BitASCII(payload, fillBits) {
    const bytes = [];
    for (let i = 0; i < payload.length; i++) {
      let char = payload.charCodeAt(i);
      char -= char < 88 ? 48 : 56;
      bytes.push(char & 0x3F);
    }

    const totalBits = bytes.length * 6 - fillBits;
    const bits = new Array(totalBits);
    let bitIdx = 0;

    for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i];
      for (let b = 5; b >= 0; b--) {
        if (bitIdx < totalBits) {
          bits[bitIdx] = (byte >> b) & 1;
          bitIdx++;
        }
      }
    }

    return bits;
  }

  getUInt(bits, start, length) {
    let value = 0;
    for (let i = 0; i < length; i++) {
      value = (value << 1) | (bits[start + i] || 0);
    }
    return value;
  }

  getInt(bits, start, length) {
    let value = this.getUInt(bits, start, length);
    const signBit = 1 << (length - 1);
    if (value & signBit) {
      value = value - (1 << length);
    }
    return value;
  }

  getString(bits, start, length) {
    const charCount = Math.floor(length / 6);
    let str = '';
    for (let i = 0; i < charCount; i++) {
      let charCode = this.getUInt(bits, start + i * 6, 6);
      if (charCode === 0) break;
      if (charCode < 32) charCode += 64;
      str += String.fromCharCode(charCode);
    }
    return str.trim();
  }

  decodeMessage(bits, channel) {
    if (bits.length < 38) return null;

    const messageType = this.getUInt(bits, 0, 6);
    const repeat = this.getUInt(bits, 6, 2);
    const mmsi = this.getUInt(bits, 8, 30);

    const result = {
      messageType,
      repeat,
      mmsi: String(mmsi).padStart(9, '0'),
      channel
    };

    switch (messageType) {
      case 1:
      case 2:
      case 3:
        return this.decodePositionReport(bits, result);
      case 5:
        return this.decodeStaticData(bits, result);
      case 18:
        return this.decodeClassBPosition(bits, result);
      case 19:
        return this.decodeClassBExtended(bits, result);
      case 24:
        return this.decodeStaticDataReport(bits, result);
      default:
        return { ...result, decoded: false };
    }
  }

  decodePositionReport(bits, base) {
    const navStatus = this.getUInt(bits, 38, 4);
    const rotRaw = this.getInt(bits, 42, 8);
    const sog = this.getUInt(bits, 50, 10) / 10;
    const positionAccuracy = this.getUInt(bits, 60, 1);
    const longitude = this.getInt(bits, 61, 28) / 600000;
    const latitude = this.getInt(bits, 89, 27) / 600000;
    const cog = this.getUInt(bits, 116, 12) / 10;
    const heading = this.getUInt(bits, 128, 9);
    const timestamp = this.getUInt(bits, 137, 6);
    const maneuverIndicator = this.getUInt(bits, 143, 2);
    const raimFlag = this.getUInt(bits, 148, 1);
    const radioStatus = this.getUInt(bits, 149, 19);

    let rot = null;
    if (rotRaw !== -128) {
      rot = rotRaw / 4.733;
    }

    if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90) {
      return { ...base, decoded: false, error: 'Invalid coordinates' };
    }

    return {
      ...base,
      decoded: true,
      type: 'position',
      navStatus,
      rot,
      sog: sog >= 102.2 ? null : sog,
      positionAccuracy,
      longitude,
      latitude,
      cog: cog >= 360 ? null : cog,
      heading: heading >= 511 ? null : heading,
      timestamp,
      maneuverIndicator,
      raimFlag,
      radioStatus,
      timestamp_received: Date.now()
    };
  }

  decodeClassBPosition(bits, base) {
    const sog = this.getUInt(bits, 46, 10) / 10;
    const positionAccuracy = this.getUInt(bits, 56, 1);
    const longitude = this.getInt(bits, 57, 28) / 600000;
    const latitude = this.getInt(bits, 85, 27) / 600000;
    const cog = this.getUInt(bits, 112, 12) / 10;
    const heading = this.getUInt(bits, 124, 9);
    const timestamp = this.getUInt(bits, 133, 6);
    const csUnit = this.getUInt(bits, 141, 1);
    const displayFlag = this.getUInt(bits, 142, 1);
    const dscFlag = this.getUInt(bits, 143, 1);
    const bandFlag = this.getUInt(bits, 144, 1);
    const msg22Flag = this.getUInt(bits, 145, 1);
    const assigned = this.getUInt(bits, 146, 1);
    const raimFlag = this.getUInt(bits, 147, 1);

    if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90) {
      return { ...base, decoded: false, error: 'Invalid coordinates' };
    }

    return {
      ...base,
      decoded: true,
      type: 'position',
      class: 'B',
      sog: sog >= 102.2 ? null : sog,
      positionAccuracy,
      longitude,
      latitude,
      cog: cog >= 360 ? null : cog,
      heading: heading >= 511 ? null : heading,
      timestamp,
      csUnit,
      displayFlag,
      dscFlag,
      bandFlag,
      msg22Flag,
      assigned,
      raimFlag,
      timestamp_received: Date.now()
    };
  }

  decodeClassBExtended(bits, base) {
    const posResult = this.decodeClassBPosition(bits, base);
    if (!posResult.decoded) return posResult;

    const name = this.getString(bits, 148, 120);
    const shipType = this.getUInt(bits, 268, 8);
    const toBow = this.getUInt(bits, 276, 9);
    const toStern = this.getUInt(bits, 285, 9);
    const toPort = this.getUInt(bits, 294, 6);
    const toStarboard = this.getUInt(bits, 300, 6);
    const epfd = this.getUInt(bits, 306, 4);

    return {
      ...posResult,
      type: 'position_extended',
      name,
      shipType,
      dimensions: { toBow, toStern, toPort, toStarboard },
      epfd
    };
  }

  decodeStaticData(bits, base) {
    const aisVersion = this.getUInt(bits, 38, 2);
    const imo = this.getUInt(bits, 40, 30);
    const callsign = this.getString(bits, 70, 42);
    const name = this.getString(bits, 112, 120);
    const shipType = this.getUInt(bits, 232, 8);
    const toBow = this.getUInt(bits, 240, 9);
    const toStern = this.getUInt(bits, 249, 9);
    const toPort = this.getUInt(bits, 258, 6);
    const toStarboard = this.getUInt(bits, 264, 6);
    const epfd = this.getUInt(bits, 270, 4);
    const etaMonth = this.getUInt(bits, 274, 4);
    const etaDay = this.getUInt(bits, 278, 5);
    const etaHour = this.getUInt(bits, 283, 5);
    const etaMinute = this.getUInt(bits, 288, 6);
    const draught = this.getUInt(bits, 294, 8) / 10;
    const destination = this.getString(bits, 302, 120);
    const dte = this.getUInt(bits, 422, 1);

    return {
      ...base,
      decoded: true,
      type: 'static',
      aisVersion,
      imo: imo === 0 ? null : imo,
      callsign,
      name,
      shipType,
      dimensions: { toBow, toStern, toPort, toStarboard },
      epfd,
      eta: { month: etaMonth, day: etaDay, hour: etaHour, minute: etaMinute },
      draught,
      destination,
      dte,
      timestamp_received: Date.now()
    };
  }

  decodeStaticDataReport(bits, base) {
    const partNumber = this.getUInt(bits, 38, 2);

    if (partNumber === 0) {
      const name = this.getString(bits, 40, 120);
      return {
        ...base,
        decoded: true,
        type: 'static_part',
        part: 0,
        name
      };
    } else if (partNumber === 1) {
      const shipType = this.getUInt(bits, 40, 8);
      const vendorId = this.getString(bits, 48, 18);
      const callsign = this.getString(bits, 90, 42);
      const toBow = this.getUInt(bits, 132, 9);
      const toStern = this.getUInt(bits, 141, 9);
      const toPort = this.getUInt(bits, 150, 6);
      const toStarboard = this.getUInt(bits, 156, 6);
      const mothershipMmsi = this.getUInt(bits, 162, 30);

      return {
        ...base,
        decoded: true,
        type: 'static_part',
        part: 1,
        shipType,
        vendorId,
        callsign,
        dimensions: { toBow, toStern, toPort, toStarboard },
        mothershipMmsi
      };
    }

    return { ...base, decoded: false };
  }

  destroy() {
    if (this._cleanupInterval) {
      clearInterval(this._cleanupInterval);
      this._cleanupInterval = null;
    }
    this.partialMessages.clear();
  }
}

module.exports = AISDecoder;
