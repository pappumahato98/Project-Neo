    /* ── Save actions (with shortcuts) — TWO rows per the improvement
       sketch: Hold / Save on the first row, View Hold / Save + New on
       the second. Sits directly BELOW the Billing Summary (the bottom
       left column of the bottom area). ── */
    const saveRow = (
      <div className="space-y-1.5 border-t border-border pt-2">
        {/* first row — Hold / Save */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button" variant="outline" className="h-9 gap-1.5 px-2 text-xs"
            onClick={holdPurchase}
            title="Hold this draft (Alt+H)"
          >
            <PauseCircle className="size-4 shrink-0" /> Hold
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Alt+H</kbd>
          </Button>
          <Button
            className="h-9 gap-1.5 px-2 text-xs" disabled={saveMutation.isPending}
            onClick={() => submitPurchase('save')}
            title="Save purchase (Ctrl+S)"
          >
            <Save className="size-4 shrink-0" /> {saveMutation.isPending ? 'Saving…' : editId ? 'Update' : 'Save'}
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Ctrl+S</kbd>
          </Button>
        </div>
        {/* second row — View Hold / Save + New */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button" variant="outline" className="h-9 gap-1.5 px-2 text-xs"
            onClick={() => setHoldsOpen(true)}
            title="View held drafts (Alt+V)"
          >
            <FolderOpen className="size-4 shrink-0" /> View Hold{holds.length > 0 ? ` (${holds.length})` : ''}
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Alt+V</kbd>
          </Button>
          <Button
            className="h-9 gap-1.5 bg-cyan-600 px-2 text-xs hover:bg-cyan-700" disabled={saveMutation.isPending}
            onClick={() => submitPurchase('new')}
            title="Save and start a new purchase (Ctrl+Shift+S)"
          >
            <FilePlus2 className="size-4 shrink-0" /> Save + New
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Ctrl+⇧S</kbd>
          </Button>
        </div>
      </div>
    )

    /* ── Bottom area — LEFT: Billing Summary (with the amount in
       words) and the save actions directly BELOW it · RIGHT: the
       Attachment drop zone with the Note box BELOW it (same
       arrangement in both layouts; the sidebar layout opens the two
       columns one breakpoint later since its content column is
       already narrower). The overall discount lives in the ONE footer
       row under the items table. ── */
    const bottomArea = (
        <div className={cn('grid gap-1.5', classicLayout ? 'lg:grid-cols-2' : 'xl:grid-cols-2')}>
          {/* LEFT — Billing Summary, save actions under it */}
          <div className="space-y-1.5">
            <Card className="flex flex-col p-2">
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Billing Summary</h3>
              <div className="flex flex-1 flex-col gap-y-1.5">
                {/* the summary rows spread evenly over the stretched card
                    (justify-between grows the gaps) so extra height from
                    the taller right column doesn't pile up above the
                    Amount-in-words footer */}
                <div className="flex flex-1 flex-col justify-between gap-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Subtotal Amount</span>
                    <span className="font-medium">{formatNPR(subtotal)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Discount Amount</span>
                    <span className="font-medium text-red-600">−{formatNPR(overallDiscount)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Non-taxable Amount</span>
                    <span className="font-medium">{formatNPR(nonTaxable)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Vatable Amount</span>
                    <span className="font-medium">{formatNPR(taxable)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">VAT 13%</span>
                    <span className="font-medium">{formatNPR(vatAmount)}</span>
                  </div>
                  <div className="flex items-center justify-between border-t border-border pt-1.5">
                    <span className="text-xs font-semibold">Grand Total</span>
                    <span className="text-base font-bold text-cyan-700 dark:text-cyan-400">{formatNPR(grandTotal)}</span>
                  </div>
                </div>

                <div className="rounded-md bg-muted/50 p-2">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Amount in Words</p>
                  <p className="text-[11px] italic leading-snug">{amountInWords(grandTotal)}</p>
                </div>
              </div>
            </Card>

            {saveRow}
          </div>

          {/* RIGHT — Attachment, with the Note box below it */}
          <div className="space-y-1.5">
            {/* Attachment — click or drag & drop (≤ 1 MB) */}
            <Card className="p-2">
              <div className="space-y-1">
                <Label>Attachment</Label>
                {form.attachment ? (
                  <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1.5">
                    <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{form.attachment.name}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{formatFileSize(form.attachment.size)}</span>
                    <Button
                      type="button" variant="ghost" size="icon" className="size-6"
                      aria-label="View attachment" title="View attachment"
                      onClick={() => openDataUrl(form.attachment!.data)}
                    >
                      <Eye className="size-3.5" />
                    </Button>
                    <Button
                      type="button" variant="ghost" size="icon" className="size-6 text-red-500"
                      aria-label="Remove attachment" title="Remove attachment"
                      onClick={removeAttachment}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>
                ) : (
                  <div
                    role="button" tabIndex={0}
                    aria-label="Attach purchase file — click or drag and drop"
                    onClick={() => document.getElementById('purchase-attachment-input')?.click()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        document.getElementById('purchase-attachment-input')?.click()
                      }
                    }}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault()
                      setDragOver(false)
                      const file = e.dataTransfer.files?.[0]
                      if (file) onAttachmentSelected(file)
                    }}
                    className={cn(
                      'flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed px-3 py-2.5 text-xs transition-colors',
                      dragOver
                        ? 'border-cyan-500 bg-cyan-50 text-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300'
                        : 'border-border text-muted-foreground hover:border-cyan-400 hover:bg-cyan-50/40 hover:text-cyan-700 dark:hover:bg-cyan-950/20',
                    )}
                  >
                    <Upload className="size-3.5" />
                    Click or drop a file here (≤ 1 MB)
                    <input
                      id="purchase-attachment-input"
                      type="file" className="hidden" accept="image/*,.pdf"
                      onChange={(e) => { onAttachmentSelected(e.target.files?.[0] ?? null); e.target.value = '' }}
                      aria-label="Attach purchase file"
                    />
                  </div>
                )}
              </div>
            </Card>

            {/* Note — below the attachment field */}
            <Card className="p-2">
              <div className="space-y-1">
                <Label>Note</Label>
                <Textarea
                  placeholder="Delivery remarks, due date…"
                  className="min-h-[52px] text-xs"
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  rows={3}
                />
              </div>
            </Card>
          </div>
        </div>
    )
