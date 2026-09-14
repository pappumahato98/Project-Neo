/**
 * Prisma Client — SQLite Database Connection.
 *
 * Features:
 *   - Lazy initialization via Proxy (avoids Turbopack env-loading race conditions)
 *   - Global singleton in development (prevents multiple clients on hot-reload)
 *   - Simple, clean SQLite-only connection — no URL manipulation
 *   - Health check and diagnostics
 *
 * This module is the SINGLE source of truth for database connections.
 * All API routes should use: import { db } from '@/lib/db'
 */

import { PrismaClient } from '@prisma/client'
import { NextResponse } from 'next/server'

// ─── Global Singleton for Dev Hot-Reload ──────────────────────────────
// In development, Next.js hot-reloads modules, creating new PrismaClient
// instances each time. We store the client on globalThis to reuse it.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

let _db: PrismaClient | undefined

// ─── SQLite URL Resolution ────────────────────────────────────────────
// Capture the DATABASE_URL at module load time, before any other code
// can modify it. Also try reading .env file directly as fallback.
function readEnvFileDbUrl(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs')
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('node:path')
    const cwd = typeof process.cwd === 'function' ? process.cwd() : ''
    if (!cwd) return ''
    const envPath = path.join(cwd, '.env')
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8')
      for (const line of content.split('\n')) {
        const trimmed = line.trim()
        if (trimmed.startsWith('DATABASE_URL=')) {
          return trimmed.substring('DATABASE_URL='.length)
        }
      }
    }
  } catch {}
  return ''
}

// Resolve the database URL: prefer process.env, fallback to .env file
const DB_URL = (() => {
  let url = process.env.DATABASE_URL || ''
  if (!url) {
    url = readEnvFileDbUrl()
    if (url) {
      process.env.DATABASE_URL = url
    }
  }
  if (!url) {
    console.error('[db] FATAL: DATABASE_URL is not set. Check your .env file.')
  }
  // Ensure process.env.DATABASE_URL is always the correct value
  if (url) {
    process.env.DATABASE_URL = url
  }
  return url
})()

// ─── Lazy PrismaClient Initialization ─────────────────────────────────
function getDb(): PrismaClient {
  if (_db) return _db

  // Reuse global singleton in development to survive hot-reloads
  if (globalForPrisma.prisma) {
    _db = globalForPrisma.prisma
    return _db
  }

  if (!DB_URL) {
    throw new Error('[db] Cannot create PrismaClient: DATABASE_URL is not set')
  }

  _db = new PrismaClient({
    datasources: {
      db: {
        url: DB_URL,
      },
    },
    log: ['error'] as const,
  })

  // Cache on globalThis for dev hot-reload survival
  if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = _db
  }

  return _db
}

// ─── Public API: Proxy-wrapped PrismaClient ───────────────────────────
// This Proxy delegates every property access to the lazily-created client.
// Usage: `db.ledgerAccount.findUnique(...)` — no await needed to get the client.
export const db = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getDb()
    const value = Reflect.get(client, prop, receiver)
    if (typeof value === 'function') {
      return value.bind(client)
    }
    return value
  },
})

// ─── Health Check & Diagnostics ───────────────────────────────────────
export function getDbDiagnostics() {
  return {
    isSQLite: DB_URL.startsWith('file:'),
    dbUrl: DB_URL,
    envUrl: process.env.DATABASE_URL || '',
    urlMatches: DB_URL === (process.env.DATABASE_URL || ''),
  }
}

/**
 * Check if the database is reachable.
 * For SQLite, the file-based DB is always reachable if the file exists.
 * Returns null if OK, or an error Response if unreachable.
 */
export async function requireDb(_req?: Request): Promise<NextResponse | null> {
  if (!DB_URL) {
    return NextResponse.json(
      {
        error: 'Database not configured',
        code: 'DB_NOT_CONFIGURED',
        detail: 'DATABASE_URL is not set. Add it to your .env file.',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  // For SQLite, file-based DB is always reachable
  if (DB_URL.startsWith('file:')) {
    return null
  }

  // For any other database type, do a quick connectivity test
  try {
    const client = getDb()
    await client.$queryRaw`SELECT 1`
    return null
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return NextResponse.json(
      {
        error: 'Database unreachable',
        code: 'DB_UNREACHABLE',
        detail: msg.slice(0, 200),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '10' } },
    )
  }
}

/**
 * Get the database client, ensuring it's initialized.
 * Returns null if DATABASE_URL is not configured.
 */
export async function ensureDb(): Promise<PrismaClient | null> {
  if (!DB_URL) return null
  return getDb()
}

/**
 * Trigger schema sync (no-op for SQLite).
 * Kept for API compatibility with existing routes.
 */
export async function syncSchema(): Promise<void> {
  // No-op for SQLite — schema is managed by prisma db:push
}

/**
 * Await schema sync (no-op for SQLite).
 * Kept for API compatibility with existing routes.
 */
export async function awaitSchemaSync(): Promise<void> {
  // No-op for SQLite — schema is managed by prisma db:push
}

// ─── API Compatibility Helpers ────────────────────────────────────────
// These are kept for backward compatibility with existing API routes
// that import them. They work as simple pass-throughs for SQLite.

/**
 * Retry wrapper — simple pass-through for SQLite (no pool exhaustion).
 */
export async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  return fn()
}

/**
 * Pool retry wrapper — simple pass-through for SQLite.
 * Kept for API compatibility.
 */
export async function withPoolRetry<T>(fn: () => Promise<T>): Promise<T> {
  return fn()
}

/**
 * Check if an error is a pool timeout error.
 * Always returns false for SQLite — kept for API compatibility.
 */
export function isPoolTimeoutError(_err: unknown): boolean {
  return false
}

/**
 * Return a 503 pool timeout response.
 * Kept for API compatibility.
 */
export function poolTimeoutResponse() {
  return NextResponse.json(
    {
      error: 'Database connection pool full',
      code: 'DB_POOL_EXHAUSTED',
      detail: 'This should not occur with SQLite.',
    },
    { status: 503, headers: { 'Retry-After': '5', 'Cache-Control': 'no-store' } },
  )
}
