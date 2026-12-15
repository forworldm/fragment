// 语言切换：初始化语言、翻译静态 DOM、绑定顶栏切换按钮。
// 动态内容（reef 组件 / 历史图表）由 main.js 订阅 onLangChange 后各自刷新。

import { applyStaticText, detectLang, getLang, onLangChange, setLang, t } from "../i18n/index.js";

function refreshStatic() {
    applyStaticText();
    const button = document.querySelector("#lang-toggle");
    if (!button) return;
    button.textContent = t("lang.label");
    button.setAttribute("aria-label", t("lang.toggle"));
    button.title = t("lang.toggle");
}

export function initLang() {
    setLang(detectLang(), { persist: false });
    refreshStatic();
    onLangChange(refreshStatic);
    document.querySelector("#lang-toggle")?.addEventListener("click", () => {
        setLang(getLang() === "zh" ? "en" : "zh");
    });
}
