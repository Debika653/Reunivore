-- Migration 003: add stable public case IDs to existing and future reports.
-- Safe to run once; it skips changes that have already been applied.

SET @case_id_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'cases'
    AND COLUMN_NAME = 'case_id'
);
SET @case_id_sql = IF(
  @case_id_exists = 0,
  'ALTER TABLE cases ADD COLUMN case_id VARCHAR(20) NULL AFTER id',
  'SELECT 1'
);
PREPARE case_id_stmt FROM @case_id_sql;
EXECUTE case_id_stmt;
DEALLOCATE PREPARE case_id_stmt;

SET @case_id_index_exists = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'cases'
    AND INDEX_NAME = 'uq_cases_case_id'
);
SET @case_id_index_sql = IF(
  @case_id_index_exists = 0,
  'ALTER TABLE cases ADD UNIQUE INDEX uq_cases_case_id (case_id)',
  'SELECT 1'
);
PREPARE case_id_index_stmt FROM @case_id_index_sql;
EXECUTE case_id_index_stmt;
DEALLOCATE PREPARE case_id_index_stmt;

UPDATE cases
SET case_id = CONCAT('REU-', YEAR(created_at), '-', LPAD(id, 6, '0'))
WHERE case_id IS NULL OR TRIM(case_id) = '';
