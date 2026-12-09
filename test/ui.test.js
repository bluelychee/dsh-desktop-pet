'use strict'

const path = require('node:path')
const { chromium } = require('playwright')

const ROOT = path.resolve(__dirname, '..')
const PAGE = 'file://' + path.join(ROOT, 'src', 'renderer', 'index.html')

const SETTINGS = { host: '127.0.0.1', port: 3080, token: '', intervalSec: 2, pin: true }

const SESSIONS = {
  working: [
    { id: 's1', displayTitle: '是否可以帮我做一个windows应用', shortCwd: '~/.dsh', state: 'working', running: true, pending: false, pendingLabel: '', updatedAt: Date.now() - 8000 },
    { id: 's2', displayTitle: '客户端刷新与视频列表分页', shortCwd: '~/projects/demo-app', state: 'working', running: true, pending: false, pendingLabel: '', updatedAt: Date.now() - 180000 },
    { id: 's3', displayTitle: '根据报告修复参与风险', shortCwd: '~/projects/demo-app', state: 'idle', running: false, pending: false, pendingLabel: '', updatedAt: Date.now() - 3600000 },
    { id: 's4', displayTitle: '超分辨率视频生成调研', shortCwd: '~/projects/demo-app', state: 'idle', running: false, pending: false, pendingLabel: '', updatedAt: Date.now() - 86400000 },
  ],
  confirm: [
    { id: 's1', displayTitle: '是否可以帮我做一个windows应用', shortCwd: '~/.dsh', state: 'confirm', running: true, pending: true, pendingLabel: '等待权限确认', updatedAt: Date.now() - 3000 },
    { id: 's2', displayTitle: '客户端刷新与视频列表分页', shortCwd: '~/projects/demo-app', state: 'working', running: true, pending: false, pendingLabel: '', updatedAt: Date.now() - 120000 },
    { id: 's3', displayTitle: '根据报告修复参与风险', shortCwd: '~/projects/demo-app', state: 'idle', running: false, pending: false, pendingLabel: '', updatedAt: Date.now() - 3600000 },
  ],
  idle: [
    { id: 's3', displayTitle: '根据报告修复参与风险', shortCwd: '~/projects/demo-app', state: 'idle', running: false, pending: false, pendingLabel: '', updatedAt: Date.now() - 3600000 },
    { id: 's4', displayTitle: '超分辨率视频生成调研', shortCwd: '~/projects/demo-app', state: 'idle', running: false, pending: false, pendingLabel: '', updatedAt: Date.now() - 86400000 },
  ],
}

function snapshotFor(kind) {
  if (kind === 'offline') {
    return {
      connection: 'offline', state: 'offline', running: 0, pending: 0, total: 0, sessions: [],
      message: '这台 DSH 需要访问令牌。', hint: '在设置里粘贴 DSH 启动日志中 token= 后面的那串字符。', updatedAt: Date.now(),
    }
  }
  const sessions = SESSIONS[kind]
  const running = sessions.filter((s) => s.running).length
  const pending = sessions.filter((s) => s.pending).length
  return {
    connection: 'online', state: kind, running, pending, total: 178, sessions,
    message: '', hint: '', updatedAt: Date.now(),
  }
}

;(async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 460, height: 700 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })

  await page.addInitScript(({ settings, initial }) => {
    window.pet = {
      getSnapshot: async () => initial,
      refresh: async () => window.__snapshot || initial,
      getSettings: async () => settings,
      testConnection: async () => ({ ok: true, message: '连接成功，读取到 12 个会话。' }),
      saveSettings: async () => ({ ok: true, snapshot: window.__snapshot || initial }),
      openDsh: async () => ({ ok: true }),
      hide: async () => {},
      quit: async () => {},
      togglePin: async () => true,
      focusWindow: async () => {},
      setIgnoreMouse: () => {},
      dragStart: () => {},
      dragMove: () => {},
      dragEnd: () => {},
      showContextMenu: () => {},
      onSnapshot: (cb) => { window.__emit = cb; return () => {} },
      onSettings: () => () => {},
      onPin: () => () => {},
      onOpenPanel: () => () => {},
      onOpenSettings: () => () => {},
    }
    window.__snapshot = initial
  }, { settings: SETTINGS, initial: snapshotFor('working') })

  await page.goto(PAGE)
  await page.waitForTimeout(500)

  const emit = async (snap) => {
    await page.evaluate((value) => {
      window.__snapshot = value
      window.__emit(value)
    }, snap)
    await page.waitForTimeout(250)
  }

  const pet = await page.locator('#pet').boundingBox()
  await page.mouse.click(pet.x + pet.width / 2, pet.y + pet.height / 2)
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(ROOT, 'test', 'out-working.png'), omitBackground: true })

  await emit(snapshotFor('confirm'))
  await page.screenshot({ path: path.join(ROOT, 'test', 'out-confirm.png'), omitBackground: true })

  await emit(snapshotFor('idle'))
  await page.click('#closePanel')
  await page.waitForTimeout(300)
  await page.screenshot({ path: path.join(ROOT, 'test', 'out-idle.png'), omitBackground: true })

  await page.click('#petTag')
  await page.waitForTimeout(300)
  await emit(snapshotFor('offline'))
  await page.screenshot({ path: path.join(ROOT, 'test', 'out-offline.png'), omitBackground: true })

  await page.click('[data-action="settings"]')
  await page.waitForTimeout(300)
  await page.fill('#hostInput', '127.0.0.1')
  await page.click('#testConn')
  await page.waitForTimeout(300)
  await page.screenshot({ path: path.join(ROOT, 'test', 'out-settings.png'), omitBackground: true })

  const checks = {
    panelOpen: await page.evaluate(() => document.body.classList.contains('panel-open')),
    settingsOpen: await page.evaluate(() => document.body.classList.contains('settings-open')),
    testResult: await page.locator('#testResult').textContent(),
    title: await page.title(),
  }

  console.log(JSON.stringify({ checks, errors }, null, 2))
  await browser.close()
  if (errors.length) process.exitCode = 1
})()
