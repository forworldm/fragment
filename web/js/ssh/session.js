// 单个 WebSocket 连接的 WebSSH v2 会话状态机（只管一条连接，不负责重连调度）。
// 重连策略由上层多标签控制器负责；这样职责单一、可用 fake WebSocket 做纯单元测试。
//
// 硬性保证：
//   1. open 后立即且仅发送一次 Open 文本；Ready 之前绝不发送任何二进制帧。
//   2. Ready 后先消费 replay_size 字节并等待写入回调全部完成，才开放输入；
//      恢复期输入直接丢弃（不缓存、不补发）。
//   3. 双向 DATA 流控独立记账，字节消费后才返还 CREDIT；心跳 PONG 不受窗口/输入锁影响。
//   4. 应用层 CLOSE 原因保留，不被后续 WebSocket close 事件覆盖；CLOSE(1) 只在明确结束时发送。

import {
    MAX_DATA,
    MAX_WINDOW,
    TYPE,
    CLOSE_REASON,
    ProtocolError,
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

export const PHASE = Object.freeze({
    WAITING: "waiting",
    REPLAYING: "replaying",
    READY: "ready",
    CLOSED: "closed",
});

export function createSession(options) {
    return new SshSession(options);
}

export class SshSession {
    constructor({
        url,
        openText,
        WebSocketClass = globalThis.WebSocket,
        onOutput = (bytes, done) => done(),
        onState = () => {},
        onReady = () => {},
        onInteractive = () => {},
        onOpenError = () => {},
        onClose = () => {},
        onProtocolError = () => {},
        readyTimeoutMs = 15000,
        heartbeat = true,
        heartbeatIntervalMs = 15000,
        heartbeatTimeoutMs = 40000,
    }) {
        if (typeof openText !== "string") throw new Error("openText is required");
        this.url = url;
        this.openText = openText;
        this.WebSocketClass = WebSocketClass;
        this.cb = { onOutput, onState, onReady, onInteractive, onOpenError, onClose, onProtocolError };
        this.readyTimeoutMs = readyTimeoutMs;
        this.heartbeatEnabled = heartbeat;
        this.heartbeatIntervalMs = heartbeatIntervalMs;
        this.heartbeatTimeoutMs = heartbeatTimeoutMs;

        this.phase = PHASE.WAITING;
        this.ws = null;
        this.receivedReady = false;
        this.interactiveNotified = false;
        this.closeNotified = false;
        this.localClose = false;
        this.terminatedByUser = false;
        this.openErrorCode = null;
        this.appCloseReason = null;
        this.protocolFailed = false;

        this.sendCredit = 0;
        this.recvCreditLimit = this.initialWindowSent;
        this.recvCredit = this.recvCreditLimit;
        this.replayRemaining = 0n;
        this.replayPendingWrite = 0;
        this.renderedOffset = 0n;
        this.rxQueue = [];
        this.delivering = false;
        this.inputQueue = [];
        this.queuedInputBytes = 0;

        this.readyTimer = null;
        this.heartbeatTimer = null;
        this.flushTimer = null;
        this.lastInboundAt = 0;
    }

    get initialWindowSent() {
        const m = /"initial_window"\s*:\s*(\d+)/.exec(this.openText);
        return m ? Number(m[1]) : 262144;
    }

    start() {
        let socket;
        try {
            socket = new this.WebSocketClass(this.url);
        } catch (err) {
            this.phase = PHASE.CLOSED;
            this.cb.onClose({ kind: "constructor_error", error: err, appReason: null, openError: null });
            return this;
        }
        this.ws = socket;
        socket.binaryType = "arraybuffer";

        socket.onopen = () => {
            if (this.ws !== socket || this.phase === PHASE.CLOSED) return;
            try {
                socket.send(this.openText);
            } catch {
                socket.close();
                return;
            }
            if (this.readyTimeoutMs > 0) {
                this.readyTimer = setTimeout(() => {
                    this.readyTimer = null;
                    if (this.phase !== PHASE.CLOSED && !this.receivedReady) {
                        this._failTransport("ready_timeout");
                    }
                }, this.readyTimeoutMs);
            }
        };

        socket.onmessage = (ev) => {
            if (this.ws !== socket || this.phase === PHASE.CLOSED) return;
            try {
                if (typeof ev.data === "string") this._onText(ev.data);
                else this._onBinary(ev.data);
            } catch (err) {
                const message = err instanceof ProtocolError ? err.message : String(err?.message || err);
                this._protocolError(message);
            }
        };

        socket.onerror = () => {};

        socket.onclose = (ev) => {
            if (this.ws !== socket) return;
            this._finish({
                kind: this.openErrorCode ? "open_rejected" : "ws_close",
                code: ev?.code ?? 1006,
                reason: ev?.reason || "",
                wasClean: Boolean(ev?.wasClean),
            });
        };
        return this;
    }

    _onText(text) {
        this.openErrorCode = parseOpenError(text);
        this.cb.onOpenError(this.openErrorCode);
        this.phase = PHASE.CLOSED;
        this._finish({ kind: "open_rejected", code: 1008, openError: this.openErrorCode });
    }

    _onBinary(buffer) {
        const { type, body, ignorable } = decodeFrame(buffer);
        if (ignorable) return; // 可忽略扩展：不刷新心跳、不计游标、不耗额度

        // 已知类型（0x01..0x07）且封装合法才刷新应用层心跳
        this.lastInboundAt = Date.now();

        if (type === TYPE.READY) {
            if (this.receivedReady || this.openErrorCode) {
                throw new ProtocolError("Duplicate or unexpected READY");
            }
            const ready = parseReady(body);
            this.receivedReady = true;
            clearTimeout(this.readyTimer);
            this.readyTimer = null;
            this.sendCredit = ready.initialWindow;
            this.renderedOffset = ready.replayOffset;
            this.replayRemaining = ready.replaySize;
            this.replayPendingWrite = 0;
            this.phase = ready.replaySize === 0n ? PHASE.READY : PHASE.REPLAYING;

            this.cb.onReady(ready);
            this.cb.onState(this.phase, { replaySize: ready.replaySize, reattached: ready.reattached });
            if (this.phase === PHASE.READY) {
                queueMicrotask(() => this._maybeUnlock());
            } else {
                this._startHeartbeat();
            }
            return;
        }

        // 方向校验：RESIZE 仅前端 → 远端
        if (type === TYPE.RESIZE) {
            throw new ProtocolError("Remote sent RESIZE (wrong direction)");
        }

        if (type === TYPE.PING) {
            if (this.receivedReady) this._sendBinary(encodePong());
            return;
        }
        if (type === TYPE.PONG) return;

        if (type === TYPE.CLOSE) {
            const reason = body[0];
            if (reason < 0 || reason > 4) throw new ProtocolError("Unknown CLOSE reason");
            if (this.appCloseReason === null) this.appCloseReason = reason;
            this._stopSendingInput();
            this.cb.onState("closing", { reason });
            this.phase = PHASE.CLOSED;
            this._finish({
                kind: "app_close",
                appReason: this.appCloseReason,
                code: reason,
                reason: "",
            });
            return;
        }

        if (type === TYPE.CREDIT) {
            const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
            const delta = view.getUint32(0, false);
            if (delta < 1 || this.sendCredit + delta > MAX_WINDOW) {
                throw new ProtocolError("Invalid CREDIT delta or window overflow");
            }
            if (this.receivedReady) {
                this.sendCredit += delta;
                this._flushInput();
            }
            return;
        }

        if (type === TYPE.DATA) {
            if (!this.receivedReady) throw new ProtocolError("DATA received before READY");
            const n = body.byteLength;
            if (n > this.recvCredit) throw new ProtocolError("Peer exceeded output window");
            this.recvCredit -= n;
            const bigN = BigInt(n);
            const inReplay =
                this.replayRemaining > 0n
                    ? bigN < this.replayRemaining
                        ? bigN
                        : this.replayRemaining
                    : 0n;
            this.replayRemaining -= inReplay;
            const replayBytes = Number(inReplay);
            this.replayPendingWrite += replayBytes;
            const copy = new Uint8Array(n);
            copy.set(body);
            this.rxQueue.push({ bytes: copy, replayBytes });
            this._drainOutput();
        }
    }

    _drainOutput() {
        if (this.delivering || this.rxQueue.length === 0) return;
        const item = this.rxQueue.shift();
        this.delivering = true;
        let doneCalled = false;
        const done = () => {
            if (doneCalled) return;
            doneCalled = true;
            this.renderedOffset += BigInt(item.bytes.byteLength);
            this.replayPendingWrite -= item.replayBytes;
            this.delivering = false;
            if (item.bytes.byteLength > 0 && this.phase !== PHASE.CLOSED) {
                this.recvCredit = Math.min(
                    this.recvCreditLimit,
                    this.recvCredit + item.bytes.byteLength,
                );
                this._sendBinary(encodeCredit(item.bytes.byteLength));
            }
            this._maybeUnlock();
            this._drainOutput();
        };
        try {
            this.cb.onOutput(item.bytes, done);
        } catch {
            done();
        }
    }

    _maybeUnlock() {
        if (this.phase === PHASE.CLOSED || !this.receivedReady) return;
        if (this.replayRemaining !== 0n || this.replayPendingWrite > 0) {
            this.cb.onState("replaying", { remaining: this.replayRemaining });
            return;
        }
        const first = !this.interactiveNotified;
        this.phase = PHASE.READY;
        if (!this.heartbeatTimer && this.heartbeatEnabled) this._startHeartbeat();
        if (first) {
            this.interactiveNotified = true;
            this.cb.onInteractive();
        }
        this.cb.onState(this.phase, {});
    }

    _startHeartbeat() {
        if (!this.heartbeatEnabled || this.heartbeatTimer || this.phase === PHASE.CLOSED) return;
        this.lastInboundAt = Date.now();
        this.heartbeatTimer = setInterval(() => {
            if (this.phase === PHASE.CLOSED || !this.ws) return;
            if (Date.now() - this.lastInboundAt > this.heartbeatTimeoutMs) {
                this._failTransport("heartbeat_timeout");
                return;
            }
            this._sendBinary(encodePing());
        }, this.heartbeatIntervalMs);
    }

    canSendInput() {
        return this.phase === PHASE.READY && this.appCloseReason === null && !this.protocolFailed;
    }

    /** 仅 phase === ready 允许输入；恢复期直接丢弃并返回 false（绝不排队补发）。 */
    sendInput(data) {
        if (this.phase !== PHASE.READY || this.appCloseReason !== null || this.protocolFailed) {
            return false;
        }
        const bytes =
            typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
        if (bytes.byteLength === 0) return true;
        if (this.queuedInputBytes + bytes.byteLength > 262144) return false;
        for (let pos = 0; pos < bytes.byteLength; pos += MAX_DATA) {
            this.inputQueue.push(bytes.slice(pos, Math.min(pos + MAX_DATA, bytes.byteLength)));
        }
        this.queuedInputBytes += bytes.byteLength;
        this._flushInput();
        return true;
    }

    _flushInput() {
        if (this.phase !== PHASE.READY || this.appCloseReason !== null || this.protocolFailed) return;
        const ws = this.ws;
        if (!ws || ws.readyState !== 1) return;
        while (
            this.inputQueue.length > 0 &&
            this.sendCredit > 0 &&
            (ws.bufferedAmount ?? 0) < 4 * 1024 * 1024
        ) {
            const head = this.inputQueue[0];
            const n = Math.min(head.byteLength, this.sendCredit, MAX_DATA);
            const chunk = head.subarray(0, n);
            if (!this._sendBinary(encodeData(chunk))) return;
            this.sendCredit -= n;
            this.queuedInputBytes -= n;
            if (n === head.byteLength) this.inputQueue.shift();
            else this.inputQueue[0] = head.subarray(n);
        }
        if (this.inputQueue.length > 0 && this.sendCredit > 0 && !this.flushTimer) {
            this.flushTimer = setTimeout(() => {
                this.flushTimer = null;
                this._flushInput();
            }, 50);
        }
    }

    resize(cols, rows) {
        if (!this.receivedReady || this.phase === PHASE.CLOSED || this.appCloseReason !== null) {
            return false;
        }
        try {
            return this._sendBinary(encodeResize(cols, rows));
        } catch {
            return false;
        }
    }

    _sendBinary(frame) {
        const ws = this.ws;
        if (!ws || ws.readyState !== 1 || this.phase === PHASE.CLOSED) return false;
        try {
            ws.send(frame);
            return true;
        } catch {
            return false;
        }
    }

    _stopSendingInput() {
        this.inputQueue = [];
        this.queuedInputBytes = 0;
    }

    _protocolError(message) {
        if (this.protocolFailed || this.phase === PHASE.CLOSED) return;
        this.protocolFailed = true;
        this._stopSendingInput();
        if (this.receivedReady) this._sendBinary(encodeClose(CLOSE_REASON.protocol_error));
        this.cb.onProtocolError(message);
        this.phase = PHASE.CLOSED;
        this._finish({
            kind: "protocol_error",
            appReason: null,
            message,
            code: 1002,
        });
    }

    _failTransport(reason) {
        this._stopSendingInput();
        try {
            this.ws?.close(1000);
        } catch {
            /* 忽略 */
        }
        this.phase = PHASE.CLOSED;
        this._finish({
            kind: "transport_timeout",
            reason,
            appReason: this.appCloseReason,
            code: 1006,
        });
    }

    /** 普通关闭（切路由/关闭标签页/离开页面）：不发 user_terminate。 */
    close() {
        this.localClose = true;
        this._stopSendingInput();
        this.phase = PHASE.CLOSED;
        this._finish({ kind: "local_close", appReason: this.appCloseReason, code: 1000 });
    }

    /** 明确结束远端终端：发送 CLOSE reason=1 (user_terminate)，再关闭 WS。 */
    terminate() {
        this.localClose = true;
        this.terminatedByUser = true;
        if (this.receivedReady) this._sendBinary(encodeClose(CLOSE_REASON.user_terminate));
        this._stopSendingInput();
        this.phase = PHASE.CLOSED;
        this._finish({
            kind: "user_terminate",
            appReason: CLOSE_REASON.user_terminate,
            code: 1000,
        });
    }

    _stopTimers() {
        clearTimeout(this.readyTimer);
        clearInterval(this.heartbeatTimer);
        clearTimeout(this.flushTimer);
        this.readyTimer = null;
        this.heartbeatTimer = null;
        this.flushTimer = null;
    }

    _finish(info) {
        if (this.closeNotified) return;
        this.closeNotified = true;
        this._stopTimers();
        this.phase = PHASE.CLOSED;
        this._stopSendingInput();
        const ws = this.ws;
        this.ws = null;
        if (ws) {
            ws.onopen = null;
            ws.onmessage = null;
            ws.onerror = null;
            ws.onclose = null;
            try {
                if (ws.readyState === 0 || ws.readyState === 1) ws.close(1000);
            } catch {
                /* 忽略 */
            }
        }
        this.cb.onClose({
            ...info,
            appReason: this.appCloseReason ?? info.appReason ?? null,
            openError: this.openErrorCode ?? info.openError ?? null,
            localClose: this.localClose || this.terminatedByUser,
            userTerminated: this.terminatedByUser,
            protocolFailed: this.protocolFailed,
        });
    }
}

/**
 * 纯函数：判断一次关闭是否允许用恢复令牌自动重连（网络抖动 token 重连）。
 * 明确结束 / 本地主动关闭 / Open 被拒绝 / 会话退出 / 策略关闭(1008) 均不自动重连；
 * 远端 CLOSE(transport_error=0) 可尝试 attach。
 */
export function isTokenReconnectable(info, hadResumeToken) {
    if (!info || !hadResumeToken) return false;
    if (info.localClose || info.userTerminated || info.protocolFailed) return false;
    if (info.openError) return false;
    if (info.appReason !== null && info.appReason !== undefined) {
        return info.appReason === CLOSE_REASON.transport_error;
    }
    if (info.code === 1008 || info.code === 1002) return false;
    if (info.kind === "transport_timeout") return true;
    return true; // 传输层异常/意外中断（1006 等）或远端无 CLOSE 原因断开
}
