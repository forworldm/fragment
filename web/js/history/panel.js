// 历史面板控制器：标签页、时间范围、刷新，以及图表容器的生命周期。
// 该面板在 reef 管理的区域之外，实时数据刷新不会重置图表。

import { DAILY_TRAFFIC_ABOVE_HOURS, HISTORY_TABS, MINUTE_RESOLUTION_MAX_HOURS } from "../config.js";
import { t } from "../i18n/index.js";
import { formatSpan } from "../utils/format.js";
import { createChartLink } from "./link.js";
import { LOADERS } from "./loaders.js";
import { createContext } from "./tasks.js";

function rangeLabel(tabKey, h) {
    const step =
        tabKey === "traffic"
            ? h <= DAILY_TRAFFIC_ABOVE_HOURS ? t("history.step.3m") : t("history.step.day")
            : h <= MINUTE_RESOLUTION_MAX_HOURS ? t("history.step.1m") : t("history.step.1h");
    return t("history.range", { span: formatSpan(h), step });
}

/**
 * @param {HTMLElement} panel      #history 容器
 * @param {() => object|undefined} getServer  返回当前详情页节点
 */
export function createHistoryPanel(panel, getServer) {
    const hours = Object.fromEntries(
        Object.entries(HISTORY_TABS).map(([key, tab]) => [key, tab.defaultHours]),
    );
    let nodeId;
    let tab;
    let pending;
    let link = createChartLink();
    const el = {
        charts: panel.querySelector("#charts"),
        range: panel.querySelector("#range"),
        refresh: panel.querySelector("#refresh"),
        tabs: panel.querySelectorAll("[data-tab]"),
    };

    function fillRanges() {
        el.range.replaceChildren(
            ...HISTORY_TABS[tab].ranges.map((h) => new Option(rangeLabel(tab, h), h)),
        );
        el.range.value = hours[tab];
    }

    function selectTab(name) {
        tab = name;
        for (const button of el.tabs) {
            button.setAttribute("aria-pressed", String(button.dataset.tab === tab));
        }
        fillRanges();
        load();
    }

    function load() {
        pending?.abort();
        pending = new AbortController();
        link = createChartLink();
        el.charts.replaceChildren();
        el.charts.dataset.tab = tab;
        const s = getServer();
        if (!s) return;
        el.refresh.classList.add("is-spinning");
        setTimeout(() => el.refresh.classList.remove("is-spinning"), 600);
        const ctx = createContext({ s, hours: hours[tab], signal: pending.signal, link });
        LOADERS[tab](ctx, el.charts);
    }

    /** 路由变化或快照到达时调用；只有节点切换时才会重新加载。 */
    function sync() {
        const server = getServer();
        if (nodeId === server?.id) return;
        nodeId = server?.id;
        panel.hidden = !server;
        if (server) return selectTab("resources");
        pending?.abort();
        link = createChartLink();
        el.charts.replaceChildren();
    }

    /** 语言切换：范围文案与图表内文字都需要重建。 */
    function relocalize() {
        if (!tab || !getServer()) return;
        fillRanges();
        load();
    }

    for (const button of el.tabs) {
        button.addEventListener("click", () => selectTab(button.dataset.tab));
    }
    el.range.addEventListener("change", () => {
        hours[tab] = Number(el.range.value);
        load();
    });
    el.refresh.addEventListener("click", load);
    // 触屏上点击图表之外的区域，清除联动光标。
    document.addEventListener("pointerdown", (e) => {
        if (!e.target.closest(".canvas")) link.clear();
    });
    /** 身份变化：中止在途请求并清空曲线，随后由 sync()/reload() 重新加载。 */
    function clear() {
        pending?.abort();
        link = createChartLink();
        el.charts.replaceChildren();
        nodeId = undefined;
        panel.hidden = true;
    }

    return { sync, relocalize, reload: load, clear };
}
