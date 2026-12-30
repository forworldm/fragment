// 页面级渲染：列表 / 详情 / 空态 / 骨架屏，以及顶部汇总与提示条。
// 渲染函数只接收状态参数并返回 HTML 字符串，不直接读取全局 store。

import { filterServers, summarize } from "../domain/overview.js";
import { t } from "../i18n/index.js";
import { formatRate } from "../utils/format.js";
import { renderCard } from "./card.js";
import { renderDetail } from "./detail.js";

const skeletonCard = (i) => /*html*/ `
    <div class="card card--skeleton" style="--i:${i}" aria-hidden="true">
        <div class="sk sk--title"></div>
        <div class="sk sk--line"></div>
        <div class="sk sk--line"></div>
        <div class="sk sk--line"></div>
        <div class="sk sk--block"></div>
    </div>`;

const empty = (title, hint = "") => /*html*/ `
    <div class="empty-state">
        <div class="empty-state__mark" aria-hidden="true"></div>
        <p class="empty-state__title">${title}</p>
        ${hint ? `<p class="empty-state__hint">${hint}</p>` : ""}
    </div>`;

/**
 * #container 的模板函数。
 * @param {{servers:object[]|null, updated:number}} nodes
 * @param {{id:string, query:string, filter:string, probesExpanded:boolean}} ui
 * @param {object|undefined} selected  当前详情页对应的节点
 */
export function renderPage(nodes, ui, selected) {
    if (!nodes.servers) {
        return ui.id
            ? empty(t("page.loading"))
            : `<div class="grid">${[0, 1, 2, 3, 4, 5].map(skeletonCard).join("")}</div>`;
    }

    if (ui.id) {
        if (!selected) return empty(t("page.missing.title"), t("page.missing.hint"));
        return renderDetail(selected, nodes.updated, ui.probesExpanded);
    }

    if (!nodes.servers.length) return empty(t("page.empty.title"), t("page.empty.hint"));
    const list = filterServers(nodes.servers, ui);
    if (!list.length) return empty(t("page.nomatch.title"), t("page.nomatch.hint"));
    return `<div class="grid">${list.map((s, i) => renderCard(s, nodes.updated, i)).join("")}</div>`;
}

const TRANSPORTS = {
    live: ["is-live", "sum.live"],
    polling: ["is-poll", "sum.polling"],
    connecting: ["is-wait", "sum.connecting"],
};

/** 顶栏右侧汇总：在线数量、全网合并实时速率、传输方式。 */
export function renderSummary(nodes, ui) {
    if (!nodes.servers) return "";
    const { online, total, rx, tx } = summarize(nodes.servers);
    const [cls, key] = TRANSPORTS[ui.transport] ?? ["is-err", "sum.reconnecting"];
    return /*html*/ `
    <span class="sum"><b>${online}</b><span class="sum__total"> / ${total}</span> ${t("sum.online")}</span>
    <span class="sum sum--net"><i>↓</i>${formatRate(rx)}<i>↑</i>${formatRate(tx)}</span>
    <span class="sum sum--live ${cls}"><span class="dot"></span>${t(key)}</span>`;
}

/** 连接异常提示条（保留原错误文案；手动登录入口只在用户主动点击后打开登录框）。 */
export function renderBanner(nodes, ui) {
    if (ui.transport !== "error") return "";
    const hint = nodes.servers ? ` ${t("banner.stale")}` : "";
    if (ui.streamError?.kind === "auth") {
        return `<div class="banner banner--actions" role="alert"><span>${t("banner.authError")}</span><span class="banner__actions"><button type="button" class="btn btn--banner" data-auth-open>${t("auth.login")}</button><button type="button" class="btn btn--banner" data-stream-retry>${t("banner.retry")}</button></span></div>`;
    }
    return `<div class="banner banner--actions" role="status"><span>${t("banner.error")}${hint}</span><span class="banner__actions"><button type="button" class="btn btn--banner" data-stream-retry>${t("banner.retry")}</button></span></div>`;
}
