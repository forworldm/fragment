// 深度协议集成测试：replay 流控 CREDIT 与 replay 输入门禁、应用 CLOSE 原因、
// TOTP 一次性/锁定与 token 豁免、真实 PTY shell_exit(3) 不可恢复。
import test from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { createMockServer } from "./server/mock-server.mjs";
import { totpAt, DEFAULT_TOTP_SECRET } from "./server/totp.mjs";
import { T, dataFrame } from "./server/codec.mjs";

async function http(base, path, method = "GET", body) {
    const res = await fetch(base + path, {
        method,
        headers: body !== undefined ? { "Content-Type": "application/json" } : {},
        body,
    });
    return res.json();
}

async function waitFor(pred, label, timeoutMs = 4000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (pred()) return;
        await new Promise((r) => setTimeout(r, 15));
    }
    if (!pred()) throw new Error("waitFor timeout: " + label);
}

function creditBytes(delta) {
    const b = Buffer.alloc(12);
    b[0] = 2;
    b[1] = T.CREDIT;
    b.writeUInt32BE(delta, 8);
    return b;
}

/** 测试客户端封装：在 WebSocket open 之前挂好 message 监听，绝不漏帧。 */
class Client {
    constructor(ws) {
        this.ws = ws;
        this.openJson = null;
        this.texts = [];
        this.binaryTypes = [];
        this.ready = null;
        this.dataParts = [];
        this.appCloses = [];
        this.bytesTotal = 0;
        ws.on("message", (data, isBinary) => {
            if (!isBinary) {
                this.texts.push(data.toString());
                return;
            }
            const buf = Buffer.from(data);
            this.binaryTypes.push(buf[1]);
            if (buf[1] === T.READY) {
                const body = buf.subarray(8);
                this.ready = {
                    flags: body[0],
                    initialWindow: body.readUInt32BE(5),
                    sessionId: body.subarray(9, 41).toString("ascii"),
                    resumeToken: body.subarray(41, 105).toString("ascii"),
                    replayOffset: body.readBigUInt64BE(105),
                    replaySize: body.readBigUInt64BE(113),
                };
            } else if (buf[1] === T.DATA) {
                const body = buf.subarray(8);
                this.dataParts.push(Buffer.from(body));
                this.bytesTotal += body.length;
            } else if (buf[1] === T.CLOSE) {
                this.appCloses.push(buf[8]);
            }
        });
    }

    static connect(base, nodeId = "sg-edge-01") {
        return new Promise((resolve, reject) => {
            const url =
                base.replace("http", "ws") +
                `/api/v1/nodes/${encodeURIComponent(nodeId)}/ssh`;
            const ws = new WebSocket(url, { headers: { Origin: base } });
            ws.once("error", reject);
            ws.once("unexpected-response", (_req, res) =>
                reject(new Error("upgrade HTTP " + res.statusCode)),
            );
            ws.once("open", () => resolve(new Client(ws)));
        });
    }

    open(obj) {
        const { outputOffsetRaw, ...rest } = obj;
        if (outputOffsetRaw) {
            // 允许指定精确大整数 JSON 字面量字符串
            const json = JSON.stringify({
                version: 2,
                caps: 3,
                initial_window: 262144,
                cols: 90,
                rows: 28,
                ...rest,
            });
            this.ws.send(
                json.slice(0, -1) + `,"output_offset":${outputOffsetRaw}}`,
            );
        } else {
            this.ws.send(
                JSON.stringify({
                    version: 2,
                    caps: 3,
                    initial_window: 262144,
                    cols: 90,
                    rows: 28,
                    ...rest,
                }),
            );
        }
    }

    outputText() {
        return Buffer.concat(this.dataParts).toString("utf8");
    }

    sendData(text) {
        this.ws.send(dataFrame(text));
    }

    sendCredit(n) {
        this.ws.send(creditBytes(n));
    }

    close() {
        try {
            this.ws.close(1000);
        } catch {
            /* 忽略 */
        }
    }
}

test("replay 大于 initial_window 时按 CREDIT 分批推送、token 抖动恢复游标", async (t) => {
    const s = await createMockServer({
        authMode: "none",
        spawnShell: false,
        retentionMs: 60000,
    });
    t.after(() => s.close());

    // 1) 新建会话（Open initial_window = 32）
    const c1 = await Client.connect(s.url);
    const code1 = (await http(s.url, "/__test/next-totp", "POST", "{}")).totp;
    c1.open({ mode: "new", totp: code1, initial_window: 32 });
    await waitFor(() => c1.ready, "ready new");
    assert.equal(c1.ready.replaySize, 0n);
    const { sessionId, resumeToken } = c1.ready;
    c1.close();
    await new Promise((r) => setTimeout(r, 80));

    // 2) 断线期间远端产生 100 字节输出进入保留缓冲
    const text100 = "0123456789".repeat(10);
    await http(
        s.url,
        "/__test/inject-output",
        "POST",
        JSON.stringify({ sessionId, text: text100 }),
    );

    // 3) token attach output_offset=0 + Open initial_window=32：先收到恰好 32 字节后等待 CREDIT
    const c2 = await Client.connect(s.url);
    c2.open({
        mode: "attach",
        session_id: sessionId,
        resume_token: resumeToken,
        output_offset: 0,
        initial_window: 32,
    });
    await waitFor(() => c2.ready, "ready attach");
    assert.equal(c2.ready.flags & 1, 1);
    assert.equal(c2.ready.replaySize, 100n);
    await waitFor(() => c2.bytesTotal === 32, "first window 32 bytes");
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(c2.bytesTotal, 32, "耗尽 32 字节窗口后必须暂停，等前端消费返还 CREDIT");

    // 3a) 还在发 replay（剩 68 字节），如果前端立刻发输入 -> protocol_error(4)。用另一个连接验证，不影响当前窗口测试
    c2.sendCredit(30);
    await waitFor(() => c2.bytesTotal === 62, "after credit 30 -> 62");
    c2.sendCredit(200);
    await waitFor(() => c2.bytesTotal === 100, "after credit 200 -> 100");
    assert.equal(Buffer.concat(c2.dataParts).toString("utf8"), text100);

    // 4) 模拟 TCP 抖动断开（/__test/drop-ssh terminate，无 CLOSE 帧），再 attach 游标 40 -> replay 后 60 字节
    await http(s.url, "/__test/drop-ssh", "POST", "{}");
    await new Promise((r) => setTimeout(r, 100));
    const c3 = await Client.connect(s.url);
    c3.open({
        mode: "attach",
        session_id: sessionId,
        resume_token: resumeToken,
        output_offset: 40,
    });
    await waitFor(() => c3.ready, "ready c3");
    assert.equal(c3.ready.replayOffset, 40n);
    assert.equal(c3.ready.replaySize, 60n);
    await waitFor(() => c3.bytesTotal === 60, "tail replay 60");
    assert.equal(c3.outputText(), text100.slice(40));
    c3.close();
});

test("服务端严格拒绝 replay 阶段发来的 DATA（protocol_error CLOSE reason=4）", async (t) => {
    const s = await createMockServer({
        authMode: "none",
        spawnShell: false,
        retentionMs: 60000,
    });
    t.after(() => s.close());

    const c1 = await Client.connect(s.url);
    const code = (await http(s.url, "/__test/next-totp", "POST", "{}")).totp;
    c1.open({ mode: "new", totp: code, initial_window: 262144 });
    await waitFor(() => c1.ready, "ready c1");
    const { sessionId, resumeToken } = c1.ready;
    c1.close();
    await new Promise((r) => setTimeout(r, 60));

    // 放入 5000 字节保留输出，attach initial_window=16 保证 replay 持续很久不会瞬间发完
    await http(
        s.url,
        "/__test/inject-output",
        "POST",
        JSON.stringify({ sessionId, text: "x".repeat(5000) }),
    );
    const c2 = await Client.connect(s.url);
    let sentEarly = false;
    c2.ws.on("message", (d, isBin) => {
        if (isBin && Buffer.from(d)[1] === T.READY && !sentEarly) {
            sentEarly = true;
            // 故意在 replay 未完成时发送 DATA 输入
            c2.ws.send(dataFrame("illegal-input"));
        }
    });
    c2.open({
        mode: "attach",
        session_id: sessionId,
        resume_token: resumeToken,
        output_offset: 0,
        initial_window: 16,
    });
    await waitFor(() => c2.appCloses.includes(4), "CLOSE reason=4 (protocol_error)");
});

test("TOTP 时间步一次性、锁定后 token 仍可用、真实 PTY shell_exit(3) 不可恢复", async (t) => {
    const s = await createMockServer({
        authMode: "none",
        spawnShell: true,
        retentionMs: 60000,
    });
    t.after(() => s.close());

    // 真实 PTY 建立初始会话并获取令牌
    const c0 = await Client.connect(s.url);
    const code0 = (await http(s.url, "/__test/next-totp", "POST", "{}")).totp;
    c0.open({ mode: "new", totp: code0 });
    await waitFor(() => c0.ready, "ready c0");
    const { sessionId, resumeToken } = c0.ready;
    await waitFor(() => c0.outputText().includes("$"), "bash prompt");
    c0.close(); // 普通断开（非 user_terminate）
    await new Promise((r) => setTimeout(r, 100));

    // 重复同一个 TOTP 新建：时间步已使用 -> auth_failed
    const dup = await Client.connect(s.url);
    dup.open({ mode: "new", totp: code0 });
    await waitFor(() => dup.texts.length > 0, "dup rejected");
    assert.equal(JSON.parse(dup.texts[0]).error, "auth_failed");
    dup.close();

    // 连续 6 次错误验证码 -> 触发 locked
    for (let i = 0; i < 6; i++) {
        const info = await http(s.url, "/__test/next-totp", "POST", "{}");
        const step = info.step;
        const adj = new Set(
            [step - 1, step, step + 1].map((st) =>
                totpAt(DEFAULT_TOTP_SECRET, st * 30000, { digits: 6 }),
            ),
        );
        let bad = String((Number(info.totp) + 12345) % 1000000).padStart(6, "0");
        while (adj.has(bad)) bad = String((Number(bad) + 1) % 1000000).padStart(6, "0");
        const w = await Client.connect(s.url);
        w.open({ mode: "new", totp: bad });
        await waitFor(() => w.texts.length > 0, `bad totp ${i}`);
        assert.ok(["auth_failed", "locked"].includes(JSON.parse(w.texts[0]).error));
        w.close();
    }
    const wl = await Client.connect(s.url);
    wl.open({ mode: "new", totp: "999999" });
    await waitFor(() => wl.texts.length > 0, "locked check");
    assert.equal(JSON.parse(wl.texts[0]).error, "locked");
    wl.close();

    // 锁定中 token attach 仍然可用（同一 session_id、同一 resume_token）
    const wt = await Client.connect(s.url);
    wt.open({ mode: "attach", session_id: sessionId, resume_token: resumeToken, output_offset: 0 });
    await waitFor(() => wt.ready, "token attach while locked");
    assert.equal(wt.ready.sessionId, sessionId);
    assert.equal(wt.ready.resumeToken, resumeToken);

    // 在真实 PTY 里执行 exit -> 收到 shell_exit(3)，之后 attach 失败
    wt.sendData("exit\n");
    await waitFor(() => wt.appCloses.length > 0, "shell_exit close", 6000);
    assert.equal(wt.appCloses[0], 3);

    const wa = await Client.connect(s.url);
    wa.open({ mode: "attach", session_id: sessionId, resume_token: resumeToken, output_offset: 0 });
    await waitFor(() => wa.texts.length > 0, "attach after shell_exit fails");
    assert.equal(JSON.parse(wa.texts[0]).error, "auth_failed");
    wa.close();
});
