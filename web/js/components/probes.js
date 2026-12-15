// 探测目标展示：卡片（紧凑行）与详情页（完整行，默认只显示前几个）。

import { DETAIL_PROBE_PREVIEW } from "../config.js";
import { t } from "../i18n/index.js";
import { escapeHtml, formatAgo, formatShort } from "../utils/format.js";

export function formatLoss(loss) {
    if (loss == null) return "-";
    return loss === 0 ? "0%" : `${formatShort(loss)}%`;
}

function latencyText(p) {
    return p.avg == null ? "—" : `${formatShort(p.avg)}<small>ms</small>`;
}

/** 卡片里的一行：状态圆点 / 名称 / 延迟 / 丢包。圆点颜色随丢包率分级。 */
export function probeRowCompact(p) {
    return /*html*/ `
    <li class="probe ${p.tone ? `tone-${p.tone}` : ""}" title="${escapeHtml(p.target)}">
        <i class="probe__pip" aria-hidden="true"></i>
        <span class="probe__name">${escapeHtml(p.target)}</span>
        <span class="probe__ms">${latencyText(p)}</span>
        <span class="probe__loss">${formatLoss(p.loss)}</span>
    </li>`;
}

/** 卡片探测目标：三列表头（探测目标 / 延迟 / 丢包）+ 带圆点的目标行。 */
export function renderCardProbes(list) {
    if (!list.length) return "";
    return /*html*/ `
    <ul class="probes probes--compact">
        <li class="probes__head">
            <span>${t("probe.head.target")}</span>
            <span>${t("probe.head.latency")}</span>
            <span>${t("probe.head.loss")}</span>
        </li>
        ${list.map(probeRowCompact).join("")}
    </ul>`;
}

/** 详情页的一行：附带最小/最大/抖动与采样信息。 */
function probeRowFull(p, now) {
    const range =
        p.min != null && p.max != null
            ? `${formatShort(p.min)} – ${formatShort(p.max)} ms`
            : "";
    const jitter = p.jitter != null ? t("probe.jitter", { v: formatShort(p.jitter) }) : "";
    const count = p.count ? t("probe.count", { n: p.count }) : "";
    const sample = p.timestamp != null ? formatAgo(now - p.timestamp) : "";
    const meta = [range, jitter, count, sample].filter(Boolean).join(" · ");
    return /*html*/ `
    <li class="probe probe--full ${p.tone ? `tone-${p.tone}` : ""}">
        <div class="probe__main">
            <span class="probe__name" title="${escapeHtml(p.target)}">${escapeHtml(p.target)}</span>
            <span class="probe__ms">${latencyText(p)}</span>
            <span class="probe__loss">${formatLoss(p.loss)}</span>
        </div>
        <div class="probe__meta">${escapeHtml(meta)}</div>
    </li>`;
}

/**
 * 详情页实时延迟：多列目标布局，默认显示前 N 个，其余通过按钮手动展开。
 * @param {object[]} list  probeList() 的结果
 * @param {boolean} expanded
 * @param {number} now     用于计算“多久前采样”的参考时间
 */
export function renderDetailProbes(list, expanded, now) {
    if (!list.length) return `<p class="empty">${t("probe.none")}</p>`;
    const visible = expanded ? list : list.slice(0, DETAIL_PROBE_PREVIEW);
    const hidden = list.length - DETAIL_PROBE_PREVIEW;
    const toggle =
        hidden > 0
            ? `<button type="button" class="btn btn--ghost btn--block" data-action="toggle-probes" aria-expanded="${expanded}">
                ${expanded ? t("probe.collapse") : t("probe.expand", { n: hidden })}
               </button>`
            : "";
    return /*html*/ `
    <ul class="probes">
        ${visible.map((p) => probeRowFull(p, now)).join("")}
    </ul>
    ${toggle}`;
}
