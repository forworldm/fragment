// 网站认证 HTTP 客户端：请求、响应校验与错误分类。无状态、无 DOM。
// Cookie 由浏览器管理：前端不读取它，也不放进 JSON、URL 或请求头。

export const AUTH_API = Object.freeze({
    login: "/api/v1/auth/login",
    me: "/api/v1/auth/me",
    logout: "/api/v1/auth/logout",
    logoutAll: "/api/v1/auth/logout-all",
});

export const MAX_LOGIN_BYTES = 4096;

export class AuthError extends Error {
    constructor(code, { status = 0, retryAfter = null } = {}) {
        super(code);
        this.name = "AuthError";
        this.code = code;
        this.status = status;
        this.retryAfter = retryAfter;
    }
}

async function request(url, init, fetchImpl = globalThis.fetch) {
    let res;
    let text;
    try {
        res = await fetchImpl(url, { credentials: "same-origin", cache: "no-store", ...init });
        text = await res.text();
    } catch {
        throw new AuthError("network");
    }
    const { status } = res;
    let body = null;
    if (text && (res.headers.get("Content-Type") || "").includes("json")) {
        try {
            body = JSON.parse(text);
        } catch {
            body = null;
        }
    }
    if (res.ok) {
        if (!body?.data || typeof body.data !== "object") {
            throw new AuthError("bad_response", { status });
        }
        return body.data;
    }
    // 只有严格空体的 403 才表示“认证接口未注册”；代理的 HTML 403 是异常。
    if (status === 403 && text === "") throw new AuthError("auth_disabled", { status });
    if (typeof body?.code === "string") {
        throw new AuthError(body.code, { status, retryAfter: res.headers.get("Retry-After") });
    }
    throw new AuthError("http", { status });
}

function expect(condition) {
    if (!condition) throw new AuthError("bad_response", { status: 200 });
}

const isTime = (value) => Number.isSafeInteger(value) && value >= 0;

/** 用户名与密码按原值发送：不 trim、不散列、不改写。 */
export async function login(username, password, fetchImpl) {
    if (!username || !password) throw new AuthError("invalid_request", { status: 400 });
    const body = JSON.stringify({ username, password });
    if (new TextEncoder().encode(body).byteLength > MAX_LOGIN_BYTES) {
        throw new AuthError("payload_too_large", { status: 413 });
    }
    const data = await request(
        AUTH_API.login,
        { method: "POST", headers: { "Content-Type": "application/json" }, body },
        fetchImpl,
    );
    expect(typeof data.username === "string" && data.username);
    return { username: data.username };
}

export async function fetchMe(fetchImpl) {
    const data = await request(AUTH_API.me, { method: "GET" }, fetchImpl);
    const { username, idle_expires_ms: idle, expires_ms: expires } = data;
    expect(typeof username === "string" && username);
    expect(isTime(idle) && (expires === null || (isTime(expires) && idle <= expires)));
    return { username, idleExpiresMs: idle, expiresMs: expires };
}

export async function logout(fetchImpl) {
    const data = await request(AUTH_API.logout, { method: "POST" }, fetchImpl);
    expect(data.ok === true);
    return true;
}

export async function logoutAll(fetchImpl) {
    const data = await request(AUTH_API.logoutAll, { method: "POST" }, fetchImpl);
    expect(isTime(data.revoked));
    return data.revoked;
}
