import test from "node:test";
import assert from "node:assert/strict";
import { SshSession, PHASE, isTokenReconnectable } from "../web/js/ssh/session.js";
import {
    TYPE,
    CLOSE_REASON,
    buildNewOpen,
    encodeData,
    encodeCredit,
    encodeClose,
    encodePing,
    encodeFrame,
} from "../web/js/ssh/protocol.js";

const hex32 = "0123456789abcdef0123456789abcdef";
const hex64 = "f".repeat(64);

class FakeSocket {
    static instances = [];
    static OPEN = 1;
    constructor(url) {
        this.url = url;
        this.readyState = 0;
        this.sent = [];
        this.binaryType = "blob";
        FakeSocket.instances.push(this);
    }
    send(data) {
        assert.equal(this.readyState, 1, "send on non-open socket");
        this.sent.push(typeof data === "string" ? data : new Uint8Array(data));
    }
    close() {
        if (this.readyState === 3) return;
        this.readyState = 3;
    }
    // 测试辅助
    openIt() {
        this.readyState = 1;
        this.onopen?.();
    }
    pushBinary(u8) {
        const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
        this.onmessage?.({ data: buf });
    }
    pushText(s) {
        this.onmessage?.({ data: s });
    }
}

function readyFrame({
    initialWindow = 262144,
    replayOffset = 0n,
    replaySize = 0n,
    sessionId = hex32,
    resumeToken = hex64,
    reattached = false,
} = {}) {
    const body = new Uint8Array(121);
    const view = new DataView(body.buffer);
    body[0] = reattached ? 1 : 0;
    view.setUint32(1, 3, false);
    view.setUint32(5, initialWindow, false);
    for (let i = 0; i < 32; i++) body[9 + i] = sessionId.charCodeAt(i);
    for (let i = 0; i < 64; i++) body[41 + i] = resumeToken.charCodeAt(i);
    view.setBigUint64(105, replayOffset, false);
    view.setBigUint64(113, replaySize, false);
    return encodeFrame(TYPE.READY, body);
}

function makeHarness(opts = {}) {
    FakeSocket.instances = [];
    const events = {
        outputs: [],
        states: [],
        interactive: 0,
        ready: [],
        openErrors: [],
        closes: [],
        protoErrors: [],
    };
    const session = new SshSession({
        url: "wss://example.test/api/v1/nodes/n1/ssh",
        openText: opts.openText || buildNewOpen({ totp: "012345", cols: 80, rows: 24 }),
        WebSocketClass: FakeSocket,
        readyTimeoutMs: 0,
        heartbeat: false,
        onOutput: (bytes, done) => {
            if (opts.manualWrites) events.outputs.push({ bytes: [...bytes], done });
            else {
                events.outputs.push({ bytes: [...bytes] });
                done();
            }
        },
        onState: (s, extra) => events.states.push([s, extra]),
        onReady: (r) => events.ready.push(r),
        onInteractive: () => {
            events.interactive += 1;
        },
        onOpenError: (code) => events.openErrors.push(code),
        onClose: (info) => events.closes.push(info),
        onProtocolError: (msg) => events.protoErrors.push(msg),
    });
    session.start();
    const sock = FakeSocket.instances[0];
    return { session, sock, events };
}

const binarySent = (sock) => sock.sent.filter((x) => x instanceof Uint8Array);
const textSent = (sock) => sock.sent.filter((x) => typeof x === "string");
const binaryTypes = (sock) => binarySent(sock).map((u) => u[1]);

test("open 后立即只发一条 Open 文本，Ready 前绝不发送任何二进制帧", () => {
    const { session, sock } = makeHarness();
    assert.equal(sock.sent.length, 0); // open 前不发
    sock.openIt();
    assert.equal(textSent(sock).length, 1);
    assert.equal(JSON.parse(textSent(sock)[0]).totp, "012345");
    assert.equal(binarySent(sock).length, 0);

    assert.equal(session.sendInput("echo before\n"), false);
    assert.equal(session.resize(100, 30), false);
    // 远端在 Ready 前发来 PING：按规范 Ready 前也不发 PONG
    sock.pushBinary(encodePing());
    assert.equal(binarySent(sock).length, 0);
});

test("replay 期间锁定输入、不缓存按键、PONG 与 RESIZE 与 CREDIT 正常工作，渲染后才解锁", () => {
    const { session, sock, events } = makeHarness({ manualWrites: true });
    sock.openIt();
    sock.pushBinary(readyFrame({ replaySize: 10n, replayOffset: 100n }));
    assert.equal(session.phase, PHASE.REPLAYING);
    assert.equal(events.interactive, 0);
    assert.equal(events.ready[0].replayOffset, 100n);

    // replay 期间用户输入和粘贴：直接丢弃，不排队
    assert.equal(session.sendInput("SHOULD_NOT_BE_SENT"), false);
    // PING 在 replay 中也必须立即回 PONG；RESIZE 在 Ready 后允许发送
    sock.pushBinary(encodePing());
    session.resize(100, 30);
    assert.deepEqual(binaryTypes(sock), [TYPE.PONG, TYPE.RESIZE]);

    // 分 3 帧发送 10 字节 replay；只回调前两帧 done 时仍保持锁定
    sock.pushBinary(encodeData(new TextEncoder().encode("abc")));
    sock.pushBinary(encodeData(new TextEncoder().encode("defg")));
    sock.pushBinary(encodeData(new TextEncoder().encode("hij")));
    // 我们的状态机按 onOutput 串行交付：第一帧完成才交付第二帧
    assert.equal(events.outputs.length, 1);
    events.outputs[0].done();
    assert.equal(events.outputs.length, 2);
    assert.equal(session.canSendInput?.() ?? session.phase === PHASE.READY, false);
    events.outputs[1].done();
    assert.equal(events.interactive, 0); // 第 3 帧（最后 3 字节 replay）还没渲染完成
    events.outputs[2].done();
    assert.equal(session.phase, PHASE.READY);
    assert.equal(events.interactive, 1);
    assert.equal(session.renderedOffset, 110n); // 100 + 10
    // replay 期间按键绝不能被补发
    const allOutputSent = binarySent(sock)
        .filter((u) => u[1] === TYPE.DATA)
        .map((u) => new TextDecoder().decode(u.subarray(8))).join("");
    assert.equal(allOutputSent, "");
});

test("双向流控：输入按 sendCredit 限额发送、接收超过窗口判协议错、消费后返还 CREDIT", () => {
    const { session, sock } = makeHarness();
    sock.openIt();
    sock.pushBinary(readyFrame({ initialWindow: 10 }));
    sock.sent = [];
    session.sendInput("abcdefghijklmnopqrst"); // 20 字节，只有 10 额度
    assert.equal(binarySent(sock).length, 1);
    assert.equal(binarySent(sock)[0].byteLength, 8 + 10);
    sock.pushBinary(encodeCredit(25));
    // 新增 25 额度（10 已用剩 0），把剩余 10 字节发出
    assert.equal(binarySent(sock).length, 2);
    assert.equal(new TextDecoder().decode(binarySent(sock)[1].subarray(8)), "klmnopqrst");

    // 接收侧窗口记账：收到 100 字节后 recvCredit 扣减，渲染完成后返还等额 CREDIT
    sock.sent = [];
    sock.pushBinary(encodeData(new Uint8Array(100)));
    assert.equal(session.renderedOffset, 100n); // onOutput 默认立即 done
    assert.equal(session.recvCredit, 262144); // 消费 100 后已补充 CREDIT(100)，恢复满额
    const creditFrames = binarySent(sock).filter((u) => u[1] === TYPE.CREDIT);
    assert.equal(creditFrames.length, 1);
    assert.equal(new DataView(creditFrames[0].buffer, creditFrames[0].byteOffset).getUint32(8, false), 100);

    sock.sent = [];
    sock.pushBinary(encodeCredit(16777216)); // 超过 MAX_WINDOW -> protocol_error
    assert.equal(session.protocolFailed, true);
});

test("接收 CREDIT 补充耗尽窗口后的输入", () => {
    const { session, sock } = makeHarness();
    sock.openIt();
    sock.pushBinary(readyFrame({ initialWindow: 4 }));
    sock.sent = [];
    session.sendInput("123456789");
    assert.equal(binarySent(sock).length, 1);
    assert.equal(new TextDecoder().decode(binarySent(sock)[0].subarray(8)), "1234");
    sock.pushBinary(encodeCredit(3));
    assert.equal(new TextDecoder().decode(binarySent(sock).at(-1).subarray(8)), "567");
});

test("协议违规：远端发 RESIZE、重复 READY、Ready 前 DATA、CREDIT(0) 均停止并 protocol_error", () => {
    for (const [label, trigger] of [
        ["remote RESIZE", (s) => s.pushBinary(encodeFrame(TYPE.RESIZE, new Uint8Array([0, 80, 0, 24])))],
        ["duplicate READY", (s) => s.pushBinary(readyFrame())],
        ["CREDIT 0", (s) => s.pushBinary(encodeCredit(0).map((v, i) => (i === 8 ? 0 : v)))], // body[3] -> fix below
    ]) {
        const { session, sock, events } = makeHarness();
        sock.openIt();
        sock.pushBinary(readyFrame());
        sock.sent = [];
        if (label === "CREDIT 0") {
            const zeroCredit = encodeFrame(TYPE.CREDIT, new Uint8Array([0, 0, 0, 0]));
            sock.pushBinary(zeroCredit);
        } else trigger(sock);
        assert.equal(session.protocolFailed, true, label);
        assert.equal(events.protoErrors.length, 1, label);
        // 发出 CLOSE reason=4 并关闭，不再处理后续输入
        assert.equal(binarySent(sock)[0][1], TYPE.CLOSE);
        assert.equal(binarySent(sock)[0][8], CLOSE_REASON.protocol_error);
        assert.equal(session.sendInput("after"), false);
        assert.equal(events.closes.length, 1);
    }

    const early = makeHarness();
    early.sock.openIt();
    early.sock.pushBinary(encodeData(new Uint8Array([65])));
    assert.equal(early.session.protocolFailed, true);
    // Ready 前违规不发二进制 CLOSE，只关闭 WS
    assert.equal(binarySent(early.sock).length, 0);
});

test("应用 CLOSE 原因保留、不被后续 WS close 覆盖，重连判定严格", () => {
    const { session, sock, events } = makeHarness();
    sock.openIt();
    sock.pushBinary(readyFrame());
    sock.pushBinary(encodeClose(CLOSE_REASON.shell_exit));
    assert.equal(events.closes.length, 1);
    assert.equal(events.closes[0].appReason, CLOSE_REASON.shell_exit);
    assert.equal(isTokenReconnectable(events.closes[0], true), false);
});

test("transport_error(0) CLOSE 可用 token 恢复；user_terminate(1) 不可", () => {
    const a = makeHarness();
    a.sock.openIt();
    a.sock.pushBinary(readyFrame());
    a.sock.pushBinary(encodeClose(CLOSE_REASON.transport_error));
    assert.equal(isTokenReconnectable(a.events.closes[0], true), true);

    const b = makeHarness();
    b.sock.openIt();
    b.sock.pushBinary(readyFrame());
    b.session.terminate();
    assert.equal(
        binarySent(b.sock).some((u) => u[1] === TYPE.CLOSE && u[8] === 1),
        true,
    );
    assert.equal(isTokenReconnectable(b.events.closes[0], true), false);
});

test("普通断开 close() 不发送 user_terminate，意外 1006 断线可用 token 自动重连", () => {
    const a = makeHarness();
    a.sock.openIt();
    a.sock.pushBinary(readyFrame());
    a.session.close();
    assert.equal(binarySent(a.sock).length, 0); // 普通关闭只关 WS
    assert.equal(isTokenReconnectable(a.events.closes[0], true), false);

    const b = makeHarness();
    b.sock.openIt();
    b.sock.pushBinary(readyFrame());
    b.sock.onclose({ code: 1006, wasClean: false, reason: "" });
    assert.equal(isTokenReconnectable(b.events.closes[0], true), true);
    assert.equal(isTokenReconnectable(b.events.closes[0], false), false); // 没有 token 不重连
});

test("Open 文本拒绝 auth_failed / locked 不自动重发 Open 或 TOTP", () => {
    const { session, sock, events } = makeHarness();
    sock.openIt();
    sock.pushText('{"error":"auth_failed"}');
    assert.deepEqual(events.openErrors, ["auth_failed"]);
    assert.equal(events.closes[0].openError, "auth_failed");
    assert.equal(textSent(sock).length, 1);
    assert.equal(isTokenReconnectable(events.closes[0], true), false);
});

test("忽略可忽略扩展帧：不刷新心跳、不增加游标、不算流控", () => {
    const { session, sock } = makeHarness();
    sock.openIt();
    sock.pushBinary(readyFrame());
    const before = session.renderedOffset;
    sock.pushBinary(encodeFrame(0x99, new Uint8Array(100)));
    assert.equal(session.renderedOffset, before);
    assert.equal(session.protocolFailed, false);
});
