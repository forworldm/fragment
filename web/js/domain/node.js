// 节点身份、在线状态、运行时长等“基础信息”的派生逻辑。
// 约定：domain 层只返回数据与编码（如 stack: "dual"），文案由组件通过 i18n 翻译。

// Intel(R) Xeon(R) CPU E5-2696 v3 @ 2.30GHz → Intel(R) Xeon(R) E5-2696 v3
// AMD EPYC 7281 16-Core Processor         → AMD EPYC 7281
const CPU_NAME_PATTERN =
    /^(.+?)(?: \d+-Core Processor|(?: CPU)? @ [\d.MG]+Hz)?$/;

export function displayName(s) {
    return s.metadata?.name || s.id || "-";
}

/**
 * 在线判定：IPv4 与 IPv6 探测任一为 true 即在线，均为 false（或缺失）视为掉线。
 * 快照没有独立的在线字段，服务端把节点标记为离线时会把两项探测都置为 false。
 * stack 为当前可达的协议栈：off | dual | v4 | v6。
 */
export function onlineState(s) {
    const probe = s.status?.network?.ip_probe;
    const v4 = Boolean(probe?.ipv4?.online);
    const v6 = Boolean(probe?.ipv6?.online);
    const online = v4 || v6;
    const stack = !online ? "off" : v4 && v6 ? "dual" : v4 ? "v4" : "v6";
    return { online, v4, v6, stack };
}

export function locationOf(s) {
    const probe = s.status?.network?.ip_probe;
    return (
        s.metadata?.region ||
        probe?.ipv4?.reported_region ||
        probe?.ipv6?.reported_region ||
        ""
    );
}

/** 与 boot_time 同属节点时钟的“当前时间”，避免服务端时钟偏差。 */
export function referenceNow(s, updated) {
    return s.client_timestamp || updated || Date.now();
}

export function uptimeMs(s, updated) {
    const boot = s.host?.platform?.boot_time;
    if (boot == null) return null;
    return referenceNow(s, updated) - boot;
}

export function shortCpuModel(model) {
    if (!model) return "";
    const name = CPU_NAME_PATTERN.exec(model)?.[1] || model;
    return name.replace(/ (?:CPU|Processor)\b/g, "");
}

/** 列表搜索：名称、ID、地区、服务商、标签。 */
export function matchesQuery(s, query) {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    const haystack = [
        s.id,
        s.metadata?.name,
        s.metadata?.region,
        s.metadata?.provider,
        s.metadata?.custom,
        ...(s.metadata?.tags || []),
    ];
    return haystack.some((v) => v && String(v).toLowerCase().includes(q));
}
