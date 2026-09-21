/**
 * Permission Event Bus — In-memory event emitter for real-time
 * permission change notifications via SSE.
 *
 * When staff permissions are updated or reset, the API route pushes
 * an event here, and all connected SSE clients receive it instantly.
 */

export interface PermissionChangeEvent {
  id: string
  type: 'permission_update' | 'permission_reset' | 'role_change'
  userId: string
  userName: string
  userEmail: string
  userRole: string
  changedBy: string
  changedByName: string
  feature?: string
  oldLevel?: string
  newLevel?: string
  timestamp: string
}

type Listener = (event: PermissionChangeEvent) => void

// ─── In-memory event bus ────────────────────────────────────────
const listeners = new Set<Listener>()
const recentEvents: PermissionChangeEvent[] = []
const MAX_RECENT = 100

/**
 * Emit a permission change event to all connected SSE clients.
 */
export function emitPermissionEvent(event: PermissionChangeEvent): void {
  // Store in recent history (for new connections to catch up)
  recentEvents.unshift(event)
  if (recentEvents.length > MAX_RECENT) {
    recentEvents.pop()
  }

  // Notify all listeners
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (err) {
      console.error('[PermissionEventBus] Listener error:', err)
    }
  }
}

/**
 * Subscribe to permission change events.
 * Returns an unsubscribe function.
 */
export function onPermissionEvent(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Get recent events (for new SSE connections to replay).
 */
export function getRecentPermissionEvents(): PermissionChangeEvent[] {
  return [...recentEvents]
}

/**
 * Get the number of connected listeners.
 */
export function getListenerCount(): number {
  return listeners.size
}
