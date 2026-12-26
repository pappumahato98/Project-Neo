import { create } from 'zustand'

// ── Inventory module UI state ─────────────────────────────────
// Cross-component flags for the Inventory shell. Currently holds the
// "Add New Purchase" full-form flag so the module shell can hide its
// sub-tabs and give the entry form the entire viewport.
interface InventoryUiState {
  purchaseFormOpen: boolean
  setPurchaseFormOpen: (open: boolean) => void
}

export const useInventoryUiStore = create<InventoryUiState>((set) => ({
  purchaseFormOpen: false,
  setPurchaseFormOpen: (open) => set({ purchaseFormOpen: open }),
}))
