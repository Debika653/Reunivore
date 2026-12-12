import { createHash } from 'node:crypto';
import { areDuplicateStations } from './policeConnect.js';

const stationColumns = `
  id, station_name, state, district, city, pincode, address, phone, alternative_phone,
  external_phone, external_alternative_phone, website, latitude, longitude, source_url,
  external_source, external_id, external_source_url, fetched_at, last_verified_at,
  is_verified, is_demo, is_active
`;

function normalized(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function safeNumber(value, minimum, maximum) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= minimum && number <= maximum ? number : null;
}

function safeText(value, maximum) {
  return String(value || '').trim().slice(0, maximum);
}

function decodeJson(value, fallback) {
  if (Array.isArray(value)) return value;
  try {
    return JSON.parse(value || 'null') || fallback;
  } catch {
    return fallback;
  }
}

export function policeStationSearchKey(filters) {
  return createHash('sha256').update(JSON.stringify([
    filters.pincode,
    normalized(filters.state),
    normalized(filters.district),
    normalized(filters.city)
  ])).digest('hex');
}

export async function findRelevantStoredStations(pool, filters) {
  const where = ['is_active = TRUE'];
  const params = [];
  if (filters.pincode) {
    where.push('pincode = ?');
    params.push(filters.pincode);
  }
  for (const field of ['state', 'district', 'city']) {
    if (filters[field]) {
      where.push(`${field} LIKE ?`);
      params.push(`%${filters[field]}%`);
    }
  }
  const [exactRows] = await pool.execute(
    `SELECT ${stationColumns} FROM police_stations
     WHERE ${where.join(' AND ')}
     ORDER BY is_verified DESC, fetched_at DESC, station_name ASC LIMIT 100`,
    params
  );
  if (exactRows.length || !filters.pincode ||
      (!filters.state && !filters.district && !filters.city)) {
    return exactRows.map((row) => ({ ...row, pincode_match: true }));
  }

  const locationConditions = ['is_active = TRUE'];
  const locationParams = [];
  for (const field of ['state', 'district', 'city']) {
    if (filters[field]) {
      locationConditions.push(`${field} LIKE ?`);
      locationParams.push(`%${filters[field]}%`);
    }
  }
  const [locationRows] = await pool.execute(
    `SELECT ${stationColumns} FROM police_stations
     WHERE ${locationConditions.join(' AND ')}
     ORDER BY is_verified DESC, fetched_at DESC, station_name ASC LIMIT 100`,
    locationParams
  );
  return locationRows.map((row) => ({
    ...row,
    pincode_match: row.pincode ? row.pincode === filters.pincode : undefined
  }));
}

export async function findVerifiedStationsWithCoordinates(pool) {
  const [rows] = await pool.execute(
    `SELECT ${stationColumns} FROM police_stations
     WHERE is_active = TRUE AND is_verified = TRUE AND is_demo = FALSE
       AND latitude IS NOT NULL AND longitude IS NOT NULL
     ORDER BY station_name ASC LIMIT 1000`
  );
  return rows;
}

export async function findActiveStationsWithCoordinates(pool, pincode) {
  const [rows] = await pool.execute(
    `SELECT ${stationColumns} FROM police_stations
     WHERE is_active = TRUE AND is_demo = FALSE
       AND latitude IS NOT NULL AND longitude IS NOT NULL
     ORDER BY is_verified DESC, fetched_at DESC, station_name ASC LIMIT 1000`
  );
  return rows.map((row) => ({
    ...row,
    pincode_match: row.pincode && pincode ? row.pincode === pincode : undefined
  }));
}

export async function getStationRowsByIds(pool, ids, pincode) {
  const safeIds = [...new Set(ids.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!safeIds.length) return [];
  const [rows] = await pool.execute(
    `SELECT ${stationColumns} FROM police_stations
     WHERE is_active = TRUE AND id IN (${safeIds.map(() => '?').join(',')})`,
    safeIds
  );
  return rows.map((row) => ({
    ...row,
    pincode_match: row.pincode ? row.pincode === pincode : undefined
  }));
}

export async function readPoliceStationSearchCache(pool, searchKey) {
  const [rows] = await pool.execute(
    `SELECT search_key, pincode, state, district, city, latitude, longitude,
      display_name, geocode_precision, radius_m, station_ids, warnings, fetched_at,
      expires_at, expires_at > NOW() AS is_fresh
     FROM police_station_search_cache WHERE search_key = ? LIMIT 1`,
    [searchKey]
  );
  if (!rows.length) return null;
  return {
    ...rows[0],
    station_ids: decodeJson(rows[0].station_ids, []),
    warnings: decodeJson(rows[0].warnings, [])
  };
}

export async function writePoliceStationSearchCache(pool, data) {
  await pool.execute(
    `INSERT INTO police_station_search_cache
      (search_key, pincode, state, district, city, latitude, longitude, display_name,
       geocode_precision, radius_m, station_ids, warnings, fetched_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL 6 HOUR))
     ON DUPLICATE KEY UPDATE
       pincode = VALUES(pincode),
       state = VALUES(state),
       district = VALUES(district),
       city = VALUES(city),
       latitude = VALUES(latitude),
       longitude = VALUES(longitude),
       display_name = VALUES(display_name),
       geocode_precision = VALUES(geocode_precision),
       radius_m = VALUES(radius_m),
       station_ids = VALUES(station_ids),
       warnings = VALUES(warnings),
       fetched_at = NOW(),
       expires_at = DATE_ADD(NOW(), INTERVAL 6 HOUR)`,
    [
      data.search_key,
      data.pincode,
      data.state || null,
      data.district || null,
      data.city || null,
      data.latitude,
      data.longitude,
      safeText(data.display_name, 500) || null,
      data.geocode_precision || null,
      data.radius_m,
      JSON.stringify(data.station_ids),
      JSON.stringify(data.warnings)
    ]
  );
}

export async function cacheExternalStations(pool, externalStations, storedStations) {
  const summary = { inserted: 0, updated: 0, reused: 0, station_ids: [] };
  if (!externalStations.length) return summary;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const station of externalStations) {
      if (!station.external_id) continue;
      const source = safeText(station.external_source || 'OpenStreetMap', 40);
      const externalId = safeText(station.external_id, 190);
      const [existingExternal] = await connection.execute(
        'SELECT id FROM police_stations WHERE external_source = ? AND external_id = ? LIMIT 1',
        [source, externalId]
      );
      if (existingExternal.length) {
        const id = existingExternal[0].id;
        await connection.execute(
          `UPDATE police_stations SET
            station_name = IF(is_verified = TRUE, station_name, ?),
            state = IF(is_verified = TRUE, state, ?),
            district = IF(is_verified = TRUE, district, ?),
            city = IF(is_verified = TRUE, city, ?),
            pincode = IF(is_verified = TRUE, pincode, ?),
            address = IF(is_verified = TRUE, address, ?),
            external_phone = ?,
            external_alternative_phone = ?,
            website = IF(is_verified = TRUE, website, ?),
            latitude = IF(is_verified = TRUE, latitude, ?),
            longitude = IF(is_verified = TRUE, longitude, ?),
            source_url = IF(is_verified = TRUE, source_url, ?),
            external_source_url = ?,
            fetched_at = NOW(),
            is_active = IF(is_verified = TRUE, is_active, TRUE)
           WHERE id = ?`,
          [
            safeText(station.station_name, 160),
            safeText(station.state, 100),
            safeText(station.district, 100),
            safeText(station.city, 100) || null,
            /^\d{6}$/.test(String(station.pincode || '')) ? station.pincode : null,
            safeText(station.address, 255),
            safeText(station.phone, 30) || null,
            safeText(station.alternative_phone, 30) || null,
            safeText(station.website, 500) || null,
            safeNumber(station.latitude, -90, 90),
            safeNumber(station.longitude, -180, 180),
            safeText(station.source_url, 500) || null,
            safeText(station.source_url, 500) || null,
            id
          ]
        );
        summary.updated += 1;
        summary.station_ids.push(id);
        continue;
      }

      const duplicate = storedStations.find((stored) => areDuplicateStations(stored, station));
      if (duplicate) {
        const [linked] = await connection.execute(
          `UPDATE police_stations SET external_source = ?, external_id = ?,
            external_phone = ?, external_alternative_phone = ?,
            website = COALESCE(website, ?), external_source_url = ?, fetched_at = NOW(),
            latitude = COALESCE(latitude, ?), longitude = COALESCE(longitude, ?)
           WHERE id = ? AND (external_id IS NULL OR
             (external_source = ? AND external_id = ?))`,
          [
            source,
            externalId,
            safeText(station.phone, 30) || null,
            safeText(station.alternative_phone, 30) || null,
            safeText(station.website, 500) || null,
            safeText(station.source_url, 500) || null,
            safeNumber(station.latitude, -90, 90),
            safeNumber(station.longitude, -180, 180),
            duplicate.id,
            source,
            externalId
          ]
        );
        if (linked.affectedRows) {
          summary.updated += 1;
          summary.station_ids.push(duplicate.id);
          continue;
        }
      }

      const [insert] = await connection.execute(
        `INSERT INTO police_stations
          (station_name, state, district, city, pincode, address, phone, alternative_phone,
           external_phone, external_alternative_phone, website, latitude, longitude, source_url,
           external_source, external_id, external_source_url, fetched_at, is_verified, is_demo, is_active)
         VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), FALSE, FALSE, TRUE)
         ON DUPLICATE KEY UPDATE
           id = LAST_INSERT_ID(id),
           station_name = IF(is_verified = TRUE, station_name, VALUES(station_name)),
           state = IF(is_verified = TRUE, state, VALUES(state)),
           district = IF(is_verified = TRUE, district, VALUES(district)),
           city = IF(is_verified = TRUE, city, VALUES(city)),
           pincode = IF(is_verified = TRUE, pincode, VALUES(pincode)),
           address = IF(is_verified = TRUE, address, VALUES(address)),
           external_phone = VALUES(external_phone),
           external_alternative_phone = VALUES(external_alternative_phone),
           website = IF(is_verified = TRUE, website, VALUES(website)),
           latitude = IF(is_verified = TRUE, latitude, VALUES(latitude)),
           longitude = IF(is_verified = TRUE, longitude, VALUES(longitude)),
           source_url = IF(is_verified = TRUE, source_url, VALUES(source_url)),
           external_source_url = VALUES(external_source_url),
           fetched_at = NOW(),
           is_active = IF(is_verified = TRUE, is_active, TRUE)`,
        [
          safeText(station.station_name, 160) || 'Police station (name unavailable)',
          safeText(station.state, 100),
          safeText(station.district, 100),
          safeText(station.city, 100) || null,
          /^\d{6}$/.test(String(station.pincode || '')) ? station.pincode : null,
          safeText(station.address, 255) || 'Address unavailable from OpenStreetMap',
          safeText(station.phone, 30) || null,
          safeText(station.alternative_phone, 30) || null,
          safeText(station.website, 500) || null,
          safeNumber(station.latitude, -90, 90),
          safeNumber(station.longitude, -180, 180),
          safeText(station.source_url, 500) || null,
          source,
          externalId,
          safeText(station.source_url, 500) || null
        ]
      );
      const id = insert.insertId;
      if (insert.affectedRows === 1) summary.inserted += 1;
      else summary.updated += 1;
      summary.station_ids.push(id);
    }
    await connection.commit();
    summary.station_ids = [...new Set(summary.station_ids.map(Number).filter(Number.isSafeInteger))];
    return summary;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
