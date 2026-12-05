/**
 * db-host-heal.js — Supavisor pooler-host family self-heal.
 *
 * SINGLE SOURCE OF TRUTH for surviving Supabase pooler migrations, shared
 * by the app runtime (via src/lib/db-host-heal.ts → instrumentation) and
 * the plain-Node boot scripts (db-push-force.js, auto-seed.js) so the
 * defense cannot drift between app and tools — same contract as
 * scripts/lib/db-url.js.
 *
 * WHY THIS EXISTS
 * ───────────────
 * Supabase migrates projects between Supavisor host families
 * (aws-0-ap-south-1 → aws-1-ap-south-1 …). The OLD host keeps resolving
 * and accepting TCP, but fails the tenant lookup BEFORE authentication:
 *
 *   FATAL: (ENOTFOUND) tenant/user postgres.<ref> not found
 *
 * A deployment whose DATABASE_URL still names the old family therefore
 * looks "half-up" — every TCP connect succeeds, every query dies. The
 * remedy is the new host; this module finds it WITHOUT credentials:
 *
 *   1. Parse the pooler family (aws-<N>-<region>) from the URL host.
 *   2. Probe the CURRENT host with the PG wire-protocol StartupMessage —
 *      Supavisor resolves the tenant from the `user` parameter BEFORE
 *      auth, so a live tenant answers with an Authentication challenge
 *      ('R' — SASL/MD5/…), a missing one with an ErrorResponse
 *      ('E' … "tenant/user … not found"). NO password is ever sent.
 *   3. When the current host explicitly rejected the tenant, probe the
 *      sibling families in parallel and swap the host of DATABASE_URL —
 *      credentials, port and query params are preserved verbatim.
 *
 * Deliberately conservative:
 *   - ONLY remaps when the current host answered "tenant/user … not
 *     found". Timeout/DNS/other errors leave the URL untouched
 *     (ambiguous ≠ migrated).
 *   - Skips non-pooler-family URLs (direct db.<ref>.supabase.co, SQLite,
 *     other hosts) — this failure class cannot occur there.
 *   - Opt-out: DB_HOST_HEAL=false disables the mechanism entirely.
 *
 * Zero dependencies (net/tls are required lazily, inside the probe, so
 * importing this module stays cheap for bundlers). Plain CommonJS with
 * explicit exports — importable from require(), ESM import and TS
 * (typed via db-host-heal.d.ts), mirroring db-url.js.
 */

'use strict'

/** Pooler host family shape: aws-<N>-<region>.pooler.supabase.com */
var POOLER_FAMILY_RE = /^aws-(\d+)-([a-z0-9-]+)\.pooler\.supabase\.com$/i

/** Highest family index to probe. Nonexistent families fail DNS-fast. */
var MAX_FAMILY = 3

/** Per-host probe budget. Total boot cost stays < 2 × this (sequential
 * current-host probe, then parallel candidates). */
var DEFAULT_TIMEOUT_MS = 4000

/** Raw server message for the failure class this module heals:
 *  "(ENOTFOUND) tenant/user postgres.<ref> not found" */
var TENANT_NOT_FOUND_RE = /tenant\s*\/\s*user\s+\S+\s+not found/i

/**
 * Parse a Supavisor pooler host into { family, region } — or null for
 * anything else (direct db.<ref>.supabase.co, foreign hosts, garbage).
 */
function parseSupavisorHost(host) {
  if (typeof host !== 'string') return null
  var m = POOLER_FAMILY_RE.exec(host.toLowerCase())
  if (!m) return null
  return { family: parseInt(m[1], 10), region: m[2] }
}

/**
 * Sibling pooler hosts to probe when the configured host goes stale:
 * every OTHER family index (ascending), same region. Families that do
 * not exist fail DNS resolution in milliseconds and are skipped.
 */
function supavisorCandidateHosts(host) {
  var parsed = parseSupavisorHost(host)
  if (!parsed) return []
  var out = []
  for (var i = 0; i <= MAX_FAMILY; i++) {
    if (i === parsed.family) continue
    out.push('aws-' + i + '-' + parsed.region + '.pooler.supabase.com')
  }
  return out
}

/** Does a raw ErrorResponse message mean "no such tenant on this pooler"? */
function isTenantNotFoundError(message) {
  return typeof message === 'string' && TENANT_NOT_FOUND_RE.test(message)
}

/**
 * Probe one Supavisor host for the tenant — WITHOUT credentials.
 *
 * Wire protocol: SSLRequest → (TLS upgrade if 'S') → StartupMessage with
 * only user/database → read the FIRST response message, then hang up.
 * Tenant lookup precedes auth, so the verdict is available before any
 * password would be needed:
 *
 *   resolves { verdict: 'tenant-found',     message: undefined }
 *            { verdict: 'tenant-not-found', message: raw server text }
 *            { verdict: 'unreachable',      message: network error }
 *            { verdict: 'inconclusive',      message: why }
 *
 * TLS note: the probe socket skips certificate verification on purpose —
 * it transmits NO secrets (no password ever leaves this process) and a
 * MITM could at worst lie about the tenant state; the real Prisma
 * connection still verifies TLS through its own URL parameters.
 */
function probeSupavisorTenant(options) {
  var host = options.host
  var port = Number(options.port) || 5432
  var username = options.username
  var database = options.database || 'postgres'
  var timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS

  return new Promise(function (resolve) {
    var net = require('net')
    var tls = require('tls')

    var settled = false
    var socket = null

    function finish(verdict, message) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        if (socket) socket.destroy()
      } catch (e) {
        /* already closed */
      }
      resolve({ verdict: verdict, message: message })
    }

    var timer = setTimeout(function () {
      finish('unreachable', 'probe timeout after ' + timeoutMs + 'ms')
    }, timeoutMs)

    // ── PG wire protocol pieces ─────────────────────────────────────
    function buildStartupMessage() {
      var params = Buffer.from(
        'user\0' + username + '\0database\0' + database + '\0\0',
        'utf8',
      )
      var head = Buffer.alloc(8)
      head.writeInt32BE(8 + params.length, 0) // length includes itself
      head.writeInt32BE(196608, 4) // protocol 3.0
      return Buffer.concat([head, params])
    }
    var SSL_REQUEST = Buffer.from([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f])

    /** Extract the 'M' (Message) field from an ErrorResponse payload. */
    function parseErrorMessage(payload) {
      var i = 0
      while (i < payload.length && payload[i] !== 0) {
        var code = String.fromCharCode(payload[i])
        var end = payload.indexOf(0, i + 1)
        if (end === -1) break
        if (code === 'M') return payload.toString('utf8', i + 1, end)
        i = end + 1
      }
      return ''
    }

    function readStartupReply(sock) {
      sock.on('data', function (chunk) {
        if (!chunk || chunk.length === 0) return
        var type = String.fromCharCode(chunk[0])
        if (type === 'R') {
          // AuthenticationSASL / MD5 / … — the tenant was FOUND; the
          // server is asking for credentials we never send.
          finish('tenant-found')
        } else if (type === 'E') {
          var len = chunk.length >= 5 ? chunk.readInt32BE(1) : 0
          var msg = parseErrorMessage(chunk.subarray(5, 1 + len))
          finish(isTenantNotFoundError(msg) ? 'tenant-not-found' : 'inconclusive', msg)
        } else {
          finish('inconclusive', 'unexpected message type "' + type + '"')
        }
      })
      sock.on('close', function () {
        finish('unreachable', 'connection closed before reply')
      })
      sock.on('error', function (err) {
        finish('unreachable', err.message)
      })
    }

    socket = net.connect({ host: host, port: port })
    socket.on('error', function (err) {
      finish('unreachable', err.message)
    })
    socket.on('connect', function () {
      socket.write(SSL_REQUEST)
    })
    socket.on('data', function onSSLReply(chunk) {
      socket.removeListener('data', onSSLReply)
      if (!chunk || chunk.length === 0) return
      var wants = String.fromCharCode(chunk[0])
      if (wants === 'S') {
        var tlsSock = tls.connect({ socket: socket, servername: host, rejectUnauthorized: false })
        tlsSock.on('error', function (err) {
          finish('unreachable', 'TLS: ' + err.message)
        })
        tlsSock.on('secure', function () {
          tlsSock.write(buildStartupMessage())
          readStartupReply(tlsSock)
        })
      } else if (wants === 'N') {
        socket.write(buildStartupMessage())
        readStartupReply(socket)
      } else {
        finish('inconclusive', 'unexpected SSL reply "' + wants + '"')
      }
    })
  })
}

/** Host-swap a URL, preserving credentials, port, path and query params. */
function swapUrlHost(url, newHost) {
  var u = new URL(url)
  u.hostname = newHost
  return u.toString()
}

function skipped(reason) {
  return { changed: false, staleDetected: false, fromHost: null, toHost: null, reason: reason }
}

/**
 * Heal a DATABASE_URL whose pooler host family has migrated.
 *
 * Returns { changed, staleDetected, fromHost, toHost, reason, url? } —
 * `url` (present only when changed) carries credentials: it is for
 * process.env rewrites ONLY and must never be logged or cached.
 *
 * NEVER throws: any internal failure degrades to an unchanged result.
 */
async function healStalePoolerUrl(url, options) {
  options = options || {}
  var timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS

  if (!url || typeof url !== 'string' || !/^postgres(ql)?:\/\//.test(url)) {
    return skipped('not a PostgreSQL URL')
  }
  var u
  try {
    u = new URL(url)
  } catch (e) {
    return skipped('unparseable URL')
  }

  var host = u.hostname
  var parsed = parseSupavisorHost(host)
  if (!parsed) {
    return skipped('not a Supavisor pooler-family host: ' + host + ' (direct hosts have no family migrations)')
  }
  var port = u.port || '5432'
  var username
  try {
    username = decodeURIComponent(u.username || '')
  } catch (e) {
    username = u.username || ''
  }
  var database = u.pathname && u.pathname.length > 1 ? u.pathname.slice(1) : 'postgres'

  // 1. Probe the CONFIGURED host first.
  var current = await probeSupavisorTenant({
    host: host,
    port: port,
    username: username,
    database: database,
    timeoutMs: timeoutMs,
  })

  if (current.verdict === 'tenant-found') {
    return { changed: false, staleDetected: false, fromHost: host, toHost: null, reason: 'host healthy (tenant found)' }
  }

  if (current.verdict !== 'tenant-not-found') {
    // Timeout / DNS blip / throttling / unknown server error — a guess
    // here could point production at the WRONG pooler. Stay conservative.
    return {
      changed: false,
      staleDetected: false,
      fromHost: host,
      toHost: null,
      reason:
        'probe inconclusive on ' + host + ' (' + current.verdict +
        (current.message ? ': ' + current.message : '') + ')',
    }
  }

  // 2. Stale confirmed — the tenant lookup failed BEFORE auth. Probe the
  //    sibling families in parallel; DNS-nonexistent ones drop out fast.
  var candidates = supavisorCandidateHosts(host)
  var results = await Promise.all(
    candidates.map(function (c) {
      return probeSupavisorTenant({
        host: c,
        port: port,
        username: username,
        database: database,
        timeoutMs: timeoutMs,
      })
    }),
  )

  for (var i = 0; i < candidates.length; i++) {
    if (results[i].verdict === 'tenant-found') {
      var toHost = candidates[i]
      return {
        changed: true,
        staleDetected: true,
        fromHost: host,
        toHost: toHost,
        reason: 'tenant moved: ' + host + ' → ' + toHost + ' (Supavisor family migration); URL healed in-process',
        url: swapUrlHost(url, toHost),
      }
    }
  }

  return {
    changed: false,
    staleDetected: true,
    fromHost: host,
    toHost: null,
    reason:
      'stale host confirmed, but no sibling family (aws-0…' + MAX_FAMILY + ' in ' + parsed.region +
      ') has the tenant — the project may be paused or deleted; copy the current connection string from the Supabase dashboard',
  }
}

/**
 * Heal process.env.DATABASE_URL IN PLACE — the app-runtime and boot-script
 * entrypoint. Runs once per process; the verdict (safe fields only, never
 * the URL) is cached on globalThis for diagnostics (getDbHostHealInfo in
 * src/lib/db-host-heal.ts) so repeated calls never re-probe.
 *
 * The result NEVER contains the URL — safe to log, cache and expose on
 * /api/debug. Non-fatal by design: every failure path returns an
 * unchanged env.
 */
async function healProcessEnvDatabaseUrl(options) {
  var g = globalThis
  var cache = g.__dbHostHeal
  if (cache && cache.done) return cache

  function setCache(result) {
    g.__dbHostHeal = {
      done: true,
      at: Date.now(),
      changed: result.changed,
      staleDetected: result.staleDetected,
      fromHost: result.fromHost,
      toHost: result.toHost,
      reason: result.reason,
    }
    return g.__dbHostHeal
  }

  if (process.env.DB_HOST_HEAL === 'false') {
    return setCache(skipped('disabled (DB_HOST_HEAL=false)'))
  }

  var url = process.env.DATABASE_URL || ''
  if (!url) return setCache(skipped('DATABASE_URL not set'))

  var result
  try {
    result = await healStalePoolerUrl(url, options)
  } catch (err) {
    return setCache(skipped('heal failed: ' + (err && err.message ? err.message : String(err))))
  }

  if (result.changed && result.url) {
    process.env.DATABASE_URL = result.url
    console.log(
      '[db-host-heal] Supavisor tenant moved: ' + result.fromHost + ' → ' + result.toHost +
      ' — DATABASE_URL healed in-process (update the deployment env var when convenient)',
    )
  } else if (result.staleDetected) {
    console.warn('[db-host-heal] Stale pooler host detected but NOT healed — ' + result.reason)
  }
  // Healthy and inconclusive outcomes stay silent (a no-op boot is silent
  // by convention); the reason is always available via the cache for
  // /api/debug.

  return setCache(result)
}

// Explicit per-name exports keep cjs-module-lexer happy for ESM importers.
module.exports.parseSupavisorHost = parseSupavisorHost
module.exports.supavisorCandidateHosts = supavisorCandidateHosts
module.exports.isTenantNotFoundError = isTenantNotFoundError
module.exports.probeSupavisorTenant = probeSupavisorTenant
module.exports.healStalePoolerUrl = healStalePoolerUrl
module.exports.healProcessEnvDatabaseUrl = healProcessEnvDatabaseUrl
