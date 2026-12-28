-- Additive only. Do not replace or change visits/flights or their indexes.
CREATE TABLE IF NOT EXISTS project_counts (
  day TEXT NOT NULL DEFAULT (date('now')),
  project TEXT NOT NULL,
  page TEXT NOT NULL,
  event TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (count > 0),
  PRIMARY KEY (day, project, page, event),
  CHECK (
    (project = 'portfolio' AND page = 'splash' AND event IN ('page_view','projects_click')) OR
    (project = 'portfolio' AND page = 'projects' AND event IN ('page_view','little_updraft_click','survive_titanic_click','russian_nesting_dolls_click')) OR
    (project = 'survive-titanic' AND page = 'home' AND event IN ('page_view','prediction'))
  )
) WITHOUT ROWID;
