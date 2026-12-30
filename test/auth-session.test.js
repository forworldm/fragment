import test from "node:test";
import assert from "node:assert/strict";
import { AuthError } from "../web/js/auth/api.js";
import { createAuthSession } from "../web/js/auth/session.js";

const deferred = () => {
    let resolve, reject;
    const promise = new Promise((a, b) => ((resolve = a), (reject = b)));
    return { promise, resolve, reject };
};
const me = { username: "admin", idleExpiresMs: 1, expiresMs: null };
const unauthorized = new AuthError("unauthorized", { status: 401 });

test("me 401 使已登录状态失效，503 保留身份，且都不发退出事件", async () => {
    let result = () => Promise.resolve(me);
    const session = createAuthSession({ api: { fetchMe: () => result() } });
    const events = [];
    session.onEvent((e) => events.push(e));
    await session.refresh();
    result = () => Promise.reject(new AuthError("auth_storage_unavailable", { status: 503 }));
    await session.refresh();
    assert.equal(session.state.kind, "authenticated");
    result = () => Promise.reject(unauthorized);
    await session.refresh();
    assert.equal(session.state.kind, "anonymous");
    assert.equal(events.length, 0);
});

test("晚到的查询不能让已退出状态回弹", async () => {
    const slow = deferred();
    const session = createAuthSession({
        api: { fetchMe: () => slow.promise, logout: async () => true },
    });
    const pending = session.refresh();
    await session.logout();
    slow.resolve(me);
    await pending;
    assert.equal(session.state.kind, "anonymous");
});

test("退出 503 不算成功；logout-all 401 只更新身份", async () => {
    let failure = new AuthError("auth_storage_unavailable", { status: 503 });
    const session = createAuthSession({
        api: {
            fetchMe: async () => me,
            logout: async () => Promise.reject(failure),
            logoutAll: async () => Promise.reject(failure),
        },
    });
    const events = [];
    session.onEvent((e) => events.push(e.type));
    await session.refresh();
    await session.logout();
    assert.equal(session.state.kind, "authenticated");
    failure = unauthorized;
    await session.logoutAll();
    assert.equal(session.state.kind, "anonymous");
    assert.equal(session.state.notice, "logout_all_unconfirmed");
    assert.deepEqual(events, []);
});

test("登录期间跳过被动查询，登录成功后重新查询有效期，旧 401 不能覆盖身份", async () => {
    const stale = deferred();
    const login = deferred();
    let queries = 0;
    const session = createAuthSession({
        now: () => 100_000,
        api: {
            fetchMe: () => (++queries === 1 ? stale.promise : Promise.resolve(me)),
            login: () => login.promise,
        },
    });
    const old = session.refresh();
    const action = session.login("admin", "password");
    session.refreshIfStale();
    assert.equal(queries, 1);
    login.resolve({ username: "admin" });
    assert.equal(await action, true);
    assert.equal(queries, 2);
    stale.reject(unauthorized);
    await old;
    assert.equal(session.state.kind, "authenticated");
    assert.equal(session.state.idleExpiresMs, me.idleExpiresMs);
    assert.equal(session.state.checking, false);
});
