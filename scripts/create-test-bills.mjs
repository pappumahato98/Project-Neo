/* Create three test purchase bills (different dates + costs) so the
 * unit-cost history "i" popup has data to show. */
const BASE = 'http://localhost:3000'

async function main() {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@meridian.com', password: 'admin123' }),
  }).then((r) => r.json())
  const token = login.accessToken
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  const vendors = await fetch(`${BASE}/api/vendors`, { headers: auth }).then((r) => r.json())
  const inv = await fetch(`${BASE}/api/inventory`, { headers: auth }).then((r) => r.json())
  const modes = await fetch(`${BASE}/api/payment-modes`, { headers: auth }).then((r) => r.json())

  const vendor = vendors.vendors.find((v) => v.status === 'active')
  const vendor2 = vendors.vendors.filter((v) => v.status === 'active')[1]
  const item = inv.items[0]
  const item2 = inv.items[1]
  const credit = modes.modes.find((m) => m.kind === 'credit') ?? modes.modes[0]
  const cash = modes.modes.find((m) => m.kind === 'cash') ?? modes.modes[0]
  console.log('vendor:', vendor.name, '| vendor2:', vendor2?.name, '| items:', item.name, '/', item2.name, '| modes:', credit.name, cash.name)

  const iso = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10)

  const bills = [
    { vendor, item, item2, daysAgo: 40, cost: 120, cost2: 85, mode: credit, invoice: 'INV-2045' },
    { vendor, item, item2, daysAgo: 18, cost: 135, cost2: 90, mode: cash, invoice: 'INV-2046' },
    { vendor: vendor2, item, item2, daysAgo: 5, cost: 150, cost2: 95, mode: credit, invoice: 'INV-2047' },
  ]

  for (const b of bills) {
    const body = {
      vendorId: b.vendor.id,
      invoiceNumber: b.invoice,
      purchaseDate: iso(b.daysAgo),
      purchaseMitiBS: '',
      billDate: iso(b.daysAgo),
      mitiBS: '',
      fiscalYear: '2083/84',
      paymentStatus: b.mode.kind === 'credit' ? 'unpaid' : 'paid',
      paymentMode: b.mode.name,
      store: '',
      department: '',
      withContract: false,
      contractId: null,
      overallDiscountType: 'amount',
      overallDiscountValue: 0,
      notes: 'test bill',
      lines: [
        { inventoryItemId: b.item.id, quantity: 10, unitCost: b.cost, vatEnabled: true, discountType: 'amount', discountValue: 0 },
        { inventoryItemId: b.item2.id, quantity: 5, unitCost: b.cost2, vatEnabled: false, discountType: 'amount', discountValue: 0 },
      ],
    }
    const res = await fetch(`${BASE}/api/inventory/purchase-bills`, {
      method: 'POST', headers: auth, body: JSON.stringify(body),
    }).then((r) => r.json())
    console.log(b.invoice, '->', res.bill ? res.bill.billNumber : JSON.stringify(res).slice(0, 200))
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
