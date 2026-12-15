// 列表页卡片：只放“一眼要看”的指标，其余都收进详情页。
// 整张卡片就是一个链接（原生语义：可键盘聚焦、可新标签打开）。
// 布局：名称 + 在线状态 / 运行时长 + 标签 / 三条进度条 / 两列指标格 / 探测目标。

import { CARD_LOAD_LIMIT, CARD_PROBE_LIMIT } from "../config.js";
import { displayName, locationOf, onlineState, uptimeMs } from "../domain/node.js";
import { probeList } from "../domain/probes.js";
import { cpuOf, diskIo, loadList, netRate, usageOf } from "../domain/resources.js";
import { cycleUsage, recentUsage } from "../domain/traffic.js";
import { t } from "../i18n/index.js";
import {
    escapeHtml,
    formatAgo,
    formatLoad,
    formatPct,
    formatRatio,
    formatSize,
    formatTime,
    formatUptime,
    formatWindow,
} from "../utils/format.js";
import { cell, chip, ioPair, meter, sizePair, stackLabel, statusDot } from "./parts.js";
import { renderCardProbes } from "./probes.js";

function cpuMeter(s) {
    const cpu = cpuOf(s);
    const loads = loadList(s, CARD_LOAD_LIMIT);
    if (cpu.total == null && !loads.length) return "";
    // 负载窗口只放在悬浮提示里（中文 "1分钟"），避免卡片上出现 1m / 5m / 15m 的缩写。
    const sub = loads.length
        ? `${t("card.load")} ${loads
              .map((l) => {
                  const period = escapeHtml(formatWindow(l.periodMs));
                  return `<span title="${period}" aria-label="${period}">${formatLoad(l.value)}</span>`;
              })
              .join(" · ")}`
        : "";
    return meter({
        label: t("metric.cpu"),
        ratio: cpu.total == null ? null : cpu.total / 100,
        value: formatPct(cpu.total),
        sub,
    });
}

function usageMeter(label, usage) {
    if (!usage) return "";
    const sub = `${usage.used == null ? "-" : formatSize(usage.used)} / ${formatSize(usage.total)}`;
    return meter({ label, ratio: usage.ratio, value: formatRatio(usage.ratio), sub });
}

function trafficCell(s) {
    const c = cycleUsage(s);
    let foot = "";
    if (c.limit) {
        foot = meter({ label: "", ratio: c.ratio, value: "", thin: true });
        foot += `<div class="cell__foot">${formatSize(c.used)} / ${formatSize(c.limit)} · ${formatRatio(c.ratio)}</div>`;
    }
    const label = c.fallback ? t("card.monthTraffic") : t("card.cycleTraffic");
    return cell(label, sizePair(c.rx, c.tx) + foot);
}

function metaRow(s, online, now) {
    const loc = locationOf(s);
    const os = s.host?.platform?.os;
    const uptime = uptimeMs(s, now);
    const timeInfo = online
        ? uptime != null
            ? `<span class="card__uptime"><i>${t("card.uptime")}</i>${formatUptime(uptime)}</span>`
            : ""
        : s.client_timestamp
          ? `<span class="card__uptime"><i>${t("card.lastReport")}</i>${formatAgo(now - s.client_timestamp)}</span>`
          : "";
    return /*html*/ `
    <div class="card__meta">
        ${timeInfo}
        ${chip(loc)}${chip(os, "chip--os")}
    </div>`;
}

/**
 * @param {object} s     节点快照
 * @param {number} now   快照更新时间（用于相对时间）
 * @param {number} index 列表序号（入场动画错峰）
 */
export function renderCard(s, now, index = 0) {
    const { online, stack } = onlineState(s);
    const label = stackLabel(stack);
    const name = escapeHtml(displayName(s));
    const probes = probeList(s).slice(0, CARD_PROBE_LIMIT);
    const rate = netRate(s);
    const disk = diskIo(s);
    const recent = recentUsage(s);
    const reported = s.client_timestamp
        ? t("card.lastReportAt", { time: formatTime(s.client_timestamp) })
        : "";

    return /*html*/ `
    <a class="card ${online ? "is-online" : "is-offline"}" href="#node/${encodeURIComponent(s.id)}"
        style="--i:${Math.min(index, 12)}" aria-label="${name} · ${label}">
        <div class="card__head">
            <h3 class="card__name" title="${name}">${name}</h3>
            <span class="card__state ${online ? "is-on" : "is-off"}" title="${escapeHtml(reported)}">
                ${statusDot(online)}${label}
            </span>
        </div>
        ${metaRow(s, online, now)}
        <div class="card__meters">
            ${cpuMeter(s)}
            ${usageMeter(t("metric.memory"), usageOf(s, "memory"))}
            ${usageMeter(t("metric.disk"), usageOf(s, "disk"))}
        </div>
        <div class="card__cells">
            ${trafficCell(s)}
            ${cell(t("card.recent"), sizePair(recent.rx, recent.tx))}
            ${cell(t("card.netRate"), ioPair(rate.rx, rate.tx))}
            ${cell(t("card.diskIo"), ioPair(disk.read, disk.write, { labels: [t("card.diskRead"), t("card.diskWrite")] }))}
        </div>
        ${renderCardProbes(probes)}
    </a>`;
}
