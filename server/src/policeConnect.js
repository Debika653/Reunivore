import axios from 'axios';

const NOMINATIM_URL = process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org/search';
const OVERPASS_URL = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const OVERPASS_FALLBACK_URLS = (process.env.OVERPASS_FALLBACK_URLS || '')
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);
const OSM_USER_AGENT = process.env.OSM_USER_AGENT || 'Reunivore/1.0';
const OSM_CONTACT_EMAIL = process.env.OSM_CONTACT_EMAIL || '';
const cache = new Map();
const CACHE_LIMIT = 500;
const GEOCODE_TTL_MS = 24 * 60 * 60 * 1000;
const GEOCODE_MISS_TTL_MS = 5 * 60 * 1000;
const OVERPASS_TTL_MS = 6 * 60 * 60 * 1000;

let nominatimQueue = Promise.resolve();
let lastNominatimRequestAt = 0;

function cached(key, ttlMs, load, ttlForResult = () => ttlMs) {
  const now = Date.now();
  const entry = cache.get(key);
  if (entry && entry.expiresAt > now) return entry.promise;
  if (entry) cache.delete(key);

  const cachedEntry = { expiresAt: now + ttlMs, promise: null };
  const promise = Promise.resolve().then(load).then((value) => {
    cachedEntry.expiresAt = Date.now() + ttlForResult(value);
    return value;
  });
  cachedEntry.promise = promise;
  cache.set(key, cachedEntry);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  promise.catch(() => {
    if (cache.get(key)?.promise === promise) cache.delete(key);
  });
  return promise;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function requestNominatim(params) {
  const request = nominatimQueue.then(async () => {
    const delay = Math.max(0, 1000 - (Date.now() - lastNominatimRequestAt));
    if (delay) await wait(delay);
    lastNominatimRequestAt = Date.now();
    const response = await axios.get(NOMINATIM_URL, {
      params,
      timeout: 10000,
      headers: {
        'User-Agent': OSM_USER_AGENT,
        'Accept-Language': 'en'
      }
    });
    return { data: response.data, status: response.status };
  });
  nominatimQueue = request.then(() => undefined, () => undefined);
  return request;
}

function normalizeText(value) {
  return String(value || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function hasLocationMatch(candidate, value, keys) {
  if (!value) return false;
  const needle = normalizeText(value);
  if (!needle) return false;
  const address = candidate.address || {};
  const values = [...keys.map((key) => address[key]), candidate.display_name]
    .filter(Boolean)
    .map(normalizeText);
  return values.some((item) => item === needle || item.includes(needle) || needle.includes(item));
}

function resultPostcode(result) {
  return String(result.address?.postcode || '').replace(/\D/g, '');
}

export function selectGeocodeResult(results, filters) {
  const candidates = (Array.isArray(results) ? results : [])
    .filter((result) => {
      const countryCode = String(result.address?.country_code || '').toLowerCase();
      const country = normalizeText(result.address?.country);
      if (countryCode !== 'in' && country !== 'india') return false;
      const latitude = Number(result.lat);
      const longitude = Number(result.lon);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
          !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return false;
      const postcode = resultPostcode(result);
      return !postcode || postcode === filters.pincode;
    })
    .map((result) => {
      const exactPostcode = resultPostcode(result) === filters.pincode;
      const cityMatch = hasLocationMatch(result, filters.city, [
        'city', 'town', 'village', 'municipality', 'suburb', 'neighbourhood'
      ]);
      const districtMatch = hasLocationMatch(result, filters.district, [
        'county', 'state_district', 'district', 'municipality'
      ]);
      const stateMatch = hasLocationMatch(result, filters.state, ['state']);
      const score = (exactPostcode ? 100 : 0) +
        (cityMatch ? 20 : 0) +
        (districtMatch ? 15 : 0) +
        (stateMatch ? 10 : 0);
      return {
        result,
        exactPostcode,
        score,
        hasLocalityMatch: cityMatch || districtMatch
      };
    })
    .filter((candidate) => candidate.exactPostcode || candidate.hasLocalityMatch)
    .sort((left, right) => right.score - left.score);

  if (!candidates.length) return { status: 'not_found' };
  const best = candidates[0];
  const tied = candidates.filter((candidate) => candidate.score === best.score);
  if (tied.length > 1) {
    const origin = tied[0].result;
    const ambiguous = tied.slice(1).some((candidate) =>
      haversineDistanceKm(
        Number(origin.lat),
        Number(origin.lon),
        Number(candidate.result.lat),
        Number(candidate.result.lon)
      ) > 20
    );
    if (ambiguous) return { status: 'ambiguous' };
  }

  return {
    status: 'ok',
    latitude: Number(best.result.lat),
    longitude: Number(best.result.lon),
    display_name: String(best.result.display_name || ''),
    precision: best.exactPostcode ? 'pincode' : 'locality',
    postcode_match: best.exactPostcode
  };
}

function nominatimParams(filters, includeLocality = true) {
  const params = {
    format: 'jsonv2',
    addressdetails: 1,
    limit: 10,
    country: 'India',
    countrycodes: 'in',
    postalcode: filters.pincode
  };
  if (includeLocality) {
    if (filters.city) params.city = filters.city;
    if (filters.district) params.county = filters.district;
    if (filters.state) params.state = filters.state;
  }
  if (OSM_CONTACT_EMAIL) params.email = OSM_CONTACT_EMAIL;
  return params;
}

export async function geocodePincode(filters, request = requestNominatim) {
  const key = `geo:${[
    filters.pincode,
    normalizeText(filters.state),
    normalizeText(filters.district),
    normalizeText(filters.city)
  ].join('|')}`;
  const hasLocality = Boolean(filters.city || filters.district || filters.state);
  return cached(key, GEOCODE_TTL_MS, async () => {
    const queries = [nominatimParams(filters)];
    if (hasLocality) {
      queries.push(nominatimParams(filters, false));
      const query = [filters.city, filters.district, filters.state, filters.pincode, 'India']
        .filter(Boolean)
        .join(', ');
      const localityQuery = {
        q: query,
        format: 'jsonv2',
        addressdetails: 1,
        limit: 10,
        countrycodes: 'in'
      };
      if (OSM_CONTACT_EMAIL) localityQuery.email = OSM_CONTACT_EMAIL;
      queries.push(localityQuery);
    } else {
      const fallbackQuery = {
        q: `${filters.pincode}, India`,
        format: 'jsonv2',
        addressdetails: 1,
        limit: 10,
        countrycodes: 'in'
      };
      if (OSM_CONTACT_EMAIL) fallbackQuery.email = OSM_CONTACT_EMAIL;
      queries.push(fallbackQuery);
    }

    let bestResult = { status: 'not_found' };
    for (const params of queries) {
      const response = await request(params);
      const selected = selectGeocodeResult(response.data, filters);
      selected.response_status = response.status;
      if (selected.status === 'ok' && selected.postcode_match) return selected;
      if (selected.status === 'ok' || (selected.status === 'ambiguous' && bestResult.status !== 'ok')) {
        bestResult = selected;
      }
    }
    return bestResult;
  }, (result) => result.status === 'ok' ? GEOCODE_TTL_MS : GEOCODE_MISS_TTL_MS);
}

export function haversineDistanceKm(latitude1, longitude1, latitude2, longitude2) {
  const radians = (degrees) => degrees * Math.PI / 180;
  const latitudeDelta = radians(latitude2 - latitude1);
  const longitudeDelta = radians(longitude2 - longitude1);
  const value = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(latitude1)) * Math.cos(radians(latitude2)) *
    Math.sin(longitudeDelta / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

export function buildOverpassQuery(latitude, longitude, radiusMeters) {
  return `[out:json][timeout:10];(nwr(around:${radiusMeters},${latitude},${longitude})["amenity"="police"];);out center tags;`;
}

function validWebsite(value) {
  if (!value) return null;
  try {
    const url = new URL(value.startsWith('http') ? value : `https://${value}`);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

function normalizePhonePair(primaryRaw, secondaryRaw) {
  const splitCandidates = (raw) => String(raw || '')
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter((part) => part && part.length <= 30);
  const candidates = [...splitCandidates(primaryRaw), ...splitCandidates(secondaryRaw)];
  const unique = [...new Set(candidates)];
  return {
    phone: unique[0] || null,
    alternative_phone: unique[1] || null
  };
}

function buildOsmStation({
  type,
  id,
  latitude,
  longitude,
  stationName,
  state,
  district,
  city,
  postcode,
  address,
  phoneRaw,
  alternativePhoneRaw,
  websiteRaw
}) {
  const { phone, alternative_phone } = normalizePhonePair(phoneRaw, alternativePhoneRaw);
  const stationPincode = String(postcode || '').trim();
  const numericId = Number(id);
  return {
    id: `osm:${type}:${numericId}`,
    external_source: 'OpenStreetMap',
    external_id: `${type}:${numericId}`,
    station_name: stationName || 'Police station (name unavailable)',
    state: state || '',
    district: district || '',
    city: city || '',
    pincode: /^\d{6}$/.test(stationPincode) ? stationPincode : null,
    address: address || 'Address unavailable from OpenStreetMap',
    phone,
    alternative_phone,
    website: validWebsite(websiteRaw),
    latitude,
    longitude,
    distance_km: null,
    is_verified: false,
    is_demo: false,
    phone_verified: false,
    phone_source: phone ? 'OpenStreetMap (unverified)' : null,
    verification_status: 'Unverified OpenStreetMap data',
    source: 'OpenStreetMap',
    source_url: `https://www.openstreetmap.org/${type}/${numericId}`
  };
}

export function normalizeOverpassElements(elements, _location = {}) {
  return (Array.isArray(elements) ? elements : []).flatMap((element) => {
    const tags = element.tags || {};
    const latitude = Number(element.lat ?? element.center?.lat);
    const longitude = Number(element.lon ?? element.center?.lon);
    const type = ['node', 'way', 'relation'].includes(element.type) ? element.type : null;
    if (!type || !Number.isInteger(Number(element.id))) return [];
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
    const address = tags['addr:full'] || [
      [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' '),
      tags['addr:suburb'],
      tags['addr:city'] || tags['addr:town'] || tags['addr:village'],
      tags['addr:state'],
      tags['addr:postcode']
    ].filter(Boolean).join(', ');
    return [buildOsmStation({
      type,
      id: element.id,
      latitude,
      longitude,
      stationName: tags.name || tags['name:en'],
      state: tags['addr:state'],
      district: tags['addr:district'] || tags['addr:county'],
      city: tags['addr:city'] || tags['addr:town'] || tags['addr:village'],
      postcode: tags['addr:postcode'],
      address,
      phoneRaw: tags.phone || tags['contact:phone'] || tags['contact:mobile'],
      alternativePhoneRaw: tags['contact:phone:2'] || tags['phone:mobile'],
      websiteRaw: tags.website || tags['contact:website']
    })];
  });
}

export function normalizeNominatimPoliceElements(results) {
  return (Array.isArray(results) ? results : []).flatMap((item) => {
    const type = ['node', 'way', 'relation'].includes(item.osm_type) ? item.osm_type : null;
    if (!type || !Number.isInteger(Number(item.osm_id))) return [];
    const latitude = Number(item.lat);
    const longitude = Number(item.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
    const addr = item.address || {};
    const countryCode = String(addr.country_code || '').toLowerCase();
    const country = normalizeText(addr.country);
    if (countryCode && countryCode !== 'in' && country !== 'india') return [];
    if (item.category !== 'amenity' || item.type !== 'police') return [];
    const extratags = item.extratags || {};
    const city = addr.city || addr.town || addr.village || '';
    const street = [addr.house_number, addr.road].filter(Boolean).join(' ');
    const formattedAddress = [
      street,
      addr.suburb || addr.neighbourhood,
      city || addr.municipality,
      addr.state,
      addr.postcode
    ].filter(Boolean).join(', ');
    return [buildOsmStation({
      type,
      id: item.osm_id,
      latitude,
      longitude,
      stationName: item.name || extratags['name:en'] || addr.amenity,
      state: addr.state || '',
      district: addr.state_district || addr.county || addr.district || '',
      city,
      postcode: addr.postcode,
      address: formattedAddress || item.display_name || '',
      phoneRaw: extratags.phone || extratags['contact:phone'] || extratags['contact:mobile'],
      alternativePhoneRaw: extratags['contact:phone:2'] || extratags['phone:mobile'],
      websiteRaw: extratags.website || extratags['contact:website']
    })];
  });
}

function boundingViewbox(latitude, longitude, radiusMeters) {
  const deltaLat = radiusMeters / 111320;
  const cosLat = Math.max(0.1, Math.cos(latitude * Math.PI / 180));
  const deltaLon = radiusMeters / (111320 * cosLat);
  const minLon = Math.max(-180, longitude - deltaLon).toFixed(6);
  const maxLon = Math.min(180, longitude + deltaLon).toFixed(6);
  const minLat = Math.max(-90, latitude - deltaLat).toFixed(6);
  const maxLat = Math.min(90, latitude + deltaLat).toFixed(6);
  return `${minLon},${maxLat},${maxLon},${minLat}`;
}

async function fetchNominatimPoiAtRadius(latitude, longitude, radiusMeters, request = requestNominatim) {
  const key = `nominatim-poi:${latitude.toFixed(4)}:${longitude.toFixed(4)}:${radiusMeters}`;
  return cached(key, OVERPASS_TTL_MS, async () => {
    const params = {
      q: '[amenity=police]',
      format: 'jsonv2',
      addressdetails: 1,
      extratags: 1,
      limit: 50,
      countrycodes: 'in',
      viewbox: boundingViewbox(latitude, longitude, radiusMeters),
      bounded: 1
    };
    if (OSM_CONTACT_EMAIL) params.email = OSM_CONTACT_EMAIL;
    const response = await request(params);
    if (!Array.isArray(response.data)) {
      const error = new Error('Nominatim returned an unexpected response.');
      error.statusCode = response.status;
      throw error;
    }
    return normalizeNominatimPoliceElements(response.data);
  });
}

export async function findNominatimPoliceStations(latitude, longitude, request = requestNominatim) {
  const radii = [5000, 20000];
  let lastError = null;
  for (const radiusMeters of radii) {
    try {
      const stations = await fetchNominatimPoiAtRadius(latitude, longitude, radiusMeters, request);
      if (stations.length || radiusMeters === radii[radii.length - 1]) {
        return {
          stations,
          radius_m: radiusMeters,
          warning: null,
          response_status: 200,
          http_status: 200,
          provider: 'nominatim',
          endpoint: NOMINATIM_URL
        };
      }
    } catch (error) {
      lastError = error;
      break;
    }
  }
  const status = lastError?.response?.status || lastError?.statusCode || null;
  return {
    stations: [],
    radius_m: null,
    warning: status
      ? `OpenStreetMap station lookup is temporarily unavailable (HTTP ${status}).`
      : 'OpenStreetMap station lookup timed out or is unavailable.',
    response_status: null,
    http_status: status,
    provider: null,
    endpoint: null
  };
}

async function defaultOverpassRequest(endpoint, query) {
  const body = new URLSearchParams({ data: query });
  return axios.post(endpoint, body, {
    timeout: 10000,
    headers: {
      'User-Agent': OSM_USER_AGENT,
      'Content-Type': 'application/x-www-form-urlencoded'
    }
  });
}

async function fetchOverpassAtRadius(latitude, longitude, radiusMeters, location, endpoint, overpassRequest = defaultOverpassRequest) {
  const key = `overpass:${endpoint}:${latitude.toFixed(4)}:${longitude.toFixed(4)}:${radiusMeters}`;
  return cached(key, OVERPASS_TTL_MS, async () => {
    const response = await overpassRequest(endpoint, buildOverpassQuery(latitude, longitude, radiusMeters));
    if (!response.data || typeof response.data !== 'object' ||
        !Array.isArray(response.data.elements) || response.data.remark) {
      const error = new Error('Overpass returned an incomplete or invalid response.');
      error.statusCode = response.status;
      throw error;
    }
    return normalizeOverpassElements(response.data?.elements, location);
  });
}

export async function findOpenStreetMapStations(latitude, longitude, location = {}, options = {}) {
  const radii = [5000, 10000, 20000];
  const endpoints = options.endpoints || [...new Set([OVERPASS_URL, ...OVERPASS_FALLBACK_URLS])];
  const overpassRequest = options.overpassRequest || defaultOverpassRequest;
  const nominatimRequest = options.nominatimRequest || requestNominatim;
  let lastError = null;
  for (const radiusMeters of radii) {
    let responseSucceeded = false;
    for (const endpoint of endpoints) {
      try {
        const stations = await fetchOverpassAtRadius(latitude, longitude, radiusMeters, location, endpoint, overpassRequest);
        responseSucceeded = true;
        if (stations.length || radiusMeters === radii[radii.length - 1]) {
          return {
            stations,
            radius_m: radiusMeters,
            warning: null,
            response_status: 200,
            http_status: 200,
            overpass_http_status: 200,
            provider: 'overpass',
            endpoint
          };
        }
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!responseSucceeded) break;
  }

  const overpassStatus = lastError?.response?.status || lastError?.statusCode || null;
  const nominatimResult = await findNominatimPoliceStations(latitude, longitude, nominatimRequest);
  if (nominatimResult.response_status === 200) {
    return {
      ...nominatimResult,
      overpass_http_status: overpassStatus
    };
  }

  const status = overpassStatus || nominatimResult.http_status || null;
  const warning = lastError?.statusCode
    ? `OpenStreetMap returned an unusable response (HTTP ${lastError.statusCode}).`
    : status
      ? `OpenStreetMap station lookup is temporarily unavailable (HTTP ${status}).`
      : 'OpenStreetMap station lookup timed out or is unavailable.';
  return {
    stations: [],
    radius_m: null,
    warning,
    response_status: null,
    http_status: status,
    overpass_http_status: overpassStatus,
    provider: null,
    endpoint: null
  };
}

function stationCoordinates(station) {
  if (station.latitude === null || station.latitude === undefined || station.latitude === '' ||
      station.longitude === null || station.longitude === undefined || station.longitude === '') return null;
  const latitude = Number(station.latitude);
  const longitude = Number(station.longitude);
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    Number.isFinite(longitude) && longitude >= -180 && longitude <= 180
    ? { latitude, longitude }
    : null;
}

function addressSimilarity(left, right) {
  const leftTokens = new Set(normalizeText(left).split(' ').filter((token) => token.length > 2));
  const rightTokens = new Set(normalizeText(right).split(' ').filter((token) => token.length > 2));
  if (!leftTokens.size || !rightTokens.size) return 0;
  const intersection = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  return intersection / Math.max(leftTokens.size, rightTokens.size);
}

export function areDuplicateStations(left, right) {
  const leftName = normalizeText(left.station_name || left.name);
  const rightName = normalizeText(right.station_name || right.name);
  if (!leftName || !rightName) return false;
  const sameName = leftName === rightName;
  const leftCoordinates = stationCoordinates(left);
  const rightCoordinates = stationCoordinates(right);
  const distance = leftCoordinates && rightCoordinates
    ? haversineDistanceKm(
      leftCoordinates.latitude,
      leftCoordinates.longitude,
      rightCoordinates.latitude,
      rightCoordinates.longitude
    )
    : null;
  if (sameName && distance !== null && distance <= 0.25) return true;
  if (sameName && addressSimilarity(left.address, right.address) >= 0.6) return true;
  if (sameName && left.pincode && left.pincode === right.pincode) return true;
  const similarName = leftName.includes(rightName) || rightName.includes(leftName);
  return similarName && distance !== null && distance <= 0.08 &&
    addressSimilarity(left.address, right.address) >= 0.3;
}

function distanceForStation(station, origin) {
  const coordinates = stationCoordinates(station);
  return coordinates && origin
    ? haversineDistanceKm(origin.latitude, origin.longitude, coordinates.latitude, coordinates.longitude)
    : null;
}

function normalizeStoredStation(row, origin) {
  const verified = Boolean(row.is_verified) && !Boolean(row.is_demo);
  const isOpenStreetMap = row.external_source === 'OpenStreetMap';
  const officialPhone = verified ? row.phone : null;
  const officialAlternativePhone = verified ? row.alternative_phone : null;
  const externalPhone = !row.is_demo
    ? (row.external_phone || (isOpenStreetMap && !verified ? row.phone : null))
    : null;
  const contactPhone = officialPhone || externalPhone || (!row.is_demo && !verified ? row.phone : null);
  const externalAlternativePhone = !row.is_demo
    ? (row.external_alternative_phone || (isOpenStreetMap && !verified ? row.alternative_phone : null))
    : null;
  const contactAlternativePhone = officialAlternativePhone || externalAlternativePhone ||
    (!row.is_demo && !verified ? row.alternative_phone : null);
  return {
    id: `db:${row.id}`,
    database_id: row.id,
    external_source: row.external_source || null,
    external_id: row.external_id || null,
    station_name: row.station_name,
    state: row.state,
    district: row.district,
    city: row.city,
    pincode: row.pincode,
    address: row.address,
    phone: contactPhone || null,
    alternative_phone: contactAlternativePhone || null,
    website: row.website || null,
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    distance_km: distanceForStation(row, origin),
    is_verified: verified,
    is_demo: Boolean(row.is_demo),
    phone_verified: Boolean(verified && (officialPhone || officialAlternativePhone)),
    phone_source: verified && (officialPhone || officialAlternativePhone)
      ? 'Verified official police source'
      : externalPhone
        ? 'OpenStreetMap (unverified)'
        : null,
    verification_status: verified
      ? 'Verified official database record'
      : externalPhone
        ? 'Unverified phone number from OpenStreetMap'
        : isOpenStreetMap
        ? 'Unverified OpenStreetMap data'
        : 'Unverified database record',
    source: isOpenStreetMap ? 'OpenStreetMap (cached in MySQL)' : 'Reunivore police-station database',
    source_url: row.source_url || null,
    osm_source_url: row.external_source_url || (isOpenStreetMap ? row.source_url : null),
    last_verified_at: row.last_verified_at,
    fetched_at: row.fetched_at || null,
    pincode_match: row.pincode_match
  };
}

function preferVerifiedContact(primary, secondary) {
  const primaryVerified = Boolean(primary.phone_verified && (primary.phone || primary.alternative_phone));
  const secondaryVerified = Boolean(secondary.phone_verified && (secondary.phone || secondary.alternative_phone));
  const primaryHasContact = Boolean(primary.phone || primary.alternative_phone);
  const secondaryHasContact = Boolean(secondary.phone || secondary.alternative_phone);
  const contact = primaryVerified ? primary : secondaryVerified ? secondary : primaryHasContact ? primary : secondary;
  const officialRecord = primary.is_verified ? primary : secondary.is_verified ? secondary : null;
  const sourceRecord = primary.source === 'OpenStreetMap' ? primary : secondary;
  return {
    ...(officialRecord || primary),
    phone: contact.phone || null,
    alternative_phone: contact.alternative_phone || null,
    phone_verified: Boolean(contact.phone_verified && (contact.phone || contact.alternative_phone)),
    verification_status: contact.phone_verified
      ? 'Verified official contact'
      : (contact.phone || contact.alternative_phone)
        ? 'Unverified phone number from OpenStreetMap'
        : (officialRecord || primary).verification_status,
    website: primary.website || secondary.website || null,
    external_source: primary.external_source || secondary.external_source || null,
    external_id: primary.external_id || secondary.external_id || null,
    phone_source: contact.phone_source || (contact.phone_verified ? 'Verified official police source' : (contact.phone || contact.alternative_phone) ? 'OpenStreetMap (unverified)' : null),
    fetched_at: primary.fetched_at || secondary.fetched_at || null,
    osm_source_url: primary.source === 'OpenStreetMap' ? primary.source_url : secondary.source === 'OpenStreetMap' ? secondary.source_url : null,
    source: officialRecord ? officialRecord.source : sourceRecord.source,
    source_url: officialRecord?.source_url || sourceRecord.source_url || null,
    distance_km: primary.distance_km ?? secondary.distance_km,
    latitude: primary.latitude ?? secondary.latitude,
    longitude: primary.longitude ?? secondary.longitude
  };
}

export function mergePoliceStations(databaseRows, openStreetMapStations, origin) {
  const stations = databaseRows.map((row) => normalizeStoredStation(row, origin));
  for (const external of openStreetMapStations) {
    external.distance_km = distanceForStation(external, origin);
    const duplicateIndex = stations.findIndex((station) => areDuplicateStations(station, external));
    if (duplicateIndex >= 0) {
      stations[duplicateIndex] = preferVerifiedContact(stations[duplicateIndex], external);
    } else {
      stations.push(external);
    }
  }
  return stations.sort((left, right) => {
    if (left.distance_km === null && right.distance_km !== null) return 1;
    if (right.distance_km === null && left.distance_km !== null) return -1;
    if (left.distance_km !== null && right.distance_km !== null && left.distance_km !== right.distance_km) {
      return left.distance_km - right.distance_km;
    }
    return Number(right.phone_verified) - Number(left.phone_verified);
  }).slice(0, 50);
}

export function clearPoliceConnectCache() {
  cache.clear();
}
