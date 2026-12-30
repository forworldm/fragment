// 模块边界与词条完整性测试（防止 SSH 模块反向耦合网站登录或污染节点数据流）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zh from "../web/js/i18n/zh.js";
import en from "../web/js/i18n/en.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function listJs(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...listJs(full));
        else if (entry.name.endsWith(".js")) out.push(full);
    }
    return out;
}

test("ssh 是独立模块：不 import auth/*、state/store 或页面业务组件", () => {
    const files = listJs(path.join(ROOT, "web/js/ssh"));
    assert.ok(files.length >= 3);
    for (const file of files) {
        const src = fs.readFileSync(file, "utf8");
        assert.doesNotMatch(src, /from\s+["'][^"']*auth\//, file);
        assert.doesNotMatch(src, /from\s+["'][^"']*state\/store/, file);
        assert.doesNotMatch(src, /from\s+["'][^"']*components\//, file);
        assert.doesNotMatch(src, /from\s+["'][^"']*services\/stream/, file);
    }
});

test("SSH 工作区挂载在 Reef #container 之外，仅通过 data-ssh-open 在详情页打开", () => {
    const html = fs.readFileSync(path.join(ROOT, "web/index.html"), "utf8");
    const containerStart = html.indexOf('<section id="container"');
    const containerEnd = html.indexOf("</section>", containerStart);
    const sshIdx = html.indexOf('id="ssh-workspace"');
    assert.ok(containerStart > -1 && sshIdx > containerEnd, "ssh-workspace 必须在 #container 之外");
    assert.ok(html.indexOf('id="auth-indicator"') > -1);

    // 卡片组件中不出现 SSH 入口（SSH 只在详情页打开）
    const cardSrc = fs.readFileSync(path.join(ROOT, "web/js/components/card.js"), "utf8");
    assert.ok(!cardSrc.includes("data-ssh-open"));
    const detailSrc = fs.readFileSync(path.join(ROOT, "web/js/components/detail.js"), "utf8");
    assert.ok(detailSrc.includes("data-ssh-open"));

    // stream.js 本身不包含登录接口调用（登录与节点拉取解耦）
    const streamSrc = fs.readFileSync(path.join(ROOT, "web/js/services/stream.js"), "utf8");
    assert.ok(!streamSrc.includes("/auth/"));
});

test("auth 与 ssh 模块中出现的所有静态 t() 词条在中英文词典中都存在", () => {
    const files = [
        ...listJs(path.join(ROOT, "web/js/ssh")),
        ...listJs(path.join(ROOT, "web/js/auth")),
        path.join(ROOT, "web/js/components/page.js"),
        path.join(ROOT, "web/js/components/detail.js"),
    ];
    for (const file of files) {
        const src = fs.readFileSync(file, "utf8");
        for (const m of src.matchAll(/\bt\(\s*"([^"]+)"/g)) {
            const key = m[1];
            assert.ok(key in zh, `${file}: 缺少中文词条 ${key}`);
            assert.ok(key in en, `${file}: 缺少英文词条 ${key}`);
        }
    }
});
