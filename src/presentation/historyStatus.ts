/** Visual state of a silent-refresh pixel square; `null` renders nothing (pre-commit appearance). */
export type HistoryStatus = 'loading' | 'warning' | null

export interface HistoryTaskState {
  hasData: boolean
  loading: boolean
  silent: boolean
  /** True when an initial/no-data error message is currently shown in place of a chart. */
  hasError: boolean
  /** True when the latest settled refresh failed while keeping prior data (or partially failed). */
  refreshFailed: boolean
}

/**
 * Only non-auto loads (initial load, query change, or explicit user reload) render a skeleton.
 * Auto-refreshes (`silent`) keep the existing data or initial error on screen.
 */
export function shouldShowSkeleton(state: HistoryTaskState): boolean {
  if (!state.loading) return false
  if (!state.hasData && !state.hasError) return true
  return !state.silent
}

/**
 * Resolve the compact pixel square status for a history panel or probe target.
 * Returns `null` while showing a skeleton, while idle without errors, or when only an initial error text is shown.
 */
export function resolveHistoryStatus(state: HistoryTaskState): HistoryStatus {
  if (shouldShowSkeleton(state)) return null
  if (state.loading) return 'loading'
  if (state.refreshFailed) return 'warning'
  return null
}

/** Invisible accessibility/test label for the pixel square (never shown visually or as a tooltip). */
export function historyStatusLabel(status: HistoryStatus): string | undefined {
  if (status === 'loading') return '正在加载'
  if (status === 'warning') return '刷新失败'
  return undefined
}
