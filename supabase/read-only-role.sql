-- ═══════════════════════════════════════════════════════════════════════════
-- Five-Layer Defense — Layer 1: the read-only diagnostics role.
-- (docs/FIVE_LAYER_DEFENSE.md §2, §3 — least privilege)
--
-- WHY THIS EXISTS
--   On Nov 30 2026 an agent's routine SystemSetting upsert reached the
--   PRODUCTION Supabase database and was stopped only by a coincidentally
--   firing foreign key (worklog Session 54). The in-app permission layer
--   (src/lib/security/db-guard.ts) now denies every write class on any
--   production-classified connection — but a determined or deceived client
--   with a writable connection string could still go around the app. This
--   role is the defense BEHIND that one: humans (and anything they let touch
--   production out-of-app) connect with SELECT-only credentials, so the
--   database itself rejects the write no matter what the client says.
--
-- WHAT THIS CREATES
--   role:  meridian_readonly   — SELECT on everything in schema public,
--                               read-only at the TRANSACTION level too.
--
-- RUNBOOK (operator, ~2 minutes)
--   1. Connect to the PRODUCTION database as a privileged role:
--        Supabase SQL Editor, or:  psql "$DATABASE_DIRECT_URL"
--   2. SET THE PASSWORD below (once, then rotate via the same ALTER).
--        Generate one:  openssl rand -base64 24
--   3. Run this whole file. It is idempotent — safe to re-run.
--   4. Verify (Layer 5 spirit — trust nothing until demonstrated):
--        SELECT count(*) FROM "Property";                     -- works
--        INSERT INTO "SystemSetting" VALUES (…);              -- ERROR 2512
--                                                             -- read-only SQL
--                                                             -- transaction
--   5. Hand out the connection string ONLY for out-of-app diagnostics:
--        postgresql://meridian_readonly:<password>@…:5432/postgres
--      Never to the application, never to agents, never in a dev .env
--      (that is the Nov 30 incident's exact vector — see
--      scripts/check-defense.mjs section F, which FAILS if a remote URL
--      appears in the dev .env without an explicit DB_ENV).
--
-- MAINTENANCE
--   • New tables created AFTER this role was granted are covered by the
--     ALTER DEFAULT PRIVILEGES statement below.
--   • Re-run this file after any doubt (idempotent).
--   • Rotate: ALTER ROLE meridian_readonly PASSWORD '…new…';
--   • Revoke access entirely: DROP ROLE meridian_readonly; (after revoking
--     its grants, or use REASSIGN OWNED / DROP OWNED first).
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. The role (idempotent create; LOGIN so a human can connect with it)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meridian_readonly') THEN
    CREATE ROLE meridian_readonly LOGIN
      PASSWORD 'CHANGE-ME-before-running-see-runbook-step-2'
      CONNECTION LIMIT 5;
  END IF;
END
$$;

-- 2. Read access only: connect, see the schema, SELECT every table.
GRANT CONNECT ON DATABASE postgres TO meridian_readonly;
GRANT USAGE ON SCHEMA public TO meridian_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO meridian_readonly;

-- 3. Future tables too (grants made by the schema owner — postgres).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT ON TABLES TO meridian_readonly;

-- 4. Belt and braces: this role can never write, even if someone grants it
--    write privileges later — every transaction is forced read-only by the
--    server (errors with: 2512 cannot execute INSERT in a read-only
--    transaction). Applies to ALL schemas, current and future.
ALTER ROLE meridian_readonly SET default_transaction_read_only = on;

-- 5. Explicitly NOT granted (listed so a reviewer can see the intent):
--    INSERT / UPDATE / DELETE / TRUNCATE / REFERENCES / TRIGGER on tables
--    CREATE on schema, EXECUTE on functions — nothing is granted except
--    SELECT. On hosted Postgres, also keep the platform's RLS policies
--    (supabase/rls-policies.sql) enforced for the API-facing roles.

-- 6. Rotate the password (commented — see runbook step 2):
-- ALTER ROLE meridian_readonly PASSWORD '<generated>';
