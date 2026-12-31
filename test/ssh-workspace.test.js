import test from "node:test";
import assert from "node:assert/strict";
import { createHintStore } from "../web/js/ssh/storage.js";
import { hintsHtml, tabLabel } from "../web/js/ssh/templates.js";
import { createWorkspace } from "../web/js/ssh/workspace.js";

const hex = (n) => n.toString(16).padStart(32, "0");

function memoryStorage() {
    const map = new Map();
    return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
}

function setup(storage = memoryStorage(), now) {
    const hints = createHintStore({ apiBase: "http://h/api/v1/", getStorage: () => storage, now });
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

test("自定义名称在连接后保存，重新加载后恢复；关闭时间只在关闭时记录", () => {
    let now = 1_800_000_000_000;
    const { workspace, made, storage, hints } = setup(memoryStorage(), () => now);
    const a = workspace.createTab("a");
    workspace.rename(a.id, "  日志 <dev>  ");
    assert.equal(a.name, "日志 <dev>");
    assert.deepEqual(hints.list(), []);
    made[0].assign(hex(1));
    assert.equal(hints.list()[0].name, "日志 <dev>");
    workspace.rename(a.id, "  数据库 <dev> ");
    made[0].assign(hex(1));
    assert.equal(hints.list()[0].name, "数据库 <dev>");
    assert.equal(hints.list()[0].closedAt, undefined);
    now += 5000;
    workspace.close(a.id);
    const reloaded = setup(storage, () => now);
    const records = reloaded.workspace.hints("a");
    assert.equal(records[0].closedAt, now);
    assert.match(hintsHtml(records), /数据库 &lt;dev&gt;[\s\S]*关闭时间/);
    const restored = reloaded.workspace.restore(hex(1));
    assert.equal(tabLabel(restored), "数据库 <dev>");
    reloaded.made[0].assign(hex(1));
    assert.equal(reloaded.hints.list()[0].closedAt, undefined);
    reloaded.workspace.rename(restored.id, "   ");
    assert.equal(tabLabel(restored), "终端 1");
    assert.equal(reloaded.hints.list()[0].name, undefined);
});

test("未命名标签在页面离开后保留默认编号，新标签不占用待恢复编号", () => {
    const { workspace, made, storage } = setup();
    workspace.createTab("a");
    made[0].assign(hex(1));
    workspace.saveClosedHints();
    const next = setup(storage).workspace;
    assert.match(hintsHtml(next.hints("a")), /终端 1[\s\S]*关闭时间/);
    assert.equal(tabLabel(next.createTab("a")), "终端 2");
    assert.equal(tabLabel(next.restore(hex(1))), "终端 1");
});

test("兼容无名称或元数据异常的旧记录，名称最多 32 个字符", () => {
    const { workspace, storage, hints } = setup();
    hints.save({ nodeId: "a", sessionId: hex(1) });
    const legacy = hints.list()[0];
    const bad = { ...legacy, sessionId: hex(2), name: {}, seq: -1, closedAt: "oops" };
    storage.setItem("status-ssh-recovery", JSON.stringify([legacy, bad]));
    const html = hintsHtml(workspace.hints("a"));
    assert.match(html, /最近记录/);
    assert.doesNotMatch(html, /关闭时间|undefined|object Object/);
    const tab = workspace.restore(hex(2));
    workspace.rename(tab.id, "\n\u202E" + "😀".repeat(40));
    assert.equal(hints.list()[0].name, "😀".repeat(32));
});

test("直接保存只写入合法的恢复字段，拒绝无效记录且保留同 ID 的旧记录", () => {
    const { hints, storage } = setup(memoryStorage(), () => 100_000);
    const key = "status-ssh-recovery";
    const base = { nodeId: "a", sessionId: hex(1) };
    const expected = { ...base, apiBase: "http://h/api/v1/", schemaVersion: 1, savedAt: 100_000 };
    hints.save({ ...base, name: {}, seq: "1", closed: "false", closedAt: 42, title: "OSC" });
    assert.deepEqual(JSON.parse(storage.getItem(key)), [expected]);
    hints.save({ ...base, name: " \u202E\n" + "😀".repeat(40), seq: 2, closed: true });
    const clean = { ...expected, name: "😀".repeat(32), seq: 2, closedAt: 100_000 };
    assert.deepEqual(JSON.parse(storage.getItem(key)), [clean]);
    hints.save(null);
    hints.save({ ...base, nodeId: "" });
    assert.deepEqual(hints.list(), [clean]);
});

test("读取异常元数据时仅丢弃无效字段，合并其他 API 的记录时也只回写允许的字段", () => {
    const { hints, storage, workspace } = setup(memoryStorage(), () => 100_000);
    const key = "status-ssh-recovery";
    hints.save({ nodeId: "a", sessionId: hex(1) });
    const [base] = hints.list();
    const other = { ...base, apiBase: "other", sessionId: hex(2) };
    storage.setItem(key, JSON.stringify([
        { ...base, name: 123, seq: -1, closedAt: 100_001, title: "OSC" },
        { ...other, name: "  日志\n", seq: 1.5, closedAt: -1, extra: true },
        { ...base, sessionId: "bad" },
    ]));
    assert.deepEqual(hints.list("a"), [base]);
    assert.deepEqual(workspace.hints("a"), [base]);
    assert.equal(workspace.createTab("a").seq, 1);
    hints.save({ nodeId: "b", sessionId: hex(3) });
    assert.deepEqual(JSON.parse(storage.getItem(key)).slice(1), [base, { ...other, name: "日志" }]);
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

    const broken = createHintStore({ apiBase: "x", getStorage: () => { throw new Error("denied"); }, now: () => now });
    broken.save({ nodeId: "a", sessionId: hex(1), name: "  日志 ", seq: "1" });
    const [hint] = broken.list();
    assert.equal(hint.name, "日志");
    assert.equal(hint.seq, undefined);
    hint.name = "外部修改";
    assert.equal(broken.list()[0].name, "日志");
    now += 24 * 3600_000;
    assert.deepEqual(broken.list(), []);
});

test("标签改开新终端时保留旧会话的恢复提示", () => {
    const { workspace, made } = setup();
    const tab = workspace.openForNode("a");
    workspace.rename(tab.id, "old");
    made[0].assign(hex(1));
    made[0].assign(hex(1), "connecting");
    assert.deepEqual(workspace.hints("a"), []);
    made[0].assign(hex(2));
    assert.equal(tab.name, "");
    assert.equal(workspace.hints("a")[0].name, "old");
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
