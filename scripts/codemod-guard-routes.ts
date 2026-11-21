/**
 * Codemod v2 — wrap EVERY route handler under resilience-catalog module
 * prefixes with withModuleResilience (microservice fault isolation).
 *
 * Handles all handler shapes in this codebase:
 *   export async function GET(request: NextRequest) {
 *   export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 *   export async function PATCH(
 *     request: NextRequest,
 *     { params }: { params: Promise<{ id: string }> }
 *   ) {
 *   export async function GET(request: NextRequest, context: RouteContext) {
 *
 * Transformation (function declarations hoist, so the const wrapper sits above):
 *   export const GET = withModuleResilience(GETHandler)
 *
 *   async function GETHandler(request: NextRequest) {
 *
 * Skips:
 *   · files already guarded (withModuleResilience / withApiCatch)
 *   · absolute recovery paths (auth/login, auth/refresh) — zero added deps
 *   · platform/recovery dirs (system, health, ping, seed, db-setup, debug…)
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'

const API_ROOT = 'src/app/api'

/** module key → dirs under src/app/api (walked recursively) */
const MODULE_DIRS: Record<string, string[]> = {
  dashboard: ['dashboard'],
  'front-desk': [
    'front-desk', 'reservations', 'folio', 'check-in', 'guest-ledger',
    'waitlist', 'departures', 'room-moves', 'wake-up-calls', 'guest-documents',
  ],
  rooms: ['rooms', 'room-types', 'room-rate-posting', 'room-rate-posts'],
  operations: ['operations', 'cashier-shift', 'calendar'],
  pos: ['pos', 'outlets', 'banquet-orders', 'events'],
  housekeeping: ['housekeeping', 'lost-found'],
  crm: ['guests', 'loyalty', 'campaigns', 'guest-categories', 'companies', 'support-tickets'],
  hr: [
    'employees', 'attendance', 'payroll', 'leave', 'overtime', 'departments',
    'salary-structures', 'recruitment', 'training', 'performance', 'grievances',
    'disciplinary-actions', 'shift-exchange', 'schedules', 'employee-documents',
    'tds-deductions',
  ],
  staff: ['staff'],
  accounting: [
    'accounting', 'accounts', 'invoices', 'budget', 'trial-balance', 'cash-flow',
    'reconciliation', 'periods', 'fixed-assets', 'bank-accounts', 'profit-centers',
    'cost-centers', 'cost-allocations', 'audit-trail', 'tax-returns', 'vendors',
    'revenue', 'nepal-compliance', 'reports',
  ],
  inventory: ['inventory', 'requisitions'],
  maintenance: ['work-orders', 'assets'],
  'channel-manager': ['channels', 'channel-bookings', 'webhooks'],
  revenue: ['rate-plans', 'competitors'],
  admin: ['admin', 'settings', 'config', 'properties', 'drive'],
  auth: ['auth', 'security-events'],
  notifications: ['notifications'],
}

/** Absolute recovery paths — never wrapped (must have zero added deps) */
const RECOVERY_FILES = new Set([
  'auth/login/route.ts',
  'auth/refresh/route.ts',
])

const IMPORT = "import { withModuleResilience } from '@/lib/resilience/guard'"
const HANDLER_RE = /^export async function (GET|POST|PATCH|PUT|DELETE|HEAD|OPTIONS)\(/gm

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = join(dir, entry)
    let st
    try {
      st = statSync(full)
    } catch {
      continue
    }
    if (st.isDirectory()) walk(full, out)
    else if (entry === 'route.ts') out.push(full)
  }
  return out
}

let guarded = 0
let skippedDone = 0
let skippedRecovery = 0
let noMatch: string[] = []

for (const [key, dirs] of Object.entries(MODULE_DIRS)) {
  for (const dir of dirs) {
    const files = walk(join(API_ROOT, dir))
    for (const file of files) {
      const rel = file.replace(`${API_ROOT}/`, '')
      if (RECOVERY_FILES.has(rel)) {
        skippedRecovery++
        continue
      }
      let src = readFileSync(file, 'utf8')
      if (src.includes('withModuleResilience') || src.includes('withApiCatch')) {
        skippedDone++
        continue
      }
      const before = src
      src = src.replace(HANDLER_RE, (_m, verb: string) =>
        `export const ${verb} = withModuleResilience(${verb}Handler)\n\nasync function ${verb}Handler(`)
      if (src === before) {
        noMatch.push(`${key}: ${rel}`)
        continue
      }
      // insert import after the last import line
      const lines = src.split('\n')
      let lastImport = -1
      for (let i = 0; i < lines.length; i++) {
        if (/^import /.test(lines[i])) lastImport = i
      }
      if (lastImport === -1) lines.unshift(IMPORT)
      else lines.splice(lastImport + 1, 0, IMPORT)
      writeFileSync(file, lines.join('\n'))
      guarded++
      console.log(`guarded [${key}] ${rel}`)
    }
  }
}

console.log(`\n${guarded} files wrapped · ${skippedDone} already guarded · ${skippedRecovery} recovery paths skipped`)
if (noMatch.length) {
  console.log(`\nNO HANDLER MATCH in ${noMatch.length} files (inspect manually):`)
  for (const f of noMatch) console.log(`  ${f}`)
}
