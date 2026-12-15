// 按标签页组装图表；各组独立加载，保留服务端的时间桶和缺口。
import { loadList } from "../domain/resources.js";
import { DAILY_TRAFFIC_ABOVE_HOURS } from "../config.js";
import { t } from "../i18n/index.js";
import { formatWindow } from "../utils/format.js";
import { createChartCard } from "./chart.js";
import { loadProbes } from "./probeCharts.js";
import { buildSeries, deriveConnections } from "./series.js";
import { noData, request, run } from "./tasks.js";

// ---------- 资源 ----------

export function loadResources(ctx, host) {
    run(ctx, host, t("chart.resources"), async () => {
        const { data, meta } = await request(ctx, ["resources"]);
        if (!data.points.length) return noData();
        const series = buildSeries(data, meta, { derive: deriveConnections });
        const card = (title, panel) =>
            createChartCard({ title, series, panels: [panel], link: ctx.link });
        return [
            card(t("chart.usage"), {
                fields: {
                    [t("chart.cpu")]: "cpu_percent",
                    [t("chart.memory")]: "memory_percent",
                    [t("chart.disk")]: "disk_percent",
                },
                unit: "%",
            }),
            card(t("chart.network"), {
                fields: {
                    [t("chart.download")]: "rx_bytes_per_second",
                    [t("chart.upload")]: "tx_bytes_per_second",
                },
                unit: "/s",
            }),
            card(t("chart.connections"), { fields: { [t("chart.tcp")]: "tcp", [t("chart.udp")]: "udp" } }),
            card(t("chart.tasks"), {
                fields: { [t("chart.processes")]: "processes", [t("chart.threads")]: "threads" },
            }),
        ];
    });

    // 负载：每个窗口一次请求，按时间合并成一张图。
    run(ctx, host, t("chart.load"), async () => {
        const periods = loadList(ctx.s);
        if (!periods.length) return t("chart.noLoad");
        const results = await Promise.allSettled(
            periods.map((p) => request(ctx, ["load"], { window_ms: p.periodMs })),
        );
        if (ctx.signal.aborted) return;
        const merged = new Map();
        const fields = {};
        let base = null;
        results.forEach((r, i) => {
            if (r.status !== "fulfilled") return;
            base ??= r.value;
            const key = `load_${i}`;
            fields[formatWindow(periods[i].periodMs)] = key;
            for (const p of r.value.data.points) {
                const row = merged.get(p.at_ms) ?? { at_ms: p.at_ms };
                row[key] = p.load;
                merged.set(p.at_ms, row);
            }
        });
        if (!base) {
            const failed = results.find((r) => r.status === "rejected");
            throw failed?.reason ?? new Error("load history failed");
        }
        if (!merged.size) return noData();
        const data = {
            interval_seconds: base.data.interval_seconds,
            points: [...merged.values()].sort((a, b) => a.at_ms - b.at_ms),
        };
        const series = buildSeries(data, base.meta);
        return [createChartCard({ title: t("chart.load"), series, panels: [{ fields }], link: ctx.link })];
    });
}

// ---------- 流量 ----------

export function loadTraffic(ctx, host) {
    const daily = ctx.hours > DAILY_TRAFFIC_ABOVE_HOURS;
    const title = daily ? t("chart.trafficDaily") : t("chart.traffic3m");
    run(ctx, host, title, async () => {
        const { data, meta } = await request(ctx, daily ? ["traffic", "days"] : ["traffic"], {
            resolution: false,
        });
        if (!data.points.length) return noData();
        const series = buildSeries(data, meta, { offset: ctx.s.metadata?.timezone_offset_ms ?? 0 });
        return [
            createChartCard({
                title,
                series,
                link: ctx.link,
                panels: [{ fields: { [t("chart.download")]: "rx_mib", [t("chart.upload")]: "tx_mib" }, unit: " MiB", height: 220 }],
            }),
        ];
    });
}

export const LOADERS = {
    resources: loadResources,
    probes: loadProbes,
    traffic: loadTraffic,
};
