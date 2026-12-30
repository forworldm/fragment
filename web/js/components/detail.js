// 详情页：卡片里被收起的指标（完整流量、连接、CPU 分项、节点与套餐信息）都在这里。
// 历史曲线不属于该组件，由 history/panel.js 独立管理。

import {
    displayName,
    locationOf,
    onlineState,
    referenceNow,
    shortCpuModel,
    uptimeMs,
} from "../domain/node.js";
import { probeList } from "../domain/probes.js";
import {
    cpuOf,
    diskIo,
    loadList,
    netRate,
    sumConn,
    tasksOf,
    usageOf,
} from "../domain/resources.js";
import { cycleUsage, nextCycleTime, trafficBreakdown } from "../domain/traffic.js";
import { t } from "../i18n/index.js";
import {
    escapeHtml,
    formatAgo,
    formatLoad,
    formatPct,
    formatRate,
    formatRatio,
    formatSize,
    formatTime,
    formatUptime,
    formatWindow,
} from "../utils/format.js";
import { chip, kv, meter, modeText, periodText, pill, stackLabel, stat, statusDot } from "./parts.js";
import { renderDetailProbes } from "./probes.js";

const panel = (title, body, extra = "") => /*html*/ `
    <section class="panel ${extra}">
        <h2 class="panel__title">${escapeHtml(title)}</h2>
        ${body}
    </section>`;

// ---------- 头部 ----------
function renderHero(s, now, updated) {
    const { online, stack } = onlineState(s);
    const host = s.host?.platform;
    const uptime = uptimeMs(s, now);
    const chips = [
        chip(locationOf(s)),
        chip(host?.os),
        chip(host?.virtualization),
        chip(s.metadata?.provider),
        ...(s.metadata?.tags || []).map((tag) => chip(`# ${tag}`, "chip--tag")),
    ].join("");
    // 相对时间用服务端时间，才能反映“多久没上报”。
    const reported = s.client_timestamp
        ? formatAgo((updated || Date.now()) - s.client_timestamp)
        : "-";
    return /*html*/ `
    <header class="hero">
        <div class="hero__title">
            ${statusDot(online)}
            <h1>${escapeHtml(displayName(s))}</h1>
            ${pill(stackLabel(stack), online)}
            <button type="button" class="btn ssh-open-btn" data-ssh-open="${escapeHtml(s.id)}" title="${escapeHtml(t("ssh.openTitle"))}">
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 9 3 3-3 3M12.5 15H17"/></svg>
                <span>${t("ssh.open")}</span>
            </button>
        </div>
        <div class="hero__chips">${chips}</div>
        <dl class="hero__facts">
            <div><dt>${t("hero.uptime")}</dt><dd>${online ? formatUptime(uptime) : "—"}</dd></div>
            <div><dt>${t("hero.lastReport")}</dt><dd>${reported}</dd></div>
            <div><dt>${t("hero.nodeId")}</dt><dd class="mono">${escapeHtml(s.id)}</dd></div>
        </dl>
    </header>`;
}

// ---------- 资源 ----------
/** CPU：总占用 + 按分项着色的分段进度条 + 带颜色圆点的图例。 */
function renderCpu(cpu) {
    const parts = [
        ["user", t("cpu.user"), cpu.user],
        ["system", t("cpu.system"), cpu.system],
        ["iowait", t("cpu.iowait"), cpu.iowait],
        ["steal", t("cpu.steal"), cpu.steal],
    ].filter(([, , value]) => Number.isFinite(value));
    const total = meter({
        label: t("metric.cpu"),
        ratio: cpu.total == null ? null : cpu.total / 100,
        value: formatPct(cpu.total),
        sub: cpu.cores != null ? t("metric.cores", { n: escapeHtml(cpu.cores) }) : "",
        segments: parts.map(([key, , value]) => ({ className: `cpu-${key}`, value })),
    });
    if (!parts.length) return total;
    const legend = parts
        .map(([key, name, value]) => `<span class="cpu-${key}">${name} ${value.toFixed(1)}%</span>`)
        .join("");
    return `${total}<div class="breakdown">${legend}</div>`;
}

function renderResources(s) {
    const usage = (label, key) => {
        const u = usageOf(s, key);
        if (!u) return "";
        return meter({
            label,
            ratio: u.ratio,
            value: formatRatio(u.ratio),
            sub: `${u.used == null ? "-" : formatSize(u.used)} / ${formatSize(u.total)}`,
        });
    };

    const loads = loadList(s);
    const tasks = tasksOf(s);
    return panel(
        t("panel.resources"),
        /*html*/ `
        <div class="stack">
            ${renderCpu(cpuOf(s))}
            ${usage(t("metric.memory"), "memory")}
            ${usage(t("metric.swap"), "swap")}
            ${usage(t("metric.disk"), "disk")}
        </div>
        <div class="stats">
            ${loads
                .map((l) => stat(t("load.title", { period: formatWindow(l.periodMs) }), formatLoad(l.value)))
                .join("")}
            ${stat(t("metric.processes"), tasks.processes)}
            ${stat(t("metric.threads"), tasks.threads)}
        </div>`,
    );
}

// ---------- 速度与流量 ----------
function trafficRows(s) {
    const cycle = cycleUsage(s);
    return (
        trafficBreakdown(s)
            .map(
                (r) => /*html*/ `
        <div class="row ${r.primary ? "row--primary" : ""}">
            <span class="row__label">${escapeHtml(t(r.labelKey))}</span>
            <span class="row__rx">${formatSize(r.rx)}</span>
            <span class="row__tx">${formatSize(r.tx)}</span>
        </div>`,
            )
            .join("") +
        (cycle.limit
            ? meter({
                  label: t("quota.title", { mode: modeText(cycle.mode) }),
                  ratio: cycle.ratio,
                  value: formatRatio(cycle.ratio),
                  sub: `${cycle.used == null ? "-" : formatSize(cycle.used)} / ${formatSize(cycle.limit)}`,
              })
            : "")
    );
}

function renderTraffic(s) {
    const rate = netRate(s);
    const disk = diskIo(s);
    const big = (label, value, cls) =>
        `<div class="big ${cls}"><span class="big__label">${label}</span><span class="big__value">${value}</span></div>`;
    return panel(
        t("panel.traffic"),
        /*html*/ `
        <div class="bigs">
            ${big(t("metric.down"), formatRate(rate.rx), "big--rx")}
            ${big(t("metric.up"), formatRate(rate.tx), "big--tx")}
            ${big(t("metric.diskRead"), formatRate(disk.read), "big--rx")}
            ${big(t("metric.diskWrite"), formatRate(disk.write), "big--tx")}
        </div>
        <div class="rows">
            <div class="row row--head"><span></span><span>${t("metric.down")}</span><span>${t("metric.up")}</span></div>
            ${trafficRows(s)}
        </div>`,
    );
}

// ---------- 连接 ----------
function renderConnections(s) {
    const keys = [
        ["tcp", "TCP"],
        ["udp", "UDP"],
        ["time_wait", "TIME_WAIT"],
        ["raw", "RAW"],
    ];
    const conns = s.status?.connections;
    const cell = (v) => (v == null ? "-" : escapeHtml(v));
    const rows = keys
        .map(
            ([k, label]) => /*html*/ `
        <div class="row">
            <span class="row__label">${label}</span>
            <span>${cell(conns?.ipv4?.[k])}</span>
            <span>${cell(conns?.ipv6?.[k])}</span>
            <span>${cell(sumConn(s, k))}</span>
        </div>`,
        )
        .join("");
    return panel(
        t("panel.connections"),
        /*html*/ `
        <div class="rows rows--4">
            <div class="row row--head"><span></span><span>IPv4</span><span>IPv6</span><span>${t("metric.total")}</span></div>
            ${rows}
        </div>`,
    );
}

// ---------- 节点与套餐信息 ----------
function ipLine(v) {
    if (!v) return "";
    const state = v.online ? t("ip.online") : v.online === false ? t("ip.offline") : t("ip.unknown");
    return [state, v.reported_region, v.source].filter(Boolean).join(" · ");
}

function cycleLine(cycle, now) {
    if (!cycle) return "";
    const next = nextCycleTime(cycle, now);
    const base = periodText(cycle.period);
    return next ? t("cycle.next", { period: base, time: formatTime(next).slice(0, 16) }) : base;
}

/** 左右两端对齐、虚线分隔的键值行（具体条目含账单 / 流量重置日期）。 */
function renderInfo(s, now) {
    const meta = s.metadata;
    const host = s.host;
    const probe = s.status?.network?.ip_probe;
    const plan = s.service_plan;
    const pay = plan?.payment;
    const tr = plan?.traffic;
    const price = pay?.price != null ? `${pay.currency ?? ""} ${pay.price}`.trim() : "";
    const rows = [
        kv(t("info.id"), s.id),
        kv(t("info.provider"), meta?.provider),
        kv(t("info.region"), meta?.region),
        kv(t("info.custom"), meta?.custom),
        kv(t("info.cpuModel"), shortCpuModel(host?.cpu?.model), host?.cpu?.model),
        kv(t("info.cores"), host?.cpu?.logical_cores),
        kv(t("info.os"), host?.platform?.os),
        kv(t("info.kernel"), host?.platform?.kernel),
        kv(t("info.virt"), host?.platform?.virtualization),
        kv(t("info.boot"), formatTime(host?.platform?.boot_time)),
        kv(t("info.lastReport"), formatTime(s.client_timestamp)),
        kv(t("info.ipv4"), ipLine(probe?.ipv4)),
        kv(t("info.ipv6"), ipLine(probe?.ipv6)),
        kv(t("info.price"), price),
        kv(t("info.autoRenew"), pay?.auto_renew == null ? null : pay.auto_renew ? t("info.yes") : t("info.no")),
        kv(t("info.payCycle"), cycleLine(pay?.cycle, now)),
        kv(t("info.limit"), tr?.limit_bytes ? formatSize(tr.limit_bytes) : ""),
        kv(t("info.mode"), tr ? modeText(tr.accounting_mode) : ""),
        kv(t("info.reset"), cycleLine(tr?.cycle, now)),
    ].join("");
    return panel(t("panel.info"), `<dl class="kv">${rows}</dl>`);
}

// ---------- 实时延迟 ----------
function renderProbes(s, now, expanded) {
    const list = probeList(s);
    const title = list.length ? t("panel.probesCount", { n: list.length }) : t("panel.probes");
    return panel(title, renderDetailProbes(list, expanded, now), "panel--wide");
}

/**
 * @param {object} s
 * @param {number} updated  快照更新时间
 * @param {boolean} probesExpanded
 * @param {number} [wallNow]  真实当前时间，用于推算“下次付款 / 重置”
 */
export function renderDetail(s, updated, probesExpanded, wallNow = Date.now()) {
    const now = referenceNow(s, updated);
    return /*html*/ `
    <div class="detail">
        ${renderHero(s, now, updated)}
        <div class="detail__grid">
            ${renderResources(s)}
            ${renderTraffic(s)}
            ${renderProbes(s, now, probesExpanded)}
            ${renderConnections(s)}
            ${renderInfo(s, wallNow)}
        </div>
    </div>`;
}
