// 入口：只负责把各模块接起来。
//   i18n/      → 中英文案（无外部依赖）
//   services/  → 数据来源（WebSocket / 轮询 / 历史接口）
//   state/     → 响应式状态
//   domain/    → 指标派生与口径（纯函数，不含文案与 DOM）
//   components/→ 页面与卡片渲染（字符串模板，交给 reef 做 DOM diff）
//   history/   → 历史曲线（独立于 reef，命令式渲染）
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

    ui.lang = getLang();
    onLangChange((lang) => {
        ui.lang = lang; // 触发 reef 重新渲染
        history.relocalize();
    });

    initRouter(history.sync);
    startStream({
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

start();
