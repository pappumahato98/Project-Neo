/**
 * One-shot codemod: wrap the exported route handlers of every module's
 * primary API route with the resilience guard (microservice isolation).
 *
 *   export async function GET(request: NextRequest) {
 * becomes
 *   export const GET = withModuleResilience(GETHandler)
 *
 *   async function GETHandler(request: NextRequest) {
 *
 * (function declarations hoist, so the const wrapper can sit above).
 * Adds the guard import after the last existing import.
 */
import { readFileSync, writeFileSync } from 'fs'

const FILES = [
  'src/app/api/dashboard/route.ts',
  'src/app/api/front-desk/dashboard/route.ts',
  'src/app/api/rooms/route.ts',
  'src/app/api/operations/route.ts',
  'src/app/api/pos/route.ts',
  'src/app/api/housekeeping/route.ts',
  'src/app/api/guests/route.ts',
  'src/app/api/employees/route.ts',
  'src/app/api/staff/dashboard/route.ts',
  'src/app/api/accounting/route.ts',
  'src/app/api/inventory/route.ts',
  'src/app/api/work-orders/route.ts',
  'src/app/api/rate-plans/route.ts',
  'src/app/api/channels/route.ts',
  'src/app/api/notifications/route.ts',
]

const IMPORT = "import { withModuleResilience } from '@/lib/resilience/guard'"
const HANDLER_RE = /^export async function (GET|POST|PATCH|PUT|DELETE)\((request|req): NextRequest\) \{$/gm

let changed = 0
for (const file of FILES) {
  let src = readFileSync(file, 'utf8')
  if (src.includes('withModuleResilience')) {
    console.log(`skip (already guarded): ${file}`)
    continue
  }
  const before = src
  src = src.replace(HANDLER_RE, (_m, verb: string, param: string) =>
    `export const ${verb} = withModuleResilience(${verb}Handler)\n\nasync function ${verb}Handler(${param}: NextRequest) {`)
  if (src === before) {
    console.log(`WARN no handlers matched: ${file}`)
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
  console.log(`guarded: ${file}`)
  changed++
}
console.log(`\n${changed}/${FILES.length} files wrapped`)
