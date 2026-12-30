import test from "node:test";
import assert from "node:assert/strict";
import {
    TYPE,
    CAPS,
    CLOSE_REASON,
    ProtocolError,
    encodeFrame,
    decodeFrame,
    parseReady,
    encodeData,
    encodeResize,
    encodeClose,
    encodeCredit,
    encodePing,
    encodePong,
    buildNewOpen,
    buildTokenAttachOpen,
    buildTotpAttachOpen,
    buildSshUrl,
    parseOpenError,
} from "../web/js/ssh/protocol.js";

const hex32 = "a".repeat(32);
const hex64 = "b".repeat(64);

function makeReadyBody(overrides = {}) {
    const body = new Uint8Array(121);
    const view = new DataView(body.buffer);
    const {
        flags = 0,
        caps = 3,
        initialWindow = 262144,
        sessionId = hex32,
        resumeToken = hex64,
        replayOffset = 4096n,
        replaySize = 128n,
    } = overrides;
    body[0] = flags;
    view.setUint32(1, caps, false);
    view.setUint32(5, initialWindow, false);
    for (let i = 0; i < 32; i++) body[9 + i] = sessionId.charCodeAt(i);
    for (let i = 0; i < 64; i++) body[41 + i] = resumeToken.charCodeAt(i);
    view.setBigUint64(105, replayOffset, false);
    view.setBigUint64(113, replaySize, false);
    return body;
}

test("帧封装大端序与固定头字段", () => {
    const f = encodeData(new Uint8Array([0x41, 0x42]));
    assert.equal(f.length, 10);
    assert.deepEqual([...f], [2, 1, 0, 0, 0, 0, 0, 0, 0x41, 0x42]);
    const d = decodeFrame(f.buffer);
    assert.equal(d.type, TYPE.DATA);
    assert.equal(d.ignorable, false);
    assert.deepEqual([...d.body], [0x41, 0x42]);
    assert.equal(encodePing().length, 8);
    assert.equal(encodePong()[1], TYPE.PONG);
});

test("帧头与最小大小严格校验", () => {
    const bad = (u8) => assert.throws(() => decodeFrame(u8), ProtocolError);
    bad(new Uint8Array(7));
    bad(new Uint8Array([1, 1, 0, 0, 0, 0, 0, 0])); // version != 2
    bad(new Uint8Array([2, 1, 1, 0, 0, 0, 0, 0])); // flags 低四位非 0
});

test("flags 高四位允许忽略，但低四位必须拒绝", () => {
    assert.throws(() => decodeFrame(new Uint8Array([2, 1, 0x01, 0, 0, 0, 0, 0])), ProtocolError);
    const ok = encodePing();
    ok[2] = 0xa0;
    const decoded = decodeFrame(ok);
    assert.equal(decoded.type, TYPE.PING);

    for (const patch of [
        (u) => (u[3] = 1), // reserved
        (u) => (u[5] = 1), // stream_id != 0
    ]) {
        const u = encodePing();
        patch(u);
        assert.throws(() => decodeFrame(u), ProtocolError);
    }
});

test("TLV 扩展：非 critical 跳过、critical 拒绝、截断拒绝", () => {
    // 一个非 critical TLV: tag=0x0001, len=2, val=[7,8]，随后 CLOSE body [3]
    const body = new Uint8Array([3]);
    const ext = new Uint8Array([0, 1, 0, 2, 7, 8]);
    const frame = new Uint8Array(8 + ext.length + body.length);
    frame[0] = 2;
    frame[1] = TYPE.CLOSE;
    new DataView(frame.buffer).setUint16(6, ext.length, false);
    frame.set(ext, 8);
    frame.set(body, 8 + ext.length);
    const decoded = decodeFrame(frame);
    assert.equal(decoded.type, TYPE.CLOSE);
    assert.deepEqual([...decoded.body], [3]);

    const crit = frame.slice();
    crit[8] = 0x80; // tag = 0x8001 critical
    assert.throws(() => decodeFrame(crit), ProtocolError);

    const trunc = new Uint8Array([2, 7, 0, 0, 0, 0, 0, 3, 0, 1, 0]); // ext_len=3 不足 TLV 头
    assert.throws(() => decodeFrame(trunc), ProtocolError);

    const overflow = new Uint8Array(8 + 4);
    overflow[0] = 2;
    overflow[1] = TYPE.PING;
    new DataView(overflow.buffer).setUint16(6, 4, false);
    overflow[8 + 2] = 0;
    overflow[8 + 3] = 9; // len=9 超出 ext 区
    assert.throws(() => decodeFrame(overflow), ProtocolError);
});

test("各类型 body 长度与未知类型规则", () => {
    assert.throws(() => decodeFrame(encodeFrame(TYPE.CLOSE, new Uint8Array([1, 2]))), ProtocolError);
    assert.throws(() => decodeFrame(encodeFrame(TYPE.RESIZE, new Uint8Array(3))), ProtocolError);
    assert.throws(() => decodeFrame(encodeFrame(0x08, new Uint8Array(2))), ProtocolError); // 非 0x80 未知类型拒绝
    const ign = decodeFrame(encodeFrame(0x99, new Uint8Array(100)));
    assert.equal(ign.ignorable, true);
    assert.equal(ign.body.length, 100);
    assert.throws(() => decodeFrame(encodeFrame(0x90, new Uint8Array(65537))), ProtocolError);
    // RESIZE 编码示例：120 x 36 -> 00 78 00 24
    const r = encodeResize(120, 36);
    assert.deepEqual([...r], [2, 2, 0, 0, 0, 0, 0, 0, 0, 0x78, 0, 0x24]);
    assert.throws(() => encodeResize(0, 36), ProtocolError);
    assert.throws(() => encodeResize(1001, 10), ProtocolError);
    assert.deepEqual([...encodeClose(CLOSE_REASON.user_terminate)], [2, 3, 0, 0, 0, 0, 0, 0, 1]);
    assert.throws(() => encodeClose(5), ProtocolError);
    const c = decodeFrame(encodeCredit(65536));
    assert.equal(c.type, TYPE.CREDIT);
    assert.equal(new DataView(c.body.buffer, c.body.byteOffset).getUint32(0, false), 65536);
    assert.throws(() => encodeCredit(0), ProtocolError);
});

test("CREDIT / READY 字段值与 64 位精度", () => {
    const bigOffset = 0xffffffffffffffffn - 5n;
    const ready = parseReady(makeReadyBody({ replayOffset: bigOffset, replaySize: 5n, flags: 0x11 }));
    assert.equal(ready.replayOffset, bigOffset); // 超过 2^53 不丢精度
    assert.equal(ready.replaySize, 5n);
    assert.throws(() => parseReady(makeReadyBody({ replayOffset: bigOffset, replaySize: 6n })), ProtocolError);
    assert.equal(ready.reattached, true); // 0x10 高位未知 flags 忽略
    assert.equal(ready.caps, 3);

    assert.throws(() => parseReady(makeReadyBody({ flags: 2 })), ProtocolError);
    assert.throws(() => parseReady(makeReadyBody({ flags: 4 })), ProtocolError);
    assert.throws(() => parseReady(makeReadyBody({ flags: 8 })), ProtocolError);
    assert.throws(() => parseReady(makeReadyBody({ initialWindow: 0 })), ProtocolError);
    assert.throws(() => parseReady(makeReadyBody({ initialWindow: 16777217 })), ProtocolError);
    assert.throws(() => parseReady(makeReadyBody({ sessionId: "A".repeat(32) })), ProtocolError);
    assert.throws(() => parseReady(makeReadyBody({ resumeToken: "xyz" })), ProtocolError);
    assert.throws(() => parseReady(new Uint8Array(120)), ProtocolError);
});

test("Open 三种形态字段严格符合文档", () => {
    const o1 = JSON.parse(buildNewOpen({ totp: "012345", cols: 120, rows: 36 }));
    assert.deepEqual(o1, {
        version: 2,
        caps: CAPS,
        mode: "new",
        totp: "012345",
        initial_window: 262144,
        cols: 120,
        rows: 36,
    });
    assert.equal("session_id" in o1, false);
    assert.equal("resume_token" in o1, false);
    assert.equal("output_offset" in o1, false);

    const o2Text = buildTokenAttachOpen({
        sessionId: hex32,
        resumeToken: hex64,
        outputOffset: 4096n,
        cols: 80,
        rows: 24,
    });
    const o2 = JSON.parse(o2Text);
    assert.equal(o2.mode, "attach");
    assert.equal(o2.resume_token, hex64);
    assert.equal(o2.session_id, hex32);
    assert.equal(o2.totp, undefined);
    assert.equal(o2.output_offset, 4096);

    const o3 = JSON.parse(
        buildTotpAttachOpen({ sessionId: hex32, totp: "009876", outputOffset: 42n, cols: 80, rows: 24 }),
    );
    assert.equal(o3.totp, "009876"); // 保留前导零字符串
    assert.equal(o3.resume_token, undefined); // 省略 resume_token
    assert.equal(o3.session_id, hex32);
});

test("超大 output_offset 精确保留为未加引号 JSON 整数", () => {
    const huge = 9007199254740993123n; // 远大于 Number.MAX_SAFE_INTEGER
    const text = buildTokenAttachOpen({
        sessionId: hex32,
        resumeToken: hex64,
        outputOffset: huge,
        cols: 80,
        rows: 24,
    });
    assert.match(text, /"output_offset":9007199254740993123}/);
    assert.doesNotMatch(text, /"output_offset":"9007/);
    assert.throws(() => buildTokenAttachOpen({ sessionId: hex32, resumeToken: hex64, outputOffset: -1, cols: 80, rows: 24 }));
});

test("node_id 只编码一次，URL 使用 ws/wss 且不带 query", () => {
    assert.equal(
        buildSshUrl("a/b", "https://example.test/x").href,
        "wss://example.test/api/v1/nodes/a%2Fb/ssh",
    );
    assert.equal(
        buildSshUrl("a%2Fb", "http://example.test/").href,
        "ws://example.test/api/v1/nodes/a%252Fb/ssh",
    );
    assert.equal(
        buildSshUrl("tokyo-relay/a", "https://example.test/panel/").pathname,
        "/api/v1/nodes/tokyo-relay%2Fa/ssh",
    );
});

test("Open 文本拒绝解析", () => {
    assert.equal(parseOpenError('{"error":"auth_failed"}'), "auth_failed");
    assert.equal(parseOpenError('{"error":"locked"}'), "locked");
    assert.equal(parseOpenError('{"code":"unauthorized"}'), "unknown");
    assert.equal(parseOpenError("not json"), "unknown");
});
