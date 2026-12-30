// “可恢复会话”提示：只记录在哪个节点上有过哪个 session_id。
// 绝不保存令牌、验证码、密码、终端输出或游标。存储不可用时退回内存。

const KEY = "status-ssh-recovery";
const VERSION = 1;
export const HINT_LIMITS = Object.freeze({ perNode: 8, total: 32, ttlMs: 24 * 3600_000 });

function valid(item, now) {
    return (
        item !== null &&
        typeof item === "object" &&
        item.schemaVersion === VERSION &&
        typeof item.apiBase === "string" &&
        typeof item.nodeId === "string" &&
        item.nodeId !== "" &&
        typeof item.sessionId === "string" &&
        /^[0-9a-f]{32}$/.test(item.sessionId) &&
        Number.isSafeInteger(item.savedAt) &&
        item.savedAt <= now + 60_000 &&
        now - item.savedAt < HINT_LIMITS.ttlMs
    );
}

export function createHintStore({
    apiBase,
    getStorage = () => globalThis.localStorage,
    now = () => Date.now(),
}) {
    let saved = [];
    // 只覆盖本页尚未写入的变更，避免存储恢复时用旧快照覆盖其他页的记录。
    const pending = new Map(); // sessionId -> 条目，null 表示删除

    function read() {
        let store, raw;
        try {
            store = getStorage();
            raw = store.getItem(KEY);
        } catch {
            return null; // 读失败时沿用上次快照，也不盲写
        }
        try {
            const parsed = JSON.parse(raw ?? "[]");
            saved = Array.isArray(parsed) ? parsed.slice(0, HINT_LIMITS.total) : [];
        } catch {
            saved = [];
        }
        return store;
    }

    function mine() {
        const time = now();
        const changes = [...pending.values()].reverse();
        const rest = saved.filter((item) => !pending.has(item?.sessionId));
        const counts = new Map();
        return [...changes, ...rest].filter((item) => {
            if (!valid(item, time) || item.apiBase !== apiBase) return false;
            const count = (counts.get(item.nodeId) ?? 0) + 1;
            counts.set(item.nodeId, count);
            return count <= HINT_LIMITS.perNode;
        }).slice(0, HINT_LIMITS.total);
    }

    function write(sessionId, entry) {
        const store = read();
        pending.delete(sessionId);
        pending.set(sessionId, entry);
        const items = mine();
        const others = saved.filter(
            (item) => item?.apiBase !== apiBase && valid(item, now()),
        );
        const merged = [...items, ...others].slice(0, HINT_LIMITS.total);
        try {
            if (store) {
                store.setItem(KEY, JSON.stringify(merged));
                saved = merged;
                pending.clear();
                return;
            }
        } catch {
            // 配额不足，保留变更，下次写入时重试。
        }
        // 长期禁用存储时，也只保留限额内的条目和仍需删除的记录。
        const retained = new Set([...items, ...saved].map((item) => item?.sessionId));
        for (const id of pending.keys()) if (!retained.has(id)) pending.delete(id);
    }

    return {
        list(nodeId) {
            read();
            const items = mine();
            return nodeId === undefined ? items : items.filter((item) => item.nodeId === nodeId);
        },
        save({ nodeId, sessionId }) {
            write(sessionId, { schemaVersion: VERSION, apiBase, nodeId, sessionId, savedAt: now() });
        },
        remove(sessionId) {
            write(sessionId, null);
        },
    };
}
