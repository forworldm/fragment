// 恢复提示仅保存会话标识、用户命名、默认序号与时间。存储不可用时退回内存。
// 绝不保存令牌、验证码、密码、终端输出（包括 OSC 标题）或游标。

import { normalizeTabName } from "./tabName.js";

const KEY = "status-ssh-recovery";
const VERSION = 1;
export const HINT_LIMITS = Object.freeze({ perNode: 8, total: 32, ttlMs: 24 * 3600_000 });

// 仅复制允许存储的字段。旧记录缺少可选字段或字段损坏时，仍保留有效会话。
function normalizeHint(item) {
    if (!item || typeof item !== "object") return null;
    const { schemaVersion, apiBase, nodeId, sessionId, savedAt, seq, closedAt } = item;
    if (
        schemaVersion !== VERSION ||
        typeof apiBase !== "string" ||
        typeof nodeId !== "string" ||
        nodeId === "" ||
        typeof sessionId !== "string" ||
        !/^[0-9a-f]{32}$/.test(sessionId) ||
        !Number.isSafeInteger(savedAt)
    ) {
        return null;
    }

    const hint = { schemaVersion, apiBase, nodeId, sessionId, savedAt };
    const name = normalizeTabName(item.name);
    if (name) hint.name = name;
    if (Number.isSafeInteger(seq) && seq > 0) hint.seq = seq;
    if (Number.isSafeInteger(closedAt) && closedAt > 0 && closedAt <= savedAt) hint.closedAt = closedAt;
    return hint;
}

// 每次合并都重新检查时间，覆盖存储不可用时保留的快照和待写入记录。
function isFresh({ savedAt }, now) {
    return savedAt <= now + 60_000 && now - savedAt < HINT_LIMITS.ttlMs;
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
            saved = Array.isArray(parsed)
                ? parsed.slice(0, HINT_LIMITS.total).map(normalizeHint).filter(Boolean)
                : [];
        } catch {
            saved = [];
        }
        return store;
    }

    function mine(time) {
        const changes = [...pending.values()].reverse();
        const rest = saved.filter((item) => !pending.has(item.sessionId));
        const counts = new Map();
        return [...changes, ...rest].filter((item) => {
            if (!item || item.apiBase !== apiBase || !isFresh(item, time)) return false;
            const count = (counts.get(item.nodeId) ?? 0) + 1;
            counts.set(item.nodeId, count);
            return count <= HINT_LIMITS.perNode;
        }).slice(0, HINT_LIMITS.total);
    }

    function write(sessionId, entry) {
        const store = read();
        pending.delete(sessionId);
        pending.set(sessionId, entry);
        const time = now();
        const items = mine(time);
        const others = saved.filter((item) => item.apiBase !== apiBase && isFresh(item, time));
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
        const retained = new Set([...items, ...saved].map((item) => item.sessionId));
        for (const id of pending.keys()) if (!retained.has(id)) pending.delete(id);
    }

    return {
        list(nodeId) {
            read();
            return mine(now())
                .filter((item) => nodeId === undefined || item.nodeId === nodeId)
                .map((item) => ({ ...item }));
        },
        save(input) {
            const { nodeId, sessionId, name, seq, closed } = input ?? {};
            const savedAt = now();
            const entry = normalizeHint({
                schemaVersion: VERSION, apiBase, nodeId, sessionId, savedAt, name, seq,
                closedAt: closed === true ? savedAt : undefined,
            });
            if (entry) write(sessionId, entry);
        },
        remove(sessionId) {
            write(sessionId, null);
        },
    };
}
