#!/usr/bin/env bun
/**
 * LIVE VERIFICATION — https://project-neo-pep5.onrender.com/
 * Covers:
 *   1. Health endpoint
 *   2. Login latency (warm x3) — is the one-roundtrip rate-limit fix deployed?
 *   3. Refresh flow (exactly like a page reload): cookie + CSRF → 200 + rotation
 *   4. Session timeout policy: stored value (/api/settings) + BEHAVIORAL proof
 *      (login → idle 70s → refresh: 401 = auto-logout still live; 200 = fixed)
 *   5. E2E writes: guest create→read→delete, reservation create→read→delete
 *   6. Cleanup: all "E2E Verify" test rows deleted (production left clean)
 */
const BASE = 'https://project-neo-pep5.onrender.com'
const EMAIL = process.env.LV_EMAIL || 'gm@meridian.com'
const PASSWORD = process.env.LV_PASSWORD || 'gm123'
const DO_IDLE_TEST = process.env.LV_NO_IDLE !== '1'
const IDLE_MS = Number(process.env.LV_IDLE_MS || 70_000)

const results: Array<{ test: string; pass: boolean; detail: string; ms?: number }> = []
const mark = (test: string, pass: boolean, detail: string, ms?: number) => {
  results.push({ test, pass, detail, ms })
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${test} | ${detail}${ms !== undefined ? ` (${ms.toFixed(0)}ms)` : ''}`)
}

function setCookies(res: Response): string[] {
  const anyRes = res.headers as any
  if (typeof anyRes.getSetCookie === 'function') return anyRes.getSetCookie()
  const out: string[] = []
  res.headers.forEach((v, k) => { if (k.toLowerCase() === 'set-cookie') out.push(v) })
  return out
}

function cookieHeaderFrom(cookies: string[]): string {
  const jar = new Map<string, string>()
  for (const sc of cookies) {
    const [pair] = sc.split(';')
    const eq = pair.indexOf('=')
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim())
  }
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

async function main() {
  // ── 1. Health ──────────────────────────────────────────────
  let t0 = Date.now()
  let res = await fetch(`${BASE}/api/health`)
  let ms = Date.now() - t0
  const health = (await res.json()) as any
  const allGreen = health?.status === 'ok' && Array.isArray(health.checks) && health.checks.every((c: any) => c.ok)
  mark('health', res.status === 200 && allGreen,
    `status=${res.status} checks=${health?.checks?.length ?? 0} allGreen=${allGreen}`, ms)

  // ── 2. Login latency (warm x3) ─────────────────────────────
  let loginBody: any = null
  let loginCookies: string[] = []
  const timings: number[] = []
  for (let i = 0; i < 3; i++) {
    t0 = Date.now()
    res = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    })
    timings.push(Date.now() - t0)
    loginCookies = setCookies(res)
    loginBody = await res.json()
    if (res.status !== 200) {
      mark('login', false, `status=${res.status} body=${JSON.stringify(loginBody).slice(0, 300)}`)
      return finish()
    }
  }
  mark(`login [${EMAIL}]`, true,
    `status=200 timings=${timings.map(x => x.toFixed(0)).join('/')}ms hasToken=${!!loginBody?.accessToken}`)

  const warm = timings[timings.length - 1]
  const fixDeployed = warm < 1500
  mark('AUTH LATENCY: rate-limit fix deployed?', fixDeployed,
    `warm login ${warm.toFixed(0)}ms — ${fixDeployed
      ? '≤1.5s → one-roundtrip fix IS live (expected 0.7–0.9s)'
      : '>1.5s → fix NOT deployed (old code ≈2–3s — the 6 unpushed commits are not on Render yet)'}`)

  const accessToken: string = loginBody.accessToken
  const cookieStr = cookieHeaderFrom(loginCookies)
  const csrfFromCookie = cookieStr.split('; ').find((c: string) => c.startsWith('__meridian_csrf='))?.split('=')[1] ?? ''

  const authHeaders: Record<string, string> = {
    'Authorization': `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'X-CSRF-Token': loginBody.csrfToken ?? csrfFromCookie,
    'Origin': BASE,
    'Referer': `${BASE}/`,
  }

  // ── 3. Refresh flow (page-reload simulation) ───────────────
  t0 = Date.now()
  res = await fetch(`${BASE}/api/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cookie': cookieStr,
      'X-CSRF-Token': loginBody.csrfToken ?? csrfFromCookie,
      'Origin': BASE,
      'Referer': `${BASE}/`,
    },
    body: '{}',
  })
  ms = Date.now() - t0
  const refreshBody = await res.json().catch(() => ({}))
  const refreshCookies = setCookies(res)
  const rotated = refreshCookies.some((c: string) => c.startsWith('__meridian_refresh='))
  mark('REFRESH (page-reload simulation)', res.status === 200 && !!refreshBody?.accessToken,
    `status=${res.status} newAccess=${!!refreshBody?.accessToken} refreshCookieRotated=${rotated}`, ms)
  if (res.status !== 200) console.log('  refresh body:', JSON.stringify(refreshBody).slice(0, 400))

  // NOTE: refresh is single-use (rotated) — for the idle test we re-login fresh.

  // ── 4a. Stored session timeout policy (via /api/settings) ──
  res = await fetch(`${BASE}/api/settings`, { headers: authHeaders })
  const settingsBody = await res.json().catch(() => ({}))
  const storedTimeout = settingsBody?.['session.timeout_minutes']
  if (res.status === 200 && storedTimeout !== undefined) {
    const mins = Number(storedTimeout)
    const sane = mins === 0 || mins >= 5
    mark('SESSION TIMEOUT: stored policy value', sane,
      `status=${res.status} session.timeout_minutes=${mins} — ${sane
        ? 'sane (0=never or ≥5min) → NO auto-logout risk'
        : 'STILL 1–4min → any user idle >' + mins + 'min gets logged out on next refresh (fix: Admin→Security→Session Timeout→30, or UPDATE below)'}`)
  } else {
    mark('SESSION TIMEOUT: stored policy value', false,
      `could not read settings as ${EMAIL} (status=${res.status})`)
  }

  // ── 4b. BEHAVIORAL idle test (the definitive auto-logout proof) ──
  if (DO_IDLE_TEST) {
    console.log(`\n  [idle test] fresh login, then waiting ${(IDLE_MS / 1000).toFixed(0)}s (> a 1-minute policy)...`)
    t0 = Date.now()
    res = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    })
    const idleLoginMs = Date.now() - t0
    const idleLogin = await res.json()
    const idleCookies = setCookies(res)
    const idleCookieStr = cookieHeaderFrom(idleCookies)
    const idleCsrf = idleLogin.csrfToken ?? idleCookieStr.split('; ').find((c: string) => c.startsWith('__meridian_csrf='))?.split('=')[1]

    await new Promise(r => setTimeout(r, IDLE_MS))

    res = await fetch(`${BASE}/api/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cookie': idleCookieStr,
        'X-CSRF-Token': idleCsrf,
        'Origin': BASE,
        'Referer': `${BASE}/`,
      },
      body: '{}',
    })
    const idleBody = await res.json().catch(() => ({}))
    const staysLoggedIn = res.status === 200 && !!idleBody?.accessToken
    mark('AUTO-LOGOUT (behavioral): idle ' + (IDLE_MS / 1000).toFixed(0) + 's then refresh', staysLoggedIn,
      `refresh after idle → status=${res.status} ${staysLoggedIn
        ? 'STILL LOGGED IN → auto-logout-on-refresh is GONE for real users'
        : `LOGGED OUT (${idleBody?.error ?? 'no error msg'}) → auto-logout still LIVE — see session.timeout_minutes above`}`, idleLoginMs)
    if (res.status !== 200) console.log('  idle refresh body:', JSON.stringify(idleBody).slice(0, 400))
  }

  // ── 5. E2E writes ──────────────────────────────────────────
  // 5a. Create guest
  const stamp = Date.now().toString(36)
  t0 = Date.now()
  res = await fetch(`${BASE}/api/guests`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      firstName: 'E2E', lastName: `Verify ${stamp}`,
      email: `e2e-verify-${stamp}@test.local`,
      phone: '9800000000', nationality: 'Nepali',
    }),
  })
  ms = Date.now() - t0
  const guest = await res.json().catch(() => ({}))
  const guestId = guest?.id ?? guest?.guest?.id
  mark('E2E WRITE: guest CREATE', res.status === 201 || res.status === 200, `status=${res.status} id=${guestId}`, ms)
  if (!guestId) { console.log('  guest body:', JSON.stringify(guest).slice(0, 400)); return finish() }

  // 5b. Read guest back (proves PERSISTENCE = ALLOW_PROD_WRITES=1 working)
  t0 = Date.now()
  res = await fetch(`${BASE}/api/guests?search=${encodeURIComponent(`E2E Verify ${stamp}`)}`, { headers: authHeaders })
  ms = Date.now() - t0
  const guestList = await res.json().catch(() => ({}))
  const guests: any[] = guestList?.guests ?? guestList ?? []
  const found = guests.some(g => g.id === guestId)
  mark('E2E WRITE: guest READ-back (persistence proof)', res.status === 200 && found,
    `status=${res.status} foundById=${found} total=${guestList?.total ?? guests.length}`, ms)

  // 5c. Create reservation (guestId + future dates; no room → no conflict risk)
  const d = new Date()
  d.setDate(d.getDate() + 30)
  const checkIn = d.toISOString().slice(0, 10)
  d.setDate(d.getDate() + 2)
  const checkOut = d.toISOString().slice(0, 10)
  t0 = Date.now()
  res = await fetch(`${BASE}/api/reservations`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      guestId, checkIn, checkOut, adults: 2, children: 0,
      roomRate: 100, source: 'Direct', reservationType: 'standard',
    }),
  })
  ms = Date.now() - t0
  const rsv = await res.json().catch(() => ({}))
  const rsvObj = rsv?.reservation ?? rsv
  const rsvId = rsvObj?.id
  mark('E2E WRITE: reservation CREATE', res.status === 201 || res.status === 200,
    `status=${res.status} confirmationNo=${rsvObj?.confirmationNo ?? rsvObj?.confirmationNumber ?? '-'} reservationNumber=${rsvObj?.reservationNumber ?? '-'}`, ms)
  if (!rsvId) console.log('  rsv body:', JSON.stringify(rsv).slice(0, 500))

  // 5d. Read reservation back
  if (rsvId) {
    t0 = Date.now()
    res = await fetch(`${BASE}/api/reservations/${rsvId}`, { headers: authHeaders })
    ms = Date.now() - t0
    const back = await res.json().catch(() => ({}))
    const b = back?.reservation ?? back
    mark('E2E WRITE: reservation READ-back', res.status === 200 && b?.id === rsvId,
      `status=${res.status} idMatch=${b?.id === rsvId} guestLinked=${!!b?.guestId}`, ms)
  }

  // ── 6. Cleanup: delete ALL "E2E Verify" test rows ──────────
  res = await fetch(`${BASE}/api/guests?search=${encodeURIComponent('E2E Verify')}`, { headers: authHeaders })
  const leftovers = (await res.json().catch(() => ({})))?.guests ?? []
  const leftoverIds = leftovers.map((g: any) => g.id)
  const withRes = await fetch(`${BASE}/api/reservations?search=${encodeURIComponent('E2E')}`, { headers: authHeaders })
  const rsvList = (await withRes.json().catch(() => ({})))
  const rsvArr = rsvList?.reservations ?? rsvList ?? []
  const testRsvIds: string[] = rsvArr.filter((r: any) =>
    r?.guest?.lastName?.includes('Verify') || r?.guest?.email?.includes('e2e-verify')).map((r: any) => r.id)

  let deletedRsv = 0
  for (const id of testRsvIds) {
    const del = await fetch(`${BASE}/api/reservations/${id}`, { method: 'DELETE', headers: authHeaders })
    if (del.status === 200 || del.status === 204) deletedRsv++
  }
  let deletedGuests = 0
  for (const id of leftoverIds) {
    const del = await fetch(`${BASE}/api/guests/${id}`, { method: 'DELETE', headers: authHeaders })
    if (del.status === 200 || del.status === 204) deletedGuests++
  }
  mark('cleanup (production left clean)', testRsvIds.length + leftoverIds.length === deletedRsv + deletedGuests,
    `deleted ${deletedRsv} reservations + ${deletedGuests} test guests (found ${testRsvIds.length}+${leftoverIds.length})`)

  finish()
}

function finish() {
  const pass = results.filter(r => r.pass).length
  const fail = results.length - pass
  console.log('\n════════════════════════════════════════')
  console.log(`SUMMARY: ${pass} PASS / ${fail} FAIL of ${results.length}`)
  if (fail > 0) {
    console.log('Failed:')
    results.filter(r => !r.pass).forEach(r => console.log(`  - ${r.test}: ${r.detail}`))
  }
}

main().catch(e => { console.error('SCRIPT ERROR:', e); process.exit(1) })
