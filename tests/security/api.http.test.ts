/**
 * HTTP-BOUNDARY SECURITY TESTS — run against the live dev server.
 * Run: bun test tests/security/api.http.test.ts   (dev server on :3000)
 * Skips automatically when the server is not reachable.
 *
 * Verifies at the wire level:
 *   • Unauthenticated requests are rejected (401) at the edge proxy
 *   • Non-admin roles are rejected (403) by requireAuth
 *   • API responses never contain secret values / ciphertext fields
 *   • Secrets endpoints never echo the submitted value back
 *   • Create→rotate→revoke lifecycle over HTTP
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test'

const BASE = 'http://localhost:3000'
let serverUp = false

async function login(email: string, password: string): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!res.ok) throw new Error(`login failed for ${email}: ${res.status}`)
  const data = await res.json()
  return data.accessToken || data.token
}

async function cleanup(adminToken: string, ids: string[]) {
  for (const id of ids) {
    await fetch(`${BASE}/api/admin/secrets/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}`, 'x-property-id': 'prop-001' },
    }).catch(() => {})
  }
}

beforeAll(async () => {
  try {
    const res = await fetch(`${BASE}/api/ping`, { signal: AbortSignal.timeout(3000) })
    serverUp = res.ok
  } catch { serverUp = false }
})

describe('HTTP boundary: secret management API', () => {

  test('unauthenticated list request → 401 (edge auth gate)', async () => {
    if (!serverUp) return test.skip('dev server not running')
    const res = await fetch(`${BASE}/api/admin/secrets`)
    expect([401, 403]).toContain(res.status)
  })

  test('staff role list request → 403 (RBAC)', async () => {
    if (!serverUp) return test.skip('dev server not running')
    const staffToken = await login('staff@meridian.com', 'staff123')
    const res = await fetch(`${BASE}/api/admin/secrets`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    })
    expect(res.status).toBe(403)
  })

  test('full lifecycle over HTTP: create → no echo → rotate → revoke; responses never contain values', async () => {
    if (!serverUp) return test.skip('dev server not running')
    const adminToken = await login('admin@meridian.com', 'admin123')
    const H = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'x-property-id': 'prop-001' }
    const createdIds: string[] = []
    const SECRET_VALUE = `http-test-${Date.now()}-CONFIDENTIAL`
    const ROTATED_VALUE = `http-rotated-${Date.now()}-CONFIDENTIAL`

    try {
      // CREATE — response must contain metadata but never the value
      const createRes = await fetch(`${BASE}/api/admin/secrets`, {
        method: 'POST', headers: H,
        body: JSON.stringify({
          name: 'HTTP Test Secret', slug: `http-test-${Date.now()}`,
          integrationType: 'api-key', environment: 'development',
          propertyId: 'prop-001', secretValue: SECRET_VALUE,
        }),
      })
      expect(createRes.status).toBe(201)
      const createBody = await createRes.text()
      expect(createBody).not.toContain(SECRET_VALUE)
      expect(createBody).not.toContain('ciphertext')
      expect(createBody).not.toContain('wrappedDek')
      const created = JSON.parse(createBody).secret
      createdIds.push(created.id)

      // LIST — no value material anywhere
      const listRes = await fetch(`${BASE}/api/admin/secrets`, { headers: H })
      const listBody = await listRes.text()
      expect(listBody).not.toContain(SECRET_VALUE)
      expect(listBody).not.toContain('ciphertext')

      // DETAIL — versions + audit only
      const detailRes = await fetch(`${BASE}/api/admin/secrets/${created.id}`, { headers: H })
      const detailBody = await detailRes.text()
      expect(detailBody).not.toContain(SECRET_VALUE)
      expect(JSON.parse(detailBody).versions.length).toBeGreaterThan(0)

      // ROTATE — old value invalidated
      const rotateRes = await fetch(`${BASE}/api/admin/secrets/${created.id}`, {
        method: 'PATCH', headers: H,
        body: JSON.stringify({ action: 'rotate', secretValue: ROTATED_VALUE }),
      })
      const rotateBody = await rotateRes.text()
      expect(rotateRes.status).toBe(200)
      expect(rotateBody).not.toContain(ROTATED_VALUE)
      expect(JSON.parse(rotateBody).secret.currentVersion).toBe(2)

      // VERIFY candidate over HTTP
      const verifyRes = await fetch(`${BASE}/api/admin/secrets/${created.id}/verify`, {
        method: 'POST', headers: H,
        body: JSON.stringify({ candidateValue: ROTATED_VALUE }),
      })
      const verify = await verifyRes.json()
      expect(verify.matches).toBe(true)
      expect(verify.decryptable).toBe(true)

      // Old value must NOT match
      const oldVerifyRes = await fetch(`${BASE}/api/admin/secrets/${created.id}/verify`, {
        method: 'POST', headers: H,
        body: JSON.stringify({ candidateValue: SECRET_VALUE }),
      })
      const oldVerify = await oldVerifyRes.json()
      expect(oldVerify.matches).toBe(false)

      // REVOKE — then verify reports undecryptable
      const revokeRes = await fetch(`${BASE}/api/admin/secrets/${created.id}/revoke`, { method: 'POST', headers: H })
      expect(revokeRes.status).toBe(200)
      const postRevoke = await (await fetch(`${BASE}/api/admin/secrets/${created.id}/verify`, {
        method: 'POST', headers: H,
        body: JSON.stringify({ candidateValue: ROTATED_VALUE }),
      })).json()
      expect(postRevoke.decryptable).toBe(false)
    } finally {
      await cleanup(adminToken, createdIds)
    }
  })

  test('error responses are sanitized (no stack traces, no connection strings)', async () => {
    if (!serverUp) return test.skip('dev server not running')
    const adminToken = await login('admin@meridian.com', 'admin123')
    // Malformed UUID-ish id → 404 with clean error shape
    const res = await fetch(`${BASE}/api/admin/secrets/nonexistent-id-xyz`, {
      headers: { Authorization: `Bearer ${adminToken}`, 'x-property-id': 'prop-001' },
    })
    expect([400, 404]).toContain(res.status)
    const body = await res.text()
    expect(body).not.toContain('postgresql://')
    expect(body).not.toContain('at /home')
    expect(body).not.toContain('node_modules')
  })
})
