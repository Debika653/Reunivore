# 🫶 Reunivore

[![React](https://img.shields.io/badge/React-18-149eca?logo=react&logoColor=white)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![MySQL](https://img.shields.io/badge/MySQL-8%2B-4479A1?logo=mysql&logoColor=white)](https://www.mysql.com/)

**Reunivore — Missing Person Registry System**

Reunivore is a community registry for reporting missing-person cases, finding approved reports, and sharing case updates. It pairs a React web application with an Express REST API and a MySQL database.

> **Safety notice:** Reunivore is not an emergency service, police reporting channel, identity-verification service, or substitute for contacting local authorities. Contact the police immediately if someone may be in danger.

## At a glance

| Area | Implemented |
| --- | --- |
| Public | Search approved cases, view case details and timelines, search police-station contacts |
| Registered users | Submit reports and sightings, view their dashboard, track their own reports |
| Administrators | Review and approve/reject reports and sightings, manage police-station records, post manual progress updates |
| API and data | Express REST API, JWT authentication, MySQL schema and migrations |
| External services | Optional Nominatim/Overpass police-station discovery; results are not official verification |

## Problem and objectives

Families and communities need a shared place to make missing-person information discoverable and keep case updates together. Reunivore aims to:

- Make approved case reports searchable in one community registry.
- Give reporters a way to follow moderation decisions and manually entered progress updates.
- Put reports and sightings through an administrator review workflow before public display.
- Help users locate police-station contacts while clearly distinguishing verified records from external map data.
- Avoid presenting the registry as a substitute for official investigations or emergency response.

## Features

### Public and registered-user features

- Register and sign in with email/password; API sessions use signed JWTs and passwords are stored as bcrypt hashes.
- Search and filter approved missing-person cases; view case details and chronological events.
- Submit a report with a photo, person details, last-seen information, and optional identity hint.
- Receive a generated case ID for a submitted report.
- Check for possible similar approved reports and submit sightings for administrator review.
- View a private dashboard and track moderation status and manually posted case progress.
- Search local police-station records and nearby OpenStreetMap results by location/PIN.

### Administrator features

- Review report and sighting queues; approve or reject submissions and add moderation notes.
- View aggregate report counts and manage police-station catalogue records, including CSV imports.
- Verify or deactivate station entries and distinguish official verified contacts from unverified external data.
- Add public progress updates and private notes. Corrections append a new audit entry rather than replacing the previous update.

### Missing-person reporting and case tracking

Reports are submitted by authenticated users and held for moderation. An approved report can appear in public search. The backend generates a `REU-<year>-<six-digit record ID>` case ID and persists report events. Administrators can separately post progress statuses and user-visible updates; those are manual entries, not automatic investigation or location tracking.

### Police-station search

Search begins with stored catalogue records, then may use Nominatim and Overpass to discover nearby OpenStreetMap entries. External contacts remain unverified and are not treated as authoritative. The included station catalogue is a limited pilot, not a nationwide directory. Provider availability and usage limits apply.

## Technology stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 18, Vite, React Router, Leaflet / React Leaflet, Lucide |
| Backend | Node.js (ES modules), Express 4, Multer, Sharp, Helmet, CORS, rate limiting |
| Database | MySQL 8+, `mysql2`, SQL schema and numbered migrations |
| Authentication | bcryptjs password hashes, JSON Web Tokens |
| Data and maps | CSV station import, Nominatim, Overpass, OpenStreetMap tiles |

## Architecture

```text
Browser (React + Vite)
  ├─ REST requests ───────────────> Express API (Node.js)
  │                                  ├─ JWT authentication and admin authorization
  │                                  ├─ MySQL reads/writes and case moderation
  │                                  ├─ Uploaded image validation and metadata-stripping re-encode
  │                                  └─ Optional Nominatim / Overpass station lookup
  └─ OpenStreetMap map tiles

Express API ──────────────────────> MySQL registry
```

The API defaults to `http://localhost:4000`; Vite defaults to `http://localhost:5173`. User-uploaded photos are re-encoded before storage to remove embedded metadata. The checked-in `server/uploads/demo-silhouette.svg` is synthetic artwork; real uploaded photos are excluded from Git.

## Project structure

```text
.
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── README.md
├── client/
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx
│       ├── main.jsx
│       ├── styles.css
│       ├── pages/
│       │   ├── AdminDashboard.jsx
│       │   └── CaseProgressTracker.jsx
│       ├── routes/
│       │   ├── AdminRoute.jsx
│       │   └── ProtectedRoute.jsx
│       └── styles/
│           ├── AdminDashboard.css
│           └── CaseProgressTracker.css
├── database/
│   └── datasets/
│       ├── bankura_barjora_station.csv
│       └── police_stations_template.csv
├── server/
│   ├── package.json
│   ├── schema.sql
│   ├── migrations/
│   │   ├── 001_police_stations_catalog.sql
│   │   ├── 002_policeconnect_external_cache.sql
│   │   ├── 003_case_ids.sql
│   │   ├── 004_case_progress_tracking.sql
│   │   └── 005_soft_delete_reports.sql
│   ├── src/
│   │   ├── auth.js
│   │   ├── db.js
│   │   ├── importPoliceStations.js
│   │   ├── index.js
│   │   ├── photoSanitizer.js
│   │   ├── photoSanitizer.test.js
│   │   ├── policeConnect.js
│   │   ├── policeConnect.test.js
│   │   ├── policeStationRepository.js
│   │   ├── policeStations.js
│   │   ├── policeStations.test.js
│   │   ├── seedAdmin.js
│   │   ├── seedDemo.js
│   │   └── updateAdminEmail.js
│   └── uploads/
│       ├── .gitkeep
│       └── demo-silhouette.svg
└── node_modules/ (local dependencies; not committed)
```

The directory tree reflects the application source. Local environment files, installed dependencies, build output, and uploaded case photos are intentionally omitted from the repository.

## Requirements

- Node.js 20 or newer and npm.
- MySQL 8 or a compatible MySQL server.

## Installation and configuration

1. Clone the repository and install workspace dependencies from its root:

   ```sh
   git clone https://github.com/Debika653/Reunivore.git
   cd Reunivore
   npm install
   ```

2. Create the database and base tables by running `server/schema.sql` in MySQL. The schema creates `reunivore_registry_db`.
3. Copy `.env.example` to `server/.env` and set the database connection details and a random `JWT_SECRET` of at least 32 characters. Keep this file private.
4. Copy `client/.env.example` to `client/.env` if you need to change the API or OpenStreetMap tile URLs. The defaults are suitable for local development.
5. Apply only the migrations required by the database's current version. For a fresh install, `server/schema.sql` already includes the current schema; do not rerun migrations against an already-updated database. Existing installations should follow each migration's own instructions and apply it once.

### Database and migrations

- Fresh database: run `server/schema.sql`.
- Existing database: review `server/migrations/001_police_stations_catalog.sql`, `002_policeconnect_external_cache.sql`, `003_case_ids.sql`, `004_case_progress_tracking.sql`, and `005_soft_delete_reports.sql` and apply only those not already applied, in numeric order.
- Never rerun an `ALTER TABLE` migration or recreate an existing database as part of an upgrade.
- The station pilot CSV is based on public police-station contact information; review source and accuracy before operational use. The template is `database/datasets/police_stations_template.csv`.

### Environment variables

The root `.env.example` documents backend settings: `PORT`, `CLIENT_ORIGIN`, `JWT_SECRET`, `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`, and optional Nominatim/Overpass settings. `client/.env.example` documents `VITE_API_URL` and `VITE_OSM_TILE_URL`. Vite-exposed variables are public browser configuration; never put credentials or secrets in `VITE_*` variables.

## Run and test

From the project root:

```sh
npm run dev
npm run build
npm test --prefix server
```

Or run each service separately in separate terminals:

```sh
npm run dev --prefix server
npm run dev --prefix client
```

The API starts on port 4000 and the frontend on port 5173 by default. To create a local administrator, choose a strong password and run:

```sh
npm run seed:admin -- "Registry Moderator" moderator@example.org 5551234567 "your-strong-password"
```

To insert fictional demo records for UI testing only:

```sh
npm run seed:demo -- --confirm-demo-data
```

This prints a randomly generated one-time demo password. Use only a disposable local database and remove demo accounts/data before deployment.

Import police station records from a CSV that follows the supplied template:

```sh
npm run import:police-stations -- "C:\path\to\police_stations.csv"
```

## Screenshots and assets

No safe application screenshots are currently included. The repository includes only the synthetic `server/uploads/demo-silhouette.svg` placeholder; real case photographs and local uploads are ignored. Add screenshots only after checking that they contain no real personal information, credentials, or identifiable missing-person imagery.

## Limitations and incomplete capabilities

- Progress updates are manually entered by administrators; there is no automatic police, investigation, or location-tracking integration.
- Police-station coverage is a limited catalogue plus best-effort public OSM search, not a verified nationwide directory. External station details require official-source review.
- The application does not verify identities against government systems and does not replace filing an official police report.
- External geocoding/map services may be unavailable or rate-limited; they are not guaranteed operational services.
- Production hosting, operational access controls, retention policy, and protected persistent photo storage must be configured by the deployer.

## Future scope

Possible future work includes broader verified station coverage, formal partnerships and verification workflows, deployment hardening and retention controls, accessibility/localization improvements, and safe operational monitoring. These are proposals, not currently implemented features.

## Contributors and acknowledgements

- **Contributors:** Reunivore project contributors.
- **Acknowledgements:** React, Vite, Express, MySQL, Leaflet, OpenStreetMap contributors, Nominatim, and Overpass. Follow each service's attribution and usage terms when deploying or redistributing data.

## Detailed setup notes

1. For a fresh install, create the database and tables by running `server/schema.sql` in MySQL. The database is named `reunivore_registry_db`.
2. Copy `.env.example` to `server/.env` and set your MySQL connection details and a random `JWT_SECRET` of at least 32 characters. Keep `.env` private.
3. Install dependencies from the workspace root:

   ```sh
   npm install
   ```

4. Start the API and frontend:

   ```sh
   npm run dev
   ```

   The frontend runs at `http://localhost:5173` and the API at `http://localhost:4000`.

5. To create an administrator, run this from the workspace root (choose a strong password of at least 12 characters):

   ```sh
   npm run seed:admin -- "Registry Moderator" moderator@example.org 5551234567 "your-strong-password"
   ```

6. If upgrading a database created with the original five-table schema, apply `server/migrations/001_police_stations_catalog.sql` once. If upgrading the PoliceConnect catalog schema, apply `server/migrations/002_policeconnect_external_cache.sql` once. Apply `server/migrations/004_case_progress_tracking.sql` to add the manual progress-history table. Apply `server/migrations/005_soft_delete_reports.sql` once to add soft-deletion audit fields. These migrations do not remove existing records. Never rerun an `ALTER TABLE` migration or recreate an existing database.
7. Download `database/datasets/police_stations_template.csv`, add contact records only from official sources, and import the CSV as described below. Imported records are unverified until an administrator reviews them.

For local UI testing only, you can insert clearly labeled synthetic cases and a temporary demo moderator account:

```sh
npm run seed:demo -- --confirm-demo-data
```

The command prints a randomly generated, one-time demo login. The seeded people and sightings are fictional and labeled as demo records. It does not add police station records.

### Police station data

The CSV template is `database/datasets/police_stations_template.csv`. Use the exact headers in that file and preserve an official source URL for every record. PIN codes are stored as text. Imports are left unverified and cannot be called from the public UI until an administrator verifies the source and contact number.

Import a CSV from the workspace root:

```sh
npm run import:police-stations -- "C:\path\to\police_stations.csv"
```

Administrators can also add, edit, verify, deactivate, and import station records in the dashboard. Search starts with relevant MySQL records, then uses Nominatim and Overpass to find nearby `amenity=police` objects if the search cache is missing or expired. Search responses combine both sources and sort by Haversine distance when coordinates are available. An empty result offers emergency 112 and official/map search links; the app never fabricates station contacts. A PIN match does not establish station jurisdiction.

External OSM station objects are cached in `police_stations`, keyed by the unique `(external_source, external_id)` pair. The station's PIN is populated only from its OSM `addr:postcode` tag. The PIN/locality query, geocoded origin, result station IDs, and cache expiry are stored separately in `police_station_search_cache`. OSM phone tags are stored as unverified external contact fields; verified official contacts are kept separately and are never overwritten by OSM refreshes. An administrator must review an official police source before promoting an external number to a callable verified contact.

The pilot dataset includes Barjora Police Station for PIN 722202, sourced from the [official Bankura Police detail page](https://bankurapolice.wb.gov.in/ps-detail/6) and checked on 2026-12-11. The catalog is not nationwide, and a dynamic OSM search may still have no results when OSM has no station object or an external service is unavailable.

### Manual case progress

For an existing database, apply `server/migrations/004_case_progress_tracking.sql` once. It creates a separate append-only progress-history table and does not update existing case records. Cases with no manual updates display `Awaiting Investigation Update` without creating a progress entry. Report approval remains independent from investigation progress.

Administrators can use **Manage Progress** in Admin Report Management to add a user-visible update and a separate private Admin note. Corrections are saved as new entries linked to the prior entry, preserving the audit history. Reporting users can use **Track Progress** beside each report in My Dashboard to view the approval status, current manual progress, latest public update, and newest-first history. No investigation or police activity is generated automatically.

### Dynamic PoliceConnect services

The backend reads these optional settings from `server/.env` (copy `.env.example`):

- `NOMINATIM_URL`: Nominatim search endpoint; default `https://nominatim.openstreetmap.org/search`.
- `OVERPASS_URL`: primary Overpass interpreter endpoint; default `https://overpass-api.de/api/interpreter`.
- `OVERPASS_FALLBACK_URLS`: optional comma-separated Overpass endpoints to try if the primary endpoint fails. Configure only services whose use terms you accept.
- `OSM_USER_AGENT`: stable application identifier sent by the backend to Nominatim and Overpass. Add a public contact URL/email for deployments.
- `OSM_CONTACT_EMAIL`: optional Nominatim contact parameter.

The React map uses `VITE_OSM_TILE_URL` from `client/.env` (copy `client/.env.example`). The default is the standard `https://tile.openstreetmap.org/{z}/{x}/{y}.png` endpoint; the map shows OpenStreetMap attribution and sends the page referrer. The browser only requests tiles in the visible map area; do not prefetch or bulk-download tiles.

Data flow:

1. React validates the Indian six-digit PIN and calls `GET /api/police-stations/search` through Axios.
2. Express validates it again, reads verified/local station rows from MySQL, and checks the persistent six-hour search cache.
3. On a cache miss, the backend asks Nominatim to geocode the PIN/locality with `countrycodes=in`. It rejects non-India, mismatched-postcode, and ambiguous results. Nominatim requests are serialized to at most one per second per server process and successful search results are cached in memory for 24 hours.
4. The backend submits a bounded Overpass query for `amenity=police` around the origin: 5 km first, then 10 km and 20 km only when the prior radius has no stations. Requests time out after 20 seconds. OSM features are deduplicated against each other and MySQL using names, addresses, PINs, and coordinates.
5. Stations are returned immediately, sorted by approximate straight-line distance. Successfully fetched OSM objects are upserted into MySQL by their source ID; the PIN is never copied from the user's search. The response's search origin and station IDs are saved in `police_station_search_cache` for six hours.
6. Official verified MySQL phone numbers remain authoritative. OSM contacts are explicitly unverified and cannot be called until manually confirmed. If Nominatim or Overpass is unavailable, the API returns matching MySQL/cached stations with a warning and official links.

Nominatim, Overpass, and OpenStreetMap tiles are community services with best-effort availability and usage limits, not guaranteed APIs. The application does not send personal case/report data to them. Nominatim is user-triggered (not autocomplete), country restricted, cached, and rate-limited to its published maximum. OSM data is under ODbL; retain attribution and review share-alike requirements before redistributing a derived database. Verify contact details and station jurisdiction with official police channels. Emergency: **112**.

### PoliceConnect validation results

The backend tests (8/8) and frontend production build passed. The running API health check returned `200`, and an invalid PIN (`000001`) was rejected with `400`. MySQL insert/update and persistent search-cache SQL were also exercised in rollback-only transactions; the test confirmed external phone numbers remain unverified and the search PIN is not copied onto a station. Those transactions were rolled back and did not add test records.

Live provider checks for the requested PINs produced these results:

| PIN | Nominatim | Overpass / local result |
| --- | --- | --- |
| 700125 | HTTP 200; exact PIN match with the supplied West Bengal / North 24 Parganas / Barasat locality, 22.75114, 88.49396 | Retest returned the correct geocoded origin; Overpass timed out and no local match exists |
| 722202 | HTTP 200; geocoded to 23.41809, 87.26505 | HTTP 502; the existing verified Barjora Police Station record was returned |
| 700001 | PIN geocoding succeeded (the screenshot does not show coordinates) | Overpass returned HTTP 502; no matching local record |
| 110001 | HTTP 200; geocoded to 28.62911, 77.21932 | Request timed out; no local match |
| 400001 | HTTP 200; geocoded to 18.99433, 72.85485 | HTTP 502; no local match |

Consequently, no live OSM stations were received or inserted during these checks. The documented Private.coffee mirror returned HTML instead of JSON, and the VK mirror returned HTTP 504, so neither was usable as a fallback in this environment. The database upsert logic has been exercised against MySQL transactionally, but successful caching of a genuine external station, the persistent cache hit after a successful live search, and rendering real station markers remain unverified until an Overpass endpoint returns valid data. This is an external-service availability limitation, not evidence that these PINs have no nearby police stations.

Build the frontend with `npm run build`. Uploaded report photos are stored in `server/uploads`; production deployments should use protected, persistent storage and a secure HTTPS origin.

## Features

- Email/password registration and login with signed JWTs; passwords are stored as bcrypt hashes.
- Private user dashboards for tracking reports and submitted sightings.
- Required photo and report fields, with an optional private identity hint. The hint is not government verification.
- Public filters for approved reports and a DuplicateGuard check for similar approved reports by name, age, and last-seen location.
- Admin review of reports and sightings; approved updates appear in a chronological case timeline.
- PoliceConnect PIN/state/district/city search, official-source metadata, verified-only calling, directions, and administrator CSV/catalog management.
- Responsive English-only interface, private reporter contact details, and clear official-complaint disclaimers.
