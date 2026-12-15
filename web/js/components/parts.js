// 可复用的 HTML 片段（返回字符串，供 reef 渲染）。
// 注意：reef 的 DOM diff 不支持内联 <svg>，这里的图标全部用 CSS / 字符实现。

import { toneOf } from "../domain/resources.js";
import { t, tOr } from "../i18n/index.js";
import { escapeHtml, formatRate, formatSize } from "../utils/format.js";

export function statusDot(online) {
    return `<span class="dot ${online ? "is-on" : "is-off"}" aria-hidden="true"></span>`;
}

/** 协议栈编码（off | dual | v4 | v6）→ 当前语言的文案。 */
export function stackLabel(stack) {
    return t(`stack.${stack}`);
}

/** 套餐周期 / 计费方式等动态编码：词典里没有时显示原值。 */
export function periodText(period) {
    return period ? tOr(`period.${period}`, period) : "";
}

export function modeText(mode) {
    return mode ? tOr(`mode.${mode}`, mode) : "";
}

export function pill(label, online) {
    return `<span class="pill ${online ? "is-on" : "is-off"}">${escapeHtml(label)}</span>`;
}

export function chip(text, extraClass = "") {
    if (text == null || text === "") return "";
    return `<span class="chip ${extraClass}">${escapeHtml(text)}</span>`;
}

/**
 * 进度条。ratio 为 0~1，null 表示未知。
 * segments 非空时，每个分项按占总容量的百分比显示。
 */
export function meter({ label, ratio, value, sub = "", thin = false, segments = [] }) {
    const clamped = Math.max(0, Math.min(1, ratio || 0));
    const t = toneOf(ratio);
    const bar = segments.length
        ? segments
              .map(({ className, value }) => {
                  const width = Math.max(0, Math.min(100, value));
                  return `<i class="meter__segment ${className}" style="width:${width}%"></i>`;
              })
              .join("")
        : `<div class="meter__bar" style="width:${(clamped * 100).toFixed(1)}%"></div>`;
    return /*html*/ `
    <div class="meter ${thin ? "meter--thin" : ""} ${t ? `tone-${t}` : ""}">
        <div class="meter__row">
            <span class="meter__label">${escapeHtml(label)}</span>
            <span class="meter__sub">${sub}</span>
            <span class="meter__value">${value}</span>
        </div>
        <div class="meter__track" aria-hidden="true">${bar}</div>
    </div>`;
}

/** 双向速率：↓ 下行 / ↑ 上行（或读/写）。 */
export function ioPair(rx, tx, { format = formatRate, labels = ["↓", "↑"] } = {}) {
    return /*html*/ `
    <div class="io">
        <span class="io__line io__line--rx"><i>${labels[0]}</i>${format(rx)}</span>
        <span class="io__line io__line--tx"><i>${labels[1]}</i>${format(tx)}</span>
    </div>`;
}

export const sizePair = (rx, tx) => ioPair(rx, tx, { format: formatSize });

/** 带标题的小格子（卡片二列区域） */
export function cell(label, body, extra = "") {
    return /*html*/ `
    <div class="cell">
        <div class="cell__label">${escapeHtml(label)}${extra}</div>
        ${body}
    </div>`;
}

/** 详情页 dl 行；空值自动省略。 */
export function kv(label, value, fullText) {
    if (value == null || value === "" || value === "-") return "";
    const title = fullText ? ` title="${escapeHtml(fullText)}"` : "";
    return `<div><dt>${escapeHtml(label)}</dt><dd${title}>${escapeHtml(value)}</dd></div>`;
}

/** 简单“键 数值”小块（进程/线程/连接数等） */
export function stat(label, value) {
    return /*html*/ `
    <div class="stat">
        <span class="stat__value">${value == null ? "-" : escapeHtml(value)}</span>
        <span class="stat__label">${escapeHtml(label)}</span>
    </div>`;
}
