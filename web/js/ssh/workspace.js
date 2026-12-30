// 多标签管理：标签、节点索引、选中项与恢复提示。
// 不认识 DOM、socket 帧或 xterm API；会话与终端由工厂注入。

export const MAX_TABS = 8;

export function createWorkspace({ createTerminal, createSession, hints, maxTabs = MAX_TABS }) {
    const tabs = new Map();
    const selected = new Map(); // nodeId -> tabId
    const listeners = new Set();
    let sequence = 0;

    const emit = (tabId = null) => listeners.forEach((fn) => fn(tabId));
    const list = (nodeId) =>
        [...tabs.values()].filter((tab) => nodeId === undefined || tab.nodeId === nodeId);

    function active(nodeId) {
        return tabs.get(selected.get(nodeId)) ?? list(nodeId)[0] ?? null;
    }

    /**
     * 会话状态变化时同步恢复提示：就绪时记录（并续期），远端确认结束才删除。
     * 标签改开新终端时旧会话可能仍在远端存活，因此保留旧提示。
     */
    function track(tab) {
        const { sessionId, phase } = tab.session.snapshot();
        if (sessionId && (sessionId !== tab.savedSessionId || phase === "ready")) {
            hints.save({ nodeId: tab.nodeId, sessionId });
        } else if (!sessionId && phase === "ended" && tab.savedSessionId) {
            hints.remove(tab.savedSessionId);
        }
        tab.savedSessionId = sessionId;
        emit(tab.id);
    }

    function createTab(nodeId, { sessionId = "" } = {}) {
        if (tabs.size >= maxTabs) return null;
        const id = `t${++sequence}`;
        const tab = { id, seq: sequence, nodeId, savedSessionId: sessionId };
        tab.terminal = createTerminal({ onInput: (bytes) => tab.session.sendInput(bytes) });
        tab.session = createSession({
            nodeId,
            terminal: tab.terminal,
            sessionId,
            onChange: () => {
                if (tabs.has(id)) track(tab);
            },
        });
        tabs.set(id, tab);
        selected.set(nodeId, id);
        emit();
        return tab;
    }

    return {
        maxTabs,
        list,
        active,
        get: (id) => tabs.get(id) ?? null,
        get size() {
            return tabs.size;
        },
        createTab,
        /** 优先定位该节点已有标签；没有才创建待验证标签（不建立连接）。 */
        openForNode(nodeId, { newTab = false } = {}) {
            const existing = newTab ? null : active(nodeId);
            if (existing) return existing;
            return createTab(nodeId);
        },
        select(id) {
            const tab = tabs.get(id);
            if (!tab) return;
            selected.set(tab.nodeId, id);
            emit();
        },
        /** 关闭标签：不结束远端终端；丢弃令牌，保留恢复提示。 */
        close(id) {
            const tab = tabs.get(id);
            if (!tab) return;
            tabs.delete(id);
            if (selected.get(tab.nodeId) === id) selected.delete(tab.nodeId);
            tab.session.dispose();
            tab.terminal.dispose();
            emit();
        },
        /** 尚未被任何标签占用的恢复提示。 */
        hints(nodeId) {
            const bound = new Set([...tabs.values()].map((tab) => tab.savedSessionId));
            return hints.list(nodeId).filter((hint) => !bound.has(hint.sessionId));
        },
        restore(sessionId) {
            const hint = this.hints().find((item) => item.sessionId === sessionId);
            return hint ? createTab(hint.nodeId, { sessionId }) : null;
        },
        dismissHint(sessionId) {
            hints.remove(sessionId);
            emit();
        },
        disconnectAll(options) {
            tabs.forEach((tab) => tab.session.disconnect(options));
        },
        wake() {
            tabs.forEach((tab) => tab.session.wake());
        },
        subscribe(fn) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        dispose() {
            listeners.clear();
            [...tabs.keys()].forEach((id) => this.close(id));
        },
    };
}
