// 全局常量：接口路径、展示数量上限、轮询间隔等。
// 所有“魔法数字”集中在这里，调整展示策略时只需改动此文件。

export const SITE_NAME = "Status";

// ---- 接口 ----
export const API_BASE = "/api/v1/nodes";
export const STREAM_PATH = `${API_BASE}/stream`;
export const STATS_PATH = `${API_BASE}/stats`;

// ---- 实时数据传输 ----
// WebSocket 不可用（例如被反代拦截）时退回 HTTP 轮询。
export const POLL_INTERVAL_MS = 2000;
export const WS_OPEN_TIMEOUT_MS = 4000;
export const RECONNECT_MIN_MS = 1000;
export const RECONNECT_MAX_MS = 8000;
export const WS_RETRY_WHILE_POLLING_MS = 30000; // 轮询期间重试 WebSocket 的间隔

// ---- 展示数量 ----
export const CARD_LOAD_LIMIT = 3; // 卡片最多显示的负载窗口数
export const CARD_PROBE_LIMIT = 3; // 卡片最多显示的探测目标数
export const DETAIL_PROBE_PREVIEW = 3; // 详情页实时延迟默认显示数
export const CHART_PROBE_PREVIEW = 3; // 延迟曲线默认加载数
export const HISTORY_CONCURRENCY = 4; // 历史请求最大并发数

// ---- 阈值 ----
export const WARN_RATIO = 0.7;
export const DANGER_RATIO = 0.9;
export const LOSS_WARN_PCT = 5;
export const LOSS_DANGER_PCT = 15;

// ---- 历史图表 ----
export const HOUR = 3600000;
export const MINUTE_RESOLUTION_MAX_HOURS = 24; // 超过该范围改用 1 小时精度
export const DAILY_TRAFFIC_ABOVE_HOURS = 72; // 超过该范围改用每日流量接口
export const HISTORY_TABS = {
    resources: {
        defaultHours: 6,
        ranges: [1, 6, 24, 168, 720, 1440],
    },
    probes: {
        defaultHours: 6,
        ranges: [1, 6, 24, 168, 720, 1440],
    },
    traffic: {
        defaultHours: 24,
        ranges: [1, 6, 24, 72, 168, 720, 2160, 8760],
    },
};
