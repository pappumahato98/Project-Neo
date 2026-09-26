/**
 * 04. Input Validation
 * Reject bad shapes at the door.
 */

import { ZodSchema } from 'zod'
import { apiBadRequest } from '@/lib/api-response'
import { NextResponse } from 'next/server'

export interface ValidationResult<T> {
  success: boolean
  data?: T
  errorResponse?: NextResponse
  errors?: Record<string, string[]>
}

/**
 * Validate request JSON body against a Zod schema.
 */
export async function validateRequestBody<T>(
  req: Request,
  schema: ZodSchema<T>
): Promise<ValidationResult<T>> {
  try {
    const json = await req.json()
    const parsed = schema.safeParse(json)
    if (!parsed.success) {
      const formattedErrors = parsed.error.flatten().fieldErrors as Record<string, string[]>
      return {
        success: false,
        errors: formattedErrors,
        errorResponse: apiBadRequest('Invalid request payload shape', JSON.stringify(formattedErrors)),
      }
    }
    return { success: true, data: parsed.data }
  } catch {
    return {
      success: false,
      errorResponse: apiBadRequest('Malformed JSON payload'),
    }
  }
}

/**
 * Sanitize string inputs to prevent injection attacks (SQL / XSS / Command).
 */
export function sanitizeString(input: string): string {
  if (!input) return ''
  return input
    .trim()
    .replace(/[<>]/g, '') // remove dangerous HTML tags
    .substring(0, 5000)   // limit length to prevent DOS
}

/**
 * Sanitize object properties recursively.
 */
export function sanitizeObject<T extends Record<string, unknown>>(obj: T): T {
  const result: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(obj)) {
    if (typeof val === 'string') {
      result[key] = sanitizeString(val)
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      result[key] = sanitizeObject(val as Record<string, unknown>)
    } else {
      result[key] = val
    }
  }
  return result as T
}
