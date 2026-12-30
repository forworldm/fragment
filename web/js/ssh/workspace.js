// WebSSH 多标签工作区（独立模块）：
//   - 挂载在 Reef #container 之外的 <section id="ssh-workspace">，实时快照刷新不会销毁终端 DOM
//   - 只在节点详情页（ui.id 非空）展示与新建；列表页从不挂载/打开 SSH
//   - 每个标签页持有独立的 xterm Terminal、持久 DOM 面板和会话状态机
//   - 网络抖动 / 传输中断 -> 用保存的 resume_token + 已渲染游标自动 attach（不消耗 TOTP）
//   - 误操作关闭标签页 -> 不发 user_terminate，放入“最近关闭”，恢复时嵌入 TOTP 接管原 session_id
//   - 网站登录失效 -> 通过注入的 probeWebsiteAuth 诊断并引导手动登录；登录成功后自动恢复 token 会话
//   - 不 import auth/* 或 state/*，所有外部协作均通过 createSshWorkspace 的 options 注入

import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { t, onLangChange } from "../i18n/index.js";
import { escapeHtml } from "../utils/format.js";
import {
    DEFAULT_WINDOW,
    buildNewOpen,
    buildTokenAttachOpen,
    buildTotpAttachOpen,
    buildSshUrl,
} from "./protocol.js";
import { SshSession, isTokenReconnectable } from "./session.js";

const OVERLAY_PHASES = new Set(["totp", "need-login", "auth-failed", "ended", "error"]);
const MAX_CLOSED = 8;
const MAX_TOKEN_RETRY = 10;

const TERM_THEME = {
    background: "#24221e",
    foreground: "#ece6d8",
    cursor: "#8fbba6",
    cursorAccent: "#24221e",
    selectionBackground: "#3d4a42",
    black: "#2b2925",
    red: "#e07f6b",
    green: "#86b79a",
    yellow: "#dcb15a",
    blue: "#8fa9d4",
    magenta: "#c38eb4",
    cyan: "#7fb9a4",
    white: "#ece6d8",
    brightBlack: "#7d7568",
    brightRed: "#f09380",
    brightGreen: "#9bd0ad",
    brightYellow: "#ecc673",
    brightBlue: "#a8bfe6",
    brightMagenta: "#d6a6c7",
    brightCyan: "#97ccb9",
    brightWhite: "#fbf8f2",
};

const TERMINAL_ICON = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 9 3 3-3 3M12.5 15H17"/></svg>`;

export function createSshWorkspace(root, options = {}) {
    if (!root) throw new Error("createSshWorkspace requires a root element");
    const {
        getServer = () => undefined,
        getCurrentNodeId = () => "",
        onRequestWebsiteLogin = () => {},
        probeWebsiteAuth = null,
    } = options;

    root.classList.add("panel", "ssh-workspace");
    root.hidden = true;

    let activeNodeId = "";
    let tabSeq = 0;
    let termSeq = 0;
    let disposed = false;
    let bodyCollapsed = false;
    const openedForNode = new Set();
    const tabs = []; // 所有未关闭的活动标签（可属于不同节点；显示时按当前详情节点过滤）
    const closedTabs = []; // 最近关闭（保留 xterm 缓冲区、sessionId 与游标于内存）
    const activeByNode = new Map(); // nodeId -> tab.id

    root.innerHTML = `
        <div class="ssh-workspace__head">
            <h2 class="panel__title ssh-workspace__title">
                <span>${escapeHtml(t("ssh.title"))}</span>
                <span class="ssh-head__node" data-role="head-node"></span>
            </h2>
            <div class="ssh-head__actions">
                <button type="button" class="btn ssh-btn-sm" data-ssh-action="new-tab">${escapeHtml(t("ssh.newTerminal"))}</button>
                <button type="button" class="icon-btn ssh-icon-btn" data-ssh-action="toggle-collapse" aria-label="${escapeHtml(t("ssh.collapse"))}" title="${escapeHtml(t("ssh.collapse"))}">
                    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
                </button>
            </div>
        </div>
        <div class="ssh-body" data-role="body">
            <div class="ssh-tabs" role="tablist" data-role="tabs" aria-label="${escapeHtml(t("ssh.tabsAria"))}"></div>
            <div class="ssh-other-hint" data-role="other-hint" hidden></div>
            <div class="ssh-closed" data-role="closed" hidden></div>
            <div class="ssh-empty-bar" data-role="empty" hidden style="margin-top:10px"></div>
        </div>
    `;

    const el = {
        body: root.querySelector('[data-role="body"]'),
        headNode: root.querySelector('[data-role="head-node"]'),
        tabs: root.querySelector('[data-role="tabs"]'),
        otherHint: root.querySelector('[data-role="other-hint"]'),
        closed: root.querySelector('[data-role="closed"]'),
        empty: root.querySelector('[data-role="empty"]'),
    };
    const panesHost = document.createElement("div");
    panesHost.className = "ssh-panes";
    el.empty.after(panesHost);

    // 所有 visible 终端共享一个 resize 观察器（只 fit 当前可见的标签）
    const resizeObserver =
        typeof ResizeObserver !== "undefined"
            ? new ResizeObserver(() => scheduleFit())
            : null;
    resizeObserver?.observe(panesHost);
    let fitFrame = 0;
    function scheduleFit() {
        cancelAnimationFrame(fitFrame);
        fitFrame = requestAnimationFrame(() => {
            for (const tab of tabs) {
                if (tab.paneEl && !tab.paneEl.hidden && !root.hidden && !bodyCollapsed) {
                    safeFit(tab);
                }
            }
        });
    }

    function serverLabel(nodeId) {
        const s = getServer(nodeId);
        return s?.metadata?.name || nodeId;
    }

    function nodeVisibleTabs(nodeId = activeNodeId) {
        return tabs.filter((tab) => tab.nodeId === nodeId);
    }

    function currentActiveTab() {
        const list = nodeVisibleTabs();
        const wanted = activeByNode.get(activeNodeId);
        return list.find((tab) => tab.id === wanted) || list[0] || null;
    }

    // ---------------- 创建标签与持久面板 ----------------
    function ensureTerm(tab) {
        if (tab.term) return;
        tab.term = new Terminal({
            cursorBlink: true,
            cursorStyle: "bar",
            fontFamily: '"SF Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
            fontSize: 13.5,
            lineHeight: 1.28,
            scrollback: 4000,
            allowProposedApi: false,
            theme: TERM_THEME,
            disableStdin: true,
        });
        tab.fitAddon = new FitAddon();
        tab.term.loadAddon(tab.fitAddon);
        tab.term.onData((data) => {
            // 统一由 session.canSendInput()/sendInput() 门禁：replay/断线时绝不发送或补发
            tab.session?.sendInput(data);
        });
        tab.term.onBinary((str) => {
            if (!tab.session) return;
            const bytes = Uint8Array.from(str, (ch) => ch.charCodeAt(0) & 0xff);
            tab.session.sendInput(bytes);
        });

        tab.paneEl = document.createElement("section");
        tab.paneEl.className = "ssh-pane";
        tab.paneEl.dataset.paneFor = tab.id;
        tab.paneEl.innerHTML = `
            <div class="ssh-term-window" data-role="win">
                <div class="ssh-stage" data-role="stage" data-phase="${tab.phase}">
                    <div class="ssh-status">
                        <div class="ssh-status__left">
                            <span class="ssh-status__dot" aria-hidden="true"></span>
                            <span data-role="status-text"></span>
                        </div>
                        <div class="ssh-status__right" data-role="status-actions"></div>
                    </div>
                    <div class="ssh-viewport">
                        <div class="ssh-xterm-host" data-role="xterm"></div>
                        <div class="ssh-overlay" data-role="overlay"></div>
                    </div>
                </div>
            </div>`;
        tab.winEl = tab.paneEl.querySelector('[data-role="win"]');
        tab.stageEl = tab.paneEl.querySelector('[data-role="stage"]');
        tab.statusTextEl = tab.paneEl.querySelector('[data-role="status-text"]');
        tab.statusActionsEl = tab.paneEl.querySelector('[data-role="status-actions"]');
        tab.overlayEl = tab.paneEl.querySelector('[data-role="overlay"]');
        tab.xtermHostEl = tab.paneEl.querySelector('[data-role="xterm"]');
        tab.term.open(tab.xtermHostEl);
        tab.termOpened = true;
        panesHost.append(tab.paneEl);
    }

    function safeFit(tab) {
        if (!tab.term || !tab.paneEl || tab.paneEl.hidden) return;
        try {
            tab.fitAddon.fit();
            if (tab.term.cols > 0 && tab.term.rows > 0) {
                tab.cols = Math.min(1000, Math.max(1, tab.term.cols));
                tab.rows = Math.min(1000, Math.max(1, tab.term.rows));
                tab.session?.resize(tab.cols, tab.rows);
            }
        } catch {
            /* 尺寸未就绪时忽略 */
        }
    }

    function createTab(nodeId, { activate = true } = {}) {
        const tab = {
            id: `t${++tabSeq}`,
            seq: ++termSeq,
            nodeId,
            phase: "totp",
            intent: "new", // "new" | "attach"（TOTP 占位默认模式）
            errorCode: "",
            hintKey: "",
            endKey: "",
            sessionId: "",
            resumeToken: "",
            renderedOffset: 0n, // 已交给终端并渲染的字节绝对游标（BigInt）
            expectedOffset: 0n, // 本次连接 Open 请求的游标
            attemptMode: "", // new | token | totp-attach
            session: null,
            connGen: 0,
            reconnectTimer: null,
            reconnectAttempt: 0,
            confirmTimer: null,
            confirmTerminate: false,
            hadReady: false,
            reattachedLast: false,
            closedByUser: false,
            cols: 96,
            rows: 28,
            term: null,
            paneEl: null,
        };
        tabs.push(tab);
        ensureTerm(tab);
        if (activate) activeByNode.set(nodeId, tab.id);
        return tab;
    }

    // ---------------- 打开 / 关闭 / 路由 ----------------
    function openForNode(nodeId, { newTab = false } = {}) {
        if (!nodeId || typeof nodeId !== "string") return;
        openedForNode.add(nodeId);
        activeNodeId = nodeId;
        const list = nodeVisibleTabs(nodeId);
        let active = list.find((tab) => tab.id === activeByNode.get(nodeId)) || list[0];
        if (newTab || !active) {
            active = createTab(nodeId);
        }
        root.hidden = false;
        bodyCollapsed = false;
        renderAll();
        if (getCurrentNodeId() === nodeId || activeNodeId === nodeId) {
            root.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
        }
        focusActiveSoon(active);
    }

    function syncRoute(nodeId) {
        const id = typeof nodeId === "string" ? nodeId : "";
        const changedNode = id !== activeNodeId;
        activeNodeId = id;
        if (!id) {
            root.hidden = true; // 只在节点详情页打开/展示 SSH
            renderTabs();
            renderPanes();
            return;
        }
        const list = nodeVisibleTabs(id);
        const shouldShow = list.length > 0 || openedForNode.has(id) || closedForNode(id).length > 0;
        root.hidden = !shouldShow;
        if (shouldShow && !activeByNode.get(id) && list[0]) {
            activeByNode.set(id, list[0].id);
        }
        if (changedNode) {
            for (const tab of tabs) if (tab.confirmTimer) clearTimeout(tab.confirmTimer);
        }
        renderAll();
        if (!root.hidden) scheduleFit();
    }

    function closedForNode(nodeId = activeNodeId) {
        return closedTabs.filter((tab) => tab.nodeId === nodeId);
    }

    function closeTab(localId) {
        const idx = tabs.findIndex((tab) => tab.id === localId);
        if (idx === -1) return;
        const [tab] = tabs.splice(idx, 1);
        tab.closedByUser = true;
        clearTimeout(tab.reconnectTimer);
        clearTimeout(tab.confirmTimer);
        tab.reconnectTimer = null;
        // 普通关闭标签页：关闭 WS 但不发 user_terminate（远端会话按保留策略保留，供稍后恢复）
        try {
            tab.session?.close();
        } catch {
            /* 忽略 */
        }
        tab.session = null;
        tab.phase = "closed";
        tab.closedAt = Date.now();
        tab.paneEl.hidden = true; // DOM 与终端缓冲保留，便于恢复后无缝接回

        closedTabs.unshift(tab);
        while (closedTabs.length > MAX_CLOSED) {
            disposeTabFully(closedTabs.pop());
        }

        const list = nodeVisibleTabs(tab.nodeId);
        if (activeByNode.get(tab.nodeId) === localId) {
            if (list[0]) activeByNode.set(tab.nodeId, list[0].id);
            else activeByNode.delete(tab.nodeId);
        }
        renderAll();
        focusActiveSoon(currentActiveTab());
    }

    function restoreClosedTab(localId) {
        const idx = closedTabs.findIndex((tab) => tab.id === localId);
        if (idx === -1) return;
        const tab = closedTabs.splice(idx, 1)[0];
        tab.closedByUser = false;
        openedForNode.add(tab.nodeId);
        tabs.push(tab);
        activeByNode.set(tab.nodeId, tab.id);
        tab.phase = "totp";
        tab.intent = tab.sessionId ? "attach" : "new";
        tab.errorCode = "";
        tab.hintKey = "closedRestore";
        tab.reconnectAttempt = 0;
        ensureTerm(tab);
        renderAll();
        // 保持光标在已有的渲染游标处；TOTP attach 从该游标继续
        focusTOTPSoon(tab);
    }

    function dismissClosedTab(localId) {
        const idx = closedTabs.findIndex((tab) => tab.id === localId);
        if (idx === -1) return;
        const tab = closedTabs.splice(idx, 1)[0];
        disposeTabFully(tab);
        renderAll();
    }

    function disposeTabFully(tab) {
        clearTimeout(tab.reconnectTimer);
        clearTimeout(tab.confirmTimer);
        try {
            tab.session?.close();
        } catch {
            /* 忽略 */
        }
        tab.session = null;
        tab.resumeToken = ""; // 彻底清除内存令牌引用
        try {
            tab.term?.dispose();
        } catch {
            /* 忽略 */
        }
        tab.paneEl?.remove();
    }

    function selectTab(localId) {
        const tab = tabs.find((item) => item.id === localId);
        if (!tab || tab.nodeId !== activeNodeId) return;
        activeByNode.set(activeNodeId, tab.id);
        renderPanes();
        renderTabs();
        renderStatusOf(tab);
        renderOverlayOf(tab);
        if (OVERLAY_PHASES.has(tab.phase)) focusTOTPSoon(tab);
        else {
            requestAnimationFrame(() => {
                safeFit(tab);
                tab.term?.focus();
            });
        }
    }

    // ---------------- 连接管理 ----------------
    function clearReconnect(tab) {
        clearTimeout(tab.reconnectTimer);
        tab.reconnectTimer = null;
    }

    function closeCurrentSocket(tab) {
        const old = tab.session;
        tab.session = null;
        if (old) {
            try {
                old.close();
            } catch {
                /* 忽略 */
            }
        }
    }

    function termSize(tab) {
        safeFit(tab);
        const cols = Math.min(1000, Math.max(1, tab.term?.cols || tab.cols || 80));
        const rows = Math.min(1000, Math.max(1, tab.term?.rows || tab.rows || 24));
        tab.cols = cols;
        tab.rows = rows;
        return { cols, rows };
    }

    /** 统一的连接入口：kind = new | token | totp-attach */
    function startConnection(tab, kind, totp = "") {
        if (disposed || tab.closedByUser || !tabs.includes(tab)) return;
        clearReconnect(tab);
        closeCurrentSocket(tab);

        if (!tab.paneEl || tab.paneEl.hidden) {
            // 重新让该 pane 可见以便测量尺寸
            tab.paneEl.hidden = false;
        }
        ensureTerm(tab);
        if (!tab.term) {
            renderAll();
            return;
        }
        const { cols, rows } = termSize(tab);

        let openText = "";
        try {
            if (kind === "new") {
                openText = buildNewOpen({ totp, cols, rows, initialWindow: DEFAULT_WINDOW });
            } else if (kind === "token") {
                openText = buildTokenAttachOpen({
                    sessionId: tab.sessionId,
                    resumeToken: tab.resumeToken,
                    outputOffset: tab.renderedOffset,
                    cols,
                    rows,
                    initialWindow: DEFAULT_WINDOW,
                });
            } else {
                openText = buildTotpAttachOpen({
                    sessionId: tab.sessionId,
                    totp,
                    outputOffset: tab.renderedOffset,
                    cols,
                    rows,
                    initialWindow: DEFAULT_WINDOW,
                });
            }
        } catch {
            totp = "";
            tab.phase = "totp";
            tab.errorCode = "invalid_request";
            renderPanes();
            return;
        }
        totp = ""; // 局部变量尽快丢弃引用，绝不存进 tab

        if (kind === "new") {
            // 新建空白会话：清掉旧屏幕与游标，避免把不同会话字节拼接
            tab.term.reset();
            tab.renderedOffset = 0n;
            tab.sessionId = "";
            tab.resumeToken = "";
        }

        tab.expectedOffset = tab.renderedOffset;
        tab.attemptMode = kind;
        tab.phase = kind === "token" && tab.hadReady ? "reconnecting" : "connecting";
        tab.errorCode = "";
        tab.hintKey = "";
        tab.confirmTerminate = false;
        clearTimeout(tab.confirmTimer);

        const gen = ++tab.connGen;
        let gotReady = false;
        const url = buildSshUrl(tab.nodeId, location.href);

        const session = new SshSession({
            url,
            openText,
            WebSocketClass: globalThis.WebSocket,
            onOutput: (bytes, done) => {
                const write = () => {
                    tab.renderedOffset += BigInt(bytes.byteLength);
                    done();
                };
                if (tab.term) tab.term.write(bytes, write);
                else write();
            },
            onReady: (ready) => {
                if (tab.connGen !== gen || tab.closedByUser) return;
                gotReady = true;
                tab.sessionId = ready.sessionId;
                tab.resumeToken = ready.resumeToken; // 若为 TOTP 接管这里保存轮换后的新令牌
                tab.reconnectAttempt = 0;
                tab.hadReady = true;
                tab.reattachedLast = ready.reattached;
                // 权威起点若与本地视图预期不一致，重置终端视图与游标，避免错位拼接（规范 6.1）
                if (ready.replayOffset !== tab.expectedOffset) {
                    tab.term?.reset();
                    tab.renderedOffset = ready.replayOffset;
                    tab.expectedOffset = ready.replayOffset;
                }
                if (tab.term) tab.term.options.disableStdin = true;
            },
            onState: (phase) => {
                if (tab.connGen !== gen || tab.closedByUser) return;
                if (phase === "replaying") {
                    tab.phase = "replaying";
                    if (tab.term) tab.term.options.disableStdin = true;
                    renderStatusOf(tab);
                    renderOverlayOf(tab);
                } else if (phase === "ready" && tab.phase !== "ready") {
                    // interactive 在 onInteractive 中开放，状态条保持一致
                    renderStatusOf(tab);
                }
            },
            onInteractive: () => {
                if (tab.connGen !== gen || tab.closedByUser) return;
                tab.phase = "ready";
                tab.errorCode = "";
                tab.hintKey = "";
                if (tab.term) tab.term.options.disableStdin = false;
                renderStatusOf(tab);
                renderOverlayOf(tab);
                renderTabs();
                safeFit(tab);
            },
            onProtocolError: () => {
                if (tab.connGen !== gen || tab.closedByUser) return;
                if (tab.term) tab.term.options.disableStdin = true;
            },
            onOpenError: (code) => {
                if (tab.connGen !== gen || tab.closedByUser) return;
                tab.errorCode = code;
            },
            onClose: (info) => {
                if (tab.connGen !== gen || tab.closedByUser || disposed) return;
                if (tab.session === session) tab.session = null;
                if (tab.term) tab.term.options.disableStdin = true;
                handleConnectionClosed(tab, info, { gotReady, attemptMode: kind });
            },
        });

        tab.session = session;
        renderPanes();
        renderStatusOf(tab);
        renderOverlayOf(tab);
        renderTabs();
        session.start();
    }

    function handleConnectionClosed(tab, info, { gotReady, attemptMode }) {
        // 用户明确结束终端（本地 terminate 或远端 user_terminate）
        if (info.userTerminated || info.appReason === 1) {
            clearReconnect(tab);
            tab.sessionId = "";
            tab.resumeToken = "";
            tab.reconnectAttempt = 0;
            tab.phase = "ended";
            tab.endKey = "ssh.endUserTerminate";
            tab.intent = "new";
            renderAllForTab(tab);
            return;
        }
        if (info.appReason === 3) {
            // shell_exit：远端 shell 正常退出，会话不能再接管
            clearReconnect(tab);
            tab.sessionId = "";
            tab.resumeToken = "";
            tab.reconnectAttempt = 0;
            tab.phase = "ended";
            tab.endKey = "ssh.endShellExit";
            tab.intent = "new";
            renderAllForTab(tab);
            return;
        }
        if (info.protocolFailed || info.appReason === 4 || info.appReason === 2) {
            clearReconnect(tab);
            if (info.appReason === 2 && attemptMode === "new") {
                tab.sessionId = "";
                tab.resumeToken = "";
            }
            tab.phase = "error";
            tab.errorCode = info.appReason === 2 ? "start_failed" : "protocol_error";
            if (!tab.sessionId) tab.intent = "new";
            renderAllForTab(tab);
            return;
        }

        // Open 文本拒绝：绝不自动重试 TOTP；令牌 auth_failed 则给 TOTP 接管/新建选项
        if (info.openError) {
            const code = info.openError;
            clearReconnect(tab);
            tab.reconnectAttempt = 0;
            tab.errorCode = code;
            tab.phase = code === "auth_failed" || code === "locked" ? "totp" : "error";
            if (attemptMode === "token" && code === "auth_failed") {
                tab.phase = "auth-failed";
                tab.errorCode = "token_invalid";
            }
            if (code === "start_failed" || (attemptMode === "new" && code === "unavailable")) {
                // 保留输入占位
            }
            if (attemptMode === "token" && code !== "auth_failed" && tab.sessionId) {
                tab.intent = "attach";
            } else if (!tab.sessionId) {
                tab.intent = "new";
            }
            renderAllForTab(tab);
            focusTOTPSoon(tab);
            return;
        }

        // 传输层断开 / 无文本错误的关闭
        const isTokenMode = attemptMode === "token" || (gotReady && Boolean(tab.resumeToken));
        if (isTokenMode && tab.resumeToken && isTokenReconnectable(info, true)) {
            diagnoseWebsiteBeforeToken(tab, info);
            return;
        }

        // 初次 TOTP / TOTP 接管在 Ready 前连接关闭：诊断是否是网站登录未通过（401）
        diagnoseWebsiteBeforeTotp(tab, attemptMode, info);
    }

    async function diagnoseWebsiteBeforeToken(tab, info) {
        if (probeWebsiteAuth) {
            const res = await safeProbe();
            if (tab.closedByUser || !tabs.includes(tab)) return;
            if (res?.state === "unauthenticated") {
                tab.phase = "need-login";
                tab.hintKey = "";
                renderAllForTab(tab);
                return;
            }
        }
        scheduleTokenReconnect(tab);
    }

    async function diagnoseWebsiteBeforeTotp(tab, attemptMode, info) {
        // 已经拿到过 resumeToken 的会话，TOTP 接管在升级阶段失败后也可退回 token 恢复提示
        if (probeWebsiteAuth) {
            const res = await safeProbe();
            if (tab.closedByUser || !tabs.includes(tab)) return;
            if (res?.state === "unauthenticated") {
                tab.phase = "need-login";
                tab.hintKey = "";
                renderAllForTab(tab);
                return;
            }
        }
        if (!tab.closedByUser && tabs.includes(tab)) {
            tab.phase = "error";
            tab.errorCode = info?.kind === "transport_timeout" ? "unavailable" : "ws_failed";
            tab.intent = tab.sessionId ? "attach" : "new";
            renderAllForTab(tab);
            focusTOTPSoon(tab);
        }
    }

    async function safeProbe() {
        try {
            return await probeWebsiteAuth();
        } catch {
            return { state: "unknown" };
        }
    }

    function scheduleTokenReconnect(tab) {
        if (tab.closedByUser || !tabs.includes(tab) || !tab.resumeToken || !tab.sessionId) return;
        tab.phase = "reconnecting";
        if (tab.term) tab.term.options.disableStdin = true;
        tab.reconnectAttempt += 1;
        renderStatusOf(tab);
        renderOverlayOf(tab);
        renderTabs();
        if (tab.reconnectAttempt > MAX_TOKEN_RETRY) {
            tab.phase = "error";
            tab.errorCode = "unavailable";
            tab.intent = tab.sessionId ? "attach" : "new";
            renderAllForTab(tab);
            return;
        }
        const base = Math.min(8000, 600 * 2 ** Math.min(tab.reconnectAttempt - 1, 4));
        const delay = base + Math.floor(Math.random() * 220);
        clearReconnect(tab);
        tab.reconnectTimer = setTimeout(() => {
            tab.reconnectTimer = null;
            if (!tab.closedByUser && tabs.includes(tab)) startConnection(tab, "token");
        }, delay);
    }

    function submitTotpForm(form) {
        const localId = form.dataset.tabId;
        const tab = tabs.find((item) => item.id === localId);
        if (!tab || tab.closedByUser) return;
        const input = form.querySelector("[data-totp-input]");
        const value = input?.value || ""; // 保留前导零：按字符串处理，不 Number()
        if (!/^[0-9]{6,8}$/.test(value)) {
            tab.errorCode = "bad_totp_format";
            renderOverlayOf(tab);
            tab.overlayEl.querySelector("[data-totp-input]")?.focus();
            return;
        }
        // 根据占位当前选择的意图决定 new 还是 attach（attach 需要已有 session_id）
        let kind = tab.intent === "attach" && tab.sessionId ? "totp-attach" : "new";
        const totpCopy = value;
        if (input) input.value = ""; // 立即清空界面 TOTP，绝不留在占位框里或存入 tab
        startConnection(tab, kind, totpCopy);
        kind = "";
    }

    // ---------------- 网站登录事件接口（由 main.js 注入/回调） ----------------
    function onWebsiteLogin() {
        for (const tab of [...tabs]) {
            if (tab.closedByUser || tab.phase !== "need-login") continue;
            if (tab.sessionId && tab.resumeToken) {
                // 持有恢复令牌：登录恢复网站 Cookie 后自动用 token attach 恢复原终端（不需要 TOTP）
                startConnection(tab, "token");
            } else {
                tab.phase = "totp";
                tab.errorCode = "";
                tab.hintKey = "afterLogin";
                renderAllForTab(tab);
            }
        }
    }

    function onWebsiteLogout() {
        // 退出网站登录时前端主动关闭自己的 SSH WebSocket（不发 user_terminate 结束远端 shell）
        for (const tab of [...tabs]) {
            clearReconnect(tab);
            closeCurrentSocket(tab);
            if (tab.term) tab.term.options.disableStdin = true;
            tab.phase = "need-login";
            tab.hintKey = "afterLogout";
            renderAllForTab(tab);
        }
    }

    // ---------------- 渲染（只改 tabs/closed/empty/overlay/status，不动 xterm 所在容器） ----------------
    function toneOf(tab) {
        if (tab.phase === "ready") return "tone-ready";
        if (["connecting", "replaying", "reconnecting"].includes(tab.phase)) return "tone-busy";
        if (["totp", "error", "auth-failed", "need-login"].includes(tab.phase)) return "tone-err";
        return "";
    }

    function statusLabel(tab) {
        switch (tab.phase) {
            case "ready":
                return tab.reattachedLast ? t("ssh.phase.reattached") : t("ssh.phase.ready");
            case "connecting":
                return t("ssh.phase.connecting");
            case "replaying":
                return t("ssh.phase.replaying");
            case "reconnecting":
                return t("ssh.phase.reconnecting", { n: Math.max(1, tab.reconnectAttempt) });
            case "need-login":
                return t("ssh.phase.needLogin");
            case "ended":
                return t("ssh.phase.ended");
            case "auth-failed":
                return t("ssh.phase.authFailed");
            case "error":
                return t("ssh.phase.error");
            default:
                return t("ssh.phase.totp");
        }
    }

    function renderHeader() {
        el.headNode.textContent = activeNodeId ? `· ${serverLabel(activeNodeId)}` : "";
        root.classList.toggle("is-collapsed", bodyCollapsed);
        el.body.hidden = bodyCollapsed;
        const collapseBtn = root.querySelector('[data-ssh-action="toggle-collapse"]');
        if (collapseBtn) {
            const label = bodyCollapsed ? t("ssh.expand") : t("ssh.collapse");
            collapseBtn.setAttribute("aria-label", label);
            collapseBtn.setAttribute("title", label);
        }
        el.tabs.setAttribute("aria-label", t("ssh.tabsAria"));
    }

    function renderTabs() {
        const list = nodeVisibleTabs();
        const active = currentActiveTab();
        el.tabs.innerHTML = list
            .map((tab) => {
                const isActive = active?.id === tab.id;
                const label = `${t("ssh.tabName")} ${tab.seq}`;
                const closeLabel = `${t("ssh.closeTab")}: ${label}`;
                return `<div class="ssh-tab ${isActive ? "is-active" : ""} ${toneOf(tab)}" role="presentation">
                    <button type="button" class="ssh-tab__label" role="tab" aria-selected="${isActive}" data-tab-select="${tab.id}" title="${escapeHtml(statusLabel(tab))}">
                        <span class="ssh-tab__dot" aria-hidden="true"></span><span>${escapeHtml(label)}</span>
                    </button>
                    <button type="button" class="ssh-tab__x" data-tab-close="${tab.id}" aria-label="${escapeHtml(closeLabel)}" title="${escapeHtml(t("ssh.closeTabHint"))}">×</button>
                </div>`;
            })
            .join("");

        // 其他节点的后台标签提示
        const others = tabs.filter((tab) => tab.nodeId !== activeNodeId);
        el.otherHint.hidden = others.length === 0;
        if (others.length > 0) {
            el.otherHint.innerHTML = `<span>${escapeHtml(t("ssh.otherNodesHint", { n: others.length }))}</span>` +
                [...new Set(others.map((tab) => tab.nodeId))]
                    .map(
                        (nid) =>
                            `<a href="#node/${encodeURIComponent(nid)}">${escapeHtml(serverLabel(nid))}</a>`,
                    )
                    .join(" · ");
        }

        renderClosed();
        el.empty.hidden = list.length !== 0;
        if (list.length === 0) {
            el.empty.innerHTML = `<button type="button" class="btn ssh-btn-sm" data-ssh-action="new-tab">+ ${escapeHtml(t("ssh.newTerminal"))}</button>`;
        }
    }

    function renderClosed() {
        const list = closedForNode();
        el.closed.hidden = list.length === 0;
        if (!list.length) {
            el.closed.innerHTML = "";
            return;
        }
        el.closed.innerHTML =
            `<span>${escapeHtml(t("ssh.recentClosed"))}</span>` +
            list
                .map(
                    (tab) =>
                        `<span class="ssh-closed__chip">
                            <button type="button" class="ssh-closed__restore" data-restore-tab="${tab.id}" title="${escapeHtml(t("ssh.restoreHint"))}">
                                ${escapeHtml(t("ssh.tabName"))} ${tab.seq} · ${escapeHtml(t("ssh.restoreWithTotp"))}
                            </button>
                            <button type="button" class="ssh-closed__drop" data-dismiss-closed="${tab.id}" aria-label="${escapeHtml(t("ssh.dismissClosed"))}">×</button>
                        </span>`,
                )
                .join("");
    }

    function renderStatusOf(tab) {
        if (!tab.stageEl) return;
        tab.stageEl.dataset.phase = tab.phase;
        tab.statusTextEl.textContent = statusLabel(tab);
        tab.winEl.classList.toggle("is-locked", tab.phase !== "ready");
        const shortSid = tab.sessionId ? `<span class="ssh-status__sid" data-role="sid">#${tab.sessionId.slice(0, 8)}</span>` : "";
        let actions = shortSid;
        if (tab.phase === "ready" || tab.phase === "replaying") {
            actions += `<button type="button" class="ssh-dark-btn" data-pane-action="manual-reconnect" data-tab-id="${tab.id}">${escapeHtml(t("ssh.reconnectNow"))}</button>`;
            actions += `<button type="button" class="ssh-dark-btn is-danger ${tab.confirmTerminate ? "is-confirm" : ""}" data-pane-action="terminate" data-tab-id="${tab.id}" title="${escapeHtml(t("ssh.terminateHint"))}">${escapeHtml(tab.confirmTerminate ? t("ssh.terminateConfirm") : t("ssh.terminate"))}</button>`;
        } else if (tab.phase === "reconnecting" || tab.phase === "connecting") {
            actions += `<button type="button" class="ssh-dark-btn" data-pane-action="cancel-connect" data-tab-id="${tab.id}">${escapeHtml(t("ssh.cancel"))}</button>`;
        }
        tab.statusActionsEl.innerHTML = actions;
    }

    function errorTextFor(code) {
        switch (code) {
            case "auth_failed":
                return t("ssh.err.auth_failed");
            case "token_invalid":
                return t("ssh.err.token_invalid");
            case "locked":
                return t("ssh.err.locked");
            case "limit_reached":
                return t("ssh.err.limit_reached");
            case "unavailable":
                return t("ssh.err.unavailable");
            case "bad_totp_format":
                return t("ssh.err.bad_totp_format");
            case "ws_failed":
                return t("ssh.err.ws_failed");
            case "start_failed":
                return t("ssh.err.start_failed");
            case "protocol_error":
                return t("ssh.err.protocol_error");
            case "unsupported_version":
            case "unsupported_mode":
            case "invalid_request":
                return t("ssh.err.invalid_request");
            default:
                return code ? t("ssh.err.generic") : "";
        }
    }

    function renderOverlayOf(tab) {
        if (!tab.overlayEl) return;
        const show = OVERLAY_PHASES.has(tab.phase);
        tab.overlayEl.hidden = !show;
        if (!show) {
            tab.overlayEl.innerHTML = "";
            return;
        }

        if (tab.phase === "need-login") {
            const msg =
                tab.hintKey === "afterLogout"
                    ? t("ssh.needLoginAfterLogout")
                    : t("ssh.needLoginDesc");
            tab.overlayEl.innerHTML = `
                <div class="ssh-placeholder" data-kind="need-login">
                    <div class="ssh-placeholder__top"><span class="key">SSH · SESSION</span><span>${escapeHtml(tab.nodeId)}</span></div>
                    <h3 class="ssh-placeholder__title">${escapeHtml(t("ssh.needLoginTitle"))}</h3>
                    <p class="ssh-placeholder__desc">${escapeHtml(msg)}</p>
                    <div class="ssh-placeholder__actions">
                        <button type="button" class="ssh-primary-btn" data-pane-action="login-website" data-tab-id="${tab.id}">${escapeHtml(t("ssh.loginWebsite"))}</button>
                    </div>
                    <p class="ssh-placeholder__note">${escapeHtml(t("ssh.needLoginNote"))}</p>
                </div>`;
            return;
        }

        if (tab.phase === "ended") {
            tab.overlayEl.innerHTML = `
                <div class="ssh-placeholder" data-kind="ended">
                    <div class="ssh-placeholder__top"><span class="key">SSH · EXIT</span><span>${escapeHtml(tab.nodeId)}</span></div>
                    <h3 class="ssh-placeholder__title">${escapeHtml(t("ssh.endedTitle"))}</h3>
                    <p class="ssh-placeholder__desc">${escapeHtml(t(tab.endKey || "ssh.endShellExit"))}</p>
                    <div class="ssh-placeholder__actions">
                        <button type="button" class="ssh-primary-btn" data-pane-action="fresh-totp" data-tab-id="${tab.id}">${escapeHtml(t("ssh.startNew"))}</button>
                        <button type="button" class="ssh-dark-btn" data-tab-close="${tab.id}">${escapeHtml(t("ssh.closeTabAction"))}</button>
                    </div>
                </div>`;
            return;
        }

        // totp / auth-failed / error 共用内嵌 TOTP 表单（支持选择接管既有会话或新建）
        const canAttach = Boolean(tab.sessionId);
        const mode = tab.intent === "attach" && canAttach ? "attach" : "new";
        tab.intent = mode;

        const title =
            mode === "attach"
                ? t("ssh.totpAttachTitle")
                : t("ssh.totpNewTitle");
        const desc = canAttach
            ? t("ssh.totpAttachDesc")
            : t("ssh.totpNewDesc");
        const hint = tab.hintKey === "closedRestore"
            ? t("ssh.hintClosedRestore")
            : tab.hintKey === "afterLogin"
              ? t("ssh.hintAfterLogin")
              : "";
        const errText = errorTextFor(tab.errorCode);
        const showRetryTokenBtn =
            Boolean(tab.resumeToken && tab.sessionId) &&
            ["unavailable", "ws_failed"].includes(tab.errorCode) &&
            tab.phase === "error";

        tab.overlayEl.innerHTML = `
            <div class="ssh-placeholder" data-kind="totp">
                <div class="ssh-placeholder__top"><span class="key">$ totp</span><span>· ${escapeHtml(serverLabel(tab.nodeId))} · v2</span></div>
                <h3 class="ssh-placeholder__title">${escapeHtml(title)}</h3>
                <p class="ssh-placeholder__desc">${escapeHtml(desc)}</p>
                ${
                    canAttach
                        ? `<div class="ssh-seg" role="group" aria-label="${escapeHtml(t("ssh.modeAria"))}">
                            <button type="button" data-pane-action="intent-attach" data-tab-id="${tab.id}" aria-pressed="${mode === "attach"}">${escapeHtml(t("ssh.modeAttach"))}</button>
                            <button type="button" data-pane-action="intent-new" data-tab-id="${tab.id}" aria-pressed="${mode === "new"}">${escapeHtml(t("ssh.modeNew"))}</button>
                        </div>`
                        : ""
                }
                <form data-totp-form="1" data-tab-id="${tab.id}" novalidate>
                    <div class="ssh-totp-row">
                        <input class="ssh-totp-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8"
                            placeholder="${escapeHtml(t("ssh.totpPlaceholder"))}" aria-label="${escapeHtml(t("ssh.totpAria"))}" data-totp-input>
                        <button type="submit" class="ssh-primary-btn">${escapeHtml(mode === "attach" ? t("ssh.attachBtn") : t("ssh.connectBtn"))}</button>
                    </div>
                </form>
                ${errText ? `<div class="ssh-placeholder__error" role="alert">${escapeHtml(errText)}</div>` : ""}
                ${hint ? `<div class="ssh-placeholder__hint" role="status">${escapeHtml(hint)}</div>` : ""}
                ${showRetryTokenBtn ? `<div class="ssh-placeholder__actions"><button type="button" class="ssh-dark-btn" data-pane-action="token-retry" data-tab-id="${tab.id}">${escapeHtml(t("ssh.tokenRetry"))}</button></div>` : ""}
                <p class="ssh-placeholder__note">${escapeHtml(t("ssh.totpNote"))}</p>
            </div>`;
    }

    function renderPanes() {
        const list = nodeVisibleTabs();
        const active = currentActiveTab();
        const activeSet = new Set(list.map((tab) => tab.id));
        for (const tab of tabs) {
            if (!tab.paneEl) continue;
            tab.paneEl.hidden = !activeSet.has(tab.id) || active?.id !== tab.id;
        }
        for (const tab of closedTabs) {
            if (tab.paneEl) tab.paneEl.hidden = true;
        }
        // 维持 DOM 顺序与 tabs 顺序一致（移动节点不销毁 xterm）
        for (const tab of tabs) {
            if (tab.paneEl && tab.paneEl.parentNode !== panesHost) panesHost.append(tab.paneEl);
        }
        scheduleFit();
    }

    function renderAllForTab(tab) {
        renderStatusOf(tab);
        renderOverlayOf(tab);
        renderTabs();
        renderPanes();
    }

    function renderAll() {
        renderHeader();
        renderTabs();
        renderPanes();
        for (const tab of tabs) {
            renderStatusOf(tab);
            renderOverlayOf(tab);
        }
    }

    function focusTOTPSoon(tab) {
        if (!tab) return;
        setTimeout(() => {
            if (tab.closedByUser || tab.paneEl?.hidden || tab.overlayEl?.hidden) return;
            const input = tab.overlayEl?.querySelector("[data-totp-input]");
            if (input) input.focus({ preventScroll: true });
        }, 40);
    }

    function focusActiveSoon(tab) {
        if (!tab) return;
        if (OVERLAY_PHASES.has(tab.phase)) focusTOTPSoon(tab);
        else {
            requestAnimationFrame(() => {
                safeFit(tab);
                tab.term?.focus();
            });
        }
    }

    // ---------------- 事件绑定（模块自包含事件委托） ----------------
    // 详情页 hero 上的 [data-ssh-open] 由本模块自己接管，toolbar.js 不需要知道 SSH 的存在
    document.addEventListener("click", (e) => {
        if (disposed) return;
        const opener = e.target.closest("[data-ssh-open]");
        if (opener) {
            const nodeId = opener.dataset.sshOpen || getCurrentNodeId();
            if (nodeId) openForNode(nodeId, { newTab: false });
        }
    });

    root.addEventListener("submit", (e) => {
        const form = e.target.closest("[data-totp-form]");
        if (!form) return;
        e.preventDefault();
        submitTotpForm(form);
    });

    root.addEventListener("input", (e) => {
        const input = e.target.closest("[data-totp-input]");
        if (!input) return;
        // 输入框允许粘贴后仅保留数字并限制 8 位（保留前导零字符串）
        const digits = input.value.replace(/\D/g, "").slice(0, 8);
        if (input.value !== digits) input.value = digits;
    });

    root.addEventListener("click", (e) => {
        const actionBtn = e.target.closest("[data-ssh-action]");
        if (actionBtn) {
            const act = actionBtn.dataset.sshAction;
            if (act === "new-tab") {
                const nid = activeNodeId || getCurrentNodeId();
                if (nid) {
                    openedForNode.add(nid);
                    const tab = createTab(nid);
                    renderAll();
                    focusTOTPSoon(tab);
                }
            } else if (act === "toggle-collapse") {
                bodyCollapsed = !bodyCollapsed;
                renderHeader();
                if (!bodyCollapsed) scheduleFit();
            }
            return;
        }

        const closeBtn = e.target.closest("[data-tab-close]");
        if (closeBtn) {
            closeTab(closeBtn.dataset.tabClose);
            return;
        }
        const selectBtn = e.target.closest("[data-tab-select]");
        if (selectBtn) {
            selectTab(selectBtn.dataset.tabSelect);
            return;
        }
        const restoreBtn = e.target.closest("[data-restore-tab]");
        if (restoreBtn) {
            restoreClosedTab(restoreBtn.dataset.restoreTab);
            return;
        }
        const dismissBtn = e.target.closest("[data-dismiss-closed]");
        if (dismissBtn) {
            dismissClosedTab(dismissBtn.dataset.dismissClosed);
            return;
        }

        const paneBtn = e.target.closest("[data-pane-action]");
        if (!paneBtn) return;
        const tab = tabs.find((item) => item.id === paneBtn.dataset.tabId);
        const act = paneBtn.dataset.paneAction;
        if (!tab) return;

        switch (act) {
            case "intent-attach":
            case "intent-new":
                tab.intent = act === "intent-attach" ? "attach" : "new";
                tab.hintKey = "";
                renderOverlayOf(tab);
                tab.overlayEl.querySelector("[data-totp-input]")?.focus();
                break;
            case "fresh-totp":
                clearReconnect(tab);
                closeCurrentSocket(tab);
                tab.sessionId = "";
                tab.resumeToken = "";
                tab.renderedOffset = 0n;
                tab.term?.reset();
                tab.intent = "new";
                tab.phase = "totp";
                tab.errorCode = "";
                tab.hintKey = "";
                renderAllForTab(tab);
                focusTOTPSoon(tab);
                break;
            case "login-website":
                onRequestWebsiteLogin?.();
                break;
            case "manual-reconnect":
                if (tab.sessionId && tab.resumeToken) {
                    startConnection(tab, "token");
                } else {
                    tab.phase = "totp";
                    tab.intent = tab.sessionId ? "attach" : "new";
                    renderAllForTab(tab);
                    focusTOTPSoon(tab);
                }
                break;
            case "token-retry":
                if (tab.sessionId && tab.resumeToken) startConnection(tab, "token");
                break;
            case "cancel-connect":
                clearReconnect(tab);
                closeCurrentSocket(tab);
                tab.reconnectAttempt = 0;
                tab.phase = "totp";
                tab.intent = tab.sessionId ? "attach" : "new";
                tab.hintKey = "";
                renderAllForTab(tab);
                focusTOTPSoon(tab);
                break;
            case "terminate":
                if (!tab.confirmTerminate) {
                    tab.confirmTerminate = true;
                    clearTimeout(tab.confirmTimer);
                    tab.confirmTimer = setTimeout(() => {
                        tab.confirmTerminate = false;
                        renderStatusOf(tab);
                    }, 4000);
                    renderStatusOf(tab);
                } else {
                    tab.confirmTerminate = false;
                    clearTimeout(tab.confirmTimer);
                    clearReconnect(tab);
                    if (tab.session) {
                        const sess = tab.session;
                        sess.terminate();
                        // onClose 已由 session 回调处理；若 session 未通知则兜底由 handle 分支覆盖
                    } else {
                        tab.phase = "ended";
                        tab.endKey = "ssh.endUserTerminate";
                        tab.sessionId = "";
                        tab.resumeToken = "";
                        renderAllForTab(tab);
                    }
                }
                break;
            default:
                break;
        }
    });

    onLangChange(() => {
        const typedValues = new Map();
        const activeElement = document.activeElement;
        let focusedTabId = null;
        if (activeElement?.matches?.("[data-totp-input]")) {
            const form = activeElement.closest("[data-totp-form]");
            if (form) {
                typedValues.set(form.dataset.tabId, activeElement.value);
                focusedTabId = form.dataset.tabId;
            }
        }
        renderAll();
        for (const [id, val] of typedValues) {
            const input = root.querySelector(`[data-totp-form][data-tab-id="${id}"] [data-totp-input]`);
            if (input) input.value = val;
        }
        if (focusedTabId) {
            root.querySelector(`[data-totp-form][data-tab-id="${focusedTabId}"] [data-totp-input]`)?.focus({
                preventScroll: true,
            });
        }
    });

    window.addEventListener("pagehide", () => {
        for (const tab of [...tabs, ...closedTabs]) {
            try {
                tab.session?.close();
            } catch {
                /* 忽略 */
            }
        }
    });

    // 同步初态
    syncRoute(getCurrentNodeId());

    return {
        syncRoute,
        openForNode,
        onWebsiteLogin,
        onWebsiteLogout,
        /** 测试/诊断只读快照（不含 token / TOTP 值） */
        debugState() {
            return {
                visible: !root.hidden,
                activeNodeId,
                tabs: tabs.map((tab) => ({
                    id: tab.id,
                    nodeId: tab.nodeId,
                    phase: tab.phase,
                    sessionId: tab.sessionId,
                    hasResumeToken: Boolean(tab.resumeToken),
                    renderedOffset: String(tab.renderedOffset),
                })),
                closedCount: closedTabs.length,
            };
        },
        dispose() {
            disposed = true;
            resizeObserver?.disconnect();
            for (const tab of [...tabs, ...closedTabs]) disposeTabFully(tab);
            tabs.length = 0;
            closedTabs.length = 0;
            root.hidden = true;
        },
    };
}
