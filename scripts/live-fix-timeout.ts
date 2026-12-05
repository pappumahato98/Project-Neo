#!/usr/bin/env bun
/**
 * LIVE FIX + FULL E2E VERIFICATION — https://project-neo-pep5.onrender.com/
 *
 * 1. Login as gm (privileged: settings PUT allows admin/gm)
 * 2. FIX: PUT /api/settings { "session.timeout_minutes": 30 }
 *    (the stored value is 1 — the root cause of refresh-auto-logout, live)
 * 3. Verify the stored value is now 30
 * 4. E2E writes: guest create→read→delete, reservation create→read→delete
 *    (each request refreshes activity — runs inside the live session)
 * Re-run verify script separately for the behavioral idle re-test.
 */
const BASE = 'https://project-neo-pep5.onrender.com'
const EMAIL = 'gm@meridian.com'
const PASSWORD = 'gm123'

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
  // ── 1. Fresh login ────────────────────────────────────────
  const t0 = Date.now()
  let res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  const loginMs = Date.now() - t0
  const login = await res.json()
  if (res.status !== 200) { mark('login', false, `status=${res.status}`); return finish() }
  const accessToken: string = login.accessToken
  const cookies = setCookies(res)
  const cookieStr = cookieHeaderFrom(cookies)
  const csrf = login.csrfToken ?? cookieStr.split('; ').find((c: string) => c.startsWith('__meridian_csrf='))?.split('=')[1]
  const authHeaders: Record<string, string> = {
    'Authorization': `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'X-CSRF-Token': csrf,
    'Origin': BASE,
    'Referer': `${BASE}/`,
  }
  mark(`login [${EMAIL}]`, true, `status=200 (${loginMs.toFixed(0)}ms)`)

  // ── 2. THE FIX: session.timeout_minutes 1 → 30 ────────────
  res = await fetch(`${BASE}/api/settings`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ 'session.timeout_minutes': 30 }),
  })
  const putBody = await res.json().catch(() => ({}))
  const putVal = putBody?.['session.timeout_minutes']
  mark('FIX: PUT session.timeout_minutes=30', res.status === 200 && Number(putVal) === 30,
    `status=${res.status} echoed=${putVal}`)

  // ── 3. Verify stored value (fresh GET) ────────────────────
  res = await fetch(`${BASE}/api/settings`, { headers: authHeaders })
  const settings = await res.json().catch(() => ({}))
  const nowVal = settings?.['session.timeout_minutes']
  mark('VERIFY: stored session.timeout_minutes', Number(nowVal) === 30,
    `status=${res.status} value=${nowVal}`)

  // ── 4. E2E writes ──────────────────────────────────────────
  const stamp = Date.now().toString(36)
  let ms = Date.now()
  res = await fetch(`${BASE}/api/guests`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      firstName: 'E2E', lastName: `Verify ${stamp}`,
      email: `e2e-verify-${stamp}@test.local`, phone: '9800000000', nationality: 'Nepali',
    }),
  })
  let dm = Date.now() - ms
  const guest = await res.json().catch(() => ({}))
  const guestId = guest?.id ?? guest?.guest?.id
  mark('E2E: guest CREATE', (res.status === 201 || res.status === 200) && !!guestId, `status=${res.status} id=${guestId} (${dm}ms)`)
  if (!guestId) { console.log('  body:', JSON.stringify(guest).slice(0, 300)); return finish() }

  ms = Date.now()
  res = await fetch(`${BASE}/api/guests?search=${encodeURIComponent(`E2E Verify ${stamp}`)}`, { headers: authHeaders })
  dm = Date.now() - ms
  const glist = await res.json().catch(() => ({}))
  const guests: any[] = glist?.guests ?? []
  mark('E2E: guest READ-back (persistence proof)', res.status === 200 && guests.some((g: any) => g.id === guestId),
    `status=${res.status} found=${guests.some((g: any) => g.id === guestId)}`,)

  const d = new Date()
  d.setDate(d.getDate() + 30)
  const checkIn = d.toISOString().slice(0, 10)
  d.setDate(d.getDate() + 2)
  const checkOut = d.toISOString().slice(0, 10)
  ms = Date.now()
  res = await fetch(`${BASE}/api/reservations`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      guestId, checkIn, checkOut, adults: 2, children: 0,
      roomRate: 100, source: 'Direct', reservationType: 'standard',
    }),
  })
  dm = Date.now() - ms
  const rsv = await res.json().catch(() => ({}))
  const rsvObj = rsv?.reservation ?? rsv
  const rsvId = rsvObj?.id
  mark('E2E: reservation CREATE', (res.status === 201 || res.status === 200) && !!rsvId,
    `status=${res.status} confirmationNo=${rsvObj?.confirmationNo ?? '-'} reservationNumber=${rsvObj?.reservationNumber ?? '-'} (${dm}ms)`)
  if (!rsvId) console.log('  rsv body:', JSON.stringify(rsv).slice(0, 400))

  if (rsvId) {
    ms = Date.now()
    res = await fetch(`${BASE}/api/reservations/${rsvId}`, { headers: authHeaders })
    dm = Date.now() - ms
    const back = await res.json().catch(() => ({}))
    const b = back?.reservation ?? back
    mark('E2E: reservation READ-back', res.status === 200 && b?.id === rsvId,
      `status=${res.status} idMatch=${b?.id === rsvId} guestLinked=${!!b?.guestId} (${dm}ms)`)
  }

  // ── 5. Cleanup ────────────────────────────────────────────
  let delOk = 0, delN = 0
  if (rsvId) {
    delN++
    const del = await fetch(`${BASE}/api/reservations/${rsvId}`, { method: 'DELETE', headers: authHeaders })
    if (del.status === 200 || del.status === 204) delOk++
    else console.log('  rsv delete status', del.status, (await del.text()).slice(0, 200))
  }
  delN++
  const delG = await fetch(`${BASE}/api/guests/${guestId}`, { method: 'DELETE', headers: authHeaders })
  if (delG.status === 200 || delG.status === 204) delOk++
  else console.log('  guest delete status', delG.status, (await delG.text()).slice(0, 200))

  // Also sweep leftovers from any earlier failed run ("E2E Verify")
  const sweep = await fetch(`${BASE}/api/guests?search=${encodeURIComponent('E2E Verify')}`, { headers: authHeaders })
  const sweepList = (await sweep.json().catch(() => ({})))?.guests ?? []
  for (const g of sweepList) {
    if (g.id === guestId) continue
    delN++
    const del = await fetch(`${BASE}/api/guests/${g.id}`, { method: 'DELETE', headers: authHeaders })
    if (del.status === 200 || del.status === 204) delOk++
    else console.log(`  leftover guest ${g.id} delete: ${del.status}`)
  }
  mark('cleanup (production left clean)', delOk === delN, `deleted ${delOk}/${delN} test rows`)

  finish()
}

function finish() {
  const pass = results.filter(r => r.pass).length
  console.log(`\nSUMMARY: ${pass} PASS / ${results.length - pass} FAIL of ${results.length}`)
  results.filter(r => !r.pass).forEach(r => console.log(`  - ${r.test}: ${r.detail}`))
}

main().catch(e => { console.error('SCRIPT ERROR:', e); process.exit(1) })
