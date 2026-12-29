#!/usr/bin/env python3
"""Session 72 — replace the Purchase Items editable-rows card with the
sketch's entry-row pattern + read-only per-line breakdown table, and turn
the old 'Items Description' card into the 'Adjustment' card."""
import sys

PATH = 'src/components/modules/inventory/PurchaseSheetView.tsx'
src = open(PATH, encoding='utf-8').read()

START_A = '    /* ── Purchase Items — full width card with the Total Amount box and'
START_B = '    /* ── Items Description — every added item with VAT + the overall'
END_B = '    /* ── Bottom area — LEFT: Attachment with the Note box BELOW it ·'

ia = src.index(START_A)
ib = src.index(START_B)
ic = src.index(END_B)
assert ia < ib < ic, 'marker order broken'

NEW_A = r'''    /* ── Purchase Items Description (the improvement sketch) —
       1) an ENTRY ROW at the top: Product (searchable + yellow
          quick-create) · Scheme Yes/No · Quantity · Units · Rate (with
          the "i" previous-costs popup) · Total Amount (auto) ·
          Discount (Rs/%) · VAT 13% · Add / Clear buttons;
       2) the committed lines in a read-only table with the per-line
          breakdown: Sn · Product · Qty · Scheme · Rate · Amount ·
          Discount · Non-Vatable · Vatable · VAT Amount · Total —
          each line edited / removed through its # three-dots menu;
       3) the Total Amount box + Department / Branch field below. ── */

    // Entry-row draft math (mirrors the committed-line math)
    const draftItem = itemById.get(draft.inventoryItemId)
    const draftGross = (Number(draft.quantity) || 0) * (Number(draft.unitCost) || 0)
    const draftDiscount = Math.min(draftGross, draft.discountType === 'percent'
      ? (draftGross * (Number(draft.discountValue) || 0)) / 100
      : Number(draft.discountValue) || 0)
    const draftNet = draftGross - draftDiscount
    const draftMouRate = contractRates.get(draft.inventoryItemId)
    const isDraftMouRate = draftMouRate != null && draft.unitCost === draftMouRate

    const purchaseItemsCard = (
        <Card className="p-2.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Purchase Items Description</h3>
            <Badge variant="secondary" className="text-[11px]">{form.lines.length} item{form.lines.length !== 1 ? 's' : ''}</Badge>
          </div>

          {/* ── ENTRY ROW — fill and press Add; the line drops into the
              table below. The same row edits an existing line (loaded
              from the table's # menu). ── */}
          <div id="purchase-entry-row" className="rounded-lg border border-border bg-muted/20 p-2">
            <div className="flex flex-wrap items-end gap-x-2 gap-y-1.5">
              {/* Product — searchable, + quick-create on the label row */}
              <div className="min-w-[200px] flex-[2_2_0%] space-y-1">
                <div className="flex items-center justify-between gap-1.5">
                  <Label className="text-[10px] font-medium text-muted-foreground">Product</Label>
                  <button
                    type="button"
                    onClick={() => setNewItemOpen(true)}
                    aria-label="Add new item"
                    title="Add — create a new inventory item"
                    className="flex size-6 shrink-0 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm transition-colors hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-amber-400/40 dark:bg-amber-500 dark:text-amber-950"
                  >
                    <Plus className="size-3" strokeWidth={2.5} />
                  </button>
                </div>
                <SearchableSelect
                  options={itemOptions}
                  value={draft.inventoryItemId}
                  onValueChange={onDraftItemChange}
                  placeholder="Type to find an item…"
                  searchPlaceholder="Search item by name / category…"
                  emptyText="No item matches"
                  triggerClassName="h-9"
                  footerLabel="+  Create new item…"
                  onFooterSelect={() => setNewItemOpen(true)}
                  aria-label="Product for the new line"
                />
                {draftItem && (
                  <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                    <span>in stock: {draftItem.currentStock} {draftItem.unit}</span>
                    {isDraftMouRate && (
                      <Badge variant="outline" className="gap-0.5 border-cyan-300 bg-cyan-50 px-1 py-0 text-[9px] text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                        <FileSignature className="size-2.5" /> MOU rate
                      </Badge>
                    )}
                  </p>
                )}
              </div>

              {/* Scheme — vendor promotional deal (Yes / No) */}
              <div className="w-[92px] shrink-0 space-y-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Scheme</Label>
                <Select
                  value={draft.scheme ? 'yes' : 'no'}
                  onValueChange={(v) => setDraft((d) => ({ ...d, scheme: v === 'yes' }))}
                >
                  <SelectTrigger size="sm" className="h-9 text-xs" aria-label="Vendor scheme for this line">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="no" className="text-xs">No</SelectItem>
                    <SelectItem value="yes" className="text-xs">Yes</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Quantity */}
              <div className="w-[86px] shrink-0 space-y-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Quantity</Label>
                <Input
                  type="number" min={0} step={0.01}
                  className="h-9 px-2 text-[13px]"
                  value={draft.quantity || ''}
                  onChange={(e) => setDraft((d) => ({ ...d, quantity: Number(e.target.value) }))}
                  onKeyDown={(e) => e.key === 'Enter' && addDraftLine()}
                  aria-label="Quantity for the new line"
                />
              </div>

              {/* Units — defaults to the item's unit, editable */}
              <div className="w-[84px] shrink-0 space-y-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Units</Label>
                <Input
                  list="purchase-entry-units"
                  className="h-9 px-2 text-[13px]"
                  value={draft.unit}
                  placeholder={draftItem?.unit ?? 'pcs'}
                  onChange={(e) => setDraft((d) => ({ ...d, unit: e.target.value }))}
                  aria-label="Unit for the new line"
                />
                <datalist id="purchase-entry-units">
                  {['pcs', 'kg', 'ltr', 'mtr', 'box', 'pack', 'set', 'bag', 'crate', 'dozen', 'roll'].map((u) => (
                    <option key={u} value={u} />
                  ))}
                </datalist>
              </div>

              {/* Rate — with the "i" previous-unit-costs popup */}
              <div className="w-[112px] shrink-0 space-y-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Rate (Rs)</Label>
                <div className="flex items-center gap-0.5">
                  <Input
                    type="number" min={0} step={0.01}
                    className="h-9 min-w-0 flex-1 px-2 text-[13px]"
                    value={draft.unitCost || ''}
                    onChange={(e) => setDraft((d) => ({ ...d, unitCost: Number(e.target.value) }))}
                    onKeyDown={(e) => e.key === 'Enter' && addDraftLine()}
                    aria-label="Unit rate for the new line"
                  />
                  <UnitCostInfoButton item={draftItem} history={unitCostHistory.get(draft.inventoryItemId) ?? []} />
                </div>
              </div>

              {/* Total Amount — auto (qty × rate − line discount) */}
              <div className="w-[116px] shrink-0 space-y-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Total Amount</Label>
                <div
                  className="flex h-9 items-center justify-end rounded-md border border-input bg-muted/50 px-2 text-[13px] font-semibold"
                  title={draftDiscount > 0
                    ? `${formatNPR(draftGross)} − ${formatNPR(draftDiscount)} discount`
                    : undefined}
                >
                  {formatNPR(draftNet)}
                </div>
              </div>

              {/* Discount — Rs / % toggle + value */}
              <div className="w-[140px] shrink-0 space-y-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Discount</Label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Discount type for the new line"
                    title={draft.discountType === 'amount' ? 'Discount by amount (Rs.)' : 'Discount by percent (%)'}
                    onClick={() => setDraft((d) => ({ ...d, discountType: d.discountType === 'amount' ? 'percent' : 'amount' }))}
                    className="h-9 w-10 shrink-0 rounded-md border border-input text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-muted/50"
                  >
                    {draft.discountType === 'amount' ? 'Rs' : '%'}
                  </button>
                  <Input
                    type="number" min={0} step={0.01}
                    className="h-9 w-full min-w-0 px-2 text-[13px]"
                    value={draft.discountValue || ''}
                    onChange={(e) => setDraft((d) => ({ ...d, discountValue: Number(e.target.value) }))}
                    onKeyDown={(e) => e.key === 'Enter' && addDraftLine()}
                    aria-label="Discount for the new line"
                  />
                </div>
              </div>

              {/* VAT 13% toggle */}
              <div className="w-[74px] shrink-0 space-y-1">
                <Label className="text-[10px] font-medium text-muted-foreground">VAT</Label>
                <button
                  type="button" role="switch" aria-checked={draft.vatEnabled}
                  aria-label="VAT 13% for the new line"
                  onClick={() => setDraft((d) => ({ ...d, vatEnabled: !d.vatEnabled }))}
                  className={cn(
                    'inline-flex h-9 w-full items-center justify-center rounded-md border text-[11px] font-semibold transition-colors',
                    draft.vatEnabled
                      ? 'border-cyan-400 bg-cyan-50 text-cyan-700 hover:bg-cyan-100 dark:border-cyan-700 dark:bg-cyan-950 dark:text-cyan-300'
                      : 'border-input text-muted-foreground hover:bg-muted/50',
                  )}
                >
                  13%
                </button>
              </div>

              {/* Add / Clear (or Update / Cancel while editing) */}
              <div className="flex shrink-0 items-center gap-1.5 pb-0.5">
                <Button
                  type="button"
                  className="h-9 gap-1 px-2.5 text-xs"
                  onClick={addDraftLine}
                  title={editingKey ? 'Apply the changes to this line' : 'Add the line to the purchase (Enter)'}
                >
                  {editingKey ? <CheckCircle2 className="size-3.5" /> : <PackagePlus className="size-3.5" />}
                  {editingKey ? 'Update' : 'Add'}
                </Button>
                <Button
                  type="button" variant="outline"
                  className="h-9 gap-1 px-2.5 text-xs"
                  onClick={clearDraft}
                  title={editingKey ? 'Cancel editing this line' : 'Clear the entry row'}
                >
                  <X className="size-3.5" />
                  {editingKey ? 'Cancel' : 'Clear'}
                </Button>
              </div>
            </div>
            {editingKey && (
              <p className="mt-1.5 flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-700 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300">
                <Pencil className="size-3" />
                Editing line {form.lines.findIndex((l) => l.key === editingKey) + 1} — press Update to save the changes, or Cancel.
              </p>
            )}
          </div>

          {/* ── Added items — the read-only per-line breakdown table ── */}
          <div className="mt-2 rounded-lg border border-border">
            <Table scrollClassName="max-h-[38vh] overflow-y-auto">
              <TableHeader className="sticky top-0 z-10">
                <TableRow>
                  <TableHead className="w-[34px] px-1.5 py-2 text-center text-[10px]">Sn</TableHead>
                  <TableHead className="px-2 py-2 text-[10px]">Product</TableHead>
                  <TableHead className="w-[80px] px-2 py-2 text-[10px]">Qty</TableHead>
                  <TableHead className="w-[60px] px-2 py-2 text-center text-[10px]">Scheme</TableHead>
                  <TableHead className="w-[88px] px-2 py-2 text-right text-[10px]">Rate</TableHead>
                  <TableHead className="w-[96px] px-2 py-2 text-right text-[10px]">Amount</TableHead>
                  <TableHead className="w-[96px] px-2 py-2 text-right text-[10px]">Discount</TableHead>
                  <TableHead className="w-[96px] px-2 py-2 text-right text-[10px]">Non-Vatable</TableHead>
                  <TableHead className="w-[92px] px-2 py-2 text-right text-[10px]">Vatable</TableHead>
                  <TableHead className="w-[88px] px-2 py-2 text-right text-[10px]">VAT Amount</TableHead>
                  <TableHead className="w-[104px] px-2 py-2 text-right text-[10px]">Total</TableHead>
                  <TableHead className="w-[36px] px-1 py-2 text-center text-[10px]">#</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {form.lines.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={12} className="py-6 text-center text-xs text-muted-foreground">
                      No items added yet — fill the entry row above and press <span className="font-medium text-foreground">Add</span>.
                    </TableCell>
                  </TableRow>
                ) : (
                  form.lines.map((line, idx) => {
                    const item = itemById.get(line.inventoryItemId)
                    const computed = lineComputeds[idx]
                    const mouRate = contractRates.get(line.inventoryItemId)
                    const isMouRate = mouRate != null && line.unitCost === mouRate
                    const net = computed?.net ?? 0
                    const lineVat = line.vatEnabled ? Math.round(net * VAT_RATE * 100) / 100 : 0
                    return (
                      <TableRow key={line.key} className="transition-colors hover:bg-muted/40">
                        <TableCell className="px-1.5 py-1.5 text-center text-[11px] text-muted-foreground">{idx + 1}</TableCell>
                        <TableCell className="px-2 py-1.5">
                          <p className="text-xs font-medium">{item?.name ?? '—'}</p>
                          <p className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                            <span>in stock: {item?.currentStock ?? '—'} {item?.unit ?? ''}</span>
                            {isMouRate && (
                              <Badge variant="outline" className="gap-0.5 border-cyan-300 bg-cyan-50 px-1 py-0 text-[9px] text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                                <FileSignature className="size-2.5" /> MOU rate
                              </Badge>
                            )}
                          </p>
                        </TableCell>
                        <TableCell className="px-2 py-1.5 text-[11px]">
                          <span className="font-medium">{line.quantity}</span>{' '}
                          <span className="text-[10px] text-muted-foreground">{line.unit || item?.unit || ''}</span>
                        </TableCell>
                        <TableCell className="px-2 py-1.5 text-center">
                          {line.scheme ? (
                            <Badge variant="outline" className="border-green-300 bg-green-50 px-1.5 text-[9px] font-semibold text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300">Yes</Badge>
                          ) : (
                            <span className="text-[10px] text-muted-foreground">No</span>
                          )}
                        </TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">{formatNPR(line.unitCost)}</TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">{formatNPR(computed?.gross ?? 0)}</TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">
                          {computed && computed.discount > 0 ? <span className="text-red-600">−{formatNPR(computed.discount)}</span> : '—'}
                        </TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">{line.vatEnabled ? '—' : formatNPR(net)}</TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">{line.vatEnabled ? formatNPR(net) : '—'}</TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">{line.vatEnabled ? formatNPR(lineVat) : '—'}</TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-xs font-semibold">{formatNPR(net + lineVat)}</TableCell>
                        <TableCell className="p-0 text-center">
                          {/* # — per-line action menu: Edit / Remove */}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="size-7" aria-label={`Actions for line ${idx + 1}`}>
                                <MoreHorizontal className="size-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-40">
                              <DropdownMenuItem className="gap-2 text-xs" onClick={() => editLine(idx)}>
                                <Pencil className="size-3.5" /> Edit
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="gap-2 text-xs text-red-600 focus:text-red-600" onClick={() => removeLine(idx)}>
                                <Trash2 className="size-3.5" /> Remove
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>

          {formTouched && formLinesInvalid && (
            <p className="mt-2"><FieldError>Add at least one item and a quantity greater than 0</FieldError></p>
          )}

          {/* Total Amount box (after all line discounts), then the
              Department / Branch field right after it — when filled the
              purchase auto-posts a voucher for this department */}
          <div className="mt-2.5 space-y-2.5 border-t border-border pt-2.5">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <div className="flex items-baseline gap-2 rounded-lg border border-border bg-muted/50 px-3 py-1.5">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Total Amount</span>
                <span className="text-base font-bold text-cyan-700 dark:text-cyan-400">{formatNPR(subtotal)}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Label className="shrink-0 text-xs">Department / Branch</Label>
              <SearchableSelect
                className="min-w-0 flex-1 sm:max-w-xs"
                triggerClassName="h-8"
                options={departmentOptions}
                value={form.department}
                onValueChange={(v) => setForm((f) => ({ ...f, department: v }))}
                placeholder="Select department / branch…"
                searchPlaceholder="Search department…"
                emptyText="No departments found"
                allowClear
                aria-label="Department or branch for voucher posting"
              />
            </div>
          </div>
        </Card>
    )

'''

NEW_B = r'''    /* ── Adjustment — the overall bill discount (Rs or %), relocated
       from the old Items Description card per the improvement sketch.
       The full per-line breakdown now lives in the Purchase Items
       Description table above. ── */
    const adjustmentCard = (
        <Card className="p-2.5">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Adjustment</h3>
          <div className="flex flex-wrap items-center gap-2">
            <Label className="shrink-0 text-xs">Overall Discount</Label>
            <ToggleGroup
              type="single" value={form.overallDiscountType}
              onValueChange={(v) => v && setForm((f) => ({ ...f, overallDiscountType: v as 'amount' | 'percent' }))}
              className="gap-1 rounded-lg border border-border p-0.5"
              aria-label="Overall discount type"
            >
              <ToggleGroupItem value="amount" className="h-6 rounded-md px-3 text-xs data-[state=on]:bg-muted">
                Rs
              </ToggleGroupItem>
              <ToggleGroupItem value="percent" className="h-6 rounded-md px-3 text-xs data-[state=on]:bg-muted">
                %
              </ToggleGroupItem>
            </ToggleGroup>
            <Input
              type="number" min={0} step={0.01}
              className="h-7 w-24 text-xs"
              value={form.overallDiscountValue || ''}
              onChange={(e) => setForm((f) => ({ ...f, overallDiscountValue: Number(e.target.value) }))}
              aria-label="Overall discount value"
            />
            {overallDiscount > 0 && (
              <span className="text-[11px] text-muted-foreground">= {formatNPR(overallDiscount)}</span>
            )}
          </div>
          <p className="mt-1.5 text-[10px] text-muted-foreground">
            Applied to the whole bill after VAT — as an amount (Rs) or a % of the subtotal.
          </p>
        </Card>
    )

'''

src = src[:ia] + NEW_A + NEW_B + src[ic:]
open(PATH, 'w', encoding='utf-8').write(src)
print('replaced Purchase Items + Items Description blocks OK')
