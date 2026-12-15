// 实时探测目标（status.ping_probes）的统计与分级。

import { LOSS_DANGER_PCT, LOSS_WARN_PCT } from "../config.js";

/** 丢包率 → 色调：none 表示未知，空串表示正常。 */
export function lossTone(lossPct) {
    if (lossPct == null) return "none";
    if (lossPct >= LOSS_DANGER_PCT) return "danger";
    if (lossPct >= LOSS_WARN_PCT) return "warn";
    return "";
}

/** 单个目标的展示数据；成功次数大于 0 才计算平均延迟。 */
export function probeStats(p) {
    const count = p.ping_count ?? 0;
    const lost = p.loss_count ?? 0;
    const ok = count - lost;
    const avg =
        ok > 0 && p.latency_sum_ms != null ? p.latency_sum_ms / ok : null;
    const loss = count > 0 ? (lost / count) * 100 : null;
    const variance = p.latency_variance_ms2;
    return {
        target: p.target,
        avg,
        min: p.min_latency_ms ?? null,
        max: p.max_latency_ms ?? null,
        jitter: variance != null && variance >= 0 ? Math.sqrt(variance) : null,
        loss,
        count,
        lost,
        timestamp: p.timestamp ?? null,
        tone: lossTone(loss),
    };
}

/** 保持服务端顺序，丢弃没有目标名或完全没有数据的项。 */
export function probeList(s) {
    const probes = s.status?.ping_probes;
    if (!Array.isArray(probes)) return [];
    return probes
        .filter((p) => p?.target)
        .map(probeStats)
        .filter((p) => p.avg != null || p.loss != null);
}

/** 历史接口使用的目标名（保持原始顺序并去重）。 */
export function probeTargets(s) {
    const probes = s.status?.ping_probes;
    if (!Array.isArray(probes)) return [];
    const targets = probes
        .map((p) => p?.target)
        .filter(Boolean);
    return [...new Set(targets)];
}
