import test from "node:test";
import assert from "node:assert/strict";
import {
    login,
    fetchMe,
    logout,
    logoutAll,
} from "../web/js/auth/api.js";

function jsonRes(status, body, ct = "application/json") {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": ct },
    });
}

test("登录发送 JSON 且凭据按原值不 trim，credentials 为 same-origin", async (t) => {
    const calls = [];
    const mockFetch = async (url, init) => {
        calls.push([url, init]);
        return jsonRes(200, { data: { username: "admin" } });
    };
    const result = await login("admin", "  pass word  ", mockFetch);
    assert.equal(result.username, "admin");
    assert.equal(calls.length, 1);
    const [url, init] = calls[0];
    assert.equal(url, "/api/v1/auth/login");
    assert.equal(init.method, "POST");
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(init.body), { username: "admin", password: "  pass word  " });
    assert.equal(init.headers.Authorization, undefined); // 绝不使用 Bearer/Cookie 手工头
});

test("401 invalid_credentials / unauthorized 与 403 空体区分清楚", async () => {
    const badPass = async () => jsonRes(401, { code: "invalid_credentials" }, "application/problem+json");
    await assert.rejects(login("admin", "bad", badPass), (err) => {
        assert.equal(err.code, "invalid_credentials");
        assert.equal(err.status, 401);
        return true;
    });

    // 未启用认证：/auth/* 返回 403 + 严格空体
    const disabled = async () => new Response("", { status: 403 });
    await assert.rejects(fetchMe(disabled), (err) => err.code === "auth_disabled");
    const unauth = async () => jsonRes(401, { code: "unauthorized" }, "application/problem+json");
    await assert.rejects(fetchMe(unauth), (err) => err.code === "unauthorized" && err.status === 401);
});

test("代理返回的 HTML / 空白 403 不能误认成认证未启用", async () => {
    for (const body of ["<html>forbidden</html>", " "]) {
        const proxy = async () => new Response(body, { status: 403, headers: { "Content-Type": "text/html" } });
        await assert.rejects(fetchMe(proxy), (err) => err.code === "http" && err.status === 403);
    }
});

test("/me 缺字段或时间非法视为异常响应", async () => {
    for (const data of [
        { username: "a" },
        { username: "a", idle_expires_ms: -1, expires_ms: null },
        { username: "a", idle_expires_ms: 5, expires_ms: 4 },
        { username: "", idle_expires_ms: 1, expires_ms: null },
    ]) {
        await assert.rejects(fetchMe(async () => jsonRes(200, { data })), (e) => e.code === "bad_response");
    }
    const ok = await fetchMe(async () => jsonRes(200, { data: { username: "a", idle_expires_ms: 1, expires_ms: null } }));
    assert.deepEqual(ok, { username: "a", idleExpiresMs: 1, expiresMs: null });
});

test("超过 4096 字节的登录体在本地拒绝", async () => {
    let called = false;
    await assert.rejects(
        login("a", "密".repeat(2000), async () => (called = true)),
        (e) => e.code === "payload_too_large",
    );
    assert.equal(called, false);
});

test("logout 遇到 503 auth_storage_unavailable 绝不当作退出成功", async () => {
    const down = async () =>
        jsonRes(
            503,
            { code: "auth_storage_unavailable" },
            "application/problem+json",
        );
    await assert.rejects(logout(down), (err) => {
        assert.equal(err.code, "auth_storage_unavailable");
        assert.equal(err.status, 503);
        return true;
    });

    const ok = async () => jsonRes(200, { data: { ok: true } });
    assert.equal(await logout(ok), true);

    const all = async (url) => {
        assert.equal(url, "/api/v1/auth/logout-all");
        return jsonRes(200, { data: { revoked: 3 } });
    };
    assert.equal(await logoutAll(all), 3);
});

test("登录接口 200 非 JSON 或结构错误安全处理", async () => {
    const html = async () => new Response("<html>proxy login</html>", { headers: { "Content-Type": "text/html" } });
    await assert.rejects(login("a", "b", html), (e) => e.code === "bad_response");
});
