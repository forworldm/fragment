// 一个逻辑终端：凭据、输出消费游标、连接替换与恢复调度。
// 依赖注入的终端适配器，不含 DOM。
//
// 两个代次分别处理两类迟到事件：
//   epoch     —— 每次替换/放弃连接时递增；旧连接与旧异步结果不能改状态。
//   viewEpoch —— 终端内容被替换时递增；旧写入回调不能推进新视图的游标。
// 因此“旧连接已断开、但内容仍写进同一视图”的字节仍会正确计入游标。

import { createConnection, SYSTEM_TIMERS } from "./connection.js";
import { createRetryBudget, classifyEnd } from "./policy.js";
import {
    DEFAULT_WINDOW,
    advanceOffset,
    buildNewOpen,
    buildTokenAttachOpen,
    buildTotpAttachOpen,
} from "./protocol.js";

const STABLE_MS = 10_000;

export function createTerminalSession({
    url,
    terminal,
    sessionId: restoredId = "",
    connect = createConnection,
    timers = SYSTEM_TIMERS,
    budget = createRetryBudget({ now: timers.now }),
    onChange = () => {},
}) {
    let phase = "auth"; // auth|connecting|draining|replaying|ready|retry_wait|disconnected|failed|ended
    let error = "";
    let notice = "";
    let endReason = "";
    let sessionId = restoredId;
    let resumeToken = "";
    let cursor = 0n;
    let accepted = 0n;
    let epoch = 0;
    let viewEpoch = 0;
    let link = null;
    let drain = null;
    let retryTimer = null;
    let stableTimer = null;
    let reattached = false;
    let disposed = false;

    function notify() {
        if (disposed) return;
        try {
            onChange();
        } catch (err) {
            // 订阅方渲染失败不能中断连接的启动、回放或释放。
            console.error(err);
        }
    }

    function set(next, nextError = "") {
        phase = next;
        error = nextError;
        notify();
    }

    function clearTimers() {
        timers.clearTimeout(retryTimer);
        timers.clearTimeout(stableTimer);
        retryTimer = stableTimer = null;
    }

    /** 放弃当前连接意图：先撤销所有权，再停传输，避免同步回调重入。 */
    function release() {
        epoch += 1;
        clearTimers();
        drain?.abort();
        drain = null;
        const old = link;
        link = null;
        old?.stop();
        terminal.setInputEnabled(false);
    }

    function replaceView(offset) {
        viewEpoch += 1;
        cursor = accepted = offset;
        terminal.replaceView();
    }

    /** 终端按写入顺序确认消费。旧连接仍可推进同一视图的游标，但不能停止新连接。 */
    function writeOutput(bytes, consumed) {
        const owner = epoch;
        const view = viewEpoch;
        const start = accepted;
        const end = advanceOffset(start, bytes.byteLength);
        terminal.write(bytes, () => {
            if (disposed || view !== viewEpoch || start < cursor) return;
            if (start !== cursor) {
                if (owner !== epoch) return;
                release();
                return set("failed", "local_error");
            }
            cursor = end;
            consumed();
        });
        accepted = end;
    }

    function forget() {
        sessionId = "";
        resumeToken = "";
    }

    async function attempt(mode, totp = "") {
        release();
        const mine = epoch;
        const current = () => mine === epoch;
        notice = "";
        if (!terminal.isReady) return set("failed", "local_error");
        if (mode !== "new") {
            // 接管前必须等同一视图的已接收输出消费完，才能得到最终游标。
            const controller = new AbortController();
            drain = controller;
            set("draining");
            const drained = await terminal.flush(controller.signal);
            if (!current()) return;
            drain = null;
            if (!drained) return set("disconnected", "drain_stalled");
            accepted = cursor; // 排空后从连续确认的位置恢复，未确认的输出由对端回放。
            if (!budget.canAttempt()) return set("disconnected", "rate_limited");
        }

        const size = terminal.size();
        const common = { ...size, initialWindow: DEFAULT_WINDOW };
        let openText;
        try {
            if (mode === "new") openText = buildNewOpen({ ...common, totp });
            else if (mode === "token") {
                openText = buildTokenAttachOpen({
                    ...common,
                    sessionId,
                    resumeToken,
                    outputOffset: cursor,
                });
            } else {
                openText = buildTotpAttachOpen({ ...common, sessionId, totp, outputOffset: cursor });
            }
        } catch {
            const failed = mode === "token" || (mode === "new" && sessionId);
            return set(failed ? "failed" : "auth", "invalid_request");
        }
        totp = "";

        link = connect({
            url,
            openText,
            initialWindow: DEFAULT_WINDOW,
            timers,
            handlers: {
                onReady: (info) => current() && onReady(info, mode, size),
                onData: (bytes, consumed) => current() && writeOutput(bytes, consumed),
                onInteractive: () => current() && onInteractive(),
                onEnd: (result) => current() && onEnd(result, mode),
            },
        });
        openText = "";
        set("connecting");
        if (!current()) return;
        if (mode !== "new") budget.record();
        link.start();
    }

    function onReady(info, mode, size) {
        const consistent =
            mode === "new"
                ? !info.reattached && info.replayOffset === 0n && info.replaySize === 0n
                : info.reattached && info.sessionId === sessionId;
        if (!consistent) {
            release();
            return set("failed", "protocol_error");
        }
        sessionId = info.sessionId;
        resumeToken = info.resumeToken; // TOTP 接管时为轮换后的新令牌
        reattached = info.reattached;
        endReason = "";
        if (mode === "new") {
            // 只有验证过新会话的 Ready 才能丢弃旧屏幕，包括游标恰好为零的情况。
            replaceView(0n);
        } else if (info.replayOffset !== cursor) {
            replaceView(info.replayOffset);
            notice = "truncated";
        }
        // 握手期间尺寸可能已变化，Ready 后补发一次。
        const latest = terminal.size();
        if (latest.cols !== size.cols || latest.rows !== size.rows) {
            link.resize(latest.cols, latest.rows);
        }
        set("replaying");
    }

    function onInteractive() {
        terminal.setInputEnabled(true);
        stableTimer = timers.setTimeout(() => budget.resetRun(), STABLE_MS);
        set("ready");
    }

    function onEnd(result, mode) {
        link = null;
        release();
        const verdict = classifyEnd(result, {
            mode,
            hasSession: Boolean(sessionId),
            hasToken: Boolean(resumeToken),
        });
        if (verdict.dropToken) resumeToken = "";
        switch (verdict.action) {
            case "end":
                forget();
                endReason = verdict.reason;
                return set("ended");
            case "retry":
                return scheduleRetry();
            case "auth":
                return set("auth", verdict.error);
            default:
                return set("failed", verdict.error);
        }
    }

    function scheduleRetry() {
        const delay = budget.nextDelay();
        if (delay === null) return set("disconnected", "retry_exhausted");
        retryTimer = timers.setTimeout(() => attempt("token"), delay);
        set("retry_wait");
    }

    return {
        connectNew(totp) {
            if (disposed) return;
            budget.resetRun();
            return attempt("new", totp);
        },
        attachWithTotp(totp) {
            if (disposed || !sessionId) return;
            budget.resetRun();
            // 超出滚动上限时不消耗用户的验证码。
            if (!budget.canAttempt()) return set("auth", "rate_limited");
            return attempt("totp", totp);
        },
        retry() {
            if (disposed || !sessionId || !resumeToken) return;
            budget.resetRun();
            return attempt("token");
        },
        /** 网络恢复时立即执行正在等待的重试。 */
        wake() {
            if (!disposed && phase === "retry_wait") return attempt("token");
        },
        /** 普通断开：不结束远端终端。 */
        disconnect({ clearToken = false, reason = "" } = {}) {
            if (disposed) return;
            const active = !["auth", "ended"].includes(phase);
            release();
            if (clearToken) resumeToken = "";
            if (active) set("disconnected", reason);
            else notify();
        },
        terminate() {
            if (disposed || phase === "ended") return false;
            if (link?.terminate()) {
                release();
                forget();
                endReason = "terminate_sent";
                set("ended");
                return true;
            }
            release();
            set("disconnected", "terminate_not_sent");
            return false;
        },
        sendInput(bytes) {
            if (link?.sendInput(bytes) === "overflow") {
                notice = "input_overflow";
                notify();
            }
        },
        resize(cols, rows) {
            link?.resize(cols, rows);
        },
        /** 可公开状态：绝不包含令牌或验证码。 */
        snapshot() {
            return {
                phase,
                error,
                notice,
                endReason,
                sessionId,
                reattached,
                canResume: Boolean(sessionId && resumeToken),
                attempt: budget.attempts,
                offset: cursor,
            };
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            release();
            forget();
        },
    };
}
