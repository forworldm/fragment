// 跨连接的纯策略：连接结束后该做什么、何时允许再次接管。无副作用，便于穷举测试。

import { CLOSE_REASON } from "./protocol.js";

export const RETRY_LIMITS = Object.freeze({
    delaysMs: [500, 1000, 2000, 4000, 8000],
    maxRunAttempts: 8,
    maxRunMs: 120_000,
    windowMs: 120_000,
    maxWindowAttempts: 8,
});

/**
 * 重连预算：单轮自动恢复（次数 + 时长）与滚动窗口（所有接管尝试）双重限制。
 * Ready 不会清零预算；只有连接稳定一段时间后由调用方 resetRun()。
 */
export function createRetryBudget({ now = () => Date.now(), limits = {} } = {}) {
    const cfg = { ...RETRY_LIMITS, ...limits };
    let attempts = 0;
    let startedAt = null;
    let history = [];

    const recent = () => (history = history.filter((at) => now() - at < cfg.windowMs));

    return {
        get attempts() {
            return attempts;
        },
        canAttempt: () => recent().length < cfg.maxWindowAttempts,
        record: () => void history.push(now()),
        /** 单轮时限只限制新调度，休眠或排空延迟不会取消已排定的接管。 */
        nextDelay() {
            startedAt ??= now();
            const delay = cfg.delaysMs[Math.min(attempts, cfg.delaysMs.length - 1)];
            if (
                attempts >= cfg.maxRunAttempts ||
                now() - startedAt + delay > cfg.maxRunMs ||
                recent().length >= cfg.maxWindowAttempts
            ) {
                return null;
            }
            attempts += 1;
            return delay;
        },
        resetRun() {
            attempts = 0;
            startedAt = null;
        },
    };
}

const ended = (reason) => ({ action: "end", reason });
const fail = (error) => ({ action: "fail", error });
const prompt = (error, extra = {}) => ({ action: "auth", error, ...extra });
const RETRY = Object.freeze({ action: "retry" });

/**
 * @param {object} result  connection.onEnd 的结果
 * @param {{mode:"new"|"token"|"totp", hasToken:boolean, hasSession:boolean}} context
 * @returns {{action:"end"|"fail"|"auth"|"retry", error?:string, reason?:string, dropToken?:boolean}}
 */
export function classifyEnd(result, { mode, hasToken, hasSession }) {
    const { kind, appReason, openError, code } = result;

    if (kind === "protocol" || appReason === CLOSE_REASON.protocol_error) return fail("protocol_error");
    if (kind === "local") return fail("local_error");
    // 策略性关闭：保守停止，不与其他接管方互抢。
    if (code === 1008 || code === 1002) return fail("policy_closed");

    // 新建失败不应终结或自动接管旧会话。有旧会话时让用户明确选择接管或再次新建。
    if (mode === "new" && !result.wasReady) {
        const error = openError ?? (appReason === CLOSE_REASON.start_failed ? "start_failed" : "ws_failed");
        return hasSession ? fail(error) : prompt(error);
    }

    if (appReason === CLOSE_REASON.user_terminate) return ended("user_terminate");
    if (appReason === CLOSE_REASON.shell_exit) return ended("shell_exit");
    if (appReason === CLOSE_REASON.start_failed) return fail("start_failed");

    if (kind === "open_error") {
        if (mode !== "token") return prompt(openError);
        if (openError === "auth_failed") return prompt("token_invalid", { dropToken: true });
        return openError === "unavailable" ? RETRY : fail(openError);
    }

    // TOTP 绝不自动重放；只有已拿到令牌的会话才自动恢复。
    if (mode !== "token" && !result.wasReady) return prompt("ws_failed");
    return hasToken ? RETRY : prompt("ws_failed");
}
