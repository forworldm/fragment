// SVG 路径生成：平滑曲线、范围带、渐变面积、柱状。
// 颜色全部通过 class（s0~s3 / band / g-s0~g-s3）由 CSS 变量提供，主题切换无需重绘。

export const VIEW_W = 1000;
export const VIEW_H = 160;

let gradientUid = 0;

/**
 * 同一段内采样等距，取相邻斜率的调和平均，遇到极值时切线水平（单调三次样条）。
 * flat=true 时所有切线水平：延迟上下界与均值共用，保证三条线之间不交叉。
 */
export function smoothSegment(pts, flat = false, move = "M") {
    let d = move + pts[0];
    if (pts.length === 1) return d + "h0";
    function tangent(i) {
        if (flat) return 0;
        const before = pts[i][1] - pts[i - 1]?.[1];
        const after = pts[i + 1]?.[1] - pts[i][1];
        if (i === 0) return after;
        if (i === pts.length - 1) return before;
        return before * after > 0 ? (2 * before * after) / (before + after) : 0;
    }
    for (let i = 1; i < pts.length; i++) {
        const [x1, y1] = pts[i - 1];
        const [x2, y2] = pts[i];
        const dx = (x2 - x1) / 3;
        d += `C${(x1 + dx).toFixed(2)},${(y1 + tangent(i - 1) / 3).toFixed(2)} `;
        d += `${(x2 - dx).toFixed(2)},${(y2 - tangent(i) / 3).toFixed(2)} ${x2},${y2}`;
    }
    return d;
}

/** 曲线、渐变和范围带都在缺失采样处断开。 */
function segments(points, valid, draw) {
    let part = [];
    let path = "";
    for (let i = 0; i <= points.length; i++) {
        if (valid(points[i])) {
            part.push(i);
        } else if (part.length) {
            path += draw(part);
            part = [];
        }
    }
    return path;
}

function bandPath(points, x, y) {
    const hasRange = (p) => p?.min_latency_ms != null && p.max_latency_ms != null;
    const d = segments(points, hasRange, (indices) => {
        const upper = indices.map((i) => [x(i), y(points[i].max_latency_ms)]);
        const lower = indices.map((i) => [x(i), y(points[i].min_latency_ms)]);
        return smoothSegment(upper, true) + smoothSegment(lower.reverse(), true, "L") + "Z";
    });
    return d ? `<path class="band" d="${d}"/>` : "";
}

function barPaths(points, lines, x, y, n) {
    const slot = VIEW_W / n;
    const width = Math.max(0.6, (slot * 0.72) / lines.length);
    let out = "";
    lines.forEach(({ key, cls }, j) => {
        let d = "";
        points.forEach((p, i) => {
            const v = p?.[key];
            if (v == null) return;
            const left = x(i) - (width * lines.length) / 2 + j * width;
            d += `M${left.toFixed(2)},${VIEW_H}V${y(v)}h${width.toFixed(2)}V${VIEW_H}Z`;
        });
        if (d) out += `<path class="bar ${cls}" d="${d}"/>`;
    });
    return out;
}

/**
 * @param {object[]} points
 * @param {{key:string, cls:string}[]} lines
 * @param {(i:number)=>number} x
 * @param {(v:number)=>number} y
 * @param {{latency?:boolean, bars?:boolean}} mode
 */
export function chartPaths(points, lines, x, y, { latency = false, bars = false } = {}) {
    if (bars) return barPaths(points, lines, x, y, points.length);

    let out = latency ? bandPath(points, x, y) : "";
    const single = lines.length === 1;
    for (const { key, cls } of lines) {
        let area = "";
        const d = segments(points, (p) => p?.[key] != null, (indices) => {
            const pts = indices.map((i) => [x(i), y(points[i][key])]);
            const curve = smoothSegment(pts, latency);
            if (!latency && pts.length > 1) {
                area += `${curve}L${pts.at(-1)[0]},${VIEW_H}L${pts[0][0]},${VIEW_H}Z`;
            }
            return curve;
        });
        if (area) {
            const id = `chart-grad-${++gradientUid}`;
            const top = single ? 0.26 : lines.length > 2 ? 0.06 : 0.12;
            out += `<defs><linearGradient id="${id}" x2="0" y2="1">
                <stop class="g-${cls}" stop-opacity="${top}"/>
                <stop class="g-${cls}" offset="100%" stop-opacity="0.01"/>
            </linearGradient></defs><path d="${area}" fill="url(#${id})"/>`;
        }
        out += `<path class="line ${cls}" d="${d}" fill="none" vector-effect="non-scaling-stroke"/>`;
    }
    return out;
}
