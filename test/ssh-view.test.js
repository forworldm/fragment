import assert from "node:assert/strict";
import test from "node:test";
import { createHintStore } from "../web/js/ssh/storage.js";
import { createView } from "../web/js/ssh/view.js";
import { createWorkspace } from "../web/js/ssh/workspace.js";

class FakeClassList {
    constructor() { this.set = new Set(); }
    add(...names) { names.forEach((n) => this.set.add(n)); }
    toggle(name, force) {
        const next = force ?? !this.set.has(name);
        if (next) this.set.add(name);
        else this.set.delete(name);
        return next;
    }
    contains(name) { return this.set.has(name); }
}

class FakeElement extends EventTarget {
    constructor(tagName = "div") {
        super();
        this.tagName = tagName;
        this.className = "";
        this.classList = new FakeClassList();
        this.dataset = {};
        this.attributes = new Map();
        this.children = [];
        this.parent = null;
        this.hidden = false;
        this.textContent = "";
        this._innerHTML = "";
        this._roles = new Map();
        this._input = null;
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(html) {
        this._innerHTML = html;
        this._roles.clear();
        this._input = null;
        for (const match of html.matchAll(/data-role="([^"]+)"/g)) {
            const child = new FakeElement();
            child.parent = this;
            child.dataset.role = match[1];
            this._roles.set(match[1], child);
        }
        if (html.includes("data-totp-input")) {
            this._input = {
                value: "",
                focused: false,
                focus() { this.focused = true; },
            };
        }
    }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    prepend(...nodes) { this.children.unshift(...nodes); }
    append(...nodes) {
        for (const node of nodes) {
            node.parent = this;
            this.children.push(node);
        }
    }
    replaceChildren(...nodes) { this.children = [...nodes]; }
    replaceWith() {}
    remove() {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
    }
    contains(node) {
        return node === this || this.children.some((c) => c.contains?.(node));
    }
    querySelector(selector) {
        if (selector === "[data-totp-input]") return this._input;
        const roleMatch = selector.match(/^\[data-role="([^"]+)"\]$/);
        if (roleMatch) return this._roles.get(roleMatch[1]) ?? null;
        const actionMatch = selector.match(/^\[data-ssh-action="([^"]+)"\]$/);
        if (actionMatch) return this._toggleBtn ??= new FakeElement("button");
        return null;
    }
    get pane() { return this.children[0] ?? null; }
}

function setup(t, { connectNew, attachWithTotp } = {}) {
    const origDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;

    const body = new FakeElement("body");
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: {
            body,
            activeElement: body,
            createElement: (tag) => new FakeElement(tag),
            addEventListener() {},
            removeEventListener() {},
        },
    });
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};
    let view;
    t.after(() => {
        view?.dispose();
        if (origDoc) Object.defineProperty(globalThis, "document", origDoc);
        else delete globalThis.document;
        globalThis.requestAnimationFrame = origRaf;
        globalThis.cancelAnimationFrame = origCancel;
    });

    const sessions = [];
    const storage = new Map();
    const hints = createHintStore({
        apiBase: "http://h/api/v1/",
        getStorage: () => ({ getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) }),
    });
    const workspace = createWorkspace({
        hints,
        createTerminal: () => ({
            element: new FakeElement("div"),
            isReady: true,
            load: () => Promise.resolve(),
            setTitleListener(listener) { this.titleChanged = listener; },
            fit: () => null,
            focus() {},
            dispose() {},
        }),
        createSession: ({ onChange, sessionId }) => {
            const state = {
                phase: "auth",
                error: "",
                notice: "",
                endReason: "",
                sessionId,
                reattached: false,
                canResume: false,
                attempt: 0,
            };
            const session = {
                state,
                snapshot: () => ({ ...state }),
                transition(patch) {
                    Object.assign(state, patch);
                    onChange();
                },
                connectNew(code) {
                    if (connectNew) return connectNew(session, code);
                    session.transition({ phase: "connecting", error: "" });
                },
                attachWithTotp(code) {
                    if (attachWithTotp) return attachWithTotp(session, code);
                    session.transition({ phase: "draining", error: "" });
                },
                retry() { session.transition({ phase: "connecting", error: "" }); },
                disconnect() { session.transition({ phase: "disconnected", error: "" }); },
                terminate() { return false; },
                sendInput() {},
                resize() {},
                dispose() {},
            };
            sessions.push(session);
            return session;
        },
    });

    const root = new FakeElement("section");
    view = createView(root, { workspace, getNodeName: (id) => id });

    view.setRoute("n1");
    view.openCurrent();

    const getPane = () => root.querySelector('[data-role="panes"]').children[0];
    const getOverlay = () => getPane().querySelector('[data-role="overlay"]');
    const click = (dataset) => {
        const pane = getPane();
        const target = {
            dataset,
            closest(selector) {
                if (selector === "button") return target;
                if (selector === "[data-pane-for]") return pane;
                return null;
            },
        };
        const event = new Event("click");
        Object.defineProperty(event, "target", { value: target });
        root.dispatchEvent(event);
    };
    const submit = (code = "123456") => {
        const pane = getPane();
        const input = { value: code };
        const formEl = {
            querySelector: (sel) => (sel === "[data-totp-input]" ? input : null),
            closest: (sel) => (sel === "[data-pane-for]" ? pane : null),
        };
        const event = new Event("submit", { cancelable: true });
        Object.defineProperty(event, "target", { value: formEl });
        root.dispatchEvent(event);
        return input;
    };
    const flush = () => Promise.resolve();

    return { view, workspace, sessions, getOverlay, click, submit, flush };
}

test("提交期间保留表单并禁用提交控件且防止重复提交，握手进入 replaying 后隐藏", async (t) => {
    let connectCalls = 0;
    const h = setup(t, {
        connectNew(session) {
            connectCalls += 1;
            session.transition({ phase: "connecting", error: "" });
        },
    });
    await h.flush();
    const s = h.sessions[0];

    const input = h.submit("123456");
    assert.equal(input.value, "", "提交后清空验证码");
    assert.equal(h.getOverlay().hidden, false);
    assert.match(h.getOverlay().innerHTML, /<input[^>]*data-totp-input[^>]*disabled/);
    assert.match(h.getOverlay().innerHTML, /<button type="submit"[^>]*disabled/);
    assert.match(h.getOverlay().innerHTML, /连接中…|Connecting…/);

    // 连接中再次提交应被忽略
    h.submit("654321");
    assert.equal(connectCalls, 1, "connecting 期间不应重复调用 connectNew");

    s.transition({ phase: "replaying", sessionId: "a".repeat(32) });
    assert.equal(h.getOverlay().hidden, true);
});

test("折叠面板期间完成连接并触发自动重连，展开后不误显 TOTP 表单", async (t) => {
    const h = setup(t);
    await h.flush();
    const s = h.sessions[0];

    h.submit("123456");
    assert.equal(h.getOverlay().hidden, false);

    // 连接中折叠面板
    h.click({ sshAction: "toggle-collapse" });
    // 折叠期间经历完整连接与断线重连周期
    s.transition({ phase: "replaying", sessionId: "b".repeat(32) });
    s.transition({ phase: "ready" });
    s.transition({ phase: "retry_wait" });
    s.transition({ phase: "draining" });
    s.transition({ phase: "connecting" });

    // 展开面板时处于自动重连 connecting 阶段
    h.click({ sshAction: "toggle-collapse" });
    assert.equal(h.getOverlay().hidden, true, "展开后不应错误覆盖 TOTP 表单");
});

test("新建失败保留错误在表单内，切换到接管模式后清除旧错误", async (t) => {
    const h = setup(t);
    await h.flush();
    const s = h.sessions[0];

    // 已有会话时打开新建终端
    s.transition({ phase: "ready", sessionId: "c".repeat(32), canResume: true });
    h.click({ paneAction: "totp-new" });
    assert.equal(h.getOverlay().hidden, false);

    // 提交新建 -> 失败 limit_reached（保留旧会话）
    h.submit("123456");
    assert.equal(h.getOverlay().hidden, false);
    s.transition({ phase: "failed", error: "limit_reached" });
    assert.equal(h.getOverlay().hidden, false);
    assert.match(h.getOverlay().innerHTML, /role="alert"/);
    assert.doesNotMatch(h.getOverlay().innerHTML, /<button type="submit"[^>]*disabled/);

    // 切换到接管原会话，不应残留新建失败的 limit_reached 错误
    h.click({ paneAction: "totp-attach" });
    assert.equal(h.getOverlay().hidden, false);
    assert.doesNotMatch(h.getOverlay().innerHTML, /role="alert"/);
});

test("自动重连失败后手动打开表单，不带入旧会话错误", async (t) => {
    const h = setup(t);
    await h.flush();
    const s = h.sessions[0];

    s.transition({ phase: "failed", sessionId: "d".repeat(32), error: "retry_exhausted" });
    h.click({ paneAction: "totp-attach" });
    assert.equal(h.getOverlay().hidden, false);
    assert.doesNotMatch(h.getOverlay().innerHTML, /role="alert"/);
});

test("同阶段 auth 同步 rate_limited 时可再次提交，且切到新建终端后清除旧错误", async (t) => {
    let attachCalls = 0;
    let connectCalls = 0;
    const h = setup(t, {
        attachWithTotp(session) {
            attachCalls += 1;
            session.transition({ phase: "auth", error: "rate_limited" });
        },
        connectNew(session) {
            connectCalls += 1;
            session.transition({ phase: "connecting", error: "" });
        },
    });
    await h.flush();
    const s = h.sessions[0];

    s.transition({ phase: "auth", sessionId: "e".repeat(32) });
    assert.match(h.getOverlay().innerHTML, /data-pane-action="totp-attach" aria-pressed="true"/);

    // 首次接管触发同步 rate_limited（phase 仍为 auth）
    h.submit("123456");
    assert.equal(attachCalls, 1);
    assert.match(h.getOverlay().innerHTML, /data-pane-action="totp-attach" aria-pressed="true"/);
    assert.doesNotMatch(h.getOverlay().innerHTML, /<button type="submit"[^>]*disabled/);
    assert.match(h.getOverlay().innerHTML, /role="alert"/);

    // 解除提交锁后，再次提交不应被吞掉
    h.submit("654321");
    assert.equal(attachCalls, 2, "同阶段 auth 同步拒绝后应允许再次提交");

    // 切换到新建终端时，不应残留 attach 产生的 rate_limited 错误
    h.click({ paneAction: "totp-new" });
    assert.match(h.getOverlay().innerHTML, /data-pane-action="totp-new" aria-pressed="true"/);
    assert.doesNotMatch(h.getOverlay().innerHTML, /role="alert"/);

    // 且能够正常发起新建连接
    h.submit("111222");
    assert.equal(connectCalls, 1);
    assert.match(h.getOverlay().innerHTML, /<button type="submit"[^>]*disabled/);
});

test("连接中点击取消，关闭表单并回到视图状态", async (t) => {
    const h = setup(t);
    await h.flush();

    h.submit("123456");
    assert.equal(h.getOverlay().hidden, false);
    h.click({ paneAction: "disconnect" });
    assert.equal(h.getOverlay().hidden, true);
});
