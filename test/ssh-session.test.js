import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { createConnection } from "../web/js/ssh/connection.js";
import { classifyEnd, createRetryBudget } from "../web/js/ssh/policy.js";
import { createTerminalSession } from "../web/js/ssh/session.js";
import { FakeSocket, TOKEN, SID, creditOf, dataFrame, fakeClock, fakeTerminal, frame, readyFrame } from "./helpers/fakes.mjs";

function setup(options = {}) {
    const clock = fakeClock();
    const terminal = fakeTerminal();
    const sockets = [];
    const session = createTerminalSession({
        url: "ws://x",
        terminal,
        timers: clock,
        connect: (cfg) =>
            createConnection({
                ...cfg,
                socketFactory: () => {
                    sockets.push(new FakeSocket());
                    return sockets.at(-1);
                },
            }),
        ...options,
    });
    const socket = () => sockets.at(-1);
    const open = () => JSON.parse(socket().sent[0].replace(/"output_offset":(\d+)/, '"output_offset":"$1"'));
    const state = () => session.snapshot();
    return { clock, terminal, sockets, session, socket, open, state };
}

function establish(env, ready) {
    env.session.connectNew("012345");
    env.socket().open();
    env.socket().message(readyFrame(ready));
}

const reattached = (extra) => readyFrame({ reattached: true, ...extra });

test("new：TOTP 只进入 Open，快照不含令牌或验证码", () => {
    const env = setup();
    establish(env);
    assert.equal(env.open().totp, "012345");
    assert.equal(env.state().phase, "ready");
    assert.equal(env.terminal.input, true);
    const json = JSON.stringify(env.state(), (_, v) => (typeof v === "bigint" ? String(v) : v));
    assert.ok(!json.includes(TOKEN) && !json.includes("012345"));
});

test("断线时仍有未消费输出：attach 必须等待 drain 并使用最终游标", async () => {
    const env = setup();
    establish(env);
    env.socket().message(dataFrame(10));
    env.socket().message(dataFrame(5));
    env.terminal.consume(1);
    env.socket().drop();
    assert.equal(env.state().phase, "retry_wait");
    env.clock.advance(500);
    await tick();
    assert.equal(env.state().phase, "draining");
    assert.equal(env.sockets.length, 1, "消费完之前不得创建新连接");
    env.terminal.consume();
    await tick();
    assert.equal(env.sockets.length, 2);
    env.socket().open();
    assert.equal(env.open().output_offset, "15");
    assert.equal(env.open().resume_token, TOKEN);
    assert.equal(env.open().totp, undefined);
});

test("旧视图的迟到写入回调不能推进新终端游标", async () => {
    const env = setup();
    establish(env);
    env.socket().message(dataFrame(10));
    const stale = env.terminal.writes[0].done;
    env.session.connectNew("999999");
    env.socket().open();
    env.socket().message(readyFrame({ sessionId: "f".repeat(32) }));
    stale();
    assert.equal(env.state().offset, 0n);
});

test("旧连接迟到事件不影响新连接", () => {
    const env = setup();
    establish(env);
    const old = env.socket();
    const late = old.onclose;
    env.session.connectNew("2");
    late?.({ code: 1006 });
    old.message(frame(3, [3]));
    assert.equal(env.state().phase, "connecting");
});

test("replay 起点与游标不符时重建视图并提示截断", async () => {
    const env = setup({ sessionId: SID });
    await env.session.attachWithTotp("111111");
    env.socket().open();
    assert.equal(env.open().output_offset, "0");
    env.socket().message(reattached({ replayOffset: 4096n, replaySize: 0n }));
    assert.equal(env.state().notice, "truncated");
    assert.equal(env.state().offset, 4096n);
});

test("token auth_failed 丢弃令牌并要求新 TOTP，不自动 new", async () => {
    const env = setup();
    establish(env);
    env.socket().drop();
    env.clock.advance(500);
    await tick();
    env.socket().open();
    env.socket().message('{"error":"auth_failed"}');
    assert.equal(env.state().phase, "auth");
    assert.equal(env.state().error, "token_invalid");
    assert.equal(env.state().canResume, false);
    env.clock.advance(600_000);
    assert.equal(env.sockets.length, 2);
});

test("TOTP 请求在 Ready 前断开绝不自动重放", () => {
    const env = setup();
    env.session.connectNew("123456");
    env.socket().open();
    env.socket().drop();
    env.clock.advance(600_000);
    assert.equal(env.sockets.length, 1);
    assert.equal(env.state().phase, "auth");
});

test("Ready 后反复立即断开受预算限制，Ready 不清零计数", async () => {
    const env = setup();
    establish(env);
    for (let i = 0; i < 20; i += 1) {
        env.socket().drop();
        if (env.state().phase !== "retry_wait") break;
        env.clock.advance(8000);
        await tick();
        env.socket().open();
        env.socket().message(reattached());
    }
    assert.equal(env.state().phase, "disconnected");
    assert.equal(env.state().error, "retry_exhausted");
    assert.equal(env.sockets.length, 9, "1 次新建 + 最多 8 次接管");
    await env.session.retry();
    assert.equal(env.state().error, "rate_limited", "手动重试不能绕过滚动上限");
});

test("disconnect 取消恢复；清除令牌后不可 resume", async () => {
    const env = setup();
    establish(env);
    env.socket().drop();
    env.session.disconnect({ clearToken: true, reason: "signed_out" });
    env.clock.advance(60_000);
    await tick();
    assert.equal(env.sockets.length, 1);
    assert.equal(env.state().canResume, false);
    assert.equal(env.state().error, "signed_out");
});

test("terminate 成功记为本地已发送；发送失败不得声称已结束", () => {
    const ok = setup();
    establish(ok);
    assert.equal(ok.session.terminate(), true);
    assert.equal(ok.state().endReason, "terminate_sent");
    assert.equal(ok.state().sessionId, "");

    const bad = setup();
    establish(bad);
    bad.socket().failSend = true;
    assert.equal(bad.session.terminate(), false);
    assert.equal(bad.state().phase, "disconnected");
    assert.equal(bad.state().error, "terminate_not_sent");
});

test("classifyEnd 决策表", () => {
    const end = (result, ctx = {}) =>
        classifyEnd({ appReason: null, ...result }, { mode: "token", hasToken: true, hasSession: true, ...ctx }).action;
    assert.equal(end({ kind: "transport", code: 1000 }), "retry");
    assert.equal(end({ kind: "timeout" }), "retry");
    assert.equal(end({ kind: "transport", code: 1008 }), "fail");
    assert.equal(end({ kind: "protocol" }), "fail");
    assert.equal(end({ kind: "app_close", appReason: 0 }), "retry");
    assert.equal(end({ kind: "app_close", appReason: 1 }), "end");
    assert.equal(end({ kind: "app_close", appReason: 3 }), "end");
    assert.equal(end({ kind: "open_error", openError: "unavailable" }), "retry");
    assert.equal(end({ kind: "open_error", openError: "locked" }), "fail");
    const rejected = { kind: "open_error", openError: "locked" };
    assert.equal(end(rejected, { mode: "new", hasSession: false, hasToken: false }), "auth");
    assert.equal(end(rejected, { mode: "new", hasToken: false }), "fail");
    assert.equal(end({ kind: "app_close", appReason: 0 }, { mode: "totp" }), "auth");
});

test("重试预算：时长上限与稳定期重置", () => {
    const clock = fakeClock();
    const budget = createRetryBudget({ now: clock.now });
    assert.equal(budget.nextDelay(), 500);
    assert.equal(budget.nextDelay(), 1000);
    clock.advance(120_000);
    assert.equal(budget.nextDelay(), null);
    budget.resetRun();
    assert.equal(budget.nextDelay(), 500);
});

test("销毁后忽略迟到调用，已结束的会话不能再次结束", () => {
    let changes = 0;
    const env = setup({ onChange: () => { changes += 1; } });
    establish(env);
    assert.equal(env.session.terminate(), true);
    assert.equal(env.state().phase, "ended");
    assert.equal(env.session.terminate(), false);
    assert.equal(env.state().phase, "ended");

    env.session.dispose();
    const before = changes;
    env.session.disconnect({ clearToken: true, reason: "signed_out" });
    env.session.connectNew("123456");
    env.session.sendInput(new Uint8Array([65]));
    assert.equal(changes, before);
    assert.equal(env.sockets.length, 1);
});

test("新建在 Ready 前被拒绝或中断，旧会话及在途写入仍可恢复", async () => {
    const errors = ['{"error":"auth_failed"}', frame(3, [0]), frame(3, [2]), frame(3, [3])];
    for (const failure of [...errors, reattached(), null]) {
        const env = setup();
        establish(env);
        env.socket().message(dataFrame(9));
        env.session.disconnect();
        const replacements = env.terminal.replaced;
        await env.session.connectNew("999999");
        env.terminal.consume();
        env.socket().open();
        if (failure) env.socket().message(failure);
        else env.socket().drop();
        assert.equal(env.state().phase, "failed");
        assert.equal(env.state().sessionId, SID);
        assert.equal(env.terminal.replaced, replacements);
        assert.equal(env.state().offset, 9n);
        await env.session.retry();
        env.socket().open();
        assert.equal(env.open().resume_token, TOKEN);
        assert.equal(env.open().output_offset, "9");
    }
});

test("重复回调只结算一次，回放全部消费前不解锁输入", async () => {
    const env = setup({ sessionId: SID });
    await env.session.attachWithTotp("123456");
    env.socket().open();
    env.socket().message(reattached({ replaySize: 15n }));
    env.socket().message(dataFrame(10));
    env.socket().message(dataFrame(5));
    const [first, last] = env.terminal.writes;
    first.done();
    first.done();
    assert.equal(env.state().offset, 10n);
    assert.equal(env.terminal.input, false);
    last.done();
    last.done();
    assert.equal(env.state().offset, 15n);
    assert.equal(env.terminal.input, true);
    env.clock.advance(50);
    assert.deepEqual(env.socket().frames(5).map(creditOf), [15]);
});

test("终端违反顺序契约时停止连接，重试从连续消费的位置接管", async () => {
    const env = setup();
    establish(env);
    const socket = env.socket();
    socket.message(dataFrame(10));
    socket.message(dataFrame(5));
    const last = env.terminal.writes[1];
    last.settled = true;
    last.done();
    assert.equal(env.state().error, "local_error");
    assert.equal(env.state().offset, 0n);
    assert.equal(env.terminal.input, false);
    assert.equal(socket.readyState, 3);
    assert.equal(socket.frames(5).length, 0);
    const pending = env.session.retry();
    env.terminal.consume();
    await pending;
    env.socket().open();
    assert.equal(env.open().output_offset, "10");
    env.socket().message(reattached({ replayOffset: 10n, replaySize: 5n }));
    env.socket().message(dataFrame(5));
    env.terminal.consume();
    assert.equal(env.state().offset, 15n);
    assert.equal(env.terminal.input, true);
});

test("实时输出越过 uint64 末端时拒绝越界帧，保留已接收的合法输出", async () => {
    const env = setup({ sessionId: SID });
    await env.session.attachWithTotp("123456");
    env.socket().open();
    const max = 0xffffffffffffffffn;
    env.socket().message(reattached({ replayOffset: max - 1n }));
    env.socket().message(dataFrame(1));
    env.socket().message(dataFrame(1));
    assert.equal(env.state().error, "protocol_error");
    assert.equal(env.terminal.writes.length, 1);
    env.terminal.consume();
    assert.equal(env.state().offset, max);
});

test("本地写入失败停止连接，不向对端发送协议错误，后续从成功消费处接管", async (t) => {
    const env = setup();
    establish(env);
    const socket = env.socket();
    const write = env.terminal.write;
    t.mock.method(console, "error", () => {});
    env.terminal.write = () => { throw new Error("xterm"); };
    socket.message(dataFrame(5));
    assert.equal(env.state().error, "local_error");
    assert.equal(socket.frames(3).length, 0);
    assert.equal(env.terminal.input, false);
    env.terminal.write = write;
    await env.session.retry();
    env.socket().open();
    assert.equal(env.open().output_offset, "0");
    env.socket().message(reattached());
    env.socket().message(dataFrame(4));
    env.terminal.consume();
    assert.equal(env.state().offset, 4n);
});

test("唤醒不替换健康连接，已排定的重试最多提前执行一次", async () => {
    const env = setup();
    establish(env);
    await env.session.wake();
    assert.equal(env.state().phase, "ready");
    assert.equal(env.sockets.length, 1);
    env.socket().drop();
    await env.session.wake();
    await env.session.wake();
    env.socket().open();
    env.socket().message(reattached());
    env.clock.advance(500);
    await tick();
    assert.equal(env.sockets.length, 2);
    assert.equal(env.state().phase, "ready");
});

test("休眠或排空延迟不取消已排定的接管，失败后仍遵守单轮时限", async () => {
    for (const pending of [true, false]) {
        const env = setup();
        establish(env);
        if (pending) env.socket().message(dataFrame(1));
        env.socket().drop();
        if (pending) env.clock.advance(500);
        env.clock.sleep(600_000);
        env.terminal.consume();
        await tick();
        assert.equal(env.sockets.length, 2);
        env.socket().open();
        assert.equal(env.open().resume_token, TOKEN);
        assert.equal(env.open().output_offset, pending ? "1" : "0");
        assert.equal(env.open().totp, undefined);
        env.socket().message('{"error":"unavailable"}');
        assert.equal(env.state().error, "retry_exhausted");
        assert.equal(env.state().canResume, true);
        env.clock.advance(60_000);
        await tick();
        assert.equal(env.sockets.length, 2);
        await env.session.retry();
        assert.equal(env.sockets.length, 3);
    }
});

test("连接准备阶段被同步取消时不启动旧连接，也不扣接管配额", async () => {
    const budget = createRetryBudget({ limits: { maxWindowAttempts: 1 } });
    const env = setup({
        budget,
        sessionId: SID,
        onChange() {
            if (env.state().phase === "connecting") env.session.disconnect();
        },
    });
    await env.session.attachWithTotp("123456");
    assert.equal(env.sockets.length, 0);
    assert.equal(budget.canAttempt(), true);
    assert.equal(env.state().phase, "disconnected");
});

test("状态订阅者抛错不会阻断建连或把渲染错误发给对端", (t) => {
    const errors = t.mock.method(console, "error", () => {});
    const env = setup({ onChange() { throw new Error("render"); } });
    establish(env);
    assert.equal(env.state().phase, "ready");
    assert.equal(env.socket().frames(3).length, 0);
    assert.ok(errors.mock.callCount() > 0);
});

test("取消接管立即中止排空，保留当前屏幕，后续仍能从最终游标恢复", async () => {
    const env = setup();
    establish(env);
    env.socket().message(dataFrame(5));
    const flush = env.terminal.flush;
    env.terminal.flush = (signal) => new Promise((resolve) => {
        signal.addEventListener("abort", () => resolve(false), { once: true });
    });
    const pending = env.session.retry();
    env.session.disconnect();
    await pending;
    assert.equal(env.state().phase, "disconnected");
    assert.equal(env.sockets.length, 1);
    env.terminal.flush = flush;
    env.terminal.consume();
    await env.session.retry();
    env.socket().open();
    assert.equal(env.open().output_offset, "5");
});

test("未就绪的终端和非法 Open 都不能启动连接或消耗滚动配额", async () => {
    const budget = createRetryBudget({ limits: { maxWindowAttempts: 1 } });
    const env = setup({ sessionId: SID, budget });
    env.terminal.isReady = false;
    await env.session.attachWithTotp("123456");
    assert.equal(env.state().error, "local_error");
    env.terminal.isReady = true;
    await env.session.attachWithTotp("");
    assert.equal(env.state().error, "invalid_request");
    assert.equal(env.sockets.length, 0);
    assert.equal(budget.canAttempt(), true);
});
