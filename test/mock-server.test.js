// 用独立的 Node ws 客户端连接模拟后端，交叉验证三种认证模式、HttpOnly Cookie、Origin、
// RFC 6238 TOTP、WebSSH v2 令牌/接管/轮换/终止语义以及真实 bash PTY。
import test from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { createMockServer } from "./server/mock-server.mjs";
import { totpAt, DEFAULT_TOTP_SECRET } from "./server/totp.mjs";
import { T, dataFrame, closeFrame } from "./server/codec.mjs";

function frame(type, body = Buffer.alloc(0)) {
    const h = Buffer.alloc(8);
    h[0] = 2;
    h[1] = type;
    return Buffer.concat([h, body]);
}

function httpReq(base, path, { method = "GET", headers = {}, body } = {}) {
    return fetch(base + path, { method, headers, body, redirect: "manual" }).then(async (res) => ({
        status: res.status,
        headers: res.headers,
        body: await res.text(),
    }));
}

async function doLogin(base, password = "example-password") {
    const res = await httpReq(base, "/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ username: "admin", password }),
    });
    const cookie = res.headers.get("set-cookie") || "";
    return { res, cookieHeader: cookie, cookiePair: cookie ? cookie.split(";")[0] : "" };
}

async function getFreshTotp(base) {
    const res = await httpReq(base, "/__test/next-totp", { method: "POST", body: "{}" });
    return JSON.parse(res.body).totp;
}

function openWs(base, path, { cookie = "", origin = base, headers = {} } = {}) {
    return new Promise((resolve) => {
        const ws = new WebSocket(base.replace("http", "ws") + path, {
            headers: {
                ...(origin ? { Origin: origin } : {}),
                ...(cookie ? { Cookie: cookie } : {}),
                ...headers,
            },
        });
        ws.once("open", () => resolve({ upgraded: true, ws }));
        ws.once("unexpected-response", (req, res) => {
            res.resume();
            resolve({ upgraded: false, status: res.statusCode, ws });
        });
        ws.once("error", () => {});
    });
}

function nextMsg(ws, label = "msg", timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("ws message timeout at: " + label)), timeoutMs);
        ws.once("message", (data, isBinary) => {
            clearTimeout(timer);
            resolve(
                isBinary
                    ? { binary: true, data: Buffer.from(data) }
                    : { binary: false, text: data.toString() },
            );
        });
    });
}

test("RFC 6238 官方向量（SHA1 8 位）", () => {
    assert.equal(totpAt(DEFAULT_TOTP_SECRET, 59000, { digits: 8 }), "94287082");
    assert.equal(totpAt(DEFAULT_TOTP_SECRET, 1111111109000, { digits: 8 }), "07081804");
});

test("三种认证模式与 /auth/* 403 空体语义矩阵", async (t) => {
    const sNone = await createMockServer({ authMode: "none" });
    const sWeb = await createMockServer({ authMode: "web" });
    const sAll = await createMockServer({ authMode: "all" });
    t.after(async () => {
        await Promise.all([sNone.close(), sWeb.close(), sAll.close()]);
    });

    const meNone = await httpReq(sNone.url, "/api/v1/auth/me");
    assert.equal(meNone.status, 403);
    assert.equal(meNone.body, ""); // 空体，不是 unauthorized JSON
    const wNone = await openWs(sNone.url, "/api/v1/nodes/sg-edge-01/ssh");
    assert.equal(wNone.upgraded, true);
    wNone.ws.close();

    assert.equal((await httpReq(sWeb.url, "/api/v1/nodes/stats")).status, 200);
    const sshUnauth = await openWs(sWeb.url, "/api/v1/nodes/sg-edge-01/ssh");
    assert.equal(sshUnauth.upgraded, false);
    assert.equal(sshUnauth.status, 401); // WebSSH 必须网站登录，但只读节点接口公开

    assert.equal((await httpReq(sAll.url, "/api/v1/nodes/stats")).status, 401);
    assert.equal(JSON.parse((await httpReq(sAll.url, "/api/v1/nodes/stats")).body).code, "unauthorized");
    assert.equal((await openWs(sAll.url, "/api/v1/nodes/stream")).status, 401);

    const badOrigin = await httpReq(sWeb.url, "/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
        body: JSON.stringify({ username: "admin", password: "example-password" }),
    });
    assert.equal(badOrigin.status, 403);
    assert.equal(JSON.parse(badOrigin.body).code, "forbidden_origin");
});

test("WebSSH 令牌接管不变令牌/忽略锁定，TOTP 接管轮换令牌，超大游标与终止语义", async (t) => {
    const s = await createMockServer({ authMode: "all", spawnShell: false });
    t.after(() => s.close());
    const { res, cookiePair, cookieHeader } = await doLogin(s.url);
    assert.equal(res.status, 200);
    assert.ok(cookiePair.startsWith("bling_session="));
    assert.match(cookieHeader, /HttpOnly/i);
    assert.match(cookieHeader, /SameSite=Lax/i);

    // 路径段只 decodeURIComponent 一次：tokyo-relay%2Fa -> id "tokyo-relay/a"
    const w1 = (await openWs(s.url, "/api/v1/nodes/tokyo-relay%2Fa/ssh", { cookie: cookiePair })).ws;
    const code1 = await getFreshTotp(s.url);
    w1.send(
        JSON.stringify({
            version: 2,
            caps: 3,
            mode: "new",
            totp: code1,
            initial_window: 65536,
            cols: 80,
            rows: 24,
        }),
    );
    const ready1 = await nextMsg(w1, "ready1");
    assert.equal(ready1.binary, true);
    assert.equal(ready1.data[1], T.READY);
    assert.equal(ready1.data.length, 129); // 8 + 121
    const body1 = ready1.data.subarray(8);
    const sessionId = body1.subarray(9, 41).toString("ascii");
    const token1 = body1.subarray(41, 105).toString("ascii");
    assert.match(sessionId, /^[0-9a-f]{32}$/);
    assert.match(token1, /^[0-9a-f]{64}$/);
    assert.equal(body1.readBigUInt64BE(105), 0n); // 新建 replay_offset = 0
    assert.equal(body1.readBigUInt64BE(113), 0n); // 新建 replay_size = 0

    // 重复使用同一个 TOTP 新建 -> 时间步已使用 -> auth_failed
    const wReuse = (await openWs(s.url, "/api/v1/nodes/sg-edge-01/ssh", { cookie: cookiePair })).ws;
    wReuse.send(
        JSON.stringify({
            version: 2,
            caps: 3,
            mode: "new",
            totp: code1,
            cols: 80,
            rows: 24,
        }),
    );
    const reuseErr = await nextMsg(wReuse, "reuseErr");
    assert.equal(JSON.parse(reuseErr.text).error, "auth_failed");
    wReuse.close();
    w1.close();
    await new Promise((r) => setTimeout(r, 50));

    // token attach：请求超大 >2^53 的未来游标（原始 JSON 未加引号整数），服务端按权威保留区间回到 start=0
    const w2 = (await openWs(s.url, "/api/v1/nodes/sg-edge-01/ssh", { cookie: cookiePair })).ws;
    w2.send(
        '{"version":2,"caps":3,"mode":"attach","session_id":"' +
            sessionId +
            '","resume_token":"' +
            token1 +
            '","initial_window":65536,"cols":80,"rows":24,"output_offset":9007199254740993}',
    );
    const ready2 = await nextMsg(w2, "ready2");
    assert.equal(ready2.data[1], T.READY);
    const body2 = ready2.data.subarray(8);
    assert.equal(body2[0] & 1, 1); // reattached = true
    assert.equal(body2.subarray(9, 41).toString("ascii"), sessionId);
    assert.equal(body2.subarray(41, 105).toString("ascii"), token1); // token 接管保持不变

    // PING -> PONG 应用层二进制帧（非 WS opcode ping）
    const pongP = nextMsg(w2);
    w2.send(frame(T.PING));
    const pong = await pongP;
    assert.equal(pong.data[1], T.PONG);

    // 规范：每个 WS 连接对应一个终端绑定。TOTP 接管必须新建一条 WebSocket 发 Open。
    w2.close();
    await new Promise((r) => setTimeout(r, 40));
    // TOTP 接管：必须换新码，接管成功轮换 resume_token，旧 token 立即失效
    const code2 = await getFreshTotp(s.url);
    const w2b = (await openWs(s.url, "/api/v1/nodes/sg-edge-01/ssh", { cookie: cookiePair })).ws;
    w2b.send(
        JSON.stringify({
            version: 2,
            caps: 3,
            mode: "attach",
            session_id: sessionId,
            totp: code2,
            initial_window: 65536,
            cols: 80,
            rows: 24,
            output_offset: 0,
        }),
    );
    const ready3 = await nextMsg(w2b, "ready3");
    const body3 = ready3.data.subarray(8);
    assert.equal(body3.subarray(9, 41).toString("ascii"), sessionId);
    const token2 = body3.subarray(41, 105).toString("ascii");
    assert.notEqual(token2, token1);
    w2b.close();
    await new Promise((r) => setTimeout(r, 40));

    const wOld = (await openWs(s.url, "/api/v1/nodes/sg-edge-01/ssh", { cookie: cookiePair })).ws;
    wOld.send(
        JSON.stringify({
            version: 2,
            caps: 3,
            mode: "attach",
            session_id: sessionId,
            resume_token: token1,
            cols: 80,
            rows: 24,
        }),
    );
    assert.equal(JSON.parse((await nextMsg(wOld, "oldTokenErr")).text).error, "auth_failed");

    const wTok = (await openWs(s.url, "/api/v1/nodes/sg-edge-01/ssh", { cookie: cookiePair })).ws;
    wTok.send(
        JSON.stringify({
            version: 2,
            caps: 3,
            mode: "attach",
            session_id: sessionId,
            resume_token: token2,
            cols: 80,
            rows: 24,
        }),
    );
    await nextMsg(wTok, "wTok ready");
    wTok.send(closeFrame(1)); // user_terminate：明确结束终端
    await new Promise((r) => setTimeout(r, 80));

    const st = JSON.parse((await httpReq(s.url, "/__test/state")).body);
    assert.ok(st.counters.userTerminates >= 1);
    assert.ok(st.userTerminateIds.includes(sessionId));

    const wAfter = (await openWs(s.url, "/api/v1/nodes/sg-edge-01/ssh", { cookie: cookiePair })).ws;
    wAfter.send(
        JSON.stringify({
            version: 2,
            caps: 3,
            mode: "attach",
            session_id: sessionId,
            resume_token: token2,
            cols: 80,
            rows: 24,
        }),
    );
    assert.equal(JSON.parse((await nextMsg(wAfter, "wAfter err")).text).error, "auth_failed");
});

test("真实 PTY bash 交互、普通断开不发 user_terminate 且遵循保留策略", async (t) => {
    const s = await createMockServer({ authMode: "web", retentionMs: 0 });
    t.after(() => s.close());
    const { cookiePair } = await doLogin(s.url);

    const w = (await openWs(s.url, "/api/v1/nodes/sg-edge-01/ssh", { cookie: cookiePair })).ws;
    const outputs = [];
    w.on("message", (d, isBinary) => {
        if (isBinary && d[1] === T.DATA) {
            outputs.push(d.subarray(8));
            // 模拟客户端消费输出后返还 CREDIT（此处每段都及时返还）
            w.send(creditFrameSafe(d.length - 8));
        }
    });
    function creditFrameSafe(n) {
        const b = Buffer.alloc(4);
        b.writeUInt32BE(n, 0);
        return frame(T.CREDIT, b);
    }
    w.send(
        JSON.stringify({
            version: 2,
            caps: 3,
            mode: "new",
            totp: await getFreshTotp(s.url),
            initial_window: 65536,
            cols: 80,
            rows: 24,
        }),
    );
    await waitFor(() => Buffer.concat(outputs).toString("utf8").includes("$"), 5000);
    w.send(dataFrame("printf 'MARKER_'$((6*7))'\\n'\n"));
    await waitFor(() => Buffer.concat(outputs).toString("utf8").includes("MARKER_42"), 5000);

    w.close(); // 普通关闭 WS，不发 CLOSE(1)
    await new Promise((r) => setTimeout(r, 200));
    const st = JSON.parse((await httpReq(s.url, "/__test/state")).body);
    assert.equal(st.counters.userTerminates, 0);
    assert.ok(st.sessions.some((s) => s.ended)); // retentionMs=0 时断开即结束，不可 attach
});

async function waitFor(fn, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 30));
    }
    if (!fn()) throw new Error("waitFor timeout");
}
