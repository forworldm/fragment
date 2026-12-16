/**
 * Centralized application constants: time units, transport timings, display limits,
 * semantic thresholds, and persistence keys.
 */

// ---- Time units ----
export const SECOND_MS = 1_000
export const MINUTE_MS = 60_000
export const HOUR_MS = 3_600_000
export const DAY_SECONDS = 86_400
export const DAY_MS = 86_400_000

// ---- Defaults & storage keys ----
export const DEFAULT_API_BASE = '/api/v1/nodes'
export const DEFAULT_SITE_NAME = 'Bling · Pixel'
export const LOCAL_CONFIG_KEY = 'bling-pixel-prefs-v1'
export const THEME_STORAGE_KEY = 'theme'
export const HISTORY_PREFERENCES_KEY = 'bling-pixel-history-prefs-v1'

// ---- Realtime transport ----
export const MIN_POLL_INTERVAL_MS = 1_000
export const DEFAULT_POLL_INTERVAL_MS = 2_000
export const WS_OPEN_TIMEOUT_MS = 4_000
export const WS_CANDIDATE_DELAY_MS = 150
export const RECONNECT_MIN_MS = 1_500
export const RECONNECT_MAX_MS = 16_000
export const WS_RETRY_WHILE_POLLING_MS = 30_000
export const DISCOVERY_INTERVAL_MS = 60_000
export const STREAM_FAILURE_LIMIT = 3

// ---- History, sparklines & rolling buffers ----
export const HISTORY_CONCURRENCY = 4
export const HISTORY_REFRESH_MS = 60_000
export const SPEED_HISTORY_LIMIT = 60
export const SPARK_COUNT = 24
export const SPARK_REFRESH_MS = 60_000
export const SPARK_UNAVAILABLE_COOLDOWN_MS = 120_000
export const MAX_SERIES_BUCKETS = 4_000
export const MAX_DAILY_BUCKETS = 400

// ---- Display limits ----
export const CARD_LOAD_LIMIT = 3
export const DEFAULT_PROBE_LIMIT = 3
export const EXPIRY_PREVIEW_LIMIT = 3
export const MAX_EXPIRY_REMINDER_DAYS = 365
export const MIN_PING_PROBES = 1
export const MAX_PING_PROBES = 6

// ---- Semantic thresholds ----
export const USAGE_WARN_PCT = 70
export const USAGE_DANGER_PCT = 90
export const LOSS_WARN_PCT = 5
export const LOSS_DANGER_PCT = 15
export const LATENCY_FAST_MS = 100
export const LATENCY_MEDIUM_MS = 200
export const SPARK_CAP_MS = 300
export const AVAIL_FULL_PCT = 99.9
export const AVAIL_GOOD_PCT = 99
export const AVAIL_WARN_PCT = 95
