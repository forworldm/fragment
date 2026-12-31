// 入口：只负责把各模块接起来。
//   i18n/      → 中英文案（无外部依赖）
//   services/  → 数据来源（WebSocket / 轮询 / 历史接口）
//   state/     → 响应式状态
//   domain/    → 指标派生与口径（纯函数，不含文案与 DOM）
//   components/→ 页面与卡片渲染（字符串模板，交给 reef 做 DOM diff）
//   history/   → 历史曲线（独立于 reef，命令式渲染）
//   auth/      → 网站登录（api → session → indicator）
//   ssh/       → WebSSH 独立模块（index → view / workspace → session → connection → protocol）
//   ui/        → 主题、语言、路由、工具栏
// auth 与 ssh 互不依赖；它们与节点数据之间的协调只发生在本文件。

import { initAuthIndicator } from "./auth/indicator.js";
import { createAuthSession } from "./auth/session.js";
import { renderDetailPanels } from "./components/detail.js";
import { renderBanner, renderPage, renderSummary } from "./components/page.js";
import { SITE_NAME } from "./config.js";
import { createHistoryPanel } from "./history/panel.js";
import { getLang, onLangChange } from "./i18n/index.js";
import { startStream } from "./services/stream.js";
import { createSsh } from "./ssh/index.js";
import { nodes, selectedServer, ui } from "./state/store.js";
import { initLang } from "./ui/lang.js";
import { initRouter } from "./ui/router.js";
import { initTheme } from "./ui/theme.js";
import { initActions, initToolbar } from "./ui/toolbar.js";
import { component } from "./vendor/reef.js";

function start() {
    document.title = SITE_NAME;
    document.querySelector("#site-name").textContent = SITE_NAME;

    initLang();
    initTheme();
    initToolbar();
    initActions();
    const history = createHistoryPanel(document.querySelector("#history"), selectedServer);

    component("#container", () => renderPage(nodes, ui, selectedServer()));
    component("#detail-panels", () => renderDetailPanels(selectedServer(), nodes.updated, ui.probesExpanded));
    component("#summary", () => renderSummary(nodes, ui));
    component("#banner", () => renderBanner(nodes, ui));

    // 节点数据直接拉取，从不等待或要求网站登录。
    let stopStream = () => {};
    function restartStream() {
        stopStream();
        stopStream = startStream({
            onSnapshot(stats) {
                nodes.servers = stats.servers;
                nodes.updated = stats.updated;
                history.sync();
            },
            onState: (state) => {
                ui.transport = state;
            },
        });
    }
    function reloadData() {
        restartStream();
        history.reload();
    }
    restartStream();

    const ssh = createSsh(document.querySelector("#ssh-workspace"), {
        // 节点暂时从快照消失时仍能显示 id。
        getNodeName: (id) => nodes.servers?.find((s) => s.id === id)?.metadata?.name || id,
    });

    const auth = createAuthSession();
    initAuthIndicator(document.querySelector("#auth-indicator"), auth);
    auth.onEvent(({ type }) => {
        if (type === "login") {
            reloadData();
        } else if (type === "logout") {
            // 显式退出：关闭本页连接、清除令牌与已拉取的数据，再以匿名身份重取。
            ssh.disconnectAll({ clearToken: true, reason: "signed_out" });
            stopStream();
            history.clear();
            nodes.servers = null;
            nodes.updated = null;
            ui.transport = "connecting";
            reloadData();
        }
    });
    auth.refresh();

    document.addEventListener("click", (event) => {
        if (event.target.closest("[data-stream-retry]")) reloadData();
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
