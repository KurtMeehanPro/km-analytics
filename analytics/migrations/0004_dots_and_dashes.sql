-- Requires the exact 0003 table. Run all four statements in ONE D1 migration
-- transaction or D1 batch. Never execute these statements as separate writes.
CREATE TABLE project_counts_v4 (
  day TEXT NOT NULL DEFAULT (date('now')),
  project TEXT NOT NULL,
  page TEXT NOT NULL,
  event TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (typeof(count) = 'integer' AND count > 0),
  PRIMARY KEY (day, project, page, event),
  CHECK (
    (project = 'portfolio' AND page = 'splash' AND event IN ('page_view','projects_click')) OR
    (project = 'portfolio' AND page = 'projects' AND event IN ('page_view','little_updraft_click','survive_titanic_click','russian_nesting_dolls_click','code_click','dots_and_dashes_click')) OR
    (project = 'survive-titanic' AND page = 'home' AND event IN ('page_view','prediction')) OR
    (project = 'dots_and_dashes' AND page = 'app' AND event IN ('page_view','playback_start'))
  )
) WITHOUT ROWID;

-- Copy every day and count verbatim. Unexpected extra columns must fail the
-- copy, not disappear with the old table. No backfill or conflict suppression.
INSERT INTO project_counts_v4 (day, project, page, event, count)
SELECT * FROM project_counts;

DROP TABLE project_counts;
ALTER TABLE project_counts_v4 RENAME TO project_counts;
