class KalmanFilter {
  constructor(options = {}) {
    this.processNoise = options.processNoise || 0.01;
    this.measurementNoise = options.measurementNoise || 0.005;
    this.initialCovariance = options.initialCovariance || 100;

    this.state = null;
    this.covariance = null;
    this.initialized = false;
  }

  initialize(lon, lat, sog, cog) {
    const vlon = sog * Math.sin(cog * Math.PI / 180) / 60;
    const vlat = sog * Math.cos(cog * Math.PI / 180) / 60;

    this.state = [lon, lat, vlon, vlat];
    this.covariance = [
      [this.initialCovariance, 0, 0, 0],
      [0, this.initialCovariance, 0, 0],
      [0, 0, this.initialCovariance, 0],
      [0, 0, 0, this.initialCovariance]
    ];
    this.initialized = true;
  }

  update(lon, lat, sog, cog, dt) {
    if (!this.initialized) {
      this.initialize(lon, lat, sog, cog);
      return { lon, lat, sog, cog };
    }

    if (!dt || dt <= 0) dt = 1;

    this.predict(dt);

    const vlon = sog * Math.sin(cog * Math.PI / 180) / 60;
    const vlat = sog * Math.cos(cog * Math.PI / 180) / 60;
    const z = [lon, lat, vlon, vlat];

    this.correct(z);

    const filteredLon = this.state[0];
    const filteredLat = this.state[1];
    const filteredVlon = this.state[2];
    const filteredVlat = this.state[3];

    const filteredCog = (Math.atan2(filteredVlon, filteredVlat) * 180 / Math.PI + 360) % 360;
    const filteredSog = Math.sqrt(filteredVlon * filteredVlon + filteredVlat * filteredVlat) * 60;

    return {
      lon: filteredLon,
      lat: filteredLat,
      sog: filteredSog,
      cog: filteredCog
    };
  }

  predict(dt) {
    const F = this.getStateTransitionMatrix(dt);
    const Q = this.getProcessNoiseMatrix(dt);

    const newState = this.multiplyMatrixVector(F, this.state);
    const newCov = this.addMatrices(
      this.multiplyMatrices(this.multiplyMatrices(F, this.covariance), this.transpose(F)),
      Q
    );

    this.state = newState;
    this.covariance = newCov;
  }

  correct(z) {
    const H = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1]
    ];

    const R = [
      [this.measurementNoise, 0, 0, 0],
      [0, this.measurementNoise, 0, 0],
      [0, 0, this.measurementNoise * 10, 0],
      [0, 0, 0, this.measurementNoise * 10]
    ];

    const y = this.subtractVectors(z, this.multiplyMatrixVector(H, this.state));

    const S = this.addMatrices(
      this.multiplyMatrices(this.multiplyMatrices(H, this.covariance), this.transpose(H)),
      R
    );

    const K = this.multiplyMatrices(
      this.multiplyMatrices(this.covariance, this.transpose(H)),
      this.invertMatrix(S)
    );

    this.state = this.addVectors(this.state, this.multiplyMatrixVector(K, y));
    this.covariance = this.subtractMatrices(
      this.covariance,
      this.multiplyMatrices(this.multiplyMatrices(K, H), this.covariance)
    );
  }

  getState() {
    if (!this.initialized) return null;
    return {
      lon: this.state[0],
      lat: this.state[1],
      vlon: this.state[2],
      vlat: this.state[3]
    };
  }

  getStateTransitionMatrix(dt) {
    return [
      [1, 0, dt, 0],
      [0, 1, 0, dt],
      [0, 0, 1, 0],
      [0, 0, 0, 1]
    ];
  }

  getProcessNoiseMatrix(dt) {
    const q = this.processNoise;
    const dt2 = dt * dt;
    const dt3 = dt2 * dt;
    const dt4 = dt3 * dt;

    return [
      [dt4 / 4, 0, dt3 / 2, 0],
      [0, dt4 / 4, 0, dt3 / 2],
      [dt3 / 2, 0, dt2, 0],
      [0, dt3 / 2, 0, dt2]
    ].map(row => row.map(v => v * q));
  }

  multiplyMatrices(a, b) {
    const rows = a.length;
    const cols = b[0].length;
    const result = [];
    for (let i = 0; i < rows; i++) {
      result[i] = [];
      for (let j = 0; j < cols; j++) {
        let sum = 0;
        for (let k = 0; k < a[0].length; k++) {
          sum += a[i][k] * b[k][j];
        }
        result[i][j] = sum;
      }
    }
    return result;
  }

  multiplyMatrixVector(m, v) {
    return m.map(row => row.reduce((sum, val, j) => sum + val * v[j], 0));
  }

  transpose(m) {
    return m[0].map((_, j) => m.map(row => row[j]));
  }

  addMatrices(a, b) {
    return a.map((row, i) => row.map((val, j) => val + b[i][j]));
  }

  subtractMatrices(a, b) {
    return a.map((row, i) => row.map((val, j) => val - b[i][j]));
  }

  addVectors(a, b) {
    return a.map((val, i) => val + b[i]);
  }

  subtractVectors(a, b) {
    return a.map((val, i) => val - b[i]);
  }

  invertMatrix(m) {
    const n = m.length;
    const aug = m.map((row, i) => {
      const identityRow = new Array(n).fill(0);
      identityRow[i] = 1;
      return [...row, ...identityRow];
    });

    for (let i = 0; i < n; i++) {
      let maxRow = i;
      for (let k = i + 1; k < n; k++) {
        if (Math.abs(aug[k][i]) > Math.abs(aug[maxRow][i])) maxRow = k;
      }
      [aug[i], aug[maxRow]] = [aug[maxRow], aug[i]];

      const pivot = aug[i][i];
      if (Math.abs(pivot) < 1e-10) continue;

      for (let j = i; j < 2 * n; j++) {
        aug[i][j] /= pivot;
      }

      for (let k = 0; k < n; k++) {
        if (k === i) continue;
        const factor = aug[k][i];
        for (let j = i; j < 2 * n; j++) {
          aug[k][j] -= factor * aug[i][j];
        }
      }
    }

    return aug.map(row => row.slice(n));
  }
}

module.exports = KalmanFilter;
