// WebSSH 协议 v2 纯编解码层（无 DOM、无全局状态，可在浏览器与 Node 测试中直接运行）。
// 规范要点：
//   - 固定头 8 字节，全部多字节整数大端序，一条 WS 消息恰好一帧
//   - Open 为唯一一条文本 JSON；其余终端消息均为二进制帧
//   - replay_offset / replay_size / output_offset 使用 uint64（BigInt 精确保留）

export const VERSION = 2;
export const CAPS = 3; // 0x1 resume | 0x2 ext_tlv；绝不设置 0x4 multiplex
export const DEFAULT_WINDOW = 262144;
export const MAX_WINDOW = 16777216;
export const MAX_DATA = 65536;
export const MAX_EXT = 4096;
export const MAX_FRAME = 69640;
export const MAX_OPEN_BYTES = 8192;
export const MAX_TOTP_BYTES = 16;
export const API_ROOT = "/api/v1/";
const MAX_OFFSET = 0xffffffffffffffffn;

export const TYPE = Object.freeze({
    DATA: 0x01,
    RESIZE: 0x02,
    CLOSE: 0x03,
    READY: 0x04,
    CREDIT: 0x05,
    PING: 0x06,
    PONG: 0x07,
});

export const CLOSE_REASON = Object.freeze({
    transport_error: 0,
    user_terminate: 1,
    start_failed: 2,
    shell_exit: 3,
    protocol_error: 4,
});

export const OPEN_ERRORS = Object.freeze([
    "unavailable",
    "unsupported_version",
    "unsupported_mode",
    "invalid_request",
    "auth_failed",
    "locked",
    "limit_reached",
]);

const FIXED_LENGTHS = { 2: 4, 3: 1, 4: 121, 5: 4, 6: 0, 7: 0 };
const encoder = new TextEncoder();

export class ProtocolError extends Error {
    constructor(message) {
        super(message);
        this.name = "ProtocolError";
    }
}

function toBytes(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) {
        return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    throw new ProtocolError("Binary frame must be an ArrayBuffer or Uint8Array");
}

export function utf8Length(text) {
    return encoder.encode(text).byteLength;
}

export function encodeFrame(type, body = new Uint8Array()) {
    const bytes = body instanceof Uint8Array ? body : toBytes(body);
    const out = new Uint8Array(8 + bytes.byteLength);
    const view = new DataView(out.buffer);
    view.setUint8(0, VERSION);
    view.setUint8(1, type);
    view.setUint16(6, 0, false); // ext_len = 0（flags / reserved / stream_id 同为 0）
    out.set(bytes, 8);
    return out;
}

/** 解码并严格校验一帧；返回 { type, body, ignorable }。 */
export function decodeFrame(buffer) {
    const raw = toBytes(buffer);
    if (raw.byteLength < 8 || raw.byteLength > MAX_FRAME) {
        throw new ProtocolError("Invalid frame size");
    }
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    if (
        view.getUint8(0) !== VERSION ||
        (view.getUint8(2) & 0x0f) !== 0 ||
        view.getUint8(3) !== 0 ||
        view.getUint16(4, false) !== 0
    ) {
        throw new ProtocolError("Invalid frame header");
    }
    const extLen = view.getUint16(6, false);
    const bodyStart = 8 + extLen;
    if (extLen > MAX_EXT || bodyStart > raw.byteLength) {
        throw new ProtocolError("Invalid extension length");
    }
    for (let pos = 8; pos < bodyStart; ) {
        if (bodyStart - pos < 4) throw new ProtocolError("Truncated TLV header");
        const tag = view.getUint16(pos, false);
        const len = view.getUint16(pos + 2, false);
        pos += 4;
        if (len > bodyStart - pos) throw new ProtocolError("Truncated TLV value");
        if ((tag & 0x8000) !== 0) throw new ProtocolError("Unsupported critical TLV");
        pos += len;
    }
    const type = view.getUint8(1);
    const body = raw.subarray(bodyStart);
    const ignorable = (type & 0x80) !== 0;
    if (type === TYPE.DATA || ignorable) {
        if (body.byteLength > MAX_DATA) throw new ProtocolError("Oversized payload");
    } else if (FIXED_LENGTHS[type] === undefined || FIXED_LENGTHS[type] !== body.byteLength) {
        throw new ProtocolError("Unsupported type or invalid payload size");
    }
    return { type, body, ignorable };
}

/** 回放与实时输出的末端都必须能用下一次 Open 的 output_offset 表示。 */
export function advanceOffset(offset, size) {
    const next = offset + BigInt(size);
    if (next > MAX_OFFSET) throw new ProtocolError("Output offset overflow");
    return next;
}

export function parseReady(body) {
    if (body.byteLength !== 121) throw new ProtocolError("Invalid Ready body size");
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    const flags = view.getUint8(0);
    const initialWindow = view.getUint32(5, false);
    if ((flags & 0x0e) !== 0 || initialWindow < 1 || initialWindow > MAX_WINDOW) {
        throw new ProtocolError("Invalid Ready flags or window");
    }
    const ascii = (start, end) => {
        let s = "";
        for (let i = start; i < end; i++) s += String.fromCharCode(body[i]);
        return s;
    };
    const sessionId = ascii(9, 41);
    const resumeToken = ascii(41, 105);
    if (!/^[0-9a-f]{32}$/.test(sessionId) || !/^[0-9a-f]{64}$/.test(resumeToken)) {
        throw new ProtocolError("Invalid credentials in Ready");
    }
    const replayOffset = view.getBigUint64(105, false);
    const replaySize = view.getBigUint64(113, false);
    advanceOffset(replayOffset, replaySize);
    return {
        reattached: (flags & 0x01) !== 0,
        caps: view.getUint32(1, false),
        initialWindow,
        sessionId,
        resumeToken,
        replayOffset,
        replaySize,
    };
}

export function encodeData(bytes) {
    const body = bytes instanceof Uint8Array ? bytes : encoder.encode(String(bytes));
    if (body.byteLength > MAX_DATA) throw new ProtocolError("DATA chunk exceeds 65536 bytes");
    return encodeFrame(TYPE.DATA, body);
}

export function encodeResize(cols, rows) {
    if (
        !Number.isInteger(cols) ||
        !Number.isInteger(rows) ||
        cols < 1 ||
        cols > 1000 ||
        rows < 1 ||
        rows > 1000
    ) {
        throw new ProtocolError("Invalid terminal dimensions");
    }
    const body = new Uint8Array(4);
    const view = new DataView(body.buffer);
    view.setUint16(0, cols, false);
    view.setUint16(2, rows, false);
    return encodeFrame(TYPE.RESIZE, body);
}

export function encodeClose(reason) {
    if (!Number.isInteger(reason) || reason < 0 || reason > 4) {
        throw new ProtocolError("Invalid CLOSE reason");
    }
    return encodeFrame(TYPE.CLOSE, new Uint8Array([reason]));
}

export function encodeCredit(delta) {
    if (!Number.isInteger(delta) || delta < 1 || delta > MAX_WINDOW) {
        throw new ProtocolError("Invalid credit delta");
    }
    const body = new Uint8Array(4);
    new DataView(body.buffer).setUint32(0, delta, false);
    return encodeFrame(TYPE.CREDIT, body);
}

export const encodePing = () => encodeFrame(TYPE.PING);
export const encodePong = () => encodeFrame(TYPE.PONG);

function checkDims(cols, rows) {
    if (
        !Number.isInteger(cols) ||
        !Number.isInteger(rows) ||
        cols < 1 ||
        cols > 1000 ||
        rows < 1 ||
        rows > 1000
    ) {
        throw new ProtocolError("cols/rows must be integers in 1..1000");
    }
}

function checkWindow(initialWindow) {
    if (!Number.isInteger(initialWindow) || initialWindow < 1 || initialWindow > MAX_WINDOW) {
        throw new ProtocolError("initial_window must be an integer in 1..16777216");
    }
}

function toBigUint64(value) {
    if (value === "" || value === null || value === undefined) {
        throw new ProtocolError("Missing output_offset");
    }
    // 不安全的 Number 已经丢失精度，不能“先失真再转 BigInt”。
    if (typeof value === "number" && !Number.isSafeInteger(value)) {
        throw new ProtocolError("output_offset number is not a safe integer");
    }
    let n;
    try {
        n = BigInt(value);
    } catch {
        throw new ProtocolError("Invalid output_offset");
    }
    if (n < 0n || n > MAX_OFFSET) throw new ProtocolError("output_offset out of range");
    return n;
}

function finalizeOpen(obj, extraRawField = "") {
    const json = JSON.stringify(obj);
    const text = extraRawField ? json.slice(0, -1) + "," + extraRawField + "}" : json;
    if (utf8Length(text) > MAX_OPEN_BYTES) throw new ProtocolError("Open message exceeds 8192 bytes");
    return text;
}

/** 3.1 新建终端：mode="new"，非空 totp，不带 session_id / resume_token，output_offset 省略。 */
export function buildNewOpen({ totp, cols, rows, initialWindow = DEFAULT_WINDOW }) {
    if (typeof totp !== "string" || !totp || utf8Length(totp) > MAX_TOTP_BYTES) {
        throw new ProtocolError("totp must be a non-empty string of at most 16 UTF-8 bytes");
    }
    checkDims(cols, rows);
    checkWindow(initialWindow);
    return finalizeOpen({
        version: VERSION,
        caps: CAPS,
        mode: "new",
        totp,
        initial_window: initialWindow,
        cols,
        rows,
    });
}

/** 3.2 用恢复令牌接管（resume_token 非空，totp 省略）。 */
export function buildTokenAttachOpen({
    sessionId,
    resumeToken,
    outputOffset = 0n,
    cols,
    rows,
    initialWindow = DEFAULT_WINDOW,
}) {
    if (typeof sessionId !== "string" || !/^[0-9a-f]{32}$/.test(sessionId)) {
        throw new ProtocolError("session_id must be 32 lowercase hex characters");
    }
    if (typeof resumeToken !== "string" || !/^[0-9a-f]{64}$/.test(resumeToken)) {
        throw new ProtocolError("resume_token must be 64 lowercase hex characters");
    }
    checkDims(cols, rows);
    checkWindow(initialWindow);
    const offset = toBigUint64(outputOffset);
    return finalizeOpen(
        {
            version: VERSION,
            caps: CAPS,
            mode: "attach",
            session_id: sessionId,
            resume_token: resumeToken,
            initial_window: initialWindow,
            cols,
            rows,
        },
        '"output_offset":' + offset.toString(),
    );
}

/** 3.3 用新 TOTP 接管既有 session_id（totp 非空，resume_token 省略）。 */
export function buildTotpAttachOpen({
    sessionId,
    totp,
    outputOffset = 0n,
    cols,
    rows,
    initialWindow = DEFAULT_WINDOW,
}) {
    if (typeof sessionId !== "string" || !/^[0-9a-f]{32}$/.test(sessionId)) {
        throw new ProtocolError("session_id must be 32 lowercase hex characters");
    }
    if (typeof totp !== "string" || !totp || utf8Length(totp) > MAX_TOTP_BYTES) {
        throw new ProtocolError("totp must be non-empty and at most 16 UTF-8 bytes");
    }
    checkDims(cols, rows);
    checkWindow(initialWindow);
    const offset = toBigUint64(outputOffset);
    return finalizeOpen(
        {
            version: VERSION,
            caps: CAPS,
            mode: "attach",
            session_id: sessionId,
            totp,
            initial_window: initialWindow,
            cols,
            rows,
        },
        '"output_offset":' + offset.toString(),
    );
}

/** 解析升级后的文本拒绝消息 {"error": "..."}。 */
export function parseOpenError(text) {
    try {
        const value = JSON.parse(text);
        if (value && typeof value === "object" && typeof value.error === "string") {
            return OPEN_ERRORS.includes(value.error) ? value.error : "unknown";
        }
    } catch {
        /* 非 JSON 文本 */
    }
    return "unknown";
}

/**
 * /api/v1/nodes/{node_id}/ssh —— 原始 nodeId 只 encodeURIComponent 一次。
 * 不携带任何查询参数或子协议。
 */
export function buildSshUrl(nodeId, base = globalThis.location?.href) {
    if (typeof nodeId !== "string" || !nodeId) throw new ProtocolError("nodeId must be non-empty");
    const url = new URL(`${API_ROOT}nodes/${encodeURIComponent(nodeId)}/ssh`, base);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return url;
}
