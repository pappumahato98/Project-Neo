# Deployment and production notes

Two supported deployment styles:

1. **Docker** - a self-contained, production-style stack in
   [`compose.yaml`](../compose.yaml) using the custom image built from
   [`Dockerfile`](../Dockerfile) (ERPNext v15 + Frappe HR + Nepal Compliance).
2. **Classic bench** - a Frappe v15 bench under supervisor or systemd.

## Docker stack

### The image (`Dockerfile`)

Built on `frappe/erpnext:v15` following the frappe_docker custom-app pattern:

- clones Frappe HR (`hrms`, branch `version-15`) into the bench - this step
  needs network access at build time,
- copies the app source to `/home/frappe/frappe-bench/apps/nepal_compliance`,
- installs both apps with `bench pip install -e apps/hrms -e apps/nepal_compliance`,
- builds their desk assets (`bench build --app hrms`, `bench build --app nepal_compliance`;
  the base image ships the frappe/erpnext assets already built),
- keeps the base image's entrypoint and commands, so the image is a drop-in
  replacement for `frappe/erpnext:v15` in any frappe_docker-style stack.

```bash
docker build -t nepal_compliance:v15 -f nepal_compliance/Dockerfile nepal_compliance/
```

### The stack (`compose.yaml`)

| Service | Purpose |
| --- | --- |
| `db` | MariaDB 10.6 (utf8mb4 command flags, healthcheck); data in the `db-data` volume |
| `redis-cache`, `redis-queue`, `redis-socketio` | Redis 7 (cache, queue, realtime) |
| `configurator` | one-shot: renders `common_site_config.json` (db host/port, redis URLs, socketio port) from the environment |
| `create-site` | one-shot job: `bench new-site` with `--install-app erpnext --install-app hrms --install-app nepal_compliance --set-default`, then `bench migrate` and `bench clear-cache`; re-running it on an existing site is a no-op |
| `backend` | gunicorn (the image's default command); starts once the configurator has rendered `common_site_config.json` |
| `websocket` | Frappe socketio (node) |
| `frontend` | nginx from the same image, serves the site and the image's baked assets |
| `queue-short`, `queue-long` | background workers (the CBMS queue, reports, emails) |
| `scheduler` | runs the Frappe scheduler - required for CBMS retries, nightly reconciliation, monthly leave accrual and NRB FX refresh |

Environment variables (put them in a `.env` next to `compose.yaml`):

| Variable | Purpose |
| --- | --- |
| `SITE_NAME` | site name, e.g. `erp.example.com` or `erp.localhost` (default) |
| `DB_ROOT_PASSWORD` | MariaDB root password (default `admin` - change it) |
| `ADMIN_PASSWORD` | the site's Administrator password (default `admin` - change it) |
| `CUSTOM_IMAGE` / `CUSTOM_TAG` | image reference (default `nepal_compliance:v15`) |
| `LETSENCRYPT_EMAIL` | only needed if you front the stack with frappe_docker's Let's Encrypt (TLS) layer; this stack itself publishes plain HTTP on port 8080 |

```bash
# start the stack
SITE_NAME=erp.example.com DB_ROOT_PASSWORD=secret ADMIN_PASSWORD=secret docker compose up -d

# create the site (first boot only)
docker compose run --rm create-site

# day-2 operations
docker compose exec backend bench --site $SITE_NAME migrate
docker compose exec backend bench --site $SITE_NAME backup --with-files
docker compose exec backend bench --site $SITE_NAME console   # admin shell
```

Volumes: `sites` holds all site data; `assets` backs `sites/assets` (bench
services and nginx share it, and on first start Docker seeds it from the
assets baked into the image); `db-data` holds the database and
`redis-queue-data` the job queue. Back `sites` and `db-data` up.

When you rebuild the image with changed assets, remove the `assets` volume
(`docker compose down -v` or `docker volume rm`) so that it is re-seeded -
otherwise the old assets keep being served.

## Production checklist (any deployment style)

### Timezone: Asia/Kathmandu

The scheduler's cron jobs (CBMS retry every 5 minutes, nightly pull at 02:00,
BS-month jobs at 00:30) must fire on Nepal time. Set the **site** timezone and
keep the host's clock on Asia/Kathmandu (or UTC with correct site config):

```bash
bench --site sitename set-config timezone "Asia/Kathmandu"
```

In Docker, set `TZ=Asia/Kathmandu` on the backend/scheduler services (the
compose file does this) or configure it in the site as above.

### Scheduler and workers

The following features run on the scheduler and **stop working silently if it
is disabled or backed up**:

- CBMS retry queue (`*/5 * * * *`),
- nightly CBMS pull and reconciliation (`0 2 * * *`),
- BS-month leave accrual + NRB FX refresh (`30 0 * * *`).

Run at least two background workers (short/default and long queues) plus the
scheduler process - with `bench setup production` this is the default
supervisor layout; the compose stack runs `queue-short`, `queue-long` and
`scheduler` as separate services. Check health with
`bench --site sitename show-config` / the scheduler events in the desk, and
`docker compose ps` for the stack.

### HTTPS

Serve the site over TLS in front of the app:

- Docker: put your TLS terminator (nginx, Caddy, Traefik - e.g. frappe_docker's
  Let's Encrypt layer, hence the optional `LETSENCRYPT_EMAIL`) in front of the
  `frontend` service (port 8080), or use the frappe_docker `pwd.yaml` pattern.
- Bench: use the standard nginx + certbot (`bench setup production` /
  `bench setup lets-encrypt`).

Then set the site's canonical URL (`bench --site sitename set-config host_name
https://erp.example.com`) and enable the HTTPS redirect. CBMS submissions come
from the server itself, but user sessions carry tax data - keep them encrypted.

### Database backups

- `bench --site sitename backup --with-files` (the Frappe images also ship
  `restic` if you prefer snapshot-style offsite backups),
- schedule nightly backups (bench's automatic backups or cron) and copy them
  **off the host**,
- in Docker, back up the `db-data` and `sites` volumes - or run
  `docker compose exec backend bench --site $SITE_NAME backup --with-files`
  on a schedule and archive the `sites/backups` folder.

Retain at least the current plus the previous fiscal year: Nepali tax audits
can reach back across fiscal-year boundaries.

### CBMS credential rotation

- The IRD username/password live in Nepal Compliance Settings; the password is
  stored in a Frappe Password field.
- Rotate credentials when staff with settings access leaves, or when the IRD
  reissues credentials; use the *Test CBMS Connection* button afterwards.
- Expect `CBMSAuthError` rows in the CBMS Sync Log after a credential change -
  they are never auto-retried; re-queue failed bills once credentials are fixed.
- Never commit credentials; in Docker, inject them via environment files with
  restricted permissions and configure them in the site after `create-site`.

### SQL query audit logging

The SQL Query Audit Log (`utils/audit/sql_query_log.py`) wraps
`frappe.db.sql` and records every (sampled) statement with the executing user
and duration into the `SQL Query Log` doctype, viewable through the
*SQL Query Audit Log* report. It is **off by default** because it adds a write
per logged query.

Recommendation:

- keep it off day to day,
- enable it during audits or investigations, with **sampling**
  (`sql_audit_sample_rate` < 1.0) or **slow-only** mode
  (`sql_audit_slow_only_ms`, e.g. 200 ms) to bound the overhead,
- disable it again after the audit window; housekeep old `SQL Query Log` rows.

### Upgrade path

1. Test the upgrade on a staging copy first.
2. Update the code:
   - bench: `bench update` (pulls the app and updates dependencies),
   - Docker: rebuild the image (`docker build ...`), then
     `docker compose up -d` and run
     `docker compose exec backend bench --site $SITE_NAME migrate`.
3. Run `bench --site sitename migrate`. This is safe to repeat: the
   `nepal_compliance.patches.v1_0.init_settings` patch **re-applies the custom
   fields and default settings idempotently**, and fixtures (print formats,
   roles) are re-synced on every migrate.
4. `bench --site sitename clear-cache` and restart workers; in Docker,
   recreate the services.
5. After a major ERPNext/HRMS upgrade, re-run the site tests
   (`bench --site <test-site> run-tests --app nepal_compliance`) and spot-check
   the VAT Return Report and a salary slip.

Because the app extends ERPNext/HRMS only through custom fields, doc_events,
fixtures and scheduler entries (no controller monkey-patching), platform
updates rarely conflict; when they do, it is usually a renamed field on the
custom-field map (`setup/custom_fields.py`) - fix the mapping and re-run
migrate.
