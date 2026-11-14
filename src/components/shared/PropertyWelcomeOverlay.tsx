'use client'

import React from 'react'
import { Building2, MapPin, ChevronRight, SkipForward, Star } from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePropertyStore, useAuthStore } from '@/lib/store'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'

interface PropertyWelcomeOverlayProps {
  onDismiss: () => void
}

export function PropertyWelcomeOverlay({ onDismiss }: PropertyWelcomeOverlayProps) {
  const { activeProperty, properties } = usePropertyStore()
  const { user } = useAuthStore()

  const displayRole = user?.role === 'admin' ? 'Administrator' : user?.role === 'gm' ? 'General Manager' : 'Manager'
  const defaultProperty = properties[0] || activeProperty

  const handleSkip = () => {
    const profileName = `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || 'Unknown'
    toast.success(`Default property: ${defaultProperty.name}`, {
      description: `Set as default by ${displayRole} profile (${profileName}) · Code: ${defaultProperty.code} · ${defaultProperty.city || 'N/A'}`,
      duration: 5000,
    })
    onDismiss()
  }

  const handleContinue = () => {
    onDismiss()
  }

  return (
    /* scrollable on short/landscape viewports — the card is ~520px tall;
       with a plain flex-center on a 360px-high screen the Skip/Continue
       buttons sat below the fold and the overlay itself couldn't scroll. */
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain">
      {/* Blurred backdrop */}
      <div className="absolute inset-0 bg-background/80 backdrop-blur-md" />

      {/* Welcome card */}
      <div className="relative z-10 flex min-h-full items-center justify-center py-6">
        <div className="relative z-10 w-full max-w-md mx-4 animate-in fade-in zoom-in-95 duration-300">
        <div className="bg-card border border-border rounded-2xl shadow-2xl overflow-hidden">
          {/* Header gradient */}
          <div className="bg-gradient-to-br from-amber-500 to-amber-700 px-6 py-8 text-center text-white">
            <div className="mx-auto flex size-14 items-center justify-center rounded-xl bg-white/20 backdrop-blur-sm mb-4">
              <Building2 className="size-7" />
            </div>
            <h2 className="text-xl font-bold tracking-tight">Welcome to Dashboard</h2>
            <p className="text-amber-100 text-sm mt-1">
              {activeProperty.name}
            </p>
            <div className="flex items-center justify-center gap-1.5 mt-2">
              <MapPin className="size-3 text-amber-200" />
              <span className="text-amber-200 text-xs">{activeProperty.city}</span>
              <span className="text-amber-200/50 text-xs">•</span>
              <span className="font-mono text-xs text-amber-200">{activeProperty.code}</span>
            </div>
          </div>

          {/* Property info */}
          <div className="px-6 py-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-900/30">
                  <Building2 className="size-5 text-amber-600 dark:text-amber-400" />
                </div>
                <div>
                  <p className="font-semibold text-sm">{activeProperty.name}</p>
                  <div className="flex items-center gap-1 mt-0.5">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star key={i} className="size-2.5 fill-amber-400 text-amber-400" />
                    ))}
                    <span className="text-[10px] text-muted-foreground ml-1">Hotel</span>
                  </div>
                </div>
              </div>
              <Badge variant="outline" className="bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400 border-0 text-[10px] px-2 py-0.5">
                Active
              </Badge>
            </div>

            <div className="bg-muted/50 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Welcome</span>
                <span className="font-medium">{user?.firstName} {user?.lastName}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Role</span>
                <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-0 bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300">
                  {displayRole}
                </Badge>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Active Property</span>
                <span className="font-mono font-medium">{activeProperty.code}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Default Property</span>
                <span className="font-medium text-emerald-600 dark:text-emerald-400">{defaultProperty.name} ({defaultProperty.code})</span>
              </div>
            </div>

            {/* Available Properties */}
            {properties.length > 1 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Available Properties</p>
                <div className="space-y-1.5">
                  {properties.map((prop) => (
                    <div
                      key={prop.id}
                      className={cn(
                        'flex items-center justify-between rounded-lg px-3 py-2 text-xs transition-colors',
                        prop.id === activeProperty.id
                          ? 'bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800'
                          : 'bg-muted/30 border border-transparent'
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <Building2 className="size-3.5 text-muted-foreground" />
                        <span className="font-medium">{prop.name}</span>
                        <span className="text-muted-foreground font-mono">({prop.code})</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {prop.id === defaultProperty.id && (
                          <Badge variant="outline" className="text-[9px] px-1 py-0 border-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400">
                            Default
                          </Badge>
                        )}
                        {prop.id === activeProperty.id && (
                          <Badge variant="outline" className="text-[9px] px-1 py-0 border-0 bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400">
                            Active
                          </Badge>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Action buttons */}
          <div className="px-6 pb-6 space-y-2">
            <Button
              className="w-full bg-gradient-to-r from-amber-500 to-amber-700 hover:from-amber-600 hover:to-amber-800 text-white shadow-lg shadow-amber-500/20"
              size="lg"
              onClick={handleContinue}
            >
              Continue to Dashboard
              <ChevronRight className="size-4 ml-1" />
            </Button>
            <Button
              variant="ghost"
              className="w-full text-muted-foreground hover:text-foreground"
              size="sm"
              onClick={handleSkip}
            >
              <SkipForward className="size-3.5 mr-1.5" />
              Skip — Use default property
            </Button>
          </div>
        </div>
        </div>
      </div>
    </div>
  )
}
