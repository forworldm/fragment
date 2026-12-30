import test from "node:test";
import assert from "node:assert/strict";
import {
    login,
    fetchMe,
    logout,
    logoutAll,
    probeWebsiteAuth,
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

    // 未启用认证：/auth/* 返回 403 + 空 body（text/plain 或无 json 头）
    const disabledMe = async () =>
        new Response("", { status: 403, headers: { "Content-Type": "text/plain" } });
    await assert.rejects(fetchMe(undefined, disabledMe), (err) => err.code === "auth_disabled");
    const probe = await probeWebsiteAuth(disabledMe);
    assert.equal(probe.state, "disabled"); // 不能当成“需要登录”

    const unauth = async () =>
        jsonRes(401, { code: "unauthorized" }, "application/problem+json");
    const p2 = await probeWebsiteAuth(unauth);
    assert.equal(p2.state, "unauthenticated");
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
