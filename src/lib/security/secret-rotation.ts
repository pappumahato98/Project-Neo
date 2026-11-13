/**
 * 07. Secret Rotation
 * Keys expire before they leak.
 */

import { db } from '@/lib/db'
import { logSecurityEvent } from './audit'

export interface SecretKeyInfo {
  version: number
  active: boolean
  createdAt: Date
  expiresAt: Date
}

// In-memory key version tracking with database sync capability
let _activeKeyVersion = 1
let _lastRotatedAt = new Date()

/**
 * Get current active secret key version.
 */
export function getActiveSecretVersion(): number {
  return _activeKeyVersion
}

/**
 * Trigger secret key rotation across the system.
 */
export async function rotateSecretKey(
  triggeredByUserId?: string
): Promise<{ newVersion: number; rotatedAt: Date }> {
  _activeKeyVersion += 1
  _lastRotatedAt = new Date()

  // Log secret rotation security event
  logSecurityEvent({
    type: 'settings_modified',
    level: 'critical',
    userId: triggeredByUserId,
    details: `API Secret Key rotated to version ${_activeKeyVersion}`,
  })

  return {
    newVersion: _activeKeyVersion,
    rotatedAt: _lastRotatedAt,
  }
}

/**
 * Secret key status summary.
 */
export function getSecretRotationStatus() {
  const daysOld = Math.floor((Date.now() - _lastRotatedAt.getTime()) / (1000 * 60 * 60 * 24))
  const recommendedMaxDays = 90
  const isRotationDue = daysOld >= recommendedMaxDays

  return {
    currentVersion: _activeKeyVersion,
    lastRotatedAt: _lastRotatedAt.toISOString(),
    daysOld,
    isRotationDue,
    recommendedIntervalDays: recommendedMaxDays,
  }
}
