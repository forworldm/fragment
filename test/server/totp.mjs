// 测试服务器专用：RFC 6238 TOTP（SHA-1 / 30s 步长，默认 6 位，可配置 6–8 位）。
// 仅供本地开发与自动化测试，生产前端绝不接收或保存 TOTP 密钥。
import { createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";

export const DEFAULT_TOTP_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // ASCII "12345678901234567890"

export function base32Decode(input) {
    const clean = input.toUpperCase().replace(/[\s=-]/g, "");
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let bits = 0;
    let value = 0;
    const out = [];
    for (const ch of clean) {
        const idx = alphabet.indexOf(ch);
        if (idx === -1) throw new Error(`Invalid base32 character: ${ch}`);
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            out.push((value >>> bits) & 0xff);
        }
    }
    return Buffer.from(out);
}

export function totpAt(secretBase32, unixMs, { digits = 6, periodSec = 30 } = {}) {
    const counter = Math.floor(unixMs / 1000 / periodSec);
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64BE(BigInt(counter));
    const digest = createHmac("sha1", base32Decode(secretBase32)).update(buf).digest();
    const offset = digest[digest.length - 1] & 0x0f;
    const code =
        ((digest[offset] & 0x7f) << 24) |
        ((digest[offset + 1] & 0xff) << 16) |
        ((digest[offset + 2] & 0xff) << 8) |
        (digest[offset + 3] & 0xff);
    const mod = 10 ** digits;
    return String(code % mod).padStart(digits, "0");
}

export function stepAt(unixMs, periodSec = 30) {
    return Math.floor(unixMs / 1000 / periodSec);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const secret = process.env.TOTP_SECRET || DEFAULT_TOTP_SECRET;
    const now = Date.now();
    console.log(`当前测试 TOTP: ${totpAt(secret, now)}（30 秒有效；密钥仅为测试固定密钥）`);
}
