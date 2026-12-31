// WebSSH 模块唯一入口：装配各层并向宿主暴露很小的接口。
// 本目录不 import 网站认证、节点状态或页面组件；宿主只传节点 id 与展示名称。

import { API_ROOT, buildSshUrl } from "./protocol.js";
import { createTerminalSession } from "./session.js";
import { createHintStore } from "./storage.js";
import { createTerminal } from "./terminal.js";
import { createView } from "./view.js";
import { createWorkspace } from "./workspace.js";

const ACTIVE_PHASES = new Set(["connecting", "draining", "replaying", "ready", "retry_wait"]);

export function createSsh(root, { getNodeName = (id) => id } = {}) {
    const hints = createHintStore({ apiBase: new URL(API_ROOT, location.href).href });
    const workspace = createWorkspace({
        hints,
        createTerminal,
        createSession: ({ nodeId, ...options }) =>
            createTerminalSession({ ...options, url: buildSshUrl(nodeId, location.href) }),
    });
    const view = createView(root, { workspace, getNodeName });
    const listeners = new AbortController();
    const on = (target, type, fn) =>
        target.addEventListener(type, fn, { signal: listeners.signal });

    on(document, "click", (event) => {
        if (event.target.closest("[data-ssh-open]")) {
            view.openCurrent();
            root.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
    });
    on(window, "online", () => workspace.wake());
    // 存在活跃或连接中的终端会话时，提示用户确认离开，防止 Ctrl+W 等快捷键误关标签。
    on(window, "beforeunload", (event) => {
        const active = workspace
            .list()
            .some((tab) => ACTIVE_PHASES.has(tab.session.snapshot().phase));
        if (!active) return;
        event.preventDefault();
        event.returnValue = "";
    });
    // 离开页面只关闭传输（不结束远端终端）；从 BFCache 返回后由用户主动恢复。
    on(window, "pagehide", () => {
        workspace.saveClosedHints();
        workspace.disconnectAll();
    });

    return {
        syncRoute: (nodeId) => view.setRoute(nodeId),
        disconnectAll: (options) => workspace.disconnectAll(options),
        dispose() {
            listeners.abort();
            view.dispose();
            workspace.dispose();
        },
    };
}
