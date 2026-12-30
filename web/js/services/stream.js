// 实时快照传输层：优先 WebSocket，不可用时自动退回 HTTP 轮询。
// 对外只暴露 startStream()，上层不关心具体传输方式。

import {
    POLL_INTERVAL_MS,
    RECONNECT_MAX_MS,
    RECONNECT_MIN_MS,
    STATS_PATH,
    STREAM_PATH,
    WS_OPEN_TIMEOUT_MS,
    WS_RETRY_WHILE_POLLING_MS,
} from "../config.js";

function snapshot(value) {
    if (
        !Number.isFinite(value?.updated) ||
        !Array.isArray(value.servers) ||
        !value.servers.every((s) => typeof s?.id === "string" && s.id.length > 0)
    ) {
        throw new Error("Invalid node snapshot");
    }
    return value;
}

/**
 * @param {{onSnapshot:(stats:object)=>void,
 *          onState:(state:"connecting"|"live"|"polling"|"error")=>void,
 *          onError?:(err:null|{kind:string,status:number})=>void}} handlers
 */
export function startStream({ onSnapshot, onState, onError }) {
    let retry = RECONNECT_MIN_MS;
    let ws = null;
    let pollTimer = null;
    let wsTimer = null;
    let disposed = false;
    let polling = null;
    let openTimeout = null;

    // ---------- HTTP 轮询 ----------
    async function poll(signal) {
        pollTimer = null;
        if (signal.aborted) return;
        if (!document.hidden) {
            try {
                const res = await fetch(STATS_PATH, { cache: "no-store", signal });
                if (!res.ok) {
                    const err = new Error(`HTTP ${res.status}`);
                    err.httpStatus = res.status;
                    throw err;
                }
                const stats = snapshot(await res.json());
                // 解析期间 WebSocket 可能已经接管，旧响应不能再写入页面。
                if (signal.aborted) return;
                onError?.(null);
                onSnapshot(stats);
                onState("polling");
            } catch (err) {
                if (signal.aborted) return;
                console.error("Poll Error:", err);
                onError?.(
                    err?.httpStatus === 401
                        ? { kind: "auth", status: 401 }
                        : err?.httpStatus
                          ? { kind: "http", status: err.httpStatus }
                          : { kind: "network", status: 0 },
                );
                onState("error");
            }
        }
        if (!signal.aborted) pollTimer = setTimeout(() => poll(signal), POLL_INTERVAL_MS);
    }
    function startPolling() {
        if (polling || disposed) return;
        polling = new AbortController();
        poll(polling.signal);
    }
    function stopPolling() {
        polling?.abort();
        polling = null;
        clearTimeout(pollTimer);
        pollTimer = null;
    }

    // ---------- WebSocket ----------
    function connectWs() {
        if (disposed) return;
        const url = new URL(STREAM_PATH, location.href);
        url.protocol = location.protocol === "http:" ? "ws:" : "wss:";
        if (!polling) onState("connecting");

        let gotMessage = false;
        try {
            ws = new WebSocket(url);
        } catch (err) {
            console.error("WS Error:", err);
            startPolling();
            wsTimer = setTimeout(connectWs, WS_RETRY_WHILE_POLLING_MS);
            return;
        }
        const socket = ws;
        openTimeout = setTimeout(() => socket.close(), WS_OPEN_TIMEOUT_MS);

        const onVisibility = () => {
            if (disposed || socket.readyState !== WebSocket.OPEN) return;
            clearTimeout(openTimeout);
            if (!document.hidden && !gotMessage) {
                openTimeout = setTimeout(() => socket.close(), WS_OPEN_TIMEOUT_MS);
            }
            socket.send(
                JSON.stringify({ command: document.hidden ? "stop" : "start" }),
            );
        };

        socket.onopen = () => {
            if (disposed) return;
            document.addEventListener("visibilitychange", onVisibility);
            if (document.hidden) onVisibility();
        };
        socket.onmessage = (ev) => {
            if (!ev.data || disposed || socket !== ws) return;
            try {
                const stats = snapshot(JSON.parse(ev.data));
                if (!gotMessage) {
                    clearTimeout(openTimeout);
                    gotMessage = true;
                    retry = RECONNECT_MIN_MS;
                    stopPolling();
                }
                onError?.(null);
                onSnapshot(stats);
                onState("live");
            } catch (err) {
                console.error(err);
            }
        };
        socket.onclose = () => {
            document.removeEventListener("visibilitychange", onVisibility);
            if (disposed || socket !== ws) return;
            clearTimeout(openTimeout);
            ws = null;
            if (gotMessage) {
                // 曾经正常工作：指数退避重连，期间保持上次数据。
                onState("error");
                wsTimer = setTimeout(connectWs, retry);
                retry = Math.min(retry * 2, RECONNECT_MAX_MS);
            } else {
                // 从未收到数据：改用轮询，并低频重试 WebSocket。
                startPolling();
                wsTimer = setTimeout(connectWs, WS_RETRY_WHILE_POLLING_MS);
            }
        };
        socket.onerror = () => {};
    }

    connectWs();

    return () => {
        disposed = true;
        stopPolling();
        clearTimeout(openTimeout);
        clearTimeout(wsTimer);
        ws?.close();
    };
}
