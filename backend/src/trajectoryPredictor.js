const KalmanFilter = require('./kalmanFilter');

const PREDICTION_HORIZON_MIN = 15;
const PREDICTION_STEP_SEC = 30;
const MAX_HISTORY_SIZE = 60;
const ROT_THRESHOLD = 0.5;
const MAX_PREDICTION_POINTS = PREDICTION_HORIZON_MIN * 60 / PREDICTION_STEP_SEC;

class TrajectoryPredictor {
  constructor() {
    this.vessels = new Map();
  }

  updateVessel(mmsi, data) {
    if (!data.longitude || !data.latitude) {
      if (this.vessels.has(mmsi) && (data.shipType != null || data.name != null)) {
        const vessel = this.vessels.get(mmsi);
        const lastHist = vessel.history[vessel.history.length - 1];
        if (lastHist) {
          if (data.shipType != null) lastHist.shipType = data.shipType;
          if (data.name != null) lastHist.name = data.name;
        }
      }
      return null;
    }

    if (!this.vessels.has(mmsi)) {
      this.vessels.set(mmsi, {
        mmsi,
        kalman: new KalmanFilter(),
        history: [],
        lastUpdate: 0,
        filteredState: null,
        prediction: null,
        motionModel: 'CV'
      });
    }

    const vessel = this.vessels.get(mmsi);
    const now = Date.now();
    const dt = vessel.lastUpdate > 0 ? (now - vessel.lastUpdate) / 1000 : 1;
    vessel.lastUpdate = now;

    vessel.history.push({
      lon: data.longitude,
      lat: data.latitude,
      sog: data.sog || 0,
      cog: data.cog || 0,
      heading: data.heading,
      rot: data.rot,
      timestamp: now,
      shipType: data.shipType != null ? data.shipType : (vessel.history.length > 0 ? vessel.history[vessel.history.length - 1].shipType : null),
      name: data.name != null ? data.name : (vessel.history.length > 0 ? vessel.history[vessel.history.length - 1].name : null)
    });

    if (vessel.history.length > MAX_HISTORY_SIZE) {
      vessel.history.shift();
    }

    const filtered = vessel.kalman.update(
      data.longitude,
      data.latitude,
      data.sog || 0,
      data.cog || 0,
      dt
    );

    vessel.filteredState = filtered;

    return filtered;
  }

  predictTrajectory(mmsi) {
    const vessel = this.vessels.get(mmsi);
    if (!vessel || !vessel.filteredState) return null;

    const state = vessel.kalman.getState();
    if (!state) return null;

    const motionModel = this.detectMotionModel(vessel);
    vessel.motionModel = motionModel;

    const points = [];
    let lon = state.lon;
    let lat = state.lat;
    let vlon = state.vlon;
    let vlat = state.vlat;
    let omega = 0;

    if (motionModel === 'CT' && vessel.history.length >= 3) {
      omega = this.estimateTurnRate(vessel);
    }

    const dt = PREDICTION_STEP_SEC;

    for (let i = 1; i <= MAX_PREDICTION_POINTS; i++) {
      const t = i * dt;

      if (motionModel === 'CT' && Math.abs(omega) > 1e-6) {
        const angle = omega * dt;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const newVlon = vlon * cosA - vlat * sinA;
        const newVlat = vlon * sinA + vlat * cosA;
        lon += (vlon * sinA + vlat * (1 - cosA)) / omega;
        lat += (vlat * sinA - vlon * (1 - cosA)) / omega;
        vlon = newVlon;
        vlat = newVlat;
      } else {
        lon += vlon * dt;
        lat += vlat * dt;
      }

      const sog = Math.sqrt(vlon * vlon + vlat * vlat) * 60;
      const cog = (Math.atan2(vlon, vlat) * 180 / Math.PI + 360) % 360;

      points.push({
        lon,
        lat,
        sog,
        cog,
        timeOffset: t,
        timestamp: vessel.lastUpdate + t * 1000
      });
    }

    vessel.prediction = {
      mmsi,
      model: motionModel,
      points,
      generatedAt: Date.now()
    };

    return vessel.prediction;
  }

  detectMotionModel(vessel) {
    if (vessel.history.length < 3) return 'CV';

    const recent = vessel.history.slice(-10);
    let cogChanges = 0;

    for (let i = 1; i < recent.length; i++) {
      let diff = Math.abs(recent[i].cog - recent[i - 1].cog);
      if (diff > 180) diff = 360 - diff;
      cogChanges += diff;
    }

    const avgCogChange = cogChanges / (recent.length - 1);

    if (avgCogChange > ROT_THRESHOLD) {
      return 'CT';
    }

    if (vessel.history.length >= 3) {
      const lastRot = vessel.history[vessel.history.length - 1].rot;
      if (lastRot != null && Math.abs(lastRot) > ROT_THRESHOLD) {
        return 'CT';
      }
    }

    return 'CV';
  }

  estimateTurnRate(vessel) {
    const recent = vessel.history.slice(-5);
    if (recent.length < 2) return 0;

    let totalCogChange = 0;
    let totalTime = 0;

    for (let i = 1; i < recent.length; i++) {
      let cogDiff = recent[i].cog - recent[i - 1].cog;
      if (cogDiff > 180) cogDiff -= 360;
      if (cogDiff < -180) cogDiff += 360;

      const dt = (recent[i].timestamp - recent[i - 1].timestamp) / 1000;
      if (dt > 0) {
        totalCogChange += cogDiff;
        totalTime += dt;
      }
    }

    if (totalTime <= 0) return 0;
    return (totalCogChange * Math.PI / 180) / totalTime;
  }

  getVesselPrediction(mmsi) {
    const vessel = this.vessels.get(mmsi);
    return vessel ? vessel.prediction : null;
  }

  getAllPredictions() {
    const predictions = [];
    for (const [mmsi, vessel] of this.vessels) {
      if (vessel.prediction) {
        predictions.push(vessel.prediction);
      }
    }
    return predictions;
  }

  getVesselInfo(mmsi) {
    const vessel = this.vessels.get(mmsi);
    if (!vessel) return null;
    const lastHist = vessel.history[vessel.history.length - 1];
    return {
      mmsi,
      name: lastHist ? lastHist.name : null,
      shipType: lastHist ? lastHist.shipType : null,
      filteredState: vessel.filteredState,
      motionModel: vessel.motionModel,
      lastUpdate: vessel.lastUpdate
    };
  }

  getHighRiskVessels() {
    const highRiskTypes = new Set([
      70, 71, 72, 73, 74, 75, 76, 77, 78, 79,
      80, 81, 82, 83, 84, 85, 86, 87, 88, 89,
      90
    ]);

    const result = [];
    for (const [mmsi, vessel] of this.vessels) {
      const lastHist = vessel.history[vessel.history.length - 1];
      if (lastHist && highRiskTypes.has(lastHist.shipType)) {
        result.push(mmsi);
      }
    }
    return result;
  }

  cleanup(maxAgeMs = 30 * 60 * 1000) {
    const now = Date.now();
    for (const [mmsi, vessel] of this.vessels) {
      if (now - vessel.lastUpdate > maxAgeMs) {
        this.vessels.delete(mmsi);
      }
    }
  }
}

module.exports = TrajectoryPredictor;
