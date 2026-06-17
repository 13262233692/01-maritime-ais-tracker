const COLLISION_TIME_THRESHOLD_SEC = 180;
const COLLISION_DISTANCE_THRESHOLD_NM = 3.0;
const COLLISION_DISTANCE_THRESHOLD_DEG = COLLISION_DISTANCE_THRESHOLD_NM / 60;
const ALERT_COOLDOWN_MS = 60000;

class CollisionDetector {
  constructor(trajectoryPredictor) {
    this.predictor = trajectoryPredictor;
    this.activeAlerts = new Map();
    this.alertHistory = [];
  }

  detectCollisions() {
    const highRiskMmsis = this.predictor.getHighRiskVessels();

    const predictions = [];
    for (const mmsi of highRiskMmsis) {
      const pred = this.predictor.predictTrajectory(mmsi);
      if (pred && pred.points.length > 0) {
        const info = this.predictor.getVesselInfo(mmsi);
        predictions.push({ ...pred, info });
      }
    }

    const newAlerts = [];

    for (let i = 0; i < predictions.length; i++) {
      for (let j = i + 1; j < predictions.length; j++) {
        const predA = predictions[i];
        const predB = predictions[j];

        if (!predA.info || !predB.info) continue;

        const collision = this.findClosestApproach(predA, predB);
        if (!collision) continue;

        if (collision.distance < COLLISION_DISTANCE_THRESHOLD_DEG &&
            collision.timeDiff < COLLISION_TIME_THRESHOLD_SEC) {

          const alertKey = this.getAlertKey(predA.mmsi, predB.mmsi);
          const existingAlert = this.activeAlerts.get(alertKey);

          if (!existingAlert || (Date.now() - existingAlert.timestamp > ALERT_COOLDOWN_MS)) {
            const alert = {
              id: `alert_${Date.now()}_${predA.mmsi}_${predB.mmsi}`,
              type: 'collision_warning',
              timestamp: Date.now(),
              vessel1: {
                mmsi: predA.mmsi,
                name: predA.info.name || 'Unknown',
                shipType: predA.info.shipType,
                trajectory: this.simplifyTrajectory(predA.points),
                arrivalTime: collision.vessel1Time,
                position: collision.vessel1Position
              },
              vessel2: {
                mmsi: predB.mmsi,
                name: predB.info.name || 'Unknown',
                shipType: predB.info.shipType,
                trajectory: this.simplifyTrajectory(predB.points),
                arrivalTime: collision.vessel2Time,
                position: collision.vessel2Position
              },
              crossingPoint: collision.crossingPoint,
              timeDiff: collision.timeDiff,
              distance: collision.distance * 60,
              severity: this.calculateSeverity(collision)
            };

            newAlerts.push(alert);
            this.activeAlerts.set(alertKey, alert);
            this.alertHistory.push(alert);

            if (this.alertHistory.length > 100) {
              this.alertHistory.shift();
            }
          }
        }
      }
    }

    this.cleanupExpiredAlerts();
    return newAlerts;
  }

  findClosestApproach(predA, predB) {
    const pointsA = predA.points;
    const pointsB = predB.points;

    let minDist = Infinity;
    let bestResult = null;

    for (const pA of pointsA) {
      for (const pB of pointsB) {
        const dist = this.haversineDistanceDeg(pA.lon, pA.lat, pB.lon, pB.lat);
        if (dist < minDist) {
          minDist = dist;
          bestResult = {
            distance: dist,
            timeDiff: Math.abs(pA.timeOffset - pB.timeOffset),
            crossingPoint: {
              lon: (pA.lon + pB.lon) / 2,
              lat: (pA.lat + pB.lat) / 2
            },
            vessel1Position: { lon: pA.lon, lat: pA.lat },
            vessel2Position: { lon: pB.lon, lat: pB.lat },
            vessel1Time: pA.timeOffset,
            vessel2Time: pB.timeOffset
          };
        }
      }
    }

    if (!bestResult) return null;

    if (bestResult.distance > COLLISION_DISTANCE_THRESHOLD_DEG * 2) return null;

    return bestResult;
  }

  haversineDistanceDeg(lon1, lat1, lon2, lat2) {
    const dlat = lat2 - lat1;
    const dlon = lon2 - lon1;
    return Math.sqrt(dlat * dlat + dlon * dlon * Math.cos(lat1 * Math.PI / 180) * Math.cos(lat1 * Math.PI / 180));
  }

  calculateSeverity(collision) {
    const timeDiffMin = collision.timeDiff / 60;
    const distanceNm = collision.distance * 60;

    if (timeDiffMin < 1 && distanceNm < 0.2) return 'critical';
    if (timeDiffMin < 2 && distanceNm < 0.3) return 'high';
    if (timeDiffMin < 3) return 'medium';
    return 'low';
  }

  simplifyTrajectory(points) {
    if (points.length <= 10) return points.map(p => ({ lon: p.lon, lat: p.lat, timeOffset: p.timeOffset }));

    const step = Math.floor(points.length / 10);
    const simplified = [];
    for (let i = 0; i < points.length; i += step) {
      simplified.push({ lon: points[i].lon, lat: points[i].lat, timeOffset: points[i].timeOffset });
    }
    const last = points[points.length - 1];
    if (simplified[simplified.length - 1] !== last) {
      simplified.push({ lon: last.lon, lat: last.lat, timeOffset: last.timeOffset });
    }
    return simplified;
  }

  getAlertKey(mmsi1, mmsi2) {
    return mmsi1 < mmsi2 ? `${mmsi1}_${mmsi2}` : `${mmsi2}_${mmsi1}`;
  }

  cleanupExpiredAlerts() {
    const now = Date.now();
    for (const [key, alert] of this.activeAlerts) {
      if (now - alert.timestamp > ALERT_COOLDOWN_MS * 2) {
        this.activeAlerts.delete(key);
      }
    }
  }

  getActiveAlerts() {
    return Array.from(this.activeAlerts.values());
  }

  getAlertHistory() {
    return this.alertHistory;
  }
}

module.exports = CollisionDetector;
