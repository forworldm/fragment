// 探测曲线按需加载：默认只加载前几个目标，其余在底部按钮展开时才请求。
// 收起时保留已绘制的图，并取消尚未完成的请求。
import { CHART_PROBE_PREVIEW } from "../config.js";
import { probeTargets } from "../domain/probes.js";
import { t } from "../i18n/index.js";
import { createChartCard } from "./chart.js";
import { buildSeries } from "./series.js";
import { noData, request, run } from "./tasks.js";

const CHEVRON = /*html*/ `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;

function probeCard(ctx, target, { data, meta }) {
    const series = buildSeries(data, meta);
    return createChartCard({
        title: target,
        series,
        link: ctx.link,
        panels: [
            {
                label: t("chart.latency"),
                fields: { [t("chart.latency")]: "latency_ms" },
                unit: " ms",
                band: true,
                height: 150,
                dates: false,
            },
            {
                label: t("chart.loss"),
                fields: { [t("chart.loss")]: "packet_loss_percent" },
                unit: "%",
                colors: [3],
                height: 84,
            },
        ],
    });
}

export function loadProbes(ctx, host) {
    const targets = probeTargets(ctx.s);
    if (!targets.length) {
        host.innerHTML = `<p class="chart__empty chart__empty--wide">${t("chart.noProbes")}</p>`;
        return;
    }
    const rest = targets.slice(CHART_PROBE_PREVIEW);
    const slots = new Map();
    const footer = document.createElement("div");
    let extra; // 展开部分共用的 AbortController；收起时取消

    function show(target, context) {
        let slot = slots.get(target);
        if (!slot) {
            slot = document.createElement("div");
            slot.className = "chart-slot";
            host.insertBefore(slot, footer);
            slots.set(target, slot);
        }
        slot.hidden = false;
        if (slot.childElementCount) return; // 已绘制：直接显示
        slot.setAttribute("aria-busy", "true");
        run(context, slot, target, async () => {
            const body = await request(context, ["probes", target]);
            return body.data.points.length ? [probeCard(context, target, body)] : noData();
        }).then(() => {
            if (!context.signal.aborted) slot.removeAttribute("aria-busy");
        });
    }

    host.append(footer);
    for (const target of targets.slice(0, CHART_PROBE_PREVIEW)) show(target, ctx);
    if (!rest.length) return footer.remove();

    footer.className = "charts-more";
    footer.innerHTML = `<button class="btn" type="button"><span></span>${CHEVRON}</button>`;
    const button = footer.querySelector("button");
    const label = button.querySelector("span");
    function sync() {
        button.setAttribute("aria-expanded", String(Boolean(extra)));
        label.textContent = extra ? t("chart.collapse") : t("chart.expand", { n: rest.length });
    }
    ctx.signal.addEventListener("abort", () => extra?.abort(), { once: true });
    button.onclick = () => {
        if (extra) {
            extra.abort();
            extra = null;
            for (const target of rest) {
                const slot = slots.get(target);
                slot.hidden = true;
                // 请求被取消的占位不保留，下次展开时重新加载
                if (slot.hasAttribute("aria-busy")) slot.replaceChildren();
            }
        } else {
            extra = new AbortController();
            const context = { ...ctx, signal: extra.signal };
            for (const target of rest) show(target, context);
        }
        sync();
    };
    sync();
}
