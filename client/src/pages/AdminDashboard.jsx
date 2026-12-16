import { useEffect, useState } from 'react';
import { Check, Clock3, FileSearch, MapPin, Trash2, UserRound, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import '../styles/AdminDashboard.css';

const API = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
const PROGRESS_STATUSES = [
  'Awaiting Investigation Update',
  'Tracing in Progress',
  'Lead Received',
  'Lead Under Verification',
  'Investigation Ongoing',
  'Person Found',
  'Case Closed',
  'On Hold'
];
const DEFAULT_PROGRESS_STATUS = PROGRESS_STATUSES[0];

async function adminRequest(path, token, options = {}) {
  const response = await fetch(`${API}/api${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {})
    }
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || 'Unable to load admin data.');
  return data;
}

function imageUrl(path) {
  if (typeof path !== 'string') return null;
  const filename = path.trim().replace(/^https?:\/\/[^/]+\/uploads\//i, '').replace(/^\/*(?:uploads\/+)*/i, '');
  return /^[\w-][\w. -]*\.(?:jpe?g|png|webp)$/i.test(filename)
    ? API + '/uploads/' + encodeURIComponent(filename) : null;
}

function ReportPhoto({ item }) {
  const [failed, setFailed] = useState(false);
  const url = imageUrl(item.photo_url);
  return url && !failed
    ? <img src={url} alt={item.person_name} onError={() => setFailed(true)} />
    : <span className="photo-placeholder">Photo unavailable</span>;
}

function dateLabel(value) {
  if (!value) return 'Date unavailable';
  return new Date(value).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
}

function dateTimeLabel(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Date unavailable';
}

function validRecordId(value) {
  return (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) ||
    (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value));
}

function AdminProgressManager({ caseId, token }) {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState(DEFAULT_PROGRESS_STATUS);
  const [publicNote, setPublicNote] = useState('');
  const [privateNote, setPrivateNote] = useState('');
  const [correctionId, setCorrectionId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    adminRequest(`/admin/cases/${encodeURIComponent(caseId)}/progress`, token).then((result) => {
      if (!result?.case || !Array.isArray(result.updates) ||
          !validRecordId(result.case.id) ||
          typeof result.case.person_name !== 'string' ||
          !['pending', 'approved', 'rejected'].includes(result.case.moderation_status) ||
          !PROGRESS_STATUSES.includes(result.case.current_progress_status) ||
          !result.updates.every(update =>
            update && validRecordId(update.id) &&
            PROGRESS_STATUSES.includes(update.progress_status) &&
            typeof update.public_note === 'string' &&
            typeof update.created_at === 'string' &&
            (update.private_note == null || typeof update.private_note === 'string') &&
            (update.supersedes_id == null || validRecordId(update.supersedes_id)))) {
        throw new Error('Invalid case progress response.');
      }
      if (active) {
        setData(result);
        setStatus(result.case.current_progress_status);
      }
    }).catch((requestError) => {
      if (active) setError(requestError.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [caseId, token, refresh]);

  const correctUpdate = (update) => {
    setCorrectionId(String(update.id));
    setStatus(update.progress_status);
    setPublicNote(update.public_note);
    setPrivateNote(update.private_note || '');
    setNotice('');
  };

  const cancelCorrection = () => {
    setCorrectionId('');
    setStatus(data.case.current_progress_status);
    setPublicNote('');
    setPrivateNote('');
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await adminRequest(`/admin/cases/${encodeURIComponent(caseId)}/progress`, token, {
        method: 'POST',
        body: JSON.stringify({
          progress_status: status,
          public_note: publicNote,
          private_note: privateNote,
          supersedes_id: correctionId || null
        })
      });
      if (!result?.id || result.progress_status !== status) {
        throw new Error('Unable to confirm that the progress update was saved.');
      }
      setCorrectionId('');
      setPublicNote('');
      setPrivateNote('');
      setNotice('Progress update saved. Previous entries remain in the audit history.');
      setRefresh(value => value + 1);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="admin-progress-panel"><div className="loading-state">Loading case progress...</div></div>;
  if (error && !data) return <div className="admin-progress-panel"><div className="notice notice-warning">{error}</div></div>;

  const updates = data?.updates || [];

  return <section className="admin-progress-panel">
    <div className="admin-progress-summary">
      <label>Case ID<input readOnly value={data.case.case_id || `Case ${data.case.id}`} /></label>
      <label>Missing person<input readOnly value={data.case.person_name} /></label>
      <label>Moderation status<input readOnly value={data.case.moderation_status} /></label>
      <label>Current progress status<input readOnly value={data.case.current_progress_status} /></label>
    </div>
    {error && <div className="notice notice-warning">{error}</div>}
    {notice && <div className="notice notice-info">{notice}</div>}
    <form className="admin-progress-form" onSubmit={save}>
      <h3>{correctionId ? `Correct progress update #${correctionId}` : 'Add progress update'}</h3>
      {correctionId && <p className="admin-progress-help">Saving creates a new audit entry and keeps the selected original entry unchanged.</p>}
      <label>New progress status
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          {PROGRESS_STATUSES.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <label>User-visible progress update
        <textarea required maxLength="2000" rows="3" value={publicNote} onChange={(event) => setPublicNote(event.target.value)} placeholder="Enter a verified update for the reporting user." />
      </label>
      <label>Private Admin note (not shown to the reporting user)
        <textarea maxLength="2000" rows="2" value={privateNote} onChange={(event) => setPrivateNote(event.target.value)} placeholder="Optional internal note." />
      </label>
      <div className="admin-progress-form-actions">
        {correctionId && <button className="button button-outline button-small" type="button" onClick={cancelCorrection} disabled={saving}>Cancel correction</button>}
        <button className="button button-primary button-small" type="submit" disabled={saving || !publicNote.trim()}>
          {saving ? 'Saving...' : 'Save Progress'}
        </button>
      </div>
    </form>
    <div className="admin-progress-history-heading">
      <h3>Progress history</h3>
      <span>{updates.length} {updates.length === 1 ? 'entry' : 'entries'}</span>
    </div>
    {updates.length ? <div className="admin-progress-history">{updates.map((update) => {
      const correction = updates.find(candidate =>
        String(candidate.supersedes_id) === String(update.id)
      );
      return <article className="admin-progress-entry" key={update.id}>
        <div className="admin-progress-entry-heading">
          <b>{update.progress_status}</b>
          <time>{dateTimeLabel(update.created_at)}</time>
        </div>
        <p>{update.public_note}</p>
        {update.private_note && <p className="admin-progress-private"><b>Private Admin note:</b> {update.private_note}</p>}
        {update.supersedes_id && <small>Corrects progress entry #{update.supersedes_id}.</small>}
        {correction && <small>Retained for audit; corrected by entry #{correction.id}.</small>}
        <button className="button button-outline button-small" type="button" onClick={() => correctUpdate(update)}>Correct this update</button>
      </article>;
    })}</div> : <div className="subtle-empty">No manual progress updates have been added to this case.</div>}
  </section>;
}

export default function AdminDashboard({ token, reportMode = false }) {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [statusFilter, setStatusFilter] = useState(reportMode ? 'pending' : 'all');
  const [reports, setReports] = useState([]);
  const [error, setError] = useState('');
  const [working, setWorking] = useState('');
  const [notes, setNotes] = useState({});
  const [progressCaseId, setProgressCaseId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [successNotice, setSuccessNotice] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const path = statusFilter === 'all' ? '/admin/cases' : '/admin/cases?status=' + statusFilter;
    Promise.all([
      adminRequest('/admin/stats', token),
      reportMode ? adminRequest(path, token) : []
    ]).then(([counts, rows]) => {
      if (!active) return;
      if (!['total', 'pending', 'approved', 'rejected'].every(key => Number.isInteger(counts?.[key])) ||
          !Array.isArray(rows) || !rows.every(row => Number.isSafeInteger(row?.id) &&
            typeof row.person_name === 'string' && ['pending', 'approved', 'rejected'].includes(row.status) &&
            ['case_id', 'age', 'gender', 'last_seen_location', 'reporter_name', 'reporter_phone', 'created_at']
              .every(key => row[key] == null || ['string', 'number'].includes(typeof row[key])))) {
        throw new Error('Invalid report data. Please try again.');
      }
      setStats(counts);
      setReports(rows);
    }).catch(err => {
      if (active) {
        setStats(null);
        setReports([]);
        setError(err.message);
      }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, reportMode, statusFilter, refresh]);

  const moderate = async (id, status) => {
    setWorking(`cases-${id}`);
    setError('');
    try {
      const result = await adminRequest(`/admin/cases/${id}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ status, moderation_note: notes[id] || '' })
      });
      if (result?.status !== status) throw new Error('Unable to confirm the decision.');
      setRefresh(value => value + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setWorking('');
    }
  };

  const deleteReport = async () => {
    if (!deleteTarget) return;
    setWorking(`delete-${deleteTarget.id}`);
    setError('');
    setSuccessNotice('');
    try {
      const result = await adminRequest(`/admin/cases/${deleteTarget.id}`, token, { method: 'DELETE' });
      if (!result?.success) throw new Error('Unable to confirm that the report was deleted.');
      setReports((current) => current.filter((item) => String(item.id) !== String(deleteTarget.id)));
      setDeleteTarget(null);
      setSuccessNotice('Report deleted successfully.');
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(err.message);
      setDeleteTarget(null);
    } finally {
      setWorking('');
    }
  };

  return (
    <div className="content-page admin-dashboard">
      <section className="admin-page-heading">
        <span className="eyebrow">MODERATION</span>
        <h1>{reportMode ? 'Report Management' : 'Admin Dashboard'}</h1>
        <p>Review submitted reports and approve or reject them for public visibility.</p>
        <Link className="button button-primary" to={reportMode ? '/admin' : '/admin/reports'}>
          {reportMode ? 'Admin overview' : 'Review reports'}
        </Link>
      </section>
      {loading && <div className="loading-state">Loading reports...</div>}

      {!loading && stats && (
        <div className="admin-stat-grid">
          <article><span><FileSearch size={18} /></span><div><b>{stats.total}</b><small>Total reports</small></div></article>
          <article><span><Clock3 size={18} /></span><div><b>{stats.pending}</b><small>Pending</small></div></article>
          <article><span><Check size={18} /></span><div><b>{stats.approved}</b><small>Approved</small></div></article>
          <article><span><X size={18} /></span><div><b>{stats.rejected}</b><small>Rejected</small></div></article>
        </div>
      )}

      {error && <div className="notice notice-warning">{error}</div>}
      {successNotice && <div className="notice notice-info">{successNotice}</div>}

      {reportMode ? (
        <>
          <div className="admin-filter">
            <label>Report status
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="all">All reports</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
            </label>
          </div>
          <section className="admin-report-list">
            {!loading && reports.map((item) => (
              <article className="admin-report-card" key={item.id}>
                <ReportPhoto item={item} />
                <div className="admin-report-main">
                  <div className="admin-report-heading">
                    <div>
                      <h2>{item.person_name}</h2>
                      <p>{item.case_id || `Case ${item.id}`} · Submitted {dateLabel(item.created_at)}</p>
                    </div>
                    <span className={`status-pill status-${item.status}`}>{item.status}</span>
                  </div>
                  <p>Age {item.age} · {item.gender} · Last seen {item.last_seen_location}</p>
                  {item.reporter_name && (
                    <div className="admin-private">
                      <span><UserRound size={14} /> Reporter: {item.reporter_name} · {item.reporter_phone}</span>
                    </div>
                  )}
                  {item.status === 'pending' && <textarea
                    rows="2"
                    maxLength="500"
                    placeholder="Optional moderation note"
                    value={notes[item.id] || ''}
                    onChange={(event) => setNotes({ ...notes, [item.id]: event.target.value })}
                  />}
                  <div className="admin-actions">
                    <button
                      type="button"
                      className="button button-outline button-small"
                      onClick={() => setProgressCaseId(String(progressCaseId) === String(item.id) ? null : item.id)}
                    >
                      {String(progressCaseId) === String(item.id) ? 'Hide Progress' : 'Manage Progress'}
                    </button>
                    <button
                      type="button"
                      className="button button-danger button-small"
                      disabled={Boolean(working)}
                      onClick={() => setDeleteTarget(item)}
                    >
                      <Trash2 size={15} /> Delete Report
                    </button>
                    {item.status === 'pending' && (
                      <>
                        <button type="button" className="button button-outline button-small" disabled={Boolean(working)} onClick={() => moderate(item.id, 'rejected')}>Reject</button>
                        <button type="button" className="button button-primary button-small" disabled={Boolean(working)} onClick={() => moderate(item.id, 'approved')}><Check size={15} /> Approve</button>
                      </>
                    )}
                  </div>
                  {String(progressCaseId) === String(item.id) && (
                    <AdminProgressManager key={item.id} caseId={item.id} token={token} />
                  )}
                </div>
              </article>
            ))}
            {!loading && !error && !reports.length && <div className="subtle-empty">No reports match this status.</div>}
          </section>
        </>
      ) : (
        !loading && stats && <section className="admin-overview">
          <div><MapPin size={18} /><span><b>{stats.pending}</b><small>Reports awaiting review</small></span></div>
          <div><Check size={18} /><span><b>{stats?.approved || 0}</b><small>Published reports</small></span></div>
        </section>
      )}
      {deleteTarget && (
        <div className="admin-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !working) setDeleteTarget(null);
        }}>
          <section className="admin-delete-modal" role="dialog" aria-modal="true" aria-labelledby="delete-report-title">
            <div className="admin-delete-modal-icon"><Trash2 size={22} /></div>
            <h2 id="delete-report-title">Delete Report</h2>
            <p className="admin-delete-modal-case">
              <b>{deleteTarget.person_name}</b>
              <span>{deleteTarget.case_id || `Case ${deleteTarget.id}`}</span>
            </p>
            <p>Are you sure you want to delete this report? This report will be removed from public visibility.</p>
            <div className="admin-delete-modal-actions">
              <button type="button" className="button button-outline" disabled={Boolean(working)} onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button type="button" className="button button-danger" disabled={Boolean(working)} onClick={deleteReport}>
                <Trash2 size={15} /> {working ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
