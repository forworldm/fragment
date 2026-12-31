// 待连接的标签与持久化恢复记录共用名称规则，按 Unicode 码点截断。
export function normalizeTabName(value) {
    if (typeof value !== "string") return "";
    const text = value.replace(/[\p{Cc}\p{Bidi_Control}]/gu, "").trim();
    return Array.from(text).slice(0, 32).join("").trimEnd();
}
