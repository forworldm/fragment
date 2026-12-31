/** Login and WebSSH in the built site, against the scripted remote in support/remote.ts. */
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'
import type { AuthMode } from './support/remote'
// @ts-expect-error The shared fixture is a plain module.
import { start } from './server.mjs'

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] })
const problems: string[] = []
async function until(check: () => unknown, label = String(check)) {
  for (let i = 0; i < 160; i++) {
    if (await check()) return
    await new Promise((done) => setTimeout(done, 50))
  }
  assert.fail('Timeout: ' + label)
}
async function visit(mode: AuthMode, hash = '#/detail/a%2Fb', width = 1440, config = {}) {
  const server = await start({ mode })
  server.config = { boot_screen: 'off', ...config }
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'zh-CN' })
  const page = await context.newPage()
  page.setDefaultTimeout(8500)
  page.on('pageerror', (e) => problems.push(e.message))
  await page.goto(server.url + hash)
  return {
    page,
    server,
    remote: server.remote,
    async close() {
      assert.deepEqual(server.invalid, [])
      await context.close()
      server.stop()
    },
  }
}
const pane = (p: Page) => p.locator('.tty-pane:visible')
const text = (p: Page) => pane(p).locator('.xterm-rows').innerText()
const status = (p: Page) => pane(p).getByRole('status').innerText()
const shows = (p: Page, value: string) => until(async () => (await text(p)).includes(value), `screen: ${value}`)
const phase = (p: Page, value: string) =>
  pane(p)
    .and(p.locator(`[data-phase="${value}"]`))
    .waitFor()
async function login(p: Page, password = 'example-password') {
  if ((await p.getAttribute('#accessBtn', 'aria-expanded')) !== 'true') await p.click('#accessBtn')
  await p.fill('.ac [name="username"]', 'admin')
  await p.fill('.ac [name="password"]', password)
  await p.click('.ac [type="submit"]')
}
const signed = (p: Page) => p.getByRole('button', { name: '网站登录状态：admin' }).waitFor()
async function dial(p: Page, code: string) {
  await pane(p).locator('[data-totp-input]').fill(code)
  await p.keyboard.press('Enter')
  await phase(p, 'ready')
}
async function run(p: Page, command: string) {
  await pane(p).locator('.xterm').click()
  await p.keyboard.type(command)
  await p.keyboard.press('Enter')
}
async function fits(p: Page) {
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(over <= 0, `Horizontal overflow ${over}px`)
}

try {
  {
    const { page: p, remote, close } = await visit('web')
    await p.waitForSelector('#homeCanvas')
    assert.equal(await p.locator('.ac, #tty').count(), 0, 'Nothing opens by itself')
    const loads = async () =>
      p.evaluate(() => performance.getEntriesByType('resource').filter((r) => /xterm/.test(r.name)).length)
    assert.equal(await loads(), 0, 'The emulator is not part of the first load')
    await p.click('#detTerminal')
    await pane(p).locator('[data-totp-input]').fill(remote.issueCode())
    await p.keyboard.press('Enter')
    assert.match(await pane(p).getByRole('alert').innerText(), /若站点要求登录/)
    assert.equal(await p.locator('.ac').count(), 0)
    assert.ok((await loads()) > 0)

    const gaze = () => p.getAttribute('.ac-face', 'data-gaze')
    await p.click('#accessBtn')
    assert.equal(await gaze(), 'open')
    assert.equal(await p.evaluate(() => (document.activeElement as HTMLInputElement).name), 'username')
    await p.focus('.ac [name="password"]')
    assert.equal(await gaze(), 'closed')
    await p.click('.ac-eye')
    assert.equal(await gaze(), 'open')
    assert.equal(await p.getAttribute('.ac [name="password"]', 'type'), 'text')
    await p.keyboard.press('Escape')
    assert.equal(await p.locator('.ac').count(), 0)
    assert.equal(await p.evaluate(() => document.activeElement!.id), 'accessBtn')
    await login(p, 'wrong')
    assert.equal(await p.locator('.ac').getByRole('alert').innerText(), '用户名或密码错误')
    assert.equal(await p.inputValue('.ac [name="password"]'), '')
    await login(p)
    await signed(p)
    assert.equal(await p.locator('.ac').count(), 0)
    await p.click('#accessBtn')
    assert.match(await p.locator('.ac').innerText(), /观测员工牌[\s\S]*空闲到期[\s\S]*还剩[\s\S]*无固定期限/)
    await p.mouse.click(20, 400)
    assert.equal(await p.locator('.ac').count(), 0)
    await close()
    console.log('R01: quiet entry, lazy emulator, login panel, gaze, focus, errors and badge passed')
  }
  {
    const { page: p, server, remote, close } = await visit('web')
    await login(p)
    await signed(p)
    // The scene draws at a reduced cadence when motion is off; DOM presence is not pixel readiness.
    await p.waitForFunction(() => {
      const c = document.querySelector<HTMLCanvasElement>('#homeCanvas')
      return c && c.getContext('2d')!.getImageData(Math.floor(c.width * 0.33), Math.floor(c.height * 0.35), 1, 1).data[3] > 0
    })
    const canvas = (await p.locator('#homeCanvas').boundingBox())!
    // The right monitor of the study: 1600 x 760 world units, shifted by 40.
    await p.locator('#homeCanvas').click({ position: { x: canvas.width * 0.33, y: canvas.width * 0.166 } })
    await pane(p).waitFor()
    const [spec, dock, row] = await Promise.all(
      ['#detSpec', '#tty', '.home-row'].map((s) => p.locator(s).boundingBox()),
    )
    assert.ok(spec!.y < dock!.y && dock!.y < row!.y, 'The terminal sits right below the node head')
    await dial(p, remote.issueCode())
    await run(p, 'echo first-tab')
    await run(p, 'title my-shell')
    await shows(p, 'first-tab')
    await until(async () => (await pane(p).locator('.tty-title').innerText()) === 'my-shell')

    const tabs = p.locator('[role="tab"]'),
      editor = p.getByLabel(/重命名终端标签/)
    await tabs.first().dblclick()
    await editor.fill('不要')
    await editor.press('Escape')
    assert.equal(await tabs.first().innerText(), '终端 1')
    await tabs.first().press('F2')
    await editor.fill('部署机')
    await editor.press('Enter')
    assert.equal(await tabs.first().innerText(), '部署机')

    await p.getByRole('button', { name: '+ 新终端' }).click()
    await dial(p, remote.issueCode())
    await run(p, 'echo second-tab')
    await shows(p, 'second-tab')
    assert.ok(!(await text(p)).includes('first-tab'))
    await tabs.nth(1).press('ArrowLeft')
    await shows(p, 'first-tab')
    assert.equal(await p.evaluate(() => (document.activeElement as HTMLElement).innerText), '部署机')

    const rows = async () => {
      await run(p, 'clear')
      await run(p, 'size')
      await until(async () => /^\d+ \d+$/m.test(await text(p)))
      return Number((await text(p)).match(/^(\d+) \d+$/m)![1])
    }
    const small = await rows()
    await p.getByRole('button', { name: '铺满窗口' }).click()
    await until(async () => (await p.locator('.tty-glass:visible').boundingBox())!.height > 700)
    await p.waitForTimeout(200)
    assert.ok((await rows()) > small, 'The remote learns the new size')
    await p.locator('#tty').screenshot({ path: 'test/out/terminal-wide.png' })
    await p.getByRole('button', { name: '还原' }).click()
    await run(p, 'echo first-tab')

    remote.drop()
    await until(async () => /自动重连/.test(await status(p)))
    await pane(p).locator('.tty-signal').waitFor()
    assert.match(await pane(p).locator('.tty-signal').innerText(), /重连余 [0-8]\/8/)
    await phase(p, 'ready')
    await run(p, 'echo after-drop')
    await shows(p, 'after-drop')
    await shows(p, 'first-tab')
    await until(() => remote.opens.length === 4)
    assert.ok(remote.opens.slice(-2).every((o: any) => o.resume_token && !o.totp))

    await p.click('#nav [data-p="traffic"]')
    await p.waitForSelector('#pg-traffic')
    assert.match(await p.innerText('#ttyBtn'), /终端 2/)
    assert.match((await p.getAttribute('#ttyBtn', 'title'))!, /^Tokyo 01 ·/)
    await p.evaluate(() => (location.hash = '#/detail/a%252Fb'))
    await p.getByText('Osaka 02').first().waitFor()
    await p.click('#detTerminal')
    assert.match(await p.innerText('#tty'), /其他节点还有 2 个标签页保持中/)
    await p.locator('.tty-note a').click()
    await shows(p, 'after-drop')

    // The node leaves the list. Its terminal does not.
    const servers = server.frame.servers
    server.frame.servers = servers.slice(1)
    server.send()
    await p.getByText('未找到节点').waitFor()
    await shows(p, 'after-drop')
    await run(p, 'echo without-node')
    await shows(p, 'without-node')
    server.frame.servers = servers
    server.send()
    await p.waitForSelector('#homeCanvas')
    await shows(p, 'without-node')
    assert.equal(remote.opens.length, 4, 'Navigation never redials')

    let warned = false
    p.once('dialog', (d) => {
      warned = d.type() === 'beforeunload'
      void d.accept()
    })
    await p.reload()
    assert.ok(warned)
    const kept = await p.evaluate(() => JSON.stringify(localStorage))
    assert.ok(kept.includes('部署机'))
    assert.doesNotMatch(kept, /token|totp|first-tab|my-shell|password/i)
    await p.getByRole('button', { name: '展开终端' }).click()
    await p.getByRole('button', { name: /部署机 .*TOTP 恢复/ }).click()
    await dial(p, remote.issueCode())
    await shows(p, 'without-node')
    assert.match(await status(p), /已接管并恢复/)
    await close()
    console.log('R02: monitor entry, tabs, rename, resize, reconnect, routes, missing node and recovery passed')
  }
  {
    const { page: p, remote, close } = await visit('web')
    await login(p)
    await signed(p)
    await p.click('#detTerminal')
    await dial(p, remote.issueCode())
    await run(p, 'echo keep-me')
    await shows(p, 'keep-me')
    for (const session of remote.sessions.values()) session.token = '0'.repeat(64)
    remote.drop()
    assert.match(await pane(p).getByRole('alert').innerText(), /恢复令牌已失效/)
    await dial(p, remote.issueCode())
    assert.equal(remote.opens.at(-1).mode, 'attach')
    await shows(p, 'keep-me')

    const button = (name: string) => pane(p).getByRole('button', { name, exact: true })
    await button('结束会话').click()
    assert.equal(remote.counters.terminates, 0)
    await button('确认结束远端终端？').click()
    await phase(p, 'ended')
    await until(() => remote.counters.terminates === 1)
    await button('新建终端（输入新 TOTP）').click()
    await dial(p, remote.issueCode())
    await run(p, 'exit')
    await phase(p, 'ended')
    assert.match(await pane(p).innerText(), /远端 Shell 已退出/)
    const more = p.getByRole('button', { name: '+ 新终端' })
    for (let i = 0; i < 8; i++) await more.click()
    assert.match(await p.innerText('#tty'), /标签数量已满（8）/)
    assert.equal(await p.locator('[role="tab"]').count(), 8)

    await dial(p, remote.issueCode())
    await p.click('#accessBtn')
    await p.getByRole('button', { name: '退出当前会话' }).click()
    await until(async () => /网站已退出登录/.test(await status(p)))
    await p.getByRole('button', { name: '网站登录状态：未登录' }).waitFor()
    await p.keyboard.press('Escape')
    await button('TOTP 接管').waitFor()
    assert.equal(await button('重连').count(), 0, 'The token is gone')
    await close()
    console.log('R03: rotated token, terminate, exit, tab limit and sign-out passed')
  }
  {
    const { page: p, remote, close } = await visit('web')
    await login(p)
    await signed(p)
    await p.click('#detTerminal')
    await dial(p, remote.issueCode())
    await run(p, 'echo survives')
    await shows(p, 'survives')
    remote.expire()
    remote.drop()
    await phase(p, 'disconnected')
    assert.match(await status(p), /自动重连已暂停/)
    const opens = remote.opens.length
    await p.waitForTimeout(1500)
    assert.equal(remote.opens.length, opens)
    assert.equal(await p.locator('.ac').count(), 0)
    await login(p)
    await phase(p, 'ready')
    await shows(p, 'survives')
    assert.equal(remote.opens.length, opens + 1)
    assert.ok(remote.opens.at(-1).resume_token)
    await p.click('#accessBtn')
    await p.getByRole('button', { name: '退出全部会话' }).click()
    await p.getByRole('button', { name: '确认退出全部会话？' }).click()
    await p.getByRole('button', { name: '网站登录状态：未登录' }).waitFor()
    await close()
    console.log('R04: an expired login pauses recovery, signing in resumes it, sign-out everywhere passed')
  }
  {
    const { page: p, remote, close } = await visit('all', '#/')
    await p.getByText('未授权（401）').waitFor()
    assert.match(await p.innerText('#live'), /需要登录/)
    assert.equal(await p.locator('.ac').count(), 0)
    await login(p)
    await p.waitForSelector('.nc')
    await p.waitForSelector('text=实时连接')
    await p.locator('.nc').first().click()
    await p.waitForSelector('#detCharts canvas')
    assert.equal(await p.getByText('登录后可查看历史记录').count(), 0)
    await p.click('#detTerminal')
    await dial(p, remote.issueCode())
    await run(p, 'echo private')
    await shows(p, 'private')
    await p.click('#accessBtn')
    await p.getByRole('button', { name: '退出当前会话' }).click()
    await p.getByText('未授权（401）').waitFor()
    assert.equal(await p.locator('#pg-detail, #homeCanvas').count(), 0, 'Fetched data is dropped')
    assert.match(await status(p), /网站已退出登录/)
    await p.click('#nav [data-p="dashboard"]')
    assert.equal(await p.locator('.nc').count(), 0)
    await close()
    console.log('R05: protected node data stays quiet, loads after login and is cleared on sign-out')
  }
  {
    const { page: p, remote, close } = await visit('none')
    await p.click('#accessBtn')
    await p.getByText('当前部署未启用网站登录').first().waitFor()
    await p.keyboard.press('Escape')
    await p.click('#detTerminal')
    await pane(p).locator('[data-totp-input]').fill('000')
    await p.keyboard.press('Enter')
    assert.match(await pane(p).getByRole('alert').innerText(), /验证码未通过/)
    await dial(p, remote.issueCode())
    await close()
    for (const config of [{}, { ui_skin: 'classic' }])
      for (const width of [360, 390, 700, 900, 1000, 1100, 1280]) {
        const v = await visit('web', undefined, width, config)
        await login(v.page)
        await signed(v.page)
        await v.page.click('#detTerminal')
        await dial(v.page, v.remote.issueCode())
        if (width <= 480) {
          await v.page.getByRole('button', { name: '辅助按键', exact: true }).click()
          await v.page.getByRole('button', { name: '铺满窗口', exact: true }).click()
          const ribbon = await v.page.locator('.tty-keys').evaluate((e) => ({
            rows: new Set([...e.querySelectorAll('button')].map((b) => b.getBoundingClientRect().top)).size,
            height: e.getBoundingClientRect().height,
            scrollable: e.scrollWidth > e.clientWidth,
          }))
          assert.equal(ribbon.rows, 1)
          assert.ok(ribbon.height <= 64 && ribbon.scrollable, 'narrow keys stay on one scrollable row')
          assert.equal(await v.page.getByRole('button', { name: '收起终端', exact: true }).count(), 0)
          assert.ok((await v.page.locator('.tty-glass:visible').boundingBox())!.height > 540)
          await v.page.locator('.tty-keys button').last().focus()
          assert.ok(await v.page.locator('.tty-keys').evaluate((e) => e.scrollLeft > 0))
          await v.page.getByRole('button', { name: '还原', exact: true }).click()
        }
        await fits(v.page)
        const heights = await v.page.$$eval('.top-r button', (all) =>
          all.map((b) => b.scrollHeight - b.clientHeight),
        )
        assert.ok(
          heights.every((h) => h <= 1),
          `Wrapped top bar at ${width}`,
        )
        const [nav, tools] = await Promise.all(['#nav', '.top-r'].map((s) => v.page.locator(s).boundingBox()))
        assert.ok(
          nav!.y >= tools!.y + tools!.height || nav!.x + nav!.width <= tools!.x + 1,
          `Top bar overlaps at ${width}`,
        )
        await v.close()
      }
    console.log('R06: deployments without login, wrong code, both skins from 360 to 1280 px passed')
  }
  {
    const { page: p, remote, close } = await visit('web')
    await login(p)
    await signed(p)
    await p.waitForLoadState('networkidle')
    remote.expire() // public readings keep streaming while the website identity has expired
    await p.click('#detTerminal')
    await pane(p).locator('[data-totp-input]').fill(remote.issueCode())
    await p.keyboard.press('Enter')
    await p.getByRole('button', { name: '网站登录状态：未登录' }).waitFor()
    assert.equal(await p.locator('.ac').count(), 0)
    await p.click('#accessBtn')
    await p.locator('.ac [name="password"]').waitFor()
    await close()
    console.log('R07: new SSH refusal refreshes an expired badge with public readings')
  }
  {
    const { page: p, server, remote, close } = await visit('web')
    await login(p)
    await signed(p)
    await p.waitForLoadState('networkidle')
    let checks = 0
    p.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/v1/auth/me') checks++
    })
    remote.expire()
    server.failure = 401
    await p.click('[title="刷新历史"]')
    await p.getByRole('button', { name: '网站登录状态：未登录' }).waitFor()
    assert.equal(await p.locator('.ac').count(), 0)
    assert.ok(await p.locator('#homeCanvas').isVisible())
    await p.waitForLoadState('networkidle')
    assert.equal(checks, 1)
    for (let i = 0; i < 2; i++) {
      await Promise.all([
        p.waitForResponse((response) => response.url().includes('/history/') && response.status() === 401),
        p.click('[title="刷新历史"]'),
      ])
      await p.waitForLoadState('networkidle')
    }
    assert.equal(checks, 1, 'further anonymous refusals do not fetch identity again')
    await close()
    console.log('R08: history refusals correct expiry once and stay quiet after identity becomes anonymous')
  }
  {
    const { page: p, server, close } = await visit('web')
    await login(p)
    await signed(p)
    await p.click('#detPoster')
    await p.locator('#pstCv').waitFor()
    await p.waitForLoadState('networkidle')
    let historyRequests = 0
    p.on('request', (request) => {
      if (request.url().includes('/history/')) historyRequests++
    })
    // Hold the next node snapshot so no old consumers can be refreshed during sign-out.
    server.noWS = true
    let releaseSnapshot!: () => void
    const snapshotReady = new Promise<void>((done) => {
      releaseSnapshot = done
    })
    await p.route('**/api/v1/nodes/stats', async (route) => {
      await snapshotReady
      await route.continue()
    })
    const nextSnapshot = p.waitForRequest((request) => new URL(request.url()).pathname === '/api/v1/nodes/stats')
    // Sign-out from another control on this page while the modal is open.
    await p.evaluate(() => document.querySelector<HTMLButtonElement>('#accessBtn')!.click())
    await p
      .locator('.ac-act button')
      .first()
      .evaluate((b: HTMLButtonElement) => b.click())
    await p.getByRole('button', { name: '网站登录状态：未登录' }).waitFor()
    await nextSnapshot
    await p.locator('#homeCanvas').waitFor({ state: 'detached' })
    assert.equal(historyRequests, 0, 'sign-out must not schedule history for the old mounted consumers')
    releaseSnapshot()
    await p.locator('#homeCanvas').waitFor()
    server.send()
    await p.locator('#detPoster').waitFor()
    assert.equal(await p.locator('#pstCv').count(), 0, 'the same public node must not reopen an old poster')
    await until(() => historyRequests > 0, 'history resumes after the new public snapshot')
    await close()
    console.log('R09: sign-out suspends old history and clears poster selection before public nodes return')
  }
  {
    const { page: p, server, remote, close } = await visit('web', undefined, 390)
    await login(p)
    await signed(p)
    await p.click('#detTerminal')
    await p.getByRole('button', { name: '辅助按键', exact: true }).click()
    assert.ok(await p.getByRole('button', { name: 'Ctrl C', exact: true }).isDisabled())
    await dial(p, remote.issueCode())
    await p.getByRole('button', { name: '放大终端字号' }).click()
    assert.equal(await p.getByLabel('终端字号', { exact: true }).innerText(), '14px')
    const first = [...remote.sessions.keys()][0]
    const input: number[][] = []
    remote.sessions.get(first)!.link!.ws.on('message', (raw: Buffer) => {
      if (raw[1] === 1) input.push([...raw.subarray(8)])
    })
    await p.getByRole('button', { name: 'Ctrl C', exact: true }).click()
    await until(() => input.length === 1)
    assert.deepEqual(input[0], [3])
    await p.locator('#tty').screenshot({ path: 'test/out/terminal-mobile.png' })
    await p.getByRole('button', { name: '铺满窗口', exact: true }).click()
    await p.keyboard.press('Shift+Escape')
    await until(async () => !(await p.locator('.tty.is-wide').count()))
    assert.equal(input.length, 1, 'leaving focus mode never sends Esc to the shell')
    await p.click('#nav [data-p="dashboard"]')
    const response = await p.request.post(new URL('/__test/output', server.url).href, {
      data: { sessionId: first, text: '\r\nbackground-output\r\n' },
    })
    assert.ok(response.ok())
    await p.getByRole('button', { name: /1 个有新输出，点击前往/ }).waitFor()
    assert.ok(await p.locator('#ttyBtn').isVisible(), 'mobile keeps the terminal return control')
    await p.click('#ttyBtn')
    await shows(p, 'background-output')
    await until(async () => !(await p.locator('.tty-unread').count()))
    await until(async () => (await pane(p).getAttribute('data-working')) === 'false')
    assert.equal(await p.getByLabel('终端字号', { exact: true }).innerText(), '14px')
    await p.getByRole('button', { name: '+ 新终端', exact: true }).click()
    assert.match(await p.locator('[data-k="ssh"]').innerText(), /2 个标签 · 1 个已连接/)
    assert.ok(await p.getByRole('button', { name: 'Ctrl C', exact: true }).isDisabled())
    await fits(p)
    await p
      .getByRole('button', { name: /关闭标签页/ })
      .last()
      .click()
    await p.getByRole('button', { name: '铺满窗口', exact: true }).click()
    await p.getByRole('button', { name: /关闭标签页/ }).click()
    assert.equal(await p.locator('.tty.is-wide').count(), 0)
    await close()
    console.log('R10: mobile keys, font, Shift+Esc, unread navigation, activity and node totals passed')
  }
  {
    const portrait = 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="700"><rect width="400" height="700" fill="#bbd7ed"/><circle cx="200" cy="65" r="48" fill="#e86f62"/><path d="M130 150h140v500H130z" fill="#41649a"/></svg>',
    )
    for (const [config, builtin] of [
      [{}, [true, true]],
      [{ char_url: portrait }, [false, false]],
      [{ char_awake_url: portrait }, [true, false]],
      [{ char_url: portrait, char_awake_url: portrait }, [false, false]],
    ] as const) {
      const { page: p, close } = await visit('web', undefined, 390, config)
      await p.click('#accessBtn')
      const images = p.locator('.ac-face img')
      assert.deepEqual(await images.evaluateAll((all) => all.map((e) => e.dataset.builtin === 'true')), builtin)
      const transforms = await images.evaluateAll((all) => all.map((e) => getComputedStyle(e).transform))
      transforms.forEach((transform, i) => assert.equal(transform, builtin[i] ? 'matrix(2.5, 0, 0, 2.5, 0, 0)' : 'none'))
      await p.locator('.ac [name="password"]').fill('example')
      await until(async () => (await p.getAttribute('.ac-face', 'data-gaze')) === 'closed')
      if ('char_url' in config && !('char_awake_url' in config))
        await p.locator('.ac').screenshot({ path: 'test/out/access-custom.png' })
      await p.emulateMedia({ reducedMotion: 'reduce' })
      await until(async () => (await p.getAttribute('html', 'data-motion')) === 'off')
      assert.equal(await p.locator('.ac').evaluate((e) => getComputedStyle(e).animationName), 'none')
      assert.equal(await images.first().evaluate((e) => getComputedStyle(e).transitionDuration), '0s')
      await p.keyboard.press('Escape')
      await login(p)
      await signed(p)
      assert.equal(await p.locator('#accessBtn svg circle').count(), 0, 'signed-in badge has a distinct check shape')
      await close()
    }
    console.log('R11: built-in, custom and mixed portraits, gaze, reduced motion and badge shapes passed')
  }
  {
    for (const ui_skin of ['hud', 'classic'])
      for (const default_mode of ['light', 'dark'])
        for (const hud_palette of ui_skin === 'hud' ? ['ice', 'rose', 'white'] : ['ice']) {
          const { page: p, close } = await visit('none', undefined, 390, { ui_skin, default_mode, hud_palette })
          await p.click('#detTerminal')
          assert.equal(await p.getByRole('tab').count(), 1, 'entry directly opens a verification tab')
          const colors = await p.evaluate(() => ({
            bubble: getComputedStyle(document.querySelector('.tty-door figcaption')!).backgroundColor,
            ink: getComputedStyle(document.querySelector('.tty-door figcaption')!).color,
            triangle: getComputedStyle(document.querySelector('.tty-door figcaption')!, '::after').borderTopColor,
            gate: getComputedStyle(document.querySelector('.tty-gate')!).backgroundColor,
            gateInk: getComputedStyle(document.querySelector('.tty-gate')!).color,
          }))
          assert.equal(colors.bubble, colors.gate)
          assert.equal(colors.ink, colors.gateInk)
          assert.equal(colors.triangle, colors.bubble)
          const input = p.locator('[data-totp-input]:visible')
          assert.equal(await input.getAttribute('maxlength'), '16')
          await input.fill('123456')
          assert.equal(await p.locator('.tty-ticks:visible i').count(), 6)
          assert.equal(await p.locator('.tty-ticks:visible i.on').count(), 6)
          await input.fill('12345678')
          assert.equal(await p.locator('.tty-ticks:visible i.on').count(), 6)
          assert.match(await p.locator('.tty-ticks:visible').innerText(), /已输入 8 位/)
          if (default_mode === 'dark' && hud_palette === 'ice')
            await p.locator('#tty').screenshot({ path: 'test/out/gate-' + ui_skin + '.png' })
          await close()
        }
    console.log('R12: all HUD palettes and classic modes share gate colors and six-digit hints without restricting length')
  }
  {
    const { page: p, server, remote, close } = await visit('none', undefined, 390)
    await p.click('#detTerminal')
    await dial(p, remote.issueCode())
    assert.match((await p.getAttribute('#ttyBtn', 'title'))!, /^Tokyo 01 ·/)
    const nodes = server.frame.servers
    server.frame.servers = []
    server.send()
    await p.getByText('未找到节点').waitFor()
    assert.match((await p.getAttribute('#ttyBtn', 'title'))!, /^a\/b ·/)
    server.frame.servers = nodes
    server.send()
    await p.locator('#homeCanvas').waitFor()
    await p.getByRole('button', { name: '铺满窗口', exact: true }).click()
    for (let i = 0; i < 7; i++) await p.getByRole('button', { name: '+ 新终端', exact: true }).click()
    await p.getByRole('tab').first().focus()
    await p.keyboard.press('End')
    const end = await p.locator('.tty-tabs').evaluate((list) => {
      const selected = list.querySelector('[aria-selected="true"]')!,
        a = selected.getBoundingClientRect(), b = list.getBoundingClientRect()
      return { inside: a.left >= b.left - 1 && a.right <= b.right + 1, focused: document.activeElement === selected, scroll: list.scrollLeft }
    })
    assert.ok(end.inside && end.focused && end.scroll > 0)
    await p.keyboard.press('Home')
    assert.equal(await p.getByRole('tab').first().getAttribute('aria-selected'), 'true')
    assert.ok(await p.locator('.tty-tabs').evaluate((e) => e.scrollLeft < 5))
    await close()
    console.log('R13: destination names fall back to missing-node IDs and keyboard focus reveals offscreen tabs')
  }
  assert.deepEqual(problems, [])
} finally {
  await browser.close()
}
