import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { startStream } from "../web/js/services/stream.js";

function simulate(t) {
    const sockets = [];
    const updates = [];
    const states = [];
    const timers = new Map();
    class Socket {
        static OPEN = 1;
        readyState = 1;
        commands = [];
        constructor(url) {
            assert.equal(url.pathname, "/api/v1/nodes/stream");
            sockets.push(this);
        }
        send(message) { this.commands.push(JSON.parse(message).command); }
        close() { this.onclose(); }
        push(stats) { this.onmessage({ data: JSON.stringify(stats) }); }
    }
    const doc = new EventTarget();
    for (const [key, value] of Object.entries({
        document: doc, location: new URL("https://example.test/"), WebSocket: Socket,
    })) {
        const original = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { configurable: true, value });
        t.after(() => {
            if (original) Object.defineProperty(globalThis, key, original);
            else delete globalThis[key];
        });
    }
    t.mock.method(globalThis, "setTimeout", (fn, ms) => {
        timers.set(fn, ms);
        return fn;
    });
    t.mock.method(globalThis, "clearTimeout", (fn) => timers.delete(fn));
    const dispose = startStream({
        onSnapshot: (s) => updates.push(s.updated),
        onState: (s) => states.push(s),
    });
    return { sockets, updates, states, timers, doc, dispose };
}

test("恢复推送后，迟到的 HTTP 响应不能回写数据或连接状态", async (t) => {
    let finish, pollSignal;
    t.mock.method(globalThis, "fetch", async (url, { signal }) => {
        assert.equal(url, "/api/v1/nodes/stats");
        pollSignal = signal;
        return { ok: true, json: () => new Promise((resolve) => { finish = resolve; }) };
    });
    const { sockets, updates, states, timers, dispose } = simulate(t);
    sockets[0].close();
    await nextTurn();
    const [retry] = timers.keys();
    timers.delete(retry);
    retry();
    const socket = sockets[1];
    t.mock.method(console, "error", () => {});
    socket.push({ updated: 150, servers: null });
    assert.equal(pollSignal.aborted, false);
    socket.push({ updated: 200, servers: [{ id: "a" }] });
    assert.equal(pollSignal.aborted, true);
    finish({ updated: 100, servers: [] });
    await nextTurn();
    assert.deepEqual(updates, [200]);
    assert.equal(states.at(-1), "live");
    dispose();
    assert.equal(timers.size, 0);
});

test("后台暂停，前台恢复后接受空快照，销毁后不再重连", (t) => {
    const { doc, sockets, updates, timers, dispose } = simulate(t);
    const socket = sockets[0];
    doc.hidden = true;
    socket.onopen();
    assert.equal(timers.size, 0);
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    assert.deepEqual(socket.commands, ["stop", "start"]);
    assert.equal(timers.size, 1);
    socket.push({ updated: 0, servers: [] });
    assert.deepEqual(updates, [0]);
    dispose();
    socket.push({ updated: 1, servers: [] });
    assert.deepEqual(updates, [0]);
    assert.equal(timers.size, 0);
});

test("无需等待 WebSocket 的异步 close 事件，销毁时即解除可见性监听", (t) => {
    const { doc, sockets, dispose } = simulate(t);
    const socket = sockets[0];
    socket.close = () => {};
    socket.onopen();
    assert.equal(getEventListeners(doc, "visibilitychange").length, 1);
    dispose();
    assert.equal(getEventListeners(doc, "visibilitychange").length, 0);
});
