import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import en from "../web/js/i18n/en.js";
import zh from "../web/js/i18n/zh.js";
import { getLang, onLangChange, setLang, t, tOr } from "../web/js/i18n/index.js";
import { formatAgo, formatSpan, formatUptime, formatWindow } from "../web/js/utils/format.js";
import { renderCard } from "../web/js/components/card.js";
import { renderDetailPanels } from "../web/js/components/detail.js";
import { renderBanner, renderPage, renderSummary } from "../web/js/components/page.js";

afterEach(() => setLang("zh", { persist: false }));

const params = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();

test("中英文词条 key 与占位符完全一致", () => {
    assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
    for (const key of Object.keys(zh)) {
        assert.equal(params(en[key]), params(zh[key]), key);
    }
});

test("切换语言通知订阅者，未知 key 回退为 key 本身", () => {
    const seen = [];
    const off = onLangChange((lang) => seen.push(lang));
    setLang("en", { persist: false });
    setLang("en", { persist: false });
    setLang("zh", { persist: false });
    off();
    setLang("en", { persist: false });
    assert.deepEqual(seen, ["en", "zh"]);
    assert.equal(getLang(), "en");
    assert.equal(t("no.such.key"), "no.such.key");
    assert.equal(tOr("period.weekly", "weekly"), "weekly");
    assert.equal(t("probe.expand", { n: 7 }), "Show 7 more targets");
});

test("负载窗口：中文显示“1分钟”，英文显示“1 min”", () => {
    assert.equal(formatWindow(60000), "1分钟");
    assert.equal(formatWindow(900000), "15分钟");
    assert.equal(formatWindow(3600000), "1小时");
    setLang("en", { persist: false });
    assert.equal(formatWindow(60000), "1 min");
    assert.equal(formatWindow(30000), "30 s");
});

test("时间格式随语言变化", () => {
    assert.equal(formatUptime(90_000_000), "1 天 1 小时");
    assert.equal(formatAgo(125_000), "2 分钟前");
    assert.equal(formatSpan(168), "7 天");
    setLang("en", { persist: false });
    assert.equal(formatUptime(90_000_000), "1d 1h");
    assert.equal(formatAgo(125_000), "2 min ago");
    assert.equal(formatSpan(168), "7 d");
});

const node = {
    id: "n1",
    metadata: { name: "Tokyo" },
    host: { cpu: { logical_cores: 4 }, memory: { total_bytes: 100 } },
    status: {
        network: { ip_probe: { ipv4: { online: true }, ipv6: { online: false } } },
        resources: {
            cpu: { total_pct: 20, user_pct: 10, system_pct: 6, iowait_pct: 3, steal_pct: 1 },
            load: [{ period_ms: 60000, value: 0.5 }],
        },
        ping_probes: [{ target: "A", ping_count: 10, loss_count: 0, latency_sum_ms: 100 }],
    },
};

test("英文界面下卡片、详情、汇总都不残留中文", () => {
    setLang("en", { persist: false });
    const nodes = { servers: [node], updated: 1 };
    const ui = { id: "", query: "", filter: "all", transport: "live", probesExpanded: false };
    const html = [
        renderCard(node, 1),
        renderDetailPanels(node, 1, false, 1),
        renderPage(nodes, ui),
        renderPage(nodes, { ...ui, id: "n1" }, node),
        renderPage({ servers: [], updated: 0 }, ui),
        renderPage(nodes, { ...ui, query: "zzz" }),
        renderSummary(nodes, ui),
        renderBanner(nodes, { ...ui, transport: "error" }),
    ].join("\n");
    assert.doesNotMatch(html, /[\u4e00-\u9fff]/);
    assert.match(html, /1 min/);
    assert.match(html, /Target[\s\S]*Latency[\s\S]*Loss/);
});

test("汇总：在线数量与合并速率只统计在线节点", () => {
    const off = { id: "x", status: { network: { traffic: { rate: { rx: 9, tx: 9 } } } } };
    const on = {
        id: "y",
        status: { network: { ip_probe: { ipv6: { online: true } }, traffic: { rate: { rx: 5, tx: 7 } } } },
    };
    const html = renderSummary({ servers: [off, on], updated: 1 }, { transport: "polling" });
    assert.match(html, /<b>1<\/b><span class="sum__total"> \/ 2<\/span>/);
    assert.match(html, /5 B\/s/);
    assert.match(html, /is-poll/);
});
