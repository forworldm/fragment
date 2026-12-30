// 顶栏右侧网站登录指示器 + 锚定式下拉面板（独立于 #container / Reef 节点渲染流程）。
// 职责只有：显示网站会话状态、手动登录、退出当前/全部会话。
// 不读取 Cookie、不强制弹登录、不在初始化时阻塞或拦截 startStream()。

import { t, onLangChange } from "../i18n/index.js";
import { escapeHtml, formatTime } from "../utils/format.js";
import { login, fetchMe, logout, logoutAll } from "./api.js";

const USER_ICON = `<svg class="auth__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 19.5c1.4-3.2 4-4.8 7-4.8s5.6 1.6 7 4.8"/></svg>`;

export function initAuthIndicator(root) {
    if (!root) throw new Error("initAuthIndicator requires a root element");
    root.classList.add("auth");

    const state = {
        kind: "checking", // checking | authenticated | anonymous | disabled | unknown
        username: "",
        idleExpiresMs: null,
        expiresMs: null,
    };
    let open = false;
    let view = "login"; // login | session
    let forceLoginForm = false;
    let busy = false;
    let errorMsg = "";
    let noticeMsg = "";
    let confirmLogoutAll = false;
    let confirmTimer = null;
    const listeners = new Set();

    function emit(event) {
        for (const fn of listeners) fn(event);
    }

    function labelOf() {
        if (state.kind === "authenticated") return state.username || t("auth.loggedIn");
        if (state.kind === "disabled") return t("auth.guest");
        return t("auth.login");
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "auth__trigger";
    btn.dataset.authToggle = "1";
    btn.setAttribute("aria-haspopup", "dialog");
    btn.innerHTML = `${USER_ICON}<span class="auth__dot" aria-hidden="true"></span><span class="auth__trigger-name"></span>`;
    root.append(btn);

    function renderTrigger() {
        root.dataset.state = state.kind;
        btn.setAttribute("aria-expanded", String(open));
        btn.title = t("auth.indicatorTitle");
        btn.setAttribute("aria-label", `${t("auth.indicatorAria")}: ${labelOf()}`);
        btn.querySelector(".auth__trigger-name").textContent = labelOf();
    }

    function popoverEl() {
        let el = root.querySelector(".auth__popover");
        if (!el) {
            el = document.createElement("div");
            el.className = "auth__popover";
            el.setAttribute("role", "dialog");
            root.append(el);
        }
        return el;
    }

    function errText(err) {
        const code = err?.code || "http";
        if (code === "auth_disabled") return t("auth.disabledHint");
        if (code === "http") return t("auth.err.http", { status: err?.status || 0 });
        const key = `auth.err.${code}`;
        const known = [
            "invalid_credentials",
            "unauthorized",
            "forbidden_origin",
            "auth_busy",
            "auth_storage_unavailable",
            "network",
            "invalid_request",
            "payload_too_large",
            "bad_response",
        ];
        return t(known.includes(code) ? key : "auth.err.http", { status: err?.status || "" });
    }

    function renderPopover() {
        const el = popoverEl();
        el.hidden = !open;
        renderTrigger();
        if (!open) return;

        const showLogin =
            forceLoginForm ||
            state.kind !== "authenticated" ||
            view === "login";

        if (showLogin) {
            el.innerHTML = `
                <div class="auth__popover-head">
                    <span class="auth__popover-title">${escapeHtml(t("auth.loginTitle"))}</span>
                    <span class="auth__popover-sub">Bling · Session</span>
                </div>
                ${noticeMsg ? `<div class="auth__reason" role="status">${escapeHtml(noticeMsg)}</div>` : ""}
                ${state.kind === "disabled" ? `<p class="auth__desc">${escapeHtml(t("auth.disabledHint"))}</p>` : `<p class="auth__desc">${escapeHtml(t("auth.loginDesc"))}</p>`}
                <form data-auth-form="login" novalidate>
                    <label class="auth__field">
                        <span>${escapeHtml(t("auth.username"))}</span>
                        <input class="auth__input" name="username" type="text" autocomplete="username" required ${busy ? "disabled" : ""}>
                    </label>
                    <label class="auth__field">
                        <span>${escapeHtml(t("auth.password"))}</span>
                        <input class="auth__input" name="password" type="password" autocomplete="current-password" required ${busy ? "disabled" : ""}>
                    </label>
                    <button class="btn auth__submit" type="submit" ${busy ? "disabled" : ""}>
                        ${escapeHtml(busy ? t("auth.loggingIn") : t("auth.loginSubmit"))}
                    </button>
                </form>
                ${errorMsg ? `<div class="auth__error" role="alert">${escapeHtml(errorMsg)}</div>` : ""}
                ${
                    state.kind === "disabled"
                        ? `<div class="auth__link-row"><button type="button" class="auth__link" data-auth-act="recheck">${escapeHtml(t("auth.recheck"))}</button></div>`
                        : ""
                }`;
            return;
        }

        el.innerHTML = `
            <div class="auth__popover-head">
                <span class="auth__popover-title">${escapeHtml(t("auth.sessionTitle"))}</span>
                <span class="auth__popover-sub">${escapeHtml(t("auth.loggedIn"))}</span>
            </div>
            <p class="auth__desc"><strong>${escapeHtml(state.username)}</strong></p>
            <dl class="auth__meta">
                <div class="auth__meta-row">
                    <dt>${escapeHtml(t("auth.idleExpiry"))}</dt>
                    <dd>${escapeHtml(state.idleExpiresMs ? formatTime(state.idleExpiresMs) : "-")}</dd>
                </div>
                <div class="auth__meta-row">
                    <dt>${escapeHtml(t("auth.absExpiry"))}</dt>
                    <dd>${escapeHtml(state.expiresMs ? formatTime(state.expiresMs) : t("auth.noAbsExpiry"))}</dd>
                </div>
            </dl>
            ${noticeMsg ? `<div class="auth__reason" role="status">${escapeHtml(noticeMsg)}</div>` : ""}
            <div class="auth__btns">
                <button type="button" class="btn" data-auth-act="logout" ${busy ? "disabled" : ""}>${escapeHtml(t("auth.logout"))}</button>
                <button type="button" class="btn ${confirmLogoutAll ? "auth__btn-danger" : ""}" data-auth-act="logout-all" ${busy ? "disabled" : ""}>
                    ${escapeHtml(confirmLogoutAll ? t("auth.logoutAllConfirm") : t("auth.logoutAll"))}
                </button>
            </div>
            ${errorMsg ? `<div class="auth__error" role="alert">${escapeHtml(errorMsg)}</div>` : ""}
            <p class="auth__desc" style="margin-top:12px;margin-bottom:0">${escapeHtml(t("auth.logoutNote"))}</p>`;
    }

    function openLogin({ reason } = {}) {
        open = true;
        view = "login";
        forceLoginForm = false;
        errorMsg = "";
        if (reason === "auth-required" || reason === "ssh") {
            noticeMsg = reason === "ssh" ? t("auth.reasonSsh") : t("auth.reasonAuthRequired");
        } else {
            noticeMsg = "";
        }
        renderPopover();
        root.querySelector('input[name="username"]')?.focus();
    }

    function closePopover() {
        open = false;
        errorMsg = "";
        renderPopover();
    }

    async function submitLogin(form) {
        if (busy) return;
        const username = String(form.elements.username?.value ?? "");
        const password = String(form.elements.password?.value ?? "");
        if (!username || !password) {
            errorMsg = t("auth.err.invalid_request");
            renderPopover();
            return;
        }
        busy = true;
        errorMsg = "";
        noticeMsg = "";
        renderPopover();

        try {
            const result = await login(username, password);
            // 登录成功：username 原样保留；Cookie 已由浏览器写入且为 HttpOnly
            state.kind = "authenticated";
            state.username = result.username;
            state.idleExpiresMs = null;
            state.expiresMs = null;
            view = "session";
            forceLoginForm = false;
            open = false;
            busy = false;
            renderPopover();
            emit({ type: "login", username: result.username });
            // 异步补充会话到期信息，不阻塞调用方
            fetchMe()
                .then((info) => {
                    state.username = info.username;
                    state.idleExpiresMs = info.idleExpiresMs;
                    state.expiresMs = info.expiresMs;
                    state.kind = "authenticated";
                    renderPopover();
                })
                .catch(() => {});
        } catch (err) {
            busy = false;
            errorMsg = errText(err);
            if (err?.code === "auth_disabled") state.kind = "disabled";
            renderPopover();
            // 保留用户名方便修正，密码清空由用户重新输入；Cookie 不被改动
            const uEl = root.querySelector('input[name="username"]');
            if (uEl) uEl.value = username;
            root.querySelector('input[name="password"]')?.focus();
        }
    }

    async function doLogout(all) {
        if (busy) return;
        busy = true;
        errorMsg = "";
        renderPopover();
        try {
            if (all) await logoutAll();
            else await logout();
            state.kind = "anonymous";
            state.username = "";
            state.idleExpiresMs = null;
            state.expiresMs = null;
            busy = false;
            confirmLogoutAll = false;
            view = "login";
            noticeMsg = "";
            renderPopover();
            // 只有服务端确认成功（非 503）才通知前端关闭自己的 SSH WebSocket
            emit({ type: all ? "logout-all" : "logout" });
        } catch (err) {
            // 503 auth_storage_unavailable 不当成退出成功：保留已登录状态
            busy = false;
            errorMsg = errText(err);
            renderPopover();
        }
    }

    root.addEventListener("submit", (e) => {
        const form = e.target.closest('[data-auth-form="login"]');
        if (!form) return;
        e.preventDefault();
        submitLogin(form);
    });

    root.addEventListener("click", (e) => {
        const toggle = e.target.closest("[data-auth-toggle]");
        if (toggle) {
            if (open) {
                closePopover();
            } else {
                open = true;
                view = state.kind === "authenticated" ? "session" : "login";
                errorMsg = "";
                renderPopover();
                if (view === "login") root.querySelector('input[name="username"]')?.focus();
            }
            return;
        }
        const btn = e.target.closest("[data-auth-act]");
        if (!btn) return;
        const act = btn.dataset.authAct;
        if (act === "logout") doLogout(false);
        else if (act === "logout-all") {
            if (!confirmLogoutAll) {
                confirmLogoutAll = true;
                clearTimeout(confirmTimer);
                confirmTimer = setTimeout(() => {
                    confirmLogoutAll = false;
                    renderPopover();
                }, 4000);
                renderPopover();
            } else doLogout(true);
        } else if (act === "recheck") refreshMe();
    });

    // 横幅等页面内手动登录入口（data-auth-open）统一打开右上登录面板，绝不自动弹出
    document.addEventListener("click", (e) => {
        const manual = e.target.closest("[data-auth-open]");
        if (manual) openLogin({ reason: manual.dataset.authReason || "auth-required" });
    });

    document.addEventListener("pointerdown", (e) => {
        if (open && !root.contains(e.target)) closePopover();
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && open) closePopover();
    });

    async function refreshMe() {
        try {
            const info = await fetchMe();
            state.kind = "authenticated";
            state.username = info.username;
            state.idleExpiresMs = info.idleExpiresMs;
            state.expiresMs = info.expiresMs;
        } catch (err) {
            if (state.kind !== "authenticated") {
                if (err?.code === "unauthorized") state.kind = "anonymous";
                else if (err?.code === "auth_disabled") state.kind = "disabled";
                else if (state.kind !== "anonymous") state.kind = "unknown";
            }
        }
        renderPopover();
    }

    onLangChange(() => {
        // 语言切换时保留用户正在输入的用户名/密码
        const u = root.querySelector('input[name="username"]')?.value;
        const p = root.querySelector('input[name="password"]')?.value;
        renderPopover();
        if (u !== undefined) {
            const nu = root.querySelector('input[name="username"]');
            const np = root.querySelector('input[name="password"]');
            if (nu) nu.value = u;
            if (np && p !== undefined) np.value = p;
        }
    });

    renderTrigger();
    renderPopover();
    // 仅用于右上角指示器的异步被动状态显示；与 startStream() 完全并行、互不阻塞
    refreshMe();

    return {
        openLogin,
        closePopover,
        onChange(fn) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        noteSessionExpired() {
            if (state.kind === "authenticated") {
                state.kind = "anonymous";
                renderPopover();
            }
        },
        getState: () => ({ ...state }),
        refreshMe,
    };
}
