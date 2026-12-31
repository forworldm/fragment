// WebSSH 的纯 HTML 模板：输入可展示状态，输出字符串。不读写 DOM、不持有状态。

import { t } from "../i18n/index.js";
import { escapeHtml, formatTime } from "../utils/format.js";

const e = escapeHtml;

/** 会话阶段 → 样式钩子（沿用原有配色语义）。 */
export const STAGE = {
    auth: "totp",
    connecting: "connecting",
    draining: "reconnecting",
    retry_wait: "reconnecting",
    replaying: "replaying",
    ready: "ready",
    disconnected: "disconnected",
    failed: "error",
    ended: "ended",
};

export function toneOf(phase) {
    if (phase === "ready") return "tone-ready";
    if (["connecting", "replaying", "retry_wait", "draining"].includes(phase)) return "tone-busy";
    if (["auth", "failed", "disconnected"].includes(phase)) return "tone-err";
    return "";
}

const errorText = (code) => (code ? t(`ssh.err.${code}`) : "");

export function statusText(s) {
    const notice = s.notice ? ` · ${t(`ssh.notice.${s.notice}`)}` : "";
    if (s.phase === "ready" && s.reattached) return t("ssh.phase.reattached") + notice;
    if (s.phase === "retry_wait") return t("ssh.phase.reconnecting", { n: s.attempt });
    const base = t(`ssh.phase.${s.phase}`);
    const detail = ["disconnected", "failed"].includes(s.phase) ? errorText(s.error) : "";
    return (detail ? `${base} · ${detail}` : base) + notice;
}

export function shellHtml() {
    const collapse = e(t("ssh.collapse"));
    return `
        <div class="ssh-workspace__head">
            <h2 class="panel__title ssh-workspace__title">
                <span>${e(t("ssh.title"))}</span>
                <span class="ssh-head__node" data-role="head-node"></span>
            </h2>
            <div class="ssh-head__actions">
                <button type="button" class="btn ssh-btn-sm" data-ssh-action="new-tab">${e(t("ssh.newTerminal"))}</button>
                <button type="button" class="icon-btn ssh-icon-btn" data-ssh-action="toggle-collapse" aria-label="${collapse}" title="${collapse}">
                    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
                </button>
            </div>
        </div>
        <div class="ssh-body" data-role="body">
            <div class="ssh-tabs" role="tablist" data-role="tabs" aria-label="${e(t("ssh.tabsAria"))}"></div>
            <div class="ssh-limit" role="status" data-role="limit" hidden></div>
            <div class="ssh-other-hint" data-role="other-hint" hidden></div>
            <div class="ssh-closed" data-role="closed" hidden></div>
            <div class="ssh-empty-bar" data-role="empty" hidden><button type="button" class="btn ssh-btn-sm" data-ssh-action="new-tab">${e(t("ssh.newTerminal"))}</button></div>
            <div class="ssh-panes" data-role="panes"></div>
        </div>`;
}

export function tabLabel({ name, seq }) {
    return name || (seq ? `${t("ssh.tabName")} ${seq}` : t("ssh.tabName"));
}

export function tabHtml(tab) {
    return `<button type="button" class="ssh-tab__label" role="tab" data-role="select" data-tab-select="${tab.id}" aria-keyshortcuts="F2">
            <span class="ssh-tab__dot" aria-hidden="true"></span><span data-role="name" dir="auto"></span>
        </button>
        <input class="ssh-tab__edit" type="text" data-role="edit" aria-label="${e(t("ssh.renameTab"))}" autocomplete="off" spellcheck="false" dir="auto" hidden>
        <button type="button" class="ssh-tab__x" data-role="close" data-tab-close="${tab.id}" title="${e(t("ssh.closeTabHint"))}">×</button>`;
}

export function otherNodesHtml(count, links) {
    const anchors = links
        .map(({ id, name }) => `<a href="#node/${encodeURIComponent(id)}">${e(name)}</a>`)
        .join(" · ");
    return `<span>${e(t("ssh.otherNodesHint", { n: count }))}</span>${anchors}`;
}

export function hintsHtml(hints) {
    if (!hints.length) return "";
    const chips = hints.map((hint) => {
        const label = tabLabel(hint);
        const time = hint.closedAt
            ? t("ssh.closedAt", { time: formatTime(hint.closedAt) })
            : t("ssh.savedAt", { time: formatTime(hint.savedAt) });
        const title = [label, time, t("ssh.restoreHint")].join("\n");
        return `<span class="ssh-closed__chip" title="${e(title)}">
            <button type="button" class="ssh-closed__restore" data-restore="${hint.sessionId}">
                <bdi>${e(label)}</bdi> · #${hint.sessionId.slice(0, 8)} · ${e(t("ssh.restoreWithTotp"))}
            </button>
            <button type="button" class="ssh-closed__drop" data-dismiss="${hint.sessionId}" aria-label="${e(t("ssh.dismissClosed"))} ${e(label)}">×</button>
        </span>`;
    });
    return `<span>${e(t("ssh.recentClosed"))}</span>${chips.join("")}`;
}

export function paneHtml() {
    return `
        <div class="ssh-term-window" data-role="win">
            <div class="ssh-stage" data-role="stage">
                <div class="ssh-status">
                    <div class="ssh-status__left">
                        <span class="ssh-status__dot" aria-hidden="true"></span>
                        <span data-role="status-text" role="status"></span>
                        <bdi class="ssh-status__title" data-role="osc-title"></bdi>
                    </div>
                    <div class="ssh-status__right" data-role="status-actions"></div>
                </div>
                <div class="ssh-viewport" data-role="viewport">
                    <div class="ssh-overlay" data-role="overlay" hidden></div>
                </div>
            </div>
        </div>`;
}

export function actionsHtml(s, { confirming, overlay }) {
    const button = (action, key, extra = "") =>
        `<button type="button" class="ssh-dark-btn ${extra}" data-pane-action="${action}">${e(t(key))}</button>`;
    const sid = s.sessionId
        ? `<span class="ssh-status__sid" data-role="sid">#${s.sessionId.slice(0, 8)}</span>`
        : "";
    if (s.phase === "ready" || s.phase === "replaying") {
        const terminate = button(
            "terminate",
            confirming ? "ssh.terminateConfirm" : "ssh.terminate",
            `is-danger ${confirming ? "is-confirm" : ""}`,
        );
        return sid + button("retry", "ssh.reconnectNow") + button("disconnect", "ssh.disconnect") + terminate;
    }
    if (["connecting", "retry_wait", "draining"].includes(s.phase)) {
        return sid + button("disconnect", "ssh.cancel");
    }
    if (overlay) return sid;
    let actions = sid;
    if (s.canResume) actions += button("retry", "ssh.reconnectNow");
    if (s.sessionId) actions += button("totp-attach", "ssh.totpAttach");
    return actions + button("totp-new", "ssh.modeNew");
}

export function endedHtml(nodeId, endReason) {
    return `
        <div class="ssh-placeholder" data-kind="ended">
            <div class="ssh-placeholder__top"><span class="key">SSH · EXIT</span><span>${e(nodeId)}</span></div>
            <h3 class="ssh-placeholder__title">${e(t("ssh.endedTitle"))}</h3>
            <p class="ssh-placeholder__desc">${e(t(`ssh.end.${endReason}`))}</p>
            <div class="ssh-placeholder__actions">
                <button type="button" class="ssh-primary-btn" data-pane-action="totp-new">${e(t("ssh.startNew"))}</button>
            </div>
        </div>`;
}

export function authHtml(nodeId, { attach, hasSession, canResume, error, loading, loadFailed, connecting = false }) {
    const seg = (mode, key, pressed) =>
        `<button type="button" data-pane-action="${mode}" aria-pressed="${pressed}" ${connecting ? "disabled" : ""}>${e(t(key))}</button>`;
    const submit = loading
        ? "ssh.loading"
        : connecting
          ? "ssh.connectingBtn"
          : attach
            ? "ssh.attachBtn"
            : "ssh.connectBtn";
    return `
        <div class="ssh-placeholder" data-kind="totp">
            <div class="ssh-placeholder__top"><span class="key">SSH · v2</span><span>${e(nodeId)}</span></div>
            <h3 class="ssh-placeholder__title">${e(t(attach ? "ssh.totpAttachTitle" : "ssh.totpNewTitle"))}</h3>
            <p class="ssh-placeholder__desc">${e(t(attach ? "ssh.totpAttachDesc" : "ssh.totpNewDesc"))}</p>
            ${
                hasSession
                    ? `<div class="ssh-seg" role="group" aria-label="${e(t("ssh.modeAria"))}">
                        ${seg("totp-attach", "ssh.modeAttach", attach)}${seg("totp-new", "ssh.modeNew", !attach)}
                    </div>`
                    : ""
            }
            <form data-totp-form novalidate>
                <div class="ssh-totp-row">
                    <input class="ssh-totp-input" data-totp-input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="16" spellcheck="false" placeholder="${e(t("ssh.totpPlaceholder"))}" aria-label="${e(t("ssh.totpAria"))}" ${connecting ? "disabled" : ""}>
                    <button type="submit" class="ssh-primary-btn" ${loading || loadFailed || connecting ? "disabled" : ""}>${e(t(submit))}</button>
                </div>
            </form>
            ${error ? `<div class="ssh-placeholder__error" role="alert">${e(errorText(error))}</div>` : ""}
            ${loadFailed ? `<div class="ssh-placeholder__actions"><button type="button" class="ssh-dark-btn" data-pane-action="reload">${e(t("ssh.retryLoad"))}</button></div>` : ""}
            ${canResume ? `<div class="ssh-placeholder__actions"><button type="button" class="ssh-dark-btn" data-pane-action="retry" ${connecting ? "disabled" : ""}>${e(t("ssh.tokenRetry"))}</button></div>` : ""}
            <p class="ssh-placeholder__note">${e(t("ssh.totpNote"))}</p>
        </div>`;
}

export function limitText(max, name) {
    return t("ssh.limit", { max, name });
}
