// 确定性替身：手动时钟、假 WebSocket、写入完成由测试控制的假终端、原始 v2 帧。
// 帧在此手工按字节构造，不复用生产编码器，避免两端互相“自证”。

export function fakeClock() {
    let now = 1_000_000;
    let id = 0;
    const tasks = new Map();
    return {
        now: () => now,
        setTimeout(fn, ms) {
            tasks.set(++id, { at: now + ms, fn });
            return id;
        },
        clearTimeout: (key) => void tasks.delete(key),
        // 模拟休眠或后台节流，恢复时才执行已经到期的任务。
        sleep(ms) {
            now += ms;
            this.advance(0);
        },
        advance(ms) {
            const target = now + ms;
            for (;;) {
                const next = [...tasks].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
                if (!next) break;
                tasks.delete(next[0]);
                now = Math.max(now, next[1].at);
                next[1].fn();
            }
            now = target;
        },
    };
}

export class FakeSocket {
    readyState = 0;
    bufferedAmount = 0;
    sent = [];
    failSend = false;
    send(data) {
        if (this.failSend) throw new Error("send failed");
        this.sent.push(data);
    }
    close() {
        this.readyState = 3;
    }
    open() {
        this.readyState = 1;
        this.onopen?.();
    }
    message(data) {
        this.onmessage?.({ data });
    }
    drop(code = 1006) {
        this.readyState = 3;
        this.onclose?.({ code });
    }
    frames(type) {
        return this.sent.filter((f) => typeof f !== "string" && f[1] === type);
    }
}

export function frame(type, body = []) {
    return new Uint8Array([2, type, 0, 0, 0, 0, 0, 0, ...body]).buffer;
}

const be = (value, bytes) => {
    let n = BigInt(value);
    const out = new Array(bytes);
    for (let i = bytes - 1; i >= 0; i -= 1, n >>= 8n) out[i] = Number(n & 0xffn);
    return out;
};
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));

export const SID = "ab".repeat(16);
export const TOKEN = "cd".repeat(32);

export function readyFrame({
    reattached = false,
    window = 1024,
    sessionId = SID,
    token = TOKEN,
    replayOffset = 0n,
    replaySize = 0n,
} = {}) {
    return frame(4, [
        reattached ? 1 : 0,
        ...be(3, 4),
        ...be(window, 4),
        ...ascii(sessionId),
        ...ascii(token),
        ...be(replayOffset, 8),
        ...be(replaySize, 8),
    ]);
}

export const dataFrame = (size) => frame(1, new Array(size).fill(65));
export const creditFrame = (n) => frame(5, be(n, 4));
export const creditOf = (f) => new DataView(f.buffer, f.byteOffset + 8, 4).getUint32(0);

export function fakeTerminal() {
    const writes = [];
    let waiting = [];
    return {
        isReady: true,
        replaced: 0,
        input: false,
        writes,
        write(bytes, done) {
            writes.push({ bytes, done, settled: false });
        },
        /** 完成最早的 n 个写入。 */
        consume(n = Infinity) {
            for (const w of writes) {
                if (w.settled || n <= 0) continue;
                w.settled = true;
                n -= 1;
                w.done();
            }
            if (writes.every((w) => w.settled)) {
                waiting.forEach((resolve) => resolve(true));
                waiting = [];
            }
        },
        flush() {
            return writes.every((w) => w.settled) ? Promise.resolve(true) : new Promise((r) => waiting.push(r));
        },
        replaceView() {
            this.replaced += 1;
            writes.length = 0;
        },
        size: () => ({ cols: 80, rows: 24 }),
        setInputEnabled(value) {
            this.input = value;
        },
    };
}
