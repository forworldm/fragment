// xterm 适配器：按需加载、顺序写入与 flush、视图替换、尺寸测量。
// 对外只讲字节与回调；不认识协议、会话或标签页。

const SCROLLBACK = 5000;
const STALL_MS = 10_000;
const DEFAULT_SIZE = { cols: 80, rows: 24 };

const THEME = {
    background: "#24221e",
    foreground: "#ece6d8",
    cursor: "#8fbba6",
    cursorAccent: "#24221e",
    selectionBackground: "#3d4a42",
    black: "#2b2925",
    red: "#e07f6b",
    green: "#86b79a",
    yellow: "#dcb15a",
    blue: "#8fa9d4",
    magenta: "#c38eb4",
    cyan: "#7fb9a4",
    white: "#ece6d8",
    brightBlack: "#7d7568",
    brightRed: "#f09380",
    brightGreen: "#9bd0ad",
    brightYellow: "#ecc673",
    brightBlue: "#a8bfe6",
    brightMagenta: "#d6a6c7",
    brightCyan: "#97ccb9",
    brightWhite: "#fbf8f2",
};

let library = null;

/** 首次打开终端时才下载 xterm；失败后允许重新尝试。 */
export function loadXterm() {
    library ??= Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/xterm/css/xterm.css"),
    ])
        .then(([xterm, fit]) => ({ Terminal: xterm.Terminal, FitAddon: fit.FitAddon }))
        .catch((err) => {
            library = null;
            throw err;
        });
    return library;
}

export function createTerminal({
    onInput,
    load = loadXterm,
    isHidden = () => document.hidden,
    timers = globalThis,
}) {
    const element = document.createElement("div");
    element.className = "ssh-xterm-host";
    let lib = null;
    let term = null;
    let fitAddon = null;
    let opened = false;
    let inputEnabled = false;
    let disposed = false;
    let titleListener = null;
    let size = DEFAULT_SIZE;
    let generation = 0;
    let pending = 0;
    const waiters = new Set();
    const encoder = new TextEncoder();

    function build() {
        term = new lib.Terminal({
            cursorBlink: true,
            cursorStyle: "bar",
            fontFamily:
                '"SF Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
            fontSize: 13.5,
            lineHeight: 1.28,
            scrollback: SCROLLBACK,
            theme: THEME,
            disableStdin: !inputEnabled,
        });
        fitAddon = new lib.FitAddon();
        term.loadAddon(fitAddon);
        // OSC 0 / 2 只送往当前视图，不经过会话状态和恢复记录。
        const owner = generation;
        term.onTitleChange((title) => {
            if (owner === generation && !disposed) titleListener?.(title);
        });
        term.onData((data) => onInput(encoder.encode(data)));
        term.onBinary((data) => onInput(Uint8Array.from(data, (ch) => ch.charCodeAt(0) & 0xff)));
        opened = false;
    }

    function destroy() {
        generation += 1;
        pending = 0;
        term?.dispose(); // 同时释放已加载的 addon
        term = fitAddon = null;
        element.replaceChildren();
        for (const waiter of waiters) waiter.done(false);
    }

    return {
        element,
        setTitleListener(listener) {
            titleListener = listener;
        },
        get isReady() {
            return term !== null;
        },
        async load() {
            const loaded = await load();
            if (disposed || term) return;
            lib = loaded;
            build();
        },
        /** consumed 仅在 xterm 解析完这段字节后调用；视图被替换则丢弃。 */
        write(bytes, consumed) {
            if (!term) throw new Error("Terminal is not ready");
            const owner = generation;
            let settled = false;
            pending += 1;
            function finish(ok) {
                if (owner !== generation || settled) return;
                settled = true;
                pending -= 1;
                if (ok) consumed();
                for (const waiter of waiters) {
                    if (!ok || pending === 0) waiter.done(ok);
                    else waiter.arm();
                }
            }
            try {
                term.write(bytes, () => finish(true));
            } catch (err) {
                finish(false);
                throw err;
            }
        },
        /** 仅在前台计停滞时间。取消等待不取消写入，也不伪造消费。 */
        flush(signal) {
            if (signal?.aborted || disposed) return Promise.resolve(false);
            if (pending === 0) return Promise.resolve(true);
            return new Promise((resolve) => {
                let timer;
                const cancel = () => waiter.done(false);
                const waiter = {
                    arm() {
                        timers.clearTimeout(timer);
                        if (!isHidden()) timer = timers.setTimeout(cancel, STALL_MS);
                    },
                    done(ok) {
                        timers.clearTimeout(timer);
                        document.removeEventListener("visibilitychange", waiter.arm);
                        signal?.removeEventListener("abort", cancel);
                        waiters.delete(waiter);
                        resolve(ok);
                    },
                };
                waiters.add(waiter);
                document.addEventListener("visibilitychange", waiter.arm);
                signal?.addEventListener("abort", cancel);
                waiter.arm();
            });
        },
        replaceView() {
            if (!term) return;
            destroy();
            titleListener?.("");
            build();
        },
        /** 仅在容器可见时测量；隐藏时沿用最近一次有效尺寸。 */
        fit() {
            if (!term || !element.isConnected || element.offsetWidth === 0) return null;
            if (!opened) {
                term.open(element);
                opened = true;
            }
            try {
                fitAddon.fit();
            } catch {
                return null;
            }
            const clamp = (n) => Math.min(1000, Math.max(1, n));
            size = { cols: clamp(term.cols), rows: clamp(term.rows) };
            return size;
        },
        size() {
            return this.fit() ?? size;
        },
        setInputEnabled(enabled) {
            inputEnabled = enabled;
            if (term) term.options.disableStdin = !enabled;
        },
        focus() {
            term?.focus();
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            titleListener = null;
            destroy();
        },
    };
}
