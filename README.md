# KM Analytics

Shared Cloudflare Worker and D1 schema for anonymous usage analytics across the portfolio, Little Updraft, and Survive Titanic. The private dashboard reports aggregate portfolio events and game activity. The client integrations remain in their respective repositories.

## Build and validate

Requirements: Python 3 and Node.js 24 (no third-party packages required).

From the repository root:

```sh
python3 -B analytics/build-km.py
node --check dist/worker.js
node --test analytics/worker.test.mjs analytics/dashboard.test.mjs analytics/km-worker.test.mjs
shasum -a 256 -c RELEASE-SHA256SUMS.txt
```

The builder creates one deployable Worker module in the ignored `dist/` directory. The release checksum identifies the exact accepted artifact. The tests use synthetic requests and in-memory SQLite, not the live service.

## Database and deployment

For a fresh database, apply `analytics/schema.sql`, then `analytics/migrations/0002_project_counts.sql`, then `analytics/migrations/0003_code_click.sql`. Migration 0001 is only for the legacy flight schema. Follow [the deployment notes](analytics/KM-DEPLOYMENT.md) for an existing database, rehearsals, migration ordering, recovery and verification.

Baseline: Cloudflare deployed Worker version `ade2d8b8`, December 28, 2026. The version-controlled source regenerates that exact Worker artifact. No deployment is performed by the build or test commands.

## Privacy and contributions

Keep real report credentials in Cloudflare Worker secrets; never commit them, live analytics data, recovery records, local environment files or private release evidence. Use Git-ignored `staging/` for isolated worktrees and `data/` for private retained evidence, with completed work reviewed and synchronized on main. The Git repository stores code, synthetic fixtures, schema, migrations, tests and documentation, not production database contents.
