import { test as base, expect, type Page } from '@playwright/test'
import path from 'node:path'
import { createMockBling, type MockOptions } from '../test/mock/blingServer.ts'

type Mock = Awaited<ReturnType<typeof createMockBling>>

export const test = base.extend<{ authMode: NonNullable<MockOptions['authMode']>, mock: Mock, errors: string[] }>({
  authMode: ['web', { option: true }],
  mock: async ({ authMode }, use) => {
    const mock = await createMockBling({ authMode, staticDir: path.resolve(import.meta.dirname, '../dist') })
    await use(mock)
    await mock.close()
  },
  /** Fails the test on uncaught page errors. */
  errors: [async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await use(errors)
    expect(errors).toEqual([])
  }, { auto: true }],
})
export { expect }

export const panel = (page: Page) => page.getByRole('region', { name: 'WebSSH 终端' })
export const pane = (page: Page) => panel(page).locator('.pane:visible')
export const screen = (page: Page) => pane(page).locator('.xterm-rows')

export async function login(page: Page, password = 'example-password') {
  const trigger = page.getByRole('button', { name: /网站登录状态/ })
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click()
  const dialog = page.getByRole('dialog', { name: '网站登录' })
  await dialog.getByLabel('用户名').fill('admin')
  await dialog.getByLabel('密码', { exact: true }).fill(password)
  await dialog.getByRole('button', { name: '登录', exact: true }).click()
}

export async function connect(page: Page, code: string) {
  await pane(page).getByLabel('节点动态验证码 TOTP').fill(code)
  await pane(page).getByLabel('节点动态验证码 TOTP').press('Enter')
  await expect(pane(page)).toHaveAttribute('data-phase', 'ready')
}

export async function run(page: Page, command: string) {
  await pane(page).locator('.xterm').click()
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}
