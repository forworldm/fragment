// CPU / 负载 / 内存 / 磁盘 / 连接等资源类指标的派生逻辑。

import { DANGER_RATIO, WARN_RATIO } from "../config.js";

/** 占用比例 → 色调：用于进度条与数值着色。 */
export function toneOf(ratio) {
    if (ratio == null) return "";
    if (ratio >= DANGER_RATIO) return "danger";
    if (ratio >= WARN_RATIO) return "warn";
    return "";
}

export function cpuOf(s) {
    const cpu = s.status?.resources?.cpu;
    return {
        total: cpu?.total_pct ?? null,
        user: cpu?.user_pct ?? null,
        system: cpu?.system_pct ?? null,
        iowait: cpu?.iowait_pct ?? null,
        steal: cpu?.steal_pct ?? null,
        cores: s.host?.cpu?.logical_cores ?? null,
    };
}

/** 按窗口从短到长排序的负载列表，可限制数量。 */
export function loadList(s, limit = Infinity) {
    const loads = s.status?.resources?.load;
    if (!Array.isArray(loads)) return [];
    return loads
        .filter((l) => l && l.period_ms > 0)
        .sort((a, b) => a.period_ms - b.period_ms)
        .slice(0, limit)
        .map((l) => ({
            periodMs: l.period_ms,
            value: l.value ?? null,
        }));
}

/** 内存 / 交换 / 磁盘：{used,total,ratio}；缺少总量时返回 null。 */
export function usageOf(s, key) {
    const total = s.host?.[key]?.total_bytes;
    if (total == null) return null;
    const used = s.status?.resources?.[key]?.used_bytes ?? null;
    const ratio = used != null && total > 0 ? used / total : null;
    return { used, total, ratio };
}

export function diskIo(s) {
    const disk = s.status?.resources?.disk;
    return { read: disk?.read_rate ?? null, write: disk?.write_rate ?? null };
}

export function netRate(s) {
    const rate = s.status?.network?.traffic?.rate;
    return { rx: rate?.rx ?? null, tx: rate?.tx ?? null };
}

export function tasksOf(s) {
    const tasks = s.status?.resources?.tasks;
    return { processes: tasks?.processes ?? null, threads: tasks?.threads ?? null };
}

/** v4 + v6 求和；两者都缺失时返回 null。 */
export function sumConn(s, key) {
    const conns = s.status?.connections;
    const v4 = conns?.ipv4?.[key];
    const v6 = conns?.ipv6?.[key];
    if (v4 == null && v6 == null) return null;
    return (v4 ?? 0) + (v6 ?? 0);
}
