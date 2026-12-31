// WebSSH 与网站登录 —— 无头浏览器端到端验收测试（Playwright Chromium）。
//
// 运行：npm run test:e2e
//   自动执行：
//     1) Vite 生产构建（dist/）——测试真实打包后的纯静态前端
//     2) 启动不同部署形态的模拟后端（auth=all / auth=web / auth=none、会话保留/不保留）
//     3) Playwright Chromium 完整点击、输入与真实 bash PTY 交互
//   产物：
//     - 截图目录：默认 e2e/artifacts（可用环境变量 E2E_SCREENSHOT_DIR 指定）
//     - JSON 报告：默认 e2e/artifacts/report.json（可用 E2E_REPORT 指定）
//
// 安全与输出约定：日志和 JSON 报告只记录 mode / 是否存在凭据 / 会话 ID 等元信息，
// 不打印 TOTP 或 resume_token 值本身。

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createMockServer } from "../test/server/mock-server.mjs";
import { totpAt, DEFAULT_TOTP_SECRET } from "../test/server/totp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR
    ? path.resolve(process.env.E2E_SCREENSHOT_DIR)
    : path.join(ROOT, "e2e/artifacts");
const REPORT_PATH = process.env.E2E_REPORT
    ? path.resolve(process.env.E2E_REPORT)
    : path.join(SHOT_DIR, "report.json");

fs.mkdirSync(SHOT_DIR, { recursive: true });
for (const f of fs.readdirSync(SHOT_DIR)) {
    if (f.startsWith("failed-") && f.endsWith(".png")) {
        try { fs.unlinkSync(path.join(SHOT_DIR, f)); } catch {}
    }
}
fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function postJson(url, body = {}) {
    const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    const text = await res.text();
    return text ? JSON.parse(text) : {};
}

async function getJson(url) {
    return (await fetch(url)).json();
}

async function freshTotp(base) {
    const data = await postJson(`${base}/__test/next-totp`);
    return String(data.totp); // 始终字符串，保留前导零；用完即弃，不写入报告
}

async function newContextPage(browser, base) {
    const context = await browser.newContext({
        viewport: { width: 1380, height: 960 },
        locale: "zh-CN",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const state = {
        statsWsCount: 0,
        sshWsCount: 0,
        apiRequests: [],
        dialogTypes: [],
        beforeUnloadCount: 0,
        pageErrors: [],
        sshOpensSanitized: [],
    };
    page.on("websocket", (ws) => {
        const pathname = new URL(ws.url()).pathname;
        if (/\/ssh$/.test(pathname)) {
            state.sshWsCount += 1;
            ws.on("framesent", (ev) => {
                if (typeof ev.payload === "string") {
                    try {
                        const o = JSON.parse(ev.payload);
                        state.sshOpensSanitized.push({
                            version: o.version,
                            mode: o.mode,
                            hasTotp: Boolean(o.totp),
                            hasToken: Boolean(o.resume_token),
                            cols: o.cols,
                            rows: o.rows,
                        });
                    } catch {
                        /* 非 JSON */
                    }
                }
            });
        } else if (/\/nodes\/stream$/.test(pathname)) {
            state.statsWsCount += 1;
        }
    });
    page.on("request", (req) => {
        const p = new URL(req.url()).pathname;
        if (p.startsWith("/api/")) state.apiRequests.push(p);
    });
    page.on("dialog", async (d) => {
        if (d.type() === "beforeunload") {
            state.beforeUnloadCount += 1;
            await d.accept().catch(() => {});
            return;
        }
        state.dialogTypes.push(d.type());
        await d.dismiss().catch(() => {});
    });
    page.on("pageerror", (err) => state.pageErrors.push(String(err?.message || err)));

    const activeInput = () =>
        page.locator(".ssh-pane:not([hidden]) [data-totp-input]:visible").first();

    async function phaseIs(phases, timeout = 18000) {
        const list = Array.isArray(phases) ? phases : [phases];
        await page.waitForFunction(
            (expected) => {
                const stage = document.querySelector(".ssh-pane:not([hidden]) .ssh-stage");
                return Boolean(stage && expected.includes(stage.dataset.phase));
            },
            list,
            { timeout },
        );
    }

    async function loginViaPopover(username, password) {
        await page.waitForSelector(".auth__popover:not([hidden]) input[name='password']");
        await page.fill('.auth__popover input[name="username"]', username);
        await page.fill('.auth__popover input[name="password"]', password);
        await page.click('.auth__popover button[type="submit"]');
        await page.waitForFunction(
            () => document.querySelector("#auth-indicator")?.getAttribute("data-state") === "authenticated",
            null,
            { timeout: 12000 },
        );
    }

    async function submitTotp(code) {
        const input = activeInput();
        await input.waitFor({ state: "visible", timeout: 10000 });
        await input.fill(String(code));
        await page
            .locator(".ssh-pane:not([hidden]) [data-totp-form] button[type='submit']")
            .first()
            .click();
    }

    async function submitFreshTotp() {
        const code = await freshTotp(base);
        await submitTotp(code);
        return code;
    }

    async function typeShell(command) {
        await phaseIs("ready");
        await page.locator(".ssh-pane:not([hidden]) .xterm-helper-textarea").first().focus();
        await page.keyboard.type(command);
    }

    async function expectTermText(needle, timeout = 12000) {
        await page.waitForFunction(
            (text) => {
                const pane = document.querySelector(".ssh-pane:not([hidden])");
                const rows = pane?.querySelector(".xterm-rows");
                return Boolean(rows && rows.textContent.includes(text));
            },
            needle,
            { timeout },
        );
    }

    async function goDetailViaCard(id = "sg-edge-01") {
        await page.locator(`a.card[href="#node/${encodeURIComponent(id)}"]`).first().click();
        await page.waitForSelector("[data-ssh-open]", { state: "visible" });
        assert.ok(page.url().includes("#node/"));
    }

    async function shot(name) {
        await page.waitForTimeout(650);
        await page.screenshot({ path: path.join(SHOT_DIR, name) });
    }

    async function runSteps(steps) {
        const results = [];
        for (const [name, fn] of steps) {
            const start = Date.now();
            try {
                await fn();
                results.push({ name, status: "passed", ms: Date.now() - start });
                console.log(`  [PASS] ${name} (${Date.now() - start}ms)`);
            } catch (err) {
                results.push({ name, status: "failed", ms: Date.now() - start, error: String(err?.message || err) });
                console.error(`  [FAIL] ${name}: ${err?.message || err}`);
                await page.screenshot({ path: path.join(SHOT_DIR, `failed-${results.length}.png`), fullPage: true }).catch(() => {});
            }
        }
        return results;
    }

    return {
        context,
        page,
        state,
        loginViaPopover,
        activeInput,
        phaseIs,
        submitTotp,
        submitFreshTotp,
        typeShell,
        expectTermText,
        goDetailViaCard,
        shot,
        runSteps,
    };
}

// ---------------- 场景 A：auth=all ----------------
async function scenarioProtectedAll(browser) {
    const srv = await createMockServer({
        port: 0,
        authMode: "all",
        staticDir: DIST,
        retentionMs: 120000,
    });
    const p = await newContextPage(browser, srv.url);
    const steps = [
        [
            "未登录不弹登录框、列表页无 SSH 入口；直接建立统计 WS 并在 API 401 时正常显示错误",
            async () => {
                await p.page.goto(srv.url);
                await p.page.waitForSelector(".banner", { state: "visible" });
                await p.page.waitForTimeout(450);
                assert.ok(p.state.statsWsCount >= 1, "启动直接建立 /api/v1/nodes/stream 统计 WS");
                assert.equal(await p.page.locator(".auth__popover:not([hidden])").count(), 0);
                assert.equal(await p.page.locator("[data-ssh-open]").count(), 0);
                assert.ok(p.state.apiRequests.includes("/api/v1/nodes/stats"));
                assert.ok(p.state.apiRequests.includes("/api/v1/auth/me"), "右上角指示器并行读取会话状态");
                assert.equal(await p.page.locator(".banner [data-auth-open]").count(), 0, "数据错误不引导登录");
                assert.equal(await p.page.locator(".banner [data-stream-retry]").count(), 1);
                await p.shot("01-protected-overview-error.png");
            },
        ],
        [
            "手动登录（错误密码内联报错，正确密码成功后自动重新请求节点数据）",
            async () => {
                await p.page.click(".auth__trigger");
                await p.page.waitForSelector(".auth__popover:not([hidden])");
                await p.page.fill('.auth__popover input[name="username"]', "admin");
                await p.page.fill('.auth__popover input[name="password"]', "wrong-password");
                await p.page.click('.auth__popover button[type="submit"]');
                await p.page.waitForSelector(".auth__error", { state: "visible" });
                assert.notEqual(await p.page.locator("#auth-indicator").getAttribute("data-state"), "authenticated");
                await p.shot("02-login-popover-error.png");

                await p.loginViaPopover("admin", "example-password");
                await p.page.waitForSelector(".grid > a.card", { state: "visible" });
                await p.page.waitForFunction(() => document.querySelectorAll(".grid > a.card").length === 3);
                assert.equal(await p.page.locator("#auth-indicator").getAttribute("data-state"), "authenticated");

                const cookies = await p.context.cookies();
                assert.ok(cookies.some((c) => c.name === "bling_session" && c.httpOnly));
                assert.ok(!(await p.page.evaluate(() => document.cookie)).includes("bling_session"));

                await p.page.click(".auth__trigger");
                await p.page.waitForSelector(".auth__popover:not([hidden]) .auth__meta");
                await p.shot("03-login-indicator-session.png");
                await p.page.keyboard.press("Escape");
            },
        ],
        [
            "SSH 仅在详情页打开；TOTP 框几何上位于终端视口占位内而非模态弹窗",
            async () => {
                await p.goDetailViaCard("sg-edge-01");
                await p.page.click("[data-ssh-open]");
                await p.activeInput().waitFor({ state: "visible" });
                assert.equal(await p.page.locator("dialog[open], [role='alertdialog']").count(), 0);

                const vp = await p.page.locator(".ssh-pane:not([hidden]) .ssh-viewport").boundingBox();
                const box = await p.activeInput().boundingBox();
                assert.ok(vp && box && box.x >= vp.x && box.y >= vp.y && box.x + box.width <= vp.x + vp.width + 2, "TOTP 输入框嵌入终端视口内");

                const before = p.state.sshWsCount;
                await p.activeInput().fill("");
                await p.page.locator(".ssh-pane:not([hidden]) [data-totp-form] button[type='submit']").click();
                await p.page.waitForSelector(".ssh-pane:not([hidden]) .ssh-placeholder__error");
                assert.equal(p.state.sshWsCount, before, "空验证码内联提示，不开 WS");
                await p.page.locator("#ssh-workspace").scrollIntoViewIfNeeded();
                await p.shot("04-totp-embedded-in-terminal.png");
            },
        ],
        [
            "真实 bash PTY 交互；多标签隔离；复用旧 TOTP 报 auth_failed 且不自动重试",
            async () => {
                const code1 = await p.submitFreshTotp();
                await p.phaseIs("ready");
                await p.typeShell('echo "ALPHA"$((1000+234))\n');
                await p.expectTermText("ALPHA1234");
                const tab1Id = await p.page.locator(".ssh-tab.is-active [data-tab-select]").getAttribute("data-tab-select");

                await p.page.click('[data-ssh-action="new-tab"]');
                await p.page.waitForTimeout(200);
                const sshBefore = p.state.sshWsCount;
                await p.submitTotp(code1); // code1 对应的时间步已用过
                await p.page.waitForSelector(".ssh-pane:not([hidden]) .ssh-placeholder__error", { state: "visible" });
                assert.equal(await p.activeInput().inputValue(), "");
                assert.equal(p.state.sshWsCount, sshBefore + 1, "TOTP 被拒绝后只能发过一次 Open，不自动重试");

                await p.submitFreshTotp();
                await p.phaseIs("ready");
                await p.typeShell('echo "BETA"$((2000+345))\n');
                await p.expectTermText("BETA2345");
                const tab2Id = await p.page.locator(".ssh-tab.is-active [data-tab-select]").getAttribute("data-tab-select");
                assert.notEqual(tab1Id, tab2Id);
                assert.equal(await p.page.locator('[data-role="tabs"] [role="tab"]').count(), 2);

                await p.page.locator(`[data-tab-select="${tab1Id}"]`).click();
                await p.page.waitForTimeout(200);
                assert.ok((await p.page.locator(`[data-pane-for="${tab1Id}"] .xterm-rows`).textContent()).includes("ALPHA1234"));
                assert.ok(!(await p.page.locator(`[data-pane-for="${tab1Id}"] .xterm-rows`).textContent()).includes("BETA2345"));

                await p.page.locator(`[data-tab-select="${tab2Id}"]`).click();
                await p.typeShell('echo "TABTWO_"$((2*21))\n');
                await p.expectTermText("TABTWO_42");
                await p.page.locator("#ssh-workspace").scrollIntoViewIfNeeded();
                await p.shot("05-multi-tabs-ready.png");
            },
        ],
        [
            "网络抖动 1006 断线：自动用 resume_token attach 原会话，不弹 TOTP 不新建",
            async () => {
                const sidBefore = (await p.page.locator(".ssh-pane:not([hidden]) [data-role='sid']").textContent())?.trim();
                await postJson(`${srv.url}/__test/drop-ssh`);
                await p.phaseIs("reconnecting", 10000);
                assert.equal(await p.activeInput().count(), 0);
                await p.phaseIs("ready", 18000);
                const sidAfter = (await p.page.locator(".ssh-pane:not([hidden]) [data-role='sid']").textContent())?.trim();
                assert.equal(sidAfter, sidBefore);

                const st = await getJson(`${srv.url}/__test/state`);
                const lastReady = [...st.openLog].reverse().find((o) => o.result === "ready");
                assert.equal(lastReady.mode, "attach");
                assert.equal(lastReady.hasToken, true);
                assert.equal(lastReady.hasTotp, false);
                assert.ok(
                    p.state.sshOpensSanitized.at(-1).mode === "attach" &&
                        p.state.sshOpensSanitized.at(-1).hasToken === true &&
                        p.state.sshOpensSanitized.at(-1).hasTotp === false,
                );

                await p.typeShell('echo "AFTER_"$((60+12))\n');
                await p.expectTermText("AFTER_72");
            },
        ],
        [
            "误操作关闭标签页不发 user_terminate，保留最近关闭并用新 TOTP 接管同一 session_id",
            async () => {
                const sidShort = (await p.page.locator(".ssh-pane:not([hidden]) [data-role='sid']").textContent())
                    ?.trim()
                    .replace(/^#/, "");
                const st1 = await getJson(`${srv.url}/__test/state`);
                const fullSession = st1.sessions.find((s) => s.id.startsWith(sidShort) && !s.ended);
                assert.ok(fullSession);
                const termBefore = st1.counters.userTerminates;

                                await p.page.locator(".ssh-tab.is-active [data-tab-close]").click();
                await p.page.waitForSelector(".ssh-closed:not([hidden])", { state: "visible" });
                assert.equal(await p.page.locator('[data-role="tabs"] [role="tab"]').count(), 1);
                await p.page.locator("#ssh-workspace").scrollIntoViewIfNeeded();
                await p.shot("06-recently-closed-totp-restore.png");

                await p.page.locator(`[data-restore="${fullSession.id}"]`).click();
                await p.activeInput().waitFor({ state: "visible" });
                assert.equal(
                    await p.page.locator(".ssh-pane:not([hidden]) [data-pane-action='totp-attach'][aria-pressed='true']").count(),
                    1,
                );
                await p.submitFreshTotp();
                await p.phaseIs("ready");
                const sidRestored = (await p.page.locator(".ssh-pane:not([hidden]) [data-role='sid']").textContent())?.trim();
                assert.equal(sidRestored, `#${sidShort}`);

                const st2 = await getJson(`${srv.url}/__test/state`);
                assert.equal(st2.counters.userTerminates, termBefore);
                assert.ok(!st2.userTerminateIds.includes(fullSession.id));
                const lastOpen = st2.openLog.at(-1);
                assert.equal(lastOpen.mode, "attach");
                assert.equal(lastOpen.hasTotp, true);
                assert.equal(lastOpen.hasToken, false);
                assert.equal(lastOpen.sessionId, fullSession.id);

                await p.typeShell('echo "BACK_OK_"$((6*9))\n');
                await p.expectTermText("BACK_OK_54");
            },
        ],
        [
            "暗色主题下 SSH 终端与面板视觉一致",
            async () => {
                await p.page.click("#theme-toggle");
                await p.page.waitForTimeout(400);
                assert.equal(await p.page.evaluate(() => document.documentElement.dataset.theme), "dark");
                await p.page.locator("#ssh-workspace").scrollIntoViewIfNeeded();
                await p.shot("07-dark-theme-terminal.png");
                await p.page.click("#theme-toggle");
                await p.page.waitForTimeout(300);
            },
        ],
        [
            "503 存储不可用不算退出成功；退出关闭 SSH WS 并清令牌；重登后用 TOTP 接管",
            async () => {
                await postJson(`${srv.url}/__test/auth-storage`, { down: true });
                await p.page.click(".auth__trigger");
                await p.page.waitForSelector('[data-auth-act="logout"]', { state: "visible" });
                await p.page.click('[data-auth-act="logout"]');
                await p.page.waitForSelector(".auth__error", { state: "visible" });
                assert.equal(await p.page.locator("#auth-indicator").getAttribute("data-state"), "authenticated");
                await postJson(`${srv.url}/__test/auth-storage`, { down: false });
                await p.page.keyboard.press("Escape");

                const stBefore = await getJson(`${srv.url}/__test/state`);
                await p.page.click(".auth__trigger");
                await p.page.click('[data-auth-act="logout"]');
                await p.page.waitForFunction(() =>
                    document.querySelector("#auth-indicator")?.getAttribute("data-state") === "anonymous",
                );
                await sleep(350);
                const stAfter = await getJson(`${srv.url}/__test/state`);
                assert.equal(stAfter.onlineWebSessions, 0);
                assert.equal(stAfter.counters.userTerminates, stBefore.counters.userTerminates);
                assert.ok(stAfter.sessions.some((s) => !s.ended && !s.attached));

                await p.page.keyboard.press("Escape");
                await p.phaseIs("disconnected");
                assert.equal(await p.page.locator(".ssh-pane:not([hidden]) [data-pane-action='retry']").count(), 0, "退出后令牌已清除");
                assert.equal(await p.page.locator(".auth__popover:not([hidden])").count(), 0);
                await p.page.click(".auth__trigger");
                await p.loginViaPopover("admin", "example-password");
                await sleep(300);
                await p.phaseIs("disconnected"); // 登录成功不会自动抢连
                await p.page.click(".ssh-pane:not([hidden]) [data-pane-action='totp-attach']");
                await p.submitFreshTotp();
                await p.phaseIs("ready", 18000);
                await p.typeShell('echo "RELOGIN_"$((9*9))\n');
                await p.expectTermText("RELOGIN_81");
            },
        ],
        [
            "显式点击“结束会话”二次确认后发送 user_terminate 结束远端终端且不可接管",
            async () => {
                await p.page.waitForSelector(".ssh-pane:not([hidden]) [data-pane-action='terminate']", { state: "visible" });
                const stBefore = await getJson(`${srv.url}/__test/state`);
                await p.page.click(".ssh-pane:not([hidden]) [data-pane-action='terminate']");
                await p.page.waitForSelector(".ssh-pane:not([hidden]) [data-pane-action='terminate'].is-confirm");
                await p.page.click(".ssh-pane:not([hidden]) [data-pane-action='terminate']");
                await p.page.waitForSelector(".ssh-pane:not([hidden]) [data-kind='ended']", { state: "visible" });
                await sleep(200);
                const stAfter = await getJson(`${srv.url}/__test/state`);
                assert.ok(stAfter.counters.userTerminates > stBefore.counters.userTerminates, "明确结束发送 user_terminate");
            },
        ],
        [
            "全程无 alert/prompt/confirm 弹窗且无页面未捕获异常",
            async () => {
                assert.deepEqual(p.state.dialogTypes, []);
                assert.deepEqual(p.state.pageErrors, []);
            },
        ],
    ];
    try {
        const results = await p.runSteps(steps);
        return { scenario: "auth=all（保护只读 API 与 WebSSH）", results };
    } finally {
        await p.context.close();
        await srv.close();
    }
}

// ---------------- 场景 B：auth=web（节点公开，仅 WebSSH 需网站登录） ----------------
async function scenarioWebOnly(browser) {
    const srv = await createMockServer({
        port: 0,
        authMode: "web",
        staticDir: DIST,
        retentionMs: 120000,
    });
    const p = await newContextPage(browser, srv.url);
    try {
        const results = await p.runSteps([
            [
                "公开节点匿名直拉正常显示；开 WebSSH 直接连后端，匿名握手失败只报连接失败，用户主动登录后重试",
                async () => {
                    await p.page.goto(srv.url);
                    await p.page.waitForFunction(() => document.querySelectorAll(".grid > a.card").length === 3);
                    assert.notEqual(await p.page.locator("#auth-indicator").getAttribute("data-state"), "authenticated");
                    assert.equal(await p.page.locator(".banner").count(), 0, "只读节点接口公开，不应报节点错误");
                    assert.equal(await p.page.locator(".auth__popover:not([hidden])").count(), 0);
                    assert.equal(await p.page.locator("[data-ssh-open]").count(), 0);

                    await p.goDetailViaCard("sg-edge-01");
                    await p.page.click("[data-ssh-open]");
                    await p.submitFreshTotp();
                    await p.page.waitForSelector(".ssh-pane:not([hidden]) .ssh-placeholder__error", {
                        state: "visible",
                        timeout: 15000,
                    });
                    assert.equal(await p.page.locator(".auth__popover:not([hidden])").count(), 0, "握手失败不弹登录");
                    assert.ok(await p.page.locator(".hero h1").isVisible());
                    await p.page.locator("#ssh-workspace").scrollIntoViewIfNeeded();
                    await p.shot("08-web-mode-ssh-handshake-failed.png");

                    await p.page.click(".auth__trigger");
                    await p.loginViaPopover("admin", "example-password");
                    await p.submitFreshTotp();
                    await p.phaseIs("ready");
                    await p.typeShell('echo "WEBMODE_"$((5*5))\n');
                    await p.expectTermText("WEBMODE_25");
                    assert.deepEqual(p.state.pageErrors, []);
                    assert.deepEqual(p.state.dialogTypes, []);
                },
            ],
        ]);
        return { scenario: "auth=web（只读节点公开，WebSSH 保护）", results };
    } finally {
        await p.context.close();
        await srv.close();
    }
}

// ---------------- 场景 C：auth=none（未启用网站认证，/auth/* 403 空响应体） ----------------
async function scenarioAuthDisabled(browser) {
    const srv = await createMockServer({
        port: 0,
        authMode: "none",
        staticDir: DIST,
        retentionMs: 120000,
    });
    const p = await newContextPage(browser, srv.url);
    try {
        const results = await p.runSteps([
            [
                "/auth/me 403 空体显示访客不误判为未登录；节点公开，SSH 仅凭节点 TOTP 成功",
                async () => {
                    await p.page.goto(srv.url);
                    await p.page.waitForFunction(() => document.querySelectorAll(".grid > a.card").length === 3);
                    await p.page.waitForFunction(() =>
                        document.querySelector("#auth-indicator")?.getAttribute("data-state") === "disabled",
                    );
                    assert.equal(await p.page.locator(".banner").count(), 0);

                    await p.goDetailViaCard("sg-edge-01");
                    await p.page.click("[data-ssh-open]");
                    await p.submitFreshTotp();
                    await p.phaseIs("ready");
                    await p.typeShell('echo "NOLOGIN_"$((11*11))\n');
                    await p.expectTermText("NOLOGIN_121");
                                        assert.deepEqual(p.state.pageErrors, []);
                    await p.page.locator("#ssh-workspace").scrollIntoViewIfNeeded();
                    await p.shot("09-auth-none-totp-only.png");
                },
            ],
        ]);
        return { scenario: "auth=none（未启用网站认证）", results };
    } finally {
        await p.context.close();
        await srv.close();
    }
}

// ---------------- 场景 E：按需加载、恢复提示、限额与窄屏 ----------------
async function scenarioUx(browser) {
    const srv = await createMockServer({ port: 0, authMode: "none", staticDir: DIST, retentionMs: 120000 });
    const p = await newContextPage(browser, srv.url);
    const scripts = [];
    p.page.on("request", (req) => scripts.push(new URL(req.url()).pathname));
    const loadedXterm = () => scripts.some((path) => /\/assets\/xterm-.*\.js$/.test(path));
    try {
        const results = await p.runSteps([
            [
                "首屏与详情页不下载 xterm、不建 SSH WS；点击后才加载且仍不建连接",
                async () => {
                    await p.page.goto(srv.url);
                    await p.goDetailViaCard("sg-edge-01");
                    assert.equal(loadedXterm(), false);
                    assert.ok(await p.page.locator("#ssh-workspace").isHidden());
                    await p.page.click("[data-ssh-open]");
                    await p.page.waitForSelector(".ssh-pane:not([hidden]) [data-totp-form] button:not([disabled])");
                    assert.equal(loadedXterm(), true);
                    assert.equal(p.state.sshWsCount, 0);
                },
            ],
            [
                "重命名随会话恢复，OSC 标题仅实时显示；刷新后由用户选择接管",
                async () => {
                    await p.submitFreshTotp();
                    await p.typeShell('echo "PERSIST_"$((8*8))\n');
                    await p.expectTermText("PERSIST_64");
                    const label = p.page.locator(".ssh-tab.is-active .ssh-tab__label");
                    const editor = p.page.locator(".ssh-tab__edit:visible");
                    const title = p.page.locator(".ssh-pane:not([hidden]) .ssh-status__title");
                    await label.dblclick();
                    await editor.fill("日志监控");
                    const { sessions } = await getJson(`${srv.url}/__test/state`);
                    const osc = "remote-only:/var/log/service";
                    await postJson(`${srv.url}/__test/inject-output`, {
                        sessionId: sessions[0].id,
                        text: `\x1b]2;${osc}\x07`,
                    });
                    await title.filter({ hasText: osc }).waitFor();
                    assert.equal(await editor.inputValue(), "日志监控");
                    await editor.press("Enter");
                    assert.equal(await label.innerText(), "日志监控");
                    await label.dblclick();
                    await editor.fill("日志监控归档");
                    await p.page.click("[data-tab-close]");
                    await p.page.waitForSelector(".ssh-closed__chip");
                    const stored = await p.page.evaluate(() => localStorage.getItem("status-ssh-recovery"));
                    assert.ok(stored && !/token|totp/i.test(stored));
                    assert.ok(stored.includes("日志监控归档") && !stored.includes(osc));
                    await p.page.click("[data-restore]");
                    await p.page.waitForSelector("[data-totp-form] button:not([disabled])");
                    await p.submitFreshTotp();
                    await p.phaseIs("ready");
                    const before = p.state.sshWsCount;
                    const beforeUnload = p.state.beforeUnloadCount;
                    await p.page.reload();
                    assert.ok(p.state.beforeUnloadCount > beforeUnload, "活跃会话下刷新/关闭应触发 beforeunload 提示");
                    await p.page.waitForSelector("#ssh-workspace.is-collapsed", { state: "visible" });
                    assert.equal(p.state.sshWsCount, before);
                    await p.page.click('[data-ssh-action="toggle-collapse"]');
                    const chip = p.page.locator(".ssh-closed__chip");
                    assert.match(await chip.innerText(), /日志监控归档/);
                    assert.match(await chip.getAttribute("title"), /关闭时间/);
                    await p.page.click("[data-restore]");
                    await p.page.waitForSelector(".ssh-pane:not([hidden]) [data-totp-form] button:not([disabled])");
                    assert.equal(await label.innerText(), "日志监控归档");
                    assert.equal(await title.textContent(), "");
                    assert.equal(p.state.sshWsCount, before);
                    await p.submitFreshTotp();
                    await p.phaseIs("ready");
                    await p.expectTermText("PERSIST_64");
                },
            ],
            [
                "收起与切换节点后连接保持，输出继续消费",
                async () => {
                    await p.typeShell('sleep 1; echo "LATER_"$((7*7))\n');
                    await p.page.click('[data-ssh-action="toggle-collapse"]');
                    await p.page.evaluate(() => (location.hash = ""));
                    await sleep(1600);
                    await p.page.evaluate(() => (location.hash = "node/sg-edge-01"));
                    await p.page.waitForSelector("[data-ssh-action='toggle-collapse']", { state: "visible" });
                    await p.page.click('[data-ssh-action="toggle-collapse"]');
                    await p.expectTermText("LATER_49");
                    await p.phaseIs("ready");
                },
            ],
            [
                "语言切换保留终端内容；390px 窄屏无横向溢出；8 标签上限给出提示",
                async () => {
                    await p.page.click("#lang-toggle");
                    await p.expectTermText("LATER_49");
                    await p.page.setViewportSize({ width: 390, height: 800 });
                    await sleep(300);
                    const overflow = await p.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
                    assert.ok(overflow <= 1, `horizontal overflow ${overflow}px`);
                    const clipped = await p.page.evaluate(() => {
                        const host = document.querySelector(".ssh-pane:not([hidden]) .ssh-xterm-host").getBoundingClientRect();
                        const screen = document.querySelector(".ssh-pane:not([hidden]) .xterm-screen").getBoundingClientRect();
                        return screen.right > host.right + 0.5 || screen.bottom > host.bottom + 0.5;
                    });
                    assert.equal(clipped, false, "终端字符网格不得超出容器");
                    await p.page.locator("#ssh-workspace").scrollIntoViewIfNeeded();
                    await p.shot("10-narrow-en.png");
                    for (let i = 0; i < 8; i += 1) await p.page.click('.ssh-head__actions [data-ssh-action="new-tab"]');
                    assert.equal(await p.page.locator('[data-role="tabs"] [role="tab"]').count(), 8);
                    assert.ok(await p.page.locator('[data-role="limit"]').isVisible());
                    assert.deepEqual(p.state.pageErrors, []);
                },
            ],
        ]);
        return { scenario: "交互与恢复", results };
    } finally {
        await p.context.close();
        await srv.close();
    }
}

// ---------------- 场景 D：不保留断开会话（retentionMs=0） ----------------
async function scenarioNonRetain(browser) {
    const srv = await createMockServer({
        port: 0,
        authMode: "none",
        staticDir: DIST,
        retentionMs: 0,
    });
    const p = await newContextPage(browser, srv.url);
    try {
        const results = await p.runSteps([
            [
                "断开后会话不被保留：token attach auth_failed 时不自动新建空白，提供 TOTP 接管/新建选择",
                async () => {
                    await p.page.goto(srv.url);
                    await p.goDetailViaCard("sg-edge-01");
                    await p.page.click("[data-ssh-open]");
                    await p.submitFreshTotp();
                    await p.phaseIs("ready");
                    await p.page.waitForFunction(() =>
                        document.querySelector(".ssh-pane:not([hidden]) .xterm-rows")?.textContent.includes("$"),
                    );
                    const stBefore = await getJson(`${srv.url}/__test/state`);
                    const logLen = stBefore.openLog.length;

                    await postJson(`${srv.url}/__test/drop-ssh`);
                    await p.page.waitForSelector(".ssh-pane:not([hidden]) .ssh-placeholder__error", { timeout: 20000 });
                    await p.phaseIs("totp");
                    const errText = await p.page.locator(".ssh-pane:not([hidden]) .ssh-placeholder__error").textContent();
                    assert.ok(errText && errText.length > 0);
                    assert.ok(
                        (await p.page.locator(".ssh-pane:not([hidden]) [data-pane-action='totp-attach']").count()) === 1 &&
                            (await p.page.locator(".ssh-pane:not([hidden]) [data-pane-action='totp-new']").count()) === 1,
                    );

                    const stAfter = await getJson(`${srv.url}/__test/state`);
                    const newLogs = stAfter.openLog.slice(logLen);
                    assert.ok(newLogs.length >= 1, "至少尝试了 token attach");
                    assert.ok(newLogs.every((o) => o.mode === "attach"), "令牌失败时绝不自动以 new 新建空白替代");
                    assert.ok(newLogs.every((o) => o.result === "auth_failed"));

                    // 用户明确选择“新建终端”并输入新 TOTP
                    await p.page.click(".ssh-pane:not([hidden]) [data-pane-action='totp-new']");
                    await p.submitFreshTotp();
                    await p.phaseIs("ready");
                    await p.typeShell('echo "FRESH_"$((3*3))\n');
                    await p.expectTermText("FRESH_9");
                    assert.deepEqual(p.state.pageErrors, []);
                    assert.deepEqual(p.state.dialogTypes, []);
                },
            ],
        ]);
        return { scenario: "retention=0（不保留断开会话）", results };
    } finally {
        await p.context.close();
        await srv.close();
    }
}

async function main() {
    const startAll = Date.now();
    if (process.env.E2E_SKIP_BUILD !== "1") {
        console.log("[e2e] 构建前端生产产物 dist/ ...");
        execFileSync(
            process.execPath,
            [path.join(ROOT, "node_modules/vite/bin/vite.js"), "build"],
            { cwd: ROOT, stdio: "inherit" },
        );
    }

    const browser = await chromium.launch({ headless: true });
    const browserVersion = browser.version();
    console.log(`[e2e] Chromium ${browserVersion} 已启动，截图目录 ${SHOT_DIR}`);

    const suites = [];
    const runOne = async (fn) => {
        try {
            return await fn(browser);
        } catch (err) {
            return {
                scenario: fn.name,
                results: [{ name: "场景初始化", status: "failed", ms: 0, error: String(err?.stack || err) }],
            };
        }
    };

    try {
        suites.push(await runOne(scenarioProtectedAll));
        suites.push(await runOne(scenarioWebOnly));
        suites.push(await runOne(scenarioAuthDisabled));
        suites.push(await runOne(scenarioNonRetain));
        suites.push(await runOne(scenarioUx));
    } finally {
        await browser.close();
    }

    const flat = suites.flatMap((s) => s.results);
    const passed = flat.filter((r) => r.status === "passed").length;
    const failed = flat.length - passed;
    const report = {
        ok: failed === 0,
        generatedAt: new Date().toISOString(),
        durationMs: Date.now() - startAll,
        browser: `Chromium ${browserVersion}`,
        screenshotDir: SHOT_DIR,
        summary: { total: flat.length, passed, failed },
        suites,
    };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(`\n[e2e] 结果: ${passed}/${flat.length} 通过，${failed} 失败。报告: ${REPORT_PATH}`);
    if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
