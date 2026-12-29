-- ─── SECRET MANAGEMENT (Enterprise Credential Vault) ─────────────────────
-- Envelope-encrypted credential storage with versioning, rotation,
-- revocation, expiry and a full access audit trail.
-- Key material NEVER lives in these tables: the master key (KEK) comes from
-- AWS KMS (production) or the SECRETS_MASTER_KEY env var (local dev).

-- CreateTable
CREATE TABLE "ManagedSecret" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "integrationType" TEXT NOT NULL,
    "environment" TEXT NOT NULL DEFAULT 'development',
    "propertyId" TEXT,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "lastRotatedAt" TIMESTAMP(3),
    "lastAccessedAt" TIMESTAMP(3),
    "accessCount" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ManagedSecret_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ManagedSecretVersion" (
    "id" TEXT NOT NULL,
    "secretId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "wrappedDek" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "authTag" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ManagedSecretVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecretAccessLog" (
    "id" TEXT NOT NULL,
    "secretId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorId" TEXT,
    "actorEmail" TEXT,
    "actorRole" TEXT,
    "actorIp" TEXT,
    "userAgent" TEXT,
    "propertyId" TEXT,
    "success" BOOLEAN NOT NULL DEFAULT true,
    "details" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecretAccessLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EncryptionKey" (
    "id" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'local',
    "masterKeyRef" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "activatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,

    CONSTRAINT "EncryptionKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ManagedSecret_propertyId_idx" ON "ManagedSecret"("propertyId");
CREATE INDEX "ManagedSecret_environment_idx" ON "ManagedSecret"("environment");
CREATE INDEX "ManagedSecret_status_idx" ON "ManagedSecret"("status");
CREATE INDEX "ManagedSecret_integrationType_idx" ON "ManagedSecret"("integrationType");
CREATE INDEX "ManagedSecretVersion_secretId_idx" ON "ManagedSecretVersion"("secretId");
CREATE INDEX "ManagedSecretVersion_keyVersion_idx" ON "ManagedSecretVersion"("keyVersion");
CREATE INDEX "SecretAccessLog_secretId_createdAt_idx" ON "SecretAccessLog"("secretId", "createdAt");
CREATE INDEX "SecretAccessLog_actorEmail_success_createdAt_idx" ON "SecretAccessLog"("actorEmail", "success", "createdAt");
CREATE INDEX "SecretAccessLog_createdAt_idx" ON "SecretAccessLog"("createdAt");
CREATE INDEX "EncryptionKey_status_idx" ON "EncryptionKey"("status");

-- CreateIndex (uniques)
CREATE UNIQUE INDEX "ManagedSecret_slug_environment_propertyId_key" ON "ManagedSecret"("slug", "environment", "propertyId");
CREATE UNIQUE INDEX "ManagedSecretVersion_secretId_version_key" ON "ManagedSecretVersion"("secretId", "version");
CREATE UNIQUE INDEX "EncryptionKey_keyVersion_key" ON "EncryptionKey"("keyVersion");

-- AddForeignKey
ALTER TABLE "ManagedSecretVersion" ADD CONSTRAINT "ManagedSecretVersion_secretId_fkey" FOREIGN KEY ("secretId") REFERENCES "ManagedSecret"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecretAccessLog" ADD CONSTRAINT "SecretAccessLog_secretId_fkey" FOREIGN KEY ("secretId") REFERENCES "ManagedSecret"("id") ON DELETE CASCADE ON UPDATE CASCADE;
