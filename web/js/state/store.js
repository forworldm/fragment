// 全局响应式状态。reef 的 signal 变化会触发所有 component 重新渲染。
// 约定：数据层（services / ui）只写 nodes / ui，渲染层（components）只读。

import { signal } from "../vendor/reef.js";

/** 服务端快照 */
export const nodes = signal({ servers: null, updated: 0 });

/** 界面状态 */
export const ui = signal({
    id: "", // 当前详情页节点；为空表示列表页
    query: "",
    filter: "all", // all | online | offline
    transport: "connecting", // connecting | live | polling | error
    streamError: null, // null 或 { kind: "auth"|"http"|"network", status }（由 stream 上报，供错误提示显示）
    probesExpanded: false, // 详情页实时延迟是否展开全部
    lang: "zh", // 仅用于语言切换时触发重新渲染，文案来自 i18n
});

export function selectedServer() {
    if (!ui.id) return undefined;
    return nodes.servers?.find((s) => s.id === ui.id);
}
