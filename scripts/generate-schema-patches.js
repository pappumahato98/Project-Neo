#!/usr/bin/env node
/**
 * generate-schema-patches.js — Regenerates src/lib/schema-patches.json
 * from prisma/schema.prisma.
 *
 * WHY THIS EXISTS:
 *   src/instrumentation.ts runs a self-healing schema sync on every server
 *   start (creates missing tables, adds missing columns) using the column
 *   list in src/lib/schema-patches.json. If schema.prisma gains fields and
 *   this file is NOT regenerated, the deployed database never receives the
 *   new columns → runtime PostgreSQL error 42703 "column X does not exist"
 *   (exactly what happened with PosOrder.orderType / PosOrder.guestName).
 *
 * RUN THIS AFTER EVERY prisma/schema.prisma CHANGE:
 *   node scripts/generate-schema-patches.js        (or: bun run db:schema-patches)
 *
 * Output format: [tableName, columnName, pgType, sqliteType][]
 *   - id columns are skipped (the sync builder adds "id" TEXT PRIMARY KEY itself)
 *   - relation fields are skipped (only scalar types are emitted)
 *   - @default(...) values become SQL DEFAULT clauses
 *   - @updatedAt fields get DEFAULT CURRENT_TIMESTAMP (matches Prisma behaviour
 *     closely enough for the safety-net sync)
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const SCHEMA_PATH = path.join(ROOT, 'prisma', 'schema.prisma')
// Optional argv[2]: write to an alternate path (used by check-schema-parity.mjs
// to validate the committed file's freshness without mutating the repo).
const OUT_PATH = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(ROOT, 'src', 'lib', 'schema-patches.json')

// ── Scalar type mapping: Prisma → [PostgreSQL, SQLite] ──────────────────
const TYPE_MAP = {
  String: ['TEXT', 'TEXT'],
  Int: ['INTEGER', 'INTEGER'],
  Float: ['DOUBLE PRECISION', 'REAL'],
  Boolean: ['BOOLEAN', 'INTEGER'],
  DateTime: ['TIMESTAMP(3)', 'DATETIME'],
  Json: ['JSONB', 'TEXT'],
}

function parseDefault(attrs) {
  // Extract @default(...) argument — allows ONE level of nested parens,
  // e.g. @default(now()), @default(cuid()), @default(dbgenerated(...))
  const m = attrs.match(/@default\(((?:[^()]|\([^()]*\))*)\)/)
  if (!m) return null
  const arg = m[1].trim()

  if (arg === 'now()') return { kind: 'now' }
  if (arg === 'true') return { kind: 'bool', value: true }
  if (arg === 'false') return { kind: 'bool', value: false }
  if (arg === 'cuid()' || arg === 'uuid()' || arg === 'autoincrement()' || arg.startsWith('dbgenerated')) {
    return null // client-side generated — no DB-level default
  }
  if (/^".*"$/.test(arg) || /^'.*'$/.test(arg)) {
    return { kind: 'string', value: arg.slice(1, -1) }
  }
  if (/^-?\d+(\.\d+)?$/.test(arg)) {
    return { kind: 'number', value: arg }
  }
  return null // unknown default expression — omit (safe)
}

function defaultClauses(d) {
  if (!d) return [null, null]
  switch (d.kind) {
    case 'now':
      return [' DEFAULT CURRENT_TIMESTAMP', ' DEFAULT CURRENT_TIMESTAMP']
    case 'bool':
      return d.value
        ? [' DEFAULT TRUE', ' DEFAULT 1']
        : [' DEFAULT FALSE', ' DEFAULT 0']
    case 'string': {
      const esc = d.value.replace(/'/g, "''")
      return [` DEFAULT '${esc}'`, ` DEFAULT '${esc}'`]
    }
    case 'number':
      return [` DEFAULT ${d.value}`, ` DEFAULT ${d.value}`]
    default:
      return [null, null]
  }
}

function main() {
  if (!fs.existsSync(SCHEMA_PATH)) {
    console.error('[gen-schema-patches] prisma/schema.prisma not found')
    process.exit(1)
  }

  const schema = fs.readFileSync(SCHEMA_PATH, 'utf8')
  const lines = schema.split('\n')

  const patches = []
  let model = null
  let modelCount = 0
  let fieldCount = 0

  for (const line of lines) {
    const modelMatch = line.match(/^model\s+([A-Za-z_]\w*)\s*\{/)
    if (modelMatch) {
      model = modelMatch[1]
      modelCount++
      continue
    }
    if (model && /^\}/.test(line)) {
      model = null
      continue
    }
    if (!model) continue
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('@@') || trimmed.startsWith('//')) continue

    // Field line:  name Type?  @attrs...  // comment
    const fieldMatch = trimmed.match(/^([a-zA-Z_]\w*)\s+([A-Za-z_]\w*)(\?)?\s*(.*)$/)
    if (!fieldMatch) continue
    const [, name, type, , restRaw] = fieldMatch

    if (!TYPE_MAP[type]) continue // relation field or unsupported type → skip
    if (restRaw.includes('@id')) continue // id columns are added by the sync builder

    // Strip trailing // comment (attributes in this schema never contain "//")
    const attrs = restRaw.split('//')[0]

    const [pgBase, sqliteBase] = TYPE_MAP[type]

    // @updatedAt fields behave like createdAt in the safety-net sync
    let d = parseDefault(attrs)
    if (!d && attrs.includes('@updatedAt')) d = { kind: 'now' }
    const [pgDef, sqliteDef] = defaultClauses(d)

    patches.push([model, name, pgBase + (pgDef || ''), sqliteBase + (sqliteDef || '')])
    fieldCount++
  }

  // Serialize in the exact format instrumentation.ts expects:
  // single-line JSON array, entries joined with ", " (matches the original file style)
  const json = '[' + patches.map(e => JSON.stringify(e)).join(', ') + ']'
  fs.writeFileSync(OUT_PATH, json)

  const prevSize = fs.statSync(OUT_PATH).size
  console.log(`[gen-schema-patches] ✅ Wrote ${OUT_PATH}`)
  console.log(`[gen-schema-patches]    ${modelCount} models, ${fieldCount} columns, ${prevSize} bytes`)
  console.log(`[gen-schema-patches]    Commit this file together with prisma/schema.prisma changes!`)
}

main()
