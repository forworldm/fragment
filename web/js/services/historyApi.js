// 历史接口访问层：统一拼 URL、校验响应、把失败归类成“错误码”。
// 这里不含任何展示文案；界面层用 t(`history.err.${code}`, params) 翻译。

import { API_BASE, HISTORY_CONCURRENCY } from "../config.js";
import { createQueue } from "./queue.js";

const enqueue = createQueue(HISTORY_CONCURRENCY);

/** code 见 i18n 的 history.err.*；params 用于占位符（status / parameter）。 */
export class HistoryError extends Error {
    constructor(code, params = {}, status) {
        super(code);
        this.code = code;
        this.params = params;
        this.status = status;
    }
}

/** 4xx/5xx 响应 → HistoryError（400 时尽量读取 application/problem+json 的 code）。 */
async function failureOf(res) {
    const { status } = res;
    if (status === 401) return new HistoryError("unauthorized", {}, status);
    if (status === 503) return new HistoryError("storage_unavailable", {}, status);
    if (status === 404) return new HistoryError("not_found", {}, status);
    if (status === 400) {
        const isProblem = res.headers.get("Content-Type")?.includes("application/problem+json");
        const problem = isProblem ? await res.json().catch(() => null) : null;
        if (["range_too_large", "invalid_resolution", "invalid_window"].includes(problem?.code)) {
            return new HistoryError(problem.code, {}, status);
        }
        return problem?.parameter
            ? new HistoryError("bad_request_param", { parameter: problem.parameter }, status)
            : new HistoryError("bad_request", {}, status);
    }
    return new HistoryError("http", { status }, status);
}

/** 每个路径参数各自 encodeURIComponent 一次。 */
export function historyUrl(nodeId, ...segments) {
    const tail = segments.map(encodeURIComponent).join("/");
    return `${API_BASE}/${encodeURIComponent(nodeId)}/history/${tail}`;
}

/**
 * @param {string} nodeId
 * @param {string[]} segments  例如 ["probes", "Cloudflare / SG"]
 * @param {Record<string, number|string>} query
 * @param {AbortSignal} signal
 * @returns {Promise<{data:object, meta:object}>}
 */
export function fetchHistory(nodeId, segments, query, signal) {
    const url = `${historyUrl(nodeId, ...segments)}?${new URLSearchParams(query)}`;
    return enqueue(() => readHistory(url, signal), signal);
}

async function readHistory(url, signal) {
    const res = await fetch(url, { signal });
    if (!res.ok) throw await failureOf(res);
    if (!res.headers.get("Content-Type")?.includes("json")) {
        throw new HistoryError("not_json", {}, res.status);
    }
    const body = await res.json();
    if (
        !Array.isArray(body?.data?.points) ||
        !Number.isFinite(body.meta?.from_ms) ||
        !Number.isFinite(body.meta?.to_ms)
    ) {
        throw new HistoryError("bad_payload", {}, res.status);
    }
    signal?.throwIfAborted();
    return body;
}
