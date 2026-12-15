// 轻量双语支持（zh / en），不依赖任何外部 i18n 库。
//   t(key, params)   取当前语言文案，{name} 占位符由 params 替换
//   setLang(lang)    切换语言并通知订阅者，选择会写入 localStorage
//   applyStaticText  把 data-i18n* 标记过的静态 DOM 翻译成当前语言
// 本模块不依赖 DOM / 状态层；在 Node 环境（测试）中也可直接使用。

import en from "./en.js";
import zh from "./zh.js";

export const LANGS = ["zh", "en"];
const DICTS = { zh, en };
const STORAGE_KEY = "status-lang";

let current = "zh";
const listeners = new Set();

function stored() {
    try {
        return globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
    } catch {
        return null; // 隐私模式 / 不可用
    }
}

/** 已保存的选择 → 浏览器语言（zh* 为中文，其余英文）→ 中文。 */
export function detectLang() {
    const saved = stored();
    if (LANGS.includes(saved)) return saved;
    const preferred = globalThis.navigator?.languages?.[0] ?? globalThis.navigator?.language;
    if (!preferred) return "zh";
    return /^zh\b/i.test(preferred) ? "zh" : "en";
}

export function getLang() {
    return current;
}

/** 数字 / 字符串占位符替换：t("probe.count", { n: 3 }) */
export function t(key, params) {
    const text = DICTS[current][key] ?? DICTS.zh[key] ?? key;
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ""));
}

/** 动态编码（如周期类型）的翻译：词典里没有时原样返回 fallback。 */
export function tOr(key, fallback) {
    return DICTS[current][key] ?? DICTS.zh[key] ?? fallback;
}

/** 设置当前语言。persist=false 用于启动时的初始化。 */
export function setLang(lang, { persist = true } = {}) {
    if (!LANGS.includes(lang)) return;
    const changed = lang !== current;
    current = lang;
    if (persist) {
        try {
            globalThis.localStorage?.setItem(STORAGE_KEY, lang);
        } catch {
            /* 忽略 */
        }
    }
    if (globalThis.document) {
        document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    }
    if (changed) for (const fn of listeners) fn(lang);
}

/** 订阅语言变化，返回取消订阅函数。 */
export function onLangChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

/**
 * 翻译静态标记：
 *   data-i18n="key"                      → textContent
 *   data-i18n-attr="aria-label:key;..."  → 对应属性
 */
export function applyStaticText(root = document) {
    for (const el of root.querySelectorAll("[data-i18n]")) {
        el.textContent = t(el.dataset.i18n);
    }
    for (const el of root.querySelectorAll("[data-i18n-attr]")) {
        for (const pair of el.dataset.i18nAttr.split(";")) {
            const [attr, key] = pair.split(":").map((s) => s.trim());
            if (attr && key) el.setAttribute(attr, t(key));
        }
    }
}
