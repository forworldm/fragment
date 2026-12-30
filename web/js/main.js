// 入口：只负责把各模块接起来。
//   i18n/      → 中英文案（无外部依赖）
//   services/  → 数据来源（WebSocket / 轮询 / 历史接口）
//   state/     → 响应式状态
//   domain/    → 指标派生与口径（纯函数，不含文案与 DOM）
//   components/→ 页面与卡片渲染（字符串模板，交给 reef 做 DOM diff）
//   history/   → 历史曲线（独立于 reef，命令式渲染）
//   auth/      → 网站登录（右上角指示器与 Cookie 会话；不阻塞节点拉取）
//   ssh/       → WebSSH 独立多标签终端（协议/会话状态机/界面自包含，通过回调协作）
//   ui/        → 主题、语言、路由、工具栏

import { renderBanner, renderPage, renderSummary } from "./components/page.js";
import { SITE_NAME } from "./config.js";
import { createHistoryPanel } from "./history/panel.js";
import { getLang, onLangChange } from "./i18n/index.js";
import { startStream } from "./services/stream.js";
import { nodes, selectedServer, ui } from "./state/store.js";
import { initLang } from "./ui/lang.js";
import { initRouter } from "./ui/router.js";
import { initTheme } from "./ui/theme.js";
import { initActions, initToolbar } from "./ui/toolbar.js";
import { component } from "./vendor/reef.js";
import { initAuthIndicator } from "./auth/indicator.js";
import { probeWebsiteAuth } from "./auth/api.js";
import { createSshWorkspace } from "./ssh/workspace.js";

function start() {
    document.title = SITE_NAME;
    document.querySelector("#site-name").textContent = SITE_NAME;

    initLang();
    initTheme();
    initToolbar();
    initActions();
    const history = createHistoryPanel(document.querySelector("#history"), selectedServer);

    component("#container", () => renderPage(nodes, ui, selectedServer()));
    component("#summary", () => renderSummary(nodes, ui));
    component("#banner", () => renderBanner(nodes, ui));

    // 保留原节点展示流程：启动时直接建立统计 WebSocket（失败按原逻辑降级 HTTP 轮询）。
    // 这发生在任何登录接口请求之前，绝不先请求用户登录或检查登录状态后再拉取节点数据。
    let stopNodesStream = null;
    let authUi = null;
    function startNodesStream() {
        stopNodesStream?.();
        stopNodesStream = startStream({
            onSnapshot(stats) {
                nodes.servers = stats.servers;
                nodes.updated = stats.updated;
                ui.streamError = null;
                history.sync();
            },
            onState: (state) => {
                ui.transport = state;
            },
            onError: (err) => {
                ui.streamError = err;
                if (err?.kind === "auth") authUi?.noteSessionExpired();
            },
        });
    }
    startNodesStream();

    // 网站登录指示器：独立模块，挂载在右上角 .topbar__actions。
    // 它的 /auth/me 仅用于右上角状态显示（异步并行），不阻塞、也不拦截上面的节点拉取。
    authUi = initAuthIndicator(document.querySelector("#auth-indicator"));

    // WebSSH 工作区：独立模块，仅挂载在 Reef #container 之外的 #ssh-workspace。
    // SSH 模块不 import auth/state，外部协作完全通过这里注入的回调与事件完成。
    const ssh = createSshWorkspace(document.querySelector("#ssh-workspace"), {
        getServer: (id) => nodes.servers?.find((s) => s.id === id),
        getCurrentNodeId: () => ui.id,
        onRequestWebsiteLogin: ({ reason } = {}) =>
            authUi.openLogin({ reason: reason || "ssh" }),
        probeWebsiteAuth,
    });

    // 出错后用户手动登录成功 -> 自动重新请求节点数据（若处于详情页同时刷新历史）。
    // 网站退出被服务端确认成功 -> 前端主动关闭自己的 SSH WebSocket（不终止远端 Shell）。
    authUi.onChange((event) => {
        if (event.type === "login") {
            ui.streamError = null;
            startNodesStream();
            history.reload();
            ssh.onWebsiteLogin();
        } else if (event.type === "logout" || event.type === "logout-all") {
            ssh.onWebsiteLogout();
        }
    });

    // 横幅里的“重试”按钮：只由用户手动点击触发重拉
    document.addEventListener("click", (e) => {
        if (!e.target.closest("[data-stream-retry]")) return;
        ui.streamError = null;
        startNodesStream();
        history.reload();
    });

    ui.lang = getLang();
    onLangChange((lang) => {
        ui.lang = lang; // 触发 reef 重新渲染
        history.relocalize();
    });

    initRouter((id) => {
        history.sync();
        ssh.syncRoute(id);
    });
}

start();
