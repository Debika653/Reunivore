import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import pool from './db.js';
import { parsePoliceStationCsv } from './policeStations.js';

const input = process.argv[2];

if (!input) {
  console.error('Usage: npm run import:police-stations -- <path-to-csv>');
  process.exitCode = 1;
} else {
  let connection;
  try {
    const csv = await fs.readFile(path.resolve(input));
    const rows = parsePoliceStationCsv(csv);
    const result = { imported: 0, duplicates: [], invalid: [] };
    connection = await pool.getConnection();
    await connection.beginTransaction();

    for (const row of rows) {
      if (row.error) {
        result.invalid.push(`Line ${row.line}: ${row.error}`);
        continue;
      }
      const { station } = row;
      const [existing] = await connection.execute(
        `SELECT id FROM police_stations
         WHERE LOWER(station_name) = LOWER(?) AND pincode = ?
           AND COALESCE(phone, '') = COALESCE(?, '')
         LIMIT 1`,
        [station.station_name, station.pincode, station.phone || null]
      );
      if (existing.length) {
        result.duplicates.push(`Line ${row.line}: ${station.station_name} (${station.pincode}) already exists.`);
        continue;
      }
      await connection.execute(
        `INSERT INTO police_stations
          (station_name, state, district, city, pincode, address, phone, alternative_phone,
           latitude, longitude, source_url, last_verified_at, is_verified, is_demo, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE, FALSE, TRUE)`,
        [
          station.station_name,
          station.state,
          station.district,
          station.city || null,
          station.pincode,
          station.address,
          station.phone || null,
          station.alternative_phone || null,
          station.latitude || null,
          station.longitude || null,
          station.source_url,
          station.last_verified_at || null
        ]
      );
      result.imported += 1;
    }

    await connection.commit();
    console.log(`Imported ${result.imported} police station record(s); imported records remain unverified.`);
    for (const message of result.duplicates) console.log(`Skipped duplicate: ${message}`);
    for (const message of result.invalid) console.log(`Skipped invalid row: ${message}`);
  } catch (error) {
    if (connection) await connection.rollback();
    console.error(`Police station import failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    connection?.release();
    await pool.end();
  }
}
