import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { start, fleet } from './server.mjs'

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] })
const server = await start()
const problems = []
const wait = async (fn) => {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return
    await new Promise((done) => setTimeout(done, 50))
  }
  assert.fail(`Timeout: ${fn}`)
}
const checkPage = async (width = 1440) => {
  const p = await browser.newPage({
    viewport: { width, height: width < 600 ? 844 : 900 },
    locale: 'zh-CN',
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  p.setDefaultTimeout(8500)
  p.on('pageerror', (e) => problems.push(e.message))
  p.on('response', (r) => {
    if (!r.url().includes('/api/') && r.status() >= 400) problems.push(r.status() + ' ' + r.url())
  })
  p.on('request', (r) => {
    if (!r.url().startsWith('http://127.0.0.1:') && !/^(data|blob):/.test(r.url()))
      problems.push('external ' + r.url())
  })
  await p.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.drawImage
    window.sheets = new Set()
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      if (args[0].src) window.sheets.add(args[0].src.split('/').pop())
      return original.apply(this, args)
    }
    window.spoken = new Set()
    const text = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (['dutyCanvas', 'homeCanvas'].includes(this.canvas.id)) window.spoken.add(args[0])
      return text.apply(this, args)
    }
  })
  return p
}
function visible(p, hidden) {
  return p.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { value: h, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}
async function ink(p, selector) {
  await p.waitForSelector(selector)
  await p.waitForFunction((selector) => {
    const c = document.querySelector(selector)
    if (!c || c.width < 10 || c.height < 10) return false
    const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    const colors = new Set()
    for (let i = 0; i < pixels.length; i += 52) if (pixels[i + 3] > 0) colors.add(pixels[i])
    return colors.size > 16
  }, selector)
}
async function layout(p) {
  const results = await p.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: innerWidth,
    text: document.body.innerText,
  }))
  assert.ok(results.width <= results.viewport + 1, `${p.url()}: ${results.width} > ${results.viewport}`)
  assert.doesNotMatch(results.text, /\bNaN\b|undefined|Komari|移植说明|模拟数据/i)
  assert.ok(results.text.trim().length > 50)
}
async function poster(p, button, copy) {
  await button.click()
  await ink(p, '#pstCv')
  await p.fill('input[name="rate"]', '2.5')
  await p.fill('input[name="to"]', 'CNY')
  await p.fill('input[name="ask"]', '700')
  assert.match(await p.innerText('#pstSum'), /溢价/)
  const download = p.waitForEvent('download')
  await p.click('[data-act="png"]')
  const bytes = await readFile(await (await download).path())
  assert.equal(bytes.readUInt32BE(16), 1920)
  assert.equal(bytes.readUInt32BE(20), 1080)
  assert.ok(bytes.length > 100000)
  if (copy) {
    await p.click('[data-act="copy"]')
    await p.waitForFunction(() => document.querySelector('#pstMsg').innerText === '已复制图片')
    assert.ok(await p.evaluate(async () => (await navigator.clipboard.read())[0].types.includes('image/png')))
  }
  await p.keyboard.press('Escape')
  await p.waitForSelector('#pstCv', { state: 'detached' })
}
try {
  const p = await checkPage()
  server.config.target_coords = { 'Cloudflare / SG': [1.36, 103.83] }
  server.delay = 600
  await p.goto(server.url, { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('.nc.pb')
  assert.equal(await p.locator('.nc.pb').count(), 8)
  assert.ok((await p.locator('.pb-spark .shimmer').count()) > 0)
  assert.equal(server.urls[0], '/api/v1/nodes/stats')
  assert.equal(server.sockets.length, 1)
  assert.deepEqual(
    await p.locator('.nc.pb').evaluateAll((cards) => cards.map((c) => c.querySelectorAll('.pb-line').length)),
    Array(8).fill(3),
  )
  const first = p.locator('.nc.pb').first()
  assert.match(await first.innerText(), /25 ms/)
  assert.match(await first.innerText(), /20%/)
  assert.match(await first.innerText(), /全丢/)
  assert.match(await first.innerText(), /IPv6/)
  server.delay = 15
  await visible(p, true)
  await wait(() => server.commands.at(-1) === 'stop')
  await visible(p, false)
  await wait(() => server.commands.at(-1) === 'start')
  assert.deepEqual(server.commands, ['stop', 'start'])
  await p.waitForSelector('.pb-spark svg')
  await p.waitForSelector('.pb-line svg')
  assert.ok(!server.urls.some((u) => u.includes('%252F%2B%20A')))
  await p.fill('#search', 'a%2F')
  assert.equal(await p.locator('.nc').count(), 1)
  await p.fill('#search', '')
  await p.click('#watchAll')
  assert.equal(await p.inputValue('#statusFilter'), 'attention')
  await p.selectOption('#statusFilter', 'offline')
  assert.equal(await p.locator('.nc').count(), 1)
  await p.selectOption('#statusFilter', 'all')
  await p.selectOption('#nodeSort', 'cpu')
  assert.equal(await first.getAttribute('data-u'), '__proto__')
  await p.selectOption('#nodeSort', 'default')
  await p.click('[data-v="medium"]')
  await p.waitForSelector('.nodes-medium .resource')
  await p.click('[data-v="large"]')
  await p.click('#coreCrewToggle')
  await p.waitForSelector('.core-crew svg')
  await p.click('[data-v="list"]')
  await p.click('#echoRefresh')
  await p.waitForSelector('.echo-targets .echo-target')
  assert.equal(await p.locator('.echo-targets').first().locator('.echo-target').count(), 3)
  await p.click('[data-v="probe"]')
  await first.click()
  await p.waitForSelector('#pg-detail')
  assert.ok(p.url().includes('#/detail/a%2Fb'))
  await ink(p, '#homeCanvas')
  await ink(p, '#chCpu canvas')
  assert.equal(await p.locator('.probe-reading').count(), 3)
  assert.equal(await p.locator('#detCharts canvas').count(), 7)
  await wait(() => server.urls.some((u) => u.includes('window_ms=111111')))
  await p.focus('#chCpu canvas')
  await p.keyboard.press('ArrowLeft')
  await p.waitForSelector('#detCharts .tip:not([hidden])')
  assert.ok((await p.locator('#detCharts .tip:visible').count()) > 1)
  await p.click('#detHours [data-h="168"]')
  await wait(() => server.urls.some((u) => u.includes('resolution_s=3600')))
  await p.click('#detTabs [data-t="probes"]')
  await p.waitForSelector('[data-chart="LOSS"] canvas')
  assert.equal(await p.locator('.history-summaries .card').count(), 3)
  assert.ok(!server.urls.some((u) => u.includes('%252F%2B%20A')))
  await p.click('.current-probes button')
  await p.waitForSelector('text=该目标尚无历史')
  assert.equal(await p.locator('.probe-reading').count(), 5)
  assert.ok(server.urls.some((u) => u.includes('a%2Fb/history/probes/%252F%2B%20A?')))
  await p.click('text=逐线路')
  assert.equal(await p.locator('[data-chart="LOSS"]').count(), 5)
  await p.click('.more')
  await p.click('#detTabs [data-t="traffic"]')
  await ink(p, '[data-chart="TRAFFIC / 180S"] canvas')
  await p.click('text=柱状')
  await p.click('#detTabs [data-t="traffic/days"]')
  await ink(p, '[data-chart="DAILY"] canvas')
  await p.click('#detTabs [data-t="availability"]')
  await ink(p, '[data-chart="AVAILABILITY"] canvas')
  assert.ok((await p.locator('.availability .unknown').count()) > 0)
  await layout(p)
  await poster(p, p.locator('#detPoster'), true)
  console.log(
    'M01-M08: first frame, WS visibility, 4 views, probes, 6 history categories and linked cursor passed',
  )
  const nav = async (page) => {
    await p.click(`#nav [data-p="${page}"]`)
    await p.waitForSelector('#pg-' + page)
    await layout(p)
  }
  await nav('duty')
  await ink(p, '#dutyCanvas')
  await p.locator('#dutyRoster button').first().click()
  assert.equal(await p.locator('.dp-cast button').count(), 8)
  await p.locator('[data-cast="wheat"]').click()
  await p.waitForFunction(() => window.spoken.has('我只是闭眼整理一下思路。'))
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('nm-duty-cast'))['a/b']), 'wheat')
  await p.locator('#dutyRoster button').first().click()
  await p.waitForFunction(() => window.spoken.has('嗯……已经天亮了吗？'))
  await p.locator('#dutyFloor button').nth(1).click()
  await ink(p, '#dutyCanvas')
  assert.equal(await p.locator('.db-item').count(), 10)
  assert.ok((await p.locator('.db-item.got').count()) > 0)
  await p.locator('#dutyRoster button').first().click()
  await p.click('.dp-link')
  await ink(p, '#homeCanvas')
  assert.match(await p.innerText('#homeHead'), /小麦的家/)
  const firstNode = server.frame.servers[0],
    net = firstNode.status.network.ip_probe
  net.ipv6.online = false
  server.send()
  await p.locator('#homeHead').getByText('离线休眠').waitFor()
  net.ipv6.online = true
  server.send()
  await p.waitForFunction(() => document.querySelector('#homeHead').innerText.includes('小麦'))
  await nav('duty')
  await p.waitForSelector('text=揉眼归队')
  await p.locator('#dutyLog button').first().click()
  console.log(
    'M09-M11: two pixel-bearing scenes, poke and quote speech, role memory, offline/recovery and log navigation passed',
  )
  await nav('traffic')
  await ink(p, '#trafficChart canvas')
  await p.waitForSelector('.day-row')
  await p.selectOption('#trafficSort', 'day')
  await p.fill('#trafficSearch', 'Tokyo')
  assert.equal(await p.locator('.trt tbody tr').count(), 1)
  await nav('stability')
  await p.locator('#stTasks button').nth(1).click()
  await p.waitForSelector('.hs .b')
  await p.click('#echoCustomPicker summary')
  await p.locator('#echoTargetOptions input').first().uncheck()
  await p.click('#echoAllTargets')
  await nav('worldmap')
  await p.waitForSelector('.sm-arc')
  const land = () => p.locator('.sm-land').evaluate((el) => el.parentElement.getAttribute('transform'))
  const initial = await land()
  await p.click('[data-zoom="in"]')
  assert.notEqual(await land(), initial)
  const zoomed = await land()
  const box = await p.locator('.sm-map').boundingBox()
  await p.mouse.move(box.x + 50, box.y + 80)
  await p.mouse.down()
  await p.mouse.move(box.x + 130, box.y + 80, { steps: 8 })
  await p.mouse.up()
  assert.notEqual(await land(), zoomed)
  await p.click('[data-zoom="reset"]')
  assert.equal(await land(), initial)
  await p.mouse.move(box.x + 120, box.y + 100)
  await p.keyboard.down('Control')
  await p.mouse.wheel(0, -80)
  await p.keyboard.up('Control')
  await wait(async () => (await land()) !== initial)
  await nav('billing')
  await p.click('[data-cur="JPY"]')
  await p.waitForSelector('.cal-bar')
  await p.click('[data-s="region"]')
  await poster(p, p.locator('.ledger-poster').first(), false)
  await nav('dashboard')
  const looks = new Set()
  for (let i = 0; i < 6; i++) {
    await p.click('#modeBtn')
    looks.add(await p.innerText('#modeBtn'))
  }
  assert.equal(looks.size, 6)
  await p.click('#motionBtn')
  assert.equal(await p.getAttribute('html', 'data-motion'), 'off')
  await p.click('#motionBtn')
  console.log('M12-M15: traffic, matrix, map gestures, billing, PNG 1920x1080 and clipboard passed')
  server.frame = fleet(1)
  server.send()
  await wait(async () => (await p.locator('.nc').count()) === 1)
  await p.waitForSelector('.nm-hx:not(.is-sleep)')
  server.frame = { updated: 0, servers: [] }
  server.send()
  await p.waitForSelector('text=暂无节点')
  await p.close()
  server.frame = fleet(4)
  server.config = { ui_skin: 'classic', view_switch: 'on', hero_style: 'compact', boot_screen: 'always' }
  const phone = await checkPage()
  await phone.goto(server.url)
  await phone.waitForSelector('#haloSvg')
  await phone.waitForSelector('#hWave line[stroke="url(#gBlue)"]', { state: 'attached' })
  assert.equal(await phone.locator('#hWave line').count(), 96)
  assert.equal(await phone.locator('.nm-link').count(), 0)
  await phone.setViewportSize({ width: 390, height: 844 })
  await phone.waitForSelector('#portrait img')
  await phone.waitForSelector('#haloSvg', { state: 'hidden' })
  await layout(phone)
  await phone.locator('.nc').first().click()
  await ink(phone, '#homeCanvas')
  await poster(phone, phone.locator('#detPoster'), false)
  for (const page of ['duty', 'traffic', 'worldmap', 'stability', 'billing']) {
    await phone.click(`#nav [data-p="${page}"]`)
    await phone.waitForSelector('#pg-' + page)
    await phone.waitForTimeout(150)
    await layout(phone)
  }
  await phone.close()
  const boot = await checkPage()
  server.config = {
    ui_skin: 'hud',
    hero_style: 'compact',
    boot_screen: 'session',
    duty_room: 'off',
    home_scene: 'off',
    view_switch: 'off',
  }
  await boot.goto(server.url, { waitUntil: 'domcontentloaded' })
  await boot.waitForSelector('#nmLink')
  await boot.keyboard.press('Enter')
  await boot.waitForSelector('#nmLink', { state: 'detached' })
  await boot.reload()
  await boot.waitForSelector('.nc.pb')
  assert.equal(await boot.locator('#viewSeg,#nmLink,[data-p="duty"],.nm-hx').count(), 0)
  server.failure = 503
  await boot.locator('.nc').first().click()
  await boot.waitForSelector('text=历史存储暂不可用')
  assert.equal(await boot.locator('#homeCanvas').count(), 0)
  server.failure = 0
  server.noData = true
  await boot.click('#detTabs [data-t="availability"]')
  await boot.click('[title="刷新历史"]')
  await boot.waitForSelector('text=所选时段暂无数据')
  server.noData = false
  await boot.click('[title="刷新历史"]')
  await ink(boot, '[data-chart="AVAILABILITY"] canvas')
  await boot.close()
  server.config = { boot_screen: 'off' }
  server.noData = false
  server.noWS = true
  const polling = await checkPage()
  await polling.goto(server.url)
  await polling.waitForSelector('text=轮询更新')
  await polling.waitForSelector('.nc')
  server.noWS = false
  await polling.evaluate(() => window.dispatchEvent(new Event('online')))
  await polling.waitForSelector('text=实时连接')
  await polling.close()
  const edge = await checkPage(360)
  server.frame = fleet(2)
  const blank = server.frame.servers[0]
  blank.metadata.name = null
  blank.service_plan.traffic = null
  blank.service_plan.payment = null
  blank.status.ping_probes = []
  blank.status.resources.load = []
  blank.host.platform.boot_time = null
  blank.status.resources.cpu.total_pct = null
  blank.status.resources.memory.used_bytes = null
  blank.status.network.traffic.rate.rx = null
  blank.status.network.ip_probe.ipv6.online = null
  await edge.goto(server.url + '#/detail/a%2Fb')
  await edge.waitForSelector('#detName')
  assert.equal(await edge.innerText('#detName'), 'a/b')
  assert.match(await edge.innerText('#detSpec'), /未知/)
  assert.match(await edge.innerText('.current-probes'), /尚未配置拨测/)
  await layout(edge)
  await edge.goto(server.url + '#/detail/a%252Fb')
  await edge.waitForSelector('h1:has-text("Osaka")')
  await wait(() => server.urls.some((u) => u.startsWith('/api/v1/nodes/a%252Fb/history/resources?')))
  server.frame.servers.splice(1)
  server.send()
  await edge.waitForSelector('text=未找到节点')
  await edge.close()
  assert.deepEqual(server.invalid, [])
  assert.deepEqual(problems, [])
  assert.ok(!server.urls.some((path) => path === '/api/v1/nodes' || path.startsWith('/api/v1/nodes/stats/')))
  console.log(
    'M02/M16: six palettes, classic mobile routes, feature gates, boot skip, empty history, 503 and HTTP fallback passed',
  )
} finally {
  await browser.close()
  server.stop()
  if (problems.length) console.error(problems.slice(0, 3))
}
