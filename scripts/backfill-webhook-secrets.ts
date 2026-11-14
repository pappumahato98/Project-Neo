/**
 * One-time backfill: encrypt legacy plaintext WebhookSubscription.secret rows
 * at rest (AES-256-GCM via ENCRYPTION_KEY).
 *
 * Safe to re-run — idempotent (skips rows already prefixed with enc:v1:).
 * Delivery code decrypts transparently, so no downtime.
 *
 * Usage: bunx tsx scripts/backfill-webhook-secrets.ts   (or: node --experimental-strip-types)
 */

import { PrismaClient } from '@prisma/client'

const PREFIX = 'enc:v1:'

async function main() {
  const prisma = new PrismaClient()
  let encrypted = 0
  let skipped = 0
  try {
    const rows = await prisma.webhookSubscription.findMany({
      select: { id: true, secret: true },
    })
    for (const row of rows) {
      if (row.secret.startsWith(PREFIX)) {
        skipped++
        continue
      }
      // Encrypt via the shared lib by inlining the same algorithm — the lib
      // import path (@/lib/...) is only resolvable inside the Next build, so
      // we replicate the exact format enc:v1:<iv>:<ct>:<tag> here.
      const keyHex = process.env.ENCRYPTION_KEY
      if (!keyHex || !/^[0-9a-f]{64}$/.test(keyHex)) {
        throw new Error('ENCRYPTION_KEY must be set (64 hex chars) — load .env first')
      }
      const { createCipheriv, randomBytes } = await import('crypto')
      const key = Buffer.from(keyHex, 'hex')
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
      const ct = Buffer.concat([cipher.update(row.secret, 'utf8'), cipher.final()])
      const tag = cipher.getAuthTag()
      const encValue = `enc:v1:${iv.toString('hex')}:${ct.toString('hex')}:${tag.toString('hex')}`
      await prisma.webhookSubscription.update({
        where: { id: row.id },
        data: { secret: encValue },
      })
      encrypted++
    }
    console.log(`[backfill] webhook secrets → encrypted: ${encrypted}, already-encrypted (skipped): ${skipped}, total: ${rows.length}`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((err) => {
  console.error('[backfill] FAILED:', err instanceof Error ? err.message : err)
  process.exit(1)
})
