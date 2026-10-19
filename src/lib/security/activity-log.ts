/**
 * Safe Activity Log Helper
 *
 * Prevents PrismaClientValidationError when creating ActivityLog entries.
 *
 * Root cause: Prisma has two create input types:
 *   - ActivityLogCreateInput (relation mode): has `property?`, `user?` — NO scalar FK fields
 *   - ActivityLogUncheckedCreateInput (scalar mode): has `userId`, `propertyId` — scalar FK fields
 *
 * When `userId` is undefined, Prisma can't match UncheckedCreateInput (requires `userId: string`),
 * falls back to CreateInput where `propertyId` doesn't exist → "Unknown argument `propertyId`".
 *
 * This helper ensures userId is always a valid string and only includes propertyId when valid.
 */

import { db } from '@/lib/db'

export interface SafeActivityLogInput {
  userId?: string | null
  userName: string
  action: string
  module: string
  details?: string | null
  ipAddress?: string | null
  propertyId?: string | null
}

/**
 * Safely create an ActivityLog entry.
 *
 * - Ensures userId is always a valid string (defaults to "system" if undefined/null)
 * - Only includes propertyId if it's a valid non-empty string (avoids FK violations)
 * - Never throws — errors are logged but don't crash the application
 */
export async function safeActivityLogCreate(input: SafeActivityLogInput): Promise<void> {
  try {
    const data: {
      userId: string
      userName: string
      action: string
      module: string
      details?: string | null
      ipAddress?: string | null
      propertyId?: string
    } = {
      userId: input.userId || 'system',
      userName: input.userName,
      action: input.action,
      module: input.module,
      details: input.details ?? undefined,
      ipAddress: input.ipAddress ?? undefined,
    }

    // Only include propertyId if it's a valid non-empty string
    // Since propertyId is now nullable (String?), omitting it sets it to NULL
    if (input.propertyId && typeof input.propertyId === 'string' && input.propertyId.trim() !== '') {
      data.propertyId = input.propertyId
    }

    await db.activityLog.create({ data })
  } catch (err) {
    // Never let activity logging crash the application
    console.error('[activity-log] Failed to create entry:', err instanceof Error ? err.message : String(err))
  }
}

/**
 * Fire-and-forget version — does not await the promise.
 * Use for non-critical logging where you don't need to wait for the DB write.
 */
export function logActivityAsync(input: SafeActivityLogInput): void {
  safeActivityLogCreate(input).catch(() => {})
}
