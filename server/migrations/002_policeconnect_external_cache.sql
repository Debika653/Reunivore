ALTER TABLE police_stations
  MODIFY COLUMN pincode VARCHAR(6) NULL,
  ADD COLUMN external_phone VARCHAR(30) NULL AFTER alternative_phone,
  ADD COLUMN external_alternative_phone VARCHAR(30) NULL AFTER external_phone,
  ADD COLUMN website VARCHAR(500) NULL AFTER external_alternative_phone,
  ADD COLUMN external_source VARCHAR(40) NULL AFTER source_url,
  ADD COLUMN external_id VARCHAR(190) NULL AFTER external_source,
  ADD COLUMN external_source_url VARCHAR(500) NULL AFTER external_id,
  ADD COLUMN fetched_at DATETIME NULL AFTER external_source_url,
  ADD UNIQUE INDEX uq_station_external_identity (external_source, external_id);

CREATE TABLE IF NOT EXISTS police_station_search_cache (
  search_key CHAR(64) NOT NULL PRIMARY KEY,
  pincode VARCHAR(6) NOT NULL,
  state VARCHAR(100) NULL,
  district VARCHAR(100) NULL,
  city VARCHAR(100) NULL,
  latitude DECIMAL(10, 7) NULL,
  longitude DECIMAL(10, 7) NULL,
  display_name VARCHAR(500) NULL,
  geocode_precision VARCHAR(30) NULL,
  radius_m INT UNSIGNED NULL,
  station_ids JSON NOT NULL,
  warnings JSON NULL,
  fetched_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_station_search_cache_expiry (expires_at),
  INDEX idx_station_search_cache_pincode (pincode)
);
