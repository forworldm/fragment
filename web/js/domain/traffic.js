// 流量口径：账单周期用量（无法获得时回退到自然月）、其他周期、套餐周期推算。
// 只返回数值与编码（kind / labelKey），文案由组件翻译。

const BILLING_KEYS = { monthly: "monthly", annual: "annual" };

/** 累计值 - 周期起点；任一为 null 则未知。 */
function delta(current, base) {
    if (current == null || base == null) return null;
    return Math.max(0, current - base);
}

function usageSince(total, snap) {
    return { rx: delta(total?.rx, snap?.rx), tx: delta(total?.tx, snap?.tx) };
}

/** 按计费方式折算“被计入额度”的字节数。 */
function counted(usage, mode = "sum") {
    const { rx, tx } = usage;
    if (mode === "rx") return rx;
    if (mode === "tx") return tx;
    if (rx == null || tx == null) return null;
    return mode === "max" ? Math.max(rx, tx) : rx + tx;
}

function networkOf(s) {
    return s.status?.network;
}

/**
 * 卡片主流量：账单周期用量；套餐周期没有对应快照
 * （季度/半年/一次性/未配置）时回退到自然月。
 */
export function cycleUsage(s) {
    const net = networkOf(s);
    const total = net?.traffic?.total;
    const plan = s.service_plan?.traffic;
    const key = BILLING_KEYS[plan?.cycle?.period];
    const billing = key ? net?.snapshots?.billing?.[key] : null;

    const fallback = !billing;
    const snap = billing ?? net?.snapshots?.calendar?.month;
    const usage = usageSince(total, snap);
    const limit = !fallback && plan?.limit_bytes > 0 ? plan.limit_bytes : null;
    const used = counted(usage, plan?.accounting_mode);
    return {
        kind: fallback ? "calendar" : key === "annual" ? "annual" : "billing",
        fallback,
        ...usage,
        used,
        limit,
        mode: plan?.accounting_mode ?? "sum",
        ratio: limit && used != null ? used / limit : null,
    };
}

/** 近两小时流量 */
export function recentUsage(s) {
    const recent = networkOf(s)?.traffic?.recent;
    return { rx: recent?.rx ?? null, tx: recent?.tx ?? null };
}

/** 详情页的完整流量清单（卡片不展示的指标都在这里）。 */
export function trafficBreakdown(s) {
    const net = networkOf(s);
    const total = net?.traffic?.total;
    const cal = net?.snapshots?.calendar;
    const bill = net?.snapshots?.billing;
    const cycle = cycleUsage(s);
    const rows = [
        { labelKey: `traffic.cycle.${cycle.kind}`, ...pick(cycle), primary: true },
        { labelKey: "traffic.recent", ...recentUsage(s) },
        { labelKey: "traffic.today", ...usageSince(total, cal?.day) },
        { labelKey: "traffic.month", ...usageSince(total, cal?.month) },
        { labelKey: "traffic.year", ...usageSince(total, cal?.year) },
    ];
    for (const [key, labelKey] of [
        ["daily", "traffic.billingDay"],
        ["monthly", "traffic.billingMonth"],
        ["annual", "traffic.billingYear"],
    ]) {
        if (bill?.[key]) rows.push({ labelKey, ...usageSince(total, bill[key]) });
    }
    rows.push({ labelKey: "traffic.total", rx: total?.rx ?? null, tx: total?.tx ?? null });
    return rows;
}

function pick({ rx, tx }) {
    return { rx, tx };
}

// ---- 套餐周期推算（付款到期 / 流量重置） ----

const MONTH_STEP = { monthly: 1, quarterly: 3, semi_annual: 6, annual: 12 };

/** MMDD / YYMMDD / YYYYMMDD */
function parseCycleDate(n) {
    if (!Number.isInteger(n)) return null;
    if (n <= 9999) return { year: null, month: Math.floor(n / 100), day: n % 100 };
    const month = Math.floor(n / 100) % 100;
    const day = n % 100;
    const y = Math.floor(n / 10000);
    return { year: n <= 999999 ? 2000 + y : y, month, day };
}

/** 该日 UTC 零点减去 offset_ms；目标月没有该日时取月末。 */
function instantOf(year, monthIndex, day, offsetMs) {
    const last = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    return Date.UTC(year, monthIndex, Math.min(day, last)) - (offsetMs ?? 0);
}

/** 下一次发生的时刻（毫秒）；一次性计划已过期或数据无效返回 null。 */
export function nextCycleTime(cycle, now) {
    const date = parseCycleDate(cycle?.date);
    if (!date || !date.month || !date.day) return null;
    if (cycle.period === "one_time") {
        if (date.year == null) return null;
        const t = instantOf(date.year, date.month - 1, date.day, cycle.offset_ms);
        return t > now ? t : null;
    }
    const step = MONTH_STEP[cycle.period];
    if (!step) return null;
    const ref = new Date(now);
    for (let k = -1; k <= 24; k++) {
        const index = ref.getUTCMonth() + k;
        const year = ref.getUTCFullYear() + Math.floor(index / 12);
        const month = ((index % 12) + 12) % 12;
        if ((((month - (date.month - 1)) % step) + step) % step !== 0) continue;
        const t = instantOf(year, month, date.day, cycle.offset_ms);
        if (t > now) return t;
    }
    return null;
}
