// 多图联动：任一图表上的光标，会按“时间”同步到同一组内的其他图表。
// 按时间而不是下标同步，某个请求少返回一个时间桶时也不会读错位置。

export function createChartLink() {
    const plots = new Set();
    return {
        add(plot) {
            plots.add(plot);
        },
        /** time 为空表示清除光标，回到“最近值”。 */
        show(time, source) {
            for (const plot of plots) plot.showTime(time, plot === source);
        },
        clear() {
            this.show();
        },
    };
}
