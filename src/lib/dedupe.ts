/*
 * Duplicate blocking (user request): products must never be duplicated
 * by name, and CRM profiles (guests / companies) must never be
 * duplicated by (name + phone no/mobile) or (name + VAT/PAN) anywhere
 * they are created or edited in the project.
 *
 * This module is SERVER-SAFE and dependency-light (only normalizePhone
 * from lib/validation) so every API route can share the exact same
 * comparison rules:
 *   • names compare case-insensitively with collapsed whitespace
 *     ("Milk  1L" === "milk 1l");
 *   • phones compare digit-normalized ("+977-98-1234" === "981234")
 *     across the mobile (phone) and landline (telephone) columns;
 *   • VAT/PAN compares case-insensitively trimmed.
 */

import { normalizePhone } from '@/lib/validation'

/** Case/space-insensitive comparison key for names. */
export const nameKey = (s: unknown): string =>
  String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Case/space-insensitive key for VAT/PAN / ID-style codes. */
export const codeKey = (s: unknown): string =>
  String(s ?? '').toLowerCase().replace(/\s+/g, '').trim()

export interface NameClashEntry {
  id: string
  name: string
}

/**
 * Find an existing entry whose name matches `candidate`
 * (case/space-insensitive). Pass `excludeId` when editing so the
 * record being edited never clashes with itself. Returns the clashing
 * entry, or null.
 */
export function findNameClash(
  entries: NameClashEntry[],
  candidate: string,
  excludeId?: string,
): NameClashEntry | null {
  const key = nameKey(candidate)
  if (!key) return null
  for (const e of entries) {
    if (excludeId && e.id === excludeId) continue
    if (nameKey(e.name) === key) return e
  }
  return null
}

export interface GuestLike {
  id: string
  firstName: string
  lastName?: string | null
  phone?: string | null
  telephone?: string | null
  vatPanNumber?: string | null
}

export interface GuestCandidate {
  firstName: string
  lastName?: string | null
  phone?: string | null
  telephone?: string | null
  vatPanNumber?: string | null
}

const phoneKey = (raw: unknown): string => normalizePhone(String(raw ?? ''))

/**
 * Duplicate CRM profile rule: same full name AND any of
 *   • the same phone (mobile `phone` ↔ landline `telephone` cross-match),
 *   • the same VAT/PAN,
 *   • the new profile carries neither phone nor VAT/PAN — nothing
 *     distinguishes it from the existing one.
 * Returns the clashing profile, or null.
 */
export function findGuestDuplicate(
  existing: GuestLike[],
  candidate: GuestCandidate,
  excludeId?: string,
): GuestLike | null {
  const key = nameKey(`${candidate.firstName ?? ''} ${candidate.lastName ?? ''}`)
  if (!key) return null
  const candPhone = phoneKey(candidate.phone) || phoneKey(candidate.telephone)
  const candVat = codeKey(candidate.vatPanNumber)
  for (const g of existing) {
    if (excludeId && g.id === excludeId) continue
    if (nameKey(`${g.firstName ?? ''} ${g.lastName ?? ''}`) !== key) continue
    const gPhone = phoneKey(g.phone) || phoneKey(g.telephone)
    const gVat = codeKey(g.vatPanNumber)
    if (candPhone && gPhone && candPhone === gPhone) return g
    if (candVat && gVat && candVat === gVat) return g
    if (!candPhone && !candVat) return g
  }
  return null
}

/** Human label for a guest-like record ("Hari Sharma"). */
export const guestLabel = (g: { firstName: string; lastName?: string | null }): string =>
  `${g.firstName ?? ''} ${g.lastName ?? ''}`.trim()
