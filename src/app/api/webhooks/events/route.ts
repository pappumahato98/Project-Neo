import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError } from '@/lib/api-response'
import { WEBHOOK_EVENTS } from '@/lib/webhooks'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── Available Event Types with Descriptions ─────────────────────
const EVENT_DESCRIPTIONS: Record<string, { description: string; category: string; exampleData: Record<string, unknown> }> = {
  check_in: {
    description: 'Triggered when a guest checks in to a room',
    category: 'Front Desk',
    exampleData: { reservationId: 'res_123', guestName: 'John Doe', roomNumber: '101', checkInTime: '2025-01-01T14:00:00Z' },
  },
  check_out: {
    description: 'Triggered when a guest checks out of a room',
    category: 'Front Desk',
    exampleData: { reservationId: 'res_123', guestName: 'John Doe', roomNumber: '101', checkOutTime: '2025-01-03T11:00:00Z', folioBalance: 0 },
  },
  reservation_created: {
    description: 'Triggered when a new reservation is created',
    category: 'Reservations',
    exampleData: { reservationId: 'res_123', confirmationNo: 'CONF-001', guestName: 'John Doe', checkIn: '2025-01-01', checkOut: '2025-01-03', totalAmount: 15000 },
  },
  reservation_cancelled: {
    description: 'Triggered when a reservation is cancelled',
    category: 'Reservations',
    exampleData: { reservationId: 'res_123', cancellationReason: 'Guest request', cancelledBy: 'front_desk' },
  },
  reservation_modified: {
    description: 'Triggered when a reservation is modified',
    category: 'Reservations',
    exampleData: { reservationId: 'res_123', changes: { checkOut: '2025-01-04' }, modifiedBy: 'guest' },
  },
  payment_received: {
    description: 'Triggered when a payment is received on a folio',
    category: 'Billing',
    exampleData: { folioId: 'folio_123', amount: 5000, paymentMethod: 'card', reference: 'TXN-001' },
  },
  payment_refunded: {
    description: 'Triggered when a payment is refunded',
    category: 'Billing',
    exampleData: { folioId: 'folio_123', amount: 2000, reason: 'Overcharge', reference: 'REF-001' },
  },
  room_status_change: {
    description: 'Triggered when a room status changes (e.g., vacant_clean → occupied)',
    category: 'Rooms',
    exampleData: { roomId: 'room_101', roomNumber: '101', previousStatus: 'vacant_clean', newStatus: 'occupied' },
  },
  housekeeping_completed: {
    description: 'Triggered when a housekeeping task is marked as completed',
    category: 'Housekeeping',
    exampleData: { taskId: 'hk_123', roomNumber: '101', taskType: 'cleaning', completedBy: 'staff_001' },
  },
  folio_closed: {
    description: 'Triggered when a guest folio is closed (typically at check-out)',
    category: 'Billing',
    exampleData: { folioId: 'folio_123', reservationId: 'res_123', finalBalance: 0, totalCharges: 15000, totalPayments: 15000 },
  },
  guest_created: {
    description: 'Triggered when a new guest profile is created',
    category: 'CRM',
    exampleData: { guestId: 'guest_123', name: 'John Doe', email: 'john@example.com', vipLevel: 'none' },
  },
  guest_updated: {
    description: 'Triggered when a guest profile is updated',
    category: 'CRM',
    exampleData: { guestId: 'guest_123', changes: { vipLevel: 'gold' }, updatedBy: 'manager' },
  },
  invoice_created: {
    description: 'Triggered when a new invoice is generated',
    category: 'Accounting',
    exampleData: { invoiceId: 'inv_123', invoiceNo: 'INV-001', amount: 15000, guestName: 'John Doe' },
  },
  night_audit_completed: {
    description: 'Triggered when the night audit process completes',
    category: 'Operations',
    exampleData: { auditDate: '2025-01-01', totalRevenue: 250000, roomsOccupied: 45, totalRooms: 50 },
  },
  shift_opened: {
    description: 'Triggered when a cashier shift is opened',
    category: 'Operations',
    exampleData: { shiftId: 'shift_123', openedBy: 'staff_001', openingBalance: 50000 },
  },
  shift_closed: {
    description: 'Triggered when a cashier shift is closed',
    category: 'Operations',
    exampleData: { shiftId: 'shift_123', closedBy: 'staff_001', closingBalance: 75000, cashSales: 25000 },
  },
}

// ─── GET: List all available event types ─────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const events = WEBHOOK_EVENTS.map((event) => {
      const info = EVENT_DESCRIPTIONS[event] || {
        description: event,
        category: 'General',
        exampleData: {},
      }
      return {
        type: event,
        description: info.description,
        category: info.category,
        exampleData: info.exampleData,
      }
    })

    // Group by category
    const categories: Record<string, typeof events> = {}
    for (const event of events) {
      const cat = event.category
      if (!categories[cat]) categories[cat] = []
      categories[cat].push(event)
    }

    return cachedJson(
      {
        events,
        categories,
        total: events.length,
      },
      request,
      { tier: 'static' },
    )
  } catch (error) {
    console.error('Webhook events error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to list events', 500, msg.substring(0, 300))
  }
}
