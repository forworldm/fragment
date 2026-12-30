import test from "node:test";
import assert from "node:assert/strict";
import { createConnection } from "../web/js/ssh/connection.js";
import { FakeSocket, creditFrame, creditOf, dataFrame, fakeClock, frame, readyFrame } from "./helpers/fakes.mjs";

function setup({ initialWindow = 1000, limits } = {}) {
    const socket = new FakeSocket();
    const clock = fakeClock();
    const log = { data: [], ends: [], interactive: 0 };
    const conn = createConnection({
        url: "ws://x",
        openText: "OPEN",
        initialWindow,
        limits,
        timers: clock,
        socketFactory: () => socket,
        handlers: {
            onReady() {},
            onData: (bytes, done) => log.data.push({ bytes, done }),
            onInteractive: () => (log.interactive += 1),
            onEnd: (result) => log.ends.push(result),
        },
    });
    conn.start();
    socket.open();
    return { socket, clock, conn, log };
}
const text = (s) => new TextEncoder().encode(s);

test("open 后只发一条 Open；Ready 前任何非 Ready/CLOSE 帧都是协议错误", () => {
    for (const early of [frame(6), frame(7), creditFrame(1), dataFrame(1)]) {
        const { socket, log } = setup();
        assert.deepEqual(socket.sent, ["OPEN"]);
        socket.message(early);
        assert.equal(log.ends.length, 1);
        assert.equal(log.ends[0].kind, "protocol");
        assert.equal(socket.sent.length, 1, "Ready 前不得发送二进制帧");
    }
});

test("Ready 前的合法 CLOSE(2) 保留 start_failed 原因，且只终结一次", () => {
    const { socket, log } = setup();
    socket.message(frame(3, [2]));
    socket.drop();
    assert.equal(log.ends.length, 1);
    assert.equal(log.ends[0].appReason, 2);
});

test("replay 全部消费后才可交互；之前的输入被丢弃且不补发", () => {
    const { socket, clock, conn, log } = setup();
    socket.message(readyFrame({ replaySize: 150n }));
    socket.message(dataFrame(100));
    socket.message(dataFrame(100)); // 跨越 replay / 实时边界
    assert.equal(conn.sendInput(text("early")), "locked");
    socket.message(frame(6));
    assert.equal(socket.frames(7).length, 1, "replay 期间仍回应 PING");
    log.data[0].done();
    assert.equal(log.interactive, 0);
    log.data[1].done();
    log.data[1].done(); // 重复结算只记一次
    assert.equal(log.interactive, 1);
    assert.equal(socket.frames(1).length, 0);
    clock.advance(50);
    assert.deepEqual(socket.frames(5).map(creditOf), [200]);
});

test("超出接收窗口立即停机；小额消费合并 50ms 返还", () => {
    const a = setup({ initialWindow: 100 });
    a.socket.message(readyFrame());
    a.socket.message(dataFrame(101));
    assert.equal(a.log.ends[0].kind, "protocol");

    const b = setup({ initialWindow: 1000 });
    b.socket.message(readyFrame());
    b.socket.message(dataFrame(10));
    b.socket.message(dataFrame(20));
    b.log.data.forEach((d) => d.done());
    assert.equal(b.socket.frames(5).length, 0);
    b.clock.advance(50);
    assert.deepEqual(b.socket.frames(5).map(creditOf), [30]);
});

test("CREDIT 发送失败按传输错误停机", () => {
    const { socket, log } = setup({ initialWindow: 100 });
    socket.message(readyFrame());
    socket.message(dataFrame(50));
    socket.failSend = true;
    log.data[0].done();
    assert.equal(log.ends[0].kind, "transport");
});

test("停止后的旧消费回调不发帧、不解锁", () => {
    const { socket, conn, log } = setup();
    socket.message(readyFrame({ replaySize: 10n }));
    socket.message(dataFrame(10));
    const before = socket.sent.length;
    conn.stop();
    log.data[0].done();
    assert.equal(socket.sent.length, before);
    assert.equal(log.interactive, 0);
    assert.equal(log.ends.length, 0, "本地 stop 不回调 onEnd");
});

test("输入按远端额度分段；队列超限整段拒绝", () => {
    const { socket, conn } = setup({ limits: { maxQueuedInput: 10 } });
    socket.message(readyFrame({ window: 4 }));
    assert.equal(conn.sendInput(text("abcdefgh")), "accepted");
    assert.equal(socket.frames(1)[0].length - 8, 4);
    assert.equal(conn.sendInput(text("0123456789")), "overflow");
    socket.message(creditFrame(100));
    assert.equal(socket.frames(1).length, 2);
    assert.equal(socket.frames(1)[1].length - 8, 4);
});

test("bufferedAmount 过高时暂停发送，恢复后继续", () => {
    const { socket, clock, conn } = setup();
    socket.message(readyFrame());
    socket.bufferedAmount = 2 << 20;
    conn.sendInput(text("hi"));
    assert.equal(socket.frames(1).length, 0);
    socket.bufferedAmount = 0;
    clock.advance(50);
    assert.equal(socket.frames(1).length, 1);
});

test("Ready 超时与心跳无有效帧超时；可忽略扩展不刷新活性", () => {
    const a = setup();
    a.clock.advance(15_000);
    assert.equal(a.log.ends[0].kind, "timeout");

    const b = setup();
    b.socket.message(readyFrame());
    b.clock.advance(30_000);
    b.socket.message(frame(0x81));
    b.clock.advance(30_000);
    assert.equal(b.log.ends[0].kind, "timeout");
});

test("terminate 仅在 CLOSE(1) 实际发出时返回 true", () => {
    const a = setup();
    assert.equal(a.conn.terminate(), false, "Ready 前不可用");
    a.socket.message(readyFrame());
    a.socket.failSend = true;
    assert.equal(a.conn.terminate(), false);
    a.socket.failSend = false;
    assert.equal(a.conn.terminate(), true);
    assert.equal(a.socket.frames(3)[0][8], 1);
});

test("心跳按实际发出 PING 的时间计时，反复节流不能让失联连接永久存活", () => {
    const { socket, clock, log } = setup();
    socket.message(readyFrame());
    clock.sleep(60_000);
    assert.equal(log.ends.length, 0);
    assert.equal(socket.frames(6).length, 1);
    socket.message(frame(7));
    clock.sleep(60_000);
    assert.equal(socket.frames(6).length, 2);
    socket.message(frame(0x81));
    clock.sleep(60_000);
    assert.equal(log.ends.length, 0);
    clock.sleep(60_000);
    assert.equal(log.ends[0].kind, "timeout");
});

test("PING 后休眠，唤醒时排队的 PONG 仍能保住原连接", () => {
    const { socket, clock, log } = setup();
    socket.message(readyFrame());
    clock.advance(15_000);
    assert.equal(socket.frames(6).length, 1);
    clock.sleep(600_000);
    socket.message(frame(7));
    clock.advance(1_000);
    assert.equal(log.ends.length, 0);
    assert.equal(socket.frames(6).length, 1);
    clock.advance(15_000);
    assert.equal(socket.frames(6).length, 2);
});

test("发送 PING 或回复 PONG 失败立即报告传输错误", () => {
    for (const ping of [true, false]) {
        const { socket, clock, log } = setup();
        socket.message(readyFrame());
        socket.failSend = true;
        if (ping) clock.advance(15_000);
        else socket.message(frame(6));
        assert.equal(log.ends[0].kind, "transport");
    }
});
