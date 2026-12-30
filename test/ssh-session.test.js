import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { createConnection } from "../web/js/ssh/connection.js";
import { classifyEnd, createRetryBudget } from "../web/js/ssh/policy.js";
import { createTerminalSession } from "../web/js/ssh/session.js";
import { FakeSocket, TOKEN, SID, dataFrame, fakeClock, fakeTerminal, frame, readyFrame } from "./helpers/fakes.mjs";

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
        classifyEnd({ appReason: null, ...result }, { mode: "token", hasToken: true, ...ctx }).action;
    assert.equal(end({ kind: "transport", code: 1000 }), "retry");
    assert.equal(end({ kind: "timeout" }), "retry");
    assert.equal(end({ kind: "transport", code: 1008 }), "fail");
    assert.equal(end({ kind: "protocol" }), "fail");
    assert.equal(end({ kind: "app_close", appReason: 0 }), "retry");
    assert.equal(end({ kind: "app_close", appReason: 1 }), "end");
    assert.equal(end({ kind: "app_close", appReason: 3 }), "end");
    assert.equal(end({ kind: "open_error", openError: "unavailable" }), "retry");
    assert.equal(end({ kind: "open_error", openError: "locked" }), "fail");
    assert.equal(end({ kind: "open_error", openError: "locked" }, { mode: "new" }), "auth");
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
