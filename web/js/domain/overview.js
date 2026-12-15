// 列表页的聚合派生：筛选结果与全网汇总。

import { matchesQuery, onlineState } from "./node.js";
import { netRate } from "./resources.js";

/** 列表过滤：搜索词 + 在线状态（all | online | offline）。 */
export function filterServers(servers, { query = "", filter = "all" } = {}) {
    return (servers || []).filter((s) => {
        if (!matchesQuery(s, query)) return false;
        if (filter === "all") return true;
        return onlineState(s).online === (filter === "online");
    });
}

/** 全网汇总：在线数量、节点总数与在线节点的合并实时速率。 */
export function summarize(servers) {
    let online = 0;
    let rx = 0;
    let tx = 0;
    for (const s of servers) {
        if (!onlineState(s).online) continue;
        online++;
        const r = netRate(s);
        rx += r.rx ?? 0;
        tx += r.tx ?? 0;
    }
    return { online, total: servers.length, rx, tx };
}
