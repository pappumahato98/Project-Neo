'use client'

import React, { useState, useEffect } from 'react'
import {
  Building2, MapPin, Star, Check, ChevronRight, Shield,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePropertyStore, useSettingsStore, useAuthStore } from '@/lib/store'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'

interface PropertySelectorDialogProps {
  onSelect: () => void
}

export function PropertySelectorDialog({ onSelect }: PropertySelectorDialogProps) {
  const { activeProperty, properties, setActiveProperty } = usePropertyStore()
  const { saveToBackend } = useSettingsStore()
  const { user } = useAuthStore()

  // Track the property the user has selected (defaults to activeProperty)
  const [selectedId, setSelectedId] = useState(() => activeProperty?.id ?? '')
  const selectedProperty = properties.find(p => p.id === selectedId) ?? activeProperty

  // On mount, check IP-based property preference from the backend
  // If the user has previously selected a property from this IP, auto-select it
  useEffect(() => {
    const checkIpPreference = async () => {
      try {
        const data = await apiFetch<{ propertyId: string | null; source: string | null }>(
          '/api/auth/property-preference'
        )
        if (data?.propertyId && properties.some(p => p.id === data.propertyId)) {
          setSelectedId(data.propertyId)
        }
      } catch {
        // Ignore — just use default activeProperty
      }
    }
    checkIpPreference()
  }, [properties])

  const handleSelect = (property: typeof properties[0]) => {
    setSelectedId(property.id)
  }

  const handleContinue = () => {
    const property = properties.find(p => p.id === selectedId)
    if (property) {
      setActiveProperty(property)
      saveToBackend({ hotelName: property.name, hotelCode: property.code, city: property.city } as any)
      // Save property preference to backend (IP-based) for auto-select on re-login
      apiFetch('/api/auth/property-preference', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyId: property.id }),
      }).catch(() => {}) // non-blocking
    }
    onSelect()
  }

  const ROLE_LEVELS: Record<string, number> = { admin: 5, gm: 4, manager: 3, supervisor: 2, staff: 1 }
  const isAdmin = (ROLE_LEVELS[user?.role?.toLowerCase() ?? ''] ?? 0) >= 4
  const roleLabel = user?.role === 'admin' ? 'Administrator' : user?.role === 'gm' ? 'General Manager' : 'Manager'

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 p-4">
      <div className="w-full max-w-lg space-y-6">
        <div className="text-center space-y-3">
          <div className="mx-auto flex size-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-lg shadow-amber-500/25">
            <Building2 className="size-8" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Select Property</h1>
          <p className="text-sm text-muted-foreground">
            Welcome back, <span className="font-medium">{user?.firstName} {user?.lastName}</span>
          </p>
          {isAdmin && (
            <Badge variant="outline" className="bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300 border-0">
              <Shield className="size-3 mr-1" />
              {roleLabel} — Full Access
            </Badge>
          )}
        </div>

        <div className="space-y-3">
          {properties.map((property) => {
            const isSelected = selectedId === property.id
            const wasLastUsed = activeProperty.id === property.id
            return (
              <Card
                key={property.id}
                className={cn(
                  'cursor-pointer transition-all duration-200 hover:shadow-md hover:border-amber-300 dark:hover:border-amber-700',
                  isSelected && 'border-amber-400 dark:border-amber-600 bg-amber-50/50 dark:bg-amber-950/20',
                )}
                onClick={() => handleSelect(property)}
              >
                <CardContent className="p-4">
                  <div className="flex items-center gap-4">
                    <div className={cn(
                      'flex size-12 items-center justify-center rounded-xl shrink-0',
                      isSelected
                        ? 'bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-sm'
                        : 'bg-muted text-muted-foreground',
                    )}>
                      <Building2 className="size-6" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold truncate">{property.name}</h3>
                        {wasLastUsed && !isSelected && (
                          <Badge variant="outline" className="bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-0 text-[10px] px-1.5 py-0">
                            Last Used
                          </Badge>
                        )}
                        {isSelected && (
                          <Badge variant="outline" className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300 border-0 text-[10px] px-1.5 py-0">
                            <Check className="size-2.5 mr-0.5" />
                            Selected
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-1 text-sm text-muted-foreground">
                        <MapPin className="size-3.5" />
                        <span>{property.city}</span>
                        <span className="text-muted-foreground/50">•</span>
                        <span className="font-mono text-xs">{property.code}</span>
                      </div>
                      <div className="flex items-center gap-0.5 mt-1">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star key={i} className={cn('size-3', i < 5 ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/30')} />
                        ))}
                      </div>
                    </div>
                    <ChevronRight className="size-5 text-muted-foreground/50 shrink-0" />
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>

        <div className="flex flex-col items-center gap-2">
          <Button
            size="lg"
            className="bg-gradient-to-r from-amber-500 to-amber-700 hover:from-amber-600 hover:to-amber-800 text-white shadow-lg shadow-amber-500/25 min-w-[200px]"
            onClick={handleContinue}
          >
            Continue to Dashboard
            <ChevronRight className="size-4 ml-1" />
          </Button>

        </div>
      </div>
    </div>
  )
}
