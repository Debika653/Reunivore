import 'dotenv/config';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import pool from './db.js';

if (!process.argv.includes('--confirm-demo-data')) {
  console.error('This inserts fictional demo cases. Re-run with --confirm-demo-data to continue.');
  process.exitCode = 1;
} else {
  const demoEmail = 'demo.moderator@example.invalid';
  const password = crypto.randomBytes(18).toString('base64url');
  const connection = await pool.getConnection();
  try {
    const [existing] = await connection.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [demoEmail]);
    if (existing.length) {
      throw new Error('Demo records already exist. Skipping to avoid duplicate records.');
    }

    await connection.beginTransaction();
    const passwordHash = await bcrypt.hash(password, 12);
    const [userResult] = await connection.execute(
      'INSERT INTO users (name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?)',
      ['Demo Moderator (Synthetic)', demoEmail, '000-000-0000', passwordHash, 'admin']
    );

    const cases = [
      {
        personName: 'DEMO - Alex Example (fictional)',
        age: 32,
        gender: 'Unknown',
        location: 'Fictional Sample Town, Demo District',
        daysAgo: 3,
        status: 'approved'
      },
      {
        personName: 'DEMO - Riley Sample (fictional)',
        age: 27,
        gender: 'Unknown',
        location: 'Imaginary North Quarter, Demo City',
        daysAgo: 1,
        status: 'pending'
      }
    ];
    const caseIds = [];
    for (const demoCase of cases) {
      const lastSeenDate = new Date(Date.now() - demoCase.daysAgo * 86400000).toISOString().slice(0, 10);
      const [caseResult] = await connection.execute(
        `INSERT INTO cases (user_id, person_name, age, gender, last_seen_location, last_seen_date,
          photo_path, reporter_name, reporter_phone, identity_hint, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userResult.insertId,
          demoCase.personName,
          demoCase.age,
          demoCase.gender,
          demoCase.location,
          lastSeenDate,
          'demo-silhouette.svg',
          'Synthetic Demo Reporter',
          '000-000-0000',
          'Synthetic demo hint only; no identity verification',
          demoCase.status
        ]
      );
      caseIds.push(caseResult.insertId);
      await connection.execute(
        'UPDATE cases SET case_id = ? WHERE id = ?',
        [`REU-${new Date().getFullYear()}-${String(caseResult.insertId).padStart(6, '0')}`, caseResult.insertId]
      );
      await connection.execute(
        'INSERT INTO case_events (case_id, event_type, description) VALUES (?, ?, ?)',
        [caseResult.insertId, 'submitted', 'Synthetic demo report submitted; not a real missing-person report']
      );
      if (demoCase.status === 'approved') {
        await connection.execute(
          'INSERT INTO case_events (case_id, event_type, description) VALUES (?, ?, ?)',
          [caseResult.insertId, 'approved', 'Synthetic demo report approved for UI testing only']
        );
      }
    }

    await connection.execute(
      `INSERT INTO sightings (case_id, user_id, location, sighted_at, details, status)
       VALUES (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?)`,
      [
        caseIds[0], userResult.insertId, 'Fictional Sample Town, Demo District',
        new Date(Date.now() - 2 * 86400000), 'Synthetic demo sighting; not a real observation', 'approved',
        caseIds[0], userResult.insertId, 'Imaginary North Quarter, Demo City',
        new Date(Date.now() - 86400000), 'Synthetic pending sighting for moderation UI testing', 'pending'
      ]
    );

    await connection.commit();
    console.log('Synthetic demo records added. No real people or police station contacts were inserted.');
    console.log(`Demo login: ${demoEmail}`);
    console.log(`One-time demo password: ${password}`);
    console.log('Change or remove this local-only account before using the database outside development.');
  } catch (error) {
    await connection.rollback();
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    connection.release();
    await pool.end();
  }
}
