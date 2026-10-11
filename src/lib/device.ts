/**
 * Device fingerprinting for property selection persistence.
 * Uses a combination of browser characteristics to identify a device
 * without requiring any external libraries or invasive tracking.
 */

/**
 * Generate a lightweight device fingerprint based on browser characteristics.
 * This is NOT a tracking fingerprint — it's used solely to remember
 * which property a user selected on this specific device/browser.
 * 
 * Components: userAgent + screen resolution + timezone + language + platform
 * These are stable across page reloads but may differ between devices/browsers.
 */
export function getDeviceFingerprint(): string {
  if (typeof window === 'undefined') return 'server'
  
  const components = [
    navigator.userAgent,
    `${screen.width}x${screen.height}x${screen.colorDepth}`,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    navigator.language,
    navigator.platform,
    // Hardware hints (optional — may be undefined in some browsers)
    String(navigator.hardwareConcurrency ?? ''),
    String(navigator.deviceMemory ?? ''),
  ]
  
  const raw = components.join('|')
  
  // Simple hash (djb2) — fast, no crypto needed for this use case
  let hash = 5381
  for (let i = 0; i < raw.length; i++) {
    hash = ((hash << 5) + hash + raw.charCodeAt(i)) & 0xffffffff
  }
  
  return `dev_${hash.toString(36)}`
}

/**
 * Storage key for device-specific property selection.
 * Format: meridian-device-prop:{userId}:{deviceFingerprint}
 */
function getStorageKey(userId: string, deviceFp: string): string {
  return `meridian-device-prop:${userId}:${deviceFp}`
}

/**
 * Check if this device has already selected a property for this user.
 * Returns the property ID if found, null otherwise.
 */
export function getDevicePropertySelection(userId: string): string | null {
  if (typeof window === 'undefined') return null
  const deviceFp = getDeviceFingerprint()
  const key = getStorageKey(userId, deviceFp)
  return localStorage.getItem(key)
}

/**
 * Save the property selection for this device and user.
 * This persists across browser sessions (unlike sessionStorage).
 */
export function setDevicePropertySelection(userId: string, propertyId: string): void {
  if (typeof window === 'undefined') return
  const deviceFp = getDeviceFingerprint()
  const key = getStorageKey(userId, deviceFp)
  localStorage.setItem(key, propertyId)
}

/**
 * Clear the device property selection (used on logout).
 * Only clears for the current device — other devices retain their selections.
 */
export function clearDevicePropertySelection(userId: string): void {
  if (typeof window === 'undefined') return
  const deviceFp = getDeviceFingerprint()
  const key = getStorageKey(userId, deviceFp)
  localStorage.removeItem(key)
}

/**
 * Get all device property selections for a user.
 * Returns a map of device fingerprints to property IDs.
 */
export function getAllDevicePropertySelections(userId: string): Record<string, string> {
  if (typeof window === 'undefined') return {}
  const prefix = `meridian-device-prop:${userId}:`
  const result: Record<string, string> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key && key.startsWith(prefix)) {
      const deviceFp = key.slice(prefix.length)
      const propertyId = localStorage.getItem(key)
      if (propertyId) {
        result[deviceFp] = propertyId
      }
    }
  }
  return result
}
