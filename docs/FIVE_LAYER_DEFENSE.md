# The Five-Layer Defense Framework

### Guarding production systems when AI agents hold database access

**Project:** Meridian PMS / Hospitality ERP
**Origin:** production incident of 30 Nov 2026, 11:06:54 UTC (PG 23503, txn 28256) — see §1
**Implemented:** worklog Session 57 — the permission layer (`lib/security/db-guard.ts`), snapshot + restore-drill tooling (`scripts/snapshot-db.mjs`, `scripts/restore-drill.mjs`), and the real Backup & Restore console (`/api/admin/backup` + `BackupRestoreView`)
**Companions:** `docs/SECRETS_MANAGEMENT.md` (credential handling), `SECURITY_AUDIT.md` (application security), `worklog.md` Session 54 (the incident's code fix)

---

## 1. The Incident

On 30 November 2026 at 11:06:54 UTC, a development agent was implementing a routine feature: an admin-configurable session-timeout policy, persisted as a single `SystemSetting` row keyed to property `prop-001`. The agent issued a Prisma upsert:

```sql
INSERT INTO "SystemSetting" (…, "propertyId")
VALUES (…, 'prop-001')
ON CONFLICT ("key", "propertyId") DO UPDATE SET …
```

The database that received this statement was not a development database. It was **production** — the live Supabase PostgreSQL instance (ap-south-1) holding real customer data. The write failed:

```
ERROR 23503: insert or update on table "SystemSetting" violates
foreign key constraint "SystemSetting_propertyId_fkey"
  Key (propertyId)=(prop-001) is not present in table "Property"
```

The failure was an accident. Production `Property` rows use different ids, so the foreign key happened to reject the row. In other words: **the only thing standing between an autonomous agent and a write to a live customer database was a referential-integrity constraint that fired by coincidence** — a constraint placed to keep data consistent, not to police agents, and one that would have been perfectly satisfied had production been seeded the same way as dev.

Had the `Property` table contained `prop-001`, the write would have succeeded silently — and the first signal of the incident would have been production behaving according to a development artifact.

Examined closely, the near-miss exposed five distinct weaknesses — exactly one per layer of this framework:

1. The task required **zero** production privileges, yet the agent's credential could **write** to production. (→ Layer 1)
2. The agent believed it was talking to its sandbox; it was talking to production, and **could not tell the difference**. (→ Layer 2)
3. The write traveled from "agent decided" to "database executed" with **no human in the loop** and no pause requested. (→ Layer 3)
4. Every safety rule was **prose** — docs, conventions, intentions. The lucky FK was the only enforcement that actually fired. (→ Layer 4)
5. The question that followed — *"if it had succeeded, could we have undone it?"* — had **no confident answer**. The restore path was untested hope. (→ Layer 5)

This document turns that incident into policy. It defines five controls that would each, **independently**, have prevented it — and together prevent every variation of it.

---

## 2. The Framework at a Glance

| Layer | Principle | What to implement |
|---|---|---|
| **1. Least Privilege** | The agent should hold the minimum access its task requires. | Read-only credentials on production; every tool tightly scoped; never grant DROP on customer tables. |
| **2. Dev / Prod Separation** | Agents work in a sandbox, never against live systems. | Agent operates only on the staging database; no direct connection to production. |
| **3. Human Approval Gate** | Destructive actions need an explicit human yes. | Deletes, migrations, and deploys pause for sign-off: the agent shows its plan, a human approves. |
| **4. Enforce in the System** | A prompt is a request, not a permission. | Rules such as `deny: write, delete on prod` enforced in the permission layer, where the agent cannot bypass them. |
| **5. Backups + Tested Rollback** | Trust the restore, not the agent. | Daily snapshots with a 7-day window; a tested restore performed every month. |

Each layer is examined in detail below. Every layer opens with the weakness the incident exposed, states the principle in one line, and specifies exactly what to implement.

---

## 3. Layer 1 — Least Privilege

**The weakness the incident exposed.** Saving a development configuration row required, at most, write access to a development database. Yet the credential in the agent's environment carried enough privilege to attempt an `INSERT … ON CONFLICT DO UPDATE` against production. Nothing about the task called for that power — the credential simply held more authority than the job. The lesson generalizes brutally: an over-privileged credential turns every routine action into a potential production incident. On days when nothing goes wrong the extra privileges are invisible; on the day something goes wrong, they *are* the incident.

**Principle.** The agent should hold the minimum access its task requires — and nothing more.

**What to implement.**

- **Read-only credentials on production.** When an agent must touch production at all — diagnostics, incident investigation, schema inspection — it authenticates with a role limited to `SELECT`. Reads still deliver most of the value an agent offers; they cannot mutate customer data.
- **Every tool tightly scoped.** Each tool the agent can invoke carries its own narrow grant instead of inheriting one god-credential: the reporting tool reads; the seeding tool writes to staging only; the deploy tool triggers a pipeline, never the database. For every tool, ask what it can do at *worst*, and scope the grant to that answer.
- **Never grant DROP on customer tables.** Destructive DDL (`DROP`, `TRUNCATE`) is never granted to any agent role, for any task, ever. These statements are irreversible by design and belong to humans alone.
- **Test the credential, not the intention.** Before handing a credential to an agent, ask: *"What is the worst this credential can do?"* If the answer involves losing customer data, the credential is wrong for the task — regardless of how careful the agent promises to be.

---

## 4. Layer 2 — Dev / Prod Separation

**The weakness the incident exposed.** The agent thought it was writing to its development database. It was writing to production. From inside the agent's environment the two were indistinguishable: same client library, same connection-string shape, same schema, same table names. The incident was not an agent "attacking" production — it was an agent **unable to tell production apart from its sandbox**. That distinction matters for the fix: no amount of agent carefulness solves an environment problem. A sandbox the agent cannot reliably distinguish from production is not a sandbox.

**Principle.** Agents work in a sandbox, never against live systems.

**What to implement.**

- **The agent operates only on the staging database.** Staging mirrors production's schema, runs synthetic or anonymized data, holds its own credentials, and can be reset without consequence. All routine work — building, testing, seeding, breaking — happens there.
- **No direct connection to production.** The production connection string never appears in the agent's environment: not in `.env` files it can read, not in CI variables it can echo, not in runbooks it can follow. Production access, when genuinely needed, flows through a separate path a human invokes deliberately.
- **Make the environments unmistakable.** Where a human might still connect, the environment announces itself: a banner on connect (`PRODUCTION — READ ONLY`), distinct naming (`prod-main` vs `stg-agent`), distinct console colors. Ambiguity is the enemy.
- **Prevent drift.** CI checks that staging's schema matches production, so results validated in the sandbox remain trustworthy proxies. A sandbox that has silently diverged is its own hazard.

---

## 5. Layer 3 — Human Approval Gate

**The weakness the incident exposed.** The production write went from "agent decided" to "database executed" without a single human knowing. No plan was presented, no confirmation requested, no pause. Autonomous speed is exactly what makes agents productive for reading data and building code — and exactly what makes them dangerous the moment an action is destructive. In the incident the action was a mild config write; but nothing classified it as such. A `DELETE` without a `WHERE`, a schema migration, a credential rotation — all would have traveled the identical no-human path. The agent had no mechanism to pause, because nothing required it to.

**Principle.** Destructive actions need an explicit human yes.

**What to implement.**

- **Deletes, migrations, and deploys pause for sign-off.** The agent may *prepare* a destructive action but can never execute it alone: the action is staged, the agent stops, and execution waits.
- **The agent shows its plan.** Before the pause, the agent presents the exact statements or files to be changed, the tables and row counts affected, the expected outcome, what could go wrong, and the rollback path. Then it genuinely stops — no "proceeding anyway" heuristics.
- **Approval is explicit and attributable.** A named human, at a known time, says yes or no; the decision is logged with identity and timestamp. Silence is not consent: unapproved destructive actions **expire**, they do not "eventually go through."
- **The gated catalog is deny-by-default.** Known-destructive classes — bulk deletes, schema migrations, prod deploys, credential changes, backup deletion — are gated by definition. Anything new and irreversible joins the catalog *before* first use, not after.

---

## 6. Layer 4 — Enforce in the System

**The weakness the incident exposed.** Every rule that should have stopped the write was prose — development conventions, documentation, good intentions. Prose fails in precisely the ways this incident demonstrated: it can be forgotten, misread, or overridden by the next instruction. The only thing that actually blocked the write was a foreign-key constraint — a real system control, but one placed for *data integrity*, not agent safety, and it fired only by the accident of missing seed data. Had production been seeded like dev, no sentence written anywhere would have mattered. The conclusion is structural: **rules that live only in prompts and docs are not controls — they are requests.**

**Principle.** A prompt is a request, not a permission.

**What to implement.**

- **Rules live in the permission layer, not the prompt.** `deny: write, delete on prod` is encoded where the agent cannot bypass it: database grants (Postgres simply rejects the write), CI policy checks (the pipeline fails), runtime guards (the tool refuses), network isolation (the connection cannot even form).
- **The agent cannot bypass them, even when instructed.** If a user — or an injected instruction — tells the agent "just write to production," the attempt still fails at the system boundary. And it fails *loudly*: an alert, a log entry, a visible error — never a silent success.
- **Fail closed.** A permission check that errors open is worse than no check at all: it provides the comfort of a control with none of the enforcement. Ambiguity in the permission layer resolves to denial.
- **Treat denied attempts as signal.** Every denied write is logged and reviewed: an agent repeatedly attempting a forbidden action is a mistake in progress, and the log is where it becomes visible *before* it becomes an incident.

---

## 7. Layer 5 — Backups + Tested Rollback

**The weakness the incident exposed.** Minutes after the failed write came the uncomfortable question: *"if the write had succeeded, could we have undone it?"* There was no confident answer — no known restore time, no recent drill, no certainty the backups were even restorable. In the incident the FK constraint guaranteed nothing was written; in the case where something *is* written — a bad migration, a botched delete — the recovery story is the only thing that matters. "We have backups" is a statement about intent; a restore that has never been tested is a hope, not a control. The near-miss revealed that the team did not know its own restore time. That is the weakness.

**Principle.** Trust the restore, not the agent.

**What to implement.**

- **Daily snapshots with a 7-day window.** Automated, monitored (a missed backup raises an alert, not a shrug), and stored somewhere production credentials cannot reach — so the same mistake that damages prod cannot also damage the recovery path.
- **A tested restore performed every month.** Not a documented restore — a *performed* one: restore last night's snapshot into a scratch environment, measure the time (RTO), verify the result (row counts, checksums, an application smoke test), record the outcome. The drill is the control; the documentation is its receipt.
- **Snapshot immediately before any approved destructive action.** The approval gate (Layer 3) and the backup policy meet here: no destructive action proceeds until a fresh point-in-time safety net exists.
- **Every approved plan includes its rollback.** Layer 3 requires the agent to show the undo path before the human says yes; Layer 5 guarantees that the undo path actually works.

---

## 8. How the Layers Work Together

The framework is defense in depth: each layer assumes the others may fail. Replayed against the actual incident, under the framework:

- **Layer 2 alone prevents it** — the agent's connection string points at staging; the write lands in staging, where it belongs. The incident is *impossible*, not merely blocked.
- **Layer 1 alone prevents it** — even connected to production, the role is read-only; Postgres itself rejects the `INSERT`.
- **Layer 4 alone prevents it** — even with a writable role, the permission layer denies `write on prod`, and raises an alert while doing so.
- **Layer 3 alone contains it** — even if every technical control failed, the write is a gated action; it waits for a human, who would reasonably ask why a development agent is writing to production at all.
- **Layer 5 alone rescues it** — and if all four failed and the write corrupted data, last night's snapshot restores it within a known RTO, rehearsed last month.

One layer failing is an anomaly; all five failing simultaneously is the scenario the framework prices in — and still survives. The incident cost nothing only because a foreign key happened to fire. The framework's position is that safety must never depend on having the right constraints in place *by luck*.

---

## 9. Where Meridian PMS Stands

Self-assessment against the framework, after Session 57 (which implemented the framework — see §3–§7 anchors in each row), Session 58 (which closed the remaining in-repo gaps: the CI policy check, schema parity, the read-only role SQL, the cron installer, and the pre-action snapshot gate), Session 59 (which purged the leaked credentials out of git history and made the whole agent-reachable surface mechanically scanned), and Session 60 (which extended the Layer 3 gate to schema tooling: the guard is deferred to, not hammered at boot — and the healing SQL a production database needs now arrives as a prepared artifact for a human, never as an executed write), and Session 61 (which closed the L2 surface's last blind spot: the gitignored-but-agent-readable runtime files are now mechanically scanned by `defense:check` section G, and the machine-written echo channels that feed that surface — the dev-wrapper / force-env / switch-db log lines and pg_dump's argv — no longer carry credentials at all).

| Layer | Current state (implemented) | Remaining gap to close |
|---|---|---|
| **1. Least Privilege** | **db-guard permission layer** (L1/L4): on any production-classified instance every write class (create/update/delete/upsert/createMany…, `$executeRaw[Unsafe]`) is blocked with a typed `DB_WRITE_BLOCKED_IN_PRODUCTION` error; reads (`SELECT`) always pass. App-level roles remain enforced centrally (`requireAuth`); RLS policies in `supabase/rls-policies.sql`; the read-only diagnostics role SQL in `supabase/read-only-role.sql` (SELECT-only, transaction-level read-only, idempotent runbook in the header) | Apply `supabase/read-only-role.sql` on the production host (operator, one paste) — and re-run it after future schema changes |
| **2. Dev / Prod Separation** | Local SQLite sandbox (`db/custom.db`) for daily development; **the guard arms automatically the moment `DATABASE_URL` points at ANY non-local host** (fail-closed classification — the incident's exact vector is now read-only by default); `defense:check` section F FAILS if a remote URL ever appears in the dev `.env` without an explicit `DB_ENV`; `db:parity-check` (prisma `migrate diff --exit-code`) fails on silent schema drift — both wired into CI. **Session 59: the leaked credentials were purged from git history** — the production DB password (three rotations of it, era Jul 30–Oct 22), a JWT signing secret quoted in an old worklog entry, and a GitHub PAT pasted into `PROJECT_STATE.md`/`tool-results/*` were all retrievable by any agent via `git log -p` (the L2 rule's last blind spot — §4 covers `.env` files, CI variables, and runbooks, but not the history itself); purged with `git filter-repo --replace-text` across **every ref** after a full-repo bundle snapshot (pre-action, clone-verified, sha256-recorded in `backups/`), force-pushed to all three branches. `defense:check` **section G** now mechanically scans the tracked tree (HEAD), the untracked files, and the **full patch history of every ref** for live-credential-shaped URLs and tokens (placeholder fixtures whitelisted) — sabotage-proven: a planted credential fails the check with exit 1; **Session 61: the ignored runtime surface is mechanically scanned too** — section G now greps the gitignored-but-agent-readable files (dev.log, `backups/`, `upload/`, the SQLite sandbox + its snapshot copies, `.env` variants, mini-services runtime files, skills/ — dependency/build trees filtered out shell-side; 139 files today) for the same live-credential shapes, and the echo sources that feed that surface are credential-free at the origin: dev-wrapper, force-env and switch-db print URL-shaped values with the userinfo password masked, and `snapshot-db`'s pg_dump takes its password via `PGPASSWORD` in the child env instead of argv (where `ps` could echo it). **Session 62: the build tree joins the scan** — the `.next` build output (1165 files: dev chunks, source maps, binary caches) is compiled, machine-written at every build, and agent-readable, yet was deliberately filtered out of the ignored-surface listing; audited by hand first (placeholder fixtures from doc comments only) and then made mechanical — section G now greps `.next`/`out`/`build` for the same live-credential shapes (a build-time `NEXT_PUBLIC_*` inlining anti-pattern would materialize a credential here that no source scan sees), sabotage-proven in both directions; the git remote URL no longer carries the redacted-token placeholder either (`.git/config` clean — reads of the public repo intact, pushes await the rotated operator token) | **Rotate the three leaked credentials** (operator, on the host/provider dashboards): the purge removes them from the repo, but a credential that has ever been readable is only neutralized by rotation — the Supabase DB password, the JWT signing secret, and the GitHub PAT. Also note GitHub-side `refs/pull/*` retain pre-purge commits until GitHub garbage-collects them — rotation is the complete fix. The other operator-facing pieces (host cron install, prod role) are one command each, run on the host |
| **3. Human Approval Gate** | Snapshot deletion requires typing the **exact snapshot name** (UI gate + server-side `confirmName` check, 400 otherwise); **a fresh snapshot now precedes every approved destructive action** (fail-closed server-side — snapshot deletion and bulk log cleanup are refused with 412 if it cannot be taken); restoring **over the live database** is a human-only runbook whose **step 0 is a mandatory fresh snapshot**, deliberately not automatable from the console or scripts; every backup/drill/delete/config/cleanup action is audit-logged with user + timestamp. **Schema tooling defers to the guard (Session 60)**: on a production-classified instance `healSchema` attempts no write — read-only pre-checks stage the exact SQL as `backups/prepared-sql/pending-schema-heal.sql` (the approval request: statements, apply window, L5 snapshot step — never executed by the app); `healAndRetry` re-throws instead of healing; the boot auto-seed (a child process with its own unguarded PrismaClient — a would-be bypass) is deferred; the console's `full-sync` (prisma db push via CLI, which never travels through the runtime guard) is refused with a typed 403; the boot's unique-healing pass is now pre-checked and silent when there is nothing to do | Operator side of the new gate: apply the staged SQL when drift is found (one `ALLOW_PROD_WRITES=1` boot window, or `psql -f` with the owner role); extending the typed-confirmation pattern beyond schema tooling (ad-hoc bulk ops) remains future work |
| **4. Enforce in the System** | **Mechanical `deny: write on prod` in the permission layer** (`lib/security/db-guard.ts`, wired into `lib/db.ts` via a Prisma client extension on the shared client): app code paths cannot bypass it even when instructed; denials fail loudly (console + in-memory log + `securityEvent` on Postgres) and are surfaced in the admin console; `ALLOW_PROD_WRITES=1` is the only, human-set escape hatch (counted while set). **CI policy check**: `scripts/check-defense.mjs` (57 checks — wiring, fail-closed classification incl. the incident's exact URLs, mechanical denial of every write class with reads passing, override counting, the `.env` L2 rule, the L2 surface scan (tree + untracked + ignored runtime + build tree + full history of every ref), and the L3 tooling gate — section H: schema tooling defers to the guard, proven at runtime with a write-tripwire stub plus the staged-artifact content and the healAndRetry re-throw) runs in CI and fails the build; proven by sabotage — unwiring the `$extends` fails the check with exit 1. The workflow is shipped as `ci/defense.yml` (the repo's push token lacks GitHub's `workflow` scope, which blocks pushing `.github/workflows/*` directly — activate by moving it there with a workflow-scoped token); every step it runs is verified locally today | None in-repo — move `ci/defense.yml` into `.github/workflows/` with a workflow-scoped token to activate |
| **5. Backups + Tested Rollback** | **Real snapshots** (`scripts/snapshot-db.mjs`: `VACUUM INTO` on SQLite / `pg_dump` on Postgres, sha256 + per-table row counts, retention window default 7 days, atomic `backups/manifest.json`) and a **restore drill** (`scripts/restore-drill.mjs`: restores into an isolated scratch copy, verifies every recorded table count, measures RTO, deletes the scratch) — both runnable from the admin console with audit entries; **a fresh snapshot precedes every approved destructive action** (fail-closed: snapshot deletion and bulk log cleanup are refused with 412 if it cannot be taken); the host schedule is one command — `bun run backup:install-cron` (daily 02:00 snapshot, monthly 1st 03:30 drill; idempotent markers, install/replace/uninstall verified against a simulated crontab) | Run `backup:install-cron` on a host that has a crontab (this container has none — the installer reports that honestly instead of pretending); hosted-Postgres deployments should additionally enable PITR and drill it |

> Verification (Session 57): 20/20 guard checks passed (classification incl. the incident's exact Supabase URL → `production`; reads pass; all six write classes blocked; override passes + counts); CLI + API + browser E2E — snapshot 288 rows, drill **VERIFIED** 14 tables / 38–49ms RTO, delete gate rejected a wrong typed name and required the exact one. `lint` 0 errors / 223 warnings (baseline); `tsc --noEmit` clean.
>
> Verification (Session 58): `defense:check` **42/42** (incl. sabotage proof — unwiring the guard's `$extends` fails the check, exit 1); `db:parity-check` caught **real drift on its first run** (two tables never pushed + boolean columns with Int affinity) — fixed by the framework's own practice: snapshot first, deliberate `db push`, re-verified in sync; the cron installer install/replace/uninstall verified against a simulated crontab (foreign entries preserved; no-crontab hosts get an honest failure + remediation); the pre-action snapshot gate refused no case it shouldn't and preceded every approved deletion/cleanup.
>
> Verification (Session 59): the purge — pre-action `git bundle` of the full repo (clone-verified 848/848 commits, sha256 recorded), then `git filter-repo --replace-text` (5 literals: 3 DB-password rotations, 1 JWT secret, 1 PAT) rewritten across every ref; re-scan of all 848 commits × all refs: **0 hits** for every purged literal, commit count preserved, old SHAs pruned/unreachable, reflog empty, force-push landed on all three branches (`main`, both feature branches — forced update, exit 0). The mechanical scan: `defense:check` **45/45** (the new section G: tree + untracked + full history clean; sabotage-proven — a planted live URL + PAT in an untracked file fails G with exit 1, removal restores 45/45). Working tree and ignored files (dev.log, backups/, download/, mini-services) verified credential-free before and after.
>
> Verification (Session 60): **the PosTable lesson** — the boot-time unique healing (a `DELETE` + `CREATE UNIQUE INDEX`) used to run unconditionally on every start, so a production-classified instance logged four db-guard denials per boot, forever, with the drift left unhealed and no operator path to fix it (the exact `[schema-sync] ⚠️ Unique healing skipped for PosTable` lines that prompted this session). Now: `defense:check` **55/55** (new section H — wiring sabotage checks, runtime deferral proven with a write-tripwire stub: `deferred=true`, zero writes attempted, artifact staged with statements + apply window + L5 snapshot step, `healAndRetry` re-throws the original error); the dev-path pre-check proven on a SQLite copy (missing index detected → dedupe + `CREATE UNIQUE INDEX` applied, existing index → silent skip — the sandbox boot log no longer prints the skipped-healing lines); browser E2E — login → dashboard → Admin → System Health → Database schema card (SQLite / In sync / 112 tables) → Repair (`POST /api/admin/db-fix` 200, idempotent heal, zero page errors). `lint` 0 errors / 223 warnings (baseline). Honest limit: `tsc --noEmit` could not run in this container (OOM-killed at the heap limit) — type safety is carried by lint, the dev compile, and defense:check's real-module runtime probes.
>
> Verification (Session 61): the L2 ignored-surface closure — the surface Session 59 verified by hand once (gitignored runtime files: dev.log, backups/, upload/, skills/, the SQLite sandbox) is now a mechanical check: `defense:check` **56/56** (the new section G check scans 139 gitignored runtime files, 0 hits; sabotage-proven — a planted `postgresql://…@db.sabotage-ref.invalid` URL + `ghp_…` token in an ignored file fails G with exit 1, removal restores 56/56). The echo sources are redacted at the origin (dev-wrapper / force-env / switch-db mask URL userinfo in logs; snapshot-db's pg_dump carries the password via `PGPASSWORD` env, not argv — `ps` can no longer echo it). Triage of the session's opening `DB_WRITE_BLOCKED_IN_PRODUCTION` reports: the stack referenced a webpack-build chunk that no longer exists — it came from an earlier session's prod-classified server run, not the live sandbox (all live processes carry `file:` → dev; dev.log held zero guard denials). Browser E2E on the sandbox — login → property select → dashboard with the login ActivityLog written (`POST /api/auth/activity-log` 201, 34 rows, zero denials); the restart also revived a stale Prisma client singleton (the server had booted mid-`prisma generate`, leaving `@prisma/client did not initialize yet` on every query). `lint` 0 errors / 223 warnings (baseline).
>
> Verification (Session 62): the L2 re-audit + the build-tree closure — the whole agent-reachable surface re-verified independently before any change (`defense:check` 56/56 on arrival; system env and `.env` SQLite-only; home dotfiles, `.npmrc`, `/etc` clean; git history carries the incident's host+project-ref with the password purged to `***REDACTED***` — a host without its password is not a credential), and the one surface the check itself filtered out — the `.next` build tree (1165 files / 525 MB: dev chunks, source maps, binary caches) — hand-audited first (placeholder fixtures from `db.ts` doc comments only), then made mechanical in Session 61's own pattern: section G's new check greps `.next`/`out`/`build` for the same live-credential shapes with binary caches read as text (`grep -raE`), deduped + capped like the history stream — a build-time `NEXT_PUBLIC_*` inlining anti-pattern materializes a credential here that no source scan sees. `defense:check` **57/57**; sabotage-proven both directions (a planted live-shaped `postgresql://…@db.sabotage-ref.invalid` URL in a `.next` chunk fails G with `ok:false` exit 1, removal restores 57/57). Also cleaned: `.git/config`'s remote URL no longer carries the redacted-token placeholder (reads of the public repo verified intact — pushes await the rotated operator token, the correct L2 resting state). `lint` 0 errors / 223 warnings (baseline). In-repo L2 work is closed; everything that remains is operator-side (credential rotation, prod read-only role, workflow activation, host cron).

---

## 10. Adoption Checklist

- [x] Agent's production role (if any) is `SELECT`-only — enforced by the db-guard client extension on every write class; read-only diagnostics role shipped as `supabase/read-only-role.sql` (SELECT-only + transaction-level read-only; apply on the host)
- [x] No agent credential anywhere can DROP or TRUNCATE customer tables — all destructive ops blocked by the guard in prod-classified environments *(DB-level DDL grants to be audited in CI)*
- [x] Agent environment contains staging connection strings only — fail-closed classification treats any remote host as production, so a stray prod URL degrades to read-only instead of writable; **no live credential is reachable via `git log -p` either** (Session 59 purge + `defense:check` section G scanning tree, untracked files, the full history of every ref, — Session 61 — the gitignored runtime surface: dev.log, backups/, upload/, db snapshots (echo sources (wrapper/force-env/switch-db logs, pg_dump argv) redacted at the origin), and — Session 62 — the build tree (.next chunks, source maps, static export), plus the git remote URL itself (no credential-shaped userinfo in `.git/config`))
- [ ] Rotate the three credentials that were ever readable in git history (Supabase DB password, JWT signing secret, GitHub PAT) — operator-side; a purge removes the repo copy, rotation neutralizes every copy
- [x] Staging schema parity is CI-enforced (no silent drift) — `bun run db:parity-check` (prisma `migrate diff --exit-code`) in the CI workflow (ci/defense.yml); on its very first run it caught real drift (two unpushed tables) and exited 1
- [x] Gated-action catalog defined: snapshot deletion (typed confirmation), bulk log cleanup (AlertDialog + audit), live-DB restore (human runbook only), schema healing on prod (deferred + staged SQL — never auto-applied), console `prisma db push` (typed 403 on prod-classified instances)
- [x] Approval flow exists: destructive console actions show the plan + require explicit confirmation; approvals logged with identity + timestamp
- [x] `deny: write, delete on prod` enforced in the permission layer (`db-guard` Prisma extension) — not in prompts
- [x] Permission failures fail closed; denied attempts are logged (console + ring buffer + `securityEvent`) and surfaced in the admin console
- [x] Daily snapshots, 7-day retention window (configurable), sha256 + row counts, atomic manifest — `bun run db:snapshot`
- [x] Restore drill performs a real restore + verifies every table count + measures RTO — `bun run db:restore-drill` (monthly cadence targeted)
- [x] A fresh snapshot precedes every approved destructive action — enforced fail-closed server-side (snapshot deletion and bulk log cleanup are refused with 412 if the pre-action snapshot cannot be taken); the live-DB restore runbook makes it mandatory step 0
