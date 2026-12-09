'use strict'

// 需要图形界面（Windows 桌面、X11 或 WSLg）和已安装的 Electron。
// 若要连真实 DSH 验证，设置 DSH_TOKEN，并让 127.0.0.1:3080 可访问。
const assert = require('node:assert')
const path = require('node:path')
const { _electron } = require('playwright')

const ROOT = path.resolve(__dirname, '..')

;(async () => {
  const app = await _electron.launch({
    executablePath: path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron'),
    args: ['.', '--no-sandbox', '--disable-dev-shm-usage'],
    cwd: ROOT,
    env: { ...process.env, XDG_CONFIG_HOME: path.join(ROOT, '.cache', 'test-config') },
    timeout: 30000,
  })

  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))

  await page.waitForTimeout(800)
  assert.equal(await page.title(), 'DSH 桌面宠物')

  const top = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    return { alwaysOnTop: win.isAlwaysOnTop(), bounds: win.getBounds() }
  })
  assert.ok(top.bounds.width >= 390)
  assert.ok(top.bounds.height >= 560)

  const token = process.env.DSH_TOKEN || ''
  const saved = await page.evaluate(async (value) => {
    return window.pet.saveSettings({ host: '127.0.0.1', port: 3080, token: value, intervalSec: 2 })
  }, token)
  assert.equal(saved.ok, true)
  await page.waitForTimeout(1200)

  const data = await page.evaluate(() => ({
    state: document.body.dataset.state,
    tag: document.getElementById('tagText').textContent,
    addr: document.getElementById('connAddr').textContent,
  }))
  assert.equal(data.addr, '127.0.0.1:3080')
  assert.ok(['idle', 'working', 'confirm', 'offline'].includes(data.state))

  assert.deepEqual(errors, [])
  console.log('electron test passed:', JSON.stringify({ top, data }))
  await app.close()
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
