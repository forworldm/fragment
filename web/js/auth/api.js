// 网站登录 API 客户端（独立于 WebSSH 的节点 TOTP / 恢复令牌）。
// Cookie 由浏览器自动携带并管理：前端绝不读取 Cookie、不把会话令牌放进 JSON / URL / Header。
// 所有 /auth/* 路径在未启用网站认证时返回 403 空响应体 —— 必须根据状态码和 Content-Type 区分，
// 不能把 403 空体当成 unauthorized JSON。

export const AUTH_API = Object.freeze({
    login: "/api/v1/auth/login",
    me: "/api/v1/auth/me",
    logout: "/api/v1/auth/logout",
    logoutAll: "/api/v1/auth/logout-all",
});

export class AuthError extends Error {
    constructor(code, { status = 0, message = "", retryAfter = null } = {}) {
        super(message || code);
        this.name = "AuthError";
        this.code = code;
        this.status = status;
        this.retryAfter = retryAfter;
    }
}

async function parseResponse(res) {
    const contentType = res.headers?.get?.("Content-Type") || "";
    const isJson = contentType.includes("json");
    let body = null;
    if (isJson) {
        try {
            body = await res.json();
        } catch {
            body = null;
        }
    }

    if (res.ok) {
        if (!isJson || !body || typeof body !== "object") {
            throw new AuthError("bad_response", { status: res.status });
        }
        return body;
    }

    const problemCode = body && typeof body.code === "string" ? body.code : null;
    if (res.status === 403 && !problemCode) {
        throw new AuthError("auth_disabled", { status: 403 });
    }
    if (problemCode) {
        throw new AuthError(problemCode, {
            status: res.status,
            message: body.title || "",
            retryAfter: res.headers?.get?.("Retry-After") || null,
        });
    }
    throw new AuthError("http", { status: res.status });
}

async function request(url, init = {}, fetchImpl = globalThis.fetch) {
    let res;
    try {
        res = await fetchImpl(url, {
            credentials: "same-origin",
            cache: "no-store",
            ...init,
        });
    } catch (err) {
        if (err instanceof AuthError) throw err;
        throw new AuthError("network", { message: err?.message || "" });
    }
    return parseResponse(res);
}

export function login(username, password, fetchImpl) {
    if (
        typeof username !== "string" ||
        !username ||
        typeof password !== "string" ||
        !password
    ) {
        return Promise.reject(new AuthError("invalid_request", { status: 400 }));
    }
    // username/password 按原值发送：不 trim、不散列、不改写
    return request(
        AUTH_API.login,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, password }),
        },
        fetchImpl,
    ).then((body) => {
        if (typeof body?.data?.username !== "string") {
            throw new AuthError("bad_response", { status: 200 });
        }
        return body.data;
    });
}

/** 返回 { username, idleExpiresMs, expiresMs }。 */
export function fetchMe(signal, fetchImpl) {
    return request(AUTH_API.me, { method: "GET", signal }, fetchImpl).then((body) => {
        const d = body?.data;
        if (!d || typeof d.username !== "string") {
            throw new AuthError("bad_response", { status: 200 });
        }
        return {
            username: d.username,
            idleExpiresMs: Number.isFinite(d.idle_expires_ms) ? d.idle_expires_ms : null,
            expiresMs: Number.isFinite(d.expires_ms) ? d.expires_ms : null,
        };
    });
}

export function logout(fetchImpl) {
    return request(AUTH_API.logout, { method: "POST" }, fetchImpl).then((body) => {
        // auth_storage_unavailable (503) 已在 parseResponse 抛出，这里绝不当作退出成功
        if (body?.data?.ok !== true) throw new AuthError("bad_response", { status: 200 });
        return true;
    });
}

export function logoutAll(fetchImpl) {
    return request(AUTH_API.logoutAll, { method: "POST" }, fetchImpl).then((body) => {
        if (typeof body?.data?.revoked !== "number") {
            throw new AuthError("bad_response", { status: 200 });
        }
        return body.data.revoked;
    });
}

/** 供 WS 异常断开后诊断是否网站登录失效使用：只依据 /auth/me 的明确 401 unauthorized。 */
export async function probeWebsiteAuth(fetchImpl) {
    try {
        const info = await fetchMe(undefined, fetchImpl);
        return { state: "authenticated", info };
    } catch (err) {
        if (err instanceof AuthError) {
            if (err.code === "unauthorized" && err.status === 401) {
                return { state: "unauthenticated" };
            }
            if (err.code === "auth_disabled") return { state: "disabled" };
            return { state: "unknown", code: err.code, status: err.status };
        }
        return { state: "unknown" };
    }
}
