// 列表页工具栏（搜索 / 筛选）与页面级的点击事件委托。

import { ui } from "../state/store.js";

export function initToolbar() {
    const input = document.querySelector("#q");
    const filters = document.querySelectorAll("[data-filter]");

    input?.addEventListener("input", () => {
        ui.query = input.value;
    });

    for (const button of filters) {
        button.addEventListener("click", () => {
            ui.filter = button.dataset.filter;
            for (const b of filters) {
                b.setAttribute("aria-pressed", String(b === button));
            }
        });
    }
}

/**
 * reef 会反复替换子节点，因此交互统一走事件委托（data-action）。
 */
export function initActions() {
    document.addEventListener("click", (e) => {
        const target = e.target.closest("[data-action]");
        if (!target) return;
        if (target.dataset.action === "toggle-probes") {
            ui.probesExpanded = !ui.probesExpanded;
        }
    });
}
