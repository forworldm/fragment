/** Login and WebSSH in the built site, against the scripted remote in support/remote.ts. */
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'
import type { AuthMode } from './support/remote'
// @ts-expect-error The shared fixture is a plain module.
import { start } from './server.mjs'

const browser = await chromium.launch({ args: ['--no-sandbox'] })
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
    const canvas = (await p.locator('#homeCanvas').boundingBox())!
    // The middle monitor of the study: 1600 x 760 world units, shifted by 40.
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
    await p.getByRole('button', { name: '还原' }).click()
    await run(p, 'echo first-tab')

    remote.drop()
    await until(async () => /自动重连/.test(await status(p)))
    await pane(p).locator('.tty-signal').waitFor()
    await phase(p, 'ready')
    await run(p, 'echo after-drop')
    await shows(p, 'after-drop')
    await shows(p, 'first-tab')
    await until(() => remote.opens.length === 4)
    assert.ok(remote.opens.slice(-2).every((o: any) => o.resume_token && !o.totp))

    await p.click('#nav [data-p="traffic"]')
    await p.waitForSelector('#pg-traffic')
    assert.match(await p.innerText('#ttyBtn'), /终端 2/)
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
  assert.deepEqual(problems, [])
} finally {
  await browser.close()
}
