const { Pool } = require('pg');

class Database {
  constructor(config) {
    this.pool = new Pool(config);
    this.pool.on('error', (err) => {
      console.error('[DB] Unexpected error on idle client', err.message);
    });
  }

  async init() {
    try {
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS vessels (
          mmsi VARCHAR(9) PRIMARY KEY,
          name VARCHAR(128),
          callsign VARCHAR(42),
          imo BIGINT,
          ship_type INTEGER,
          dimensions JSONB,
          class VARCHAR(2),
          first_seen TIMESTAMPTZ DEFAULT NOW(),
          last_seen TIMESTAMPTZ DEFAULT NOW(),
          static_data JSONB
        )
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS vessel_positions (
          id BIGSERIAL PRIMARY KEY,
          mmsi VARCHAR(9) NOT NULL,
          location GEOGRAPHY(Point, 4326),
          latitude DOUBLE PRECISION,
          longitude DOUBLE PRECISION,
          sog DOUBLE PRECISION,
          cog DOUBLE PRECISION,
          heading INTEGER,
          nav_status INTEGER,
          rot DOUBLE PRECISION,
          timestamp_received BIGINT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      await this.pool.query(`
        CREATE INDEX IF NOT EXISTS idx_vessel_positions_location 
        ON vessel_positions USING GIST(location)
      `);

      await this.pool.query(`
        CREATE INDEX IF NOT EXISTS idx_vessel_positions_mmsi 
        ON vessel_positions(mmsi)
      `);

      await this.pool.query(`
        CREATE INDEX IF NOT EXISTS idx_vessel_positions_created_at 
        ON vessel_positions(created_at DESC)
      `);

      console.log('[DB] Database initialized');
    } catch (err) {
      console.error('[DB] Initialization error:', err.message);
      throw err;
    }
  }

  async upsertVessel(mmsi, staticData) {
    const query = `
      INSERT INTO vessels (mmsi, name, callsign, imo, ship_type, dimensions, class, static_data, last_seen)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, NOW())
      ON CONFLICT (mmsi) DO UPDATE SET
        name = COALESCE(EXCLUDED.name, vessels.name),
        callsign = COALESCE(EXCLUDED.callsign, vessels.callsign),
        imo = COALESCE(EXCLUDED.imo, vessels.imo),
        ship_type = COALESCE(EXCLUDED.ship_type, vessels.ship_type),
        dimensions = COALESCE(EXCLUDED.dimensions, vessels.dimensions),
        class = COALESCE(EXCLUDED.class, vessels.class),
        static_data = COALESCE(vessels.static_data, '{}'::jsonb) || COALESCE(EXCLUDED.static_data, '{}'::jsonb),
        last_seen = NOW()
      RETURNING *
    `;

    const values = [
      mmsi,
      staticData.name || null,
      staticData.callsign || null,
      staticData.imo || null,
      staticData.shipType || null,
      staticData.dimensions ? JSON.stringify(staticData.dimensions) : null,
      staticData.class || null,
      JSON.stringify(staticData)
    ];

    const result = await this.pool.query(query, values);
    return result.rows[0];
  }

  async insertPosition(data) {
    const query = `
      INSERT INTO vessel_positions 
        (mmsi, location, latitude, longitude, sog, cog, heading, nav_status, rot, timestamp_received)
      VALUES (
        $1,
        ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
        $3, $2, $4, $5, $6, $7, $8, $9
      )
    `;

    const values = [
      data.mmsi,
      data.longitude,
      data.latitude,
      data.sog,
      data.cog,
      data.heading,
      data.navStatus,
      data.rot,
      data.timestamp_received
    ];

    await this.pool.query(query, values);
    await this.updateVesselLastSeen(data.mmsi);
  }

  async updateVesselLastSeen(mmsi) {
    const query = `
      INSERT INTO vessels (mmsi, last_seen)
      VALUES ($1, NOW())
      ON CONFLICT (mmsi) DO UPDATE SET last_seen = NOW()
    `;
    await this.pool.query(query, [mmsi]);
  }

  async getActiveVessels(minutesAgo = 30) {
    const query = `
      SELECT DISTINCT ON (v.mmsi)
        v.mmsi,
        v.name,
        v.callsign,
        v.imo,
        v.ship_type,
        v.dimensions,
        v.class,
        v.last_seen,
        ST_X(p.location::geometry) as longitude,
        ST_Y(p.location::geometry) as latitude,
        p.sog,
        p.cog,
        p.heading,
        p.nav_status
      FROM vessels v
      LEFT JOIN vessel_positions p ON p.mmsi = v.mmsi
      WHERE v.last_seen > NOW() - INTERVAL '${minutesAgo} minutes'
      ORDER BY v.mmsi, p.created_at DESC
    `;

    const result = await this.pool.query(query);
    return result.rows;
  }

  async getVesselTrack(mmsi, hours = 4) {
    const query = `
      SELECT 
        ST_X(location::geometry) as longitude,
        ST_Y(location::geometry) as latitude,
        sog,
        cog,
        heading,
        created_at
      FROM vessel_positions
      WHERE mmsi = $1 AND created_at > NOW() - INTERVAL '${hours} hours'
      ORDER BY created_at ASC
    `;

    const result = await this.pool.query(query, [mmsi]);
    return result.rows;
  }

  async close() {
    await this.pool.end();
    console.log('[DB] Connection pool closed');
  }
}

module.exports = Database;
