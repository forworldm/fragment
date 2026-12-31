// 详情页内的终端面板：渲染工作区状态、处理用户操作、挂载终端元素。
// 只通过 workspace 与会话公开接口协作；不决定重连策略、不接触令牌。

import { onLangChange, getLang } from "../i18n/index.js";
import { MAX_TOTP_BYTES, utf8Length } from "./protocol.js";
import * as tpl from "./templates.js";

const CONFIRM_MS = 3000;
const BUSY_PHASES = new Set(["draining", "connecting"]);
const FAIL_PHASES = new Set(["failed", "disconnected"]);

export function createView(root, { workspace, getNodeName }) {
    root.classList.add("panel", "ssh-workspace");
    root.hidden = true;

    let nodeId = "";
    let limitReached = false;
    const opened = new Set();
    const collapsed = new Map(); // nodeId -> 用户选择
    const panes = new Map(); // tabId -> pane
    const listeners = new AbortController();
    let el = {};
    let fitFrame = 0;

    const observer =
        typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => scheduleFit());

    function buildShell() {
        root.innerHTML = tpl.shellHtml();
        const q = (role) => root.querySelector(`[data-role="${role}"]`);
        const hosts = el.panes;
        el = {
            node: q("head-node"),
            body: q("body"),
            tabs: q("tabs"),
            limit: q("limit"),
            other: q("other-hint"),
            closed: q("closed"),
            empty: q("empty"),
            panes: q("panes"),
        };
        if (hosts) el.panes.replaceWith((el.panes = hosts));
        else observer?.observe(el.panes);
    }

    const activeTab = () => workspace.active(nodeId);
    const isCollapsed = () =>
        collapsed.get(nodeId) ?? (!opened.has(nodeId) && workspace.list(nodeId).length === 0);

    function scheduleFit() {
        cancelAnimationFrame(fitFrame);
        fitFrame = requestAnimationFrame(() => {
            const tab = activeTab();
            if (!tab || root.hidden || isCollapsed()) return;
            const size = tab.terminal.fit();
            if (size) tab.session.resize(size.cols, size.rows);
        });
    }

    // ---------- 单个终端面板 ----------
    function paneFor(tab) {
        let pane = panes.get(tab.id);
        if (pane) return pane;
        const element = document.createElement("section");
        element.className = "ssh-pane";
        element.dataset.paneFor = tab.id;
        element.hidden = true;
        element.innerHTML = tpl.paneHtml();
        const q = (role) => element.querySelector(`[data-role="${role}"]`);
        pane = {
            element,
            win: q("win"),
            stage: q("stage"),
            text: q("status-text"),
            actions: q("status-actions"),
            overlay: q("overlay"),
            authMode: "", // 用户主动打开的验证表单："" | "attach" | "new"
            pendingSubmit: false, // 是否由表单提交触发当前连接尝试
            inputError: "",
            confirming: null,
            loadFailed: false,
            lastPhase: "",
            overlayKey: "",
            actionsKey: "",
        };
        q("viewport").prepend(tab.terminal.element);
        el.panes.append(element);
        panes.set(tab.id, pane);
        loadTerminal(tab, pane);
        return pane;
    }

    function loadTerminal(tab, pane) {
        pane.loadFailed = false;
        tab.terminal.load().then(
            () => {
                if (!panes.has(tab.id)) return;
                renderPane(tab);
                scheduleFit();
            },
            (err) => {
                console.error(err);
                pane.loadFailed = true;
                if (panes.has(tab.id)) renderPane(tab);
            },
        );
    }

    function syncAuthState(pane, state) {
        if (pane.lastPhase === state.phase) {
            // 同步拒绝（如 attachWithTotp 的 rate_limited）不改变 phase：
            // 仅同步本次提交错误并解除提交锁，保留用户所选模式。
            if (state.phase === "auth" && pane.pendingSubmit) {
                pane.pendingSubmit = false;
                pane.inputError = state.error;
            }
            return;
        }
        pane.lastPhase = state.phase;
        pane.inputError = state.phase === "auth" ? state.error : "";
        clearTimeout(pane.confirming);
        pane.confirming = null;
        const submitting = pane.pendingSubmit;
        if (submitting && BUSY_PHASES.has(state.phase)) return;
        pane.pendingSubmit = false;
        if (submitting && FAIL_PHASES.has(state.phase)) {
            pane.inputError = state.error;
            return;
        }
        pane.authMode = "";
    }

    function renderPane(tab) {
        const pane = paneFor(tab);
        const state = tab.session.snapshot();
        syncAuthState(pane, state);
        const connecting = pane.pendingSubmit && BUSY_PHASES.has(state.phase);
        const showAuth = state.phase === "auth" || pane.authMode !== "";
        const showEnded = state.phase === "ended" && !showAuth;
        const attach = Boolean(state.sessionId) && pane.authMode !== "new";

        pane.stage.dataset.phase = tpl.STAGE[state.phase];
        pane.win.classList.toggle("is-locked", state.phase !== "ready");
        pane.text.textContent = tpl.statusText(state);

        const actionsKey = [getLang(), state.phase, state.sessionId, state.canResume, Boolean(pane.confirming), showAuth].join();
        if (actionsKey !== pane.actionsKey) {
            pane.actionsKey = actionsKey;
            pane.actions.innerHTML = tpl.actionsHtml(state, {
                confirming: Boolean(pane.confirming),
                overlay: showAuth || showEnded,
            });
        }

        const form = {
            attach,
            hasSession: Boolean(state.sessionId),
            canResume: state.canResume,
            error: pane.inputError,
            loading: !tab.terminal.isReady && !pane.loadFailed,
            loadFailed: pane.loadFailed,
            connecting,
        };
        const overlayKey = showAuth
            ? [getLang(), ...Object.values(form)].join()
            : showEnded
              ? `${getLang()},${state.endReason}`
              : "";
        if (overlayKey === pane.overlayKey) return;
        pane.overlayKey = overlayKey;
        // 重绘表单时保留正在输入的验证码与焦点。
        const input = pane.overlay.querySelector("[data-totp-input]");
        const draft = input?.value ?? "";
        const hadFocus = pane.overlay.contains(document.activeElement);
        pane.overlay.hidden = !showAuth && !showEnded;
        pane.overlay.innerHTML = showAuth
            ? tpl.authHtml(tab.nodeId, form)
            : showEnded
              ? tpl.endedHtml(tab.nodeId, state.endReason)
              : "";
        const next = pane.overlay.querySelector("[data-totp-input]");
        if (next) next.value = draft;
        if (hadFocus) next?.focus();
    }

    /** 仅在焦点空闲或已位于面板内时移动焦点，避免打断其他操作。 */
    function focusPane() {
        const tab = activeTab();
        if (!tab || root.hidden || isCollapsed()) return;
        const owner = document.activeElement;
        if (owner && owner !== document.body && !root.contains(owner)) return;
        const pane = panes.get(tab.id);
        if (!pane) return;
        const input = pane.overlay.querySelector("[data-totp-input]");
        if (input) input.focus({ preventScroll: true });
        else if (tab.session.snapshot().phase === "ready") tab.terminal.focus();
    }

    // ---------- 整体渲染 ----------
    function render() {
        for (const [id, pane] of panes) {
            if (workspace.get(id)) continue;
            clearTimeout(pane.confirming);
            pane.element.remove();
            panes.delete(id);
        }
        const tabs = workspace.list(nodeId);
        const hints = nodeId ? workspace.hints(nodeId) : [];
        root.hidden = !nodeId || !(opened.has(nodeId) || tabs.length || hints.length);
        if (root.hidden) return;

        const active = activeTab();
        const folded = isCollapsed();
        root.classList.toggle("is-collapsed", folded);
        el.body.hidden = folded;
        const toggle = root.querySelector('[data-ssh-action="toggle-collapse"]');
        toggle.setAttribute("aria-expanded", String(!folded));
        el.node.textContent = `· ${getNodeName(nodeId)}`;
        if (folded && hints.length && !tabs.length) {
            el.node.textContent += ` · ${hints.length} ↺`;
        }

        el.tabs.innerHTML = tabs
            .map((tab) => tpl.tabHtml(tab, tab.session.snapshot(), tab === active))
            .join("");
        el.limit.hidden = !limitReached || workspace.size < workspace.maxTabs;

        const others = workspace.list().filter((tab) => tab.nodeId !== nodeId);
        el.other.hidden = others.length === 0;
        const ids = [...new Set(others.map((tab) => tab.nodeId))];
        el.other.innerHTML = others.length
            ? tpl.otherNodesHtml(others.length, ids.map((id) => ({ id, name: getNodeName(id) })))
            : "";

        el.closed.hidden = hints.length === 0;
        el.closed.innerHTML = tpl.hintsHtml(hints);
        el.empty.hidden = tabs.length !== 0;

        if (folded) return;
        for (const tab of tabs) renderPane(tab);
        for (const [id, pane] of panes) pane.element.hidden = id !== active?.id;
    }

    function update(tabId) {
        const tab = tabId && workspace.get(tabId);
        const before = tab && panes.get(tabId)?.lastPhase;
        render();
        if (!tab) return;
        // 后台节点或当前节点折叠时，也要同步会话状态，避免展开后误判提交状态。
        if (panes.has(tabId) && (tab.nodeId !== nodeId || isCollapsed())) renderPane(tab);
        const phase = tab.session.snapshot().phase;
        if (tab === activeTab() && before !== phase && (phase === "ready" || phase === "auth")) {
            focusPane();
            scheduleFit();
        }
    }

    function reveal() {
        collapsed.set(nodeId, false);
        render();
        scheduleFit();
        requestAnimationFrame(focusPane);
    }

    function openCurrent(options) {
        if (!nodeId) return;
        opened.add(nodeId);
        const tab = workspace.openForNode(nodeId, options);
        limitReached = !tab;
        if (limitReached) {
            reveal();
            el.limit.textContent = tpl.limitText(workspace.maxTabs, getNodeName(nodeId));
            return;
        }
        workspace.select(tab.id);
        reveal();
    }

    // ---------- 事件 ----------
    function paneAction(tab, pane, action) {
        const { session } = tab;
        if (action === "retry") {
            pane.pendingSubmit = false;
            pane.authMode = "";
            session.retry();
        } else if (action === "disconnect") {
            pane.pendingSubmit = false;
            pane.authMode = "";
            session.disconnect();
        } else if (action === "totp-attach" || action === "totp-new") {
            pane.authMode = action === "totp-new" ? "new" : "attach";
            pane.inputError = "";
            renderPane(tab);
            focusPane();
            return;
        } else if (action === "reload") loadTerminal(tab, pane);
        else if (action === "terminate") {
            if (!pane.confirming) {
                pane.confirming = setTimeout(() => {
                    pane.confirming = null;
                    if (panes.has(tab.id)) renderPane(tab);
                }, CONFIRM_MS);
            } else session.terminate();
        }
        if (panes.has(tab.id)) renderPane(tab);
    }

    function cancelConfirms() {
        for (const [id, pane] of panes) {
            if (!pane.confirming) continue;
            clearTimeout(pane.confirming);
            pane.confirming = null;
            const tab = workspace.get(id);
            if (tab) renderPane(tab);
        }
    }

    function onClick(event) {
        const target = event.target.closest("button");
        if (!target) return;
        const data = target.dataset;
        if (data.sshAction === "new-tab") return openCurrent({ newTab: true });
        if (data.sshAction === "toggle-collapse") {
            const next = !isCollapsed();
            collapsed.set(nodeId, next);
            render();
            if (!next) scheduleFit();
            return;
        }
        if (data.tabSelect) {
            cancelConfirms();
            workspace.select(data.tabSelect);
            scheduleFit();
            return requestAnimationFrame(focusPane);
        }
        if (data.tabClose) return workspace.close(data.tabClose);
        if (data.restore) {
            opened.add(nodeId);
            limitReached = !workspace.restore(data.restore);
            if (limitReached) el.limit.textContent = tpl.limitText(workspace.maxTabs, getNodeName(nodeId));
            return reveal();
        }
        if (data.dismiss) return workspace.dismissHint(data.dismiss);
        if (data.paneAction) {
            const id = target.closest("[data-pane-for]")?.dataset.paneFor;
            const tab = workspace.get(id);
            if (tab) paneAction(tab, panes.get(id), data.paneAction);
        }
    }

    function onSubmit(event) {
        event.preventDefault();
        const id = event.target.closest("[data-pane-for]")?.dataset.paneFor;
        const tab = workspace.get(id);
        if (!tab || !tab.terminal.isReady) return;
        const pane = panes.get(id);
        if (pane.pendingSubmit) return;
        const input = event.target.querySelector("[data-totp-input]");
        const code = input.value;
        input.value = ""; // 验证码只在本次调用栈内存在
        if (!code || utf8Length(code) > MAX_TOTP_BYTES) {
            pane.inputError = "bad_totp_format";
            renderPane(tab);
            return;
        }
        const attach = Boolean(tab.session.snapshot().sessionId) && pane.authMode !== "new";
        pane.authMode = attach ? "attach" : "new";
        pane.pendingSubmit = true;
        pane.inputError = "";
        if (attach) tab.session.attachWithTotp(code);
        else tab.session.connectNew(code);
        renderPane(tab);
    }

    const options = { signal: listeners.signal };
    buildShell();
    root.addEventListener("click", onClick, options);
    root.addEventListener("submit", onSubmit, options);
    const unsubscribe = workspace.subscribe(update);
    const offLang = onLangChange(() => {
        buildShell();
        render();
    });

    return {
        openCurrent,
        setRoute(id) {
            cancelConfirms();
            nodeId = id || "";
            limitReached = false;
            render();
            scheduleFit();
        },
        dispose() {
            listeners.abort();
            unsubscribe();
            offLang?.();
            observer?.disconnect();
            cancelAnimationFrame(fitFrame);
            panes.forEach((pane) => clearTimeout(pane.confirming));
            panes.clear();
            root.replaceChildren();
            root.hidden = true;
        },
    };
}
