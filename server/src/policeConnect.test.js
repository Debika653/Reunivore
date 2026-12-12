import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areDuplicateStations,
  buildOverpassQuery,
  clearPoliceConnectCache,
  findOpenStreetMapStations,
  geocodePincode,
  haversineDistanceKm,
  mergePoliceStations,
  normalizeNominatimPoliceElements,
  normalizeOverpassElements,
  selectGeocodeResult
} from './policeConnect.js';

test('selects a matching Indian PIN result and rejects other countries and mismatched PINs', () => {
  const filters = { pincode: '700125', city: 'Barasat', district: 'North 24 Parganas', state: 'West Bengal' };
  const result = selectGeocodeResult([
    {
      lat: '22.7200', lon: '88.4800', display_name: 'Barasat, India',
      address: { country_code: 'in', country: 'India', postcode: '700125', city: 'Barasat', state: 'West Bengal' }
    },
    {
      lat: '22.7000', lon: '88.4000', display_name: 'Barasat, India',
      address: { country_code: 'in', country: 'India', postcode: '700124', city: 'Barasat' }
    },
    {
      lat: '22.7000', lon: '88.4000', display_name: 'Barasat, Bangladesh',
      address: { country_code: 'bd', country: 'Bangladesh', postcode: '700125', city: 'Barasat' }
    }
  ], filters);
  assert.equal(result.status, 'ok');
  assert.equal(result.postcode_match, true);
  assert.equal(result.latitude, 22.72);
});

test('retries PIN-only geocoding when locality filters miss an exact PIN match', async () => {
  const filters = {
    pincode: '700125',
    state: 'West Bengal',
    district: 'North 24 Parganas',
    city: 'Barasat'
  };
  const requests = [];
  const result = await geocodePincode(filters, async (params) => {
    requests.push(params);
    return requests.length === 1
      ? { data: [], status: 200 }
      : {
          data: [{
            lat: '22.75114',
            lon: '88.49396',
            display_name: '700125, West Bengal, India',
            address: {
              country_code: 'in',
              country: 'India',
              postcode: '700125'
            }
          }],
          status: 200
        };
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[0].city, 'Barasat');
  assert.equal(requests[1].postalcode, '700125');
  assert.equal(requests[1].countrycodes, 'in');
  assert.equal(requests[1].city, undefined);
  assert.equal(requests[1].county, undefined);
  assert.equal(requests[1].state, undefined);
  assert.equal(result.status, 'ok');
  assert.equal(result.precision, 'pincode');
  assert.equal(result.latitude, 22.75114);
});

test('reports geographically ambiguous equally ranked PIN results', () => {
  const result = selectGeocodeResult([
    { lat: '22.7', lon: '88.4', display_name: 'India', address: { country_code: 'in', country: 'India', postcode: '700125' } },
    { lat: '19.0', lon: '72.8', display_name: 'India', address: { country_code: 'in', country: 'India', postcode: '700125' } }
  ], { pincode: '700125', state: '', district: '', city: '' });
  assert.equal(result.status, 'ambiguous');
});

test('calculates haversine distance and builds bounded amenity=police queries', () => {
  assert.ok(Math.abs(haversineDistanceKm(0, 0, 0, 1) - 111.19) < 0.1);
  assert.match(buildOverpassQuery(22.7, 88.4, 5000), /around:5000,22\.7,88\.4/);
  assert.match(buildOverpassQuery(22.7, 88.4, 5000), /\["amenity"="police"\]/);
});

test('normalizes OpenStreetMap contact data without assigning the searched PIN', () => {
  const [station] = normalizeOverpassElements([{
    type: 'node',
    id: 123,
    lat: 22.7,
    lon: 88.4,
    tags: {
      amenity: 'police',
      name: 'Example Police Station',
      phone: '03312345678',
      website: 'police.example.in',
      'addr:postcode': '722202'
    }
  }], { pincode: '700125' });
  assert.equal(station.pincode, '722202');
  assert.equal(station.phone_verified, false);
  assert.equal(station.external_id, 'node:123');
  assert.equal(station.website, 'https://police.example.in/');
  assert.equal(station.source, 'OpenStreetMap');
});

test('deduplicates nearby records and retains the verified database contact', () => {
  const stored = {
    id: 8,
    station_name: 'Barjora Police Station',
    state: 'West Bengal',
    district: 'Bankura',
    city: 'Barjora',
    pincode: '722202',
    address: 'Barjora, PO-Barjora, PIN-722202',
    phone: '8001306306',
    alternative_phone: '9147888917',
    external_phone: null,
    external_alternative_phone: null,
    website: null,
    latitude: 22.98,
    longitude: 87.37,
    source_url: 'https://bankurapolice.wb.gov.in/ps-detail/6',
    external_source: null,
    external_id: null,
    external_source_url: null,
    is_verified: 1,
    is_demo: 0,
    last_verified_at: '2026-12-11',
    pincode_match: true
  };
  const external = {
    id: 'osm:node:123',
    station_name: 'Barjora Police Station',
    pincode: '722202',
    address: 'Barjora, PO-Barjora',
    phone: '9999999999',
    alternative_phone: null,
    latitude: 22.9801,
    longitude: 87.3701,
    phone_verified: false,
    phone_source: 'OpenStreetMap (unverified)',
    is_verified: false,
    is_demo: false,
    source: 'OpenStreetMap',
    source_url: 'https://www.openstreetmap.org/node/123'
  };
  assert.equal(areDuplicateStations(stored, external), true);
  const merged = mergePoliceStations([stored], [external], { latitude: 22.98, longitude: 87.37 });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].phone, '8001306306');
  assert.equal(merged[0].phone_verified, true);
  assert.equal(merged[0].osm_source_url, external.source_url);
});

test('normalizes Nominatim amenity=police records without copying search PIN', () => {
  const stations = normalizeNominatimPoliceElements([
    {
      osm_type: 'way',
      osm_id: 384710781,
      lat: '22.5708367',
      lon: '88.3263050',
      category: 'amenity',
      type: 'police',
      name: 'Shibpur Police Station',
      display_name: 'Shibpur Police Station, Howrah, West Bengal, 711102, India',
      address: {
        amenity: 'Shibpur Police Station',
        road: 'Grand Trunk Road',
        suburb: 'Howrah Maidan',
        city: 'Howrah',
        state_district: 'Howrah',
        state: 'West Bengal',
        postcode: '711102',
        country_code: 'in'
      },
      extratags: {
        phone: '+91 33 2638 0100; +91 33 2638 0101',
        website: 'howrahcitypolice.gov.in'
      }
    },
    {
      osm_type: 'node',
      osm_id: 999,
      lat: '23.0',
      lon: '89.0',
      category: 'amenity',
      type: 'police',
      name: 'Foreign Station',
      address: { country_code: 'bd', postcode: '700001' }
    }
  ]);

  assert.equal(stations.length, 1);
  assert.equal(stations[0].id, 'osm:way:384710781');
  assert.equal(stations[0].station_name, 'Shibpur Police Station');
  assert.equal(stations[0].pincode, '711102');
  assert.equal(stations[0].phone, '+91 33 2638 0100');
  assert.equal(stations[0].alternative_phone, '+91 33 2638 0101');
  assert.equal(stations[0].website, 'https://howrahcitypolice.gov.in/');
  assert.equal(stations[0].phone_verified, false);
});

test('falls back to Nominatim police search when Overpass returns HTTP 502', async () => {
  clearPoliceConnectCache();
  const result = await findOpenStreetMapStations(22.565876, 88.3495862, { pincode: '700001' }, {
    endpoints: ['https://overpass.invalid/api/interpreter'],
    overpassRequest: async () => {
      const error = new Error('Bad Gateway');
      error.response = { status: 502 };
      throw error;
    },
    nominatimRequest: async (params) => {
      assert.equal(params.q, '[amenity=police]');
      assert.equal(params.bounded, 1);
      return {
        status: 200,
        data: [{
          osm_type: 'node',
          osm_id: 6147021003,
          lat: '22.5535',
          lon: '88.3521',
          category: 'amenity',
          type: 'police',
          name: 'Park Street Police Station',
          address: {
            city: 'Kolkata',
            state_district: 'Kolkata',
            state: 'West Bengal',
            postcode: '700016',
            country_code: 'in'
          },
          extratags: {}
        }]
      };
    }
  });

  assert.equal(result.response_status, 200);
  assert.equal(result.provider, 'nominatim');
  assert.equal(result.overpass_http_status, 502);
  assert.equal(result.warning, null);
  assert.equal(result.stations.length, 1);
  assert.equal(result.stations[0].station_name, 'Park Street Police Station');
});
