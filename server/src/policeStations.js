import { parse } from 'csv-parse/sync';

const expectedHeaders = [
  'station_name',
  'state',
  'district',
  'city',
  'pincode',
  'address',
  'phone',
  'alternative_phone',
  'latitude',
  'longitude',
  'source_url',
  'last_verified_at'
];

const phonePattern = /^\+?[0-9][0-9 ()-]{6,19}$/;

function isValidDate(value) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validCoordinate(value, minimum, maximum) {
  if (value === '') return true;
  const number = Number(value);
  return Number.isFinite(number) && number >= minimum && number <= maximum;
}

export function validatePoliceStation(row) {
  const station = Object.fromEntries(
    expectedHeaders.map((key) => [key, String(row[key] ?? '').trim()])
  );
  const required = ['station_name', 'state', 'district', 'pincode', 'address', 'source_url'];
  const missing = required.find((key) => !station[key]);
  if (missing) return { station, error: `${missing} is required.` };
  const maximumLengths = {
    station_name: 160,
    state: 100,
    district: 100,
    city: 100,
    address: 255,
    phone: 30,
    alternative_phone: 30,
    source_url: 500
  };
  const tooLong = Object.entries(maximumLengths).find(([key, maximum]) => station[key].length > maximum);
  if (tooLong) return { station, error: `${tooLong[0]} must be ${tooLong[1]} characters or fewer.` };
  if (!/^\d{6}$/.test(station.pincode)) return { station, error: 'pincode must contain six digits.' };
  for (const key of ['phone', 'alternative_phone']) {
    if (station[key] && !phonePattern.test(station[key])) {
      return { station, error: `${key} has an invalid phone number format.` };
    }
  }
  if (Boolean(station.latitude) !== Boolean(station.longitude)) {
    return { station, error: 'latitude and longitude must both be provided or both be blank.' };
  }
  if (!validCoordinate(station.latitude, -90, 90) || !validCoordinate(station.longitude, -180, 180)) {
    return { station, error: 'latitude or longitude is outside the valid range.' };
  }
  try {
    const source = new URL(station.source_url);
    if (!['http:', 'https:'].includes(source.protocol)) throw new Error('Unsupported URL protocol.');
  } catch {
    return { station, error: 'source_url must be a valid HTTP or HTTPS URL.' };
  }
  if (!isValidDate(station.last_verified_at)) {
    return { station, error: 'last_verified_at must use YYYY-MM-DD format.' };
  }
  return { station, error: null };
}

export function parsePoliceStationCsv(buffer) {
  const rows = parse(buffer, {
    bom: true,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true
  });
  if (!rows.length) throw new Error('The CSV file is empty.');

  const headers = rows[0].map((header) => String(header).trim());
  const missingHeaders = expectedHeaders.filter((header) => !headers.includes(header));
  if (missingHeaders.length) {
    throw new Error(`CSV is missing required columns: ${missingHeaders.join(', ')}.`);
  }

  return rows.slice(1).map((values, index) => {
    const line = index + 2;
    if (values.length !== headers.length) {
      return { line, station: null, error: 'The row has a different number of values than the header.' };
    }
    const row = Object.fromEntries(headers.map((header, valueIndex) => [header, values[valueIndex]]));
    const result = validatePoliceStation(row);
    return { line, station: result.station, error: result.error };
  });
}

export { expectedHeaders as policeStationCsvHeaders };
