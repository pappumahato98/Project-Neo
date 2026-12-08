'use client'

import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'

/**
 * Feature flag `welcome_property_switcher` — gates the first-login property
 * selection welcome screen (PropertySelectorDialog in page.tsx) AND the
 * PropertyWelcomeOverlay in app-shell. Served by GET /api/properties as
 * `welcomePropertySwitcherEnabled` so the client can read it before the
 * AppShell mounts (the same request the property store already makes).
 */

interface PropertiesResponse {
  properties: unknown[]
  activePropertyId?: string
  welcomePropertySwitcherEnabled?: boolean
}

export const WELCOME_PROPERTY_SWITCHER_QUERY_KEY = ['config', 'welcome-property-switcher'] as const

export function useWelcomePropertySwitcher(options?: { enabled?: boolean }) {
  const query = useQuery({
    queryKey: WELCOME_PROPERTY_SWITCHER_QUERY_KEY,
    queryFn: async () => {
      const data = await apiFetch<PropertiesResponse>('/api/properties')
      // Missing field (older payload) → treat as enabled (previous behavior)
      return data.welcomePropertySwitcherEnabled !== false
    },
    enabled: options?.enabled ?? true,
    staleTime: 30_000,
    retry: 1,
  })

  return {
    // Safe default: ENABLED while loading / on error — preserves the
    // pre-flag behavior until the server value is known.
    enabled: query.data ?? true,
    isLoading: query.isLoading,
  }
}
