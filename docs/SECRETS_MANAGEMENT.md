# Secrets Management & Credential Protection

Enterprise-grade secret vault for the Meridian PMS / Hospitality ERP.
Covers storage, encryption, rotation, revocation, tenant isolation, auditing,
alerting, testing and emergency response.

---

## 1. Architecture

```
                        ┌──────────────────────────────────────────┐
                        │           Admin Console (UI)             │
                        │  Admin Panel → Secrets                   │
                        │  metadata only — values NEVER displayed  │
                        └───────────────┬──────────────────────────┘
                                        │ HTTPS (admin-only API)
┌───────────────────────────────────────▼───────────────────────────────────┐
│                     /api/admin/secrets*  (Next.js API)                    │
│   requireAuth(['admin']) · tenant scoping · audit logging                 │
└───────────────────────────────────────┬───────────────────────────────────┘
                                        │
┌───────────────────────────────────────▼───────────────────────────────────┐
│                      SecretService (src/lib/secrets)                      │
│  create · list · rotate · revoke · verify · resolve-by-slug               │
│  access control · SecretAccessLog · suspicious-access alerting            │
└──────────┬────────────────────────────────────────────┬───────────────────┘
           │                                            │
           ▼                                            ▼
┌─────────────────────┐                      ┌─────────────────────────────┐
│  Envelope crypto    │                      │  Database (Prisma)          │
│  AES-256-GCM        │                      │  ManagedSecret (metadata)   │
│  unique DEK/ver     │                      │  ManagedSecretVersion       │
│                     │                      │   (ciphertext+wrappedDek)   │
└──────────┬──────────┘                      │  SecretAccessLog (audit)    │
           │ wrap/unwrap DEKs                │  EncryptionKey (registry)   │
           ▼                                 └─────────────────────────────┘
┌──────────────────────────────┐
│  Master key (KEK) provider   │   key material NEVER in the database
│  • local: SECRETS_MASTER_KEY │
│  • aws-kms: KMS key ARN      │
└──────────────────────────────┘
```

### Data model

| Table | Purpose |
|---|---|
| `ManagedSecret` | Metadata: name, slug, integration type, environment, tenant (propertyId, NULL = platform-global), status, current version, expiry, rotation/access timestamps |
| `ManagedSecretVersion` | One row per version: AES-256-GCM `ciphertext`, `iv`, `authTag`, `wrappedDek` (DEK wrapped by KEK), `keyVersion`, `revokedAt` |
| `SecretAccessLog` | Immutable audit: action (create/view/rotate/revoke/delete/access/verify/denied), actor, IP, success, redacted details |
| `EncryptionKey` | Master-key registry: keyVersion, provider, fingerprint/ARN, status (active/retired/compromised) |

### Security properties

- **Envelope encryption**: each secret version gets a fresh 256-bit DEK; the DEK
  is wrapped by the master KEK. Master-key rotation re-wraps DEKs only —
  ciphertext is never touched.
- **AES-256-GCM** authenticated encryption — tampering breaks the auth tag.
- **Separation of key and data**: KEK material lives in AWS KMS (production) or
  the `SECRETS_MASTER_KEY` env var (development) — never in the database.
- **Versioned rotation**: rotating creates v(n+1) and revokes all previous
  versions atomically. Revoked versions are never decrypted again.
- **Revocation & expiry**: revoked/expired secrets throw at resolve time —
  compromised or expired credentials cannot be reused.
- **Tenant isolation**: hotel-scoped secrets (`propertyId`) are only listable /
  decryptable within that property; platform-global secrets require
  platform-level roles. Cross-tenant attempts raise `FORBIDDEN_TENANT`.
- **Never display values**: API responses contain metadata only. The create and
  rotate endpoints accept a value once and never echo it back — not even as a
  one-time reveal.
- **Audit everything**: every operation (including internal service
  consumption via `vault.get`) is written to `SecretAccessLog` + mirrored to
  `ActivityLog`; security-relevant events go to `SecurityEvent`.

---

## 2. Environments

| Environment | Values | Master key | Notes |
|---|---|---|---|
| development | `environment: "development"` | `SECRETS_MASTER_KEY` env (or derived dev fallback) | Local SQLite/Postgres |
| staging | `environment: "staging"` | `SECRETS_MASTER_KEY` env or KMS | Separate DATABASE_URL + separate DB rows |
| production | `environment: "production"` | **AWS KMS** (recommended) | `AWS_KMS_KEY_ARN` + IAM role |

Credentials are separated per environment **by database rows**
(`ManagedSecret.environment`) AND by deployment configuration — staging and
production must never share a `SECRETS_MASTER_KEY`, `JWT_SECRET`,
`ENCRYPTION_KEY`, or `DATABASE_URL`.

### Environment variables (see `.env.example`)

```
JWT_SECRET            ≥32 random chars  — required in production (fail-closed)
ENCRYPTION_KEY        64 hex chars      — AES-256-GCM app-level key (settings/CBMS)
SECRETS_MASTER_KEY    64 hex chars      — vault KEK (local dev / non-AWS deploys)
AWS_KMS_KEY_ARN       KMS key ARN       — production KEK (enables KMS mode)
AWS_REGION            e.g. eu-central-1 — required with the ARN
AWS_SECRETS_MANAGER_PREFIX  optional    — DR mirror of encrypted blobs to AWS SM
```

Generate keys:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # 64 hex
openssl rand -base64 48                                                    # JWT_SECRET
```

---

## 3. AWS setup (production)

### 3.1 KMS key (free-tier friendly: 20,000 requests/month free)

```bash
aws kms create-key \
  --description "Meridian PMS secret-vault KEK" \
  --key-usage ENCRYPT_DECRYPT \
  --origin AWS_KMS \
  --output json | jq -r '.KeyMetadata.Arn'
# Optionally add an alias:
aws kms create-alias --alias-name alias/meridian-vault --target-key-id <key-id>
```

### 3.2 IAM role (NOT permanent access keys)

Attach to the compute role (EC2 instance profile / ECS task role / EKS IRSA /
Render-Vercel equivalent via OIDC). Least-privilege policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "VaultKmsWrapUnwrap",
      "Effect": "Allow",
      "Action": ["kms:Encrypt", "kms:Decrypt"],
      "Resource": "arn:aws:kms:eu-central-1:111122223333:key/<key-id>",
      "Condition": {
        "StringEquals": {
          "kms:EncryptionContext:app": "meridian-pms-vault",
          "kms:EncryptionContext:use": "dek-wrap"
        }
      }
    },
    {
      "Sid": "VaultSecretsManagerMirror",
      "Effect": "Allow",
      "Action": [
        "secretsmanager:CreateSecret",
        "secretsmanager:PutSecretValue",
        "secretsmanager:UpdateSecret",
        "secretsmanager:DeleteSecret",
        "secretsmanager:TagResource"
      ],
      "Resource": "arn:aws:secretsmanager:eu-central-1:111122223333:secret:meridian-pms/vault/*"
    }
  ]
}
```

The SDK credential chain picks the role automatically — **no
`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` in env or code**. If temporary
credentials are unavoidable for local testing, scope them to the statements
above and rotate them immediately after.

### 3.3 Activation

Set on the production deployment:

```
AWS_KMS_KEY_ARN=arn:aws:kms:eu-central-1:111122223333:key/<key-id>
AWS_REGION=eu-central-1
# Optional disaster-recovery mirror (costs $0.40/secret/month after 30-day trial):
AWS_SECRETS_MANAGER_PREFIX=meridian-pms/vault
```

The vault auto-detects the configuration (`isAwsKmsConfigured()`), registers
the key in the `EncryptionKey` registry on first use, and switches wrap/unwrap
to KMS API calls. The KMS **EncryptionContext** binds every wrap to this vault
(`app=meridian-pms-vault, use=dek-wrap`) — blobs wrapped for any other purpose
cannot be decrypted here.

Cost control: KMS unwraps are cached in-memory for 5 minutes
(`UNWRAP_CACHE_TTL_MS`), so steady-state request volume stays far below the
free 20k/month.

### 3.4 Secrets Manager mirror (optional)

When `AWS_SECRETS_MANAGER_PREFIX` is set, every create/rotate also mirrors the
**envelope-encrypted blob** (not plaintext) to AWS Secrets Manager as
`<prefix>/<environment>:<propertyId|global>:<slug>`. AWS never sees secret
values; the mirror is a DR artifact recoverable with KMS + the DB schema.

---

## 4. Rotation runbooks

### 4.1 Rotate an individual credential

1. Admin Panel → **Secrets** → find the row → `Rotate` (circular-arrows icon).
2. Paste the new value → **Rotate Secret**. Creates v(n+1), revokes v(n).
3. Optional: `Verify` (shield icon) with the pasted value to confirm
   `matches: true`.
4. Consumers (`vault.get(slug, …)`) pick up the new version on next call —
   no restart needed.

CLI equivalent:
```bash
curl -X PATCH https://app.example.com/api/admin/secrets/<id> \
  -H "Authorization: Bearer <admin-token>" -H "Content-Type: application/json" \
  -d '{"action":"rotate","secretValue":"<new-value>"}'
```

### 4.2 Rotate the master key (KEK)

Admin Panel → Secrets → **Encryption Keys** → **Rotate** (super-admin only).

1. Registers keyVersion n+1 (KMS: same key ARN, new registry version — or a
   brand-new KMS key if you rotate `AWS_KMS_KEY_ARN` first).
2. Re-wraps every active DEK under the new version (ciphertext untouched).
3. Marks the previous version `retired`.

Local-dev KEK change: set a new `SECRETS_MASTER_KEY` and run the
`rotateMasterKey` flow BEFORE restarting with the old key unavailable…

> ⚠️ **Local KEK rotation caveat**: the local provider derives per-version
> material from `SECRETS_MASTER_KEY`, so changing that env var makes OLD
> wrapped DEKs (v1) undecryptable. For dev simply re-create dev secrets, or
> keep `SECRETS_MASTER_KEY` stable and rotate only in AWS-KMS mode, where the
> KMS Decrypt call in re-wrap uses the SAME key ARN across versions.

### 4.3 Revoke a master key version (compromise containment)

Only possible when zero active secret versions still reference it (rotate
those first, or accept the loss):

```bash
curl -X POST https://app.example.com/api/admin/secrets/keys \
  -H "Authorization: Bearer <super-admin-token>" -H "Content-Type: application/json" \
  -d '{"action":"revoke","keyVersion":2}'
```

Marked `compromised` → unwrap is refused forever → secrets wrapped with it are
cryptographically dead.

---

## 5. EMERGENCY CREDENTIAL ROTATION procedure

Use when any credential is suspected leaked (git exposure, phishing, alert).

### 5.1 If a SUPER-ADMIN PASSWORD leaked

The historical committed break-glass credential (`superadmin@meridian.com`)
must be treated as compromised — it was in git history.

1. Generate a new password: `openssl rand -base64 18`.
2. Store it in your secret manager (AWS SM / bitwarden / 1Password).
3. Apply it:
   ```bash
   SUPERADMIN_EMAIL=superadmin@meridian.com \
   SUPERADMIN_PASSWORD='<new-password>' \
   node db/create-superadmin.mjs
   ```
   (Non-interactive: it prints a one-time generated password if
   `SUPERADMIN_PASSWORD` is unset; interactive: it prompts.)
4. Invalidate sessions: revoke refresh tokens for that user
   (`/api/auth/users` → logout-all-devices) — access tokens expire in 15 min.

### 5.2 If `JWT_SECRET` leaked

1. Generate new: `openssl rand -base64 48`.
2. Update the env var on the deployment (Render/Vercel/Docker env).
3. Restart. All access tokens become invalid immediately (signed with the old
   secret); refresh tokens are opaque DB rows and remain valid — revoke them
   for affected users via logout-all-devices if needed.
4. Check `SecurityEvent` for `invalid_token` spikes and
   `privilege_escalation_attempt` entries during the exposure window.

### 5.3 If `ENCRYPTION_KEY` leaked

1. Generate a new key.
2. Decrypt-and-re-encrypt every `SystemSetting` sensitive value and CBMS
   credentials (they use `enc:v1:` format with `ENCRYPTION_KEY`).
3. For zero-downtime: deploy with both keys via a migration script that
   re-encrypts rows lazily (decrypt with old, encrypt with new, mark done).

### 5.4 If `SECRETS_MASTER_KEY` / KMS key leaked

1. **AWS**: disable/rotate the KMS key (KMS → Customer managed keys → rotate —
   AWS keeps the old backing key for existing ciphertexts, new wraps use the
   new backing key), then run master-key rotation in the console to re-wrap
   every DEK. Finally mark the old key version `compromised`.
2. **Local env KEK**: set a new `SECRETS_MASTER_KEY`, restart, re-create or
   re-rotate every vault secret (old wrapped DEKs are undecryptable by design).
3. Rotate the VALUES of every secret that was wrapped under the leaked KEK
   (defense in depth — KEK compromise should be assumed to expose DEKs).

### 5.5 If an integration credential leaked

Rotate it in the third-party system FIRST (their side invalidates the old
value), then rotate the vault entry (§4.1), then check
`SecretAccessLog` for the affected slug to scope the exposure.

---

## 6. Monitoring & alerting

- Every access is audited (`SecretAccessLog`): actor, IP, action, success.
- **Suspicious access detection**: ≥5 failed/denied secret operations by one
  actor within 10 minutes → `SecurityEvent` type `suspicious_secret_access`
  (level `critical`) — visible in Admin Panel → Security / System Logs.
  Alert on this event type in your ops channel.
- Master-key events (`master_key_rotated`, `master_key_revoked`,
  `secret_hard_deleted`) are always `critical` SecurityEvents.
- Log hygiene: `maskSecret`, `redactSensitive`, and `sanitizeErrorMessage`
  strip credentials from logs and error responses. Never log raw values —
  use `secureLog` from `@/lib/secrets/masking` when in doubt.

---

## 7. GitHub security

1. **Native secret scanning** (repo Settings → Code security):
   - Enable **Secret scanning** (free on public repos).
   - Enable **Push protection** — blocks pushes containing detected secrets.
2. **CI gitleaks job**: `.github/workflows/secret-scan.yml` scans every push/PR
   (full-history checkout). Non-blocking on historical known-safe files.
   The workflow template (`docs/github/secret-scan.workflow.yml`) also runs the
   **api-route-auth-guard** job (`bun scripts/check-api-auth.ts`) — every
   `/api/**` route must call an auth primitive or be on the justified public
   allowlist, so an unauthenticated route like the old `/api/audit-trail` gap
   can never merge silently again.
3. **Local pre-push check**: `bun run security:scan` (or `--deep` to include
   build output) — grep-based credential-pattern scan **+ the route auth
   guard** (fails on any new unauthenticated API route).
4. **.gitignore** covers: `.env*` (except `.env.example`), `*.pem`, `*.key`,
   `*.p12/*.pfx`, `service-account*.json`, `*-credentials.json`, `gcp-*.json`,
   `id_rsa*`, `db/.dev-jwt-secret`, `*.kdbx`, `secrets-export*.json`.
5. **History exposure** (known incidents, see audit):
   - `dev.db`/`prisma/dev.db` were committed historically (bcrypt hashes
     inside) — rotate any account whose hash predates removal commit `b0226b6`,
     or purge history with `git filter-repo` + force-push.
   - The production super-admin password was committed in plaintext
     (removed now) — §5.1 applies.

---

## 8. Testing

```bash
bun run test:security        # unit + integration + HTTP boundary (server-aware)
bun run security:scan        # credential-pattern scan + API route auth guard
bun run security:scan --deep # + .next/static client bundles
```

The suite (`tests/security/`) verifies:
- envelope-encryption roundtrip, tamper detection, DEK uniqueness
- master-key rotation preserves decryption; registry status transitions
- value rotation invalidates old versions; revocation & expiry refuse reuse
- tenant isolation (list scoping + `FORBIDDEN_TENANT` on cross-tenant reads)
- response hygiene (no value/ciphertext/DEK fields anywhere in payloads)
- log masking & error sanitization
- frontend source contains none of the configured secret values; the vault
  library is never imported from client components
- HTTP boundary: 401 unauthenticated, 403 non-admin, sanitized error shapes

CI should run `bun run test:security` + `bun run security:scan` on every PR.

---

## 9. Deployment checklist

- [ ] `JWT_SECRET`, `ENCRYPTION_KEY`, `SECRETS_MASTER_KEY` (or KMS ARN+region)
      set on the deployment — generated randomly, stored in the platform's
      secret store
- [ ] Database migration `20261114100000_secret_management_vault` applied
      (`prisma migrate deploy`) — SQLite dev uses runtime self-healing
- [ ] First-run: open Admin Panel → Secrets → Encryption Keys — key v1
      auto-registers; confirm provider (`aws-kms` in production)
- [ ] GitHub secret scanning + push protection enabled
- [ ] CI gitleaks workflow active
- [ ] Alert routing for `suspicious_secret_access` SecurityEvents
- [ ] Run `bun run test:security` against the deployed environment once
- [ ] Rotate the historical break-glass super-admin credential (§5.1)
- [ ] Migrate legacy plaintext credentials (run `bunx tsx
      scripts/backfill-webhook-secrets.ts` once to encrypt existing webhook
      signing secrets at rest; SMTP/CBMS already `enc:v1:` via SystemSetting)
- [ ] Set `APP_ORIGIN` on every production deployment (password-reset links
      fail closed without it)

## 10. Recovery

- **Vault DB row lost**: re-create the secret entry (re-enter value from the
  upstream provider's console). If the AWS SM mirror is enabled, the
  envelope-encrypted blob is recoverable via `secretsmanager:GetSecretValue`
  + KMS decrypt (same IAM role).
- **Master key registry empty**: `getActiveKeyRow()` mints the next version on
  first use; secrets wrapped under the previous KEK must be re-entered (or
  re-wrapped if the KEK material is unchanged in KMS mode).
- **Whole-database restore**: point-in-time restore, then rotate every secret
  whose value could have been read during the incident window (§4.1 in bulk).
