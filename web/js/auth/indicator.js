// 顶栏右侧的登录指示器与锚定面板：只负责渲染身份状态和转发用户操作。
// 仅由用户主动点击打开，任何业务错误都不会弹出或高亮它。

import { t, onLangChange } from "../i18n/index.js";
import { escapeHtml, formatTime } from "../utils/format.js";

const e = escapeHtml;
const CONFIRM_MS = 4000;
const KNOWN_ERRORS = [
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

const USER_ICON = `<svg class="auth__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 19.5c1.4-3.2 4-4.8 7-4.8s5.6 1.6 7 4.8"/></svg>`;

function errorText(err) {
    if (!err) return "";
    if (err.code === "auth_disabled") return t("auth.disabledHint");
    const key = KNOWN_ERRORS.includes(err.code) ? err.code : "http";
    const text = t(`auth.err.${key}`, { status: err.status || 0 });
    return err.retryAfter ? `${text} (${err.retryAfter}s)` : text;
}

const head = (title, sub) => `
    <div class="auth__popover-head">
        <span class="auth__popover-title">${e(title)}</span>
        <span class="auth__popover-sub">${e(sub)}</span>
    </div>`;

const notice = (state) =>
    state.notice
        ? `<div class="auth__reason" role="status">${e(t(`auth.notice.${state.notice}`))}</div>`
        : "";

const failure = (state) =>
    state.error ? `<div class="auth__error" role="alert">${e(errorText(state.error))}</div>` : "";

function loginHtml(state) {
    const off = state.busy ? "disabled" : "";
    const disabled = state.kind === "disabled";
    return `${head(t("auth.loginTitle"), "Bling · Session")}
        ${notice(state)}
        <p class="auth__desc">${e(t(disabled ? "auth.disabledHint" : "auth.loginDesc"))}</p>
        <form data-auth-form novalidate>
            <label class="auth__field"><span>${e(t("auth.username"))}</span>
                <input class="auth__input" name="username" type="text" autocomplete="username" required ${off}></label>
            <label class="auth__field"><span>${e(t("auth.password"))}</span>
                <input class="auth__input" name="password" type="password" autocomplete="current-password" required ${off}></label>
            <button class="btn auth__submit" type="submit" ${off}>${e(t(state.busy ? "auth.loggingIn" : "auth.loginSubmit"))}</button>
        </form>
        ${failure(state)}
        ${disabled ? `<div class="auth__link-row"><button type="button" class="auth__link" data-auth-act="recheck">${e(t("auth.recheck"))}</button></div>` : ""}`;
}

function sessionHtml(state, confirming) {
    const off = state.busy ? "disabled" : "";
    const time = (value, fallback) => e(value ? formatTime(value) : fallback);
    return `${head(t("auth.sessionTitle"), t("auth.loggedIn"))}
        <p class="auth__desc"><strong>${e(state.username)}</strong></p>
        <dl class="auth__meta">
            <div class="auth__meta-row"><dt>${e(t("auth.idleExpiry"))}</dt><dd>${time(state.idleExpiresMs, "-")}</dd></div>
            <div class="auth__meta-row"><dt>${e(t("auth.absExpiry"))}</dt><dd>${time(state.expiresMs, t("auth.noAbsExpiry"))}</dd></div>
        </dl>
        ${notice(state)}
        <div class="auth__btns">
            <button type="button" class="btn" data-auth-act="logout" ${off}>${e(t("auth.logout"))}</button>
            <button type="button" class="btn ${confirming ? "auth__btn-danger" : ""}" data-auth-act="logout-all" ${off}>${e(t(confirming ? "auth.logoutAllConfirm" : "auth.logoutAll"))}</button>
        </div>
        ${failure(state)}
        <p class="auth__desc auth__note">${e(t("auth.logoutNote"))}</p>`;
}

export function initAuthIndicator(root, session) {
    root.classList.add("auth");
    root.innerHTML = `
        <button type="button" class="auth__trigger" aria-haspopup="dialog">${USER_ICON}<span class="auth__dot" aria-hidden="true"></span><span class="auth__trigger-name"></span></button>
        <div class="auth__popover" role="dialog" hidden></div>`;
    const button = root.querySelector(".auth__trigger");
    const popover = root.querySelector(".auth__popover");
    let open = false;
    let confirming = null;

    function render() {
        const { state } = session;
        const label =
            state.kind === "authenticated"
                ? state.username
                : t(state.kind === "disabled" ? "auth.guest" : "auth.login");
        root.dataset.state = state.checking && state.kind === "unknown" ? "checking" : state.kind;
        button.title = t("auth.indicatorTitle");
        button.setAttribute("aria-label", `${t("auth.indicatorAria")}: ${label}`);
        button.setAttribute("aria-expanded", String(open));
        button.querySelector(".auth__trigger-name").textContent = label;
        popover.hidden = !open;
        popover.setAttribute("aria-label", t("auth.indicatorAria"));
        if (!open) {
            popover.replaceChildren();
            return;
        }
        // 重绘时保留正在输入的内容与焦点。
        const fields = popover.querySelectorAll("input");
        const draft = Object.fromEntries([...fields].map((f) => [f.name, f.value]));
        const focused = popover.contains(document.activeElement) ? document.activeElement.name : "";
        popover.innerHTML =
            state.kind === "authenticated" ? sessionHtml(state, confirming) : loginHtml(state);
        for (const field of popover.querySelectorAll("input")) {
            field.value = draft[field.name] ?? "";
            if (field.name === focused) field.focus();
        }
    }

    function toggle(next) {
        open = next;
        clearTimeout(confirming);
        confirming = null;
        if (open) {
            render();
            popover.querySelector("input")?.focus();
        } else {
            session.clearError();
        }
    }

    button.addEventListener("click", () => toggle(!open));
    popover.addEventListener("submit", async (event) => {
        event.preventDefault();
        const { username, password } = event.target.elements;
        const ok = await session.login(username.value, password.value);
        if (!open) return;
        if (ok) return toggle(false);
        const field = popover.querySelector('input[name="password"]');
        if (field) {
            field.value = "";
            field.focus();
        }
    });
    popover.addEventListener("click", (event) => {
        const action = event.target.closest("[data-auth-act]")?.dataset.authAct;
        if (action === "recheck") session.refresh();
        else if (action === "logout") session.logout();
        else if (action === "logout-all") {
            if (confirming) {
                clearTimeout(confirming);
                confirming = null;
                session.logoutAll();
            } else {
                confirming = setTimeout(() => {
                    confirming = null;
                    render();
                }, CONFIRM_MS);
                render();
            }
        }
    });
    // composedPath：面板内按钮重绘后，原目标节点已脱离文档。
    document.addEventListener("pointerdown", (event) => {
        if (open && !event.composedPath().includes(root)) toggle(false);
    });
    // 监听 document：面板重绘后焦点可能落在 body 上。
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && open) {
            toggle(false);
            button.focus();
        }
    });
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) session.refreshIfStale();
    });

    session.subscribe(render);
    onLangChange(render);
    render();
}
