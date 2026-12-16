import { startTransition, useCallback, useEffect, useState } from 'react';
import { Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import L from 'leaflet';
import { MapContainer, Marker, Popup, TileLayer } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, Bell, Check,
  CircleAlert, Clock3, FileSearch, HeartHandshake, MapPin, Menu, Plus, RefreshCw, Search, Shield,
  ShieldCheck, Siren, Sparkles, Upload, UserRound, Users, X
} from 'lucide-react';
import ProtectedRoute from './routes/ProtectedRoute.jsx';
import AdminRoute from './routes/AdminRoute.jsx';
import AdminDashboard from './pages/AdminDashboard.jsx';
import CaseProgressTracker from './pages/CaseProgressTracker.jsx';

const API = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
const OSM_TILE_URL = import.meta.env.VITE_OSM_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const policeStationMarker = L.divIcon({
  className: 'police-map-marker',
  html: '<span></span>',
  iconSize: [20, 20],
  iconAnchor: [10, 10]
});
const DISCLAIMER = 'Reunivore does not replace filing an official police complaint. Please contact local authorities immediately.';
const DEFAULT_CASE_PROGRESS_STATUS = 'Awaiting Investigation Update';

async function request(path, { token, ...options } = {}) {
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  let response;
  try {
    response = await fetch(`${API}/api${path}`, { ...options, headers });
  } catch {
    throw new Error('Cannot reach the Reunivore server. Make sure the app services are running and try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error || 'Something went wrong. Please try again.');
    error.status = response.status;
    throw error;
  }
  if (!data || typeof data !== 'object') throw new Error('Invalid server response.');
  return data;
}

async function requestList(path, options) {
  const rows = await request(path, options);
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object')) {
    throw new Error('Unable to load results.');
  }
  return rows;
}

function imageUrl(url) {
  return url?.startsWith('http') ? url : `${API}${url || ''}`;
}

function dateLabel(value) {
  if (!value) return 'Date unavailable';
  return new Date(value).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
}

function dateTimeLabel(value) {
  if (!value) return 'Date and time unavailable';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date and time unavailable';
  return date.toLocaleString('en', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function App() {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(() => localStorage.getItem('reunivore_token'));
  const [sessionError, setSessionError] = useState('');
  const [checking, setChecking] = useState(Boolean(token));
  const [mobileMenu, setMobileMenu] = useState(false);
  const routerNavigate = useNavigate();
  const location = useLocation();

  const navigate = useCallback((next, item = null) => {
    const routes = {
      home: '/',
      auth: '/signin',
      signup: '/signup',
      search: '/find-someone',
      report: '/report-someone',
      police: '/find-police-station',
      dashboard: '/dashboard',
      admin: '/admin', review: '/admin/reports'
    };

    if (next === 'case') {
      routerNavigate(`/case/${item?.case_id || item?.id}`);
    } else {
      routerNavigate(routes[next] || '/');
    }
    setMobileMenu(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [routerNavigate]);

  const onAuth = (result) => {
    if (!result?.user?.id || !result.token) throw new Error('Invalid sign-in response.');
    setUser(result.user);
    setToken(result.token);
    localStorage.setItem('reunivore_user', JSON.stringify(result.user));
    localStorage.setItem('reunivore_token', result.token);
    const from = location.state?.from;
    const admin = result.user.role === 'admin';
    const fromPath = typeof from === 'string' ? from.split(/[?#]/, 1)[0] : '';
    const allowed = ['/dashboard', '/report-someone', ...(admin ? ['/admin', '/admin/reports'] : [])];
    routerNavigate(allowed.includes(fromPath) ? from : admin ? '/admin/reports' : '/dashboard', { replace: true });
    setMobileMenu(false);
  };

  const clearExpiredSession = useCallback(() => {
    localStorage.removeItem('reunivore_user');
    localStorage.removeItem('reunivore_token');
    setUser(null);
    setToken(null);
  }, []);

  const logout = () => {
    startTransition(() => {
      navigate('home');
      clearExpiredSession();
    });
  };

  useEffect(() => {
    if (!token || !checking) return;
    let active = true;
    request('/me', { token }).then(({ user }) => {
      if (active && user?.id) setUser(user);
    }).catch(error => {
      if (!active) return;
      if (error.status === 401) clearExpiredSession();
      else setSessionError('Could not verify your session. Please try again.');
    }).finally(() => {
      if (active) setChecking(false);
    });
    return () => { active = false; };
  }, [checking, token, clearExpiredSession]);

  if (checking) return <div className="loading-state">Checking your session...</div>;
  if (sessionError) return <div className="content-page">
    <Notice tone="warning">{sessionError}</Notice>
    <button className="button button-primary" onClick={() => window.location.reload()}>Retry</button>
    <button className="button button-outline" onClick={() => { setSessionError(''); logout(); }}>Sign out</button>
  </div>;
  const isActive = (path) => location.pathname === path ||
    (path === '/admin' && location.pathname.startsWith('/admin'));

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => navigate('home')} aria-label="Reunivore home">
          <span className="brand-mark"><HeartHandshake size={20} strokeWidth={2.2} /></span>
          <span>reunivore<span className="brand-period">.</span></span>
        </button>
        <button className="mobile-toggle icon-button" onClick={() => setMobileMenu(!mobileMenu)} aria-label="Toggle menu">
          {mobileMenu ? <X size={20} /> : <Menu size={20} />}
        </button>
        <nav className={`nav-links ${mobileMenu ? 'nav-open' : ''}`}>
          <button className={isActive('/find-someone') ? 'nav-active' : ''} onClick={() => navigate('search')}>Find someone</button>
          <button className={isActive('/find-police-station') ? 'nav-active' : ''} onClick={() => navigate('police')}>Find police station</button>
          {user ? (
            <>
              <button onClick={() => navigate('dashboard')}>My dashboard</button>
              {user.role === 'admin' && <button onClick={() => navigate('review')}>Review queue</button>}
              <button className="nav-user" onClick={logout}><UserRound size={15} /> Sign out</button>
            </>
          ) : <>
            <button className="nav-user" onClick={() => navigate('auth')}>Sign in</button>
            <button className="nav-user" onClick={() => navigate('signup')}>Sign up</button>
          </>}
          <button className="button button-primary nav-report" onClick={() => navigate('report')}>
            <Plus size={16} /> Report someone
          </button>
        </nav>
      </header>

      <main>
        <Routes>
          <Route path="/" element={<HomePage navigate={navigate} />} />
          <Route path="/signin" element={<AuthPage mode="login" onAuth={onAuth} />} />
          <Route path="/signup" element={<AuthPage mode="register" onAuth={onAuth} />} />
          <Route path="/find-someone" element={<SearchPage onOpen={(item) => navigate('case', item)} />} />
          <Route path="/find-police-station" element={<PolicePage />} />
          <Route path="/report-someone" element={<ProtectedRoute user={user}><ReportPage token={token} user={user} navigate={navigate} /></ProtectedRoute>} />
          <Route path="/dashboard" element={<ProtectedRoute user={user}><DashboardPage token={token} user={user} onOpen={(item) => navigate('case', item)} navigate={navigate} /></ProtectedRoute>} />
          <Route path="/case/:caseId" element={<CaseRoute token={token} navigate={navigate} clearExpiredSession={clearExpiredSession} />} />
          <Route path="/admin" element={<AdminRoute user={user}><AdminDashboard token={token} /></AdminRoute>} />
          <Route path="/admin/reports" element={<AdminRoute user={user}><AdminDashboard key="reports" token={token} reportMode /></AdminRoute>} />
          <Route path="*" element={<NotFoundPage navigate={navigate} />} />
        </Routes>
      </main>
      <footer className="footer">
        <div className="footer-brand"><span className="brand-mark"><HeartHandshake size={17} /></span> reunivore<span className="brand-period">.</span></div>
        <p>A little hope, shared together.</p>
        <div className="footer-disclaimer"><Shield size={15} /> {DISCLAIMER}</div>
        <span className="footer-copyright">© 2026 Reunivore Registry</span>
      </footer>
    </div>
  );
}

function Notice({ children, tone = 'info' }) {
  const Icon = tone === 'warning' ? CircleAlert : ShieldCheck;
  return <div className={`notice notice-${tone}`}><Icon size={17} /><span>{children}</span></div>;
}

function PageIntro({ eyebrow, title, description, back, children }) {
  return (
    <section className="page-intro">
      {back && <button className="back-link" onClick={back}><ArrowLeft size={15} /> Back</button>}
      <span className="eyebrow">{eyebrow}</span>
      <h1>{title}</h1>
      {description && <p>{description}</p>}
      {children}
    </section>
  );
}

function HomePage({ navigate }) {
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <div className="hero-kicker"><span className="pulse-dot" /> A community that keeps looking</div>
          <h1>Every reunion<br />starts with <em>hope.</em></h1>
          <p>One place to share a missing person report, find a familiar face, and bring helpful updates together.</p>
          <div className="hero-actions">
            <button className="button button-primary button-large" onClick={() => navigate('search')}>Search the registry <ArrowRight size={17} /></button>
            <button className="button button-outline button-large" onClick={() => navigate('report')}><Plus size={17} /> Submit a report</button>
          </div>
          <div className="hero-trust"><ShieldCheck size={16} /> Reports are reviewed before they appear publicly</div>
        </div>
        <div className="hero-art">
          <div className="orbit orbit-one"></div><div className="orbit orbit-two"></div>
          <div className="hero-sun"></div>
          <div className="hero-person person-one"><span className="person-head"></span><span className="person-body"></span></div>
          <div className="hero-person person-two"><span className="person-head"></span><span className="person-body"></span></div>
          <div className="hero-person person-three"><span className="person-head"></span><span className="person-body"></span></div>
          <div className="floating-note note-top"><span className="note-icon"><MapPin size={16} /></span><span><b>Nearby support</b><small>Find local police contacts</small></span></div>
          <div className="floating-note note-bottom"><span className="note-check"><Check size={16} /></span><span><b>Updates that matter</b><small>One timeline, shared carefully</small></span></div>
          <span className="art-sparkle sparkle-one">✳</span><span className="art-sparkle sparkle-two">✳</span>
        </div>
      </section>

      <section className="home-stats">
        <div><span className="stat-icon"><Users size={18} /></span><span><b>Community-led</b><small>People helping people</small></span></div>
        <div><span className="stat-icon"><ShieldCheck size={18} /></span><span><b>Reviewed reports</b><small>Before they go public</small></span></div>
        <div><span className="stat-icon"><Clock3 size={18} /></span><span><b>Clear timelines</b><small>Updates in one place</small></span></div>
      </section>

      <section className="steps-section">
        <div className="section-heading"><span className="eyebrow">HOW REUNIVORE HELPS</span><h2>Small steps. <em>Real hope.</em></h2><p>A simple way for communities to share information responsibly.</p></div>
        <div className="steps-grid">
          <Step number="01" icon={<FileSearch size={20} />} title="Look for a match" copy="Search public reports by name, age, gender, or the place someone was last seen." />
          <Step number="02" icon={<Plus size={20} />} title="Share a report" copy="Families can submit the important details and a photo for moderator review." />
          <Step number="03" icon={<Bell size={20} />} title="Keep updates together" copy="Share sightings and follow a clear, chronological case timeline." />
        </div>
      </section>

      <section className="home-cta">
        <div className="cta-symbol"><HeartHandshake size={28} /></div>
        <div><span className="eyebrow">YOU ARE NOT ALONE</span><h2>Help bring someone home.</h2><p>Search for someone or share a report with the community.</p></div>
        <button className="button button-primary" onClick={() => navigate('search')}>Explore the registry <ArrowRight size={16} /></button>
      </section>
      <div className="disclaimer-band"><Shield size={16} /><span>{DISCLAIMER}</span><button onClick={() => navigate('police')}>Find local support <ArrowUpRight size={15} /></button></div>
    </>
  );
}

function Step({ number, icon, title, copy }) {
  return <article className="step-card"><div className="step-top"><span className="step-icon">{icon}</span><span>{number}</span></div><h3>{title}</h3><p>{copy}</p></article>;
}

function PersonCard({ item, onOpen }) {
  return (
    <button className="person-card" onClick={() => onOpen(item)}>
      <div className="card-photo">
        {item.photo_url ? <img src={imageUrl(item.photo_url)} alt={`Portrait submitted for ${item.person_name}`} /> : <span className="photo-placeholder"><UserRound size={32} /></span>}
        <span className="photo-tag"><span className="live-dot" /> Missing</span>
      </div>
      <div className="person-card-body">
        <span className="case-meta">{item.gender} <span>·</span> Age {item.age}</span>
        {item.case_id && <span className="case-meta">Case ID: {item.case_id}</span>}
        <h3>{item.person_name}</h3>
        <div className="case-location"><MapPin size={14} /> {item.last_seen_location}</div>
        <div className="case-date">Last seen {dateLabel(item.last_seen_date)}</div>
        <span className="card-arrow"><ArrowUpRight size={17} /></span>
      </div>
    </button>
  );
}

function SearchPage({ onOpen }) {
  const [filters, setFilters] = useState({ name: '', age: '', gender: '', location: '', case_id: '' });
  const [cases, setCases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);

  const runSearch = async (event) => {
    event?.preventDefault();
    setLoading(true);
    setError('');
    setSearched(true);
    try {
      const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
      setCases(await requestList(`/cases?${params}`));
    } catch (err) {
      setError(err.message);
    } finally { setLoading(false); }
  };
  const clearFilters = async () => {
    setFilters({ name: '', age: '', gender: '', location: '', case_id: '' });
    setLoading(true); setError('');
    try { setCases(await requestList('/cases')); } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { runSearch(); }, []);
  const update = (key) => (event) => setFilters({ ...filters, [key]: event.target.value });

  return (
    <div className="content-page">
      <PageIntro eyebrow="THE PUBLIC REGISTRY" title="Find someone." description="Search reviewed reports and help bring the right people together." />
      <form className="search-panel" onSubmit={runSearch}>
        <label className="field"><span>Case ID</span><input value={filters.case_id} onChange={update('case_id')} placeholder="REU-2026-000001" /></label>
        <label className="field"><span>Name</span><div className="input-icon"><Search size={16} /><input value={filters.name} onChange={update('name')} placeholder="Person's name" /></div></label>
        <label className="field"><span>Age</span><input type="number" min="0" max="120" value={filters.age} onChange={update('age')} placeholder="Any age" /></label>
        <label className="field"><span>Gender</span><select value={filters.gender} onChange={update('gender')}><option value="">All</option><option>Woman</option><option>Man</option><option>Non-binary</option><option>Unknown</option></select></label>
        <label className="field"><span>Last seen near</span><div className="input-icon"><MapPin size={16} /><input value={filters.location} onChange={update('location')} placeholder="City, district, or area" /></div></label>
        <button className="button button-primary search-submit" type="submit"><Search size={16} /> Search</button>
      </form>
      <div className="results-heading"><div><span className="eyebrow">COMMUNITY REPORTS</span><h2>{searched ? 'Search results' : 'Recent reports'}</h2></div><span className="results-count">{cases.length} {cases.length === 1 ? 'report' : 'reports'}</span></div>
      {error && <Notice tone="warning">{error}</Notice>}
      {loading ? <div className="loading-state"><span className="spinner" /> Finding reports…</div> :
        cases.length ? <div className="people-grid">{cases.map((item) => <PersonCard key={item.id} item={item} onOpen={onOpen} />)}</div> :
          !error && <div className="empty-state"><span><Search size={24} /></span><h3>No matching reports just yet</h3><p>Try changing a filter, or submit a report to help the community look.</p><button className="button button-outline" onClick={clearFilters}>Clear filters</button></div>}
      <Notice>{DISCLAIMER}</Notice>
    </div>
  );
}

function AuthPage({ onAuth, mode }) {
  const go = useNavigate();
  const { state } = useLocation();
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const update = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await request(`/auth/${mode === 'login' ? 'login' : 'register'}`, {
        method: 'POST', body: JSON.stringify(form)
      });
      onAuth(result);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-aside">
        <span className="eyebrow">A COMMUNITY THAT CARES</span><h2>Hope feels closer when we look <em>together.</em></h2>
        <p>Create an account to share a report, follow updates, and keep your community informed.</p>
        <div className="auth-assurance"><ShieldCheck size={17} /> Your contact details are never shown on public reports.</div>
        <div className="auth-orbit"><HeartHandshake size={42} /></div>
      </div>
      <div className="auth-card">
        <span className="eyebrow">{mode === 'login' ? 'WELCOME BACK' : 'JOIN THE COMMUNITY'}</span>
        <h1>{mode === 'login' ? 'Sign in' : 'Create your account'}</h1>
        <p className="form-subtitle">{mode === 'login' ? 'Pick up where you left off.' : 'Together, we can make a difference.'}</p>
        <div className="auth-tabs"><button className={mode === 'login' ? 'selected' : ''} onClick={() => go('/signin', { state })}>Sign in</button><button className={mode === 'register' ? 'selected' : ''} onClick={() => go('/signup', { state })}>Create account</button></div>
        <form className="stack-form" onSubmit={submit}>
          {mode === 'register' && <>
            <label className="field"><span>Your name</span><input required maxLength="120" value={form.name} onChange={update('name')} placeholder="Name as you'd like us to use" /></label>
            <label className="field"><span>Phone number</span><input required maxLength="30" value={form.phone} onChange={update('phone')} placeholder="Your contact number" /></label>
          </>}
          <label className="field"><span>Email address</span><input required type="email" autoComplete="email" value={form.email} onChange={update('email')} placeholder="you@example.com" /></label>
          <label className="field"><span>Password</span><input required type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 10 : 1} value={form.password} onChange={update('password')} placeholder={mode === 'register' ? 'At least 10 characters' : 'Your password'} /></label>
          {error && <Notice tone="warning">{error}</Notice>}
          <button className="button button-primary button-full" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'} <ArrowRight size={16} /></button>
        </form>
        <p className="auth-privacy"><Shield size={13} /> Your information is protected and only used for your account.</p>
      </div>
    </div>
  );
}

const initialReport = { person_name: '', age: '', gender: '', last_seen_location: '', last_seen_date: '', reporter_name: '', reporter_phone: '', identity_hint: '' };

function ReportPage({ token, user, navigate }) {
  const [form, setForm] = useState({ ...initialReport, reporter_name: user?.name || '', reporter_phone: '' });
  const [photo, setPhoto] = useState(null);
  const [duplicates, setDuplicates] = useState([]);
  const [duplicateState, setDuplicateState] = useState('idle');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(null);
  const update = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  const checkDuplicates = async () => {
    if (!form.person_name || !form.age || !form.last_seen_location) {
      setError('Add the person’s name, age, and last-seen location before checking for matches.');
      return;
    }
    setError(''); setDuplicateState('loading');
    try {
      const params = new URLSearchParams({ name: form.person_name, age: form.age, location: form.last_seen_location });
      setDuplicates(await requestList(`/cases/duplicates?${params}`, { token }));
      setDuplicateState('done');
    } catch (err) { setError(err.message); setDuplicateState('idle'); }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!photo) { setError('A recent photo is required to submit a report.'); return; }
    setBusy(true); setError('');
    const data = new FormData();
    Object.entries(form).forEach(([key, value]) => data.append(key, value));
    data.append('photo', photo);
    try {
      const result = await request('/cases', { method: 'POST', token, body: data });
      if (!result.case_id) throw new Error('Case ID unavailable. Check My Dashboard before resubmitting.');
      setSubmitted(result);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  if (submitted) {
    return (
      <div className="content-page">
        <PageIntro eyebrow="REPORT SUBMITTED" title="Your report is pending review." description="Keep this case ID to track your report." />
        <div className="success-message"><Check size={18} /> Unique case ID: <b>{submitted.case_id}</b></div>
        <div className="form-submit-row">
          <button className="button button-primary" type="button" onClick={() => navigate('dashboard')}>Open My Dashboard <ArrowRight size={16} /></button>
        </div>
      </div>
    );
  }
  return (
    <div className="content-page form-page">
      <PageIntro eyebrow="SHARE A REPORT" title="Let’s look together." description="Share the details that can help people recognize and find your loved one." />
      <Notice tone="warning">{DISCLAIMER}</Notice>
      <div className="form-layout">
        <form className="report-form" onSubmit={submit}>
          <section className="form-section"><div className="form-section-title"><span>01</span><div><h2>About the missing person</h2><p>These details appear publicly after a moderator reviews the report.</p></div></div>
            <div className="form-grid">
              <label className="field field-wide"><span>Full name <b>*</b></span><input required maxLength="160" value={form.person_name} onChange={update('person_name')} placeholder="Name they are known by" /></label>
              <label className="field"><span>Age <b>*</b></span><input required type="number" min="0" max="120" value={form.age} onChange={update('age')} placeholder="Age in years" /></label>
              <label className="field"><span>Gender <b>*</b></span><select required value={form.gender} onChange={update('gender')}><option value="">Select</option><option>Woman</option><option>Man</option><option>Non-binary</option><option>Unknown</option></select></label>
              <label className="field field-wide"><span>Last seen location <b>*</b></span><input required maxLength="255" value={form.last_seen_location} onChange={update('last_seen_location')} placeholder="City, neighborhood, landmark" /></label>
              <label className="field field-wide"><span>Last seen date <b>*</b></span><input required type="date" max={new Date().toISOString().slice(0, 10)} value={form.last_seen_date} onChange={update('last_seen_date')} /></label>
              <label className="field field-wide"><span>Photo <b>*</b></span>
                <div className={`upload-box ${photo ? 'has-file' : ''}`}>
                  <input aria-label="Upload a recent photo" type="file" accept="image/jpeg,image/png,image/webp" required onChange={(event) => setPhoto(event.target.files?.[0] || null)} />
                  {photo ? <><span className="upload-icon"><Check size={19} /></span><span><b>{photo.name}</b><small>{(photo.size / 1024 / 1024).toFixed(1)} MB · Click to change</small></span></> : <><span className="upload-icon"><Upload size={19} /></span><span><b>Choose a recent photo</b><small>JPEG, PNG, or WebP · up to 5 MB</small></span></>}
                </div>
              </label>
              <label className="field field-wide"><span>Optional identity hint</span><input maxLength="100" value={form.identity_hint} onChange={update('identity_hint')} placeholder="e.g. distinctive birthmark or last 4 digits of an ID" /><small className="field-help">Private to moderators and your account. This is not government verification.</small></label>
            </div>
            <div className="duplicate-check">
              <div><Sparkles size={17} /><span><b>Check for possible duplicates</b><small>Compare with public reports by name, age, and location.</small></span></div>
              <button className="button button-outline button-small" type="button" onClick={checkDuplicates} disabled={duplicateState === 'loading'}>{duplicateState === 'loading' ? 'Checking…' : 'Check matches'}</button>
            </div>
            {duplicateState === 'done' && (duplicates.length ? <div className="duplicate-results"><Notice tone="warning">We found reports that may be similar. Please review these before continuing.</Notice><div className="duplicate-list">{duplicates.map((item) => <button key={item.id} onClick={() => navigate('case', item)} type="button"><b>{item.person_name}</b><span>Age {item.age} · {item.last_seen_location}</span><ArrowUpRight size={15} /></button>)}</div></div> : <div className="duplicate-clear"><Check size={15} /> No close public matches found. You can continue.</div>)}
          </section>
          <section className="form-section"><div className="form-section-title"><span>02</span><div><h2>Your contact details</h2><p>Kept private and used only if moderators need to follow up.</p></div></div>
            <div className="form-grid">
              <label className="field"><span>Reporter name <b>*</b></span><input required maxLength="120" value={form.reporter_name} onChange={update('reporter_name')} placeholder="Your full name" /></label>
              <label className="field"><span>Phone number <b>*</b></span><input required maxLength="30" value={form.reporter_phone} onChange={update('reporter_phone')} placeholder="A number we can reach you at" /></label>
            </div>
          </section>
          {error && <Notice tone="warning">{error}</Notice>}
          <div className="form-submit-row"><span><Shield size={14} /> Your details stay private.</span><button className="button button-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit for review'} <ArrowRight size={16} /></button></div>
        </form>
        <aside className="form-sidebar"><div className="sidebar-card"><span className="sidebar-icon"><ShieldCheck size={20} /></span><h3>Shared with care</h3><p>Every report is reviewed by a moderator before it becomes visible to the public.</p><div className="sidebar-rule"></div><ul><li><Check size={14} /> Your contact stays private</li><li><Check size={14} /> Identity hints stay private</li><li><Check size={14} /> Community sightings are reviewed</li></ul></div><div className="sidebar-emergency"><Siren size={19} /><div><b>Have you contacted police?</b><p>This community registry is not a substitute for an official police complaint.</p><button onClick={() => navigate('police')}>Find local police contacts <ArrowUpRight size={14} /></button></div></div></aside>
      </div>
    </div>
  );
}

function DashboardPage({ token, user, onOpen, navigate }) {
  const [dashboard, setDashboard] = useState(null);
  const [error, setError] = useState('');
  const [trackingCaseId, setTrackingCaseId] = useState(null);
  useEffect(() => {
    request('/me/dashboard', { token }).then((data) => {
      if (!Array.isArray(data.cases) || !Array.isArray(data.sightings)) throw new Error('Unable to load dashboard.');
      setDashboard(data);
    }).catch((err) => setError(err.message));
  }, [token]);
  const cases = dashboard?.cases || [];
  const sightings = dashboard?.sightings || [];
  return (
    <div className="content-page">
      <PageIntro eyebrow="YOUR SPACE" title={`Hello, ${user?.name?.split(' ')[0] || 'there'}.`} description="Follow your reports and community updates from one place." >
        <button className="button button-primary intro-button" onClick={() => navigate('report')}><Plus size={16} /> New report</button>
      </PageIntro>
      <div className="dashboard-stats"><div><span className="dash-icon"><FileSearch size={18} /></span><span><b>{cases.length}</b><small>Your reports</small></span></div><div><span className="dash-icon"><Clock3 size={18} /></span><span><b>{cases.filter((item) => item.status === 'pending').length}</b><small>Awaiting review</small></span></div><div><span className="dash-icon"><MapPin size={18} /></span><span><b>{sightings.length}</b><small>Sightings shared</small></span></div></div>
      {error && <Notice tone="warning">{error}</Notice>}
      <div className="dashboard-police-link"><span className="station-icon"><Siren size={18} /></span><div><b>Need official assistance?</b><small>Search station information or call India’s emergency helpline 112.</small></div><button className="button button-outline button-small" onClick={() => navigate('police')}>Find police station <ArrowUpRight size={14} /></button></div>
      <section className="dashboard-section"><div className="results-heading"><div><span className="eyebrow">YOUR REPORTS</span><h2>Cases you’re following</h2></div></div>
        {error ? null : !dashboard ? (
          <div className="loading-state"><span className="spinner" /> Loading your reports…</div>
        ) : cases.length ? (
          <div className="dashboard-case-list">{cases.map((item) => (
            <div key={item.id} className="dashboard-case-entry">
              <button className="dashboard-case" onClick={() => onOpen(item)}>
                <img src={imageUrl(item.photo_url)} alt="" />
                <span className="dashboard-case-copy">
                  <b>{item.person_name}</b>
                  <small>{item.case_id || `Case ${item.id}`} · {item.last_seen_location} · Last seen {dateLabel(item.last_seen_date)}</small>
                </span>
                <span className={`status-pill status-${item.status}`}>{item.status}</span>
                <ArrowRight size={17} />
              </button>
              <button
                type="button"
                className="button button-outline button-small dashboard-track-button"
                aria-expanded={String(trackingCaseId) === String(item.id)}
                onClick={() => setTrackingCaseId(String(trackingCaseId) === String(item.id) ? null : item.id)}
              >
                {String(trackingCaseId) === String(item.id) ? 'Hide Progress' : 'Track Progress'}
              </button>
              {String(trackingCaseId) === String(item.id) && (
                <CaseProgressTracker
                  caseId={item.id}
                  token={token}
                  onClose={() => setTrackingCaseId(null)}
                />
              )}
            </div>
          ))}</div>
        ) : (
          <div className="empty-state compact">
            <span><HeartHandshake size={24} /></span>
            <h3>No reports yet</h3>
            <p>When you submit a missing person report, you can follow its review and updates here.</p>
            <button className="button button-primary" onClick={() => navigate('report')}>Submit a report</button>
          </div>
        )}
      </section>
      <section className="dashboard-section"><div className="results-heading"><div><span className="eyebrow">YOUR CONTRIBUTIONS</span><h2>Sightings you’ve shared</h2></div></div>
        {sightings.length ? <div className="sighting-list">{sightings.map((item) => <div className="sighting-row" key={item.id}><span className="sighting-pin"><MapPin size={16} /></span><span><b>{item.person_name}</b><small>{item.location} · {dateLabel(item.sighted_at)}</small></span><span className={`status-pill status-${item.status}`}>{item.status}</span></div>)}</div> : <div className="subtle-empty">Sightings you submit on a case will appear here.</div>}
      </section>
      <Notice>{DISCLAIMER}</Notice>
    </div>
  );
}

function CasePage({ item: selected, token, user, navigate, clearExpiredSession, caseId }) {
  const [item, setItem] = useState(null);
  const [timeline, setTimeline] = useState([]);
  const [error, setError] = useState('');
  const [timelineError, setTimelineError] = useState('');
  const [timelineLoading, setTimelineLoading] = useState(true);
  const [timelineRefresh, setTimelineRefresh] = useState(0);
  const [sightingForm, setSightingForm] = useState({ location: '', sighted_at: '', details: '' });
  const [sightingError, setSightingError] = useState('');
  const [sightingSent, setSightingSent] = useState(false);
  const lookup = caseId || selected?.case_id || selected?.id;

  useEffect(() => {
    if (!lookup) {
      setError('This case could not be found.');
      return undefined;
    }
    let active = true;
    setItem(null);
    setError('');
    request(`/cases/${lookup}`, token ? { token } : {})
      .then((caseData) => { if (active) setItem(caseData); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [lookup, token]);

  useEffect(() => {
    if (!lookup) {
      setTimelineLoading(false);
      return undefined;
    }
    let active = true;
    setTimelineLoading(true);
    setTimelineError('');
    requestList(`/cases/${lookup}/timeline`, token ? { token } : {})
      .then((events) => {
        const validEvents = events.every((event) =>
          typeof event.type === 'string' &&
          typeof event.description === 'string' &&
          Boolean(event.created_at) &&
          (event.type !== 'progress' || (typeof event.progress_status === 'string' && event.progress_status.length > 0))
        );
        if (!validEvents) throw new Error('The case timeline response is invalid.');
        if (active) setTimeline(events);
      })
      .catch((err) => { if (active) setTimelineError(err.message); })
      .finally(() => { if (active) setTimelineLoading(false); });
    return () => { active = false; };
  }, [lookup, token, timelineRefresh]);

  const progressEvents = timeline.filter((event) => event.type === 'progress');
  const latestProgress = progressEvents[progressEvents.length - 1];
  const currentProgressStatus = latestProgress?.progress_status ||
    (timelineLoading ? 'Loading...' : timelineError ? 'Unavailable' : DEFAULT_CASE_PROGRESS_STATUS);

  const updateSighting = (key) => (event) => setSightingForm({ ...sightingForm, [key]: event.target.value });
  const submitSighting = async (event) => {
    event.preventDefault();
    if (!token) { navigate('auth'); return; }
    try {
      await request(`/cases/${item.id}/sightings`, { method: 'POST', token, body: JSON.stringify(sightingForm) });
      setSightingSent(true); setSightingError('');
    } catch (err) {
      if (/session has expired|please sign in/i.test(err.message)) {
        clearExpiredSession();
        navigate('auth');
        return;
      }
      setSightingError(err.message);
    }
  };

  if (!item && !error) return <div className="loading-state">Loading case...</div>;
  if (!item) return <div className="content-page"><PageIntro eyebrow="CASE" title="Report unavailable" description={error} /><button className="button button-primary" onClick={() => navigate('search')}>Browse reports</button></div>;
  return <div className="content-page case-page">
    <PageIntro eyebrow="CASE DETAILS" title={item?.person_name || selected.person_name} back={() => navigate('search')}>
      <span className={`status-pill status-${item?.status || selected.status}`}>{item?.status || selected.status}</span>
    </PageIntro>
    {error && <Notice tone="warning">{error}</Notice>}
    {item && <div className="case-detail-grid">
      <div className="case-main">
        <div className="case-detail-photo"><img src={imageUrl(item.photo_url)} alt={`Portrait submitted for ${item.person_name}`} /></div>
        <div className="case-facts"><div><span>Age</span><b>{item.age}</b></div><div><span>Gender</span><b>{item.gender}</b></div><div><span>Last seen</span><b>{dateLabel(item.last_seen_date)}</b></div><div><span>Location</span><b><MapPin size={14} /> {item.last_seen_location}</b></div></div>
        {item.status === 'approved' && <section className="case-timeline">
          <div className="results-heading case-timeline-heading">
            <div><span className="eyebrow">CASE UPDATES</span><h2>Trace timeline</h2></div>
            <button className="button button-outline button-small" type="button" disabled={timelineLoading} onClick={() => setTimelineRefresh((value) => value + 1)}>
              <RefreshCw size={13} /> {timelineLoading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
          <div className="case-progress-current">
            <span className="eyebrow">CURRENT CASE PROGRESS</span>
            <b>{currentProgressStatus}</b>
            {latestProgress
              ? <><p>{latestProgress.description}</p><time>{dateTimeLabel(latestProgress.created_at)}</time></>
              : <p>{timelineLoading ? 'Loading the latest progress update...' : timelineError ? 'Progress information could not be loaded.' : 'No user-visible progress update has been posted yet.'}</p>}
          </div>
          {timelineLoading && <div className="subtle-empty" role="status">Loading case timeline...</div>}
          {timelineError && <Notice tone="warning">{timelineError}</Notice>}
          {!timelineLoading && !timelineError && progressEvents.length === 0 && <div className="case-progress-empty">No user-visible progress updates have been posted yet.</div>}
          {!timelineLoading && !timelineError && timeline.length > 0 && <div className="timeline">
            {timeline.map((event, index) => {
              const isProgress = event.type === 'progress';
              const correctedBy = isProgress && progressEvents.find((entry) => String(entry.supersedes_id) === String(event.id));
              return <div className={`timeline-event${isProgress ? ' timeline-progress-event' : ''}`} key={`${event.type}-${event.id || index}`}>
                <span className="timeline-dot"></span>
                {isProgress && <b className="timeline-progress-status">{event.progress_status}</b>}
                <time className="timeline-date">{isProgress ? dateTimeLabel(event.created_at) : dateLabel(event.created_at)}</time>
                <p>{event.description}</p>
                {event.supersedes_id && <small>This entry corrects an earlier progress update.</small>}
                {correctedBy && <small>This progress update was corrected by a later entry.</small>}
              </div>;
            })}
          </div>}
        </section>}
      </div>
      <aside className="case-sidebar">
        <div className="case-contact-card"><span className="sidebar-icon"><HeartHandshake size={20} /></span><h3>Have information?</h3><p>Any detail could help. Share what you know so it can be reviewed and added to the case.</p>
          {item.status === 'approved' && (sightingSent ? <div className="success-message"><Check size={16} /> Thanks. Your sighting is waiting for moderator review.</div> : <form className="stack-form sighting-form" onSubmit={submitSighting}>
            <label className="field"><span>Where did you see them?</span><input required maxLength="255" value={sightingForm.location} onChange={updateSighting('location')} placeholder="Location or landmark" /></label>
            <label className="field"><span>When?</span><input required type="datetime-local" value={sightingForm.sighted_at} onChange={updateSighting('sighted_at')} /></label>
            <label className="field"><span>What did you notice?</span><textarea required maxLength="2000" rows="3" value={sightingForm.details} onChange={updateSighting('details')} placeholder="Share helpful details" /></label>
            {sightingError && <Notice tone="warning">{sightingError}</Notice>}
            <button className="button button-primary button-full"><Plus size={15} /> Share a sighting</button>
          </form>)}
        </div>
        <div className="case-emergency"><Siren size={18} /><p>If you have an urgent or reliable lead, contact local authorities immediately.</p><button onClick={() => navigate('police')}>Find police support <ArrowUpRight size={14} /></button></div>
        <Notice>{DISCLAIMER}</Notice>
        <Notice tone="warning">For your safety, do not follow, confront, or detain anyone you think may be missing. Share information here and contact local police.</Notice>
      </aside>
    </div>}
  </div>;
}

function PolicePage() {
  const [filters, setFilters] = useState({ pincode: '', state: '', district: '', city: '' });
  const [stations, setStations] = useState([]);
  const [origin, setOrigin] = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [searchMeta, setSearchMeta] = useState(null);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nearbyBusy, setNearbyBusy] = useState(false);
  const [searchDescription, setSearchDescription] = useState('');
  const updateFilter = (key) => (event) => {
    const value = key === 'pincode'
      ? event.target.value.replace(/\D/g, '').slice(0, 6)
      : event.target.value;
    setFilters((current) => ({ ...current, [key]: value }));
  };
  const performSearch = async (values) => {
    if (!/^[1-9]\d{5}$/.test(values.pincode)) {
      setError('Enter a valid six-digit Indian PIN code. The first digit cannot be zero.');
      setStations([]);
      setSearched(false);
      return;
    }
    const params = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value)
    );
    setBusy(true);
    setError('');
    setSearched(true);
    setWarnings([]);
    setSearchDescription(Object.values(params).join(' · '));
    try {
      const response = await axios.get(`${API}/api/police-stations/search`, {
        params,
        timeout: 100000
      });
      const data = response.data;
      if (!Array.isArray(data?.stations)) throw new Error('Invalid station results.');
      setStations(data.stations);
      setOrigin(data.origin || null);
      setWarnings(data.warnings || []);
      setSearchMeta(data);
    } catch (err) {
      setStations([]);
      setOrigin(null);
      setWarnings([]);
      setSearchMeta(null);
      setError(err.response?.data?.error || (err.code === 'ECONNABORTED'
        ? 'Police station search took too long. Please try again.'
        : 'Unable to reach the Reunivore API. Check that the backend is running and try again.'));
    } finally {
      setBusy(false);
    }
  };
  const submit = async (event) => {
    event.preventDefault();
    await performSearch(filters);
  };
  const clearFilters = () => {
    setFilters({ pincode: '', state: '', district: '', city: '' });
    setStations([]);
    setOrigin(null);
    setWarnings([]);
    setSearchMeta(null);
    setError('');
    setSearched(false);
    setSearchDescription('');
  };
  const findNearby = () => {
    if (!navigator.geolocation) {
      setError('Location search is not available in this browser. You can search by pincode, district, or city.');
      return;
    }
    if (!window.isSecureContext && window.location.hostname !== 'localhost') {
      setError('Location access requires HTTPS or localhost. Search by PIN code instead.');
      return;
    }
    setNearbyBusy(true);
    setError('');
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        const params = {
          latitude: String(coords.latitude),
          longitude: String(coords.longitude)
        };
        const response = await axios.get(`${API}/api/police-stations/nearby`, {
          params,
          timeout: 60000
        });
        if (!Array.isArray(response.data?.stations)) throw new Error('Invalid station results.');
        setStations(response.data.stations);
        setOrigin(response.data.origin || {
          latitude: coords.latitude,
          longitude: coords.longitude,
          display_name: 'Your current location'
        });
        setWarnings(response.data.warnings || []);
        setSearchMeta(response.data);
        setSearched(true);
        setSearchDescription('Calculated from your current location');
      } catch (err) {
        setStations([]);
        setError(err.response?.data?.error || (err.code === 'ECONNABORTED'
          ? 'Nearby station search took too long. Try a manual PIN-code search.'
          : 'Unable to complete nearby station search. Try a manual PIN-code search.'));
      } finally {
        setNearbyBusy(false);
      }
    }, (geoError) => {
      setNearbyBusy(false);
      if (geoError.code === geoError.PERMISSION_DENIED) {
        setError('Location permission was denied. Search by PIN code, district, or city instead.');
      } else if (geoError.code === geoError.TIMEOUT) {
        setError('Getting your location timed out. Try again or search by PIN code.');
      } else {
        setError('Your location could not be determined. Search by PIN code, district, or city instead.');
      }
    }, { enableHighAccuracy: true, maximumAge: 30000, timeout: 15000 });
  };
  const externalQuery = ['police station', filters.city, filters.district, filters.state, filters.pincode, origin?.display_name]
    .filter(Boolean).join(' ');
  const mapSearchUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(externalQuery)}`;
  const mappedStations = stations.filter((station) =>
    station.latitude !== null && station.latitude !== undefined &&
    station.longitude !== null && station.longitude !== undefined &&
    Number.isFinite(Number(station.latitude)) && Number.isFinite(Number(station.longitude))
  );
  const mapOrigin = origin && Number.isFinite(Number(origin.latitude)) && Number.isFinite(Number(origin.longitude))
    ? [Number(origin.latitude), Number(origin.longitude)]
    : mappedStations.length
      ? [Number(mappedStations[0].latitude), Number(mappedStations[0].longitude)]
      : null;
  const osmLookupOk = searchMeta?.external_status?.osm === 200 || searchMeta?.external_status?.overpass === 200;
  const externalLookupUnavailable = Boolean(searchMeta && (
    !searchMeta.origin || !osmLookupOk
  ));
  const hasLocalityFilters = Boolean(filters.state || filters.district || filters.city);
  return <div className="content-page police-page">
    <PageIntro eyebrow="LOCAL SUPPORT" title="Find police stations." description="Search by any valid Indian PIN code. Verified Reunivore contacts are combined with nearby OpenStreetMap station data when available." />
    <div className="police-callout"><span><Siren size={22} /></span><div><b>Need emergency help in India? Call 112.</b><p>112 is India’s Emergency Response Support System. Reunivore is not an emergency response service or an official police channel.</p></div><a className="police-inline-call" href="tel:112">Call 112 <ArrowUpRight size={15} /></a></div>
    <form className="police-search-form" onSubmit={submit}>
      <label className="field"><span>6-digit Indian PIN code *</span><input required inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength="6" value={filters.pincode} onChange={updateFilter('pincode')} placeholder="e.g. 700001" /></label>
      <label className="field"><span>State</span><input maxLength="100" value={filters.state} onChange={updateFilter('state')} placeholder="e.g. West Bengal" /></label>
      <label className="field"><span>District</span><input maxLength="100" value={filters.district} onChange={updateFilter('district')} placeholder="District name" /></label>
      <label className="field"><span>City</span><input maxLength="100" value={filters.city} onChange={updateFilter('city')} placeholder="City name" /></label>
      <div className="police-search-actions">
        <button className="button button-primary" disabled={busy || nearbyBusy}>{busy ? 'Searching…' : 'Search stations'} <ArrowRight size={16} /></button>
        <button className="button button-outline" type="button" onClick={clearFilters}>Clear filters</button>
        <button className="button button-outline" type="button" onClick={findNearby} disabled={nearbyBusy}>{nearbyBusy ? 'Locating…' : 'Use My Current Location'} <MapPin size={15} /></button>
      </div>
    </form>
    {error && <Notice tone="warning">{error}</Notice>}
    {busy && <div className="loading-state"><span className="spinner" /> Geocoding the PIN and checking nearby police stations…</div>}
    {searched && !busy && !error && <>
      {warnings.length > 0 && <Notice tone="warning">Some live location details may be temporarily unavailable. Available station records are shown below.</Notice>}
      <section className="station-results"><div className="results-heading"><div><span className="eyebrow">{searchDescription}</span><h2>{stations.length ? 'Nearby police stations' : 'No nearby police stations found'}</h2><p className="station-results-meta">{stations.length ? 'Nearest stations are listed first. Distance is approximate straight-line distance, not road travel distance.' : 'Try again later or search using a different PIN code. No stations could be confirmed for this search.'}</p></div></div>
      {stations.length ? <div className="station-grid">{stations.map((station) => {
        const callNumber = station.phone_verified && !station.is_demo
          ? station.phone || station.alternative_phone
          : null;
        const canCall = Boolean(callNumber);
        const stationCoordinates = station.latitude !== null && station.latitude !== undefined &&
          station.longitude !== null && station.longitude !== undefined;
        const destination = stationCoordinates
          ? `${station.latitude},${station.longitude}`
          : `${station.station_name}, ${station.address}`;
        const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
        const locality = [station.city, station.district, station.state].filter(Boolean).join(', ');
        return <article className="station-card" key={station.id}>
          <span className="station-icon"><ShieldCheck size={20} /></span>
          <div className="station-card-content">
            <div className="station-card-heading"><h3>{station.station_name}</h3></div>
            <p><MapPin size={14} /> {station.address}</p>
            {locality && <small>{locality}</small>}
            {station.distance_km !== null && station.distance_km !== undefined
              ? <small className="station-distance">{Number(station.distance_km).toFixed(1)} km straight-line distance</small>
              : <small>Distance unavailable (station coordinates not listed)</small>}
          </div>
          <div className="station-actions">
            {canCall && <a className="call-button" href={`tel:${callNumber}`} aria-label={`Call ${station.station_name}`}><span>Call now</span><ArrowUpRight size={16} /></a>}
            <a className="direction-button" href={directionsUrl} target="_blank" rel="noreferrer">Get directions <ArrowUpRight size={14} /></a>
          </div>
        </article>;
      })}</div> : <div className="police-fallback"><span className="station-icon"><MapPin size={20} /></span><div className="police-fallback-copy"><h3>No nearby stations found</h3><p>Try another PIN code or use your current location again. Availability and jurisdiction can vary by area.</p></div><a className="call-button" href="tel:112" aria-label="Call India's emergency number 112"><span>Call Emergency — 112</span><ArrowUpRight size={16} /></a></div>}
    </section></>}
    <div className="police-disclaimer"><Shield size={17} /><p>PIN-code matches are not necessarily geographically nearest stations and do not confirm jurisdiction. Distances are measured from the PIN location or your shared location. Station results can be incomplete or out of date; confirm jurisdiction directly with the relevant authorities. For an urgent situation in India, call <a href="tel:112">112</a>.</p></div>
  </div>;
}

function PoliceStationManagement({ token }) {
  const emptyForm = {
    station_name: '', state: '', district: '', city: '', pincode: '', address: '',
    phone: '', alternative_phone: '', latitude: '', longitude: '', source_url: ''
  };
  const [stations, setStations] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [importReport, setImportReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const loadStations = useCallback(async () => {
    const response = await request('/admin/police-stations', { token });
    setStations(response.stations);
  }, [token]);
  useEffect(() => {
    loadStations().catch((err) => setError(err.message));
  }, [loadStations]);
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const resetForm = () => {
    setForm(emptyForm);
    setEditingId(null);
  };
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const endpoint = editingId ? `/admin/police-stations/${editingId}` : '/admin/police-stations';
      await request(endpoint, {
        method: editingId ? 'PUT' : 'POST',
        token,
        body: JSON.stringify(form)
      });
      setNotice(editingId ? 'Station updated. Review and verify it again before its number can be called.' : 'Station added as unverified. Review its official source before verifying it.');
      resetForm();
      await loadStations();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const edit = (station) => {
    setEditingId(station.id);
    setForm({
      station_name: station.station_name || '',
      state: station.state || '',
      district: station.district || '',
      city: station.city || '',
      pincode: station.pincode || '',
      address: station.address || '',
      phone: station.phone || '',
      alternative_phone: station.alternative_phone || '',
      latitude: station.latitude ?? '',
      longitude: station.longitude ?? '',
      source_url: station.source_url || ''
    });
  };
  const verify = async (id) => {
    setBusy(true);
    setError('');
    try {
      await request(`/admin/police-stations/${id}/verify`, { method: 'PATCH', token });
      setNotice('Station contact verified and dated today.');
      await loadStations();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const deactivate = async (station) => {
    if (!window.confirm(`Deactivate ${station.station_name}? It will no longer appear in public searches.`)) return;
    setBusy(true);
    setError('');
    try {
      await request(`/admin/police-stations/${station.id}/deactivate`, { method: 'PATCH', token });
      setNotice('Station deactivated.');
      await loadStations();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const importCsv = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const data = new FormData();
    data.append('file', file);
    setBusy(true);
    setError('');
    setNotice('');
    setImportReport(null);
    try {
      const result = await request('/admin/police-stations/import', { method: 'POST', token, body: data });
      setImportReport(result);
      setNotice(`Imported ${result.imported} station record(s); skipped ${result.skipped.length}. Imported contacts remain unverified.`);
      await loadStations();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const visibleStations = (stations || []).filter((station) =>
    [station.station_name, station.pincode, station.district, station.city]
      .some((value) => String(value || '').toLowerCase().includes(query.toLowerCase()))
  );
  return <section className="admin-section police-admin-section">
    <div className="results-heading"><div><span className="eyebrow">POLICECONNECT</span><h2>Police station management</h2></div><span className="results-count">{stations?.length ?? '…'} records</span></div>
    <p className="admin-help">Add official records, preserve the source URL, and verify contact details before enabling public calling. Imported records are unverified by default.</p>
    {error && <Notice tone="warning">{error}</Notice>}
    {notice && <Notice>{notice}</Notice>}
    {importReport?.skipped?.length > 0 && <div className="station-import-report"><b>Skipped CSV rows</b><ul>{importReport.skipped.slice(0, 10).map((item) => <li key={`${item.line}-${item.reason}`}>Line {item.line}: {item.reason}</li>)}</ul>{importReport.skipped.length > 10 && <small>Showing the first 10 of {importReport.skipped.length} skipped rows.</small>}</div>}
    <form className="station-admin-form" onSubmit={save}>
      <h3>{editingId ? 'Edit station record' : 'Add station record'}</h3>
      <div className="station-admin-fields">
        <label className="field"><span>Station name *</span><input required maxLength="160" value={form.station_name} onChange={update('station_name')} /></label>
        <label className="field"><span>State *</span><input required maxLength="100" value={form.state} onChange={update('state')} /></label>
        <label className="field"><span>District *</span><input required maxLength="100" value={form.district} onChange={update('district')} /></label>
        <label className="field"><span>City</span><input maxLength="100" value={form.city} onChange={update('city')} /></label>
        <label className="field"><span>PIN code *</span><input required inputMode="numeric" pattern="[0-9]{6}" maxLength="6" value={form.pincode} onChange={update('pincode')} /></label>
        <label className="field"><span>Official phone</span><input type="tel" maxLength="30" value={form.phone} onChange={update('phone')} /></label>
        <label className="field"><span>Alternative phone</span><input type="tel" maxLength="30" value={form.alternative_phone} onChange={update('alternative_phone')} /></label>
        <label className="field"><span>Latitude</span><input type="number" step="any" min="-90" max="90" value={form.latitude} onChange={update('latitude')} /></label>
        <label className="field"><span>Longitude</span><input type="number" step="any" min="-180" max="180" value={form.longitude} onChange={update('longitude')} /></label>
        <label className="field station-admin-address"><span>Address *</span><input required maxLength="255" value={form.address} onChange={update('address')} /></label>
        <label className="field station-admin-source"><span>Official source URL *</span><input required type="url" maxLength="500" value={form.source_url} onChange={update('source_url')} /></label>
      </div>
      <div className="station-admin-actions"><button className="button button-primary button-small" disabled={busy}>{editingId ? 'Save changes' : 'Add unverified record'}</button>{editingId && <button className="button button-outline button-small" type="button" onClick={resetForm}>Cancel edit</button>}</div>
    </form>
    <div className="station-import-row"><label className="button button-outline button-small station-file-button"><Upload size={15} /> Import CSV<input type="file" accept=".csv,text/csv" onChange={importCsv} disabled={busy} /></label><small>Use the project’s police_stations_template.csv. Imported rows remain unverified.</small></div>
    <label className="field station-admin-search"><span>Filter records</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Station, PIN, district, or city" /></label>
    {!stations ? <div className="loading-state"><span className="spinner" /> Loading station records…</div> : visibleStations.length ? <div className="station-admin-list">{visibleStations.map((station) => <article className="station-admin-item" key={station.id}>
      <div><h3>{station.station_name}</h3><p>{[station.city, station.district, station.state, station.pincode].filter(Boolean).join(' · ')}</p><small>{station.phone || 'No phone listed'} · {station.is_verified ? `Verified ${dateLabel(station.last_verified_at)}` : 'Unverified'}</small>{station.source_url && <a href={station.source_url} target="_blank" rel="noreferrer">Review official source <ArrowUpRight size={13} /></a>}<span className={station.is_active ? 'station-admin-active' : 'station-admin-inactive'}>{station.is_active ? 'Active' : 'Deactivated'}</span></div>
      <div className="station-admin-actions"><button className="button button-outline button-small" type="button" onClick={() => edit(station)} disabled={busy}>Edit</button>{!station.is_verified && <button className="button button-primary button-small" type="button" onClick={() => verify(station.id)} disabled={busy}>Verify contact</button>}{station.is_active && <button className="button button-outline button-small" type="button" onClick={() => deactivate(station)} disabled={busy}>Deactivate</button>}</div>
    </article>)}</div> : <div className="subtle-empty">No station records match this filter.</div>}
  </section>;
}

function AdminPage({ token }) {
  const [queue, setQueue] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState('');
  const [notes, setNotes] = useState({});
  const loadQueue = useCallback(() => request('/admin/queue', { token }).then(setQueue).catch((err) => setError(err.message)), [token]);
  useEffect(() => {
    loadQueue();
    request('/admin/stats', { token }).then(setStats).catch((err) => setError(err.message));
  }, [loadQueue, token]);
  const moderate = async (type, id, status) => {
    setWorking(`${type}-${id}`); setError('');
    try {
      await request(`/admin/${type}/${id}`, { method: 'PATCH', token, body: JSON.stringify({ status, moderation_note: notes[id] || '' }) });
      await loadQueue();
      await request('/admin/stats', { token }).then(setStats);
    } catch (err) { setError(err.message); } finally { setWorking(''); }
  };
  if (!token) return <div className="content-page"><PageIntro eyebrow="MODERATION" title="Moderator access required." description="Please sign in with an administrator account." /></div>;
  return <div className="content-page">
    <PageIntro eyebrow="MODERATION" title="Review queue." description="Check reports and sightings before they are shared with the community." />
    {stats && <div className="dashboard-stats">
      <div><span className="dash-icon"><FileSearch size={18} /></span><span><b>{stats.total}</b><small>Total reports</small></span></div>
      <div><span className="dash-icon"><Clock3 size={18} /></span><span><b>{stats.pending}</b><small>Pending reports</small></span></div>
      <div><span className="dash-icon"><Check size={18} /></span><span><b>{stats.approved}</b><small>Approved reports</small></span></div>
      <div><span className="dash-icon"><X size={18} /></span><span><b>{stats.rejected}</b><small>Rejected reports</small></span></div>
    </div>}
    {error && <Notice tone="warning">{error}</Notice>}
    {!queue ? <div className="loading-state"><span className="spinner" /> Loading review queue…</div> : <>
      <section className="admin-section"><div className="results-heading"><div><span className="eyebrow">MISSING PERSON REPORTS</span><h2>Reports awaiting review</h2></div><span className="results-count">{queue.cases.length} pending</span></div>
        {queue.cases.length ? <div className="admin-list">{queue.cases.map((item) => <article className="admin-item" key={item.id}><img src={imageUrl(item.photo_url)} alt="" /><div className="admin-item-main"><div className="admin-item-heading"><div><h3>{item.person_name}</h3><p>{item.case_id || `Case ${item.id}`} · Age {item.age} · {item.gender} · {item.last_seen_location}</p></div><span className="status-pill status-pending">pending</span></div><div className="admin-private"><span>Reporter: {item.reporter_name} · {item.reporter_phone}</span>{item.identity_hint && <span>Private identity hint: {item.identity_hint}</span>}</div><textarea rows="2" maxLength="500" placeholder="Optional private moderation note" value={notes[item.id] || ''} onChange={(event) => setNotes({ ...notes, [item.id]: event.target.value })} /><div className="admin-actions"><button className="button button-outline button-small" disabled={working === `cases-${item.id}`} onClick={() => moderate('cases', item.id, 'rejected')}>Reject</button><button className="button button-primary button-small" disabled={working === `cases-${item.id}`} onClick={() => moderate('cases', item.id, 'approved')}><Check size={15} /> Approve</button></div></div></article>)}</div> : <div className="subtle-empty">No reports are waiting for review.</div>}
      </section>
      <section className="admin-section"><div className="results-heading"><div><span className="eyebrow">COMMUNITY UPDATES</span><h2>Sightings awaiting review</h2></div><span className="results-count">{queue.sightings.length} pending</span></div>
        {queue.sightings.length ? <div className="admin-list">{queue.sightings.map((item) => <article className="admin-sighting" key={item.id}><div className="sighting-pin"><MapPin size={17} /></div><div className="admin-sighting-copy"><div className="admin-item-heading"><div><h3>{item.person_name}</h3><p>{item.location} · {dateLabel(item.sighted_at)}</p></div><span className="status-pill status-pending">pending</span></div><p>{item.details}</p><small>Shared by {item.reporter_name} ({item.reporter_email})</small></div><div className="admin-actions"><button className="button button-outline button-small" disabled={working === `sightings-${item.id}`} onClick={() => moderate('sightings', item.id, 'rejected')}>Reject</button><button className="button button-primary button-small" disabled={working === `sightings-${item.id}`} onClick={() => moderate('sightings', item.id, 'approved')}><Check size={15} /> Approve</button></div></article>)}</div> : <div className="subtle-empty">No sightings are waiting for review.</div>}
      </section>
    </>}
    <PoliceStationManagement token={token} />
  </div>;
}

function CaseRoute({ token, navigate, clearExpiredSession }) {
  const { caseId } = useParams();
  return <CasePage key={caseId} item={{ id: caseId, case_id: caseId }} token={token} navigate={navigate} clearExpiredSession={clearExpiredSession} />;
}

function NotFoundPage({ navigate }) {
  return (
    <div className="content-page">
      <PageIntro eyebrow="404" title="Page not found." description="The page or case you are looking for may have moved." />
      <button className="button button-primary" onClick={() => navigate('home')}>Return home</button>
    </div>
  );
}

export default App;
