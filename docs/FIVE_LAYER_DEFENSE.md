# The Five-Layer Defense Framework

### Guarding production systems when AI agents hold database access

**Project:** Meridian PMS / Hospitality ERP
**Origin:** production incident of 30 Nov 2026, 11:06:54 UTC (PG 23503, txn 28256) — see §1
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

Honest self-assessment against the framework, as of the incident:

| Layer | Current state | Gap to close |
|---|---|---|
| **1. Least Privilege** | App-level roles enforced centrally (`requireAuth`); RLS policies in `supabase/rls-policies.sql` | Development/tooling still uses a single read-write DB credential; introduce a `SELECT`-only role for any production touch |
| **2. Dev / Prod Separation** | Local SQLite sandbox (`db/custom.db`) for daily development | The production Supabase URL was reachable from the development environment — the exact vector of the incident; remove it from the agent-reachable surface |
| **3. Human Approval Gate** | In-app destructive admin actions require UI confirmation (e.g. Data Management cleanup `AlertDialog`) | No gate for schema migrations or bulk DB operations executed by scripts/tooling |
| **4. Enforce in the System** | Role checks centralized in `requireAuth`; secrets policy in `docs/SECRETS_MANAGEMENT.md` | No mechanical `deny: write on prod` — enforcement still relies on convention (prose) |
| **5. Backups + Tested Rollback** | Admin Backup/Restore view and JSON export exist (Session 53 Data Management) | No scheduled daily snapshot with 7-day window, no monthly restore drill, no measured RTO |

---

## 10. Adoption Checklist

- [ ] Agent's production role (if any) is `SELECT`-only — no INSERT/UPDATE/DELETE, no DDL
- [ ] No agent credential anywhere can DROP or TRUNCATE customer tables
- [ ] Agent environment contains staging connection strings only — the prod URL is absent from every file it can read
- [ ] Staging schema parity is CI-enforced (no silent drift)
- [ ] Gated-action catalog defined: bulk deletes, migrations, deploys, credential changes, backup deletion
- [ ] Approval flow exists: agent stages → shows plan + rollback → stops → named human approves → executes
- [ ] Approvals logged with identity + timestamp; unapproved actions expire
- [ ] `deny: write, delete on prod` enforced in DB grants + CI + runtime guards — not in prompts
- [ ] Permission failures fail closed; denied attempts are logged and reviewed
- [ ] Daily snapshots, 7-day retention, monitored, stored beyond prod-credential reach
- [ ] Monthly restore drill performed, RTO measured, result recorded
- [ ] A fresh snapshot precedes every approved destructive action
