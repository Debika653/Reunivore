-- Migration 005: soft-delete reports while preserving case and progress audit records.
-- Safe to apply once to an existing database. It does not delete existing reports.

ALTER TABLE cases
  ADD COLUMN deleted_at TIMESTAMP NULL DEFAULT NULL,
  ADD COLUMN deleted_by_admin_id BIGINT UNSIGNED NULL,
  ADD INDEX idx_cases_deleted (deleted_at),
  ADD CONSTRAINT fk_cases_deleted_by_admin
    FOREIGN KEY (deleted_by_admin_id) REFERENCES users(id) ON DELETE RESTRICT;
