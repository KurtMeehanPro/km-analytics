# KM Analytics for Dots and Dashes

## Scope and privacy

The single Worker serves the portfolio, Survive Titanic, Dots and Dashes and
Little Updraft. Migration 0004 expands the existing daily counter allowlist.
It creates no visitor or message table. The card belongs to Portfolio and
app events appear in a separate Dots and Dashes section of the authenticated
report. All dates use the UTC day the Worker receives the event. Each
accepted request adds one. Missing events cannot be inferred or backfilled.

Keep the existing POST to `/project-event`. Use `text/plain;charset=UTF-8`
with a JSON object containing only three string fields. Omit credentials,
set the referrer policy to `no-referrer`, and omit query parameters. Send
once per action without retries. Duplicate receipts increment twice.

| project | page | event |
|---|---|---|
| portfolio | splash | page_view, projects_click |
| portfolio | projects | page_view, little_updraft_click, survive_titanic_click, russian_nesting_dolls_click, code_click, dots_and_dashes_click |
| survive-titanic | home | page_view, prediction |
| dots_and_dashes | app | page_view, playback_start |

- Count a Dots card activation on Projects independently from an app view.
- Count an app page view on `pageshow`, including a history restore. Changing
  the fragment or switching views within the document does not add a view.
- Count each deliberate message playback start, including Replay, from either
  view. Exclude preview taps, typing, tree selection, switching to Sparks,
  copying, sharing, restoring a link, stopping and automatic completion.
- Keep all message content, Morse input, fragments, URLs, link values, IDs,
  personal information and client counts out of requests, reports and logs.
  Keep request logging and body tracing off. The hosting provider handles
  ordinary network metadata. The origin check limits browser submissions.
  Clients outside a browser can forge the header.

The private report still uses the existing secrets, no-store policy and UTC
date filters. Little Updraft retains its separate `/event` flight protocol,
database tables and authenticated detail report.

## Local verification

From the repository root with Python 3 and Node 24, run

```sh
python3 -B analytics/build-km.py
node --check dist/worker.js
node --test analytics/worker.test.mjs analytics/dashboard.test.mjs analytics/km-worker.test.mjs
shasum -a 256 -c RELEASE-SHA256SUMS.txt
```

The tests exercise the built module with synthetic requests and in-memory
SQLite. They simulate an atomic D1 migration, including faults after the
drop and rename. Remote transaction behavior needs a staging D1 rehearsal.

## Release order after review and authorization

1. Rehearse on an isolated D1 binding with synthetic data. For an empty
   database apply `schema.sql`, then 0002, 0003 and 0004 in order. Use
   0001 only to upgrade the old flight schema. Practice a deliberate
   failure after rename on a disposable copy to verify the operator's
   migration mechanism rolls back all four statements.
2. Verify the existing Worker version, bound `LIVE_DB`, exact 0003 table
   definition, ordered columns, primary key, migration ledger and pending
   files. Stop on drift, non-integer or non-positive rows, extra dependencies,
   custom indexes, triggers, referencing foreign keys, views or a leftover
   `project_counts_v4`. Save a recovery bookmark or export, previous Worker
   and sender revisions, and the preflight results below. Allow for legitimate
   concurrent events when comparing totals.
3. On an existing confirmed 0003 database, apply **only**
   `analytics/migrations/0004_dots_and_dashes.sql` in one atomic operation.
   Use a verified transactional migration runner with only 0004 pending
   or one [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)
   from a trusted administrative runner. Record it once in the deployment
   ledger. D1 controls the transaction. Never paste statements separately,
   include manual transaction control or introduce a migration HTTP route.
   Confirm every day, grouped total and flight record survived, the new
   constraint is in place, all indexes are intact and no temporary table or
   foreign key error remains. The prior Worker can keep serving.
4. Update the **existing** Worker using the verified `dist/worker.js`.
   Keep `LIVE_DB`, `ALLOWED_ORIGIN`, report credentials and security settings.
   Check denied access and authenticated reports through the authorized
   operator workflow. The new counters should read zero before first use.
   Updating the Worker ahead of 0004 would return 503 for new events.
5. Publish the reviewed, cache-versioned portfolio and app senders last.
   Verify only with genuine user activity after authorization. Avoid
   synthetic production events.

## Read-only comparison queries

```sql
SELECT type, name, sql FROM sqlite_schema
WHERE name IN ('visits','flights','flights_recent','project_counts_v4')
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

## Recovery

On a migration error, verify 0003 and all original data before any retry.
Investigate an ambiguous result before applying anything again. If a sender
fails, revert it first. Leave 0004 and the compatible Worker in place so
cached senders can still report. If needed, restore the prior Worker next.
It will reject new Dots events and ignore saved Dots rows in its reports.
Keep 0004 and all collected counts. Restoring the older constraint risks
losing Dots history, and a database rewind can also erase newer flight
records. Reserve a database restore for confirmed corruption with an
independently reviewed reconciliation plan.
