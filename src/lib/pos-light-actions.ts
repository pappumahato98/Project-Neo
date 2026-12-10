/**
 * Scoped POS cache invalidation — the "slow order punch" fix.
 *
 * Every /api/pos mutation used to invalidate the ENTIRE ['pos', pid] cache
 * family (terminal, kitchen, orders, payments, bills, analyzer, daily-sales,
 * tax-config, settings, reports) — all mounted side-by-side in PosModule —
 * so a single qty stepper click refetched ~10 heavy queries and made the
 * terminal feel sluggish.
 *
 * LIGHT actions only touch ticket/item state that the terminal, kitchen
 * display and open-orders list show, so they invalidate just those three.
 * Money actions (settle / void / refund / comp / cancel / split / merge)
 * still fan out to every cache including dashboard + folios.
 */
export const LIGHT_POS_ACTIONS: ReadonlySet<string> = new Set([
  'create_order',
  'add_items',
  'update_item_qty',
  'set_item_status',
  'rename_item',
  'update_guest',
  'update_order_status',
  'apply_discount',
  'add_waiter',
  'add_delivery_person',
  'create_company',
  'print_bill',
  'print_kot',
  'seat_reservation',
  'create_reservation',
  'update_reservation_status',
  'update_reservation',
  'force_take_table',
  // cross-module links (banquet / front-desk stay) — only the terminal's
  // reservation rows change
  'expand_to_banquet',
  'link_stay',
  'unlink_stay',
  'transfer_table',
  'transfer_items',
  'move_items',
  'split_item_qty',
  'split_multi',
  'merge_tables',
  'update_table_features',
])

/** True when the action only needs terminal/kitchen/orders invalidation. */
export function isLightPosAction(action: unknown): boolean {
  return typeof action === 'string' && LIGHT_POS_ACTIONS.has(action)
}
