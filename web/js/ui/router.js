// 极简 hash 路由：#node/<id> 为详情页，其余为列表页。

import { ui } from "../state/store.js";

function parseHash() {
    const id = location.hash.startsWith("#node/") ? location.hash.slice(6) : "";
    try {
        return decodeURIComponent(id);
    } catch {
        return "";
    }
}

/**
 * @param {(id:string)=>void} onChange  路由变化后的回调（用于同步历史面板等）
 */
export function initRouter(onChange) {
    function sync() {
        const id = parseHash();
        const changed = id !== ui.id;
        ui.id = id;
        if (changed) ui.probesExpanded = false;
        document.body.classList.toggle("is-detail", Boolean(id));
        onChange(id);
        if (changed) window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", sync);
    sync();
}
