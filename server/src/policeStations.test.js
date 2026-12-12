import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePoliceStationCsv, policeStationCsvHeaders, validatePoliceStation } from './policeStations.js';

const validStation = {
  station_name: 'Example Police Station',
  state: 'West Bengal',
  district: 'North Example',
  city: 'Example City',
  pincode: '700001',
  address: '1 Example Road',
  phone: '03312345678',
  alternative_phone: '',
  latitude: '0',
  longitude: '0',
  source_url: 'https://bankurapolice.wb.gov.in/ps-detail/6',
  last_verified_at: ''
};

test('accepts a source-backed station with optional coordinates', () => {
  const result = validatePoliceStation(validStation);
  assert.equal(result.error, null);
  assert.equal(result.station.latitude, '0');
});

test('rejects invalid PIN codes, phone numbers, and untrusted source URLs', () => {
  assert.match(validatePoliceStation({ ...validStation, pincode: '70001' }).error, /six digits/);
  assert.match(validatePoliceStation({ ...validStation, phone: 'call station' }).error, /phone number/);
  assert.match(validatePoliceStation({ ...validStation, source_url: 'javascript:alert(1)' }).error, /HTTP or HTTPS/);
});

test('reports malformed records by CSV line while parsing valid rows', () => {
  const header = policeStationCsvHeaders.join(',');
  const validRow = Object.values(validStation).join(',');
  const invalidRow = [
    'Another Station', 'West Bengal', 'North Example', 'Example City', '70ABC1',
    '2 Example Road', '', '', '', '', 'https://police.example.gov/another', ''
  ].join(',');
  const rows = parsePoliceStationCsv(Buffer.from(`${header}\n${validRow}\n${invalidRow}\n`));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].error, null);
  assert.equal(rows[1].line, 3);
  assert.match(rows[1].error, /six digits/);
});
