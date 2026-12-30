import test from "node:test";
import assert from "node:assert/strict";
import { createHintStore } from "../web/js/ssh/storage.js";
import { createWorkspace } from "../web/js/ssh/workspace.js";

const hex = (n) => n.toString(16).padStart(32, "0");

function memoryStorage() {
    const map = new Map();
    return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
}

function setup() {
    const storage = memoryStorage();
    const hints = createHintStore({ apiBase: "http://h/api/v1/", getStorage: () => storage });
    const made = [];
    const workspace = createWorkspace({
        hints,
        createTerminal: () => ({ disposed: false, dispose() { this.disposed = true; } }),
        createSession: ({ onChange, sessionId }) => {
            const session = {
                sessionId,
                disposed: false,
                phase: "ready",
                snapshot: () => ({ sessionId: session.sessionId, phase: session.phase }),
                assign(id, phase = "ready") { Object.assign(session, { sessionId: id, phase }); onChange(); },
                dispose() { session.disposed = true; },
            };
            made.push(session);
            return session;
        },
    });
    return { storage, hints, workspace, made };
}

test("openForNode 复用节点标签；达到上限不淘汰", () => {
    const { workspace } = setup();
    const a = workspace.openForNode("a");
    assert.equal(workspace.openForNode("a"), a);
    for (let i = 1; i < 8; i += 1) workspace.openForNode("a", { newTab: true });
    assert.equal(workspace.openForNode("b"), null);
    assert.equal(workspace.size, 8);
});

test("关闭标签释放资源并留下可恢复提示；远端结束则删除提示", () => {
    const { workspace, made, storage } = setup();
    const tab = workspace.openForNode("a/b");
    made[0].assign(hex(1));
    assert.equal(workspace.hints("a/b").length, 0, "仍被标签占用时不显示");
    workspace.close(tab.id);
    assert.ok(made[0].disposed && tab.terminal.disposed);
    assert.equal(workspace.hints("a/b")[0].sessionId, hex(1));
    assert.ok(!/token|totp|password/i.test([...storage.map.values()].join()));

    const restored = workspace.restore(hex(1));
    assert.equal(restored.nodeId, "a/b");
    made[1].assign("", "ended");
    workspace.close(restored.id);
    assert.equal(workspace.hints("a/b").length, 0);
});

test("恢复提示有界、过期、容忍坏数据与禁用的存储", () => {
    let now = 1_000_000_000;
    const storage = memoryStorage();
    const store = createHintStore({ apiBase: "x", getStorage: () => storage, now: () => now });
    for (let i = 0; i < 60; i += 1) store.save({ nodeId: `n${i % 6}`, sessionId: hex(i) });
    assert.equal(store.list().length, 32);
    for (let i = 100; i < 120; i += 1) store.save({ nodeId: "__proto__", sessionId: hex(i) });
    assert.equal(store.list("__proto__").length, 8);
    now += 24 * 3600_000;
    assert.equal(store.list().length, 0);

    storage.setItem("status-ssh-recovery", "{not json");
    assert.doesNotThrow(() => store.list());

    const broken = createHintStore({ apiBase: "x", getStorage: () => { throw new Error("denied"); } });
    broken.save({ nodeId: "a", sessionId: hex(1) });
    assert.equal(broken.list().length, 1);
});

test("标签改开新终端时保留旧会话的恢复提示", () => {
    const { workspace, made } = setup();
    workspace.openForNode("a");
    made[0].assign(hex(1));
    made[0].assign(hex(1), "connecting");
    assert.deepEqual(workspace.hints("a"), []);
    made[0].assign(hex(2));
    assert.deepEqual(workspace.hints("a").map((h) => h.sessionId), [hex(1)]);
});

test("存储恢复时合并本地增删与其他标签页的改动，成功后继续读取最新记录", () => {
    const raw = memoryStorage();
    let failWrites = false;
    const flaky = {
        getItem: raw.getItem,
        setItem(k, v) {
            if (failWrites) throw new Error("QuotaExceededError");
            raw.setItem(k, v);
        },
    };
    const store = createHintStore({ apiBase: "x", getStorage: () => flaky });
    const peer = createHintStore({ apiBase: "x", getStorage: () => raw });
    const other = createHintStore({ apiBase: "y", getStorage: () => raw });
    const hint = (n) => ({ nodeId: "a", sessionId: hex(n) });
    const ids = (s) => s.list().map((item) => item.sessionId);
    store.save(hint(1));
    store.save(hint(2));
    failWrites = true;
    store.remove(hex(1));
    store.save(hint(3));
    assert.deepEqual(ids(store), [hex(3), hex(2)]);
    assert.deepEqual(ids(peer), [hex(2), hex(1)]);
    peer.remove(hex(2));
    peer.save(hint(4));
    other.save(hint(1));
    failWrites = false;
    store.save(hint(5));
    assert.deepEqual(ids(peer), [hex(5), hex(3), hex(4)]);
    assert.deepEqual(ids(other), [hex(1)]);
    peer.remove(hex(3));
    assert.deepEqual(ids(store), [hex(5), hex(4)]);
});
