import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import '../styles/CaseProgressTracker.css';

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
const DEFAULT_PROGRESS = PROGRESS_STATUSES[0];

function validId(value) {
  return (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) ||
    (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value));
}

function validUpdate(update) {
  return update && validId(update.id) &&
    PROGRESS_STATUSES.includes(update.progress_status) &&
    typeof update.public_note === 'string' &&
    typeof update.created_at === 'string' &&
    (update.supersedes_id == null || validId(update.supersedes_id));
}

async function loadProgress(caseId, token) {
  const response = await fetch(`${API}/api/me/cases/${encodeURIComponent(caseId)}/progress`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || 'Unable to load case progress.');
  if (!data?.case || !Array.isArray(data.updates) ||
      typeof data.case.person_name !== 'string' ||
      !['pending', 'approved', 'rejected'].includes(data.case.moderation_status) ||
      !PROGRESS_STATUSES.includes(data.case.current_progress_status) ||
      typeof data.case.created_at !== 'string' ||
      !data.updates.every(validUpdate) ||
      (data.latest_update != null && !validUpdate(data.latest_update))) {
    throw new Error('Invalid case progress response.');
  }
  return data;
}

function dateTimeLabel(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Date unavailable';
}

export default function CaseProgressTracker({ caseId, token, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    loadProgress(caseId, token).then((result) => {
      if (active) setData(result);
    }).catch((requestError) => {
      if (active) setError(requestError.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [caseId, token]);

  if (loading) return <section className="case-progress-tracker" aria-live="polite">
    <div className="loading-state">Loading case progress...</div>
  </section>;

  if (error) return <section className="case-progress-tracker">
    <div className="case-progress-heading">
      <h3>Case progress</h3>
      <button className="icon-button" type="button" onClick={onClose} aria-label="Close progress tracker"><X size={17} /></button>
    </div>
    <div className="notice notice-warning">{error}</div>
  </section>;

  const caseInfo = data.case;
  const updates = data.updates;
  const latest = data.latest_update || updates[0] || null;
  const approvalLabel = caseInfo.moderation_status.charAt(0).toUpperCase() +
    caseInfo.moderation_status.slice(1);

  return (
    <section className="case-progress-tracker">
      <div className="case-progress-heading">
        <div>
          <span className="eyebrow">MANUAL CASE TRACKING</span>
          <h3>Progress for {caseInfo.case_id || `Case ${caseInfo.id}`}</h3>
        </div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close progress tracker"><X size={17} /></button>
      </div>
      <div className="case-progress-summary">
        <div><small>Missing person</small><b>{caseInfo.person_name}</b></div>
        <div><small>Report submitted</small><b>{dateTimeLabel(caseInfo.created_at)}</b></div>
        <div><small>Approval status</small><span className={`status-pill status-${caseInfo.moderation_status}`}>{caseInfo.moderation_status}</span></div>
        <div><small>Current case status</small><b>{approvalLabel} — {caseInfo.current_progress_status || DEFAULT_PROGRESS}</b></div>
      </div>

      <section className="case-progress-latest">
        <div className="case-progress-latest-heading">
          <h4>Latest Admin update</h4>
          <time>{latest ? dateTimeLabel(latest.created_at) : 'Not updated yet'}</time>
        </div>
        {latest
          ? <p>{latest.public_note}</p>
          : <p className="case-progress-empty">No investigation update has been posted. The current status remains {DEFAULT_PROGRESS}.</p>}
      </section>

      <div className="case-progress-history-heading">
        <h4>Progress history</h4>
        <span>{updates.length} {updates.length === 1 ? 'update' : 'updates'}</span>
      </div>
      {updates.length ? (
        <ol className="case-progress-timeline">
          {updates.map((update) => {
            const correction = updates.find((candidate) =>
              String(candidate.supersedes_id) === String(update.id)
            );
            return <li className="case-progress-event" key={update.id}>
              <span className="case-progress-dot" />
              <div className="case-progress-event-heading">
                <b>{update.progress_status}</b>
                <time>{dateTimeLabel(update.created_at)}</time>
              </div>
              <p>{update.public_note}</p>
              {update.supersedes_id && <small>This update corrects an earlier entry.</small>}
              {correction && <small>This entry was corrected by a later update and is retained for history.</small>}
            </li>;
          })}
        </ol>
      ) : <div className="case-progress-empty">Progress updates will appear here when an administrator posts them.</div>}
      <p className="case-progress-privacy">Progress updates are manually entered by an administrator. This tracker does not represent automatic police or location tracking.</p>
    </section>
  );
}
