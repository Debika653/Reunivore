import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import morgan from 'morgan';
import pool from './db.js';
import { createToken, optionalAuth, requireAdmin, requireAuth } from './auth.js';
import { parsePoliceStationCsv, validatePoliceStation } from './policeStations.js';
import {
  findOpenStreetMapStations,
  geocodePincode,
  haversineDistanceKm,
  mergePoliceStations
} from './policeConnect.js';
import {
  cacheExternalStations,
  findActiveStationsWithCoordinates,
  findRelevantStoredStations,
  findVerifiedStationsWithCoordinates,
  getStationRowsByIds,
  policeStationSearchKey,
  readPoliceStationSearchCache,
  writePoliceStationSearchCache
} from './policeStationRepository.js';
import { sanitizeUploadedPhoto } from './photoSanitizer.js';

const app = express();
const port = Number(process.env.PORT || 4000);
const here = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.resolve(here, '../uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const CASE_PROGRESS_STATUSES = new Set([
  'Awaiting Investigation Update',
  'Tracing in Progress',
  'Lead Received',
  'Lead Under Verification',
  'Investigation Ongoing',
  'Person Found',
  'Case Closed',
  'On Hold'
]);
const DEFAULT_CASE_PROGRESS_STATUS = 'Awaiting Investigation Update';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be set to a random value at least 32 characters long.');
}

app.disable('x-powered-by');
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    if (process.env.NODE_ENV !== 'production' &&
        /^https?:\/\/(localhost|127\.0\.0\.1|172\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Not allowed by CORS'));
  }
}));
app.use(express.json({ limit: '1mb' }));
app.use(morgan('tiny'));
app.use('/uploads', express.static(uploadDir, { maxAge: '1d', immutable: true }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 }));
const policeSearchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many station searches. Please wait a few minutes and try again.' }
});

const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      return callback(new Error('Please upload a JPEG, PNG, or WebP image.'));
    }
    return callback(null, true);
  }
});

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (path.extname(file.originalname).toLowerCase() !== '.csv') {
      return callback(new Error('Please upload a .csv file.'));
    }
    return callback(null, true);
  }
});

function validText(value, maxLength) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maxLength;
}

function validDatabaseId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
}

function validAge(value) {
  return /^\d{1,3}$/.test(String(value ?? '')) && Number(value) <= 120;
}

function validDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value &&
    value <= new Date().toISOString().slice(0, 10);
}

function validDateTime(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value || '')) return false;
  const [day, time] = value.split('T');
  const [year, month, date] = day.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const parsed = new Date(year, month - 1, date, hour, minute);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 &&
    parsed.getDate() === date && parsed.getHours() === hour &&
    parsed.getMinutes() === minute && parsed <= new Date();
}

function validImage(file) {
  if (!file) return false;
  const bytes = file.buffer;
  if (file.mimetype === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (file.mimetype === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return file.mimetype === 'image/webp' &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP';
}

async function generateCaseId(connection) {
  const year = new Date().getFullYear();
  const prefix = `REU-${year}-`;
  const [rows] = await connection.execute(
    `SELECT case_id FROM cases
     WHERE case_id LIKE ?
     ORDER BY case_id DESC LIMIT 1 FOR UPDATE`,
    [`${prefix}%`]
  );
  let sequence = 0;
  if (rows[0]?.case_id) {
    const match = rows[0].case_id.match(/(\d{6})$/);
    if (match) sequence = Number(match[1]);
  }
  return `${prefix}${String(sequence + 1).padStart(6, '0')}`;
}

function normalizeCase(row, includePrivate = false) {
  const item = {
    id: row.id,
    case_id: row.case_id,
    person_name: row.person_name,
    age: row.age,
    gender: row.gender,
    last_seen_location: row.last_seen_location,
    last_seen_date: row.last_seen_date,
    photo_url: `/uploads/${row.photo_path}`,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
  if (includePrivate) {
    Object.assign(item, {
      reporter_name: row.reporter_name,
      reporter_phone: row.reporter_phone,
      identity_hint: row.identity_hint,
      moderation_note: row.moderation_note
    });
  }
  return item;
}

function publicCaseConditions(query) {
  const conditions = ['c.status = ?', 'c.deleted_at IS NULL'];
  const params = ['approved'];
  if (query.case_id) {
    conditions.push('c.case_id = ?');
    params.push(query.case_id.trim().toUpperCase());
  }
  if (query.name) {
    conditions.push('c.person_name LIKE ?');
    params.push(`%${query.name.trim()}%`);
  }
  if (query.gender) {
    conditions.push('c.gender = ?');
    params.push(query.gender);
  }
  if (query.location) {
    conditions.push('c.last_seen_location LIKE ?');
    params.push(`%${query.location.trim()}%`);
  }
  if (query.age && Number.isInteger(Number(query.age))) {
    conditions.push('c.age = ?');
    params.push(Number(query.age));
  }
  return { where: conditions.join(' AND '), params };
}

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ status: 'ok' });
  } catch (error) {
    console.error('Database health check failed:', error.message);
    return res.status(503).json({ status: 'unavailable', error: 'Database connection failed.' });
  }
});

app.post('/api/auth/register', async (req, res, next) => {
  const { name, email, phone, password } = req.body || {};
  if (!validText(name, 120) || !validText(email, 190) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !validText(phone, 30) || typeof password !== 'string' || password.length < 10 || password.length > 128) {
    return res.status(400).json({ error: 'Enter a name, valid email, phone number, and password (10–128 characters).' });
  }
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const [result] = await pool.execute(
      'INSERT INTO users (name, email, phone, password_hash) VALUES (?, ?, ?, ?)',
      [name.trim(), email.trim().toLowerCase(), phone.trim(), passwordHash]
    );
    const user = { id: result.insertId, name: name.trim(), email: email.trim().toLowerCase(), role: 'user' };
    return res.status(201).json({ token: createToken(user), user });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'An account with this email already exists.' });
    return next(error);
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  const { email, password } = req.body || {};
  if (!validText(email, 190) || typeof password !== 'string') {
    return res.status(400).json({ error: 'Enter your email and password.' });
  }
  try {
    const [rows] = await pool.execute(
      'SELECT id, name, email, role, password_hash FROM users WHERE email = ? LIMIT 1',
      [email.trim().toLowerCase()]
    );
    const userRow = rows[0];
    if (!userRow || !(await bcrypt.compare(password, userRow.password_hash))) {
      return res.status(401).json({ error: 'The email or password is incorrect.' });
    }
    const user = { id: userRow.id, name: userRow.name, email: userRow.email, role: userRow.role };
    return res.json({ token: createToken(user), user });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/cases', async (req, res, next) => {
  const { where, params } = publicCaseConditions(req.query);
  try {
    const [rows] = await pool.execute(
      `SELECT c.id, c.case_id, c.person_name, c.age, c.gender, c.last_seen_location, c.last_seen_date,
        c.photo_path, c.status, c.created_at, c.updated_at
       FROM cases c WHERE ${where} ORDER BY c.last_seen_date DESC, c.created_at DESC LIMIT 100`,
      params
    );
    return res.json(rows.map((row) => normalizeCase(row)));
  } catch (error) {
    return next(error);
  }
});

app.get('/api/cases/duplicates', requireAuth, async (req, res, next) => {
  const { name, age, location } = req.query;
  if (!validText(name, 160) || !validText(location, 255) ||
      !validAge(age)) {
    return res.status(400).json({ error: 'Enter a name, age, and last-seen location to check for possible matches.' });
  }
  try {
    const [rows] = await pool.execute(
      `SELECT id, case_id, person_name, age, gender, last_seen_location, last_seen_date, photo_path,
        status, created_at, updated_at
       FROM cases
       WHERE status = 'approved'
         AND deleted_at IS NULL
         AND age BETWEEN ? AND ?
         AND (person_name LIKE ? OR SOUNDEX(person_name) = SOUNDEX(?))
         AND last_seen_location LIKE ?
       ORDER BY last_seen_date DESC LIMIT 8`,
      [Math.max(0, Number(age) - 2), Math.min(120, Number(age) + 2), `%${name.trim()}%`,
        name.trim(), `%${location.trim()}%`]
    );
    return res.json(rows.map((row) => normalizeCase(row)));
  } catch (error) {
    return next(error);
  }
});

app.post('/api/cases', requireAuth, (req, res, next) => {
  photoUpload.single('photo')(req, res, (error) => {
    if (error) return res.status(400).json({ error: error.message });
    return next();
  });
}, async (req, res, next) => {
  const { person_name, age, gender, last_seen_location, last_seen_date, reporter_name, reporter_phone, identity_hint } = req.body;
  const allowedGenders = ['Woman', 'Man', 'Non-binary', 'Unknown'];
  if (!validImage(req.file) || !validText(person_name, 160) ||
      !validAge(age) ||
      !allowedGenders.includes(gender) || !validText(last_seen_location, 255) ||
      !validDateOnly(last_seen_date) ||
      !validText(reporter_name, 120) || !validText(reporter_phone, 30) ||
      (identity_hint && (typeof identity_hint !== 'string' || identity_hint.length > 100))) {
    return res.status(400).json({ error: 'Complete all required fields and upload a valid JPEG, PNG, or WebP photo.' });
  }

  let photoBuffer;
  try {
    photoBuffer = await sanitizeUploadedPhoto(req.file.buffer, req.file.mimetype);
  } catch {
    return res.status(400).json({ error: 'Upload a valid JPEG, PNG, or WebP photo.' });
  }

  const photoExtensions = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
  const photoFilename = `${crypto.randomUUID()}${photoExtensions[req.file.mimetype]}`;
  const photoPath = path.join(uploadDir, photoFilename);
  let connection;
  try {
    await fs.promises.writeFile(photoPath, photoBuffer, { flag: 'wx' });
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [result] = await connection.execute(
      `INSERT INTO cases (case_id, user_id, person_name, age, gender, last_seen_location, last_seen_date,
        photo_path, reporter_name, reporter_phone, identity_hint)
       VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, person_name.trim(), Number(age), gender, last_seen_location.trim(), last_seen_date,
        photoFilename, reporter_name.trim(), reporter_phone.trim(), identity_hint?.trim() || null]
    );
    const caseId = `REU-${new Date().getFullYear()}-${String(result.insertId).padStart(6, '0')}`;
    await connection.execute('UPDATE cases SET case_id = ? WHERE id = ?', [caseId, result.insertId]);
    await connection.execute(
      'INSERT INTO case_events (case_id, event_type, description) VALUES (?, ?, ?)',
      [result.insertId, 'submitted', 'Report submitted for review']
    );
    await connection.commit();
    return res.status(201).json({ id: result.insertId, case_id: caseId, status: 'pending' });
  } catch (error) {
    if (connection) await connection.rollback();
    await fs.promises.unlink(photoPath).catch(() => {});
    return next(error);
  } finally {
    connection?.release();
  }
});

app.get('/api/cases/:id', optionalAuth, async (req, res, next) => {
  try {
    const lookup = /^REU-\d{4}-\d{6}$/i.test(req.params.id)
      ? ['case_id = ?', [req.params.id.toUpperCase()]]
      : (/^\d+$/.test(req.params.id) ? ['id = ?', [req.params.id]] : null);
    if (!lookup) return res.status(404).json({ error: 'This case could not be found.' });
    const [rows] = await pool.execute(`SELECT * FROM cases WHERE ${lookup[0]} AND deleted_at IS NULL LIMIT 1`, lookup[1]);
    const item = rows[0];
    if (!item || (item.status !== 'approved' && (!req.headers.authorization || req.user?.id !== item.user_id))) {
      return res.status(404).json({ error: 'This case could not be found.' });
    }
    return res.json(normalizeCase(item, item.status !== 'approved' || req.user?.id === item.user_id));
  } catch (error) {
    return next(error);
  }
});

app.get('/api/cases/:id/timeline', optionalAuth, async (req, res, next) => {
  try {
    const lookup = /^REU-\d{4}-\d{6}$/i.test(req.params.id)
      ? ['case_id = ?', [req.params.id.toUpperCase()]]
      : (/^\d+$/.test(req.params.id) ? ['id = ?', [req.params.id]] : null);
    if (!lookup) return res.status(404).json({ error: 'This case could not be found.' });
    const [cases] = await pool.execute(`SELECT id, case_id, status, user_id FROM cases WHERE ${lookup[0]} AND deleted_at IS NULL LIMIT 1`, lookup[1]);
    const item = cases[0];
    const isOwner = item && req.user?.id === item.user_id;
    if (!item || (item.status !== 'approved' && !isOwner)) {
      return res.status(404).json({ error: 'This case could not be found.' });
    }
    const [events] = await pool.execute(
      `SELECT event_type AS type, description, created_at FROM case_events
       WHERE case_id = ? ORDER BY created_at ASC, id ASC`,
      [item.id]
    );
    const [sightings] = await pool.execute(
      `SELECT 'sighting' AS type, CONCAT('Possible sighting reported in ', location) AS description,
        sighted_at AS created_at FROM sightings
       WHERE case_id = ? AND status = 'approved' ORDER BY sighted_at ASC, id ASC`,
      [item.id]
    );
    const [progressUpdates] = await pool.execute(
      `SELECT id, progress_status, public_note AS description, supersedes_id, created_at
       FROM case_progress_updates
       WHERE case_id = ?
       ORDER BY created_at ASC, id ASC`,
      [item.id]
    );
    const progressEvents = progressUpdates.map((update) => ({
      id: update.id,
      type: 'progress',
      progress_status: update.progress_status,
      description: update.description,
      supersedes_id: update.supersedes_id,
      created_at: update.created_at
    }));
    const timeline = [...events, ...sightings, ...progressEvents]
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    return res.json(timeline);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/cases/:id/sightings', requireAuth, async (req, res, next) => {
  const { location, sighted_at, details } = req.body || {};
  if (!validText(location, 255) || !validText(details, 2000) || !validDateTime(sighted_at)) {
    return res.status(400).json({ error: 'Enter a location, date and time, and sighting details.' });
  }
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [cases] = await connection.execute('SELECT id, status FROM cases WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [req.params.id]);
    if (!cases.length || cases[0].status !== 'approved') {
      await connection.rollback();
      return res.status(404).json({ error: 'This case could not be found.' });
    }
    const [result] = await connection.execute(
      'INSERT INTO sightings (case_id, user_id, location, sighted_at, details) VALUES (?, ?, ?, ?, ?)',
      [req.params.id, req.user.id, location.trim(), new Date(sighted_at), details.trim()]
    );
    await connection.commit();
    return res.status(201).json({ id: result.insertId, case_id: cases[0].id, status: 'pending' });
  } catch (error) {
    if (connection) await connection.rollback();
    return next(error);
  } finally {
    connection?.release();
  }
});

app.get('/api/me', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute('SELECT id, name, email, phone, role FROM users WHERE id = ?', [req.user.id]);
    if (!rows.length) return res.status(401).json({ error: 'Please sign in again.' });
    return res.json({ user: rows[0] });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/me/dashboard', requireAuth, async (req, res, next) => {
  try {
    const [cases] = await pool.execute(
      'SELECT * FROM cases WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100',
      [req.user.id]
    );
    const [sightings] = await pool.execute(
      `SELECT s.id, s.case_id, s.location, s.sighted_at, s.details, s.status, s.created_at,
        c.person_name FROM sightings s JOIN cases c ON c.id = s.case_id
       WHERE s.user_id = ? AND c.deleted_at IS NULL ORDER BY s.created_at DESC LIMIT 100`,
      [req.user.id]
    );
    return res.json({
      cases: cases.map((item) => normalizeCase(item, true)),
      sightings
    });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/me/cases/:id/progress', requireAuth, async (req, res, next) => {
  if (!validDatabaseId(req.params.id)) {
    return res.status(404).json({ error: 'This case could not be found.' });
  }
  try {
    const [cases] = await pool.execute(
      `SELECT id, case_id, person_name, status AS moderation_status, created_at
       FROM cases WHERE id = ? AND user_id = ? AND deleted_at IS NULL LIMIT 1`,
      [req.params.id, req.user.id]
    );
    if (!cases.length) return res.status(404).json({ error: 'This case could not be found.' });

    const [updates] = await pool.execute(
      `SELECT id, progress_status, public_note, supersedes_id, created_at
       FROM case_progress_updates
       WHERE case_id = ?
       ORDER BY created_at DESC, id DESC`,
      [req.params.id]
    );
    return res.json({
      case: {
        ...cases[0],
        current_progress_status: updates[0]?.progress_status || DEFAULT_CASE_PROGRESS_STATUS
      },
      latest_update: updates[0] || null,
      updates
    });
  } catch (error) {
    return next(error);
  }
});

async function searchPoliceStations(req, res, next) {
  const filters = {
    pincode: String(req.query.pincode || '').trim(),
    state: String(req.query.state || '').trim(),
    district: String(req.query.district || '').trim(),
    city: String(req.query.city || '').trim()
  };
  if (!/^[1-9]\d{5}$/.test(filters.pincode)) {
    return res.status(400).json({ success: false, error: 'Enter a valid 6-digit pincode.' });
  }
  for (const [key, value] of Object.entries(filters)) {
    if (key !== 'pincode' && value.length > 100) {
      return res.status(400).json({ success: false, error: `${key} must be 100 characters or fewer.` });
    }
  }
  try {
    const searchKey = policeStationSearchKey(filters);
    const storedRows = await findRelevantStoredStations(pool, filters);
    const cachedSearch = await readPoliceStationSearchCache(pool, searchKey);
    const cachedRows = cachedSearch
      ? await getStationRowsByIds(pool, cachedSearch.station_ids, filters.pincode)
      : [];
    if (cachedSearch?.is_fresh) {
      const origin = Number.isFinite(Number(cachedSearch.latitude)) &&
        Number.isFinite(Number(cachedSearch.longitude))
        ? { latitude: Number(cachedSearch.latitude), longitude: Number(cachedSearch.longitude) }
        : null;
      const uniqueRows = [...new Map([...storedRows, ...cachedRows].map((row) => [row.id, row])).values()];
      const stations = mergePoliceStations(uniqueRows, [], origin);
      console.log(`[PoliceConnect] PIN ${filters.pincode}: persistent cache hit; ${stations.length} station record(s), refreshed ${cachedSearch.fetched_at}.`);
      return res.json({
        success: true,
        count: stations.length,
        stations,
        origin: origin ? {
          ...origin,
          display_name: cachedSearch.display_name,
          precision: cachedSearch.geocode_precision
        } : null,
        radius_m: cachedSearch.radius_m,
        warnings: cachedSearch.warnings,
        cached: true,
        external_status: { nominatim: 200, overpass: 200, osm: 200 }
      });
    }

    let origin = null;
    let displayName = '';
    let precision = null;
    let radiusMeters = null;
    let externalStations = [];
    const warnings = [];
    let geocodeStatus = null;
    let overpassStatus = null;
    let overpassHttpStatus = null;
    let osmStatus = null;
    let osmProvider = null;
    let externalSucceeded = false;

    let geocode;
    try {
      geocode = await geocodePincode(filters);
    } catch (error) {
      console.warn(`[PoliceConnect] PIN ${filters.pincode}: Nominatim request failed (${error.response?.status || error.code || 'network error'}).`);
      warnings.push('Location lookup is temporarily unavailable. Showing any relevant cached station records.');
    }
    if (geocode) {
      geocodeStatus = geocode.response_status || null;
      const coordinateLog = geocode.status === 'ok'
        ? `; origin=${geocode.latitude.toFixed(5)},${geocode.longitude.toFixed(5)}`
        : '';
      console.log(`[PoliceConnect] PIN ${filters.pincode}: Nominatim HTTP ${geocodeStatus || 'unavailable'}; geocode=${geocode.status}; precision=${geocode.precision || 'none'}${coordinateLog}.`);
      if (geocode.status === 'ok') {
        origin = { latitude: geocode.latitude, longitude: geocode.longitude };
        displayName = geocode.display_name;
        precision = geocode.precision;
        if (!geocode.postcode_match) {
          warnings.push('The PIN code could not be geocoded exactly; the map location is approximate and based on the locality fields.');
        }
        const osmLookup = await findOpenStreetMapStations(origin.latitude, origin.longitude, filters);
        osmStatus = osmLookup.response_status;
        osmProvider = osmLookup.provider || null;
        overpassStatus = osmLookup.provider === 'overpass'
          ? osmLookup.response_status
          : (osmLookup.overpass_http_status || null);
        overpassHttpStatus = osmLookup.overpass_http_status || osmLookup.http_status || osmLookup.response_status;
        radiusMeters = osmLookup.radius_m;
        if (osmLookup.warning) warnings.push(osmLookup.warning);
        if (osmLookup.response_status === 200) {
          externalSucceeded = true;
          externalStations = mergePoliceStations([], osmLookup.stations, origin);
          if (!externalStations.length) {
            warnings.push(`No OpenStreetMap police stations were found within ${Math.round((radiusMeters || 0) / 1000)} km of the search location.`);
          }
          const cachedRecords = await cacheExternalStations(pool, externalStations, storedRows);
          const providerLabel = osmLookup.provider === 'nominatim' ? 'Nominatim POI' : 'Overpass';
          console.log(`[PoliceConnect] PIN ${filters.pincode}: ${providerLabel} HTTP 200; ${osmLookup.stations.length} retrieved, ${externalStations.length} unique; MySQL inserted=${cachedRecords.inserted}, updated=${cachedRecords.updated}, reused=${cachedRecords.reused}.`);
          await writePoliceStationSearchCache(pool, {
            search_key: searchKey,
            pincode: filters.pincode,
            state: filters.state,
            district: filters.district,
            city: filters.city,
            latitude: origin.latitude,
            longitude: origin.longitude,
            display_name: displayName,
            geocode_precision: precision,
            radius_m: radiusMeters,
            station_ids: cachedRecords.station_ids,
            warnings
          });
        } else {
          console.warn(`[PoliceConnect] PIN ${filters.pincode}: OpenStreetMap lookup HTTP ${overpassHttpStatus || 'unavailable'}; ${osmLookup.warning || 'request failed'}`);
        }
      } else if (geocode.status === 'ambiguous') {
        warnings.push(filters.city || filters.district || filters.state
          ? 'The PIN code matches multiple locations in India, and the supplied locality did not narrow the match. Check the locality details or search using only the PIN.'
          : 'The PIN code matches multiple locations in India. Add a city or district to narrow the search.');
      } else {
        warnings.push(filters.city || filters.district || filters.state
          ? 'Nominatim could not match this PIN code to the supplied locality. Check the locality details or search using only the PIN; stored records are still shown when available.'
          : 'Nominatim could not locate this PIN code. Try adding a city or district; stored records are still shown when available.');
      }
    }

    if (!externalSucceeded && cachedSearch) {
      origin = Number.isFinite(Number(cachedSearch.latitude)) &&
        Number.isFinite(Number(cachedSearch.longitude))
        ? { latitude: Number(cachedSearch.latitude), longitude: Number(cachedSearch.longitude) }
        : origin;
      radiusMeters = cachedSearch.radius_m;
      displayName = cachedSearch.display_name || displayName;
      precision = cachedSearch.geocode_precision || precision;
      warnings.push('Showing previously cached OpenStreetMap results because the live station lookup did not complete.');
    }
    const nearbyStoredRows = origin
      ? (await findActiveStationsWithCoordinates(pool, filters.pincode))
          .filter((station) =>
            haversineDistanceKm(origin.latitude, origin.longitude, Number(station.latitude), Number(station.longitude)) <= 20
          )
      : [];
    const uniqueRows = [...new Map([
      ...storedRows,
      ...nearbyStoredRows,
      ...(!externalSucceeded ? cachedRows : [])
    ].map((row) => [row.id, row])).values()];
    const stations = mergePoliceStations(uniqueRows, externalSucceeded ? externalStations : [], origin);
    return res.json({
      success: true,
      count: stations.length,
      stations,
      origin: origin ? { ...origin, display_name: displayName, precision } : null,
      radius_m: radiusMeters,
      warnings,
      cached: !externalSucceeded && Boolean(cachedSearch),
      external_status: {
        nominatim: geocodeStatus,
        overpass: overpassStatus,
        overpass_http: overpassHttpStatus,
        osm: osmStatus,
        provider: osmProvider
      }
    });
  } catch (error) {
    return next(error);
  }
}

app.get(['/api/police-stations', '/api/police-stations/search'], policeSearchLimiter, searchPoliceStations);

app.get('/api/police-stations/nearby', policeSearchLimiter, async (req, res, next) => {
  const latitude = Number(req.query.latitude);
  const longitude = Number(req.query.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ success: false, error: 'Enter valid latitude and longitude coordinates.' });
  }
  if (latitude < 6 || latitude > 36 || longitude < 68 || longitude > 98) {
    return res.status(400).json({
      success: false,
      error: 'Current-location search is available for locations within India.'
    });
  }
  try {
    const origin = { latitude, longitude };
    const storedRows = (await findActiveStationsWithCoordinates(pool))
      .filter((station) => haversineDistanceKm(latitude, longitude, Number(station.latitude), Number(station.longitude)) <= 20);
    const osmLookup = await findOpenStreetMapStations(latitude, longitude);
    const externalStations = osmLookup.response_status === 200
      ? mergePoliceStations([], osmLookup.stations, origin)
      : [];
    if (osmLookup.response_status === 200) {
      const cachedRecords = await cacheExternalStations(pool, externalStations, storedRows);
      const providerLabel = osmLookup.provider === 'nominatim' ? 'Nominatim POI' : 'Overpass';
      console.log(`[PoliceConnect] Browser location: ${providerLabel} HTTP 200; ${osmLookup.stations.length} retrieved, ${externalStations.length} unique; MySQL inserted=${cachedRecords.inserted}, updated=${cachedRecords.updated}, reused=${cachedRecords.reused}.`);
    } else {
      console.warn(`[PoliceConnect] Browser location: OpenStreetMap lookup HTTP ${osmLookup.overpass_http_status || osmLookup.http_status || 'unavailable'}; ${osmLookup.warning || 'request failed'}`);
    }
    const stations = mergePoliceStations(storedRows, externalStations, origin);
    const warnings = osmLookup.warning ? [osmLookup.warning] : [];
    if (osmLookup.response_status === 200 && !externalStations.length) {
      warnings.push(`No OpenStreetMap police stations were found within ${Math.round((osmLookup.radius_m || 0) / 1000)} km.`);
    }
    return res.json({
      success: true,
      count: stations.length,
      stations,
      origin: { ...origin, display_name: 'Your current location', precision: 'browser-geolocation' },
      radius_m: osmLookup.radius_m,
      warnings,
      cached: false,
      external_status: {
        overpass: osmLookup.provider === 'overpass'
          ? osmLookup.response_status
          : (osmLookup.overpass_http_status || null),
        overpass_http: osmLookup.overpass_http_status || osmLookup.http_status || osmLookup.response_status,
        osm: osmLookup.response_status,
        provider: osmLookup.provider || null
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/police-stations/:id', async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid station ID.' });
  try {
    const [rows] = await pool.execute(
      `SELECT id, station_name, state, district, city, pincode, address,
        CASE WHEN is_demo = TRUE THEN NULL
          WHEN is_verified = TRUE THEN phone
          ELSE COALESCE(external_phone, phone) END AS phone,
        CASE WHEN is_demo = TRUE THEN NULL
          WHEN is_verified = TRUE THEN alternative_phone
          ELSE COALESCE(external_alternative_phone, alternative_phone) END AS alternative_phone,
        (is_verified = TRUE AND is_demo = FALSE AND
          (phone IS NOT NULL OR alternative_phone IS NOT NULL)) AS phone_verified,
        website, latitude, longitude, source_url, external_source, external_id,
        external_source_url, fetched_at, last_verified_at, is_verified, is_demo
       FROM police_stations WHERE id = ? AND is_active = TRUE LIMIT 1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'Station not found.' });
    return res.json({ success: true, station: rows[0] });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/police-stations', requireAuth, requireAdmin, async (req, res, next) => {
  const query = String(req.query.q || '').trim();
  if (query.length > 100) return res.status(400).json({ error: 'Search must be 100 characters or fewer.' });
  try {
    const [stations] = await pool.execute(
      `SELECT * FROM police_stations
       WHERE (? = '' OR station_name LIKE ? OR pincode LIKE ? OR district LIKE ? OR city LIKE ?)
       ORDER BY is_active DESC, station_name ASC LIMIT 500`,
      [query, `%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`]
    );
    return res.json({ stations });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/admin/police-stations', requireAuth, requireAdmin, async (req, res, next) => {
  const result = validatePoliceStation(req.body || {});
  if (result.error) return res.status(400).json({ error: result.error });
  const { station } = result;
  try {
    const [existing] = await pool.execute(
      `SELECT id FROM police_stations
       WHERE LOWER(station_name) = LOWER(?) AND pincode = ?
         AND COALESCE(phone, '') = COALESCE(?, '')
       LIMIT 1`,
      [station.station_name, station.pincode, station.phone || null]
    );
    if (existing.length) return res.status(409).json({ error: 'This station record already exists.' });
    const [insert] = await pool.execute(
      `INSERT INTO police_stations
        (station_name, state, district, city, pincode, address, phone, alternative_phone,
         latitude, longitude, source_url, is_verified, is_demo, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE, FALSE, TRUE)`,
      [station.station_name, station.state, station.district, station.city || null, station.pincode,
        station.address, station.phone || null, station.alternative_phone || null,
        station.latitude || null, station.longitude || null, station.source_url]
    );
    return res.status(201).json({ id: insert.insertId, is_verified: false });
  } catch (error) {
    return next(error);
  }
});

app.put('/api/admin/police-stations/:id', requireAuth, requireAdmin, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid station ID.' });
  const result = validatePoliceStation(req.body || {});
  if (result.error) return res.status(400).json({ error: result.error });
  const { station } = result;
  try {
    const [existing] = await pool.execute(
      `SELECT id FROM police_stations
       WHERE LOWER(station_name) = LOWER(?) AND pincode = ?
         AND COALESCE(phone, '') = COALESCE(?, '') AND id <> ?
       LIMIT 1`,
      [station.station_name, station.pincode, station.phone || null, req.params.id]
    );
    if (existing.length) return res.status(409).json({ error: 'This station record already exists.' });
    const [update] = await pool.execute(
      `UPDATE police_stations SET station_name = ?, state = ?, district = ?, city = ?,
        pincode = ?, address = ?, phone = ?, alternative_phone = ?, latitude = ?, longitude = ?,
        source_url = ?, last_verified_at = NULL, is_verified = FALSE, is_active = TRUE
       WHERE id = ?`,
      [station.station_name, station.state, station.district, station.city || null, station.pincode,
        station.address, station.phone || null, station.alternative_phone || null,
        station.latitude || null, station.longitude || null, station.source_url, req.params.id]
    );
    if (!update.affectedRows) return res.status(404).json({ error: 'Station not found.' });
    return res.json({ updated: true, is_verified: false });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/admin/police-stations/:id/verify', requireAuth, requireAdmin, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid station ID.' });
  try {
    const [update] = await pool.execute(
      `UPDATE police_stations SET
        phone = COALESCE(phone, external_phone),
        alternative_phone = COALESCE(alternative_phone, external_alternative_phone),
        is_verified = TRUE,
        is_active = TRUE,
        last_verified_at = CURRENT_DATE
       WHERE id = ? AND source_url IS NOT NULL
         AND LOWER(source_url) NOT LIKE '%openstreetmap.org/%'`,
      [req.params.id]
    );
    if (!update.affectedRows) {
      const [rows] = await pool.execute('SELECT id FROM police_stations WHERE id = ? LIMIT 1', [req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'Station not found.' });
      return res.status(409).json({ error: 'Confirm the contact against an official police source and add its URL before verification.' });
    }
    return res.json({ verified: true });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/admin/police-stations/:id/deactivate', requireAuth, requireAdmin, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid station ID.' });
  try {
    const [update] = await pool.execute(
      'UPDATE police_stations SET is_active = FALSE WHERE id = ?',
      [req.params.id]
    );
    if (!update.affectedRows) return res.status(404).json({ error: 'Station not found.' });
    return res.json({ active: false });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/admin/police-stations/import', requireAuth, requireAdmin, (req, res, next) => {
  csvUpload.single('file')(req, res, (error) => {
    if (error) return res.status(400).json({ error: error.message });
    return next();
  });
}, async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a CSV file to import.' });
  let connection;
  try {
    const rows = parsePoliceStationCsv(req.file.buffer);
    const summary = { imported: 0, skipped: [] };
    connection = await pool.getConnection();
    await connection.beginTransaction();
    for (const row of rows) {
      if (row.error) {
        summary.skipped.push({ line: row.line, reason: row.error });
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
        summary.skipped.push({ line: row.line, reason: 'Duplicate station record.' });
        continue;
      }
      await connection.execute(
        `INSERT INTO police_stations
          (station_name, state, district, city, pincode, address, phone, alternative_phone,
           latitude, longitude, source_url, last_verified_at, is_verified, is_demo, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE, FALSE, TRUE)`,
        [station.station_name, station.state, station.district, station.city || null, station.pincode,
          station.address, station.phone || null, station.alternative_phone || null,
          station.latitude || null, station.longitude || null, station.source_url, station.last_verified_at || null]
      );
      summary.imported += 1;
    }
    await connection.commit();
    return res.status(201).json(summary);
  } catch (error) {
    if (connection) await connection.rollback();
    if (error.code === 'CSV_RECORD_INCONSISTENT_COLUMNS' || error.code === 'CSV_INVALID_CLOSING_QUOTE') {
      return res.status(400).json({ error: 'The CSV file is malformed.' });
    }
    return next(error);
  } finally {
    connection?.release();
  }
});

app.get('/api/admin/stats', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT
        COUNT(*) AS total,
        SUM(status = 'pending') AS pending,
        SUM(status = 'approved') AS approved,
        SUM(status = 'rejected') AS rejected
       FROM cases WHERE deleted_at IS NULL`
    );
    const [pendingSightings] = await pool.execute(
      `SELECT COUNT(*) AS pending FROM sightings WHERE status = 'pending'`
    );
    return res.json({
      total: Number(rows[0].total || 0),
      pending: Number(rows[0].pending || 0),
      approved: Number(rows[0].approved || 0),
      rejected: Number(rows[0].rejected || 0),
      pending_sightings: Number(pendingSightings[0].pending || 0)
    });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/cases', requireAuth, requireAdmin, async (req, res, next) => {
  const status = String(req.query.status || '').trim();
  const conditions = ['c.deleted_at IS NULL'];
  const params = [];
  if (['pending', 'approved', 'rejected'].includes(status)) {
    conditions.push('c.status = ?');
    params.push(status);
  }
  try {
    const [rows] = await pool.execute(
      `SELECT c.*, u.name AS reporter_account_name, u.email AS reporter_email
       FROM cases c JOIN users u ON u.id = c.user_id
       ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
       ORDER BY c.created_at DESC LIMIT 500`,
      params
    );
    return res.json(rows.map((row) => normalizeCase(row, true)));
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/cases/:id/progress', requireAuth, requireAdmin, async (req, res, next) => {
  if (!validDatabaseId(req.params.id)) {
    return res.status(404).json({ error: 'This case could not be found.' });
  }
  try {
    const [cases] = await pool.execute(
      `SELECT id, case_id, person_name, status AS moderation_status, created_at
       FROM cases WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
      [req.params.id]
    );
    if (!cases.length) return res.status(404).json({ error: 'This case could not be found.' });

    const [updates] = await pool.execute(
      `SELECT p.id, p.progress_status, p.public_note, p.private_note, p.admin_user_id,
        p.supersedes_id, p.created_at, u.name AS admin_name
       FROM case_progress_updates p
       JOIN users u ON u.id = p.admin_user_id
       WHERE p.case_id = ?
       ORDER BY p.created_at DESC, p.id DESC`,
      [req.params.id]
    );
    return res.json({
      case: {
        ...cases[0],
        current_progress_status: updates[0]?.progress_status || DEFAULT_CASE_PROGRESS_STATUS
      },
      latest_update: updates[0] || null,
      updates
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/admin/cases/:id/progress', requireAuth, requireAdmin, async (req, res, next) => {
  if (!validDatabaseId(req.params.id)) {
    return res.status(404).json({ error: 'This case could not be found.' });
  }
  const { progress_status, public_note, private_note, supersedes_id } = req.body || {};
  const correctionId = supersedes_id == null || supersedes_id === ''
    ? null
    : String(supersedes_id);
  if (!CASE_PROGRESS_STATUSES.has(progress_status) ||
      !validText(public_note, 2000) ||
      (private_note !== undefined && private_note !== null &&
        (typeof private_note !== 'string' || private_note.length > 2000)) ||
      (correctionId !== null && !validDatabaseId(correctionId))) {
    return res.status(400).json({ error: 'Choose a progress status, enter a public update, and provide valid optional notes.' });
  }

  let connection;
  let transactionOpen = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionOpen = true;
    const [cases] = await connection.execute(
      'SELECT id FROM cases WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
      [req.params.id]
    );
    if (!cases.length) {
      await connection.rollback();
      transactionOpen = false;
      return res.status(404).json({ error: 'This case could not be found.' });
    }

    if (correctionId !== null) {
      const [previousUpdates] = await connection.execute(
        'SELECT id FROM case_progress_updates WHERE id = ? AND case_id = ? FOR UPDATE',
        [correctionId, req.params.id]
      );
      if (!previousUpdates.length) {
        await connection.rollback();
        transactionOpen = false;
        return res.status(400).json({ error: 'The progress update to correct was not found for this case.' });
      }
    }

    const [result] = await connection.execute(
      `INSERT INTO case_progress_updates
        (case_id, admin_user_id, progress_status, public_note, private_note, supersedes_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        req.params.id,
        req.user.id,
        progress_status,
        public_note.trim(),
        private_note?.trim() || null,
        correctionId
      ]
    );
    const [updates] = await connection.execute(
      `SELECT p.id, p.progress_status, p.public_note, p.private_note, p.admin_user_id,
        p.supersedes_id, p.created_at, u.name AS admin_name
       FROM case_progress_updates p
       JOIN users u ON u.id = p.admin_user_id
       WHERE p.id = ?`,
      [result.insertId]
    );
    if (updates.length !== 1) throw new Error('Unable to verify the saved progress update.');

    await connection.commit();
    transactionOpen = false;
    return res.status(201).json(updates[0]);
  } catch (error) {
    if (connection && transactionOpen) await connection.rollback();
    return next(error);
  } finally {
    connection?.release();
  }
});

app.get('/api/admin/queue', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const [cases] = await pool.execute(
      `SELECT c.*, u.email AS reporter_email FROM cases c JOIN users u ON u.id = c.user_id
       WHERE c.status = 'pending' AND c.deleted_at IS NULL ORDER BY c.created_at ASC LIMIT 100`
    );
    const [sightings] = await pool.execute(
      `SELECT s.*, c.person_name, u.name AS reporter_name, u.email AS reporter_email
       FROM sightings s JOIN cases c ON c.id = s.case_id JOIN users u ON u.id = s.user_id
       WHERE s.status = 'pending' AND c.deleted_at IS NULL ORDER BY s.created_at ASC LIMIT 100`
    );
    return res.json({ cases: cases.map((item) => normalizeCase(item, true)), sightings });
  } catch (error) {
    return next(error);
  }
});

app.delete('/api/admin/cases/:id', requireAuth, requireAdmin, async (req, res, next) => {
  if (!validDatabaseId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid report ID.' });
  }

  let connection;
  let transactionOpen = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionOpen = true;
    const [rows] = await connection.execute(
      `SELECT id, case_id, person_name
       FROM cases
       WHERE id = ? AND deleted_at IS NULL
       LIMIT 1 FOR UPDATE`,
      [req.params.id]
    );
    if (!rows.length) {
      await connection.rollback();
      transactionOpen = false;
      return res.status(404).json({ error: 'This report could not be found or has already been deleted.' });
    }

    const [result] = await connection.execute(
      `UPDATE cases
       SET deleted_at = CURRENT_TIMESTAMP, deleted_by_admin_id = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [req.user.id, req.params.id]
    );
    if (!result.affectedRows) {
      await connection.rollback();
      transactionOpen = false;
      return res.status(404).json({ error: 'This report could not be deleted.' });
    }

    await connection.commit();
    transactionOpen = false;
    return res.json({
      success: true,
      message: 'Report deleted successfully.',
      id: rows[0].id,
      case_id: rows[0].case_id,
      person_name: rows[0].person_name
    });
  } catch (error) {
    if (connection && transactionOpen) await connection.rollback();
    return next(error);
  } finally {
    connection?.release();
  }
});

app.patch('/api/admin/cases/:id', requireAuth, requireAdmin, async (req, res, next) => {
  const { status, moderation_note } = req.body || {};
  if (!['approved', 'rejected'].includes(status) ||
      (moderation_note !== undefined && (typeof moderation_note !== 'string' || moderation_note.length > 500))) {
    return res.status(400).json({ error: 'Choose approve or reject and provide a note of at most 500 characters.' });
  }
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [result] = await connection.execute(
      `UPDATE cases SET status = ?, moderation_note = ?
       WHERE id = ? AND status = 'pending' AND deleted_at IS NULL`,
      [status, moderation_note?.trim() || null, req.params.id]
    );
    if (!result.affectedRows) {
      await connection.rollback();
      return res.status(404).json({ error: 'This report is no longer waiting for review.' });
    }
    await connection.execute(
      'INSERT INTO case_events (case_id, event_type, description) VALUES (?, ?, ?)',
      [req.params.id, status, status === 'approved' ? 'Report reviewed and published' : 'Report reviewed and not published']
    );
    await connection.commit();
    return res.json({ status });
  } catch (error) {
    if (connection) await connection.rollback();
    return next(error);
  } finally {
    connection?.release();
  }
});

app.patch('/api/admin/sightings/:id', requireAuth, requireAdmin, async (req, res, next) => {
  const { status } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Choose approve or reject.' });
  }
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT case_id FROM sightings WHERE id = ? AND status = 'pending' FOR UPDATE`,
      [req.params.id]
    );
    if (!rows.length) {
      await connection.rollback();
      return res.status(404).json({ error: 'This sighting is no longer waiting for review.' });
    }
    await connection.execute('UPDATE sightings SET status = ? WHERE id = ?', [status, req.params.id]);
    await connection.commit();
    return res.json({ status });
  } catch (error) {
    if (connection) await connection.rollback();
    return next(error);
  } finally {
    connection?.release();
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  if (error.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Uploaded file must be 5 MB or smaller.' });
  if (error.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Upload one file only.' });
  return res.status(500).json({ error: 'Something went wrong. Please try again later.' });
});

app.listen(port, () => console.log(`Reunivore API listening on http://localhost:${port}`));
