// 一条 WebSocket 的协议生命周期：阶段校验、双向流控、心跳、超时与输入队列。
// 一个实例只对应一次连接：不重连、不持久化、不碰 DOM。跨连接的策略在 session.js。

import {
    CLOSE_REASON,
    MAX_DATA,
    MAX_WINDOW,
    ProtocolError,
    TYPE,
    decodeFrame,
    encodeClose,
    encodeCredit,
    encodeData,
    encodePing,
    encodePong,
    encodeResize,
    parseOpenError,
    parseReady,
} from "./protocol.js";

export const LIMITS = Object.freeze({
    connectTimeoutMs: 10_000,
    readyTimeoutMs: 15_000,
    heartbeatMs: 15_000,
    idleTimeoutMs: 45_000,
    wakeGraceMs: 1_000,
    creditDelayMs: 50,
    pumpDelayMs: 50,
    maxQueuedInput: 1 << 20,
    maxBuffered: 1 << 20,
});

/** 计时器可注入，便于用确定性时钟测试。 */
export const SYSTEM_TIMERS = Object.freeze({
    now: () => Date.now(),
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id),
});

/**
 * @param {object} options
 * @param {string|URL} options.url
 * @param {string} options.openText       唯一一条 Open 文本
 * @param {number} options.initialWindow  Open 中公告的接收窗口
 * @param {object} options.handlers
 *   onReady(ready) / onData(bytes, consumed) / onInteractive() / onEnd(result)
 *   onEnd 最多一次；本地 stop() / terminate() 不会触发它。
 */
export function createConnection({
    url,
    openText,
    initialWindow,
    handlers,
    socketFactory = (target) => new WebSocket(target),
    timers = SYSTEM_TIMERS,
    limits = {},
}) {
    const cfg = { ...LIMITS, ...limits };
    let phase = "idle"; // idle | connecting | awaiting_ready | replaying | interactive | closed
    let ws = null;
    let appReason = null;
    let pingSentAt = null;

    // 接收方向：recvWindow + unconsumed + pendingCredit === initialWindow
    let recvWindow = initialWindow;
    let unconsumed = 0;
    let pendingCredit = 0;
    let replayToReceive = 0n;
    let replayToConsume = 0;

    // 发送方向
    let sendCredit = 0;
    let inputQueue = [];
    let queuedBytes = 0;

    const timer = { open: null, heartbeat: null, credit: null, pump: null };

    function arm(name, ms, fn) {
        disarm(name);
        timer[name] = timers.setTimeout(() => {
            timer[name] = null;
            fn();
        }, ms);
    }

    function disarm(name) {
        if (timer[name] !== null) timers.clearTimeout(timer[name]);
        timer[name] = null;
    }

    const ready = () => phase === "replaying" || phase === "interactive";

    function trySend(data) {
        if (!ws || ws.readyState !== 1) return false;
        try {
            ws.send(data);
            return true;
        } catch {
            return false;
        }
    }

    /** 撤销本连接：解除监听与计时器、丢弃未发输入。幂等。 */
    function stop() {
        if (phase === "closed") return;
        phase = "closed";
        Object.keys(timer).forEach(disarm);
        inputQueue = [];
        queuedBytes = 0;
        const socket = ws;
        ws = null;
        if (!socket) return;
        socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
        try {
            socket.close(1000);
        } catch {
            /* 已关闭 */
        }
    }

    function end(result) {
        if (phase === "closed") return;
        const wasReady = ready();
        stop();
        handlers.onEnd({ appReason, openError: null, wasReady, ...result });
    }

    function protocolFailure(message) {
        if (ready()) trySend(encodeClose(CLOSE_REASON.protocol_error));
        end({ kind: "protocol", message });
    }

    // ---------- 接收流控 ----------
    function flushCredit() {
        disarm("credit");
        if (!ready() || pendingCredit === 0) return;
        const delta = pendingCredit;
        // 只有 send 正常返回后才提交账目，失败按传输错误停机。
        if (!trySend(encodeCredit(delta))) return end({ kind: "transport", code: 1006 });
        pendingCredit -= delta;
        recvWindow += delta;
    }

    function maybeInteractive() {
        if (phase !== "replaying" || replayToReceive !== 0n || replayToConsume !== 0) return;
        phase = "interactive";
        handlers.onInteractive();
    }

    function onData(body) {
        const size = body.byteLength;
        if (size === 0) return;
        if (size > recvWindow) throw new ProtocolError("Peer exceeded output window");
        recvWindow -= size;
        unconsumed += size;
        const replay = replayToReceive < BigInt(size) ? Number(replayToReceive) : size;
        replayToReceive -= BigInt(replay);
        replayToConsume += replay;
        let settled = false;
        handlers.onData(body.slice(), () => {
            if (settled) return;
            settled = true;
            if (!ready()) return; // 旧连接：不得返还额度、解锁或发帧
            unconsumed -= size;
            pendingCredit += size;
            replayToConsume -= replay;
            if (pendingCredit >= initialWindow / 4) flushCredit();
            else if (timer.credit === null) arm("credit", cfg.creditDelayMs, flushCredit);
            maybeInteractive();
        });
    }

    // ---------- 发送方向 ----------
    function pump() {
        disarm("pump");
        while (phase === "interactive" && inputQueue.length && sendCredit > 0) {
            if ((ws?.bufferedAmount ?? 0) >= cfg.maxBuffered) {
                arm("pump", cfg.pumpDelayMs, pump);
                return;
            }
            const head = inputQueue[0];
            const size = Math.min(head.byteLength, sendCredit, MAX_DATA);
            if (!trySend(encodeData(head.subarray(0, size)))) {
                return end({ kind: "transport", code: 1006 });
            }
            sendCredit -= size;
            queuedBytes -= size;
            if (size === head.byteLength) inputQueue.shift();
            else inputQueue[0] = head.subarray(size);
        }
    }

    // ---------- 心跳 ----------
    function heartbeat() {
        if (!ready()) return;
        const now = timers.now();
        // 从实际发出探测时开始计时。后台延迟触发不能充当对端的响应。
        if (pingSentAt === null) {
            if (!trySend(encodePing())) return end({ kind: "transport", code: 1006 });
            pingSentAt = now;
        } else if (now - pingSentAt >= cfg.idleTimeoutMs + cfg.heartbeatMs) {
            // 超时检查迟到至少一个心跳周期。仅给已排队的消息一次处理机会。
            return arm("heartbeat", cfg.wakeGraceMs, () => {
                if (pingSentAt !== null) return end({ kind: "timeout" });
                arm("heartbeat", cfg.heartbeatMs, heartbeat);
            });
        } else if (now - pingSentAt >= cfg.idleTimeoutMs) {
            return end({ kind: "timeout" });
        }
        arm("heartbeat", cfg.heartbeatMs, heartbeat);
    }

    function onReady(body) {
        const info = parseReady(body);
        disarm("open");
        phase = "replaying";
        sendCredit = info.initialWindow;
        replayToReceive = info.replaySize;
        arm("heartbeat", cfg.heartbeatMs, heartbeat);
        handlers.onReady(info);
        maybeInteractive(); // replay_size = 0 时立即可交互
    }

    function onBinary(buffer) {
        const { type, body, ignorable } = decodeFrame(buffer);
        if (ignorable) return; // 可忽略扩展：不刷新活性、不计游标与额度

        if (type === TYPE.CLOSE) {
            const reason = body[0];
            if (reason > CLOSE_REASON.protocol_error) throw new ProtocolError("Unknown CLOSE reason");
            appReason = reason;
            return end({ kind: "app_close" });
        }
        // Ready 前只接受 CLOSE 与 Ready。
        if (phase === "awaiting_ready") {
            if (type !== TYPE.READY) throw new ProtocolError("Frame not allowed before READY");
            return onReady(body);
        }
        if (!ready()) throw new ProtocolError("Binary frame before Open");

        pingSentAt = null;
        switch (type) {
            case TYPE.DATA:
                return onData(body);
            case TYPE.PING:
                if (!trySend(encodePong())) return end({ kind: "transport", code: 1006 });
                return;
            case TYPE.PONG:
                return;
            case TYPE.CREDIT: {
                const delta = new DataView(body.buffer, body.byteOffset, 4).getUint32(0);
                if (delta < 1 || sendCredit + delta > MAX_WINDOW) {
                    throw new ProtocolError("Invalid CREDIT");
                }
                sendCredit += delta;
                return pump();
            }
            default:
                throw new ProtocolError("Unexpected frame after READY");
        }
    }

    function onMessage(data) {
        try {
            if (typeof data !== "string") return onBinary(data);
            if (phase !== "awaiting_ready") throw new ProtocolError("Unexpected text message");
            end({ kind: "open_error", openError: parseOpenError(data) });
        } catch (err) {
            if (err instanceof ProtocolError) return protocolFailure(err.message);
            // 本地适配器异常不应向对端发送 CLOSE(protocol_error)。
            console.error(err);
            end({ kind: "local" });
        }
    }

    function start() {
        if (phase !== "idle") return;
        phase = "connecting";
        try {
            ws = socketFactory(url);
        } catch {
            return end({ kind: "transport", code: 1006 });
        }
        const socket = ws;
        socket.binaryType = "arraybuffer";
        arm("open", cfg.connectTimeoutMs, () => end({ kind: "timeout" }));
        socket.onopen = () => {
            if (ws !== socket) return;
            phase = "awaiting_ready";
            arm("open", cfg.readyTimeoutMs, () => end({ kind: "timeout" }));
            if (!trySend(openText)) end({ kind: "transport", code: 1006 });
            openText = ""; // 尽快丢弃含凭据的文本
        };
        socket.onmessage = (event) => {
            if (ws === socket) onMessage(event.data);
        };
        socket.onerror = () => {};
        socket.onclose = (event) => {
            if (ws === socket) end({ kind: "transport", code: event?.code ?? 1006 });
        };
    }

    return {
        start,
        stop,
        get phase() {
            return phase;
        },
        /** 整段接受或整段拒绝；非交互阶段的输入直接丢弃，绝不缓存补发。 */
        sendInput(bytes) {
            if (phase !== "interactive") return "locked";
            if (queuedBytes + bytes.byteLength > cfg.maxQueuedInput) return "overflow";
            inputQueue.push(bytes.slice());
            queuedBytes += bytes.byteLength;
            pump();
            return "accepted";
        },
        resize(cols, rows) {
            return ready() && trySend(encodeResize(cols, rows));
        },
        /** 结束远端终端。只有 CLOSE(1) 确实交给 socket 后才返回 true。 */
        terminate() {
            if (!ready() || !trySend(encodeClose(CLOSE_REASON.user_terminate))) return false;
            stop();
            return true;
        },
    };
}
