// 历史查询的范围、请求参数和单组图表的加载状态（占位 → 结果 / 提示）。
import { HOUR, MINUTE_RESOLUTION_MAX_HOURS } from "../config.js";
import { t } from "../i18n/index.js";
import { HistoryError, fetchHistory } from "../services/historyApi.js";
import { escapeHtml } from "../utils/format.js";

/**
 * @typedef {object} LoadContext
 * @property {object} s            当前节点快照
 * @property {number} hours        时间范围（小时）
 * @property {AbortSignal} signal
 * @property {object} link         图表联动
 * @property {{from_ms:number,to_ms:number}} range
 * @property {number} resolution   秒；范围不超过 24 小时用 60，否则 3600
 */

/** 构建加载上下文 */
export function createContext({ s, hours, signal, link }) {
    const to = Date.now();
    return {
        s,
        hours,
        signal,
        link,
        range: { from_ms: to - hours * HOUR, to_ms: to },
        resolution: hours <= MINUTE_RESOLUTION_MAX_HOURS ? 60 : 3600,
    };
}

export function request(ctx, segments, { resolution = true, ...extra } = {}) {
    const query = { ...ctx.range, ...(resolution ? { resolution_s: ctx.resolution } : {}), ...extra };
    return fetchHistory(ctx.s.id, segments, query, ctx.signal);
}

/** 错误 → 当前语言的提示文案。 */
export function describeError(err) {
    if (err instanceof HistoryError) {
        return t(`history.err.${err.code}`, err.params);
    }
    return t("chart.failed");
}

// ---------- 占位 / 消息 ----------

function placeholder(host, title) {
    const el = document.createElement("article");
    el.className = "chart chart--state";
    el.innerHTML = `<header class="chart__head"><h4>${escapeHtml(title)}</h4></header><div class="skeleton-plot"></div>`;
    host.append(el);
    return el;
}

function showMessage(el, title, text) {
    el.innerHTML = `<header class="chart__head"><h4>${escapeHtml(title)}</h4></header><p class="chart__empty">${escapeHtml(text)}</p>`;
}

/**
 * 在 host 中占位 → 执行 task → 用结果替换占位。
 * task 返回元素数组，或返回字符串表示“无数据”的提示。
 */
export async function run(ctx, host, title, task) {
    const slot = placeholder(host, title);
    try {
        const result = await task();
        if (ctx.signal.aborted) return;
        if (typeof result === "string") showMessage(slot, title, result);
        else slot.replaceWith(...result);
    } catch (err) {
        if (ctx.signal.aborted) return;
        if (!(err instanceof HistoryError)) console.error(err);
        showMessage(slot, title, describeError(err));
    }
}

/** 返回给 run() 的“无数据”提示（惰性取文案，保证语言切换后正确）。 */
export const noData = () => t("chart.noData");
