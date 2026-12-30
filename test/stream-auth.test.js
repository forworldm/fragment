// 验证节点展示流程不被登录流程绑架：startStream 直接连统计 WS，不预检 /auth/me；
// 若接口（如降级轮询 /stats）返回 401，则通过 onError 报告，正常展示错误。
import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { startStream } from "../web/js/services/stream.js";
import { fetchHistory } from "../web/js/services/historyApi.js";

function setupGlobals(t) {
    const sockets = [];
    const timers = new Map();
    class Socket {
        static OPEN = 1;
        readyState = 0;
        constructor(url) {
            this.url = url;
            this.readyState = 1;
            sockets.push(this);
        }
        send() {}
        close() {
            this.readyState = 3;
            this.onclose?.({ code: 1006 });
        }
    }
    const doc = new EventTarget();
    for (const [key, value] of Object.entries({
        document: doc,
        location: new URL("https://panel.example.test/"),
        WebSocket: Socket,
    })) {
        const orig = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { configurable: true, value });
        t.after(() => {
            if (orig) Object.defineProperty(globalThis, key, orig);
            else delete globalThis[key];
        });
    }
    t.mock.method(globalThis, "setTimeout", (fn, ms) => {
        timers.set(fn, ms);
        return fn;
    });
    t.mock.method(globalThis, "clearTimeout", (fn) => timers.delete(fn));
    return { sockets, timers };
}

test("startStream 启动立即连统计 WS，绝不先请求 /auth/me；401 轮询错误正常上报", async (t) => {
    const { sockets, timers } = setupGlobals(t);
    const fetchUrls = [];
    const errors = [];
    const states = [];
    t.mock.method(globalThis, "fetch", async (url) => {
        fetchUrls.push(String(url));
        return new Response(JSON.stringify({ code: "unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/problem+json" },
        });
    });
    t.mock.method(console, "error", () => {});

    const stop = startStream({
        onSnapshot: () => {},
        onState: (s) => states.push(s),
        onError: (e) => errors.push(e),
    });
    // 第 1 步就直接 WebSocket 到 /api/v1/nodes/stream，fetch 一次都没调用（没有 /auth/me）
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0].url.pathname, "/api/v1/nodes/stream");
    assert.deepEqual(fetchUrls, []);

    sockets[0].close(); // 首次 WS 握手失败（如被 401 拦截）-> 按原逻辑降级 HTTP 轮询
    await nextTurn();
    assert.ok(fetchUrls.includes("/api/v1/nodes/stats"));
    assert.ok(!fetchUrls.some((u) => u.includes("/auth/")), "拉节点数据流程不调用登录接口");
    assert.deepEqual(errors.at(-1), { kind: "auth", status: 401 });
    assert.equal(states.at(-1), "error");

    // 触发后续一次轮询，返回 200 后恢复正常并清除错误
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ updated: 99, servers: [{ id: "n1" }] }),
    );
    const retryFns = [...timers.entries()].filter(([, ms]) => ms === 2000).map(([fn]) => fn);
    for (const fn of retryFns) {
        timers.delete(fn);
        fn();
    }
    await nextTurn();
    assert.equal(errors.at(-1), null);

    stop();
    assert.equal(timers.size, 0);
});

test("历史接口 401 归类为 unauthorized，正常在图表位显示提示", async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ code: "unauthorized" }, {
            status: 401,
            headers: { "Content-Type": "application/problem+json" },
        }),
    );
    await assert.rejects(
        fetchHistory("n1", ["resources"], { from_ms: 0, to_ms: 60000, resolution_s: 60 }),
        (err) => err.code === "unauthorized" && err.status === 401,
    );
});
