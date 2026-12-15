// 亮 / 暗主题：默认跟随系统，手动切换后记住选择。
// 首屏防闪烁的同步脚本在 index.html 的 <head> 中，逻辑需与此保持一致。

import { onLangChange, t } from "../i18n/index.js";

const KEY = "status-theme";
const root = document.documentElement;
const media = window.matchMedia("(prefers-color-scheme: dark)");

function stored() {
    try {
        return localStorage.getItem(KEY);
    } catch {
        return null;
    }
}

function current() {
    return root.dataset.theme || (media.matches ? "dark" : "light");
}

/** 无障碍文案随主题与语言变化。 */
function labelButton() {
    const dark = current() === "dark";
    const button = document.querySelector("#theme-toggle");
    button?.setAttribute("aria-label", t(dark ? "theme.toLight" : "theme.toDark"));
    button?.setAttribute("aria-pressed", String(dark));
}

function apply(theme) {
    root.dataset.theme = theme;
    document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", theme === "dark" ? "#181715" : "#f4efe6");
    labelButton();
}

export function initTheme() {
    apply(stored() || current());
    onLangChange(labelButton);
    // 未手动选择时，跟随系统切换。
    media.addEventListener("change", () => {
        if (!stored()) apply(media.matches ? "dark" : "light");
    });
    document.querySelector("#theme-toggle")?.addEventListener("click", () => {
        const next = current() === "dark" ? "light" : "dark";
        try {
            localStorage.setItem(KEY, next);
        } catch {
            /* 隐私模式下忽略 */
        }
        apply(next);
    });
}
