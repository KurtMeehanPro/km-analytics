# KM Analytics · Code card update (#18)

This private candidate updates the shared Worker and its existing D1 database.
It introduces one anonymous daily counter and one private Portfolio report row,
**Code card clicks**. It does not infer historical clicks. An empty date range
shows zero. Existing link and video counts retain their meanings.

## Event contract

The deployed sender posts to `/project-event` with a plain UTF-8 text body
containing exactly the three JSON strings `project`, `page`, and `event`.
The Worker adds one to the matching UTC receipt day. It rejects supplied counts
and extra fields. Send once per action, with credentials omitted and no referrer.
There is no client ID, stored URL, event timestamp or retry token in this table.

| Project | Page | Allowed events |
|---|---|---|
| portfolio | splash | page_view, projects_click |
| portfolio | projects | page_view, little_updraft_click, survive_titanic_click, russian_nesting_dolls_click, code_click |
| survive-titanic | home | page_view, prediction |

The allowlisted origin limits browser submissions. A non-browser client can
forge Origin. Keep the current private report authentication, secrets, binding,
no-store headers and logging policy. Never add a migration route to this Worker.

## Offline verification

From the backend root with Python 3 and Node 24, run

```sh
python3 -B analytics/build-km.py
node --check dist/worker.js
node --test analytics/worker.test.mjs analytics/dashboard.test.mjs analytics/km-worker.test.mjs
shasum -a 256 dist/worker.js analytics/migrations/0003_code_click.sql
```

The KM tests call the built module's fetch entry point directly with fake
requests, a local D1 adapter and in-memory SQLite. Tests wrap the entire
migration in a transaction and force failures during the copy and after rename.
They do not establish that a remote migration runner groups DDL correctly.

## Release order for an authorized operator

1. **Rehearse in isolation.** Use synthetic data and a separate staging D1
   binding. For an empty database apply `schema.sql`, then `0002_project_counts.sql`,
   seed a few old counters and flights, then apply `0003_code_click.sql`.
   `0001_flight_modes.sql` is for the old flight schema only. Rehearse an
   intentional failure after rename on a disposable copy and verify rollback.
   Test the exact candidate Worker with staging data, including denied reports,
   zero and incremented Code totals, a bounded UTC date range and existing routes.
2. **Identify and snapshot.** Confirm the current KM Worker version, bound
   `LIVE_DB` database and existing settings. Save the previous Worker and
   frontend versions and a D1 recovery bookmark or export. Confirm the table,
   five columns in order and constraints match `0002`, with no extra dependencies,
   custom indexes, triggers, referencing foreign keys or `project_counts_v3`.
   Check the migration ledger. Stop on drift or invalid counts. Capture daily
   counter rows and grouped totals, visit and flight row counts, and index
   definitions. Account for legitimate incoming writes during comparison.
3. **Expand D1 first.** On an existing confirmed 0002 database apply only
   `analytics/migrations/0003_code_click.sql`. Require one atomic operation
   with all four statements in order. Use one [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)
   from a trusted administrative runner or a verified atomic D1 migration
   with only 0003 pending. D1 owns the transaction. Do not paste individual
   statements, use separate requests, replay older migrations, or add manual
   transaction SQL. Record completion. Verify the updated constraint, preserved
   counters and flight history, unchanged indexes, no leftover table and clean
   foreign keys before switching the Worker. The old Worker can keep serving.
4. **Update the existing KM Worker.** Use the single-module UI deployment
   artifact `dist/worker.js`. Retain `LIVE_DB`, `ALLOWED_ORIGIN`, the two report
   secrets and security settings. Check denied access and the existing private
   reports through the approved operator workflow. The new row should be zero
   before any Code events. A new Worker with the old schema would return 503
   for a valid Code event.
5. **Publish the reviewed portfolio sender last.** Keep the existing event
   endpoint and cache-version the sender. Confirm navigation and genuine counts
   only when authorized. Do not generate synthetic live events or backfill.

Suggested read-only checks before and after the migration

```sql
SELECT type, name, sql FROM sqlite_schema
WHERE name IN ('visits','flights','flights_recent','project_counts_v3')
   OR lower(sql) LIKE '%project_counts%';
PRAGMA table_info(project_counts);
SELECT COUNT(*) AS invalid_counts FROM project_counts
WHERE typeof(count) <> 'integer' OR count <= 0;
SELECT day,project,page,event,count FROM project_counts ORDER BY 1,2,3,4;
SELECT project,page,event,COUNT(*) AS days,SUM(count) AS total
FROM project_counts GROUP BY 1,2,3 ORDER BY 1,2,3;
SELECT (SELECT COUNT(*) FROM visits) AS visits, (SELECT COUNT(*) FROM flights) AS flights;
PRAGMA foreign_key_check;
```

## Rollback

If the migration fails, stop and verify the original schema and data are intact.
Investigate an ambiguous result before retrying. If the sender fails, revert
the sender first. Leave the expanded database and compatible Worker serving
cached clients. If the Worker itself must be reverted, restore the previous
Worker version after the sender. The old Worker ignores stored Code rows and
rejects new Code events from cached senders. Keep 0003 and every collected row.
An old constraint cannot represent Code history. A whole-database restore can
also erase newer visits, flights and other counts. Reserve recovery from the
snapshot for confirmed corruption with a separate reconciliation plan.
