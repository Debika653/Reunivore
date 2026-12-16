CREATE DATABASE IF NOT EXISTS reunivore_registry_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE reunivore_registry_db;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  phone VARCHAR(30) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('user', 'admin') NOT NULL DEFAULT 'user',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cases (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  case_id VARCHAR(20) NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  person_name VARCHAR(160) NOT NULL,
  age SMALLINT UNSIGNED NOT NULL,
  gender ENUM('Woman', 'Man', 'Non-binary', 'Unknown') NOT NULL,
  last_seen_location VARCHAR(255) NOT NULL,
  last_seen_date DATE NOT NULL,
  photo_path VARCHAR(255) NOT NULL,
  reporter_name VARCHAR(120) NOT NULL,
  reporter_phone VARCHAR(30) NOT NULL,
  identity_hint VARCHAR(100) NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  moderation_note VARCHAR(500) NULL,
  deleted_at TIMESTAMP NULL DEFAULT NULL,
  deleted_by_admin_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_cases_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_cases_deleted_by_admin FOREIGN KEY (deleted_by_admin_id) REFERENCES users(id) ON DELETE RESTRICT,
  UNIQUE INDEX uq_cases_case_id (case_id),
  INDEX idx_cases_public (status, person_name, age, gender),
  INDEX idx_cases_location (last_seen_location),
  INDEX idx_cases_owner (user_id, created_at),
  INDEX idx_cases_deleted (deleted_at)
);

CREATE TABLE IF NOT EXISTS sightings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  case_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  location VARCHAR(255) NOT NULL,
  sighted_at DATETIME NOT NULL,
  details TEXT NOT NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sightings_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE,
  CONSTRAINT fk_sightings_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_sightings_case (case_id, status, sighted_at),
  INDEX idx_sightings_owner (user_id, created_at)
);

CREATE TABLE IF NOT EXISTS case_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  case_id BIGINT UNSIGNED NOT NULL,
  event_type VARCHAR(40) NOT NULL,
  description VARCHAR(500) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_events_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE,
  INDEX idx_events_timeline (case_id, created_at)
);

CREATE TABLE IF NOT EXISTS police_stations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  station_name VARCHAR(160) NOT NULL,
  state VARCHAR(100) NOT NULL,
  district VARCHAR(100) NOT NULL,
  city VARCHAR(100) NULL,
  pincode VARCHAR(6) NULL,
  address VARCHAR(255) NOT NULL,
  phone VARCHAR(30) NULL,
  alternative_phone VARCHAR(30) NULL,
  external_phone VARCHAR(30) NULL,
  external_alternative_phone VARCHAR(30) NULL,
  website VARCHAR(500) NULL,
  latitude DECIMAL(10, 7) NULL,
  longitude DECIMAL(10, 7) NULL,
  source_url VARCHAR(500) NULL,
  external_source VARCHAR(40) NULL,
  external_id VARCHAR(190) NULL,
  external_source_url VARCHAR(500) NULL,
  fetched_at DATETIME NULL,
  last_verified_at DATE NULL,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_station_pincode (pincode),
  INDEX idx_station_state (state),
  INDEX idx_station_district (district),
  INDEX idx_station_city (city),
  UNIQUE INDEX uq_station_external_identity (external_source, external_id)
);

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
