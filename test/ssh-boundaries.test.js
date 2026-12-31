// 静态检查模块依赖方向，防止分层被后续改动破坏。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import en from "../web/js/i18n/en.js";
import zh from "../web/js/i18n/zh.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web", "js");

/** 每个文件允许 import 的目标（本目录文件名或共享模块路径）。 */
const RULES = {
    "ssh/protocol.js": [],
    "ssh/policy.js": ["./protocol.js"],
    "ssh/connection.js": ["./protocol.js"],
    "ssh/session.js": ["./connection.js", "./policy.js", "./protocol.js"],
    "ssh/tabName.js": [],
    "ssh/storage.js": ["./tabName.js"],
    "ssh/workspace.js": ["./tabName.js"],
    "ssh/terminal.js": ["@xterm/xterm", "@xterm/addon-fit", "@xterm/xterm/css/xterm.css"],
    "ssh/templates.js": ["../i18n/index.js", "../utils/format.js"],
    "ssh/view.js": ["../i18n/index.js", "./protocol.js", "./templates.js"],
    "ssh/index.js": ["./protocol.js", "./session.js", "./storage.js", "./terminal.js", "./view.js", "./workspace.js"],
    "auth/api.js": [],
    "auth/session.js": ["./api.js"],
    "auth/indicator.js": ["../i18n/index.js", "../utils/format.js"],
};

const source = (file) => fs.readFileSync(path.join(root, file), "utf8");
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
const imports = (code) =>
    [...code.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/gm)].map((m) => m[1]);

test("auth/ 与 ssh/ 的每个文件都有依赖规则", () => {
    const files = ["auth", "ssh"].flatMap((dir) =>
        fs.readdirSync(path.join(root, dir)).map((name) => `${dir}/${name}`),
    );
    assert.deepEqual(files.sort(), Object.keys(RULES).sort());
});

test("依赖只沿声明的方向", () => {
    for (const [file, allowed] of Object.entries(RULES)) {
        for (const target of imports(stripComments(source(file)))) {
            assert.ok(allowed.includes(target), `${file} 不应依赖 ${target}`);
        }
    }
});

test("协议、连接、会话、策略、工作区与认证核心不含 DOM 访问", () => {
    const pureFiles = [
        "ssh/protocol.js",
        "ssh/connection.js",
        "ssh/session.js",
        "ssh/policy.js",
        "ssh/workspace.js",
        "ssh/storage.js",
        "ssh/tabName.js",
        "auth/api.js",
        "auth/session.js",
    ];
    for (const file of pureFiles) {
        const code = stripComments(source(file));
        assert.doesNotMatch(code, /\b(document\.|window\.|querySelector|innerHTML)/, file);
    }
});

test("SSH 面板独立挂载在详情头部与指标网格之间，列表卡片没有入口", () => {
    const html = fs.readFileSync(path.join(root, "..", "index.html"), "utf8");
    const end = html.indexOf("</section>", html.indexOf('<section id="container"'));
    const ssh = html.indexOf('id="ssh-workspace"');
    assert.ok(end < ssh && ssh < html.indexOf('id="detail-panels"'));
    assert.ok(!source("components/card.js").includes("data-ssh-open"));
    assert.ok(source("components/detail.js").includes("data-ssh-open"));
});

test("静态与动态词条在中英文词典中都存在", () => {
    const keys = new Set();
    for (const file of [...Object.keys(RULES), "components/page.js", "components/detail.js"]) {
        for (const match of source(file).matchAll(/\bt\(\s*"([^"]+)"/g)) keys.add(match[1]);
    }
    const codes = `${source("ssh/policy.js")}${source("ssh/session.js")}${source("ssh/view.js")}`;
    const errors = [
        ...codes.matchAll(/(?:set\("\w+", |prompt\(|fail\(|inputError = )"(\w+)"/g),
    ].map((m) => `ssh.err.${m[1]}`);
    const opens = ["auth_failed", "locked", "unavailable", "limit_reached", "unsupported_version", "unsupported_mode", "invalid_request", "unknown"];
    for (const key of [...keys, ...errors, ...opens.map((c) => `ssh.err.${c}`)]) {
        assert.ok(key in zh, `缺少中文词条 ${key}`);
        assert.ok(key in en, `缺少英文词条 ${key}`);
    }
});
