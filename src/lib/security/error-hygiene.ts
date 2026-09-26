/**
 * 12. Error Hygiene
 * Stack traces help attackers.
 */

import { NextResponse } from 'next/server'

export interface SafeErrorResponse {
  error: string
  code: string
  statusCode: number
  detail?: string
}

/**
 * Strips internal stack traces and database credentials from error objects.
 */
export function sanitizeError(error: unknown): SafeErrorResponse {
  const isDev = process.env.NODE_ENV === 'development'
  const message = error instanceof Error ? error.message : String(error)

  // Mask database passwords, connection strings, or query internals
  const sanitizedMessage = message
    .replace(/postgres:\/\/[^@]+@/g, 'postgres://***:***@')
    .replace(/sqlite:\/\/[^\s]+/g, 'sqlite://***')
    .replace(/Password authentication failed/i, 'Authentication error')
    .replace(/DATABASE_URL=[^\s]+/g, 'DATABASE_URL=***')

  const code = (error as Record<string, unknown>)?.code
    ? String((error as Record<string, unknown>).code)
    : 'INTERNAL_ERROR'

  return {
    error: 'An internal error occurred',
    code,
    statusCode: 500,
    ...(isDev ? { detail: sanitizedMessage } : {}),
  }
}

/**
 * Format a hygienic error response for API routes.
 */
export function createHygienicErrorResponse(
  error: unknown,
  statusCode: number = 500
): NextResponse {
  const safeErr = sanitizeError(error)
  return NextResponse.json(
    {
      error: safeErr.error,
      code: safeErr.code,
      ...(safeErr.detail ? { detail: safeErr.detail } : {}),
    },
    {
      status: statusCode,
      headers: {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    }
  )
}
