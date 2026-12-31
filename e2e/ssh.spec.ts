import { connect, expect, login, pane, panel, run, screen, test } from './fixtures.ts'

const SHOTS = 'e2e-shots'

test('anonymous browsing never prompts for login; login is a user action', async ({ page, mock }) => {
  await page.goto(mock.url)
  await expect(page.getByText('Edge 01').first()).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goto(`${mock.url}/#/node/node-01`)
  await page.getByRole('button', { name: 'SSH 终端' }).click()
  await pane(page).getByLabel('节点动态验证码 TOTP').fill(mock.issueCode())
  await pane(page).getByRole('button', { name: '连接', exact: true }).click()
  await expect(pane(page).getByRole('alert')).toContainText('若站点要求登录')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await login(page, 'wrong')
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('用户名或密码错误')
  await page.screenshot({ path: `${SHOTS}/login.png` })
  await login(page)
  await expect(page.getByRole('button', { name: '网站登录状态：admin' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('multi-tab terminal: rename, OSC title, auto reconnect, navigation and reload recovery', async ({ page, mock }) => {
  await page.goto(`${mock.url}/#/node/node-01`)
  await login(page)
  await expect(page.getByRole('button', { name: '网站登录状态：admin' })).toBeVisible()
  await page.getByRole('button', { name: 'SSH 终端' }).click()

  // The panel sits directly below the node hero.
  const hero = await page.locator('.detail > .head').boundingBox()
  const dock = await panel(page).boundingBox()
  const traffic = await page.locator('.detail .sub-grid').boundingBox()
  expect(dock!.y).toBeGreaterThan(hero!.y)
  expect(traffic!.y).toBeGreaterThan(dock!.y)
  await page.screenshot({ path: `${SHOTS}/totp.png` })

  await connect(page, mock.issueCode())
  await run(page, 'echo first-tab')
  await run(page, 'title my-shell')
  await expect(screen(page)).toContainText('first-tab')
  await expect(pane(page).locator('.osc')).toHaveText('my-shell')

  await panel(page).getByRole('tab').first().dblclick()
  await panel(page).getByLabel(/重命名终端标签/).fill('部署机')
  await panel(page).getByLabel(/重命名终端标签/).press('Enter')
  await expect(panel(page).getByRole('tab', { name: '部署机' })).toBeVisible()

  await panel(page).getByRole('button', { name: '+ 新终端' }).click()
  await connect(page, mock.issueCode())
  await run(page, 'echo second-tab')
  await expect(screen(page)).toContainText('second-tab')
  await expect(screen(page)).not.toContainText('first-tab')
  await panel(page).getByRole('tab', { name: '部署机' }).click()
  await expect(screen(page)).toContainText('first-tab')
  await page.screenshot({ path: `${SHOTS}/terminal.png` })

  // Network drop: both tabs resume with their tokens, keeping the screen and without TOTP.
  mock.drop()
  await expect(pane(page).getByRole('status')).toContainText('自动重连')
  await expect(pane(page)).toHaveAttribute('data-phase', 'ready')
  await run(page, 'echo after-drop')
  await expect(screen(page)).toContainText('after-drop')
  await expect(screen(page)).toContainText('first-tab')
  expect(mock.opens.slice(-2).every(o => o.resume_token && !o.totp)).toBe(true)

  // Leaving the route keeps the terminals alive.
  const openCount = mock.opens.length
  await page.getByRole('link', { name: '返回' }).click()
  await page.goto(`${mock.url}/#/node/a%2Fb`)
  await page.getByRole('button', { name: 'SSH 终端' }).click()
  await expect(panel(page)).toContainText('其他节点还有 2 个标签页保持中')
  await panel(page).locator('.line a').click()
  await expect(screen(page)).toContainText('after-drop')
  expect(mock.opens.length).toBe(openCount)

  // Reload: beforeunload guard, then recovery records restore by a new TOTP.
  let warned = false
  page.once('dialog', (dialog) => { warned = dialog.type() === 'beforeunload'; void dialog.accept() })
  await page.reload()
  expect(warned).toBe(true)
  const stored = await page.evaluate(() => JSON.stringify(localStorage))
  expect(stored).not.toMatch(/token|totp|first-tab|my-shell/i)
  await panel(page).getByRole('button', { name: '收起 / 展开终端面板' }).click()
  await panel(page).getByRole('button', { name: /部署机 .*TOTP 恢复/ }).click()
  await connect(page, mock.issueCode())
  await expect(screen(page)).toContainText('first-tab')
  await expect(pane(page).getByRole('status')).toContainText('已接管并恢复')
})

test('invalid token asks for TOTP; terminate, exit, tab limit and sign-out', async ({ page, mock }) => {
  await page.goto(`${mock.url}/#/node/node-01`)
  await login(page)
  await expect(page.getByRole('button', { name: '网站登录状态：admin' })).toBeVisible()
  await page.getByRole('button', { name: 'SSH 终端' }).click()
  await connect(page, mock.issueCode())
  await run(page, 'echo keep-me')

  for (const session of mock.sessions.values()) session.token = '0'.repeat(64)
  mock.drop()
  await expect(pane(page).getByRole('alert')).toContainText('恢复令牌已失效')
  await expect(screen(page)).toContainText('keep-me')
  await connect(page, mock.issueCode())
  expect(mock.opens.at(-1)).toMatchObject({ mode: 'attach' })
  await expect(screen(page)).toContainText('keep-me')

  await pane(page).getByRole('button', { name: '结束会话' }).click()
  expect(mock.counters.terminates).toBe(0)
  await pane(page).getByRole('button', { name: '确认结束远端终端？' }).click()
  await expect(pane(page)).toContainText('SEE YOU')
  await expect.poll(() => mock.counters.terminates).toBe(1)

  await pane(page).getByRole('button', { name: /新建终端（输入新 TOTP）/ }).click()
  await connect(page, mock.issueCode())
  await run(page, 'exit')
  await expect(pane(page)).toContainText('GAME OVER')
  await page.screenshot({ path: `${SHOTS}/game-over.png` })

  for (let i = 1; i < 8; i++) await panel(page).getByRole('button', { name: '+ 新终端' }).click()
  await panel(page).getByRole('button', { name: '+ 新终端' }).click()
  await expect(panel(page)).toContainText('标签数量已满（8）')
  await expect(panel(page).getByRole('tab')).toHaveCount(8)

  await connect(page, mock.issueCode())
  await page.getByRole('button', { name: '网站登录状态：admin' }).click()
  await page.getByRole('button', { name: '退出当前会话' }).click()
  await expect(pane(page).getByRole('status')).toContainText('网站已退出登录')
  await expect(page.getByRole('button', { name: '网站登录状态：未登录' })).toBeVisible()
  await expect(pane(page).getByRole('button', { name: 'TOTP 接管' })).toBeVisible()
})

test('expired website session: recovery continues after signing in again', async ({ page, mock }) => {
  await page.clock.install()
  await page.goto(`${mock.url}/#/node/node-01`)
  await login(page)
  await expect(page.getByRole('button', { name: '网站登录状态：admin' })).toBeVisible()
  await page.getByRole('button', { name: 'SSH 终端' }).click()
  await connect(page, mock.issueCode())
  await run(page, 'echo survives-expiry')
  await page.context().clearCookies()
  mock.drop()
  await expect.poll(async () => {
    await page.clock.runFor(8_000)
    return pane(page).getAttribute('data-phase')
  }, { timeout: 30_000 }).toBe('disconnected')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await login(page)
  await expect(pane(page)).toHaveAttribute('data-phase', 'ready')
  await expect(screen(page)).toContainText('survives-expiry')
})

test.describe('read API requires login', () => {
  test.use({ authMode: 'all' })
  test('401 stays quiet; login loads data and logout clears it', async ({ page, mock }) => {
    await page.goto(mock.url)
    await expect(page.getByText('未授权（401）').first()).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await login(page)
    await expect(page.getByText('Edge 01').first()).toBeVisible()
    await page.getByRole('button', { name: '网站登录状态：admin' }).click()
    await page.getByRole('button', { name: '退出全部会话' }).click()
    await page.getByRole('button', { name: '确认退出全部会话？' }).click()
    await expect(page.getByText('Edge 01')).toHaveCount(0)
    await expect(page.getByText('未授权（401）').first()).toBeVisible()
  })
})

test.describe('auth disabled, narrow dark screen', () => {
  test.use({ authMode: 'none', viewport: { width: 360, height: 740 }, colorScheme: 'dark' })
  test('TOTP form fits, terminal works and login explains itself', async ({ page, mock }) => {
    await page.goto(`${mock.url}/#/node/node-01`)
    await page.getByRole('button', { name: 'SSH 终端' }).click()
    const input = pane(page).getByLabel('节点动态验证码 TOTP')
    await input.scrollIntoViewIfNeeded()
    const box = await input.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(360)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
    await page.screenshot({ path: `${SHOTS}/mobile.png` })
    await connect(page, mock.issueCode())
    await run(page, 'size')
    const session = [...mock.sessions.values()][0]!
    expect(session.cols).toBeLessThan(60)
    await expect(screen(page)).toContainText(`${session.rows} ${session.cols}`)
    await page.getByRole('button', { name: /网站登录状态/ }).click()
    await expect(page.getByRole('dialog')).toContainText('未启用网站认证')
  })
})
