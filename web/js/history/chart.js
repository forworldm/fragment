// 图表卡片：一张卡片可以包含多个“面板”（例如延迟 + 丢包），
// 每个面板是一个带光标、读数与摘要的折线 / 柱状图。所有面板通过 link 联动。

import { t } from "../i18n/index.js";
import { escapeHtml } from "../utils/format.js";
import { bindCursor } from "./cursor.js";
import { VIEW_H, VIEW_W, chartPaths } from "./path.js";
import { chartNumber, niceScale } from "./scale.js";

/**
 * @typedef {object} PanelSpec
 * @property {Record<string,string>} fields  显示名 → 数据键
 * @property {string} [unit]        " ms" | "%" | "/s" | " MiB" | ""
 * @property {string} [label]       面板小标题（卡片内有多个面板时使用）
 * @property {boolean} [band]       是否绘制 min~max 范围带（延迟）
 * @property {number[]} [colors]    色板下标，默认 [0,1,2,3]
 * @property {number} [height]      绘图区高度 px
 * @property {boolean} [dates]      是否显示时间轴，默认 true
 */

/**
 * @param {{title:string, series:object, panels:PanelSpec[], link:object}} options
 * @returns {HTMLElement}
 */
export function createChartCard({ title, series, panels, link }) {
    const card = document.createElement("article");
    card.className = "chart";
    card.innerHTML = `<header class="chart__head"><h4>${escapeHtml(title)}</h4><time></time></header>`;
    const stamp = card.querySelector("time");
    for (const spec of panels) {
        card.append(buildPanel(series, spec, link, stamp, title));
    }
    return card;
}

function buildPanel(series, spec, link, stamp, title) {
    const { points, label, daily, step } = series;
    const { fields, unit = "", band = false, colors = [0, 1, 2, 3] } = spec;
    const n = points.length;
    const last = n - 1;
    const latency = unit === " ms";
    const traffic = unit === " MiB";
    const bars = daily && traffic;

    const lines = Object.entries(fields).map(([name, key], i) => {
        const values = points.map((p) => p?.[key]).filter(Number.isFinite);
        const total = values.reduce((sum, v) => sum + v, 0);
        return { name, key, cls: `s${colors[i % colors.length]}`, values, total };
    });

    const wrap = document.createElement("section");
    wrap.className = "chart__panel";
    if (spec.label) {
        wrap.insertAdjacentHTML("beforeend", `<h5 class="chart__label">${escapeHtml(spec.label)}</h5>`);
    }

    const latest = points.findLastIndex((p) => lines.some((l) => p?.[l.key] != null));
    if (latest < 0) {
        wrap.insertAdjacentHTML("beforeend", `<p class="chart__empty">${t("chart.noData")}</p>`);
        return wrap;
    }

    // ---- 坐标 ----
    const all = lines.flatMap((l) => l.values);
    if (band) {
        for (const p of points) {
            if (p?.min_latency_ms != null) all.push(p.min_latency_ms);
            if (p?.max_latency_ms != null) all.push(p.max_latency_ms);
        }
    }
    const min = latency ? Math.max(0, Math.min(...all)) : 0;
    const { low, high } = niceScale(min, Math.max(...all), unit === "%");
    const x = bars
        ? (i) => +((VIEW_W * (i + 0.5)) / n).toFixed(2)
        : (i) => (last ? +((VIEW_W * i) / last).toFixed(2) : VIEW_W / 2);
    const y = (v) => +((VIEW_H * (high - v)) / (high - low)).toFixed(2);
    const indexAt = (pos) => (bars ? Math.min(Math.floor(pos * n), last) : Math.round(last * pos));

    // ---- 刻度 ----
    const precision = Math.max(2, Math.ceil(-Math.log10((high - low) / 4)) + 1);
    const scale = [];
    const dates = [];
    for (let k = 0; k <= 4; k++) {
        const value = high - ((high - low) * k) / 4;
        scale.push(`<span>${chartNumber(value, unit, precision)}</span>`);
        if (!last && k !== 2) continue;
        if (last && last < 4 && k !== 0 && k !== 4) continue;
        const i = Math.round((last * k) / 4);
        const text = label(i);
        const tick = daily ? text.slice(5) : step * last >= 4 * 86400000 ? text.slice(0, 5) : text.slice(-5);
        dates.push(`<span style="left:${((x(i) / VIEW_W) * 100).toFixed(2)}%">${tick}</span>`);
    }

    // ---- 图例 / 摘要 ----
    const legend = lines.map(
        ({ name, cls }) => `<span class="${cls}"><i class="swatch"></i>${escapeHtml(name)} <strong></strong></span>`,
    );
    if (band) legend.push(`<span class="legend__band"><i class="swatch swatch--band"></i>${t("chart.range")}</span>`);

    const summary = lines
        .filter((l) => l.values.length)
        .flatMap(({ name, values, total, cls }) => {
            const prefix = lines.length > 1 ? `${escapeHtml(name)} ` : "";
            if (traffic) return [`<span class="${cls}">${prefix}${t("chart.sum")} <b>${chartNumber(total, unit)}</b></span>`];
            const out = [`<span class="${cls}">${prefix}${t("chart.peak")} <b>${chartNumber(Math.max(...values), unit)}</b></span>`];
            if (lines.length === 1) {
                out.unshift(`<span>${t("chart.mean")} <b>${chartNumber(total / values.length, unit)}</b></span>`);
                if (latency) out.push(`<span>${t("chart.min")} <b>${chartNumber(Math.min(...values), unit)}</b></span>`);
            }
            return out;
        });

    const heightStyle = spec.height ? `style="--height:${spec.height}px"` : "";
    wrap.insertAdjacentHTML(
        "beforeend",
        /*html*/ `
        <div class="legend">${legend.join("")}</div>
        <div class="plot" ${heightStyle}>
            <div class="scale">${scale.join("")}</div>
            <div class="canvas" tabindex="0" role="slider" aria-label="${escapeHtml(spec.label || title)}"
                aria-valuemin="0" aria-valuemax="${last}" aria-valuenow="${latest}">
                <div class="grid-lines"><i></i><i></i><i></i><i></i><i></i></div>
                <svg viewBox="0 0 ${VIEW_W} ${VIEW_H}" preserveAspectRatio="none" aria-hidden="true">
                    ${chartPaths(points, lines, x, y, { latency: band, bars })}
                </svg>
                <div class="cursor" hidden>${lines.map((l) => `<i class="${l.cls}"></i>`).join("")}</div>
                <output class="tip" hidden></output>
            </div>
            ${spec.dates === false ? "" : `<div class="dates">${dates.join("")}</div>`}
        </div>
        <div class="summary">${summary.join("")}</div>`,
    );

    bindCursor({ wrap, series, lines, unit, latest, x, y, indexAt, link, stamp, band });
    return wrap;
}
