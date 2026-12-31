import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { createTerminal } from "../web/js/ssh/terminal.js";
import { fakeClock } from "./helpers/fakes.mjs";

function setup(t) {
    const clock = fakeClock();
    const instances = [];
    class Terminal {
        cols = 100;
        rows = 30;
        writes = [];
        constructor() { instances.push(this); }
        loadAddon(addon) { this.addon = addon; }
        onData() {}
        onBinary() {}
        onTitleChange(listener) { this.titleChanged = listener; }
        open(el) { this.openedWith = el; }
        write(bytes, done) { this.writes.push(done); }
        dispose() { this.disposed = true; }
    }
    class FitAddon {
        fits = 0;
        fit() { this.fits++; }
    }
    const original = Object.getOwnPropertyDescriptor(globalThis, "document");
    const doc = new EventTarget();
    doc.hidden = false;
    doc.createElement = () => ({ isConnected: false, offsetWidth: 0, replaceChildren() {} });
    Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, "document", original);
        else delete globalThis.document;
    });
    const terminal = createTerminal({
        onInput() {},
        load: async () => ({ Terminal, FitAddon }),
        timers: clock,
    });
    return { terminal, doc, instances, clock };
}

test("OSC 标题跟随当前终端，替换时清空，旧实例与已销毁实例不能覆盖标题", async (t) => {
    const { terminal, instances } = setup(t);
    const seen = [];
    terminal.setTitleListener((title) => seen.push(title));
    await terminal.load();
    instances[0].titleChanged("server:~/logs");
    terminal.replaceView();
    instances[0].titleChanged("stale");
    instances[1].titleChanged("editor");
    terminal.dispose();
    instances[1].titleChanged("disposed");
    assert.deepEqual(seen, ["server:~/logs", "", "editor"]);
});

test("终端挂载并可见后才打开并测量尺寸", async (t) => {
    const { terminal, instances } = setup(t);
    await terminal.load();
    assert.equal(terminal.fit(), null);
    assert.equal(instances[0].openedWith, undefined);
    assert.deepEqual(terminal.size(), { cols: 80, rows: 24 });
    terminal.element.isConnected = true;
    terminal.element.offsetWidth = 640;
    assert.deepEqual(terminal.fit(), { cols: 100, rows: 30 });
    assert.equal(instances[0].openedWith, terminal.element);
    assert.equal(instances[0].addon.fits, 1);
});

test("回前台和消费进展均重置停滞时间，超时后仍可继续消费", async (t) => {
    const { terminal, instances, doc, clock } = setup(t);
    const stallMs = 10_000;
    await terminal.load();
    let consumed = 0;
    terminal.write(Uint8Array.of(1), () => consumed++);
    terminal.write(Uint8Array.of(2), () => consumed++);
    const waiting = terminal.flush();
    let settled = false;
    waiting.then(() => { settled = true; });
    clock.advance(stallMs - 1);
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    clock.advance(stallMs * 5);
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    clock.advance(stallMs - 1);
    instances[0].writes[0]();
    clock.advance(stallMs - 1);
    await Promise.resolve();
    assert.equal(settled, false);
    clock.advance(1);
    assert.equal(await waiting, false);
    assert.equal(consumed, 1);
    instances[0].writes[1]();
    assert.equal(consumed, 2);
    assert.equal(await terminal.flush(), true);
});

test("替换屏幕会中止排空并丢弃旧实例迟到的写入回调", async (t) => {
    const { terminal, instances } = setup(t);
    await terminal.load();
    terminal.write(Uint8Array.of(1), () => assert.fail("旧屏幕回调不应执行"));
    const waiting = terminal.flush();
    terminal.replaceView();
    assert.equal(instances[0].disposed, true);
    assert.equal(await waiting, false);
    instances[0].writes[0]();
    terminal.dispose();
    assert.equal(instances[1].disposed, true);
});

test("取消排空立即清理监听，原写入仍只消费一次", async (t) => {
    const { terminal, instances, doc } = setup(t);
    await terminal.load();
    let consumed = 0;
    terminal.write(Uint8Array.of(1), () => consumed++);
    const controller = new AbortController();
    const waiting = terminal.flush(controller.signal);
    controller.abort();
    assert.equal(await waiting, false);
    assert.equal(getEventListeners(doc, "visibilitychange").length, 0);
    const retry = terminal.flush();
    instances[0].writes[0]();
    instances[0].writes[0]();
    assert.equal(await retry, true);
    assert.equal(consumed, 1);
    assert.equal(await terminal.flush(), true);
});

test("未加载或 xterm 拒绝写入时显式报错，不虚报消费或遗留等待", async (t) => {
    const { terminal, instances } = setup(t);
    const write = () => terminal.write(Uint8Array.of(1), () => assert.fail("意外消费"));
    assert.throws(write, /not ready/);
    await terminal.load();
    instances[0].write = () => { throw new Error("write failed"); };
    assert.throws(write, /write failed/);
    assert.equal(await terminal.flush(), true);
});
