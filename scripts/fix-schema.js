#!/usr/bin/env node
/**
 * fix-schema.js — Adds known-missing columns to the production database.
 *
 * This is a SAFETY NET that runs BEFORE the Next.js app starts.
 * It uses direct SQL (ALTER TABLE ADD COLUMN) which is fast and reliable.
 *
 * Usage: node scripts/fix-schema.js
 * Called from: the "start" script in package.json
 */

const { Client } = require('pg')

const KNOWN_COLUMNS = [
  ['JournalEntry', 'fiscalYear', 'TEXT', null],
  ['JournalEntry', 'voucherType', 'TEXT', null],
  ['JournalEntry', 'voucherNo', 'TEXT', null],
  ['JournalEntry', 'narration', 'TEXT', null],
  ['JournalEntry', 'attachments', 'TEXT', null],
  ['JournalEntry', 'status', 'TEXT', "'draft'"],
  ['JournalEntry', 'sourceModule', 'TEXT', null],
  ['JournalEntry', 'sourceId', 'TEXT', null],
  ['JournalEntry', 'createdBy', 'TEXT', null],
  ['JournalEntry', 'postedBy', 'TEXT', null],
  ['JournalEntry', 'postedAt', 'TIMESTAMP(3)', null],
  ['JournalEntryLine', 'subAccountId', 'TEXT', null],
  ['JournalEntryLine', 'ledgerFolio', 'TEXT', null],
  ['JournalEntryLine', 'narration', 'TEXT', null],
  ['JournalEntryLine', 'remarks', 'TEXT', null],
  ['PosOrder', 'voidedAt', 'TIMESTAMP(3)', null],
  ['PosOrder', 'voidedBy', 'TEXT', null],
  ['PosOrder', 'voidReason', 'TEXT', null],
]

async function main() {
  const dbUrl = process.env.DATABASE_URL
  if (!dbUrl) {
    console.log('[fix-schema] DATABASE_URL not set, skipping')
    return
  }

  const client = new Client({ connectionString: dbUrl })
  try {
    await client.connect()
    console.log('[fix-schema] Connected to database')

    let added = 0
    let skipped = 0
    let errors = 0

    for (const [table, col, type, defaultVal] of KNOWN_COLUMNS) {
      try {
        // Check if column already exists
        const res = await client.query(
          `SELECT column_name FROM information_schema.columns
           WHERE table_name = $1 AND table_schema = 'public' AND column_name = $2`,
          [table, col]
        )
        if (res.rows.length > 0) {
          skipped++
          continue
        }

        // Check if table exists
        const tableRes = await client.query(
          `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = $1`,
          [table]
        )
        if (tableRes.length === 0) {
          console.log(`[fix-schema] Table ${table} not found, skipping ${col}`)
          skipped++
          continue
        }

        // Add missing column
        const defaultClause = defaultVal ? ` DEFAULT ${defaultVal}` : ''
        await client.query(`ALTER TABLE "${table}" ADD COLUMN "${col}" ${type}${defaultClause}`)
        console.log(`[fix-schema] Added ${table}.${col}`)
        added++
      } catch (e) {
        console.error(`[fix-schema] Error adding ${table}.${col}: ${e.message}`)
        errors++
      }
    }

    console.log(`[fix-schema] Done: ${added} added, ${skipped} skipped, ${errors} errors`)
  } catch (e) {
    console.error(`[fix-schema] Connection error: ${e.message}`)
  } finally {
    await client.end().catch(() => {})
  }
}

main().catch(() => process.exit(0))
