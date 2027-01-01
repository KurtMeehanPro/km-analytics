# KM Analytics

Shared Cloudflare Worker and D1 schema for anonymous usage analytics across the portfolio, Little Updraft, Survive Titanic, and Dots and Dashes. The private dashboard reports anonymous card clicks, app views, playback starts and game activity. The client integrations remain in their respective repositories.

## Build and validate

Requirements: Python 3 and Node.js 24 (no third-party packages required).

From the repository root:

```sh
python3 -B analytics/build-km.py
node --check dist/worker.js
node --test analytics/worker.test.mjs analytics/dashboard.test.mjs analytics/km-worker.test.mjs
shasum -a 256 -c RELEASE-SHA256SUMS.txt
```

The builder creates one deployable Worker module in the ignored `dist/` directory. The checksums pin the built Worker and the two latest counter migrations. The tests use synthetic requests and in-memory SQLite, not the live service.

## Database and deployment

For a fresh database, apply `analytics/schema.sql`, then `analytics/migrations/0002_project_counts.sql`, then `analytics/migrations/0003_code_click.sql`, then `analytics/migrations/0004_dots_and_dashes.sql`. Migration 0001 is only for the legacy flight schema. Follow [the deployment notes](analytics/KM-DEPLOYMENT.md) for an existing database, rehearsals, migration ordering, recovery and verification.

The previous release at `af8a19f` reproduces Worker version `ade2d8b8` from December 28, 2026. On that database, apply only migration 0004 before releasing the Dots and Dashes Worker and then the frontend senders. No deployment is performed by the build or test commands.

## Privacy and contributions

Keep real report credentials in Cloudflare Worker secrets; never commit them, live analytics data, recovery records, local environment files or private release evidence. Use Git-ignored `staging/` for isolated worktrees and `data/` for private retained evidence, with completed work reviewed and synchronized on main. The Git repository stores code, synthetic fixtures, schema, migrations, tests and documentation, not production database contents.
