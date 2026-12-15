import assert from "node:assert/strict";
import test from "node:test";
import { historyUrl, fetchHistory } from "../web/js/services/historyApi.js";
import { buildSeries } from "../web/js/history/series.js";

const query = { from_ms: 0, to_ms: 180000, resolution_s: 60 };

test("历史路径段只编码一次", () => {
    assert.equal(
        historyUrl("a/b+%2F", "probes", "SG / A&B"),
        "/api/v1/nodes/a%2Fb%2B%252F/history/probes/SG%20%2F%20A%26B",
    );
});

test("稀疏时间序列保留缺口和真实零值", () => {
    const points = [{ at_ms: 0, load: 0 }, { at_ms: 120000, load: 1 }];
    const result = buildSeries({ points, interval_seconds: 60 }, query);
    assert.deepEqual(result.points, [points[0], null, points[1]]);
});

test("每日流量按节点日历日对齐，稀疏记录保留两端缺口", () => {
    const from = Date.UTC(2026, 0, 1);
    const points = [{ day: "2026-01-02", rx_mib: 1 }];
    for (const hours of [-8, 0, 8, 14]) {
        const offset = hours * 3600000;
        const meta = { from_ms: from - offset, to_ms: from - offset + 3 * 86400000 };
        const result = buildSeries({ points }, meta, { offset });
        assert.equal(result.label(1), "2026-01-02");
        assert.deepEqual(result.points, [null, points[0], null]);
    }
});

test("历史接口区分无响应体、参数错误和无效数据", async (t) => {
    const responses = [
        new Response(null, { status: 403 }),
        Response.json({ code: "range_too_large" }, {
            status: 400, headers: { "Content-Type": "application/problem+json" },
        }),
        Response.json({ data: { points: null }, meta: query }),
        Response.json({ data: { points: [] } }),
    ];
    t.mock.method(globalThis, "fetch", async () => responses.shift());
    const expected = [
        { code: "http", status: 403 },
        { code: "range_too_large" },
        { code: "bad_payload" },
        { code: "bad_payload" },
    ];
    for (const match of expected) {
        await assert.rejects(fetchHistory("a", ["resources"], query), match);
    }
});

test("并发上限为四，取消额外目标时不影响预览，排队请求不会发出", async (t) => {
    const extra = new AbortController();
    const first = new AbortController();
    const active = new Set();
    const mock = t.mock.method(globalThis, "fetch", (url, { signal }) => new Promise((resolve, reject) => {
        active.add(url);
        signal.addEventListener("abort", () => {
            active.delete(url);
            reject(signal.reason);
        }, { once: true });
    }));
    const requests = Array.from({ length: 12 }, (_, i) =>
        fetchHistory("a", ["probes", String(i)], query, (i < 3 ? first : extra).signal),
    );
    const results = Promise.allSettled(requests);
    assert.equal(active.size, 4);
    extra.abort();
    await Promise.allSettled(requests.slice(3));
    assert.equal(mock.mock.callCount(), 4);
    assert.equal(active.size, 3);
    first.abort();
    assert.ok((await results).every((r) => r.reason.name === "AbortError"));
    assert.equal(active.size, 0);
});
