#!/usr/bin/env python3
"""
Purchase form (both layouts) — Session 71:
 1. Reduce row-to-row space gapping + remove unnecessary hint texts.
 2. Rearrange bottom area: Billing Summary LEFT (+ save actions directly
    below it), Attachment & Note RIGHT (note box below attachment).
 3. Fix the 'Total Amount' box under the Purchase Items Description —
    it showed the pre-VAT subtotal; it now shows the bill's GRAND TOTAL
    (lines + VAT − overall discount), matching the Billing Summary.
Every replacement asserts exactly one occurrence (marker-block excepted).
"""
import sys

PATH = 'src/components/modules/inventory/PurchaseSheetView.tsx'
src = open(PATH, encoding='utf-8').read()
failures = []


def rep(old: str, new: str, label: str, count: int = 1):
    global src
    n = src.count(old)
    if n != count:
        failures.append(f'{label}: expected {count} occurrence(s), found {n}')
        return
    src = src.replace(old, new)


# ── R1: file header comment — bottom area + save actions arrangement ──
rep(
""" *      \u2013 Bottom area: Attachment + Note on the LEFT \u00b7 Billing Summary
 *        + amount in words on the RIGHT (the drag & drop attachment
 *        \u2264 1 MB stays on the left).
 *      \u2013 Save actions bottom right, TWO rows: Hold / Save, then
 *        View Hold / Save + New (with shortcut keys).""",
""" *      \u2013 Bottom area: Billing Summary + amount in words on the
 *        LEFT, with the save actions (TWO rows: Hold / Save, then View
 *        Hold / Save + New \u2014 shortcut keys) directly below it \u00b7 the
 *        Attachment drop zone with the Note box below it on the RIGHT.""",
'R1 header comment')

# ── R2: classic layout description in the header comment ──
rep(
""" *      \u2013 'classic': the previous stacked rows \u2014 Vendor Details card (6-box
 *        first row + 4-box second row), then Purchase Items, Attachment /
 *        Note / Billing Summary, save actions.""",
""" *      \u2013 'classic': the previous stacked rows \u2014 Vendor Details card (6-box
 *        first row + 4-box second row), then Purchase Items, Billing
 *        Summary + save actions (left) / Attachment + Note (right).""",
'R2 classic header')

# ── R3-R12: shared field blocks — tighten label→input gap ──
FIELDS = [
    ('fyField', '<FieldLabel><Label>Fiscal Year *</Label></FieldLabel>'),
    ('purchaseAdField', '<FieldLabel><Label>Purchase Date (AD) *</Label></FieldLabel>'),
    ('purchaseBsField', '<FieldLabel><Label>Purchase Date (BS)</Label></FieldLabel>'),
    ('billAdField', '<FieldLabel><Label>Billing Date (AD) *</Label></FieldLabel>'),
    ('billBsField', '<FieldLabel><Label>Billing Date (BS)</Label></FieldLabel>'),
    ('invoiceField', '<FieldLabel><Label>Invoice No. / Bill No. *</Label></FieldLabel>'),
    ('payModeField', '<FieldLabel><Label>Payment Mode *</Label></FieldLabel>'),
]
for name, child in FIELDS:
    rep(
        f'<div className="space-y-1.5">\n        {child}',
        f'<div className="space-y-1">\n        {child}',
        f'R-field {name}')

rep(
    '<div className="space-y-1.5">\n        <div className="flex items-center gap-1.5">\n          <Label>Store</Label>',
    '<div className="space-y-1">\n        <div className="flex items-center gap-1.5">\n          <Label>Store</Label>',
    'R4 storeField')

rep(
    '<div className="space-y-1.5">\n        <div className="flex items-center justify-between gap-1.5">\n          <Label>Vendor / Suppliers *</Label>',
    '<div className="space-y-1">\n        <div className="flex items-center justify-between gap-1.5">\n          <Label>Vendor / Suppliers *</Label>',
    'R9 vendorField')

rep(
    '<div className="space-y-1.5">\n        {/* the FileSignature menu sits on the LABEL row (the same',
    '<div className="space-y-1">\n        {/* the FileSignature menu sits on the LABEL row (the same',
    'R12 contractField')

# ── R13: entry row — tighter row gap ──
rep(
    '<div className="grid grid-cols-6 gap-x-2 gap-y-1.5 lg:grid-cols-12 lg:items-end lg:gap-x-2.5">',
    '<div className="grid grid-cols-6 gap-x-2 gap-y-1 lg:grid-cols-12 lg:items-end lg:gap-x-2.5">',
    'R13 entry grid')

# ── R14: items card — tighter padding + header gap ──
rep(
    '<Card className="p-2.5">\n          <div className="mb-2 flex items-center justify-between">',
    '<Card className="p-2">\n          <div className="mb-1.5 flex items-center justify-between">',
    'R14 items card')

# ── R15: items table wrapper ──
rep(
    '<div className="mt-2 rounded-lg border border-border">',
    '<div className="mt-1.5 rounded-lg border border-border">',
    'R15 table wrapper')

# ── R16: footer row — comment + spacing ──
rep(
"""          {/* \u2500\u2500 ONE paper-bill footer row under the table: the Overall
              Discount field (Rs / % \u2014 relocated here from the old
              separate Adjustment card) on the left, the running Total
              Amount box on the right. The old Department / Branch
              select moved up into the entry row. \u2500\u2500 */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-2">""",
"""          {/* \u2500\u2500 ONE paper-bill footer row under the table: the Overall
              Discount field (Rs / % \u2014 relocated here from the old
              separate Adjustment card) on the left, the bill's GRAND
              TOTAL (lines + VAT \u2212 overall discount \u2014 matches the
              Billing Summary) on the right. The old Department /
              Branch select moved up into the entry row. \u2500\u2500 */}
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-1.5">""",
    'R16 footer row')

# ── R17: footer Total Amount box — subtotal (pre-VAT) → grand total ──
rep(
    '<span className="text-base font-bold text-cyan-700 dark:text-cyan-400">{formatNPR(subtotal)}</span>',
    '<span className="text-base font-bold text-cyan-700 dark:text-cyan-400">{formatNPR(grandTotal)}</span>',
    'R17 footer total')

# ── R18: the big block — new saveRow (defined first) + restructured
#     bottomArea: Billing Summary LEFT + save actions below it,
#     Attachment + Note RIGHT (note below attachment) ──
START = '    /* \u2500\u2500 Bottom area \u2014 LEFT: the attachment drop zone with the Note'
END = '    /** Right-column content \u2014 identical in both layouts. */'
i = src.find(START)
j = src.find(END)
if i < 0 or j < 0 or j < i:
    failures.append(f'R18 markers: start={i}, end={j}')
else:
    NEW_BLOCK = open('scripts/session71-bottom-area.tsx', encoding='utf-8').read()
    src = src[:i] + NEW_BLOCK + '\n\n' + src[j:]

# ── R19: mainContent — saveRow moved inside bottomArea ──
rep(
"""    /** Right-column content \u2014 identical in both layouts. */
    const mainContent = (
      <>
        {purchaseItemsCard}
        {bottomArea}
        {saveRow}
      </>
    )""",
"""    /** Right-column content \u2014 identical in both layouts. */
    const mainContent = (
      <>
        {purchaseItemsCard}
        {bottomArea}
      </>
    )""",
    'R19 mainContent')

# ── R20: sidebar Vendor Details card — tighter padding/gaps ──
rep(
    '<Card className="p-2.5 lg:sticky lg:top-1.5 lg:max-h-[calc(100vh-4.5rem)] lg:overflow-y-auto">\n                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Vendor Details</h3>\n                <div className="space-y-2">',
    '<Card className="p-2 lg:sticky lg:top-1.5 lg:max-h-[calc(100vh-4.5rem)] lg:overflow-y-auto">\n                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Vendor Details</h3>\n                <div className="space-y-1.5">',
    'R20 sidebar card')

# ── R21: classic Vendor Details card — tighter grid gaps ──
rep(
    '<div className="grid gap-x-2.5 gap-y-1.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">',
    '<div className="grid gap-x-2 gap-y-1 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">',
    'R21 classic grid 1')
rep(
    '<div className="mt-1.5 grid gap-x-2.5 gap-y-1.5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">',
    '<div className="mt-1 grid gap-x-2 gap-y-1 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">',
    'R21 classic grid 2')

# ── R22: sidebar layout comment — new arrangement wording ──
rep(
"""                the Purchase Items Description (entry row + items
                table) \u2192 Adjustment / Attachment + Note / Billing
                Summary \u2192 save actions filling the RIGHT column \u2500\u2500 */}""",
"""                the Purchase Items Description (entry row + items
                table) \u2192 Billing Summary + save actions on the LEFT
                \u00b7 Attachment + Note on the RIGHT filling the content
                column \u2500\u2500 */}""",
    'R22 sidebar comment')

if failures:
    print('FAILED — no file written:')
    for f in failures:
        print('  ✗', f)
    sys.exit(1)

open(PATH, 'w', encoding='utf-8').write(src)
print(f'OK — all replacements applied to {PATH}')
