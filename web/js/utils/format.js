// 纯格式化函数：不依赖 DOM 与业务状态；时间类文案通过 i18n 的 t() 本地化。

import { t } from "../i18n/index.js";

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];

export function escapeHtml(value) {
    if (value == null) return "";
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** 字节数 → 人类可读（二进制进位）。null 显示为 "-"。 */
export function formatSize(raw, precision = -1) {
    if (raw == null || Number.isNaN(raw)) return "-";
    if (!raw) return "0 B";
    const index = Math.max(
        0,
        Math.min(Math.floor(Math.log2(raw) / 10), UNITS.length - 1),
    );
    const scaled = raw / 1024 ** index;
    if (precision < 0) precision = scaled < 10 ? 2 : scaled < 100 ? 1 : 0;
    return `${Number.parseFloat(scaled.toFixed(precision))} ${UNITS[index]}`;
}

/** 字节/秒 → "1.2 MB/s" */
export function formatRate(raw) {
    return raw == null ? "-" : `${formatSize(raw)}/s`;
}

/** 0~1 → "42%"（向上取整，避免 0.2% 显示成 0%） */
export function formatRatio(ratio) {
    return ratio == null ? "-" : `${Math.ceil(ratio * 100)}%`;
}

/** 百分数 → "42%" */
export function formatPct(pct) {
    return pct == null ? "-" : `${Math.ceil(pct)}%`;
}

/** 延迟/小数：小于 100 保留一位小数，否则取整。 */
export function formatShort(value) {
    if (value == null) return "-";
    return value < 100 ? value.toFixed(1) : String(Math.ceil(value));
}

export function formatLoad(value) {
    return value == null ? "-" : value.toFixed(2);
}

const pad = (n) => String(n).padStart(2, "0");

/** 毫秒时间戳 → "YYYY-MM-DD HH:mm:ss"（本地时间） */
export function formatTime(ts) {
    if (!ts) return "-";
    const d = new Date(ts);
    return (
        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
        `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    );
}

/** 时长（毫秒）→ "12 天 3 小时" / "3 小时 20 分" / "5 分钟"（英文 "12d 3h"） */
export function formatUptime(ms) {
    if (ms == null || ms < 0) return t("time.unknown");
    const minutes = Math.floor(ms / 60000);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days >= 1) {
        return hours ? t("uptime.daysHours", { d: days, h: hours }) : t("uptime.days", { n: days });
    }
    if (hours >= 1) return t("uptime.hoursMinutes", { h: hours, m: minutes % 60 });
    return t("uptime.minutes", { n: minutes });
}

/** 相对时间："刚刚" / "3 分钟前" */
export function formatAgo(ms) {
    if (ms == null) return t("time.unknown");
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 10) return t("time.justNow");
    if (s < 60) return t("time.secondsAgo", { n: s });
    if (s < 3600) return t("time.minutesAgo", { n: Math.floor(s / 60) });
    if (s < 86400) return t("time.hoursAgo", { n: Math.floor(s / 3600) });
    return t("time.daysAgo", { n: Math.floor(s / 86400) });
}

/** 范围小时数 → "6 小时" / "7 天" */
export function formatSpan(hours) {
    return hours <= 24 ? t("span.hours", { n: hours }) : t("span.days", { n: hours / 24 });
}

/** 负载 / 统计窗口（毫秒）→ "1分钟" / "15 min" / "1小时" */
export function formatWindow(ms) {
    if (ms % 3600000 === 0) return t("window.hours", { n: ms / 3600000 });
    if (ms % 60000 === 0) return t("window.minutes", { n: ms / 60000 });
    return t("window.seconds", { n: Math.round(ms / 1000) });
}
