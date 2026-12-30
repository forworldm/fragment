// 测试服务器端独立二进制编解码实现（直接依据协议文档编写，不 import 前端 protocol.js，
// 避免客户端/测试端共用同一 bug 造成假阳性）。
import crypto from "node:crypto";

export const T = { DATA: 1, RESIZE: 2, CLOSE: 3, READY: 4, CREDIT: 5, PING: 6, PONG: 7 };

export function frame(type, body = Buffer.alloc(0)) {
    const head = Buffer.alloc(8);
    head[0] = 2;
    head[1] = type;
    return Buffer.concat([head, Buffer.from(body)]);
}

export function dataFrame(bytes) {
    const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (b.length > 65536) throw new Error("DATA > 65536");
    return frame(T.DATA, b);
}

export function closeFrame(reason) {
    return frame(T.CLOSE, Buffer.from([reason]));
}

export function creditFrame(delta) {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(delta, 0);
    return frame(T.CREDIT, b);
}

export function encodeReady({
    reattached,
    caps = 3,
    initialWindow = 262144,
    sessionId,
    resumeToken,
    replayOffset,
    replaySize,
}) {
    const body = Buffer.alloc(121);
    body[0] = reattached ? 1 : 0;
    body.writeUInt32BE(caps, 1);
    body.writeUInt32BE(initialWindow, 5);
    body.write(sessionId, 9, 32, "ascii");
    body.write(resumeToken, 41, 64, "ascii");
    body.writeBigUInt64BE(BigInt(replayOffset), 105);
    body.writeBigUInt64BE(BigInt(replaySize), 113);
    return frame(T.READY, body);
}

export function decodeClientFrame(data) {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (raw.length < 8 || raw.length > 69640) throw new Error("bad frame size");
    if (raw[0] !== 2 || (raw[2] & 0x0f) !== 0 || raw[3] !== 0 || raw.readUInt16BE(4) !== 0) {
        throw new Error("bad header");
    }
    const extLen = raw.readUInt16BE(6);
    const start = 8 + extLen;
    if (extLen > 4096 || start > raw.length) throw new Error("bad ext_len");
    for (let pos = 8; pos < start; ) {
        if (start - pos < 4) throw new Error("bad tlv");
        const tag = raw.readUInt16BE(pos);
        const len = raw.readUInt16BE(pos + 2);
        pos += 4 + len;
        if ((tag & 0x8000) !== 0 || pos > start) throw new Error("unsupported tlv");
    }
    const type = raw[1];
    const body = raw.subarray(start);
    const fixed = { 2: 4, 3: 1, 4: 121, 5: 4, 6: 0, 7: 0 };
    if (type === 1) {
        if (body.length > 65536) throw new Error("big data");
    } else if (fixed[type] !== undefined) {
        if (fixed[type] !== body.length) throw new Error("bad fixed length");
    } else {
        throw new Error("unknown type from client");
    }
    return { type, body };
}

export const newToken = () => crypto.randomBytes(32).toString("hex");
export const newSessionId = () => crypto.randomBytes(16).toString("hex");
