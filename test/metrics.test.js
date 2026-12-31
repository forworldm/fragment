import test from "node:test";
import assert from "node:assert/strict";
import { cycleUsage, nextCycleTime } from "../web/js/domain/traffic.js";
import { probeStats } from "../web/js/domain/probes.js";
import { onlineState } from "../web/js/domain/node.js";
import { renderCard } from "../web/js/components/card.js";
import { renderDetailPanels } from "../web/js/components/detail.js";
import { renderPage } from "../web/js/components/page.js";

function usage(mode, monthly, total = { rx: 120, tx: 80 }) {
    const network = {
        traffic: { total },
        snapshots: { billing: { monthly }, calendar: { month: { rx: 10, tx: 20 } } },
    };
    const traffic = { accounting_mode: mode, limit_bytes: 100, cycle: { period: "monthly" } };
    return cycleUsage({ status: { network }, service_plan: { traffic } });
}

test("仅单向计费可忽略另一方向缺值，零值和超额比例保持有效", () => {
    const base = { rx: 20, tx: null };
    for (const mode of ["sum", "max", "tx"]) {
        const cycle = usage(mode, base);
        assert.equal(cycle.used, null);
        assert.equal(cycle.ratio, null);
    }
    assert.equal(usage("rx", base).used, 100);
    assert.equal(usage("sum", { rx: 20, tx: 40 }, { rx: null, tx: 50 }).used, null);
    assert.equal(usage("tx", { rx: null, tx: 80 }).used, 0);
    assert.equal(usage("max", { rx: 20, tx: 40 }).used, 100);
    assert.equal(usage("sum", { rx: 20, tx: 40 }).ratio, 1.4);
});

test("自然月回退不套用套餐限额", () => {
    const cycle = usage("sum", null);
    assert.equal(cycle.fallback, true);
    assert.equal(cycle.used, 170);
    assert.equal(cycle.limit, null);
    assert.equal(cycle.ratio, null);
});

test("周期按毫秒偏移计算，月末回退不改变后续日期", () => {
    const monthly = { period: "monthly", date: 131, offset_ms: 1001 };
    const feb = Date.UTC(2028, 1, 29) - 1001;
    assert.equal(nextCycleTime(monthly, feb - 1), feb);
    assert.equal(nextCycleTime(monthly, feb), Date.UTC(2028, 2, 31) - 1001);
    const once = { period: "one_time", date: 20261215, offset_ms: -19800123 };
    const reset = Date.UTC(2026, 11, 15, 5, 30, 0, 123);
    assert.equal(nextCycleTime(once, reset - 1), reset);
    assert.equal(nextCycleTime(once, reset), null);
});

test("任一协议可达即在线，零次与全丢包不产生虚假延迟", () => {
    const ipv6 = { online: true };
    const node = { status: { network: { ip_probe: { ipv6 } } } };
    assert.equal(onlineState(node).stack, "v6");
    ipv6.online = false;
    assert.equal(onlineState(node).online, false);
    assert.equal(probeStats({ ping_count: 0 }).loss, null);
    const p = probeStats({ ping_count: 20, loss_count: 20, latency_sum_ms: 0 });
    assert.equal(p.avg, null);
    assert.equal(p.loss, 100);
    assert.equal(probeStats({ ping_count: 3, loss_count: 1, latency_sum_ms: 10 }).avg, 5);
});

test("详情头部与指标网格分别渲染，无选中节点时清空网格", () => {
    const node = { id: "n1" };
    const header = renderPage({ servers: [node], updated: 1 }, { id: node.id }, node);
    assert.match(header, /class="hero"/);
    assert.match(header, /data-ssh-open/);
    assert.doesNotMatch(header, /detail__grid/);
    const panels = renderDetailPanels(node, 1, false);
    assert.match(panels, /class="detail__grid"/);
    assert.doesNotMatch(panels, /class="hero"/);
    assert.equal(renderDetailPanels(undefined, 1, false), "");
});

test("卡片预览三行和中文负载提示，详情保留全部负载与目标", () => {
    const s = {
        id: "a/b+%2F",
        metadata: { name: "<Node>" },
        status: {
            ping_probes: [0, 5, 15, 100].map((loss_count) => ({
                target: `test & ${loss_count}`, ping_count: 100, loss_count, latency_sum_ms: 40,
            })),
            resources: {
                load: [30, 15, 1, 5].map((n) => ({ period_ms: n * 60000, value: n })),
                cpu: { total_pct: 30, user_pct: 12, system_pct: 8, iowait_pct: 10, steal_pct: 0 },
            },
        },
    };
    const card = renderCard(s, 0);
    assert.match(card, /#node\/a%2Fb%2B%252F/);
    assert.match(card, /&lt;Node&gt;/);
    assert.deepEqual([...card.matchAll(/title="(\d+分钟)"/g)].map((m) => m[1]), ["1分钟", "5分钟", "15分钟"]);
    assert.equal(card.match(/probe__pip/g).length, 3);
    assert.match(card, /探测目标[\s\S]*延迟[\s\S]*丢包/);
    assert.doesNotMatch(card, /test &amp; 100/);
    const detail = renderDetailPanels(s, 0, true);
    assert.equal(detail.match(/meter__segment/g).length, 4);
    assert.match(detail, /被抢占 0.0%/);
    assert.match(detail, /负载 30分钟/);
    assert.doesNotMatch(card + detail, />\s*\d+m\s*</);
    assert.match(detail, /test &amp; 100/);
    assert.match(detail, /TIME_WAIT/);
    assert.match(detail, /历史总流量/);
});
