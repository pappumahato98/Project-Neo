#!/usr/bin/env node
/**
 * fix-schema.js — Adds known-missing columns to the SQLite database.
 *
 * This is a SAFETY NET that runs BEFORE the Next.js app starts.
 * It uses direct SQL (ALTER TABLE ADD COLUMN) which is fast and reliable.
 * For SQLite, we use the `better-sqlite3`-compatible approach via
 * Prisma's $executeRaw when available, or skip gracefully.
 *
 * Usage: node scripts/fix-schema.js
 * Called from: the "start" script in package.json
 *
 * Note: With SQLite + `prisma db push`, schema drift is handled
 * automatically. This script is kept as a safety net only.
 */

const { execSync } = require('child_process')
const fs = require('fs')
const path = require('path')

// Known columns that may be missing from older schema versions
// [table, column, type, defaultValue]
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
  ['JournalEntry', 'postedAt', 'DATETIME', null],
  ['JournalEntryLine', 'subAccountId', 'TEXT', null],
  ['JournalEntryLine', 'ledgerFolio', 'TEXT', null],
  ['JournalEntryLine', 'narration', 'TEXT', null],
  ['JournalEntryLine', 'remarks', 'TEXT', null],
  ['PosOrder', 'voidedAt', 'DATETIME', null],
  ['PosOrder', 'voidedBy', 'TEXT', null],
  ['PosOrder', 'voidReason', 'TEXT', null],
]

function main() {
  const dbUrl = process.env.DATABASE_URL
  if (!dbUrl) {
    console.log('[fix-schema] DATABASE_URL not set, skipping')
    return
  }

  // Only handle SQLite URLs
  if (!dbUrl.startsWith('file:')) {
    console.log('[fix-schema] Not a SQLite database, skipping (prisma db push handles schema sync)')
    return
  }

  // Resolve the SQLite file path
  // file:/absolute/path.db or file:relative/path.db or file:./path.db
  let dbPath = dbUrl.replace(/^file:/, '')
  if (!path.isAbsolute(dbPath)) {
    dbPath = path.resolve(process.cwd(), dbPath)
  }

  if (!fs.existsSync(dbPath)) {
    console.log('[fix-schema] SQLite file not found, skipping (prisma db push will create it)')
    return
  }

  console.log(`[fix-schema] Checking SQLite database at ${dbPath}`)

  // Use better-sqlite3 if available, otherwise skip gracefully
  let Database
  try {
    Database = require('better-sqlite3')
  } catch {
    console.log('[fix-schema] better-sqlite3 not available, skipping (prisma db push handles schema sync)')
    return
  }

  try {
    const db = new Database(dbPath)
    let added = 0
    let skipped = 0
    let errors = 0

    for (const [table, col, type, defaultVal] of KNOWN_COLUMNS) {
      try {
        // Check if table exists
        const tableCheck = db.prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
        ).get(table)
        if (!tableCheck) {
          console.log(`[fix-schema] Table ${table} not found, skipping ${col}`)
          skipped++
          continue
        }

        // Check if column already exists (PRAGMA table_info)
        const columns = db.pragma(`table_info("${table}")`)
        const exists = columns.some(c => c.name === col)
        if (exists) {
          skipped++
          continue
        }

        // Add missing column
        const defaultClause = defaultVal ? ` DEFAULT ${defaultVal}` : ''
        db.exec(`ALTER TABLE "${table}" ADD COLUMN "${col}" ${type}${defaultClause}`)
        console.log(`[fix-schema] Added ${table}.${col}`)
        added++
      } catch (e) {
        console.error(`[fix-schema] Error adding ${table}.${col}: ${e.message}`)
        errors++
      }
    }

    db.close()
    console.log(`[fix-schema] Done: ${added} added, ${skipped} skipped, ${errors} errors`)
  } catch (e) {
    console.error(`[fix-schema] Database error: ${e.message}`)
  }
}

main()
