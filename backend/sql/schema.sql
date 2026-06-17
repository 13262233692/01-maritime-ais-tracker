CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS postgis_topology;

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
);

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
);

CREATE INDEX IF NOT EXISTS idx_vessel_positions_location 
ON vessel_positions USING GIST(location);

CREATE INDEX IF NOT EXISTS idx_vessel_positions_mmsi 
ON vessel_positions(mmsi);

CREATE INDEX IF NOT EXISTS idx_vessel_positions_created_at 
ON vessel_positions(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_vessels_last_seen 
ON vessels(last_seen DESC);
