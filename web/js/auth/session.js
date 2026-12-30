// 网站身份状态：查询代次、登录/退出动作与事件。无 DOM。
// “login” / “logout” 事件只在服务端明确确认用户主动操作成功时发出。

import * as httpApi from "./api.js";

const STALE_MS = 60_000;
const EMPTY = { username: "", idleExpiresMs: null, expiresMs: null };

export function createAuthSession({ api = httpApi, now = () => Date.now() } = {}) {
    let state = { kind: "unknown", ...EMPTY, busy: false, error: null, notice: "", checking: false };
    let generation = 0;
    let pending = null;
    let checkedAt = 0;
    const watchers = new Set();
    const events = new Set();

    function set(patch) {
        state = { ...state, ...patch };
        watchers.forEach((fn) => fn(state));
    }

    /** 被动查询：只更新显示状态；过期结果直接丢弃。 */
    function refresh() {
        // 登录或退出期间的查询可能携带旧 Cookie，登录成功后会主动刷新。
        if (state.busy) return Promise.resolve();
        if (pending?.generation === generation) return pending.promise;
        const mine = generation;
        set({ checking: true });
        const promise = api.fetchMe().then(
            (info) => {
                if (mine !== generation) return;
                checkedAt = now();
                set({ kind: "authenticated", ...info, checking: false });
            },
            (err) => {
                if (mine !== generation) return;
                checkedAt = now();
                if (err.code === "unauthorized" && err.status === 401) {
                    set({ kind: "anonymous", ...EMPTY, checking: false });
                } else if (err.code === "auth_disabled") {
                    set({ kind: "disabled", ...EMPTY, checking: false });
                } else {
                    set({ checking: false }); // 临时故障保留已知身份
                }
            },
        );
        pending = { generation: mine, promise };
        promise.finally(() => {
            if (pending?.promise === promise) pending = null;
        });
        return promise;
    }

    async function mutate(action) {
        if (state.busy) return false;
        generation += 1; // 使在途查询失效
        set({ busy: true, error: null, notice: "", checking: false });
        try {
            await action();
            return true;
        } catch (err) {
            set({ busy: false, error: err });
            return false;
        }
    }

    function signedOut(notice = "") {
        generation += 1;
        set({ kind: "anonymous", ...EMPTY, busy: false, error: null, notice });
    }

    async function signOut(all) {
        const ok = await mutate(() => (all ? api.logoutAll() : api.logout()));
        if (ok) {
            signedOut();
            events.forEach((fn) => fn({ type: "logout" }));
        } else if (all && state.error?.code === "unauthorized") {
            // 当前会话已失效，但不能声称其他会话已撤销。
            signedOut("logout_all_unconfirmed");
        }
    }

    return {
        get state() {
            return state;
        },
        refresh,
        refreshIfStale() {
            if (now() - checkedAt >= STALE_MS) refresh();
        },
        async login(username, password) {
            const ok = await mutate(async () => {
                const user = await api.login(username, password);
                set({ kind: "authenticated", ...EMPTY, ...user, busy: false });
            });
            if (ok) {
                events.forEach((fn) => fn({ type: "login" }));
                refresh(); // 补充有效期
            } else if (state.error?.code === "auth_disabled") {
                set({ kind: "disabled" });
            }
            return ok;
        },
        logout: () => signOut(false),
        logoutAll: () => signOut(true),
        clearError: () => set({ error: null, notice: "" }),
        subscribe(fn) {
            watchers.add(fn);
            return () => watchers.delete(fn);
        },
        onEvent(fn) {
            events.add(fn);
            return () => events.delete(fn);
        },
    };
}
