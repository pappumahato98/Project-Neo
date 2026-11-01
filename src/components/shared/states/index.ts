/**
 * states — the unified 10-state UI system barrel.
 *
 *   ① EmptyState            no data at all
 *   ② LoadingState          skeletons / spinners (table, cards, page, terminal…)
 *   ③ ErrorState            fetch/operation errors (auto-detects offline)
 *   ④ OfflineState/Banner   no internet (global banner auto-managed)
 *   ⑤ SlowNetworkBanner     degraded connection advisory (auto-managed)
 *   ⑥ NoResultsState        search/filters matched nothing
 *   ⑦ PermissionDeniedState role can't access view/action (+PermissionHint)
 *   ⑧ SessionExpiredDialog  401 → clear modal with countdown (global)
 *   ⑨ FormValidation        FieldError / ValidationSummary / useFormValidation
 *   ⑩ SuccessState/Dialog   explicit completion with animated check
 *
 * Import everything from one place:
 *   import { EmptyState, LoadingState, ErrorState } from '@/components/shared/states'
 */
export { EmptyState } from './empty-state'
export { LoadingState } from './loading-state'
export { ErrorState } from './error-state'
export { OfflineState, OfflineBanner } from './offline-state'
export { SlowNetworkBanner } from './slow-network'
export { NoResultsState, NoResultsInline } from './no-results-state'
export { PermissionDeniedState, PermissionHint } from './permission-denied-state'
export { SessionExpiredDialog, notifySessionExpired } from './session-expired'
export {
  FieldError,
  FieldSuccess,
  FieldHint,
  ValidationSummary,
  useFormValidation,
  type FieldRule,
  type ValidationRules,
} from './form-validation'
export { SuccessState, SuccessDialog } from './success-state'
export { StateContainer, StateBubble, Delayed, AnimatedCheck } from './state-visual'
export type { StateTone, StateSize } from './state-visual'
