-- ═══════════════════════════════════════════════════════════════════════════
-- CREATE SUPER ADMIN ON PRODUCTION (Supabase Postgres)
-- ═══════════════════════════════════════════════════════════════════════════
-- Purpose : Adds the break-glass super admin to the PRODUCTION database
--           (Render deployment → Supabase Postgres). The account already has
--           permanent bypass powers in the deployed code (SUPER_ADMIN_EMAILS).
-- Where   : Supabase Studio → SQL Editor → New query → paste → Run
--
-- SECURITY: The password is NO LONGER stored in this file (it was committed to
--           git historically — treat every value used before 2026-11 as
--           COMPROMISED and generate a fresh one, see the runbook in
--           docs/SECRETS_MANAGEMENT.md → "Emergency credential rotation").
--
-- HOW TO USE:
--   1. Generate a strong password and its bcrypt hash:
--        node -e "const b=require('bcryptjs');const p=require('crypto').randomBytes(18).toString('base64url');console.log('PASSWORD:',p);console.log('HASH:',b.hashSync(p,12))"
--   2. Store the password in your secret manager (AWS Secrets Manager /
--      bitwarden / 1Password) — NEVER in this file or in chat/logs.
--   3. Substitute :superadmin_email and :superadmin_hash below and run.
--
-- Safe to re-run (upsert — updates password if the row already exists).
-- ═══════════════════════════════════════════════════════════════════════════

INSERT INTO "AuthUser" (
  "id",
  "email",
  "passwordHash",
  "firstName",
  "lastName",
  "role",
  "department",
  "position",
  "active",
  "failedLoginAttempts",
  "lastPasswordChangedAt",
  "createdAt",
  "updatedAt"
) VALUES (
  'superadmin-001',
  :'superadmin_email',
  :'superadmin_hash',
  'Super',
  'Administrator',
  'admin',
  'Management',
  'System Owner',
  true,
  0,
  NOW(),
  NOW(),
  NOW()
)
ON CONFLICT ("email") DO UPDATE SET
  "passwordHash"        = EXCLUDED."passwordHash",
  "active"              = true,
  "failedLoginAttempts" = 0,
  "lockedUntil"         = NULL,
  "lastPasswordChangedAt" = NOW(),
  "updatedAt"           = NOW();

-- Verify (should return 1 row):
-- SELECT "email", "role", "active" FROM "AuthUser" WHERE "email" = 'superadmin@meridian.com';
