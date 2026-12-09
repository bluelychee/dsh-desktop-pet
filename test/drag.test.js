'use strict'

// 拖动回归：需要图形界面（Windows 桌面、X11 或 WSLg）和已安装的 Electron。
// 校验两件事：
// 1) 窗口部分出屏、宠物仍可见时，display 事件会把整窗收回工作区。
// 2) 拖动开始后光标不动，主进程不再反复 setPosition（混合 DPI 下“按住下沉”的来源）。
const path = require('node:path')
const assert = require('node:assert')
const { _electron } = require('playwright')

const ROOT = path.resolve(__dirname, '..')

;(async () => {
  const app = await _electron.launch({
    executablePath: path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron'),
    args: ['.', '--no-sandbox', '--disable-dev-shm-usage'],
    cwd: ROOT,
    env: { ...process.env, XDG_CONFIG_HOME: path.join(ROOT, '.cache', 'test-config-drag') },
    timeout: 30000,
  })

  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.waitForTimeout(900)

  const before = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setPosition(2300, 700, false)
    return win.getPosition()
  })
  assert.deepEqual(before, [2300, 700], '窗口应先被手动放到部分出屏的位置')

  const clamped = await app.evaluate(async ({ screen, BrowserWindow }) => {
    screen.emit('display-metrics-changed', {}, ['bounds'])
    await new Promise((resolve) => setTimeout(resolve, 250))
    return BrowserWindow.getAllWindows()[0].getPosition()
  })
  assert.deepEqual(clamped, [2114, 700], '宠物应被收回工作区边界内')

  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    globalThis.__setPosCalls = 0
    const original = win.setPosition.bind(win)
    win.setPosition = (...args) => {
      globalThis.__setPosCalls += 1
      return original(...args)
    }
  })

  await page.mouse.move(341, 571)
  await page.mouse.down()
  await page.mouse.move(371, 571, { steps: 4 })
  await page.waitForTimeout(500)
  const callsWhileHeld = await app.evaluate(() => globalThis.__setPosCalls)
  await page.mouse.up()
  await page.waitForTimeout(200)

  assert.equal(callsWhileHeld, 0, '按住不动期间不应反复写窗口位置')

  // 点击（按下即抬起，不移动）仍要能开关面板：endDrag 的 tap 路径不能被拖动兜底吞掉。
  const panelStates = []
  for (let i = 0; i < 2; i += 1) {
    await page.mouse.move(341, 571)
    await page.mouse.down()
    await page.mouse.up()
    await page.waitForTimeout(250)
    panelStates.push(await page.evaluate(() => document.body.classList.contains('panel-open')))
  }
  assert.deepEqual(panelStates, [true, false], '点击宠物应打开再关闭面板')

  // 用可控的假光标驱动拖动循环：验证窗口真的按光标位移移动，特别是“往上/往左”。
  const scale = await app.evaluate(({ screen, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const fake = { x: 1200, y: 900 }
    globalThis.__setFakeCursor = (x, y) => {
      fake.x = x
      fake.y = y
    }
    screen.getCursorScreenPoint = () => ({ x: fake.x, y: fake.y })
    return typeof screen.dipToScreenPoint === 'function'
      ? screen.getDisplayMatching(win.getBounds()).scaleFactor
      : 1
  })

  const readPos = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getPosition())
  const posBeforeDrag = await readPos()

  await page.mouse.move(341, 571)
  await page.mouse.down()
  await page.mouse.move(371, 571, { steps: 3 })
  await page.waitForTimeout(180)

  await app.evaluate(() => globalThis.__setFakeCursor(1120, 780))
  await page.waitForTimeout(260)
  const posAfterMove = await readPos()

  await page.mouse.up()
  await page.waitForTimeout(220)
  const posAfterRelease = await readPos()

  const expectedX = Math.round(-80 / scale)
  const expectedY = Math.round(-120 / scale)
  assert.ok(
    Math.abs(posAfterMove[0] - posBeforeDrag[0] - expectedX) <= 1 &&
      Math.abs(posAfterMove[1] - posBeforeDrag[1] - expectedY) <= 1,
    `窗口应跟随光标位移 ${expectedX},${expectedY}，实际 ${posAfterMove[0] - posBeforeDrag[0]},${posAfterMove[1] - posBeforeDrag[1]}`,
  )
  assert.deepEqual(posAfterRelease, posAfterMove, '松手后不应回跳或下沉')

  assert.deepEqual(errors, [], 'renderer 不应有未捕获异常')

  console.log('drag tests:', JSON.stringify({ before, clamped, callsWhileHeld, posBeforeDrag, posAfterMove, posAfterRelease, scale }), 'passed')
  await app.close()
})().catch((error) => {
  console.error(error)
  process.exit(1)
})