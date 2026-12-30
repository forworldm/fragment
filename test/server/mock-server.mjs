// 简易但协议真实的 Bling 模拟后端（仅供开发调试与自动化测试，不是生产后端）。
//
// 支持需求文档的三种部署形态：
//   authMode = "none" : 网站认证未启用，/api/v1/auth/* 返回 403 空响应体；WebSSH 仍需节点 TOTP
//   authMode = "web"  : 网站认证启用，只保护 WebSSH（节点统计/历史/统计WS 可匿名）
//   authMode = "all"  : 网站认证启用且保护只读 API（节点统计/历史/统计WS 也要 Cookie）
//
// WebSSH 细节严格对应 webssh-api.md v2：
//   - 浏览器连接前先过 Origin / Cookie（HTTP 升级前拒绝：401/403 等）
//   - Open v2：new(TOTP) / attach(resume_token 或 totp 恰好一个)
//   - READY 121B、replay 游标 BigInt、恢复令牌接管保持令牌、TOTP 接管轮换令牌
//   - replay 未发完收到 DATA -> protocol_error(4) 关闭
//   - 双向独立流控（CREDIT / 窗口）与心跳 PING/PONG、CLOSE 0..4、shell_exit 先送完尾部输出
//   - TOTP 时间步一次性、失败锁定；token attach 不受锁定影响
//   - 断开会话保留可配置 retentionMs（0 表示部署默认的“不保留断开连接会话”）
//
// __test/* 路由是自动化测试夹具钩子（例如 /__test/drop-ssh 模拟 TCP 抖动断开、/__test/next-totp
// 推进测试时钟取得下一时间步 TOTP 以避免测试 sleep 30 秒），生产后端没有这些路径。

import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";
import { totpAt, stepAt, DEFAULT_TOTP_SECRET } from "./totp.mjs";
import {
    T,
    frame,
    dataFrame,
    closeFrame,
    creditFrame,
    encodeReady,
    decodeClientFrame,
    newToken,
    newSessionId,
} from "./codec.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PTY_HELPER = path.join(HERE, "pty-helper.py");
const REMOTE_INPUT_WINDOW = 262144; // Ready.initial_window：远端授予前端的输入额度
const DEFAULT_OPEN_WINDOW = 262144; // Open.initial_window 默认接收窗口

const TITLES = {
    invalid_content_type: "Invalid request",
    invalid_request: "Invalid request",
    invalid_content_length: "Invalid request",
    invalid_body: "Invalid request",
    invalid_credentials: "Invalid credentials",
    unauthorized: "Unauthorized",
    forbidden_origin: "Forbidden",
    payload_too_large: "Payload too large",
    auth_busy: "Service busy",
    auth_storage_unavailable: "Storage unavailable",
    internal_error: "Internal error",
    not_found: "Not found",
    storage_unavailable: "Storage unavailable",
    invalid_range: "Invalid request",
    invalid_resolution: "Invalid request",
    invalid_window: "Invalid request",
    range_too_large: "Invalid request",
};

function mimeType(file) {
    const ext = path.extname(file).toLowerCase();
    return (
        {
            ".html": "text/html; charset=utf-8",
            ".js": "text/javascript; charset=utf-8",
            ".mjs": "text/javascript; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".svg": "image/svg+xml",
            ".json": "application/json; charset=utf-8",
            ".png": "image/png",
            ".woff2": "font/woff2",
            ".ico": "image/x-icon",
        }[ext] || "application/octet-stream"
    );
}

export function makeSnapshot(updated = Date.now()) {
    const baseBoot = updated - 86400000 * 21;
    const wave = Math.sin(updated / 7000);
    const nodeDefs = [
        {
            id: "sg-edge-01",
            name: "Singapore Edge 01",
            region: "Singapore",
            provider: "Linode",
            tags: ["production", "edge"],
            os: "Linux",
            virt: "kvm",
            cores: 8,
            cpuBase: 18,
            online: true,
            v6: true,
        },
        {
            id: "tokyo-relay/a",
            name: "Tokyo Relay",
            region: "Japan · Tokyo",
            provider: "Vultr",
            tags: ["relay", "ipv6"],
            os: "Linux",
            virt: "kvm",
            cores: 4,
            cpuBase: 34,
            online: true,
            v6: false,
        },
        {
            id: "frankfurt-backup",
            name: "Frankfurt Backup",
            region: "Germany",
            provider: "Hetzner",
            tags: ["backup"],
            os: "Linux",
            virt: "kvm",
            cores: 4,
            cpuBase: 6,
            online: false,
            v6: false,
        },
    ];
    return {
        updated,
        servers: nodeDefs.map((n, i) => ({
            id: n.id,
            client_timestamp: updated - (n.online ? 900 + i * 120 : 640000),
            metadata: {
                name: n.name,
                provider: n.provider,
                order: i + 1,
                custom: i === 0 ? "primary ingress pool" : "regional node",
                region: n.region,
                timezone_offset_ms: i === 0 ? 28800000 : i === 1 ? 32400000 : 3600000,
                tags: n.tags,
            },
            service_plan: {
                payment: {
                    cycle: { period: "monthly", date: 15, offset_ms: 0 },
                    price: i === 0 ? 12 : 6,
                    currency: "USD",
                    auto_renew: true,
                },
                traffic: {
                    cycle: { period: "monthly", date: 1, offset_ms: -3600000 },
                    accounting_mode: "sum",
                    limit_bytes: 1099511627776,
                },
            },
            host: {
                platform: {
                    os: n.os,
                    kernel: "6.8.0-45-generic",
                    virtualization: n.virt,
                    boot_time: baseBoot,
                },
                cpu: { model: "AMD EPYC 7281 16-Core Processor", logical_cores: n.cores },
                memory: { total_bytes: 8589934592 },
                swap: { total_bytes: 2147483648 },
                disk: { total_bytes: 171798691840 },
            },
            status: {
                resources: {
                    cpu: {
                        total_pct: n.cpuBase + wave * 7,
                        user_pct: n.cpuBase * 0.6 + wave * 4,
                        system_pct: n.cpuBase * 0.3,
                        iowait_pct: 1.2,
                        steal_pct: 0.3,
                    },
                    load: [
                        { period_ms: 60000, value: 0.45 + wave * 0.1 },
                        { period_ms: 300000, value: 0.5 },
                        { period_ms: 900000, value: 0.48 },
                    ],
                    memory: { used_bytes: 2684354560 + i * 400000000 },
                    swap: { used_bytes: 12000000 },
                    disk: {
                        used_bytes: 48318382080 + i * 10000000000,
                        read_rate: n.online ? 82000 + i * 1000 : 0,
                        write_rate: n.online ? 54000 : 0,
                    },
                    tasks: { processes: 98 + i * 12, threads: 410 + i * 30 },
                },
                network: {
                    ip_probe: {
                        ipv4: {
                            source: "probe",
                            address: null,
                            reported_region: n.region,
                            online: n.online,
                        },
                        ipv6: {
                            source: "probe",
                            address: null,
                            reported_region: n.region,
                            online: n.online && n.v6,
                        },
                    },
                    snapshots: {
                        calendar: {
                            day: { rx: 9200000000, tx: 820000000 },
                            month: { rx: 60000000000, tx: 5000000000 },
                            year: { rx: 700000000000, tx: 60000000000 },
                        },
                        billing: {
                            daily: { rx: 8800000000, tx: 780000000 },
                            monthly: { rx: 59000000000, tx: 4900000000 },
                            annual: { rx: 690000000000, tx: 59000000000 },
                        },
                    },
                    traffic: {
                        rate: { rx: n.online ? 135000 + wave * 30000 : 0, tx: n.online ? 62000 : 0 },
                        total: { rx: 98765432100, tx: 12345678900 },
                        recent: { rx: 734003200, tx: 367001600 },
                    },
                },
                connections: {
                    ipv4: { tcp: 142 + i * 10, udp: 38, time_wait: 17, raw: 0 },
                    ipv6: { tcp: n.v6 ? 24 : 0, udp: n.v6 ? 5 : 0, time_wait: 1, raw: 0 },
                },
                ping_probes: [
                    {
                        timestamp: updated - 2000,
                        ping_count: 60,
                        loss_count: 0,
                        latency_sum_ms: 1500,
                        min_latency_ms: 18.4,
                        max_latency_ms: 26.1,
                        latency_variance_ms2: 2.25,
                        target: "Cloudflare / SIN",
                    },
                    {
                        timestamp: updated - 2000,
                        ping_count: 60,
                        loss_count: n.online ? 0 : 60,
                        latency_sum_ms: 2820,
                        min_latency_ms: 38.0,
                        max_latency_ms: 51.2,
                        latency_variance_ms2: 4.0,
                        target: "Google DNS",
                    },
                ],
            },
        })),
    };
}

export async function createMockServer(options = {}) {
    const authMode = options.authMode || "web"; // none | web | all
    if (!["none", "web", "all"].includes(authMode)) {
        throw new Error(`authMode must be none | web | all, got ${authMode}`);
    }
    let closing = false;
    const users = options.users || { admin: "example-password" };
    const cookieName = options.cookieName || "bling_session";
    const secureCookie = Boolean(options.secureCookie);
    const retentionMs = options.retentionMs ?? 120000; // 0 模拟不保留断开会话的部署
    const retainBytes = options.retainBytes ?? 65536;
    const totpSecret = options.totpSecret || DEFAULT_TOTP_SECRET;
    const totpDigits = options.totpDigits || 6;
    const maxNewSessions = options.maxNewSessions || 64;
    const staticDir = options.staticDir || null;
    const spawnShell = options.spawnShell !== false; // 单测 Open 校验时可关闭真实 PTY 加快速度

    const webSessions = new Map(); // cookieToken -> { username, idleExpiresMs, expiresMs }
    const sshSessions = new Map(); // sessionId -> session record
    const wsClients = new Set();
    const statsClients = new Set();
    const usedSteps = new Set();
    let totpFailures = 0;
    let lockedUntil = 0;
    let clockOffsetMs = 0;
    let authStorageDown = false;
    let busyAuth = false;
    let forcedNextOpenError = null;
    let openLog = [];
    const counters = {
        loginOk: 0,
        loginFail: 0,
        userTerminates: 0,
        abruptDrops: 0,
        tokenAttaches: 0,
        totpNew: 0,
        totpAttaches: 0,
    };
    const userTerminateIds = [];

    const nowMs = () => Date.now() + clockOffsetMs;

    function sessionFromCookie(req) {
        if (authMode === "none") return null;
        const raw = req.headers.cookie || "";
        for (const part of raw.split(";")) {
            const eq = part.indexOf("=");
            if (eq === -1) continue;
            if (part.slice(0, eq).trim() === cookieName) {
                const token = part.slice(eq + 1).trim();
                const s = webSessions.get(token);
                if (!s) return null;
                if (s.idleExpiresMs && s.idleExpiresMs < Date.now()) {
                    webSessions.delete(token);
                    return null;
                }
                return { ...s, token };
            }
        }
        return null;
    }

    function cookieString(token, maxAge) {
        return (
            `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` +
            (secureCookie ? "; Secure" : "")
        );
    }

    function originOk(req, required) {
        const origin = req.headers.origin;
        if (!origin) return !required;
        try {
            return new URL(origin).host === req.headers.host;
        } catch {
            return false;
        }
    }

    function rejectUpgrade(socket, status, code, extraHeaders = {}) {
        const body =
            code === null
                ? ""
                : JSON.stringify({
                      type: "about:blank",
                      title: TITLES[code] || "Error",
                      status,
                      code,
                  });
        const lines = [
            `HTTP/1.1 ${status} ${status === 401 ? "Unauthorized" : status === 403 ? "Forbidden" : "Error"}`,
            `Content-Type: application/problem+json`,
            `Content-Length: ${Buffer.byteLength(body)}`,
            `Cache-Control: no-store`,
            `Connection: close`,
        ];
        for (const [k, v] of Object.entries(extraHeaders)) lines.push(`${k}: ${v}`);
        socket.write(lines.join("\r\n") + "\r\n\r\n" + body);
        socket.destroy();
    }

    function sendJson(res, status, obj, contentType = "application/json") {
        const body = JSON.stringify(obj);
        res.writeHead(status, {
            "Content-Type": contentType,
            "Content-Length": Buffer.byteLength(body),
            "Cache-Control": "no-store",
        });
        res.end(body);
    }

    function sendProblem(res, status, code, extraHeaders = {}) {
        sendJson(
            res,
            status,
            {
                type: "about:blank",
                title: TITLES[code] || "Error",
                status,
                code,
            },
            "application/problem+json",
        );
        void extraHeaders;
    }

    function problemObject(status, code) {
        return {
            type: "about:blank",
            title: TITLES[code] || "Error",
            status,
            code,
        };
    }

    function readBody(req, limit = 65536) {
        return new Promise((resolve, reject) => {
            const chunks = [];
            let total = 0;
            let failed = null;
            req.on("data", (c) => {
                total += c.length;
                if (total > limit) {
                    failed = new Error("too_large");
                    reject(Object.assign(new Error("too_large"), { code: "payload_too_large" }));
                    req.destroy();
                    return;
                }
                chunks.push(c);
            });
            req.on("end", () => {
                if (!failed) resolve(Buffer.concat(chunks));
            });
            req.on("error", reject);
        });
    }

    function verifyTotpCode(code) {
        if (Date.now() < lockedUntil) return { ok: false, error: "locked" };
        if (typeof code !== "string" || !code) return { ok: false, error: "auth_failed" };
        const t = nowMs();
        const currentStep = stepAt(t);
        for (const step of [currentStep, currentStep - 1, currentStep + 1]) {
            if (usedSteps.has(step)) continue;
            const expected = totpAt(totpSecret, step * 30000, { digits: totpDigits });
            if (code === expected) {
                usedSteps.add(step);
                totpFailures = 0;
                return { ok: true, step };
            }
        }
        totpFailures += 1;
        if (totpFailures >= 5) lockedUntil = Date.now() + 60000;
        return { ok: false, error: Date.now() < lockedUntil ? "locked" : "auth_failed" };
    }

    function killPty(s) {
        const child = s.pty;
        const ctrl = s.ctrlPipe;
        s.pty = null;
        s.ctrlPipe = null;
        for (const stream of [ctrl, child?.stdin, child?.stdout, child?.stderr]) {
            try {
                stream?.destroy();
            } catch {
                /* 忽略 */
            }
        }
        if (child) {
            try {
                child.kill("SIGKILL");
            } catch {
                /* 忽略 */
            }
        }
    }

    function endSession(s, { reason = null } = {}) {
        if (s.ended) return;
        s.ended = true;
        if (s.retentionTimer) clearTimeout(s.retentionTimer);
        s.retentionTimer = null;
        const conn = s.attachedConn;
        s.attachedConn = null;
        if (conn) {
            conn.s = null;
            conn.ptyEnded = true;
            if (reason !== null && !conn.appCloseSent && conn.ws.readyState === 1) {
                conn.appCloseSent = true;
                conn.ws.send(closeFrame(reason), { binary: true });
            }
            try {
                conn.ws.close(1000);
            } catch {
                /* 忽略 */
            }
        }
        killPty(s);
    }

    function appendRing(s, chunk) {
        const buf = Buffer.from(chunk);
        const merged = Buffer.concat([s.data, buf]);
        if (merged.length > retainBytes) {
            const drop = merged.length - retainBytes;
            s.data = merged.subarray(drop);
            s.baseOffset += BigInt(drop);
        } else {
            s.data = merged;
        }
        if (s.attachedConn) {
            s.attachedConn.liveQueue.push(buf);
            pump(s.attachedConn);
        }
    }

    function createShellSession(nodeId, cols, rows) {
        const s = {
            id: newSessionId(),
            token: newToken(),
            nodeId,
            cols,
            rows,
            baseOffset: 0n,
            data: Buffer.alloc(0),
            pty: null,
            ctrlPipe: null,
            attachedConn: null,
            ended: false,
            detachedAt: null,
            retentionTimer: null,
        };
        sshSessions.set(s.id, s);
        if (spawnShell) {
            const child = spawn("python3", ["-u", PTY_HELPER, String(cols), String(rows)], {
                stdio: ["pipe", "pipe", "pipe", "pipe"],
            });
            s.pty = child;
            s.ctrlPipe = child.stdio[3];
            child.stdout.on("data", (chunk) => appendRing(s, chunk));
            child.stderr.on("data", (chunk) => appendRing(s, chunk));
            // 用 'close' 而不是 'exit'：确保 bash 最后的 logout 字节已经过 stdout 排空、stdio 管道已关闭
            child.on("close", () => {
                s.ctrlPipe = null;
                try {
                    child.stdin?.destroy();
                } catch {
                    /* 忽略 */
                }
                if (s.ended) return;
                s.ended = true;
                if (s.retentionTimer) clearTimeout(s.retentionTimer);
                const conn = s.attachedConn;
                s.attachedConn = null;
                if (conn && !conn.appCloseSent) {
                    // 先把尚未消费的输出排空，再发送 shell_exit（对应文档 4.7）
                    conn.shellExitPending = true;
                    pump(conn);
                }
            });
            child.on("error", () => endSession(s, { reason: 2 }));
        }
        return s;
    }

    function sendAppClose(conn, reason) {
        if (conn.appCloseSent) return;
        conn.appCloseSent = true;
        if (conn.ws.readyState === 1) {
            conn.ws.send(closeFrame(reason), { binary: true });
            setTimeout(() => {
                try {
                    conn.ws.close(1000);
                } catch {
                    /* 忽略 */
                }
            }, 20);
        }
    }

    function pump(conn) {
        if (!conn || conn.ws.readyState !== 1 || conn.appCloseSent) return;
        while (conn.sendWindow > 0) {
            if (conn.replayRemaining > 0n) {
                const n = Number(
                    conn.replayRemaining < BigInt(Math.min(65536, conn.sendWindow))
                        ? conn.replayRemaining
                        : BigInt(Math.min(65536, conn.sendWindow)),
                );
                const slice = conn.replaySource.subarray(conn.replaySent, conn.replaySent + n);
                conn.replaySent += n;
                conn.replayRemaining -= BigInt(n);
                conn.sendWindow -= n;
                conn.ws.send(dataFrame(slice), { binary: true });
                continue;
            }
            conn.replayDone = true; // replay 字节已全部交给 WS 发送
            if (conn.liveQueue.length > 0) {
                const head = conn.liveQueue[0];
                const n = Math.min(head.length, conn.sendWindow, 65536);
                const slice = head.subarray(0, n);
                conn.liveQueue[0] = head.subarray(n);
                if (conn.liveQueue[0].length === 0) conn.liveQueue.shift();
                conn.sendWindow -= n;
                conn.ws.send(dataFrame(slice), { binary: true });
                continue;
            }
            if (conn.shellExitPending) {
                conn.appCloseSent = true;
                conn.ws.send(closeFrame(3), { binary: true });
                try {
                    conn.ws.close(1000);
                } catch {
                    /* 忽略 */
                }
            }
            return;
        }
    }

    function handleSshMessage(conn, data, isBinary) {
        const { ws, nodeId } = conn;

        if (!conn.openHandled) {
            conn.openHandled = true;
            clearTimeout(conn.openTimer);
            conn.openTimer = null;
            if (isBinary || typeof data.toString !== "function") {
                rejectOpen(conn, "invalid_request", nodeId);
                return;
            }
            const text = data.toString("utf8");
            if (Buffer.byteLength(text, "utf8") > 8192) {
                conn.openLogEntry = { nodeId, mode: null, result: "too_large" };
                openLog.push(conn.openLogEntry);
                ws.close(1008);
                return;
            }
            let open;
            try {
                open = JSON.parse(text);
            } catch {
                open = null;
            }
            const result = validateAndOpen(conn, open, text, nodeId);
            conn.lastOpenResult = result;
        }

        if (!conn.readySent || conn.appCloseSent) return;
        if (!isBinary) return; // Ready 后没有文本帧

        let decoded;
        try {
            decoded = decodeClientFrame(data);
        } catch {
            sendAppClose(conn, 4);
            return;
        }
        const { type, body } = decoded;
        const s = conn.s;

        // 服务端在 replay 发送阶段收到 DATA：protocol_error（文档 6.2）
        if (type === T.DATA && !conn.replayDone) {
            sendAppClose(conn, 4);
            return;
        }

        switch (type) {
            case T.READY:
                sendAppClose(conn, 4); // 前端不得发送 Ready
                return;
            case T.DATA: {
                if (!s || s.ended || !s.pty) return;
                if (body.length > conn.inWindow) {
                    sendAppClose(conn, 4);
                    return;
                }
                conn.inWindow -= body.length;
                const n = body.length;
                s.pty.stdin.write(body, () => {
                    if (conn.ws.readyState === 1 && !conn.appCloseSent && n > 0) {
                        conn.inWindow = Math.min(REMOTE_INPUT_WINDOW, conn.inWindow + n);
                        conn.ws.send(creditFrame(n), { binary: true });
                    }
                });
                return;
            }
            case T.RESIZE: {
                const cols = body.readUInt16BE(0);
                const rows = body.readUInt16BE(2);
                if (cols < 1 || cols > 1000 || rows < 1 || rows > 1000) {
                    sendAppClose(conn, 4);
                    return;
                }
                if (s) {
                    s.cols = cols;
                    s.rows = rows;
                    try {
                        s.ctrlPipe?.write(`${cols} ${rows}\n`);
                    } catch {
                        /* 忽略 */
                    }
                }
                return;
            }
            case T.CREDIT: {
                const delta = body.readUInt32BE(0);
                if (delta < 1 || conn.sendWindow + delta > 16777216) {
                    sendAppClose(conn, 4);
                    return;
                }
                conn.sendWindow += delta;
                pump(conn);
                return;
            }
            case T.PING:
                ws.send(frame(T.PONG), { binary: true });
                return;
            case T.PONG:
                conn.lastSeenAt = Date.now();
                return;
            case T.CLOSE: {
                const reason = body[0];
                if (reason < 0 || reason > 4) {
                    sendAppClose(conn, 4);
                    return;
                }
                conn.appCloseSent = true;
                if (reason === 1) {
                    counters.userTerminates += 1;
                    if (s) userTerminateIds.push(s.id);
                    if (s) endSession(s);
                } else if (s && s.attachedConn === conn) {
                    s.attachedConn = null;
                }
                try {
                    ws.close(1000);
                } catch {
                    /* 忽略 */
                }
                return;
            }
            default:
                sendAppClose(conn, 4);
        }
    }

    function rejectOpen(conn, code, nodeId) {
        const entry = { nodeId, mode: null, result: code };
        openLog.push(entry);
        if (conn.ws.readyState === 1) {
            conn.ws.send(JSON.stringify({ error: code }));
            conn.ws.close(1008);
        }
    }

    function validateAndOpen(conn, open, rawText, nodeId) {
        const logBase = {
            nodeId,
            mode: open?.mode || null,
            hasTotp: Boolean(open?.totp),
            hasToken: Boolean(open?.resume_token),
            hasSessionId: Boolean(open?.session_id),
            sessionId: open?.session_id || null,
        };
        const finish = (code, s = null) => {
            openLog.push({ ...logBase, result: code });
            if (code !== "ready") {
                if (conn.ws.readyState === 1) {
                    conn.ws.send(JSON.stringify({ error: code }));
                    conn.ws.close(1008);
                }
                return false;
            }
            setupReady(conn, open, s);
            return true;
        };

        if (forcedNextOpenError) {
            const forced = forcedNextOpenError;
            forcedNextOpenError = null;
            return finish(forced);
        }
        if (!open || typeof open !== "object" || Array.isArray(open)) {
            return finish("invalid_request");
        }
        if (open.version !== 2) return finish("unsupported_version");
        if (open.caps !== undefined && (!Number.isInteger(open.caps) || open.caps < 0)) {
            return finish("invalid_request");
        }
        if (open.mode !== "new" && open.mode !== "attach") {
            return finish(open.mode === "multiplex" ? "unsupported_mode" : "invalid_request");
        }
        if (
            !Number.isInteger(open.cols) ||
            !Number.isInteger(open.rows) ||
            open.cols < 1 ||
            open.cols > 1000 ||
            open.rows < 1 ||
            open.rows > 1000
        ) {
            return finish("invalid_request");
        }
        const initWin = open.initial_window ?? DEFAULT_OPEN_WINDOW;
        if (!Number.isInteger(initWin) || initWin < 1 || initWin > 16777216) {
            return finish("invalid_request");
        }

        // 从原始 JSON 文本提取精确 BigInt output_offset，避免 >2^53 精度丢失
        const m = /"output_offset"\s*:\s*(\d+)\s*(?=[,}])/.exec(rawText);
        let offset = 0n;
        if (open.output_offset !== undefined) {
            if (!Number.isInteger(open.output_offset) || open.output_offset < 0 || !m) {
                return finish("invalid_request");
            }
            offset = BigInt(m[1]);
            if (open.output_offset !== Number(offset)) {
                // 大整数 Number 表示四舍五入，只要文本是合法整数即可；>2^53 由 BigInt(m[1]) 为准
            }
            if (offset > 0xffffffffffffffffn) return finish("invalid_request");
        }

        const totp = typeof open.totp === "string" ? open.totp : "";
        const token = typeof open.resume_token === "string" ? open.resume_token : "";
        if ((open.totp != null && typeof open.totp !== "string") || Buffer.byteLength(totp) > 16) {
            return finish("invalid_request");
        }

        if (open.mode === "new") {
            if (token || open.session_id != null || (open.output_offset !== undefined && offset !== 0n)) {
                return finish("invalid_request");
            }
            if (!totp) return finish("invalid_request");
            if (Date.now() < lockedUntil) return finish("locked");
            const v = verifyTotpCode(totp);
            if (!v.ok) return finish(v.error);
            let liveCount = 0;
            for (const item of sshSessions.values()) if (!item.ended) liveCount++;
            if (liveCount >= maxNewSessions) return finish("limit_reached");
            counters.totpNew += 1;
            const s = createShellSession(nodeId, open.cols, open.rows);
            // 新终端的输出从 0 开始；远端可先于 READY 输出少量 shell 提示符，属于实时输出而非 replay
            const end = s.baseOffset + BigInt(s.data.length);
            return finish("ready", { s, reattached: false, offset: end, preReplayEnd: end });
        }

        // attach
        if (typeof open.session_id !== "string" || !/^[0-9a-f]{32}$/.test(open.session_id)) {
            return finish("invalid_request");
        }
        if ((token ? 1 : 0) + (totp ? 1 : 0) !== 1) {
            return finish("invalid_request");
        }
        const s = sshSessions.get(open.session_id);
        if (!s || s.ended) return finish("auth_failed");

        if (token) {
            // 有效恢复令牌接管不受 TOTP 锁定影响，也不清除锁定
            if (token !== s.token || token.length !== 64) return finish("auth_failed");
            counters.tokenAttaches += 1;
            return finish("ready", { s, reattached: true, offset, preReplayEnd: s.baseOffset + BigInt(s.data.length) });
        }

        // TOTP 接管：与新建共享锁定与一次性步限制
        if (Date.now() < lockedUntil) return finish("locked");
        const v = verifyTotpCode(totp);
        if (!v.ok) return finish(v.error);
        s.token = newToken(); // 新令牌替换旧令牌，旧令牌立即失效
        counters.totpAttaches += 1;
        return finish("ready", { s, reattached: true, offset, preReplayEnd: s.baseOffset + BigInt(s.data.length) });
    }

    function setupReady(conn, open, payload) {
        const { s, reattached, offset } = payload;
        // 新会话在连接前可能已产生提示符输出：新建以会话当前已有内容为起点（replay 为 0 对应规范 3.1）
        const isNew = !reattached;
        if (s.attachedConn && s.attachedConn !== conn) {
            const old = s.attachedConn;
            s.attachedConn = null;
            old.s = null;
            try {
                old.ws.close(1000); // 旧连接失效（多连接互斥接管）
            } catch {
                /* 忽略 */
            }
        }
        if (s.retentionTimer) clearTimeout(s.retentionTimer);
        s.retentionTimer = null;
        s.detachedAt = null;

        let start = s.baseOffset;
        let end = s.baseOffset + BigInt(s.data.length);
        let repOff;
        let repSize;
        let replayBuf;
        if (isNew) {
            // 新建模式 replay_offset = 0 / replay_size = 0（规范 3.1），已有提示符字节作为实时输出追加
            repOff = 0n;
            repSize = 0n;
            replayBuf = Buffer.alloc(0);
            start = 0n;
            if (s.data.length > 0) conn.liveQueue.push(Buffer.from(s.data));
        } else {
            repOff = offset >= start && offset <= end ? offset : start;
            repSize = end - repOff;
            const fromIdx = Number(repOff - start);
            const toIdx = Number(end - start);
            replayBuf = Buffer.from(s.data.subarray(fromIdx, toIdx));
        }

        // 同步绑定当前连接（JS 单线程保证与 PTY 事件不交错）
        s.attachedConn = conn;
        conn.s = s;
        conn.readySent = true;
        conn.replaySource = replayBuf;
        conn.replaySent = 0;
        conn.replayRemaining = repSize;
        conn.replayDone = repSize === 0n;
        conn.liveQueue = conn.liveQueue || [];
        conn.sendWindow = open.initial_window ?? DEFAULT_OPEN_WINDOW;
        conn.inWindow = REMOTE_INPUT_WINDOW;

        conn.readyInfo = {
            sessionId: s.id,
            resumeToken: s.token, // 仅内存/测试内部使用，不写日志
            replayOffset: repOff.toString(),
            replaySize: repSize.toString(),
            reattached,
        };
        conn.ws.send(
            encodeReady({
                reattached,
                caps: 3,
                initialWindow: REMOTE_INPUT_WINDOW,
                sessionId: s.id,
                resumeToken: s.token,
                replayOffset: repOff,
                replaySize: repSize,
            }),
            { binary: true },
        );
        setImmediate(() => pump(conn));
    }

    const wss = new WebSocketServer({ noServer: true, maxPayload: 69640 });

    const rawSockets = new Set();
    const server = http.createServer(async (req, res) => {
        let url;
        try {
            url = new URL(req.url, "http://localhost");
        } catch {
            res.writeHead(400).end();
            return;
        }
        const pathname = url.pathname;
        const method = req.method || "GET";

        try {
            // ---- 自动化测试夹具接口（非 Bling 生产协议） ----
            if (pathname.startsWith("/__test/")) {
                if (pathname === "/__test/next-totp" && method === "POST") {
                    // 推进测试时钟到下一个未使用的 30s 步，确保多标签连续用 TOTP 不等待真实 30s
                    const currentStep = stepAt(nowMs());
                    const maxUsed = usedSteps.size ? Math.max(...usedSteps) : currentStep - 1;
                    const targetStep = Math.max(currentStep + 1, maxUsed + 1);
                    clockOffsetMs += (targetStep - currentStep) * 30000 + 15000;
                    const code = totpAt(totpSecret, nowMs(), { digits: totpDigits });
                    sendJson(res, 200, { totp: code, step: stepAt(nowMs()) });
                    return;
                }
                if (pathname === "/__test/drop-ssh" && method === "POST") {
                    let dropped = 0;
                    for (const conn of sshConns()) {
                        if (conn.ws.readyState === 1) {
                            dropped += 1;
                            conn.ws.terminate(); // 模拟底层 TCP 突然中断：无应用层 CLOSE、1006
                        }
                    }
                    counters.abruptDrops += dropped;
                    sendJson(res, 200, { dropped });
                    return;
                }
                if (pathname === "/__test/fail-next-open" && method === "POST") {
                    const body = await readBody(req).catch(() => Buffer.from("{}"));
                    let code = "unavailable";
                    try {
                        code = JSON.parse(body.toString() || "{}").code || "unavailable";
                    } catch {
                        /* 默认 unavailable */
                    }
                    forcedNextOpenError = code;
                    sendJson(res, 200, { ok: true });
                    return;
                }
                if (pathname === "/__test/auth-storage" && method === "POST") {
                    const body = await readBody(req).catch(() => Buffer.from("{}"));
                    authStorageDown = Boolean(JSON.parse(body.toString() || "{}").down);
                    sendJson(res, 200, { down: authStorageDown });
                    return;
                }
                if (pathname === "/__test/expire-cookies" && method === "POST") {
                    webSessions.clear();
                    sendJson(res, 200, { ok: true });
                    return;
                }
                if (pathname === "/__test/reset-security" && method === "POST") {
                    usedSteps.clear();
                    totpFailures = 0;
                    lockedUntil = 0;
                    sendJson(res, 200, { ok: true });
                    return;
                }
                if (pathname === "/__test/inject-output" && method === "POST") {
                    const raw = await readBody(req).catch(() => Buffer.from("{}"));
                    let payload = {};
                    try {
                        payload = JSON.parse(raw.toString() || "{}");
                    } catch {
                        payload = {};
                    }
                    const s = sshSessions.get(payload.sessionId);
                    if (!s || s.ended) {
                        sendJson(res, 404, { ok: false });
                        return;
                    }
                    appendRing(s, Buffer.from(String(payload.text || ""), "utf8"));
                    sendJson(res, 200, { ok: true, bytes: s.data.length });
                    return;
                }
                if (pathname === "/__test/state" && method === "GET") {
                    const sessions = [];
                    for (const s of sshSessions.values()) {
                        sessions.push({
                            id: s.id,
                            nodeId: s.nodeId,
                            ended: s.ended,
                            attached: Boolean(s.attachedConn),
                            cols: s.cols,
                            rows: s.rows,
                            endOffset: (s.baseOffset + BigInt(s.data.length)).toString(),
                        });
                    }
                    sendJson(res, 200, {
                        authMode,
                        counters,
                        userTerminateIds,
                        sessions,
                        openLog,
                        onlineWebSessions: webSessions.size,
                    });
                    return;
                }
                res.writeHead(404).end();
                return;
            }

            // ---- 认证接口 ----
            if (pathname.startsWith("/api/v1/auth/")) {
                if (authMode === "none") {
                    res.writeHead(403, { "Content-Length": 0, "Cache-Control": "no-store" });
                    res.end();
                    return;
                }
                if (pathname === "/api/v1/auth/login" && method === "POST") {
                    if (!originOk(req, true)) {
                        res.writeHead(403, {
                            "Content-Type": "application/problem+json",
                            "Cache-Control": "no-store",
                        });
                        res.end(JSON.stringify(problemObject(403, "forbidden_origin")));
                        return;
                    }
                    if (busyAuth) {
                        res.writeHead(503, {
                            "Content-Type": "application/problem+json",
                            "Retry-After": "1",
                        });
                        res.end(JSON.stringify(problemObject(503, "auth_busy")));
                        return;
                    }
                    const ct = req.headers["content-type"] || "";
                    if (!ct.includes("application/json")) {
                        sendProblem(res, 400, "invalid_content_type");
                        return;
                    }
                    let raw;
                    try {
                        raw = await readBody(req, 4096);
                    } catch {
                        sendProblem(res, 413, "payload_too_large");
                        return;
                    }
                    let body;
                    try {
                        body = JSON.parse(raw.toString("utf8"));
                    } catch {
                        sendProblem(res, 400, "invalid_request");
                        return;
                    }
                    if (
                        !body ||
                        typeof body.username !== "string" ||
                        !body.username ||
                        typeof body.password !== "string" ||
                        !body.password
                    ) {
                        sendProblem(res, 400, "invalid_request");
                        return;
                    }
                    if (
                        !(body.username in users) ||
                        users[body.username] !== body.password
                    ) {
                        counters.loginFail += 1;
                        sendProblem(res, 401, "invalid_credentials");
                        return;
                    }
                    // 若携带旧 Cookie，成功登录替换并撤销旧会话
                    const prev = sessionFromCookie(req);
                    if (prev) webSessions.delete(prev.token);
                    const token = newToken();
                    webSessions.set(token, {
                        username: body.username,
                        idleExpiresMs: Date.now() + 90 * 86400000,
                        expiresMs: null,
                    });
                    counters.loginOk += 1;
                    res.writeHead(200, {
                        "Content-Type": "application/json",
                        "Set-Cookie": cookieString(token, 90 * 86400),
                        "Cache-Control": "no-store",
                    });
                    res.end(JSON.stringify({ data: { username: body.username } }));
                    return;
                }

                if (pathname === "/api/v1/auth/me" && method === "GET") {
                    const s = sessionFromCookie(req);
                    if (!s) {
                        sendProblem(res, 401, "unauthorized");
                        return;
                    }
                    sendJson(res, 200, {
                        data: {
                            username: s.username,
                            idle_expires_ms: s.idleExpiresMs,
                            expires_ms: s.expiresMs,
                        },
                    });
                    return;
                }

                if (pathname === "/api/v1/auth/logout" && method === "POST") {
                    if (!originOk(req, true)) {
                        res.writeHead(403, {
                            "Content-Type": "application/problem+json",
                            "Cache-Control": "no-store",
                        });
                        res.end(JSON.stringify(problemObject(403, "forbidden_origin")));
                        return;
                    }
                    if (authStorageDown) {
                        // 存储不可用：绝不清除 Cookie、绝不返回成功
                        res.writeHead(503, {
                            "Content-Type": "application/problem+json",
                            "Cache-Control": "no-store",
                        });
                        res.end(JSON.stringify(problemObject(503, "auth_storage_unavailable")));
                        return;
                    }
                    const s = sessionFromCookie(req);
                    if (s) webSessions.delete(s.token);
                    res.writeHead(200, {
                        "Content-Type": "application/json",
                        "Set-Cookie": cookieString("", 0),
                        "Cache-Control": "no-store",
                    });
                    res.end(JSON.stringify({ data: { ok: true } }));
                    return;
                }

                if (pathname === "/api/v1/auth/logout-all" && method === "POST") {
                    if (!originOk(req, true)) {
                        res.writeHead(403, {
                            "Content-Type": "application/problem+json",
                            "Cache-Control": "no-store",
                        });
                        res.end(JSON.stringify(problemObject(403, "forbidden_origin")));
                        return;
                    }
                    const s = sessionFromCookie(req);
                    if (!s) {
                        sendProblem(res, 401, "unauthorized");
                        return;
                    }
                    if (authStorageDown) {
                        res.writeHead(503, {
                            "Content-Type": "application/problem+json",
                            "Cache-Control": "no-store",
                        });
                        res.end(JSON.stringify(problemObject(503, "auth_storage_unavailable")));
                        return;
                    }
                    const revoked = webSessions.size;
                    webSessions.clear();
                    res.writeHead(200, {
                        "Content-Type": "application/json",
                        "Set-Cookie": cookieString("", 0),
                        "Cache-Control": "no-store",
                    });
                    res.end(JSON.stringify({ data: { revoked } }));
                    return;
                }

                res.writeHead(403, { "Content-Length": 0 });
                res.end();
                return;
            }

            // ---- 节点只读 HTTP 接口 ----
            const isProtectedRead = authMode === "all";
            if (isProtectedRead && pathname.startsWith("/api/v1/nodes")) {
                if (!sessionFromCookie(req)) {
                    sendProblem(res, 401, "unauthorized");
                    return;
                }
            }

            if (pathname === "/api/v1/nodes" && method === "GET") {
                const snap = makeSnapshot();
                sendJson(res, 200, {
                    updated: snap.updated,
                    nodes: snap.servers.map((s, idx) => ({
                        id: s.id,
                        online: s.status.network.ip_probe.ipv4.online,
                        metadata: s.metadata,
                        order: idx,
                    })),
                });
                return;
            }
            if (pathname === "/api/v1/nodes/stats" && method === "GET") {
                sendJson(res, 200, makeSnapshot());
                return;
            }
            if (pathname.startsWith("/api/v1/nodes/") && pathname.includes("/history/") && method === "GET") {
                const after = pathname.slice("/api/v1/nodes/".length);
                const histIdx = after.indexOf("/history/");
                let nodeKey = "";
                try {
                    nodeKey = decodeURIComponent(after.slice(0, histIdx));
                } catch {
                    sendProblem(res, 400, "invalid_request");
                    return;
                }
                const tail = after.slice(histIdx + "/history/".length);
                const q = url.searchParams;
                const from = Number(q.get("from_ms"));
                const to = Number(q.get("to_ms"));
                if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
                    sendProblem(res, 400, "invalid_range");
                    return;
                }
                const isDays = tail === "traffic/days";
                const isTraffic = tail === "traffic" || isDays;
                const resSec = Number(q.get("resolution_s") || (isDays ? 86400 : 60));
                if (!isTraffic) {
                    const rs = Number(q.get("resolution_s"));
                    if (rs !== 60 && rs !== 3600) {
                        sendProblem(res, 400, "invalid_resolution");
                        return;
                    }
                    if (to - from > (rs === 60 ? 86400000 : 5184000000)) {
                        sendProblem(res, 400, "range_too_large");
                        return;
                    }
                }
                const stepMs = isDays ? 86400000 : resSec * 1000;
                const start = isDays ? Math.floor(from / stepMs) * stepMs : Math.ceil(from / stepMs) * stepMs;
                const points = [];
                let i = 0;
                for (let t = start; t < to && i < 2000; t += stepMs, i++) {
                    if (t < from) continue;
                    const wave = Math.sin(t / 420000) * 10 + Math.cos(t / 150000) * 4;
                    if (isDays) {
                        points.push({
                            day: new Date(t).toISOString().slice(0, 10),
                            rx_mib: 120 + (i % 7) * 18,
                            tx_mib: 12 + (i % 5) * 3,
                        });
                    } else if (isTraffic) {
                        points.push({ at_ms: t, rx_mib: 4.2 + Math.abs(wave) * 0.3, tx_mib: 1.2 + Math.abs(wave) * 0.1 });
                    } else if (tail === "load") {
                        if (q.get("window_ms") !== null) {
                            points.push({ at_ms: t, load: 0.5 + Math.max(0, wave) * 0.05 });
                        }
                    } else if (tail.startsWith("probes")) {
                        const ms = Math.max(2, 25 + wave);
                        points.push({
                            at_ms: t,
                            latency_ms: ms,
                            min_latency_ms: ms - 3,
                            max_latency_ms: ms + 4,
                            latency_variance_ms2: 1.8,
                            packet_loss_percent: i % 37 === 0 ? 5 : 0,
                        });
                    } else {
                        points.push({
                            at_ms: t,
                            cpu_percent: 18 + wave,
                            memory_percent: 38 + Math.sin(t / 900000) * 3,
                            disk_percent: 28.1,
                            rx_bytes_per_second: 120000 + Math.abs(wave) * 8000,
                            tx_bytes_per_second: 45000 + Math.abs(wave) * 3000,
                            processes: 102 + Math.round(wave),
                            threads: 420,
                            ipv4_tcp: 40 + Math.round(wave),
                            ipv4_udp: 12,
                            ipv6_tcp: 5,
                            ipv6_udp: 1,
                        });
                    }
                }
                sendJson(res, 200, {
                    data: {
                        node_key: nodeKey,
                        ...(isTraffic ? {} : { interval_seconds: resSec }),
                        points,
                    },
                    meta: { from_ms: from, to_ms: to, generated_at_ms: Date.now() },
                });
                return;
            }

            // ---- 静态前端文件（可选 staticDir，用于单源构建产物测试） ----
            if (staticDir && method === "GET") {
                const safeRel = decodeURIComponent(pathname).replace(/^\/+/, "");
                let filePath = path.resolve(staticDir, safeRel || "index.html");
                const rootPath = path.resolve(staticDir);
                if (!filePath.startsWith(rootPath)) {
                    res.writeHead(403).end();
                    return;
                }
                if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
                    filePath = path.join(rootPath, "index.html");
                }
                if (fs.existsSync(filePath)) {
                    res.writeHead(200, {
                        "Content-Type": mimeType(filePath),
                        "Cache-Control": "no-cache",
                    });
                    fs.createReadStream(filePath).pipe(res);
                    return;
                }
            }

            res.writeHead(404, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ code: "not_found" }));
        } catch (err) {
            console.error("[mock-server] HTTP error", err);
            if (!res.headersSent) res.writeHead(500).end();
        }
    });

    server.on("connection", (socket) => {
        rawSockets.add(socket);
        socket.on("close", () => rawSockets.delete(socket));
    });

    const sshConnsSet = new Set();
    function sshConns() {
        return sshConnsSet;
    }

    server.on("upgrade", (req, socket, head) => {
        const url = new URL(req.url || "/", "http://localhost");
        const p = url.pathname;

        // 统计 WS：/api/v1/nodes/stream 与 /api/v1/nodes/stats 均支持
        if (p === "/api/v1/nodes/stream" || p === "/api/v1/nodes/stats") {
            if (authMode === "all") {
                if (!originOk(req, true)) {
                    rejectUpgrade(socket, 403, "forbidden_origin");
                    return;
                }
                if (!sessionFromCookie(req)) {
                    rejectUpgrade(socket, 401, "unauthorized");
                    return;
                }
            }
            wss.handleUpgrade(req, socket, head, (ws) => {
                statsClients.add(ws);
                let stopped = false;
                const push = () => {
                    if (ws.readyState === 1 && !stopped) ws.send(JSON.stringify(makeSnapshot()));
                };
                ws.on("message", (raw, isBinary) => {
                    if (isBinary) return;
                    try {
                        const m = JSON.parse(raw.toString());
                        if (m.command === "stop") stopped = true;
                        if (m.command === "start") {
                            stopped = false;
                            push();
                        }
                    } catch {
                        /* 忽略非 JSON */
                    }
                });
                ws.on("close", () => statsClients.delete(ws));
                push();
                const timer = setInterval(push, 1000);
                ws.on("close", () => clearInterval(timer));
            });
            return;
        }

        const match = /^\/api\/v1\/nodes\/([^/]+)\/ssh$/.exec(p);
        if (match) {
            if (url.search) {
                rejectUpgrade(socket, 400, null);
                return;
            }
            let nodeId = "";
            try {
                nodeId = decodeURIComponent(match[1]);
            } catch {
                rejectUpgrade(socket, 400, null);
                return;
            }
            if (!nodeId) {
                rejectUpgrade(socket, 400, null);
                return;
            }
            if (authMode !== "none") {
                if (!originOk(req, true)) {
                    rejectUpgrade(socket, 403, "forbidden_origin");
                    return;
                }
                if (!sessionFromCookie(req)) {
                    // 网站认证开启时：未登录直接 HTTP 401 拒绝握手，浏览器 WS 只能看到 onerror/onclose
                    rejectUpgrade(socket, 401, "unauthorized");
                    return;
                }
            }
            wss.handleUpgrade(req, socket, head, (ws) => {
                wsClients.add(ws);
                const conn = {
                    ws,
                    nodeId,
                    openHandled: false,
                    readySent: false,
                    replayDone: false,
                    replayRemaining: 0n,
                    replaySent: 0,
                    replaySource: Buffer.alloc(0),
                    liveQueue: [],
                    sendWindow: DEFAULT_OPEN_WINDOW,
                    inWindow: REMOTE_INPUT_WINDOW,
                    appCloseSent: false,
                    shellExitPending: false,
                    s: null,
                    openTimer: null,
                };
                sshConnsSet.add(conn);
                conn.openTimer = setTimeout(() => {
                    if (!conn.openHandled && ws.readyState === 1) {
                        ws.send(JSON.stringify({ error: "invalid_request" }));
                        ws.close(1008);
                    }
                }, 5000);
                ws.on("message", (data, isBinary) => handleSshMessage(conn, data, isBinary));
                ws.on("close", () => {
                    wsClients.delete(ws);
                    sshConnsSet.delete(conn);
                    clearTimeout(conn.openTimer);
                    const s = conn.s;
                    if (!closing && s && s.attachedConn === conn) {
                        s.attachedConn = null;
                        if (!s.ended) {
                            if (retentionMs <= 0) {
                                endSession(s); // 部署默认策略：断开即不保留会话
                            } else {
                                s.detachedAt = Date.now();
                                s.retentionTimer = setTimeout(() => {
                                    if (!s.attachedConn) endSession(s);
                                }, retentionMs);
                            }
                        }
                    }
                    conn.s = null;
                });
                ws.on("error", () => {});
            });
            return;
        }

        socket.write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        socket.destroy();
    });

    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(options.port ?? 0, options.host || "127.0.0.1", resolve);
    });
    const port = server.address().port;
    const url = `http://${options.host || "127.0.0.1"}:${port}`;

    return {
        server,
        port,
        url,
        authMode,
        close: async () => {
            closing = true;
            for (const conn of sshConnsSet) {
                clearTimeout(conn.openTimer);
                try {
                    conn.ws.terminate();
                } catch {
                    /* 忽略 */
                }
            }
            for (const s of sshSessions.values()) {
                if (s.retentionTimer) clearTimeout(s.retentionTimer);
                s.retentionTimer = null;
            }
            for (const ws of wsClients) ws.terminate();
            for (const ws of statsClients) ws.terminate();
            for (const s of sshSessions.values()) {
                if (s.retentionTimer) clearTimeout(s.retentionTimer);
                killPty(s);
            }
            wss.close();
            const closed = new Promise((resolve) => server.close(() => resolve()));
            for (const socket of [...rawSockets]) {
                try {
                    socket.destroy();
                } catch {
                    /* 忽略 */
                }
            }
            server.closeAllConnections?.();
            server.closeIdleConnections?.();
            await closed;
        },
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const args = Object.fromEntries(
        process.argv.slice(2).map((arg) => {
            const [k, ...rest] = arg.replace(/^--/, "").split("=");
            return [k, rest.length ? rest.join("=") : "true"];
        }),
    );
    const authMode = args.auth || process.env.MOCK_AUTH_MODE || "web";
    const port = Number(args.port || process.env.PORT || 8080);
    const staticArg = args.static;
    const staticDir = staticArg
        ? path.resolve(process.cwd(), staticArg === "true" ? "dist" : staticArg)
        : null;
    const srv = await createMockServer({
        port,
        host: args.host || "127.0.0.1",
        authMode,
        staticDir: staticDir && fs.existsSync(staticDir) ? staticDir : null,
        retentionMs: args.retention === "0" ? 0 : Number(args.retention || 120000),
    });
    console.log(`Mock Bling server listening on ${srv.url}`);
    console.log(`  authMode      = ${authMode} (none | web | all)`);
    console.log(`  网站账户       = admin / example-password`);
    console.log(`  测试 TOTP 密钥  = ${DEFAULT_TOTP_SECRET}（获取当前码: node test/server/totp.mjs）`);
    console.log(`  会话保留时间    = ${srv.server ? (args.retention === "0" ? "不保留（模拟默认策略）" : "120 秒") : "-"}`);
    if (staticDir) console.log(`  静态目录       = ${staticDir}`);
}
