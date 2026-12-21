'use client'

import { useState, useMemo, useEffect, useRef, useCallback, Fragment, type ComponentType } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { invalidate } from '@/lib/queryKeys'
import {
  ArrowLeft, User, Users, Building2, Plane,
  BedDouble, CreditCard, FileText, Sparkles, ChevronDown,
  Search, X, Loader2, CheckCircle2, AlertCircle, Phone,
  Mail, Globe, MapPin, Clock, Hash, BadgePercent, Crown,
  Building, Briefcase, Hotel, Minus, Plus, Save,
  ChevronRight, Pencil, Shield, Copy, Wifi, Car, Utensils,
  Tv, Dumbbell, Waves, Coffee, Eye, EyeOff, Star,
  CalendarCheck, Check, CheckIcon, ArrowRight, Moon, Receipt, Baby, Wallet,
  ClipboardList, Tag, ShieldCheck, TrendingUp, ListChecks, AlertTriangle, CalendarX,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Calendar } from '@/components/ui/calendar'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogClose,
} from '@/components/ui/dialog'
import { formatDate, formatDateShort, formatCurrency, nightsBetween, getTodayString, toDateOnly, fromDateOnly } from '@/lib/format'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { useAuthStore, usePropertyStore } from '@/lib/store'
import { EmptyState, FieldError, LoadingState, NoResultsInline, ValidationSummary } from '@/components/shared/states'
import { GuestProfileFormDialog, type GuestProfileInput } from '@/components/shared/guest-profile-form'
import { jumpToInvalidFields } from '@/components/shared/form-field'
import type { DateRange } from 'react-day-picker'

// ─── Types ────────────────────────────────────────────────────────────────

interface NewReservationDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (reservation: Record<string, unknown>) => void
}

// ── Data Types ──
interface RoomData {
  id: string
  number: string
  floor: number
  wing: string | null
  status: string
  typeId: string
  type: {
    id: string
    name: string
    code: string
    baseOccupancy: number
    maxOccupancy: number
    bedConfig: string
    areaSqFt: number | null
    view: string | null
    amenities: string | null
  }
}

interface RoomTypeData {
  id: string
  name: string
  code: string
  description: string | null
  baseOccupancy: number
  maxOccupancy: number
  bedConfig: string
  ratePlans: Array<{
    id: string
    name: string
    code: string
    baseRate: number
    channel: string | null
  }>
  roomCount: number
}

interface GuestData {
  id: string
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
  nationality: string | null
  vipLevel: string
  gender?: string | null
  dateOfBirth?: string | null
  idType?: string | null
  idNumber?: string | null
  address?: string | null
  city?: string | null
  country?: string | null
}

/** A reservation overlapping the picked date range — powers the
 *  "already reserved" marking on the room grid (user request: the same
 *  room must not be reserved twice). */
interface OverlapReservation {
  id: string
  confirmationNo: string
  status: string
  checkIn: string
  checkOut: string
  roomId: string | null
  guest?: { firstName?: string; lastName?: string } | null
}

// ─── Constants ─────────────────────────────────────────────────────────────

const NATIONALITIES = [
  'Nepal', 'India', 'China', 'USA', 'UK', 'Japan', 'Australia', 'Germany',
  'France', 'Canada', 'South Korea', 'Thailand', 'Bangladesh', 'Sri Lanka',
  'Malaysia', 'Singapore', 'UAE', 'Saudi Arabia', 'Netherlands', 'Italy',
  'Spain', 'Switzerland', 'Russia', 'Brazil', 'Mexico', 'South Africa', 'Other',
]

const COUNTRIES = [
  'Nepal', 'India', 'China', 'United States', 'United Kingdom', 'Japan',
  'Australia', 'Germany', 'France', 'Canada', 'South Korea', 'Thailand',
  'Bangladesh', 'Sri Lanka', 'Malaysia', 'Singapore', 'UAE', 'Saudi Arabia',
  'Netherlands', 'Italy', 'Spain', 'Switzerland', 'Russia', 'Brazil', 'Other',
]

const ID_TYPES = ['Passport', 'National ID', "Driver's License"]

const VIP_LEVELS = [
  { value: 'none', label: 'None', color: 'bg-slate-100 text-slate-600 border-border', dot: 'bg-slate-300' },
  { value: 'silver', label: 'Silver', color: 'bg-slate-50 text-slate-700 border-border', dot: 'bg-slate-400' },
  { value: 'gold', label: 'Gold', color: 'bg-amber-50 text-amber-700 border-amber-300', dot: 'bg-amber-400' },
  { value: 'platinum', label: 'Platinum', color: 'bg-violet-50 text-violet-700 border-violet-300', dot: 'bg-violet-400' },
]

const RESERVATION_TYPES = [
  { value: 'individual', label: 'Individual' },
  { value: 'group', label: 'Group' },
  { value: 'corporate', label: 'Corporate' },
  { value: 'day_use', label: 'Day Use' },
]

const SOURCES = [
  { value: 'direct', label: 'Direct' },
  { value: 'booking_com', label: 'Booking.com' },
  { value: 'expedia', label: 'Expedia' },
  { value: 'walk_in', label: 'Walk-in' },
  { value: 'phone', label: 'Phone' },
  { value: 'email', label: 'Email' },
  { value: 'corporate', label: 'Corporate' },
  { value: 'travel_agent', label: 'Travel Agent' },
]

const MARKET_SEGMENTS = [
  { value: 'transient_leisure', label: 'Transient Leisure' },
  { value: 'transient_business', label: 'Transient Business' },
  { value: 'group_leisure', label: 'Group Leisure' },
  { value: 'group_business', label: 'Group Business' },
  { value: 'corporate', label: 'Corporate' },
  { value: 'government', label: 'Government' },
  { value: 'airline_crew', label: 'Airline Crew' },
  { value: 'long_stay', label: 'Long Stay' },
]

const VACANT_STATUSES = ['vacant_clean', 'inspected']

const STATUS_LABELS: Record<string, string> = {
  vacant_clean: 'Vacant Clean',
  vacant_dirty: 'Vacant Dirty',
  inspected: 'Inspected',
  occupied: 'Occupied',
  cleaning: 'Cleaning',
  out_of_order: 'Out of Order',
  on_change: 'Change Over',
}

const STATUS_COLORS: Record<string, string> = {
  vacant_clean: 'bg-emerald-500',
  vacant_dirty: 'bg-amber-500',
  inspected: 'bg-teal-500',
  occupied: 'bg-rose-500',
  cleaning: 'bg-yellow-500',
  out_of_order: 'bg-red-500',
  on_change: 'bg-orange-500',
}

const REQUEST_CHIPS = [
  { label: 'Late Check-in', icon: Clock },
  { label: 'Extra Bed', icon: BedDouble },
  { label: 'Baby Crib', icon: Copy },
  { label: 'Airport Transfer', icon: Plane },
  { label: 'High Floor', icon: Building },
  { label: 'Non-smoking', icon: Shield },
]

/** Field name → DOM id of the control that owns it — powers the
 *  ValidationSummary error links (focusFirstError) and jumpToInvalidFields(). */
const FIELD_CONTROL_IDS: Record<string, string> = {
  guest: 'nr-guest-search',
  rate: 'nr-rate-input',
  room: 'nr-room-grid',
  checkIn: 'nr-dates-step',
  checkOut: 'nr-dates-step',
}

/** Which wizard step each validated field lives on. */
const FIELD_STEP: Record<string, number> = {
  checkIn: 1,
  checkOut: 1,
  room: 2,
  rate: 2,
  guest: 4,
}

// ─── Amenity Icon Mapping ─────────────────────────────────────────────────

const AMENITY_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  'wi-fi': Wifi, wifi: Wifi, internet: Wifi,
  'smart tv': Tv, tv: Tv, television: Tv,
  gym: Dumbbell, 'fitness center': Dumbbell, 'fitness': Dumbbell,
  pool: Waves, 'swimming pool': Waves,
  'coffee maker': Coffee, 'coffee': Coffee, minibar: Coffee,
  parking: Car, 'car park': Car,
}

function getAmenityIcon(name: string) {
  const lower = name.toLowerCase().trim()
  for (const [key, Icon] of Object.entries(AMENITY_ICONS)) {
    if (lower.includes(key)) return Icon
  }
  return null
}

// ─── Helper ────────────────────────────────────────────────────────────────

function generatePreviewConfirmation(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let result = 'MRD-'
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return result
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function formatDayOfWeek(dateStr: string): string {
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return ''
  return WEEKDAY_SHORT[d.getDay()]
}

function formatDateWithDay(dateStr: string): string {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  const day = formatDayOfWeek(dateStr)
  const formatted = formatDateShort(d)
  return `${day} ${formatted}`
}

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

function parseAmenities(amenitiesStr: string | null): string[] {
  if (!amenitiesStr) return []
  try {
    const parsed = JSON.parse(amenitiesStr)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

// ─── Dialog Component ─────────────────────────────────────────────────────

export function NewReservationDialog({ open, onOpenChange, onCreated }: NewReservationDialogProps) {
  const user = useAuthStore((s) => s.user)
  const queryClient = useQueryClient()
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  // ── Wizard State ──
  const [step, setStep] = useState(1)
  const [previewConf] = useState(generatePreviewConfirmation)

  // ── Booking Contact State ──
  const [bookingContactType, setBookingContactType] = useState<'person' | 'company' | 'travel_agent'>('person')
  const [sameAsGuest, setSameAsGuest] = useState(false)
  const [bookingContact, setBookingContact] = useState({
    salutation: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    mobile: '',
    companyName: '',
    companyAddress: '',
    city: '',
    country: '',
    taxId: '',
    website: '',
    contactPersonName: '',
    agentName: '',
    agencyName: '',
    iataNumber: '',
  })

  // ── Guest State ──
  const [guestSearchQuery, setGuestSearchQuery] = useState('')
  const [guestSearchOpen, setGuestSearchOpen] = useState(false)
  const [selectedGuest, setSelectedGuest] = useState<GuestData | null>(null)
  // shared Guest/Company Profile popup (user request: linked CRM profile
  // creation happens through the popup form, not an inline mini-form)
  const [profileFormOpen, setProfileFormOpen] = useState(false)

  // ── Stay Details State ──
  const [reservationType, setReservationType] = useState('individual')
  const [source, setSource] = useState('direct')
  const [marketSegment, setMarketSegment] = useState('transient_leisure')
  const [checkInDate, setCheckInDate] = useState<string>('')
  const [checkOutDate, setCheckOutDate] = useState<string>('')
  const [calendarRange, setCalendarRange] = useState<DateRange | undefined>(undefined)
  const [adults, setAdults] = useState(1)
  const [children, setChildren] = useState(0)
  const [selectedRoom, setSelectedRoom] = useState<RoomData | null>(null)
  const [selectedRoomTypeId, setSelectedRoomTypeId] = useState('')
  const [selectedRatePlanId, setSelectedRatePlanId] = useState('')
  const [roomRate, setRoomRate] = useState<number>(0)
  const [roomFilterType, setRoomFilterType] = useState<string>('all')
  const [roomFilterFloor, setRoomFilterFloor] = useState<string>('all')
  const [roomFilterStatus, setRoomFilterStatus] = useState<string>('available')
  const [specialRequests, setSpecialRequests] = useState('')
  const [addCompany, setAddCompany] = useState('')
  const [poNumber, setPoNumber] = useState('')
  const [guaranteed, setGuaranteed] = useState(false)
  const [notes, setNotes] = useState('')

  // ── Validation State ──
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  // 409 room-conflict details from the API (user request: never silently
  // re-reserve an already-reserved room)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [conflictData, setConflictData] = useState<{
    confirmationNo?: string
    guestName?: string
    roomNumber?: string
    checkIn?: string
    checkOut?: string
    status?: string
  } | null>(null)

  // ── Refs ──
  const guestSearchRef = useRef<HTMLDivElement>(null)

  // ── Debounced guest search ──
  const debouncedSearch = useDebounce(guestSearchQuery, 300)

  // ── Reset form when dialog opens ──
  const handleOpenChange = useCallback((newOpen: boolean) => {
    if (newOpen) {
      setStep(1)
      setCalendarRange(undefined)
      setCheckInDate('')
      setCheckOutDate('')
      setSelectedRoom(null)
      setSelectedGuest(null)
      setGuestSearchQuery('')
      setNotes('')
      setAdults(1)
      setChildren(0)
      setRoomRate(0)
      setSelectedRoomTypeId('')
      setSelectedRatePlanId('')
      setErrors({})
      setSpecialRequests('')
      setReservationType('individual')
      setSource('direct')
      setMarketSegment('transient_leisure')
      setGuaranteed(false)
      setAddCompany('')
      setPoNumber('')
    }
    onOpenChange(newOpen)
  }, [onOpenChange])

  // ── Data Fetching ──
  const { data: roomsData, isLoading: roomsLoading } = useQuery({
    queryKey: ['rooms-for-reservation', pid],
    queryFn: () => apiFetch('/api/rooms'),
  })

  const { data: guestsData, isLoading: guestsLoading } = useQuery({
    queryKey: ['guests-search', pid, debouncedSearch],
    queryFn: async () => {
      if (!debouncedSearch.trim() || debouncedSearch.trim().length < 2) return { guests: [] }
      return apiFetch(`/api/guests?search=${encodeURIComponent(debouncedSearch.trim())}`)
    },
    enabled: debouncedSearch.trim().length >= 2,
  })

  // ── Occupancy for the SELECTED date range (user request: a room that is
  //    already reserved must not be bookable again for overlapping dates).
  //    Fetches every active reservation overlapping [checkIn, checkOut] and
  //    maps roomId → the blocking reservation so the room grid can disable
  //    those rooms and explain WHY they're unavailable. ──
  const { data: overlapData } = useQuery({
    queryKey: ['reservations-overlap', pid, checkInDate, checkOutDate],
    queryFn: () => apiFetch<{ reservations: OverlapReservation[] }>(
      `/api/reservations?dateFrom=${encodeURIComponent(checkInDate)}&dateTo=${encodeURIComponent(checkOutDate)}`,
    ),
    enabled: !!checkInDate && !!checkOutDate && checkOutDate > checkInDate,
    staleTime: 15_000,
  })

  const reservedRooms = useMemo(() => {
    const map = new Map<string, OverlapReservation>()
    for (const r of overlapData?.reservations ?? []) {
      if (!r.roomId || ['cancelled', 'no_show'].includes(r.status)) continue
      // keep the reservation that blocks the longest (first is fine — any
      // overlap makes the room unavailable for the picked range)
      if (!map.has(r.roomId)) map.set(r.roomId, r)
    }
    return map
  }, [overlapData])

  // ── Derived Data ──
  const rooms: RoomData[] = useMemo(() => roomsData?.rooms || [], [roomsData])
  const roomTypes: RoomTypeData[] = useMemo(() => roomsData?.roomTypes || [], [roomsData])

  const availableRooms = useMemo(() => {
    return rooms.filter((r) => VACANT_STATUSES.includes(r.status))
  }, [rooms])

  const filteredRooms = useMemo(() => {
    let filtered = availableRooms
    if (roomFilterType !== 'all') {
      filtered = filtered.filter((r) => r.typeId === roomFilterType)
    }
    if (roomFilterFloor !== 'all') {
      filtered = filtered.filter((r) => r.floor.toString() === roomFilterFloor)
    }
    if (roomFilterStatus === 'vacant_clean') {
      filtered = filtered.filter((r) => r.status === 'vacant_clean')
    }
    return filtered
  }, [availableRooms, roomFilterType, roomFilterFloor, roomFilterStatus])

  /** Rooms still selectable for the chosen dates — reserved rooms are
   *  filtered out of the "N rooms available" count (user request). */
  const freeRooms = useMemo(
    () => filteredRooms.filter((r) => !reservedRooms.has(r.id)),
    [filteredRooms, reservedRooms],
  )

  const availableFloors = useMemo(() => {
    const floors = new Set(availableRooms.map((r) => r.floor))
    return Array.from(floors).sort((a, b) => a - b)
  }, [availableRooms])

  const guestSearchResults: GuestData[] = useMemo(() => guestsData?.guests || [], [guestsData])

  const ratePlansForType = useMemo(() => {
    if (!selectedRoomTypeId) return []
    const rt = roomTypes.find((t) => t.id === selectedRoomTypeId)
    return rt?.ratePlans || []
  }, [roomTypes, selectedRoomTypeId])

  // ── Calculated Values ──
  const nights = useMemo(() => {
    if (checkInDate && checkOutDate) {
      return nightsBetween(checkInDate, checkOutDate)
    }
    return 0
  }, [checkInDate, checkOutDate])

  const taxRate = 13
  const serviceRate = 10
  const subtotal = nights * roomRate
  const taxAmount = subtotal * (taxRate / 100)
  const serviceAmount = subtotal * (serviceRate / 100)
  const totalAmount = subtotal + taxAmount + serviceAmount

  // ── Calendar range selection handler ──
  const handleRangeSelect = useCallback((range: DateRange | undefined) => {
    setCalendarRange(range)
    if (range?.from) {
      setCheckInDate(toDateOnly(range.from))
    } else {
      setCheckInDate('')
    }
    if (range?.to) {
      setCheckOutDate(toDateOnly(range.to))
    } else {
      setCheckOutDate('')
    }
  }, [])

  // ── Close dropdowns on outside click ──
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (guestSearchRef.current && !guestSearchRef.current.contains(e.target as Node)) {
        setGuestSearchOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // ── When a room is selected, auto-populate room type and rate ──
  const handleRoomSelect = useCallback((room: RoomData) => {
    // a room reserved for the picked range can never be selected (user
    // request: no double-booking of the same room)
    if (reservedRooms.has(room.id)) return
    setSelectedRoom(room)
    setSelectedRoomTypeId(room.typeId)
    const rt = roomTypes.find((t) => t.id === room.typeId)
    if (rt && rt.ratePlans.length > 0) {
      setSelectedRatePlanId(rt.ratePlans[0].id)
      setRoomRate(rt.ratePlans[0].baseRate)
    } else if (rt) {
      // Fallback: use a default rate based on room type when no rate plans exist
      const DEFAULT_RATES: Record<string, number> = {
        'STD': 3000, 'DLX': 5000, 'SUP': 7000, 'STE': 10000, 'DST': 15000, 'PST': 25000,
      }
      const fallbackRate = DEFAULT_RATES[rt.code] || 5000
      setRoomRate(fallbackRate)
    }
  }, [roomTypes, reservedRooms])

  // ── When rate plan changes, update rate ──
  const handleRatePlanChange = useCallback((ratePlanId: string) => {
    setSelectedRatePlanId(ratePlanId)
    const plan = ratePlansForType.find((p) => p.id === ratePlanId)
    if (plan) {
      setRoomRate(plan.baseRate)
    }
  }, [ratePlansForType])

  // ── When guest is selected, auto-fill ──
  const handleGuestSelect = useCallback((guest: GuestData) => {
    setSelectedGuest(guest)
    setGuestSearchOpen(false)
    setErrors((prev) => {
      if (!prev.guest) return prev
      const next = { ...prev }
      delete next.guest
      return next
    })
    setGuestSearchQuery(`${guest.firstName} ${guest.lastName}`)
    if (sameAsGuest) {
      setBookingContact((prev) => ({
        ...prev,
        firstName: guest.firstName,
        lastName: guest.lastName,
        email: guest.email || '',
        phone: guest.phone || '',
      }))
    }
  }, [sameAsGuest])

  // ── Clear selected guest ──
  const handleClearGuest = useCallback(() => {
    setSelectedGuest(null)
    setGuestSearchQuery('')
  }, [])

  // ── Special request chips toggle ──
  const handleChipToggle = useCallback((chipLabel: string) => {
    setSpecialRequests((prev) => {
      const parts = prev.split(',').map((s) => s.trim()).filter(Boolean)
      const idx = parts.findIndex((p) => p === chipLabel)
      if (idx >= 0) {
        parts.splice(idx, 1)
      } else {
        parts.push(chipLabel)
      }
      return parts.join(', ')
    })
  }, [])

  // ── Create Reservation Mutation ──
  const createReservation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      // The guest is always a linked CRM profile — either picked from the
      // search or created through the shared Guest/Company Profile popup
      // (user request), so the reservation always carries a guestId.
      return apiFetch('/api/reservations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    },
    onSuccess: (data) => {
      toast.success('Reservation Created', {
        description: `Confirmation #${data.reservation.confirmationNo} has been created successfully.`,
      })
      invalidate.afterReservationChange(queryClient, pid)
      onCreated?.(data.reservation)
      onOpenChange(false)
    },
    onError: (err: Error) => {
      // 409 room conflict — surface the structured details (who holds the
      // room, which dates) in a dedicated dialog instead of a bare toast
      // (user request: same room must not be re-reserved silently)
      const conflict = (err as Error & { conflict?: { confirmationNo?: string; guestName?: string; roomNumber?: string; checkIn?: string; checkOut?: string; status?: string } }).conflict
      if (conflict) {
        setConflictData(conflict)
        setConflictOpen(true)
      } else {
        toast.error('Creation Failed', {
          description: err.message,
        })
      }
    },
    onSettled: () => {
      setIsSubmitting(false)
    },
  })

  // ── Validation ──
  const validate = useCallback((): boolean => {
    const errs: Record<string, string> = {}
    if (!selectedGuest) errs.guest = 'Search an existing guest or create a Guest/Company Profile'
    if (!checkInDate) errs.checkIn = 'Check-in date is required'
    if (!checkOutDate) errs.checkOut = 'Check-out date is required'
    if (checkInDate && checkOutDate && checkOutDate <= checkInDate) {
      errs.checkOut = 'Check-out must be after check-in'
    }
    if (!selectedRoom && !selectedRoomTypeId) errs.room = 'Room or room type is required'
    setErrors(errs)
    if (Object.keys(errs).length > 0) {
      jumpToInvalidFields()
      return false
    }
    return true
  }, [selectedGuest, checkInDate, checkOutDate, selectedRoom, selectedRoomTypeId])

  // ── Submit Handler ──
  const handleSubmit = useCallback(() => {
    if (!validate()) return
    setIsSubmitting(true)

    const bookingContactPayload: Record<string, unknown> = {
      contactType: bookingContactType,
    }
    if (bookingContactType === 'person') {
      bookingContactPayload.salutation = bookingContact.salutation || null
      bookingContactPayload.firstName = bookingContact.firstName || null
      bookingContactPayload.lastName = bookingContact.lastName || null
      bookingContactPayload.email = bookingContact.email || null
      bookingContactPayload.phone = bookingContact.phone || null
      bookingContactPayload.mobile = bookingContact.mobile || null
    } else if (bookingContactType === 'company') {
      bookingContactPayload.companyName = bookingContact.companyName || null
      bookingContactPayload.companyAddress = bookingContact.companyAddress || null
      bookingContactPayload.city = bookingContact.city || null
      bookingContactPayload.country = bookingContact.country || null
      bookingContactPayload.firstName = bookingContact.contactPersonName || null
      bookingContactPayload.email = bookingContact.email || null
      bookingContactPayload.phone = bookingContact.phone || null
      bookingContactPayload.taxId = bookingContact.taxId || null
      bookingContactPayload.website = bookingContact.website || null
    } else if (bookingContactType === 'travel_agent') {
      bookingContactPayload.firstName = bookingContact.agentName || null
      bookingContactPayload.companyName = bookingContact.agencyName || null
      bookingContactPayload.email = bookingContact.email || null
      bookingContactPayload.phone = bookingContact.phone || null
      bookingContactPayload.notes = bookingContact.iataNumber || null
    }

    createReservation.mutate({
      guestId: selectedGuest?.id || null,
      roomId: selectedRoom?.id || null,
      roomTypeId: selectedRoomTypeId || null,
      ratePlanId: selectedRatePlanId || null,
      checkIn: checkInDate,
      checkOut: checkOutDate,
      roomRate,
      adults,
      children,
      source,
      reservationType,
      specialRequests: specialRequests || null,
      guaranteed,
      company: addCompany || null,
      poNumber: poNumber || null,
      notes: notes || null,
      bookedBy: user ? `${user.firstName} ${user.lastName}` : 'System',
      bookingContact: bookingContactPayload,
    })
  }, [
    validate, selectedGuest, selectedRoom, selectedRoomTypeId, selectedRatePlanId,
    reservationType, source, checkInDate, checkOutDate, adults, children, roomRate,
    specialRequests, addCompany, poNumber, guaranteed, notes, user,
    bookingContactType, bookingContact, createReservation,
  ])

  // ── Review helpers ──
  const selectedRatePlan = useMemo(() => {
    if (!selectedRatePlanId) return null
    const rt = roomTypes.find((t) => t.id === selectedRoomTypeId)
    return rt?.ratePlans.find((p) => p.id === selectedRatePlanId) || null
  }, [selectedRatePlanId, selectedRoomTypeId, roomTypes])

  const selectedRoomType = useMemo(() => {
    if (selectedRoom) return selectedRoom.type.name
    if (selectedRoomTypeId) {
      const rt = roomTypes.find((t) => t.id === selectedRoomTypeId)
      return rt?.name || '—'
    }
    return '—'
  }, [selectedRoom, selectedRoomTypeId, roomTypes])

  const reservationTypeLabel = RESERVATION_TYPES.find((t) => t.value === reservationType)?.label || reservationType
  const sourceLabel = SOURCES.find((s) => s.value === source)?.label || source
  const marketSegmentLabel = MARKET_SEGMENTS.find((m) => m.value === marketSegment)?.label || marketSegment

  // ── Step navigation ──
  const TOTAL_STEPS = 4

  const canGoNext = useMemo(() => {
    if (step === 1) return checkInDate !== '' && checkOutDate !== ''
    if (step === 2) return selectedRoom !== null && roomRate > 0 && !reservedRooms.has(selectedRoom.id)
    // Steps 3 (Details) and 4 (Guest) always allow next/submit
    return true
  }, [step, checkInDate, checkOutDate, selectedRoom, roomRate, reservedRooms])

  const handleNext = useCallback(() => {
    if (step === 1 && (!checkInDate || !checkOutDate)) {
      setErrors((prev) => ({
        ...prev,
        ...(checkInDate ? {} : { checkIn: 'Please select both check-in and check-out dates' }),
        ...(checkOutDate ? {} : { checkOut: 'Please select both check-in and check-out dates' }),
      }))
      jumpToInvalidFields()
      return
    }
    if (step === 2 && !selectedRoom) {
      setErrors((prev) => ({ ...prev, room: 'Please select a room' }))
      jumpToInvalidFields()
      return
    }
    if (step === 2 && roomRate <= 0) {
      setErrors((prev) => ({ ...prev, rate: 'Please enter a rate per night' }))
      jumpToInvalidFields()
      return
    }
    setStep((s) => Math.min(s + 1, TOTAL_STEPS))
    setErrors({})
  }, [step, checkInDate, checkOutDate, selectedRoom, roomRate])

  const handleBack = useCallback(() => {
    setStep((s) => Math.max(s - 1, 1))
    setErrors({})
  }, [])

  // ── Focus a named error field (ValidationSummary links) ──
  const focusFieldError = useCallback((fieldName: string) => {
    // the field may live on another wizard step — navigate there first,
    // then jump to the first invalid control once it has rendered
    const ownerStep = FIELD_STEP[fieldName]
    if (ownerStep && ownerStep !== step) {
      setStep(ownerStep)
      requestAnimationFrame(() => jumpToInvalidFields())
      return
    }
    const el = document.getElementById(FIELD_CONTROL_IDS[fieldName] ?? '')
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      const focusTarget = el.matches('input, textarea, select, button, [tabindex]:not([tabindex="-1"])')
        ? el
        : el.querySelector<HTMLElement>('input, textarea, select, button, [tabindex]:not([tabindex="-1"])')
      focusTarget?.focus({ preventScroll: true })
    } else {
      jumpToInvalidFields()
    }
  }, [step])

  // ──────────────────────────────────────────────────────────────────────
  //  STEP INDICATOR
  // ──────────────────────────────────────────────────────────────────────

  const renderStepIndicator = () => {
    const steps = [
      { label: 'Dates', num: 1, icon: CalendarCheck },
      { label: 'Room', num: 2, icon: BedDouble },
      { label: 'Details', num: 3, icon: ListChecks },
      { label: 'Guest', num: 4, icon: User },
    ]

    return (
      <div className="flex items-center justify-center gap-0 py-3">
        {steps.map((s, i) => {
          const isCompleted = step > s.num
          const isCurrent = step === s.num
          const isUpcoming = step < s.num

          return (
            <div key={s.num} className="flex items-center">
              <div
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all',
                  isCompleted && 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
                  isCurrent && 'border-primary/50 bg-primary/15 text-primary',
                  isUpcoming && 'border-border bg-muted/30 text-muted-foreground',
                )}
              >
                {isCompleted ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <s.icon className="h-3.5 w-3.5" />
                )}
                <span>{s.label}</span>
              </div>
              {i < steps.length - 1 && (
                <div
                  className={cn(
                    'h-px w-4 sm:w-8',
                    step > s.num ? 'bg-emerald-500/40' : 'bg-border',
                  )}
                />
              )}
            </div>
          )
        })}
      </div>
    )
  }

  // ──────────────────────────────────────────────────────────────────────
  //  STEP 1 — DATES
  // ──────────────────────────────────────────────────────────────────────

  const renderDatesStep = () => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    return (
      <div
        className="space-y-4"
        id="nr-dates-step"
        data-invalid={(errors.checkIn || errors.checkOut) ? 'true' : undefined}
      >
        {/* Calendar */}
        <div className="flex justify-center">
          <Calendar
            mode="range"
            selected={calendarRange}
            onSelect={handleRangeSelect}
            numberOfMonths={1}
            disabled={{ before: today }}
            className="mx-auto"
          />
        </div>

        {/* Date summary line */}
        {checkInDate && checkOutDate && (
          <div className="text-center text-sm text-muted-foreground">
            {formatDateShort(checkInDate)} → {formatDateShort(checkOutDate)}, {new Date(checkOutDate).getFullYear()}
            <span className="ml-2 font-medium text-primary">({nights} night{nights !== 1 ? 's' : ''})</span>
          </div>
        )}
        {(errors.checkIn || errors.checkOut) && (
          <FieldError>{errors.checkIn || errors.checkOut}</FieldError>
        )}

        {/* Adults & Children row */}
        <div className="flex items-end gap-3">
          <div className="flex-1 space-y-1.5">
            <Label className="text-xs font-medium inline-flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-muted-foreground" />
              Adults
            </Label>
            <Select value={String(adults)} onValueChange={(v) => setAdults(Number(v))}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <SelectItem key={n} value={String(n)}>{n} {n === 1 ? 'adult' : 'adults'}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex-1 space-y-1.5">
            <Label className="text-xs font-medium inline-flex items-center gap-1.5">
              <Baby className="h-3.5 w-3.5 text-muted-foreground" />
              Children
            </Label>
            <Select value={String(children)} onValueChange={(v) => setChildren(Number(v))}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[0, 1, 2, 3, 4].map((n) => (
                  <SelectItem key={n} value={String(n)}>{n} {n === 1 ? 'child' : 'children'}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Notes */}
        <div className="space-y-1.5">
          <Label className="text-xs font-medium inline-flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5 text-muted-foreground" />
            Notes
          </Label>
          <Textarea
            className="text-sm min-h-[60px] resize-y"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Special requests or notes for this reservation..."
          />
        </div>
      </div>
    )
  }

  // ──────────────────────────────────────────────────────────────────────
  //  STEP 2 — ROOM SELECTION
  // ──────────────────────────────────────────────────────────────────────

  const renderRoomStep = () => {
    return (
      <div className="space-y-3">
        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2">
          <Select value={roomFilterType} onValueChange={setRoomFilterType}>
            <SelectTrigger className="h-8 text-xs w-[140px]">
              <BedDouble className="h-3 w-3 mr-1.5 text-muted-foreground shrink-0" />
              <SelectValue placeholder="Room Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              {roomTypes.map((rt) => (
                <SelectItem key={rt.id} value={rt.id}>{rt.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={roomFilterFloor} onValueChange={setRoomFilterFloor}>
            <SelectTrigger className="h-8 text-xs w-[100px]">
              <Building className="h-3 w-3 mr-1.5 text-muted-foreground shrink-0" />
              <SelectValue placeholder="Floor" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Floors</SelectItem>
              {availableFloors.map((f) => (
                <SelectItem key={f} value={f.toString()}>Floor {f}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="ml-auto text-xs text-muted-foreground">
            {freeRooms.length} room{freeRooms.length !== 1 ? 's' : ''} available
            {filteredRooms.length > freeRooms.length && (
              <span className="ml-1 text-amber-600" title="Rooms already reserved for the selected dates">
                · {filteredRooms.length - freeRooms.length} reserved
              </span>
            )}
          </span>
        </div>

        {/* Room grid */}
        {roomsLoading ? (
          <LoadingState variant="cards" count={6} className="gap-3 p-0" />
        ) : filteredRooms.length === 0 ? (
          <EmptyState
            size="sm"
            icon={BedDouble}
            title="No available rooms found"
            description="Try different dates, or clear the type and floor filters above."
          />
        ) : (
          <div
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[340px] overflow-y-auto pr-1"
            id="nr-room-grid"
            data-invalid={errors.room ? 'true' : undefined}
          >
            {filteredRooms.map((room) => {
              const isSelected = selectedRoom?.id === room.id
              // a reservation already covers this room for the picked dates
              // (user request: same room can never be double-booked) — the
              // card stays visible but is disabled and explains the block
              const blocking = reservedRooms.get(room.id)
              const isReserved = !!blocking
              const amenities = parseAmenities(room.type.amenities)
              const amenityCount = amenities.length
              const keyAmenities = amenities.slice(0, 3)
              const rt = roomTypes.find((t) => t.id === room.typeId)
              const baseRate = rt?.ratePlans?.[0]?.baseRate || 0

              return (
                <Button
                  key={room.id}
                  type="button"
                  variant="outline"
                  disabled={isReserved}
                  onClick={() => handleRoomSelect(room)}
                  className={cn(
                    'relative h-auto w-full text-left p-4 rounded-xl border-2 transition-all',
                    isReserved
                      ? 'cursor-not-allowed border-border bg-muted/40 opacity-70'
                      : isSelected
                        ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                        : 'border-border hover:border-border bg-card',
                  )}
                >
                  {isReserved && (
                    <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      Reserved
                    </span>
                  )}
                  <div className="space-y-2 w-full">
                    {/* Room number + type */}
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="text-lg font-bold font-mono leading-none">{room.number}</div>
                        <div className="text-sm font-medium mt-1">{room.type.name}</div>
                      </div>
                      {isSelected && (
                        <CheckCircle2 className="h-5 w-5 text-primary shrink-0" />
                      )}
                    </div>

                    {/* Meta row */}
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span>Floor {room.floor}</span>
                      <span>·</span>
                      <span>Max {room.type.maxOccupancy}</span>
                      <span>·</span>
                      <span>{amenityCount} amenities</span>
                    </div>

                    {/* blocking reservation — WHO holds the room for these dates */}
                    {isReserved && blocking && (
                      <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        {blocking.guest ? `${blocking.guest.firstName ?? ''} ${blocking.guest.lastName ?? ''}`.trim() : 'Another guest'}
                        {' · '}{blocking.confirmationNo}
                        <span className="block text-[10px] text-muted-foreground">
                          {new Date(blocking.checkIn).toLocaleDateString()} → {new Date(blocking.checkOut).toLocaleDateString()}
                        </span>
                      </p>
                    )}

                    {/* Key amenities */}
                    {keyAmenities.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {keyAmenities.map((a) => {
                          const AmenityIcon = getAmenityIcon(a)
                          return (
                            <span
                              key={a}
                              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
                            >
                              {AmenityIcon && <AmenityIcon className="h-3 w-3" />}
                              {a}
                            </span>
                          )
                        })}
                      </div>
                    )}

                    {/* Price */}
                    {baseRate > 0 && (
                      <div className="flex items-baseline justify-between pt-1 border-t border-border">
                        <span className="text-xs text-muted-foreground">{formatCurrency(baseRate)} / night</span>
                        <span className="text-sm font-semibold text-primary">
                          total {formatCurrency(baseRate * nights)}
                        </span>
                      </div>
                    )}
                  </div>
                </Button>
              )
            })}
          </div>
        )}

        {/* Rate per night — shown after room is selected */}
        {selectedRoom && (
          <div className="space-y-2 pt-2 border-t">
            <Label className="text-xs font-medium inline-flex items-center gap-1.5">
              <Wallet className="h-3.5 w-3.5 text-muted-foreground" />
              Rate per Night (Rs.)
            </Label>
            <div className="flex items-center gap-2">
              {ratePlansForType.length > 0 && (
                <Select value={selectedRatePlanId || ''} onValueChange={handleRatePlanChange}>
                  <SelectTrigger className="h-9 text-sm flex-1">
                    <SelectValue placeholder="Rate Plan" />
                  </SelectTrigger>
                  <SelectContent>
                    {ratePlansForType.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name} — {formatCurrency(p.baseRate)}/night</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Input
                id="nr-rate-input"
                type="number"
                inputMode="decimal"
                min={0}
                value={roomRate || ''}
                onChange={(e) => {
                  setRoomRate(Number(e.target.value) || 0)
                  if (Number(e.target.value) > 0) {
                    setErrors((prev) => {
                      const next = { ...prev }
                      delete next.rate
                      return next
                    })
                  }
                }}
                className="h-9 text-sm w-[120px]"
                placeholder="Rate"
                aria-invalid={!!errors.rate || undefined}
                aria-describedby={errors.rate ? 'nr-rate-error' : undefined}
              />
              <span className="text-xs text-muted-foreground whitespace-nowrap">/night</span>
            </div>
            <FieldError id="nr-rate-error">{errors.rate}</FieldError>
            {roomRate > 0 && (
              <div className="flex items-center gap-3 text-xs text-muted-foreground pt-1">
                <span>{nights} night{nights !== 1 ? 's' : ''} × {formatCurrency(roomRate)}</span>
                <span>=</span>
                <span className="font-medium text-foreground">Subtotal: {formatCurrency(nights * roomRate)}</span>
                <span>+ 13% VAT: {formatCurrency(nights * roomRate * 0.13)}</span>
                <span>+ 10% SC: {formatCurrency(nights * roomRate * 0.10)}</span>
                <span>=</span>
                <span className="font-semibold text-primary">Total: {formatCurrency(totalAmount)}</span>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  // ──────────────────────────────────────────────────────────────────────
  //  STEP 3 — DETAILS
  // ──────────────────────────────────────────────────────────────────────

  const renderDetailsStep = () => {
    return (
      <div className="space-y-4">
        {/* Reservation Type & Source row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium inline-flex items-center gap-1.5">
              <Briefcase className="h-3.5 w-3.5 text-muted-foreground" />
              Reservation Type
            </Label>
            <Select value={reservationType} onValueChange={setReservationType}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RESERVATION_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium inline-flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5 text-muted-foreground" />
              Source
            </Label>
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SOURCES.map((s) => (
                  <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Market Segment & Guaranteed row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium inline-flex items-center gap-1.5">
              <TrendingUp className="h-3.5 w-3.5 text-muted-foreground" />
              Market Segment
            </Label>
            <Select value={marketSegment} onValueChange={setMarketSegment}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MARKET_SEGMENTS.map((m) => (
                  <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
              Guaranteed
            </Label>
            <div className="flex items-center h-9">
              <button
                type="button"
                onClick={() => setGuaranteed(!guaranteed)}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  guaranteed ? 'bg-primary' : 'bg-input',
                )}
              >
                <span className={cn(
                  'pointer-events-none block h-4 w-4 rounded-full bg-background shadow-lg ring-0 transition-transform',
                  guaranteed ? 'translate-x-4' : 'translate-x-0',
                )} />
              </button>
              <span className="ml-2 text-sm text-muted-foreground">
                {guaranteed ? 'Yes — reservation is guaranteed' : 'No guarantee'}
              </span>
            </div>
          </div>
        </div>

        {/* Company & PO Number row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium inline-flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
              Company
            </Label>
            <Input
              className="h-9 text-sm"
              placeholder="Company name (optional)"
              value={addCompany}
              onChange={(e) => setAddCompany(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium inline-flex items-center gap-1.5">
              <Hash className="h-3.5 w-3.5 text-muted-foreground" />
              PO Number
            </Label>
            <Input
              className="h-9 text-sm"
              placeholder="Purchase order # (optional)"
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
            />
          </div>
        </div>

        {/* Special Requests */}
        <div className="space-y-1.5">
          <Label className="text-xs font-medium inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
            Special Requests
          </Label>
          <div className="flex flex-wrap gap-1.5">
            {REQUEST_CHIPS.map((chip) => {
              const ChipIcon = chip.icon
              const isActive = specialRequests.split(',').map((s) => s.trim()).filter(Boolean).includes(chip.label)
              return (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => handleChipToggle(chip.label)}
                  className={cn(
                    'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition-all',
                    isActive
                      ? 'border-primary/50 bg-primary/15 text-primary'
                      : 'border-border bg-muted/30 text-muted-foreground hover:bg-muted/50',
                  )}
                >
                  <ChipIcon className="h-3 w-3" />
                  {chip.label}
                </button>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  // ──────────────────────────────────────────────────────────────────────
  //  STEP 4 — GUEST
  // ──────────────────────────────────────────────────────────────────────

  const renderGuestStep = () => {
    const guestDisplayName = selectedGuest
      ? `${selectedGuest.firstName} ${selectedGuest.lastName}`
      : '—'

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left: Guest search/creation */}
        <div className="space-y-3">
          <>
            {/* Guest Search Combobox */}
            <div className="relative" ref={guestSearchRef}>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="nr-guest-search"
                  className="h-10 text-sm pl-10 pr-10"
                  placeholder="Search guests by name, company, phone…"
                  value={guestSearchQuery}
                  onChange={(e) => {
                    setGuestSearchQuery(e.target.value)
                    setGuestSearchOpen(true)
                    if (selectedGuest) setSelectedGuest(null)
                    setErrors((prev) => {
                      if (!prev.guest) return prev
                      const next = { ...prev }
                      delete next.guest
                      return next
                    })
                  }}
                  onFocus={() => setGuestSearchOpen(true)}
                  aria-invalid={!!errors.guest || undefined}
                  aria-describedby={errors.guest ? 'nr-guest-error' : undefined}
                />
                {(guestSearchQuery || selectedGuest) && (
                  <button
                    onClick={handleClearGuest}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {/* Search dropdown */}
              {guestSearchOpen && guestsLoading && (
                <div className="absolute z-50 w-full mt-1 bg-popover border rounded-lg shadow-lg p-3 flex items-center justify-center">
                  <LoadingState variant="inline" label="Searching guests…" />
                </div>
              )}
              {guestSearchOpen && !guestsLoading && guestSearchResults.length > 0 && (
                <div className="absolute z-50 w-full mt-1 bg-popover border rounded-lg shadow-lg max-h-60 overflow-y-auto">
                  {guestSearchResults.map((guest, i) => (
                    <Fragment key={guest.id}>
                      {i > 0 && <Separator className="ml-11" />}
                      <button
                        className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-accent text-left transition-colors"
                        onClick={() => handleGuestSelect(guest)}
                      >
                      <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                        <User className="h-4 w-4 text-muted-foreground" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium truncate">
                          {guest.firstName} {guest.lastName}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {guest.email || guest.phone || '—'}
                        </div>
                      </div>
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/50 shrink-0" />
                    </button>
                    </Fragment>
                  ))}
                </div>
              )}
              {guestSearchOpen && !guestsLoading && debouncedSearch.length >= 2 && guestSearchResults.length === 0 && (
                <div className="absolute z-50 w-full mt-1 bg-popover border rounded-lg shadow-lg overflow-hidden">
                  <NoResultsInline
                    query={debouncedSearch}
                    searchLabel="guests"
                    onClear={() => setGuestSearchQuery('')}
                  />
                </div>
              )}
            </div>

            {/* Selected guest indicator */}
            {selectedGuest && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span className="text-sm font-medium text-emerald-600">
                  {selectedGuest.firstName} {selectedGuest.lastName}
                </span>
              </div>
            )}
            {errors.guest && (
              <FieldError id="nr-guest-error">{errors.guest}</FieldError>
            )}

            {/* New profile — shared Guest/Company Profile popup form
                (user request: linked CRM creation goes through the popup) */}
            <Button
              type="button"
              variant="outline"
              className="h-8 gap-1.5 rounded-lg text-xs font-semibold"
              onClick={() => setProfileFormOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" /> New Guest/Company Profile
            </Button>
          </>
        </div>

        {/* Right: Booking review panel */}
        <div className="rounded-xl bg-secondary/30 p-4">
          <h4 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground mb-3">
            REVIEW BOOKING
          </h4>

          <dl className="space-y-2 text-sm">
            <div className="flex justify-between items-center">
              <dt className="text-muted-foreground inline-flex items-center gap-1.5">
                <CalendarCheck className="h-3.5 w-3.5" />
                Dates
              </dt>
              <dd className="font-medium">
                {checkInDate && checkOutDate
                  ? `${formatDateShort(checkInDate)} → ${formatDateShort(checkOutDate)}`
                  : '—'}
              </dd>
            </div>
            <div className="flex justify-between items-center">
              <dt className="text-muted-foreground inline-flex items-center gap-1.5">
                <Moon className="h-3.5 w-3.5" />
                Nights
              </dt>
              <dd className="font-medium">{nights || '—'}</dd>
            </div>
            <div className="flex justify-between items-center">
              <dt className="text-muted-foreground inline-flex items-center gap-1.5">
                <BedDouble className="h-3.5 w-3.5" />
                Room
              </dt>
              <dd className="font-medium">
                {selectedRoom
                  ? `${selectedRoom.number} · ${selectedRoom.type.name}`
                  : '—'}
              </dd>
            </div>
            <div className="flex justify-between items-center">
              <dt className="text-muted-foreground inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" />
                Guests
              </dt>
              <dd className="font-medium">
                {adults} adult{adults !== 1 ? 's' : ''}
                {children > 0 ? `, ${children} child${children !== 1 ? 'ren' : ''}` : ''}
              </dd>
            </div>
            <div className="flex justify-between items-center">
              <dt className="text-muted-foreground inline-flex items-center gap-1.5">
                <User className="h-3.5 w-3.5" />
                Guest
              </dt>
              <dd className="font-medium text-right max-w-[180px] truncate">
                {guestDisplayName}
              </dd>
            </div>
            <Separator className="my-1 ml-5" />
            <div className="flex justify-between items-center">
              <dt className="text-muted-foreground inline-flex items-center gap-1.5">
                <Briefcase className="h-3.5 w-3.5" />
                Type
              </dt>
              <dd className="font-medium text-right max-w-[180px] truncate">
                {reservationTypeLabel}
              </dd>
            </div>
            <div className="flex justify-between items-center">
              <dt className="text-muted-foreground inline-flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5" />
                Source
              </dt>
              <dd className="font-medium text-right max-w-[180px] truncate">
                {sourceLabel}
              </dd>
            </div>
            <div className="flex justify-between items-center">
              <dt className="text-muted-foreground inline-flex items-center gap-1.5">
                <TrendingUp className="h-3.5 w-3.5" />
                Segment
              </dt>
              <dd className="font-medium text-right max-w-[180px] truncate">
                {marketSegmentLabel}
              </dd>
            </div>
            {guaranteed && (
              <div className="flex justify-between items-center">
                <dt className="text-muted-foreground inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Guaranteed
                </dt>
                <dd className="font-medium">
                  <Badge variant="outline" className="text-emerald-600 border-emerald-500/40 bg-emerald-500/10 text-[10px]">Yes</Badge>
                </dd>
              </div>
            )}
            {addCompany && (
              <div className="flex justify-between items-center">
                <dt className="text-muted-foreground inline-flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5" />
                  Company
                </dt>
                <dd className="font-medium text-right max-w-[180px] truncate">
                  {addCompany}
                </dd>
              </div>
            )}
            {specialRequests && (
              <div className="flex justify-between items-start gap-2">
                <dt className="text-muted-foreground inline-flex items-center gap-1.5 shrink-0">
                  <Sparkles className="h-3.5 w-3.5" />
                  Requests
                </dt>
                <dd className="font-medium text-right text-xs leading-relaxed">
                  {specialRequests}
                </dd>
              </div>
            )}
          </dl>

          <Separator className="my-3 ml-5" />

          {/* Price breakdown */}
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground inline-flex items-center gap-1.5">
                <CreditCard className="h-3.5 w-3.5" />
                {formatCurrency(roomRate)} × {nights}
              </span>
              <span className="font-medium">{formatCurrency(subtotal)}</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground inline-flex items-center gap-1.5">
                <Receipt className="h-3.5 w-3.5" />
                Tax ({taxRate}%)
              </span>
              <span>{formatCurrency(taxAmount)}</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground inline-flex items-center gap-1.5">
                <BadgePercent className="h-3.5 w-3.5" />
                Service ({serviceRate}%)
              </span>
              <span>{formatCurrency(serviceAmount)}</span>
            </div>
            <Separator className="ml-5" />
            <div className="flex justify-between items-center font-bold">
              <span className="inline-flex items-center gap-1.5">
                <Wallet className="h-4 w-4" />
                Total
              </span>
              <span className="text-primary">{formatCurrency(totalAmount)}</span>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // ──────────────────────────────────────────────────────────────────────
  //  FOOTER NAVIGATION
  // ──────────────────────────────────────────────────────────────────────

  const renderFooter = () => {
    return (
      <div className="flex items-center justify-between pt-4 border-t mt-4">
        <Button
          variant="outline"
          size="sm"
          onClick={handleBack}
          disabled={step === 1}
          className="gap-1.5"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>

        {step < TOTAL_STEPS ? (
          <Button
            size="sm"
            onClick={handleNext}
            disabled={!canGoNext}
            className="gap-1.5"
          >
            Next
            <ArrowRight className="h-4 w-4" />
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={handleSubmit}
            disabled={isSubmitting || !selectedRoom}
            className="gap-1.5"
          >
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CalendarCheck className="h-4 w-4" />
            )}
            {isSubmitting ? 'Creating…' : `Confirm Booking · ${formatCurrency(totalAmount)}`}
          </Button>
        )}
      </div>
    )
  }

  // ──────────────────────────────────────────────────────────────────────
  //  RENDER
  // ──────────────────────────────────────────────────────────────────────

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        /* overflow/padding are frame-managed (dialog.tsx hoists the
           Back/Next row into a pinned bottom bar) — the base p-4/pb-4
           matches the bar's negative-margin math in globals.css. */
        className="sm:max-w-3xl max-h-[88vh] backdrop-blur-xl bg-card/95"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-xl">
            <CalendarCheck className="h-5 w-5 text-primary" />
            New Reservation
          </DialogTitle>
          <DialogDescription>
            Four quick steps — dates, room, details and guest. Confirmed bookings appear instantly on the front desk lists.
          </DialogDescription>
        </DialogHeader>

        <DialogClose className="absolute top-4 right-4" />

        {/* Step Indicator */}
        {renderStepIndicator()}

        {/* Validation summary — shown when the wizard has active errors */}
        <ValidationSummary
          errors={errors}
          title="Please fix the following before continuing:"
          focusFirstError={focusFieldError}
        />

        {/* Step Content */}
        <div className="min-h-[300px]">
          {step === 1 && renderDatesStep()}
          {step === 2 && renderRoomStep()}
          {step === 3 && renderDetailsStep()}
          {step === 4 && renderGuestStep()}
        </div>

        {/* Footer */}
        {renderFooter()}
      </DialogContent>

      {/* Room-conflict dialog — the room was reserved by someone else for
          overlapping dates while this form was open (user request) */}
      <Dialog open={conflictOpen} onOpenChange={setConflictOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <CalendarX className="size-5 text-amber-600" />
              Room already reserved
            </DialogTitle>
            <DialogDescription>
              Another active reservation overlaps the dates you picked — the
              same room cannot be booked twice.
            </DialogDescription>
          </DialogHeader>
          {conflictData && (
            <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-[13px] dark:border-amber-900 dark:bg-amber-950/30">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="size-3.5 text-amber-600" />
                Room {conflictData.roomNumber ?? '—'} — {conflictData.guestName ?? 'another guest'}
              </p>
              <p className="text-xs text-muted-foreground">
                {conflictData.confirmationNo ? `Reservation ${conflictData.confirmationNo} · ` : ''}
                {conflictData.checkIn ? new Date(conflictData.checkIn).toLocaleDateString() : ''} → {conflictData.checkOut ? new Date(conflictData.checkOut).toLocaleDateString() : ''}
              </p>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              className="rounded-lg"
              onClick={() => { setConflictOpen(false); setStep(1) }}
            >
              Change dates
            </Button>
            <Button
              className="rounded-lg"
              onClick={() => { setConflictOpen(false); setStep(2) }}
            >
              Pick another room
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Shared Guest/Company Profile popup (user request: linked CRM
          profile creation from the front-desk existing-guest flow) */}
      <GuestProfileFormDialog
        open={profileFormOpen}
        onOpenChange={setProfileFormOpen}
        presetName={guestSearchQuery.trim() || undefined}
        onSaved={(p: GuestProfileInput) => {
          handleGuestSelect({
            id: p.id ?? '',
            firstName: p.firstName ?? '',
            lastName: p.lastName ?? '',
            email: p.email ?? null,
            phone: p.phone ?? null,
            nationality: p.nationality ?? null,
            vipLevel: p.vipLevel ?? 'none',
          })
        }}
      />
    </Dialog>
  )
}

// ─── Backward-Compatible Wrapper ────────────────────────────────────────

export function NewReservationPage({ onBack, onCreated }: { onBack?: () => void; onCreated?: (reservation: Record<string, unknown>) => void }) {
  const [open, setOpen] = useState(true)
  return (
    <NewReservationDialog
      open={open}
      onOpenChange={(v) => { setOpen(v); if (!v) onBack?.() }}
      onCreated={(r) => { onCreated?.(r); setOpen(false) }}
    />
  )
}
