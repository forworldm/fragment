import test from "node:test";
import assert from "node:assert/strict";
import { formatRate, formatSize } from "../web/js/utils/format.js";

test("formatSize 与 formatRate 按 <10 两位、<100 一位、>=100 无小数格式化", () => {
    assert.equal(formatSize(null), "-");
    assert.equal(formatSize(0), "0 B");
    assert.equal(formatSize(1.234 * 1024), "1.23 KB");
    assert.equal(formatSize(12.34 * 1024), "12.3 KB");
    assert.equal(formatSize(123.4 * 1024), "123 KB");
    assert.equal(formatSize(123.6 * 1024), "124 KB");

    assert.equal(formatRate(null), "-");
    assert.equal(formatRate(5.678 * 1024 * 1024), "5.68 MB/s");
    assert.equal(formatRate(45.67 * 1024 * 1024), "45.7 MB/s");
    assert.equal(formatRate(512.4 * 1024), "512 KB/s");
});
