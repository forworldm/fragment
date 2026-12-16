/** Options shared by history loaders; request-window construction belongs to those loaders. */
export interface HistoryLoadOptions {
  /** Automatic refresh (timer / visibility resume): keep data on screen and report through a pixel square. */
  silent?: boolean
  /** Anchor for a group of requests sharing one cursor and time window. */
  nowMs?: number
}

/** Request facts for one probe target, independent of its retained result and presentation. */
export interface ProbeRequestState {
  loading: boolean
  /** The in-flight request is an automatic refresh of an already settled result. */
  silent: boolean
  /** A retained result could not be refreshed by the latest attempt; no-data errors use text instead. */
  refreshFailed: boolean
}
