/** 按提交顺序限制并发。排队期间取消时立即移除，已经运行的任务自行响应 signal。 */
export function createQueue(limit) {
    const waiting = new Set();
    let active = 0;

    return function enqueue(task, signal) {
        return new Promise((resolve, reject) => {
            function cancel() {
                waiting.delete(start);
                reject(signal.reason);
            }

            async function start() {
                waiting.delete(start);
                signal?.removeEventListener("abort", cancel);
                active++;
                try {
                    resolve(await task());
                } catch (err) {
                    reject(err);
                } finally {
                    active--;
                    waiting.values().next().value?.();
                }
            }

            if (signal?.aborted) return cancel();
            if (active < limit) return start();
            waiting.add(start);
            signal?.addEventListener("abort", cancel, { once: true });
        });
    };
}
