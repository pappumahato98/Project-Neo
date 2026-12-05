#!/usr/bin/env bun
/**
 * FINAL BEHAVIORAL VERIFICATION (single login — respects rate limits)
 * Simulates a REAL browser session end-to-end:
 *   login → reload page (refresh#1) → reload again (refresh#2)
 *   → idle 70s (was fatal when policy=1) → reload (refresh#3)
 * ALL FOUR must keep the user logged in (200) for "refresh auto-logout
 * is fixed" to be true behaviorally, with rotation handing back new
 * cookies each time exactly like the browser client does.
 */
const BASE = 'https://project-neo-pep5.onrender.com'
const EMAIL = 'gm@meridian.com'
const PASSWORD = 'gm123'
const IDLE_MS = 70_000

const results: Array<{ test: string; pass: boolean; detail: string }> = []
const mark = (test: string, pass: boolean, detail: string) => {
  results.push({ test, pass, detail })
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${test} | ${detail}`)
}

function setCookies(res: Response): string[] {
  const anyRes = res.headers as any
  if (typeof anyRes.getSetCookie === 'function') return anyRes.getSetCookie()
  const out: string[] = []
  res.headers.forEach((v, k) => { if (k.toLowerCase() === 'set-cookie') out.push(v) })
  return out
}
function mergeCookies(jar: Map<string, string>, setCookies: string[]) {
  for (const sc of setCookies) {
    const [pair] = sc.split(';')
    const eq = pair.indexOf('=')
    if (eq <= 0) continue
    const name = pair.slice(0, eq).trim()
    if (name === '__meridian_csrf_prev') continue // grace cookie, not the live one
    jar.set(name, pair.slice(eq + 1).trim())
  }
}
const cookieHeader = (jar: Map<string, string>) =>
  [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')

async function refresh(BASE: string, jar: Map<string, string>, csrf: string) {
  const res = await fetch(`${BASE}/api/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cookie': cookieHeader(jar),
      'X-CSRF-Token': csrf,
      'Origin': BASE,
      'Referer': `${BASE}/`,
    },
    body: '{}',
  })
  const body = await res.json().catch(() => ({}))
  const cookies = setCookies(res)
  mergeCookies(jar, cookies)
  const rotated = cookies.some(c => c.startsWith('__meridian_refresh='))
  const newCsrf = (body as any)?.csrfToken
    ?? (jar.get('__meridian_csrf') ?? '')
  return { res, body: body as any, rotated, newCsrf }
}

async function main() {
  const jar = new Map<string, string>()

  // ── 1. Login (ONE attempt) ─────────────────────────────────
  const t0 = Date.now()
  let res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  const loginMs = Date.now() - t0
  const login = await res.json() as any
  if (res.status !== 200) {
    mark('login', false, `status=${res.status} body=${JSON.stringify(login).slice(0, 200)} (if 429: IP login limit 10/5min — re-run in a few minutes)`)
    return finish()
  }
  mergeCookies(jar, setCookies(res))
  let csrf: string = login.csrfToken ?? jar.get('__meridian_csrf') ?? ''
  mark(`login [${EMAIL}]`, true, `status=200 (${loginMs.toFixed(0)}ms warm-ish) refreshTokenCookie=${jar.has('__meridian_refresh')}`)

  // ── 2. Refresh #1 (first page reload) ──────────────────────
  let r = await refresh(BASE, jar, csrf)
  mark('page reload #1 (refresh)', r.res.status === 200 && !!r.body?.accessToken,
    `status=${r.res.status} newAccess=${!!r.body?.accessToken} refreshCookieRotated=${r.rotated}`)
  if (r.res.status !== 200) { console.log('  body:', JSON.stringify(r.body).slice(0, 300)); return finish() }
  csrf = r.newCsrf

  // ── 3. Refresh #2 (second consecutive page reload, using ROTATED cookie) ──
  r = await refresh(BASE, jar, csrf)
  mark('page reload #2 (rotated cookie)', r.res.status === 200 && !!r.body?.accessToken,
    `status=${r.res.status} newAccess=${!!r.body?.accessToken} rotated=${r.rotated}`)
  if (r.res.status !== 200) { console.log('  body:', JSON.stringify(r.body).slice(0, 300)); return finish() }
  csrf = r.newCsrf

  // ── 4. Idle 70s, then refresh #3 ───────────────────────────
  console.log(`  idling ${(IDLE_MS / 1000).toFixed(0)}s (old policy=1min would kill the session here)...`)
  await new Promise(resolve => setTimeout(resolve, IDLE_MS))
  r = await refresh(BASE, jar, csrf)
  const stays = r.res.status === 200 && !!r.body?.accessToken
  mark('idle 70s then reload #3 — AUTO-LOGOUT FIXED?', stays,
    `status=${r.res.status} ${stays
      ? 'STILL LOGGED IN → the refresh auto-logout is behaviorally GONE (policy now 30min)'
      : `LOGGED OUT: ${JSON.stringify(r.body).slice(0, 200)}`}`)

  finish()
}

function finish() {
  const pass = results.filter(r => r.pass).length
  console.log(`\nSUMMARY: ${pass} PASS / ${results.length - pass} FAIL of ${results.length}`)
  results.filter(r => !r.pass).forEach(r => console.log(`  - ${r.test}: ${r.detail}`))
}

main().catch(e => { console.error('SCRIPT ERROR:', e); process.exit(1) })
