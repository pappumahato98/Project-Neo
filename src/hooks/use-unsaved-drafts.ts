'use client'

/**
 * Unsaved-work protection — the backbone of the No-Internet state.
 *
 * Screens that build up work over time (a POS order cart, a long form,
 * a folio posting…) register a "draft". The draft is mirrored to
 * localStorage (debounced) so that a page refresh, a crash, a stale
 * bundle reload — or going fully offline — never loses it.
 *
 *   const draft = useDraft('pos:terminal:prop-1', { cart, outletId, … }, {
 *     enabled: cart.length > 0,
 *   })
 *   draft.restore()   → the last persisted value (or null)
 *   draft.markSaved() → clear the draft + remove it from the unsaved count
 *
 * The global NetworkStatusBanner and SessionExpiredDialog read
 * useUnsavedDrafts() to show "2 unsaved orders are protected locally".
 */

import * as React from 'react'

const PREFIX = 'meridian-draft:'

// ─── Registry (module-level, subscribable) ────────────────────────

type RegistryListener = (keys: string[]) => void

const dirtyKeys = new Set<string>()
const listeners = new Set<RegistryListener>()

function emit() {
  const keys = [...dirtyKeys]
  for (const l of listeners) l(keys)
}

function subscribe(listener: RegistryListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): string[] {
  return DIRTY_CACHE ??= [...dirtyKeys]
}

let DIRTY_CACHE: string[] | null = null

function markDirty(key: string) {
  dirtyKeys.add(key)
  DIRTY_CACHE = null
  emit()
}

function markClean(key: string) {
  dirtyKeys.delete(key)
  DIRTY_CACHE = null
  emit()
}

/** Live list of unsaved draft keys — re-renders when drafts change. */
export function useUnsavedDrafts(): string[] {
  return React.useSyncExternalStore(subscribe, getSnapshot, () => EMPTY)
}

const EMPTY: string[] = []

/** Convenience — just the count. */
export function useUnsavedDraftsCount(): number {
  return useUnsavedDrafts().length
}

// ─── Storage helpers (survive refresh + offline) ───────────────────

export function writeDraftStorage(key: string, data: unknown): boolean {
  if (typeof window === 'undefined') return false
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), data }))
    return true
  } catch {
    return false // quota / private mode — best effort only
  }
}

export function readDraftStorage<T>(key: string): { at: number; data: T } | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(PREFIX + key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at: number; data: T }
    if (!parsed || typeof parsed.at !== 'number') return null
    return parsed
  } catch {
    return null
  }
}

export function clearDraftStorage(key: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(PREFIX + key)
  } catch {}
  markClean(key)
}

export function listDraftKeys(): string[] {
  if (typeof window === 'undefined') return []
  const keys: string[] = []
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i)
      if (k?.startsWith(PREFIX)) keys.push(k.slice(PREFIX.length))
    }
  } catch {}
  return keys
}

// ─── useDraft — declarative draft for a screen ────────────────────

export interface UseDraftOptions {
  /** Don't persist while false (e.g. empty cart) */
  enabled?: boolean
  /** Debounce window for writes (default 500 ms) */
  debounceMs?: number
}

export interface DraftHandle<T> {
  /** The last persisted value (null when nothing was saved). */
  restore: () => { at: number; data: T } | null
  /** Call when the work is committed — clears storage + unsaved badge. */
  markSaved: () => void
  /** Force a write right now. */
  flush: () => void
  /** True while there is uncommitted work mirrored locally. */
  dirty: boolean
}

export function useDraft<T>(
  key: string,
  value: T,
  options: UseDraftOptions = {},
): DraftHandle<T> {
  const { enabled = true, debounceMs = 500 } = options
  const valueRef = React.useRef(value)
  const [dirty, setDirty] = React.useState(false)

  // Keep the ref current — inside an effect, never during render.
  React.useEffect(() => {
    valueRef.current = value
    if (!enabled) return
    setDirty(true)
    markDirty(key)
    const t = setTimeout(() => {
      writeDraftStorage(key, value)
    }, debounceMs)
    return () => clearTimeout(t)
  }, [key, value, enabled, debounceMs])

  // On unmount, do a final synchronous write so nothing is lost.
  React.useEffect(() => {
    return () => {
      if (enabled) writeDraftStorage(key, valueRef.current)
    }
  }, [key, enabled])

  const handle = React.useMemo<DraftHandle<T>>(() => ({
    restore: () => readDraftStorage<T>(key),
    markSaved: () => {
      clearDraftStorage(key)
      setDirty(false)
    },
    flush: () => writeDraftStorage(key, valueRef.current),
    dirty,
  }), [key, dirty])

  return handle
}
