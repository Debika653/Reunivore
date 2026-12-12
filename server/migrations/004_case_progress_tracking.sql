-- Migration 004: append-only manual case progress and correction history.
-- Safe to apply to an existing database; it does not alter existing cases or reports.

CREATE TABLE IF NOT EXISTS case_progress_updates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  case_id BIGINT UNSIGNED NOT NULL,
  admin_user_id BIGINT UNSIGNED NOT NULL,
  progress_status ENUM(
    'Awaiting Investigation Update',
    'Tracing in Progress',
    'Lead Received',
    'Lead Under Verification',
    'Investigation Ongoing',
    'Person Found',
    'Case Closed',
    'On Hold'
  ) NOT NULL,
  public_note VARCHAR(2000) NOT NULL,
  private_note VARCHAR(2000) NULL,
  supersedes_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_case_progress_case
    FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE,
  CONSTRAINT fk_case_progress_admin
    FOREIGN KEY (admin_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_case_progress_supersedes
    FOREIGN KEY (supersedes_id) REFERENCES case_progress_updates(id) ON DELETE RESTRICT,
  INDEX idx_case_progress_history (case_id, created_at, id),
  INDEX idx_case_progress_admin (admin_user_id, created_at)
);
