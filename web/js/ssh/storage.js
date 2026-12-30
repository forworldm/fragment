// “可恢复会话”提示：只记录在哪个节点上有过哪个 session_id。
// 绝不保存令牌、验证码、密码、终端输出或游标。存储不可用时退回内存。

const KEY = "status-ssh-recovery";
const VERSION = 1;
export const HINT_LIMITS = Object.freeze({ perNode: 8, total: 32, ttlMs: 24 * 3600_000 });

function valid(item, apiBase, now) {
    return (
        item !== null &&
        typeof item === "object" &&
        item.schemaVersion === VERSION &&
        item.apiBase === apiBase &&
        typeof item.nodeId === "string" &&
        item.nodeId !== "" &&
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
    let memory = [];
    let memoryOnly = false; // 写入失败后以内存为准，避免读到过时内容

    /** 读取所有部署的条目（原样保留其他 apiBase 的记录）。 */
    function readAll() {
        if (memoryOnly) return memory;
        try {
            const parsed = JSON.parse(getStorage().getItem(KEY) ?? "[]");
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return memory;
        }
    }

    function mine() {
        return readAll().filter((item) => valid(item, apiBase, now()));
    }

    function write(items) {
        const others = readAll().filter(
            (item) => item?.apiBase !== apiBase && valid(item, item?.apiBase, now()),
        );
        memory = [...items, ...others].slice(0, HINT_LIMITS.total);
        try {
            getStorage().setItem(KEY, JSON.stringify(memory));
        } catch {
            memoryOnly = true;
            /* 隐私模式或配额不足：仅保留内存副本 */
        }
    }

    return {
        list(nodeId) {
            const items = mine();
            return nodeId === undefined ? items : items.filter((item) => item.nodeId === nodeId);
        },
        save({ nodeId, sessionId }) {
            const entry = {
                schemaVersion: VERSION,
                apiBase,
                nodeId,
                sessionId,
                savedAt: now(),
            };
            let sameNode = 0;
            const rest = mine().filter(
                (item) =>
                    item.sessionId !== sessionId &&
                    (item.nodeId !== nodeId || ++sameNode < HINT_LIMITS.perNode),
            );
            write([entry, ...rest]);
        },
        remove(sessionId) {
            write(mine().filter((item) => item.sessionId !== sessionId));
        },
    };
}
