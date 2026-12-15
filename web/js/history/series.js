// 把接口返回的稀疏点位对齐成等距时间序列：缺失的桶保留为 null（图上显示为断点，而不是 0）。

import { formatTime } from "../utils/format.js";

const DAY = 86400000;

/**
 * @param {{points:object[], interval_seconds?:number}} data
 * @param {{from_ms:number, to_ms:number}} meta  服务端对齐后的实际范围
 * @param {{offset?:number, derive?:(p:object)=>void}} options
 *   offset  节点时区偏移（毫秒），用于每日流量的日界线
 *   derive  对每个点位做派生字段（例如 v4+v6 求和）
 */
export function buildSeries(data, meta, { offset = 0, derive } = {}) {
    const daily = !data.interval_seconds;
    const step = daily ? DAY : data.interval_seconds * 1000;
    let start = meta.from_ms;
    let end = meta.to_ms;
    if (daily) {
        // 日界线可能随节点时区变化，始终保留接口给出的首尾日期。
        const midnight = (ms) => Math.round((ms + offset) / step) * step;
        start = Math.min(midnight(start), Date.parse(data.points[0].day));
        end = Math.max(midnight(end), Date.parse(data.points.at(-1).day) + step);
    }
    const points = new Array(Math.max(1, Math.round((end - start) / step))).fill(null);
    for (const p of data.points) {
        const time = daily ? Date.parse(p.day) : p.at_ms;
        const i = Math.round((time - start) / step);
        if (i < 0 || i >= points.length) continue;
        derive?.(p);
        points[i] = p;
    }
    const label = (i) => {
        const t = start + i * step;
        return daily ? new Date(t).toISOString().slice(0, 10) : formatTime(t).slice(5, 16);
    };
    return { points, label, start, step, daily };
}

/** 资源历史：TCP / UDP 为 IPv4 + IPv6 之和。 */
export function deriveConnections(p) {
    for (const key of ["tcp", "udp"]) {
        const v4 = p[`ipv4_${key}`];
        const v6 = p[`ipv6_${key}`];
        if (v4 != null || v6 != null) p[key] = (v4 ?? 0) + (v6 ?? 0);
    }
}
