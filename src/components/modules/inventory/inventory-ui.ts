import { create } from 'zustand'

// ── Inventory module UI state ─────────────────────────────────
// Cross-component flags for the Inventory shell:
//  • purchaseFormOpen — hides the module sub-tabs while the
//    "Add New Purchase" full-form page is open, AND tells the GLOBAL
//    app header to swap its breadcrumb for the purchase-form header
//    (logo box + "Inventory" title + "← Back to purchase sheet" pill —
//    user request: that header belongs at the top of the global
//    header, not inside the form page).
//  • purchaseFormHeader — what the global header should display
//    (editing vs. creating + the bill number being edited).
//  • purchaseFormBackSignal — bumping it asks the open purchase form
//    to go back to the purchase sheet list (the global header's back
//    pill). The form component owns the mode state, so the header
//    signals through the store instead of reaching into the component.
interface PurchaseFormHeaderInfo {
  editing: boolean
  billNumber: string | null
  /** 'sidebar' = the relocated global header shows; 'classic' keeps the
   *  previous arrangement (breadcrumb + the form's own small header). */
  layout: 'sidebar' | 'classic'
}

interface InventoryUiState {
  purchaseFormOpen: boolean
  setPurchaseFormOpen: (open: boolean) => void
  purchaseFormHeader: PurchaseFormHeaderInfo | null
  setPurchaseFormHeader: (info: PurchaseFormHeaderInfo | null) => void
  purchaseFormBackSignal: number
  /** Ask the open purchase form to go back to the purchase sheet list. */
  goBackToPurchaseList: () => void
}

export const useInventoryUiStore = create<InventoryUiState>((set) => ({
  purchaseFormOpen: false,
  setPurchaseFormOpen: (open) => set({ purchaseFormOpen: open }),
  purchaseFormHeader: null,
  setPurchaseFormHeader: (info) => set({ purchaseFormHeader: info }),
  purchaseFormBackSignal: 0,
  goBackToPurchaseList: () =>
    set((s) => ({ purchaseFormBackSignal: s.purchaseFormBackSignal + 1 })),
}))
