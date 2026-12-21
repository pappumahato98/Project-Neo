'use client'

import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { apiFetch } from '@/lib/api'
import { cn } from '@/lib/utils'
import { normalizePhone, isValidPhone, isValidEmail } from '@/lib/validation'
import { usePropertyStore, useAuthStore } from '@/lib/store'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  User, Building2, Plus, Loader2, ShieldCheck, X,
} from 'lucide-react'
import { jumpToInvalidFields } from '@/components/shared/form-field'

// ─── types ────────────────────────────────────────────────────────────

export interface GuestProfileInput {
  id?: string
  title?: string | null
  firstName?: string
  lastName?: string
  category?: string | null
  companyName?: string | null
  vatPanNumber?: string | null
  address?: string | null
  city?: string | null
  country?: string | null
  phone?: string | null
  telephone?: string | null
  email?: string | null
  website?: string | null
  nationality?: string | null
  vipLevel?: string | null
}

export interface GuestProfileFormValues {
  title: string
  firstName: string
  lastName: string
  category: string
  companyName: string
  vatPanNumber: string
  address: string
  phone: string
  telephone: string
  email: string
  website: string
}

const BLANK: GuestProfileFormValues = {
  title: '', firstName: '', lastName: '', category: '',
  companyName: '', vatPanNumber: '', address: '',
  phone: '', telephone: '', email: '', website: '',
}

export const PROFILE_TITLES = ['Mr', 'Mrs', 'Miss', 'Ms', 'Dr', 'Prof'] as const

// ─── main dialog ──────────────────────────────────────────────────────

/**
 * Guest/Company Profile form — the ONE shared popup every module uses to
 * create (or edit) a profile (user request). Rendered from:
 *  • CRM ▸ Guest/Company Profile (New Profile / Edit)
 *  • POS customer-info search box
 *  • Front Desk existing-guest picker
 *  • HR & Payroll linkage
 *  • Events & Banquet organizer "+"
 *
 * Mandatory: Title, Category, Profile Name, Company Name, VAT/PAN, Address,
 * Phone. Optional: Telephone, Email, Website.
 */
export function GuestProfileFormDialog({
  open, onOpenChange, initial, presetName, presetCategory, presetVatPan, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  /** Editing an existing profile (id present) or pre-filling a new one. */
  initial?: GuestProfileInput | null
  /** Free-typed name handed over from a search box (new profile). */
  presetName?: string
  presetCategory?: string
  /** PAN/VAT digits handed over from a numeric company-search query. */
  presetVatPan?: string
  /** Called with the created/updated profile so the caller can link it. */
  onSaved?: (profile: GuestProfileInput) => void
}) {
  const qc = useQueryClient()
  const pid = usePropertyStore((s) => s.activeProperty?.id)
  const user = useAuthStore((s) => s.user)
  const isEdit = !!initial?.id

  const [values, setValues] = React.useState<GuestProfileFormValues>(BLANK)
  const [touched, setTouched] = React.useState<Record<string, boolean>>({})
  const [catOpen, setCatOpen] = React.useState(false)
  const [newCat, setNewCat] = React.useState('')

  React.useEffect(() => {
    if (open) {
      // one “Profile Name” box — prefill joins the stored first + last names
      const preset = initial
        ? `${initial.firstName ?? ''} ${initial.lastName ?? ''}`.trim()
        : (presetName ?? '')
      setValues({
        title: initial?.title ?? '',
        firstName: preset,
        lastName: '',
        category: initial?.category ?? presetCategory ?? '',
        companyName: initial?.companyName ?? '',
        vatPanNumber: initial?.vatPanNumber ?? presetVatPan ?? '',
        address: initial?.address ?? '',
        phone: initial?.phone ?? '',
        telephone: initial?.telephone ?? '',
        email: initial?.email ?? '',
        website: initial?.website ?? '',
      })
      setTouched({})
      setNewCat('')
    }
  }, [open, initial, presetName, presetCategory, presetVatPan])

  // categories — seeded defaults + custom ones (user request)
  const { data: catData } = useQuery({
    queryKey: ['guest-categories', pid],
    queryFn: () => apiFetch<{ categories: { id: string; name: string }[] }>('/api/guest-categories'),
    enabled: open,
  })
  const categories = catData?.categories ?? []

  const set = <K extends keyof GuestProfileFormValues>(k: K, v: GuestProfileFormValues[K]) =>
    setValues((s) => ({ ...s, [k]: v }))
  const touch = (k: string) => setTouched((t) => ({ ...t, [k]: true }))

  // ── live validation ──
  const phoneValid = values.phone === '' || isValidPhone(values.phone)
  const telValid = values.telephone === '' || isValidPhone(values.telephone)
  const emailValid = values.email === '' || isValidEmail(values.email)
  // Company name is only mandatory for company-like categories (Company, Bank, Agency…)
  const COMPANY_LIKE = ['company', 'bank', 'agency', 'travel agent', 'corporate']
  const isCompanyLike = COMPANY_LIKE.includes(values.category.trim().toLowerCase())
  const mandatoryOk =
    values.title !== ''
    && values.category !== ''
    && values.firstName.trim() !== ''
    && (!isCompanyLike || values.companyName.trim() !== '')
    && values.vatPanNumber.trim() !== ''
    && values.address.trim() !== ''
    && values.phone.trim() !== ''
  const formValid = mandatoryOk && phoneValid && telValid && emailValid

  const save = useMutation({
    mutationFn: async () => {
      if (!formValid) throw new Error('Fix the highlighted fields first')
      // one “Profile Name” box → split into first + last on save.
      // Single-word names (e.g. “Sita”) keep lastName EMPTY — never
      // duplicated — so every "first last" join renders the name once.
      const tokens = values.firstName.trim().split(/\s+/).filter(Boolean)
      const first = tokens[0] ?? ''
      const last = tokens.slice(1).join(' ')
      const payload = {
        title: values.title,
        firstName: first,
        lastName: last,
        category: values.category,
        companyName: values.companyName.trim(),
        vatPanNumber: values.vatPanNumber.trim(),
        address: values.address.trim(),
        phone: normalizePhone(values.phone),
        telephone: values.telephone.trim() ? normalizePhone(values.telephone) : null,
        email: values.email.trim() || null,
        website: values.website.trim() || null,
        // CRM housekeeping
        nationality: initial?.nationality ?? null,
        vipLevel: initial?.vipLevel ?? 'none',
      }
      if (isEdit && initial?.id) {
        return apiFetch<{ guest: GuestProfileInput }>(`/api/guests/${initial.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      }
      return apiFetch<{ guest: GuestProfileInput }>('/api/guests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    },
    onSuccess: (data) => {
      const profile = (data as { guest: GuestProfileInput }).guest
      toast.success(isEdit
        ? `Profile updated — ${profile.firstName} ${profile.lastName}`
        : `Profile created — ${profile.firstName} ${profile.lastName}`)
      void qc.invalidateQueries({ queryKey: ['guest-categories', pid] })
      void qc.invalidateQueries({ queryKey: ['guests', pid] })
      void qc.invalidateQueries({ queryKey: ['crm-guests'] })
      void qc.invalidateQueries({ queryKey: ['guests-search', pid] })
      onSaved?.(profile)
      onOpenChange(false)
    },
    onError: (e: Error) => toast.error(e.message || 'Could not save the profile'),
  })

  const createCategory = useMutation({
    mutationFn: async () => {
      const name = newCat.trim()
      if (!name) throw new Error('Type a category name first')
      return apiFetch<{ category: { id: string; name: string } }>('/api/guest-categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
    },
    onSuccess: (data) => {
      toast.success(`Category added — ${data.category.name}`)
      set('category', data.category.name)
      setNewCat('')
      setCatOpen(false)
      void qc.invalidateQueries({ queryKey: ['guest-categories', pid] })
    },
    onError: (e: Error) => toast.error(e.message || 'Could not add the category'),
  })

  const mark = (ok: boolean) => cn(
    'h-9 rounded-lg text-[13px]',
    !ok && 'border-rose-400 focus-visible:ring-rose-400 dark:border-rose-700',
  )
  const err = (k: string) => touched[k] === true

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isEdit ? <User className="size-4" /> : <Plus className="size-4" />}
            {isEdit ? 'Edit Guest/Company Profile' : 'New Guest/Company Profile'}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Update the profile — changes save directly to the Guest CRM.'
              : 'Create a Guest/Company Profile. Fields marked * are required.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          {/* Title (Mr/Mrs/Miss) — mandatory selector */}
          <div className="space-y-1.5">
            <Label className="text-[11px] text-muted-foreground">Title <span className="text-rose-500">*</span></Label>
            <Select value={values.title} onValueChange={(v) => set('title', v)}>
              <SelectTrigger
                className={cn('h-9 rounded-lg text-[13px]', err('title') && !values.title && 'border-rose-400')}
                aria-label="Title"
                aria-invalid={err('title') && !values.title ? true : undefined}
              >
                <SelectValue placeholder="Mr / Mrs / Miss" />
              </SelectTrigger>
              <SelectContent>
                {PROFILE_TITLES.map((t) => (
                  <SelectItem key={t} value={t} className="text-[13px]">{t}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {err('title') && !values.title && (
              <p className="text-[11px] font-medium text-rose-600">Title is required</p>
            )}
          </div>

          {/* Category — mandatory selector with "+" create */}
          <div className="space-y-1.5">
            <Label className="text-[11px] text-muted-foreground">Category <span className="text-rose-500">*</span></Label>
            <div className="flex gap-1.5">
              <Select value={values.category} onValueChange={(v) => set('category', v)}>
                <SelectTrigger
                  className={cn('h-9 flex-1 rounded-lg text-[13px]', err('category') && !values.category && 'border-rose-400')}
                  aria-label="Category"
                  aria-invalid={err('category') && !values.category ? true : undefined}
                >
                  <SelectValue placeholder="Individual / Company…" />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={c.name} className="text-[13px]">{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-9 shrink-0 rounded-lg"
                aria-label="Create new category"
                title="Create a new category"
                onClick={() => setCatOpen((v) => !v)}
              >
                <Plus className="size-4" />
              </Button>
            </div>
            {catOpen && (
              <div className="flex gap-1.5 rounded-lg border bg-muted/30 p-1.5">
                <Input
                  autoFocus
                  value={newCat}
                  onChange={(e) => setNewCat(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); createCategory.mutate() } }}
                  placeholder="New category name (e.g. Travel Agent)"
                  className="h-8 rounded-lg text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-8 gap-1 rounded-lg px-2.5 text-xs"
                  disabled={createCategory.isPending}
                  onClick={() => createCategory.mutate()}
                >
                  {createCategory.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                  Add
                </Button>
              </div>
            )}
            {err('category') && !values.category && (
              <p className="text-[11px] font-medium text-rose-600">Category is required</p>
            )}
          </div>

          {/* Profile Name — mandatory */}
          <div className="space-y-1.5">
            <Label htmlFor="gp-name" className="text-[11px] text-muted-foreground">Profile Name <span className="text-rose-500">*</span></Label>
            <Input
              id="gp-name"
              value={values.firstName}
              onChange={(e) => set('firstName', e.target.value)}
              onBlur={() => touch('firstName')}
              placeholder="Full name (e.g. Rajesh Adhikari)"
              className={mark(!!values.firstName.trim() || !err('firstName'))}
              aria-invalid={err('firstName') && !values.firstName.trim() ? true : undefined}
            />
            {err('firstName') && !values.firstName.trim() && (
              <p className="text-[11px] font-medium text-rose-600">Profile name is required</p>
            )}
          </div>

          {/* Company Name — mandatory only for company-like categories */}
          <div className="space-y-1.5">
            <Label htmlFor="gp-company" className="text-[11px] text-muted-foreground">
              Company Name {isCompanyLike ? <span className="text-rose-500">*</span> : <span className="text-muted-foreground/70">(optional)</span>}
            </Label>
            <div className="relative">
              <Input
                id="gp-company"
                value={values.companyName}
                onChange={(e) => set('companyName', e.target.value)}
                onBlur={() => touch('companyName')}
                placeholder={isCompanyLike ? 'Company / organisation' : 'Company / organisation (optional)'}
                className={cn('pr-7', mark(!!values.companyName.trim() || !err('companyName') || !isCompanyLike))}
                aria-invalid={isCompanyLike && err('companyName') && !values.companyName.trim() ? true : undefined}
              />
              {values.companyName.trim() && (
                <ShieldCheck className="absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-emerald-600" aria-label="Provided" />
              )}
            </div>
            {isCompanyLike && err('companyName') && !values.companyName.trim() && (
              <p className="text-[11px] font-medium text-rose-600">Company name is required for this category</p>
            )}
          </div>

          {/* VAT / PAN — mandatory */}
          <div className="space-y-1.5">
            <Label htmlFor="gp-vatpan" className="text-[11px] text-muted-foreground">VAT / PAN Number <span className="text-rose-500">*</span></Label>
            <Input
              id="gp-vatpan"
              inputMode="numeric"
              value={values.vatPanNumber}
              onChange={(e) => set('vatPanNumber', e.target.value)}
              onBlur={() => touch('vatPanNumber')}
              placeholder="e.g. 601234567"
              className={mark(!!values.vatPanNumber.trim() || !err('vatPanNumber'))}
              aria-invalid={err('vatPanNumber') && !values.vatPanNumber.trim() ? true : undefined}
            />
            {err('vatPanNumber') && !values.vatPanNumber.trim() && (
              <p className="text-[11px] font-medium text-rose-600">VAT/PAN number is required</p>
            )}
          </div>

          {/* Address — mandatory */}
          <div className="space-y-1.5">
            <Label htmlFor="gp-address" className="text-[11px] text-muted-foreground">Address <span className="text-rose-500">*</span></Label>
            <Input
              id="gp-address"
              value={values.address}
              onChange={(e) => set('address', e.target.value)}
              onBlur={() => touch('address')}
              placeholder="Street, city"
              className={mark(!!values.address.trim() || !err('address'))}
              aria-invalid={err('address') && !values.address.trim() ? true : undefined}
            />
            {err('address') && !values.address.trim() && (
              <p className="text-[11px] font-medium text-rose-600">Address is required</p>
            )}
          </div>

          {/* Phone — mandatory, validated */}
          <div className="space-y-1.5">
            <Label htmlFor="gp-phone" className="text-[11px] text-muted-foreground">Phone No. <span className="text-rose-500">*</span></Label>
            <div className="relative">
              <Input
                id="gp-phone"
                type="tel"
                inputMode="tel"
                value={values.phone}
                onChange={(e) => set('phone', e.target.value)}
                onBlur={() => touch('phone')}
                placeholder="+977 98XXXXXXXX"
                aria-invalid={err('phone') && (!values.phone.trim() || !phoneValid) ? true : undefined}
                className={cn('pr-7', mark(phoneValid && (!!values.phone.trim() || !err('phone'))))}
              />
              {values.phone && phoneValid && (
                <ShieldCheck className="absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-emerald-600" aria-label="Valid phone number" />
              )}
            </div>
            {err('phone') && !values.phone.trim() && (
              <p className="text-[11px] font-medium text-rose-600">Phone number is required</p>
            )}
            {err('phone') && values.phone.trim() && !phoneValid && (
              <p className="text-[11px] font-medium text-rose-600">10 digits, optionally with + country code</p>
            )}
          </div>

          {/* Telephone — optional landline */}
          <div className="space-y-1.5">
            <Label htmlFor="gp-telephone" className="text-[11px] text-muted-foreground">
              Telephone No. <span className="text-muted-foreground/70">(optional)</span>
            </Label>
            <Input
              id="gp-telephone"
              type="tel"
              inputMode="tel"
              value={values.telephone}
              onChange={(e) => set('telephone', e.target.value)}
              placeholder="01-4XXXXXX"
              aria-invalid={touched.telephone && !telValid ? true : undefined}
              className={mark(telValid)}
            />
            {touched.telephone && !telValid && (
              <p className="text-[11px] font-medium text-rose-600">Enter a valid telephone number</p>
            )}
          </div>

          {/* Email — optional */}
          <div className="space-y-1.5">
            <Label htmlFor="gp-email" className="text-[11px] text-muted-foreground">
              Email <span className="text-muted-foreground/70">(optional)</span>
            </Label>
            <div className="relative">
              <Input
                id="gp-email"
                type="email"
                inputMode="email"
                value={values.email}
                onChange={(e) => set('email', e.target.value)}
                onBlur={() => touch('email')}
                placeholder="name@example.com"
                aria-invalid={err('email') && !emailValid ? true : undefined}
                className={cn('pr-7', mark(emailValid))}
              />
              {values.email && emailValid && (
                <ShieldCheck className="absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-emerald-600" aria-label="Valid email" />
              )}
            </div>
            {err('email') && !emailValid && (
              <p className="text-[11px] font-medium text-rose-600">Enter a valid email address</p>
            )}
          </div>

          {/* Website — optional */}
          <div className="space-y-1.5">
            <Label htmlFor="gp-website" className="text-[11px] text-muted-foreground">
              Website <span className="text-muted-foreground/70">(optional)</span>
            </Label>
            <Input
              id="gp-website"
              value={values.website}
              onChange={(e) => set('website', e.target.value)}
              placeholder="www.example.com"
              className="h-9 rounded-lg text-[13px]"
            />
          </div>
        </div>

        <DialogFooter className="mt-1 gap-2">
          <Button variant="outline" className="rounded-lg" onClick={() => onOpenChange(false)}>
            <X className="mr-1 size-3.5" /> Cancel
          </Button>
          <Button
            className="rounded-lg"
            disabled={save.isPending}
            onClick={() => {
              // validate on save — mark everything touched so the inline
              // errors appear NEXT TO each field, then shake + screen-jump
              setTouched({
                title: true,
                category: true,
                firstName: true,
                companyName: true,
                vatPanNumber: true,
                address: true,
                phone: true,
                telephone: true,
                email: true,
              })
              if (!formValid) {
                requestAnimationFrame(() => jumpToInvalidFields())
                return
              }
              save.mutate()
            }}
          >
            {save.isPending
              ? <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              : isEdit ? <User className="mr-1.5 size-3.5" /> : <Building2 className="mr-1.5 size-3.5" />}
            {isEdit ? 'Save changes' : 'Create profile'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
