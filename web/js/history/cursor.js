// 单个图表的指针、键盘和联动读数。
import { t } from "../i18n/index.js";
import { escapeHtml } from "../utils/format.js";
import { VIEW_H, VIEW_W } from "./path.js";
import { chartNumber } from "./scale.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function bindCursor({ wrap, series, lines, unit, latest, x, y, indexAt, link, stamp, band }) {
    const { points, label, start, step } = series;
    const canvas = wrap.querySelector(".canvas");
    const cursor = canvas.querySelector(".cursor");
    const tip = canvas.querySelector(".tip");
    const readings = wrap.querySelectorAll(".legend strong");
    const last = points.length - 1;
    let index = latest;

    // time 为空：回到“最近值”；active：是否为鼠标/手指所在的图（只在该图显示浮层）。
    const plot = {
        showTime(time, active = false) {
            const i = time == null ? latest : Math.round((time - start) / step);
            const p = points[i];
            index = clamp(i, 0, last);
            const hovering = time != null && index === i;
            if (stamp) stamp.textContent = (time == null ? t("chart.latest") : "") + label(index);
            cursor.hidden = !hovering;
            cursor.style.left = (x(index) / VIEW_W) * 100 + "%";
            const rows = [];
            lines.forEach(({ name, key, cls }, j) => {
                const value = p?.[key];
                const dot = cursor.children[j];
                dot.hidden = value == null;
                if (value != null) dot.style.top = y(value) / (VIEW_H / 100) + "%";
                const text = chartNumber(value, unit);
                readings[j].textContent = text;
                rows.push(`<span class="${cls}"><i class="swatch"></i>${escapeHtml(name)}<b>${text}</b></span>`);
            });
            if (band && p?.min_latency_ms != null) {
                rows.push(
                    `<span class="range">${t("chart.rangeShort")}<b>${chartNumber(p.min_latency_ms, unit)} – ${chartNumber(p.max_latency_ms, unit)}</b></span>`,
                );
            }
            canvas.setAttribute("aria-valuenow", index);
            canvas.setAttribute(
                "aria-valuetext",
                `${label(index)}，` + lines.map(({ name, key }) => `${name} ${chartNumber(p?.[key], unit)}`).join("，"),
            );
            tip.hidden = !(active && hovering);
            if (!tip.hidden) {
                const frac = x(index) / VIEW_W;
                tip.dataset.side = frac < 0.22 ? "start" : frac > 0.78 ? "end" : "center";
                tip.style.left = frac * 100 + "%";
                tip.innerHTML = `<time>${label(index)}</time>${rows.join("")}`;
            }
        },
    };
    link.add(plot);
    plot.showTime();

    const locate = (e) => {
        const rect = canvas.getBoundingClientRect();
        const pos = clamp((e.clientX - rect.left) / rect.width, 0, 1);
        const i = indexAt(pos);
        if (index !== i || tip.hidden) link.show(start + i * step, plot);
    };
    canvas.onpointerdown = canvas.onpointermove = locate;
    canvas.onpointerleave = (e) => {
        if (e.pointerType !== "touch") link.clear();
    };
    canvas.onblur = () => link.clear();
    canvas.onkeydown = (e) => {
        if (e.key === "Escape") return link.clear();
        const keys = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: last };
        if (!(e.key in keys)) return;
        e.preventDefault();
        link.show(start + clamp(keys[e.key], 0, last) * step, plot);
    };
}
