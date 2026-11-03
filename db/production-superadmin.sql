-- ═══════════════════════════════════════════════════════════════════════════
-- CREATE SUPER ADMIN ON PRODUCTION (Supabase Postgres)
-- ═══════════════════════════════════════════════════════════════════════════
-- Purpose : Adds the break-glass super admin to the PRODUCTION database
--           (Render deployment → Supabase Postgres). The account already has
--           permanent bypass powers in the deployed code (SUPER_ADMIN_EMAILS).
-- Where   : Supabase Studio → SQL Editor → New query → paste → Run
--
-- Login   : superadmin@meridian.com / Neo@Super2025!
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
  'superadmin@meridian.com',
  '$2b$12$NfzhkmcVv3ZOu.HO/POWa.kLnBsQYmQgV60bZikjfLOFeakJkkK8G',  -- bcrypt("Neo@Super2025!", cost 12)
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
