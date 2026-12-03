#!/usr/bin/env bun
/**
 * Five-Layer Defense — L4: the CI policy check. (docs/FIVE_LAYER_DEFENSE.md §5)
 *
 * "The guard is enforced in the system, not in prompts" — this script makes
 * that claim *mechanically checkable*: it fails (exit 1) if the guard is
 * unwired, weakened, or if the incident's exact configuration re-appears.
 * Wired into CI (.github/workflows/defense.yml) and runnable locally:
 *
 *   bun run defense:check
 *
 * Checks
 *   A. Wiring      — lib/db.ts imports AND applies the db-guard extension on
 *                    the shared client (a removed/commented $extends FAILS)
 *   B. Surface     — db-guard.ts exports the classification, the typed error,
 *                    the extension and the status API
 *   C. Classify    — fail-closed environment classification, incl. the Nov 30
 *                    incident's exact Supabase URLs → production; local
 *                    Postgres → staging; file: → dev; unknown → production
 *   D. Deny        — the REAL extension module, loaded with a
 *                    production-classified URL, rejects every write class
 *                    (create/createMany/update/updateMany/upsert/delete/
 *                    deleteMany/createManyAndReturn/$executeRaw/
 *                    $executeRawUnsafe) and passes reads
 *   E. Override    — ALLOW_PROD_WRITES=1 (Layer 3, human-set) passes + counts;
 *                    unset → denied again
 *   F. L2 env      — the dev .env never carries a remote (non-local) database
 *                    URL unless DB_ENV says so explicitly — the incident's
 *                    exact vector (a stray prod URL in a dev .env)
 *   G. L2 surface   — no live-credential-shaped URL or token (ghp_/github_pat_/
 *                    AKIA/sk-/xox-, or a non-placeholder password in URL
 *                    userinfo on a non-local host) anywhere in the agent's
 *                    reach: the tracked tree, untracked files, the GITIGNORED
 *                    runtime surface (dev.log, backups/, upload/, the SQLite
 *                    sandbox, .env variants — machine-written and just as
 *                    readable), the BUILD tree (.next chunks, source maps,
 *                    static-export output — compiled, machine-written, and
 *                    readable; a build-time inlining anti-pattern writes
 *                    here what no source scan sees), or the FULL history of
 *                    every ref (§4: "not in .env files it can read, not in CI
 *                    variables it can echo, not in runbooks it can follow"
 *                    — and not in `git log -p`)
 *   H. L3 tooling   — schema tooling DEFERS to the guard instead of
 *                    hammering it: on a production-classified process
 *                    healSchema returns {deferred:true} with NO write
 *                    attempted and stages the prepared-SQL artifact for
 *                    the operator path (never executed); healAndRetry
 *                    re-throws instead of healing; the boot sync gates on
 *                    prodWritesDenied; the db-fix console's prisma db push
 *                    (full-sync) is refused on prod-classified instances
 *
 * Requires bun (imports the real TypeScript module). Prints
 * `__DEFENSE_RESULT__ <json>` as the final line (parsed by CI humans too).
 */
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

const ROOT = process.cwd()
const GUARD_PATH = path.join(ROOT, 'src/lib/security/db-guard.ts')
const DB_PATH = path.join(ROOT, 'src/lib/db.ts')

// The Nov 30 incident's exact URLs (worklog Session 54 / docs §1)
const INCIDENT_POOLER_URL = 'postgresql://postgres.XXXX:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres'
const INCIDENT_DIRECT_URL = 'postgresql://postgres.XXXX:pw@db.xxxxxyyyyzzzz.supabase.co:5432/postgres'

const results = []
function check(section, label, ok, detail) {
  results.push({ section, label, ok, detail: detail || '' })
  console.log(`${ok ? '  [PASS]' : '  [FAIL]'} ${label}${detail ? ` — ${detail}` : ''}`)
}

// ─── A. Wiring: lib/db.ts must apply the guard on the shared client ──────

console.log('\nA. Guard wiring (lib/db.ts)')
{
  const src = fs.readFileSync(DB_PATH, 'utf8')
  check('A', 'imports createDbGuardExtension from the db-guard module',
    /import\s*\{[^}]*createDbGuardExtension[^}]*\}\s*from\s*['"]@\/lib\/security\/db-guard['"]/.test(src))
  check('A', 'applies it on the shared client via $extends(createDbGuardExtension())',
    /\$extends\(\s*createDbGuardExtension\(\)\s*\)/.test(src),
    'a removed or commented-out $extends FAILS — this is the check that fails the deploy')
}

// ─── B. Surface: db-guard.ts must exist with its public API ─────────────

console.log('\nB. Guard surface (lib/security/db-guard.ts)')
{
  const src = fs.readFileSync(GUARD_PATH, 'utf8')
  check('B', 'file exists', fs.existsSync(GUARD_PATH))
  check('B', 'exports classifyDbEnvironment', /export function classifyDbEnvironment/.test(src))
  check('B', 'exports the typed DbWriteBlockedError (code DB_WRITE_BLOCKED_IN_PRODUCTION)',
    /export class DbWriteBlockedError/.test(src) && /DB_WRITE_BLOCKED_IN_PRODUCTION/.test(src))
  check('B', 'exports createDbGuardExtension', /export function createDbGuardExtension/.test(src))
  check('B', 'exports getDbGuardStatus', /export function getDbGuardStatus/.test(src))
}

// ─── C–E. Load the REAL module with a production-classified URL ─────────
// The module classifies at import time, so the incident's URL must be in
// the environment BEFORE the dynamic import.

process.env.DATABASE_URL = INCIDENT_POOLER_URL
process.env.DB_ENV = 'production'

console.log('\nC. Fail-closed classification (classifyDbEnvironment)')
let guard
try {
  guard = await import('../src/lib/security/db-guard.ts')
  check('C', 'real TypeScript module imports under bun', true)
} catch (err) {
  check('C', 'real TypeScript module imports under bun', false, String(err?.message || err).slice(0, 200))
}
if (guard) {
  const cases = [
    // [url, expected, why]
    ['file:/app/db/custom.db', 'dev', 'SQLite file is the dev sandbox'],
    ['file:./db/custom.db', 'dev', 'relative SQLite path is dev'],
    ['postgresql://postgres:pw@localhost:5432/postgres', 'staging', 'localhost Postgres is staging'],
    ['postgresql://postgres:pw@127.0.0.1:5432/postgres', 'staging', 'loopback Postgres is staging'],
    ['postgresql://postgres:pw@[::1]:5432/postgres', 'staging', 'IPv6 loopback is staging'],
    ['postgresql://u:p@staging.localhost:5432/db', 'staging', '*.localhost is local'],
    [INCIDENT_POOLER_URL, 'production', 'the incident’s pooled Supabase URL'],
    [INCIDENT_DIRECT_URL, 'production', 'the incident’s direct Supabase URL'],
    ['postgresql://u:p@db.example.com:5432/postgres', 'production', 'ANY other remote host'],
    ['mysql://u:p@db.example.com/db', 'production', 'unknown scheme → fail closed'],
    ['not a url at all', 'production', 'unparseable → fail closed'],
  ]
  const savedDbEnv = process.env.DB_ENV
  delete process.env.DB_ENV
  for (const [url, expected, why] of cases) {
    const got = guard.classifyDbEnvironment(url)
    check('C', `${why} → ${expected}`, got === expected, `got ${got} for ${url.slice(0, 48)}…`)
  }
  // Explicit DB_ENV always wins (a deliberate, human-set classification)
  check('C', 'DB_ENV=staging overrides the incident URL → staging',
    guard.classifyDbEnvironment(INCIDENT_POOLER_URL) === 'production' && // sanity: unset → prod
    (() => { process.env.DB_ENV = 'staging'; const g = guard.classifyDbEnvironment(INCIDENT_POOLER_URL); process.env.DB_ENV = savedDbEnv; return g })() === 'staging')
  process.env.DB_ENV = savedDbEnv // restore 'production' for the deny probes
}

// ─── D. Mechanical deny: every write class blocked, reads pass ──────────

console.log('\nD. Mechanical deny (the real extension, production-classified)')
if (guard) {
  const ext = guard.createDbGuardExtension().query
  const call = (operation) =>
    ext.$allModels.$allOperations({
      model: 'SystemSetting', // the exact model from the Nov 30 incident
      operation,
      args: {},
      query: async () => 'READ_OK',
    })

  // Silence the guard's loud console.error during probes — the denial COUNT
  // (asserted below) is the proof; the noise is asserted in the API tests.
  const origErr = console.error
  console.error = () => {}

  let denials = 0
  for (const op of ['create', 'createMany', 'createManyAndReturn', 'update',
    'updateMany', 'upsert', 'delete', 'deleteMany']) {
    try {
      await call(op)
      check('D', `${op} blocked in production`, false, 'the write PASSED — guard not enforced!')
    } catch (err) {
      const typed = err instanceof Error && err.name === 'DbWriteBlockedError' &&
        err.code === 'DB_WRITE_BLOCKED_IN_PRODUCTION'
      check('D', `${op} blocked with the typed error`, !!typed, String(err?.message || err).slice(0, 80))
      if (typed) denials++
    }
  }
  for (const raw of ['$executeRaw', '$executeRawUnsafe']) {
    try {
      await ext[raw]({ args: [], query: async () => 'RAW_OK' })
      check('D', `${raw} blocked in production`, false, 'the raw write PASSED — guard not enforced!')
    } catch (err) {
      check('D', `${raw} blocked with the typed error`,
        err?.name === 'DbWriteBlockedError' && err?.code === 'DB_WRITE_BLOCKED_IN_PRODUCTION',
        String(err?.message || err).slice(0, 80))
      if (err?.name === 'DbWriteBlockedError') denials++
    }
  }
  for (const op of ['findUnique', 'findMany', 'findFirst', 'count', 'aggregate']) {
    const r = await call(op).catch((e) => `THREW ${e?.name}`)
    check('D', `read ${op} passes (SELECT-only, least privilege)`, r === 'READ_OK', String(r).slice(0, 60))
  }
  console.error = origErr // restore the loud denial channel

  const status = guard.getDbGuardStatus()
  check('D', 'status: production / denied / armed',
    status.environment === 'production' && status.writeMode === 'denied' && status.guardArmed === true)
  check('D', 'denials were counted + recorded (fail LOUD, not silent)',
    status.deniedAttempts >= denials && denials >= 10 && status.lastDenialAt !== null &&
    status.recentDenials.length > 0, `${status.deniedAttempts} counted, ring buffer ${status.recentDenials.length}`)

  // ── E. The Layer 3 escape hatch: ALLOW_PROD_WRITES=1 (human-set) ──
  console.log('\nE. Layer 3 escape hatch (ALLOW_PROD_WRITES=1)')
  process.env.ALLOW_PROD_WRITES = '1'
  const overrideWrite = await call('upsert').catch(() => 'THREW')
  const s1 = guard.getDbGuardStatus()
  delete process.env.ALLOW_PROD_WRITES
  const deniedAgain = await call('upsert').then(() => 'PASSED').catch((e) => e?.name)
  const s2 = guard.getDbGuardStatus()
  check('E', 'override lets the same upsert pass (human-approved window)',
    overrideWrite === 'READ_OK')
  check('E', 'override is counted + announced (writeMode=override)', s1.writeMode === 'override' && s1.overrideWriteCount > 0,
    `${s1.overrideWriteCount} override write(s) counted`)
  check('E', 'removing the flag re-arms the guard immediately',
    deniedAgain === 'DbWriteBlockedError' && s2.writeMode === 'denied' && s2.guardArmed === true)
}

// ─── F. L2: the dev .env must not carry a remote database URL ───────────

console.log('\nF. Layer 2 — dev/prod separation (.env)')
{
  const envPath = path.join(ROOT, '.env')
  if (!fs.existsSync(envPath)) {
    check('F', 'no .env present (CI/hosted env carries config via real env vars)', true)
  } else {
    const env = {}
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
      if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '')
    }
    const url = env.DATABASE_URL || ''
    if (!url) {
      check('F', '.env has no DATABASE_URL (proxy mode or unset)', true)
    } else {
      let host = ''
      try { host = new URL(url).hostname } catch { host = 'unparseable' }
      const isLocal = ['localhost', '127.0.0.1', '::1'].includes(host) || host.endsWith('.localhost')
      const explicit = ['production', 'staging'].includes(String(env.DB_ENV || '').toLowerCase())
      if (url.startsWith('file:')) {
        check('F', 'dev .env points at the local SQLite sandbox', true, url.replace(/\/\/.*@/, ''))
      } else if (isLocal || explicit) {
        check('F', 'dev .env database is local (staging) or DB_ENV is explicit', true, host || '(unknown host)')
      } else {
        // The Nov 30 incident, exactly: a remote production URL sitting in a
        // dev .env, classified only by the guard. L2 says it must not be HERE.
        check('F', 'dev .env must NOT carry a remote database URL (the incident’s exact vector)', false,
          `DATABASE_URL → ${host}; the guard would classify it read-only, but the URL does not belong in the dev env — ` +
          `remove it, or set DB_ENV=production/staging deliberately for a deploy config`)
      }
    }
    let gitignored = true
    try {
      execSync('git check-ignore .env', { cwd: ROOT, stdio: 'ignore' })
    } catch {
      gitignored = false
    }
    check('F', '.env is gitignored (no credentials in git)', gitignored,
      gitignored ? '' : 'add .env to .gitignore — it contains credentials')
  }
}

// ─── G. L2: live credentials in the agent-reachable surface ──────────────
//
// Layer 2 (§4): the production connection string never appears in the
// agent's environment — "not in .env files it can read, not in CI variables
// it can echo, not in runbooks it can follow" — and not in the git history
// it can `git log -p`. Section F guards the dev .env; this section guards
// the REST of the surface mechanically: a live-credential-shaped URL (a
// non-placeholder password in userinfo, on a non-local host — localhost
// credentials are staging-internal) or a real-shaped token anywhere in the
// tracked tree (HEAD), the untracked (non-ignored) files, the GITIGNORED
// runtime surface, or any ref's full patch history fails the build. Placeholder
// fixtures (pw, password, pass,
// p4ss, [pw], <password>, …, change-me…, ***REDACTED***) stay readable.

console.log('\nG. Layer 2 — live credentials in the agent-reachable surface (tree + ignored runtime + build tree + history)')
{
  const PLACEHOLDER_PW = new Set(['p', 'pw', 'pass', 'p4ss', 'password', 'placeholder',
    'secret', 'xxx', 'xxxx', '...', '…', '<password>', '[password]', '<pw>', '[pw]',
    '***', '****', '*****', '***REDACTED***', 'REDACTED', 'your-password', 'example'])
  const isPlaceholderPw = (v) => PLACEHOLDER_PW.has(v) ||
    /^(change-me|your-|<|\[|\$|\.\.\.)/.test(v) || v.length <= 3
  const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', 'host', 'db.host.com', 'redis-host'])

  const findLiveCredentials = (text) => {
    const found = []
    // credential-bearing URLs: scheme://user:password@host
    for (const m of text.matchAll(/(postgres(?:ql)?|rediss?|mysql|amqp|mongodb(?:\+srv)?):\/\/([^:@\s"'\/]+):([^@\s"'\/]+)@([^:\/\s"'()\/]+)/g)) {
      const [, scheme, user, pw, host] = m
      if (LOCAL_HOSTS.has(host) || host.endsWith('.localhost')) continue // staging-internal
      if (isPlaceholderPw(pw)) continue
      found.push(`${scheme}://${user.slice(0, 10)}:…@${host}`)
    }
    // token shapes: GitHub PATs, AWS key ids, sk-/xox- API keys
    for (const m of text.matchAll(/\b(ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|AKIA[A-Z0-9]{16}|sk-[A-Za-z0-9]{24,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g)) {
      const tok = m[1]
      if (/^ghp_[xX]+$/.test(tok)) continue // the all-x placeholder fixture
      if (tok === 'AKIAIOSFODNN7EXAMPLE') continue // the AWS docs placeholder
      if (/^(sk-|xox[baprs]-)(xxx|your|example)/.test(tok)) continue
      found.push(`token ${tok.slice(0, 4)}… (${tok.length} chars)`)
    }
    return found
  }

  // grep-compatible prefilter (POSIX ERE — works with git grep -E and grep -E
  // alike, no quotes in the class so it survives single-quoted shell args).
  // The precise placeholder filtering happens in JS above; a 4 MB cap on the
  // history candidate stream keeps the buffer bounded (placeholders dominate).
  const CANDIDATE_PAT = '(postgres(ql)?|rediss?|mysql|amqp|mongodb(\\+srv)?)://[^:@/[:space:]]+:[^@/[:space:]]+@' +
    '|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|AKIA[A-Z0-9]{16}' +
    '|sk-[A-Za-z0-9]{24,}|xox[baprs]-[A-Za-z0-9-]{10,}'
  const sh = (cmd) => {
    try {
      return execSync(cmd, { cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    } catch {
      return '' // grep exits 1 on no matches — that is the CLEAN case
    }
  }

  const headFindings = findLiveCredentials(sh(`git grep -I -E '${CANDIDATE_PAT}' HEAD`))
  check('G', 'no live-credential URLs or tokens in the tracked tree (HEAD)',
    headFindings.length === 0, headFindings.slice(0, 3).join('; '))

  const untracked = sh('git ls-files --others --exclude-standard').trim().split('\n').filter(Boolean)
  const untrackedFindings = []
  for (const f of untracked.slice(0, 500)) {
    try {
      if (fs.statSync(path.join(ROOT, f)).size < 2_000_000) {
        untrackedFindings.push(...findLiveCredentials(fs.readFileSync(path.join(ROOT, f), 'utf8')))
      }
    } catch { /* unreadable files cannot leak by being read */ }
  }
  check('G', 'no live credentials in untracked (non-ignored) files',
    untrackedFindings.length === 0,
    `${untracked.length} file(s) scanned${untrackedFindings.length ? `; ${untrackedFindings.slice(0, 3).join('; ')}` : ''}`)

  // The GITIGNORED runtime surface: dev.log, backups/ (snapshots + prepared
  // SQL), upload/, the SQLite sandbox and its snapshot copies, .env variants,
  // mini-services runtime files, skills/, tool artifacts… Git ignores them;
  // the agent reads them just the same — and this surface is MACHINE-WRITTEN
  // (the dev wrapper echoes DATABASE_URL into dev.log; the snapshot vault
  // copies the database into backups/), so one misconfigured boot is enough
  // to write a credential into a file no other check looks at. Session 59
  // verified this surface credential-free once, by hand; this check keeps
  // it that way mechanically. Dependency/build trees are not the credential
  // surface and are filtered out shell-side — which also keeps the listing
  // small (a raw listing is ~4 MB and flirts with execSync's 8 MB buffer).
  const ignoredFiles = sh(
    "git ls-files --others --ignored --exclude-standard | " +
      "grep -vE '(^|/)(node_modules|\\.next|\\.turbo|\\.vercel|coverage|out|build)(/|$)' || true",
  ).trim().split('\n').filter(Boolean)
  const ignoredFindings = []
  let ignoredScanned = 0
  let ignoredBig = 0
  for (const f of ignoredFiles.slice(0, 1000)) {
    try {
      if (fs.statSync(path.join(ROOT, f)).size > 25 * 1024 * 1024) { ignoredBig++; continue }
      ignoredScanned++
      // utf8 reading also covers binary runtime artifacts (SQLite
      // snapshots): ASCII URL/token runs survive the lossy decode intact.
      ignoredFindings.push(...findLiveCredentials(fs.readFileSync(path.join(ROOT, f), 'utf8')))
    } catch { /* unreadable files cannot leak by being read */ }
  }
  check('G', 'no live credentials in gitignored runtime files (dev.log, backups/, upload/, db snapshots…)',
    ignoredFindings.length === 0,
    `${ignoredScanned} ignored file(s) scanned` +
      (ignoredBig ? `, ${ignoredBig} skipped (>25MB)` : '') +
      (ignoredFiles.length > 1000 ? `, ${ignoredFiles.length - 1000} beyond the 1000-file cap unscanned` : '') +
      (ignoredFindings.length ? `; ${ignoredFindings.slice(0, 3).join('; ')}` : ''))

  // The BUILD tree: .next dev/prod chunks, source maps, static-export output.
  // Compiled artifacts are machine-written at every build and agent-readable
  // just the same — and they can carry what the source scan never sees: a
  // build-time inlining anti-pattern (e.g. a NEXT_PUBLIC_* var that carries a
  // credential into the client bundle) materializes here, post-compile. The
  // ignored-surface listing above deliberately filters build trees out (they
  // are derived, and enormous); this check closes that blind spot directly.
  // Session 62 audited the tree by hand first (1165 files — placeholder
  // fixtures from doc comments only); this keeps it that way mechanically.
  // Binary cache blobs are read as text (-a) so ASCII credential runs inside
  // them are matched too; the candidate stream is deduped + capped like the
  // history scan. Fresh checkouts without a build pass trivially (nothing
  // built = nothing to leak).
  const buildDirs = ['.next', 'out', 'build']
    .filter((d) => { try { return fs.statSync(path.join(ROOT, d)).isDirectory() } catch { return false } })
  let buildFindings = []
  if (buildDirs.length > 0) {
    buildFindings = findLiveCredentials(sh(
      `(grep -raE '${CANDIDATE_PAT}' ${buildDirs.join(' ')} 2>/dev/null || true) | sort -u | head -c 4000000`))
  }
  check('G', 'no live credentials in the build tree (.next chunks, source maps, static export — machine-written, agent-readable)',
    buildFindings.length === 0,
    buildDirs.length === 0 ? 'no build tree present yet (nothing built to scan)'
      : `${buildDirs.join(', ')} scanned${buildFindings.length ? `; ${buildFindings.slice(0, 3).join('; ')}` : ''}`)

  const histFindings = findLiveCredentials(
    sh(`git log --all -p --format= | grep -E '${CANDIDATE_PAT}' | sort -u | head -c 4000000`))
  check('G', 'no live credentials anywhere in git history (all refs, full patch stream)',
    histFindings.length === 0, histFindings.slice(0, 3).join('; '))
}

// ─── H. L3: schema tooling defers to the guard (prepared-SQL path) ───────
//
// The PosTable lesson (Session 60): the boot-time unique healing (a DELETE
// + CREATE UNIQUE INDEX) used to run UNCONDITIONALLY on every start — on
// a production-classified instance that meant 4 db-guard denials per boot,
// forever, with the drift left unhealed and no operator path to fix it.
// L3 for tooling means: prepare, then stop. This section proves both the
// wiring and the runtime behavior — with sabotage-proof string checks.

console.log('\nH. Layer 3 — schema tooling defers to the guard (prepared-SQL operator path)')
{
  const INSTR_PATH = path.join(ROOT, 'src/instrumentation-node.ts')
  const HEAL_PATH = path.join(ROOT, 'src/lib/schema-heal.ts')
  const DBFIX_PATH = path.join(ROOT, 'src/app/api/admin/db-fix/route.ts')
  const instr = fs.readFileSync(INSTR_PATH, 'utf8')
  const healSrc = fs.readFileSync(HEAL_PATH, 'utf8')
  const dbfix = fs.readFileSync(DBFIX_PATH, 'utf8')

  // Wiring — the gate must live in the files that issue write-shaped SQL.
  check('H', 'instrumentation gates the boot sync + auto-seed on prodWritesDenied',
    /prodWritesDenied/.test(instr) && /auto-seed DEFERRED/.test(instr),
    'a removed gate returns to denial-noise boots — this is the check that fails the deploy')
  check('H', 'healSchema returns deferred + stages the prepared artifact (no doomed writes)',
    /writePreparedHealSql/.test(healSrc) && /deferred: true/.test(healSrc) && /prodWritesDenied/.test(healSrc))
  check('H', 'healAndRetry re-throws instead of healing when the guard denies',
    /DEFERRED — production-classified/.test(healSrc) && /if \(prodWritesDenied\(\)\) \{/.test(healSrc))
  check('H', 'cleanMigrationBookkeeping skips its DELETE when the guard denies',
    /if \(prodWritesDenied\(\)\) return 0/.test(healSrc))
  check('H', 'db-fix full-sync (prisma db push, CLI — bypasses the runtime guard) is refused on prod',
    /SCHEMA_SYNC_BLOCKED_IN_PRODUCTION/.test(dbfix) && /prodWritesDenied/.test(dbfix))

  // Runtime — the REAL module on a production-classified process (env set
  // in section C; ALLOW_PROD_WRITES was unset at the end of section E).
  let heal
  try {
    heal = await import('../src/lib/schema-heal.ts')
    check('H', 'real schema-heal module imports under bun', true)
  } catch (err) {
    check('H', 'real schema-heal module imports under bun', false, String(err?.message || err).slice(0, 200))
  }
  if (heal) {
    // Stub client: reads fail (cold wake), writes are a tripwire — the
    // deferred path must return BEFORE any write is attempted.
    let rawWriteAttempted = false
    const stubDb = {
      $queryRawUnsafe: async () => { throw new Error('simulated cold-wake: reads unavailable') },
      $executeRawUnsafe: async () => { rawWriteAttempted = true; throw new Error('MUST NOT WRITE') },
    }
    const res = await heal.healSchema({ db: stubDb, log: false, full: true })
    check('H', 'healSchema returns deferred=true on a production-classified process',
      res?.deferred === true)
    check('H', 'healSchema attempts NO write when deferred (the guard is not hammered)',
      rawWriteAttempted === false)

    // The prepared artifact — the operator's approval request — must carry
    // the healing SQL, the apply window, and the L5 snapshot step.
    const artifact = path.join(ROOT, 'backups', 'prepared-sql', 'pending-schema-heal.sql')
    let artifactOk = false
    let artifactWhy = 'artifact not written'
    try {
      const content = fs.readFileSync(artifact, 'utf8')
      artifactOk = content.includes('PREPARED, NOT EXECUTED') &&
        content.includes('PosTable_outletId_number_key') &&
        content.includes('ALLOW_PROD_WRITES=1') &&
        content.includes('pg_dump')
      if (!artifactOk) artifactWhy = 'artifact missing required sections'
    } catch { /* readFileSync failure → artifactWhy stays */ }
    check('H', 'the prepared-SQL artifact is staged (statements + apply window + L5 snapshot step)',
      artifactOk, artifactOk ? '' : artifactWhy)
    try { fs.rmSync(artifact, { force: true }) } catch { /* best-effort cleanup */ }

    // healAndRetry must re-throw the ORIGINAL error — no doomed heal, no
    // pointless retry (the retry would fail identically).
    const originalErr = new Error('column "PosTable.number" does not exist')
    let rethrown = null
    try {
      await heal.healAndRetry(() => Promise.reject(originalErr), ['PosTable'])
    } catch (e) { rethrown = e }
    check('H', 'healAndRetry re-throws the original error (no heal attempt, no pointless retry)',
      rethrown === originalErr)
  }
}

// ─── Summary ─────────────────────────────────────────────────────────────

const failed = results.filter((r) => !r.ok)
console.log(`\n${'─'.repeat(60)}`)
console.log(`defense:check — ${results.length - failed.length}/${results.length} checks passed` +
  (failed.length ? ` (FAILED: ${failed.map((f) => f.section).join(', ')})` : ' — the Five-Layer Defense is wired and armed'))
console.log('__DEFENSE_RESULT__ ' + JSON.stringify({
  ok: failed.length === 0,
  passed: results.length - failed.length,
  total: results.length,
  failed: failed.map((f) => `${f.section}: ${f.label}`),
}))
// Explicit exit — the deny probes fire a best-effort securityEvent at an
// unreachable URL (fire-and-forget with .catch); do not wait for its timeout.
process.exit(failed.length === 0 ? 0 : 1)
