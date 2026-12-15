// 坐标刻度与数值格式化（纯函数）。

import { formatSize } from "../utils/format.js";

/** 把 [min,max] 扩展成 4 等分的“漂亮”刻度。 */
export function niceScale(min, max, percent) {
    if (min === max) {
        const pad = max * 0.05 || 1;
        min = Math.max(0, min - pad);
        max += pad;
    }
    const raw = (max - min) / 4;
    const base = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].find((n) => n * base >= raw) * base;
    const low = Math.floor(min / step) * step;
    const high = Math.ceil(max / step) * step;
    return { low, high: percent ? Math.min(100, high) : high };
}

/** 图表读数：按单位选择合适的进位与精度。 */
export function chartNumber(value, unit, precision = 2) {
    if (value == null) return "–";
    if (unit === "/s" && value >= 1) return formatSize(value) + unit;
    if (unit === " MiB" && value >= 1024) {
        return chartNumber(value / 1024, " GiB");
    }
    const n =
        value && value < 0.1 ? +value.toPrecision(3) : +value.toFixed(precision);
    return n + (unit === "/s" ? " B/s" : unit);
}
