'use strict'

const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, screen, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const { DshClient } = require('./dsh-client')
const { buildSnapshot, connectionErrorText, mapLimit } = require('./aggregate')
const { isPetVisible, bottomRightPosition, clampPetPosition } = require('./geometry')
const { stepFromPhysicalDelta } = require('./drag')
const { runPollCycle } = require('./poll')
const { createLogger } = require('./log')

const APP_NAME = 'DSH 桌面宠物'
const WINDOW_WIDTH_MAX = 460
const WINDOW_HEIGHT_MAX = 700
const WINDOW_WIDTH_MIN = 390
const WINDOW_HEIGHT_MIN = 560
const MIN_INTERVAL_MS = 1000
const MAX_INTERVAL_MS = 30000
const LIST_TTL_MS = 8000
const STATE_TARGET_LIMIT = 10

const DEFAULT_SETTINGS = {
  host: '127.0.0.1',
  port: 3080,
  token: '',
  intervalSec: 2,
  x: null,
  y: null,
  pin: true,
}

let win = null
let tray = null
let settings = { ...DEFAULT_SETTINGS }
let client = null
let windowSize = { width: WINDOW_WIDTH_MAX, height: WINDOW_HEIGHT_MAX }
let snapshot = {
  connection: 'connecting',
  state: 'idle',
  running: 0,
  pending: 0,
  total: 0,
  sessions: [],
  message: '正在连接 DSH…',
  hint: '',
  updatedAt: 0,
}
let pollTimer = null
let pollPromise = null
let cachedItems = []
let cachedAt = 0
let quitting = false
let dragLoop = null
let dragCursorPhysical = null
let dragAccumX = 0
let dragAccumY = 0
let dragStartedAt = 0
let logger = null
let mouseIgnored = true
let interactiveRects = []
let cursorTimer = null

app.setName(APP_NAME)

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showWindow()
    send('ui:open-panel')
  })

  app.whenReady().then(() => {
    logger = createLogger(path.join(app.getPath('userData'), 'pet.log'))
    logEvent('app-start', {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      userData: app.getPath('userData'),
      argv: process.argv.slice(1),
    })
    settings = loadSettings()
    client = makeClient(settings)
    createWindow()
    createTray()
    watchDisplays()
    startCursorWatcher()
    startPolling()
    app.on('activate', () => showWindow())
  })
}

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json')
}

function loadSettings() {
  try {
    const raw = fs.readFileSync(settingsFile(), 'utf8')
    const parsed = JSON.parse(raw)
    const merged = { ...DEFAULT_SETTINGS }
    if (typeof parsed.host === 'string' && parsed.host.trim() !== '') merged.host = parsed.host.trim()
    if (Number.isInteger(parsed.port) && parsed.port > 0 && parsed.port < 65536) merged.port = parsed.port
    if (typeof parsed.token === 'string') merged.token = parsed.token
    if (Number.isInteger(parsed.intervalSec)) {
      merged.intervalSec = Math.min(30, Math.max(1, parsed.intervalSec))
    }
    if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      merged.x = Math.round(parsed.x)
      merged.y = Math.round(parsed.y)
    }
    if (typeof parsed.pin === 'boolean') merged.pin = parsed.pin
    return merged
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true })
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), { mode: 0o600 })
  } catch (error) {
    console.error('[settings] save failed', error)
  }
}

function makeClient(config) {
  return new DshClient({
    host: config.host,
    port: config.port,
    token: config.token,
    timeoutMs: 7000,
  })
}

function computeWindowSize() {
  const displays = screen.getAllDisplays()
  const minWidth = Math.min(...displays.map((display) => display.workArea.width))
  const minHeight = Math.min(...displays.map((display) => display.workArea.height))
  return {
    width: Math.min(WINDOW_WIDTH_MAX, Math.max(WINDOW_WIDTH_MIN, minWidth - 32)),
    height: Math.min(WINDOW_HEIGHT_MAX, Math.max(WINDOW_HEIGHT_MIN, minHeight - 32)),
  }
}

function initialPosition() {
  if (Number.isFinite(settings.x) && Number.isFinite(settings.y)) {
    const saved = { x: Math.round(settings.x), y: Math.round(settings.y) }
    if (isPetVisible(saved, windowSize, screen.getAllDisplays())) {
      const display = screen.getDisplayMatching({ ...saved, ...windowSize })
      return clampPetPosition(saved, windowSize, display.workArea)
    }
  }
  const cursor = screen.getCursorScreenPoint()
  return bottomRightPosition(screen.getDisplayNearestPoint(cursor).workArea, windowSize)
}

// 把整窗收进它所在/最近的显示器工作区。混合 DPI 多屏下，拖动或保存的位置
// 可能落在工作区外（副屏负坐标、跨屏换算误差），窗口会只剩一角甚至完全看不见。
function clampToDisplay() {
  const [x, y] = win.getPosition()
  const { width, height } = win.getBounds()
  const display = screen.getDisplayMatching({ x, y, width, height })
  return clampPetPosition({ x, y }, { width, height }, display.workArea)
}

function ensurePetVisible() {
  if (!win || win.isDestroyed()) return
  const [x, y] = win.getPosition()
  let next
  let reason
  if (isPetVisible({ x, y }, windowSize, screen.getAllDisplays())) {
    next = clampToDisplay()
    reason = 'clamp'
  } else {
    const cursor = screen.getCursorScreenPoint()
    next = bottomRightPosition(screen.getDisplayNearestPoint(cursor).workArea, windowSize)
    reason = 'fallback'
  }
  if (next.x === x && next.y === y) return
  logEvent('ensure-visible', {
    reason,
    from: [x, y],
    to: [next.x, next.y],
    cursor: screen.getCursorScreenPoint(),
    displays: displaySnapshot(),
  })
  win.setPosition(next.x, next.y, false)
  settings.x = next.x
  settings.y = next.y
  saveSettings()
}

function createWindow() {
  windowSize = computeWindowSize()
  const position = initialPosition()

  win = new BrowserWindow({
    width: windowSize.width,
    height: windowSize.height,
    x: position.x,
    y: position.y,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: settings.pin,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    roundedCorners: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  })

  win.setMenuBarVisibility(false)
  win.setAlwaysOnTop(settings.pin)
  win.setIgnoreMouseEvents(true, { forward: true })
  logEvent('window-create', {
    bounds: win.getBounds(),
    windowSize,
    alwaysOnTop: settings.pin,
    displays: displaySnapshot(),
  })
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))

  win.once('ready-to-show', () => {
    win.showInactive()
    send('state:update', snapshot)
  })

  win.webContents.on('did-finish-load', () => {
    send('state:update', snapshot)
    send('settings:update', publicSettings())
    send('pin:update', settings.pin)
  })

  win.on('show', () => {
    updateMousePassthrough()
  })

  win.on('hide', () => {
    setIgnoreMouse(true)
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())

  // 渲染进程崩了窗口会停在最后一帧（看起来像状态卡住）；直接重载，让宠物自己恢复。
  win.webContents.on('render-process-gone', (_event, details) => {
    logEvent('render-gone', { reason: details.reason, exitCode: details.exitCode })
    if (quitting || win.isDestroyed()) return
    win.reload()
  })
  win.on('unresponsive', () => logEvent('render-unresponsive', {}))

  win.on('hide', () => stopDragging(false))

  win.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    win.hide()
    updateTray()
  })
}

function publicSettings() {
  return {
    host: settings.host,
    port: settings.port,
    token: settings.token,
    intervalSec: settings.intervalSec,
    pin: settings.pin,
  }
}

function openLogFolder() {
  const target = logger ? path.dirname(logger.file) : app.getPath('userData')
  Promise.resolve(shell.openPath(target)).catch((error) => {
    logEvent('log-open-failed', { message: String(error) })
  })
}

function send(channel, payload) {
  if (!win || win.isDestroyed()) return
  try {
    win.webContents.send(channel, payload)
  } catch (error) {
    // 渲染进程崩溃/重建期间 send 会抛错；吞掉它，否则轮询循环会被打断。
    logEvent('send-failed', { channel, message: String(error) })
  }
}

function showWindow() {
  if (!win || win.isDestroyed()) return
  ensurePetVisible()
  win.showInactive()
  if (settings.pin) win.setAlwaysOnTop(true)
}

function watchDisplays() {
  const recheck = (kind, display) => {
    logEvent('display-change', { kind, display: display || null })
    if (!win || win.isDestroyed() || dragLoop !== null) return
    ensurePetVisible()
  }
  screen.on('display-added', (event, display) => recheck('added', display))
  screen.on('display-removed', (event, display) => recheck('removed', display))
  screen.on('display-metrics-changed', (event, display, changedMetrics) =>
    recheck('metrics', { changedMetrics, display }))
}

function describeSnapshot(snap) {
  if (snap.connection === 'offline') return 'DSH 宠物 · 未连接'
  if (snap.connection === 'connecting') return 'DSH 宠物 · 连接中'
  if (snap.state === 'confirm') return `DSH 宠物 · ${snap.pending} 个待确认`
  if (snap.state === 'working') return `DSH 宠物 · ${snap.running} 个工作中`
  return 'DSH 宠物 · 空闲'
}

function updateTray() {
  if (!tray || tray.isDestroyed()) return
  try {
    tray.setToolTip(describeSnapshot(snapshot))
  } catch (error) {
    logEvent('tray-failed', { message: String(error) })
  }
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'assets', 'tray.png')
  let image = nativeImage.createFromPath(iconPath)
  if (image.isEmpty()) {
    image = nativeImage.createEmpty()
  } else {
    image = image.resize({ width: 16, height: 16 })
  }

  tray = new Tray(image)
  tray.setToolTip(describeSnapshot(snapshot))

  const rebuild = () => {
    const menu = Menu.buildFromTemplate([
      {
        label: '打开面板',
        click: () => {
          showWindow()
          send('ui:open-panel')
        },
      },
      {
        label: '立即刷新',
        click: () => {
          refreshNow()
        },
      },
      { type: 'separator' },
      {
        label: '始终置顶',
        type: 'checkbox',
        checked: settings.pin,
        click: (item) => {
          setPin(item.checked)
          rebuild()
        },
      },
      { type: 'separator' },
      {
        label: '打开日志目录',
        click: () => openLogFolder(),
      },
      {
        label: '隐藏宠物',
        click: () => {
          if (win && !win.isDestroyed()) win.hide()
        },
      },
      {
        label: '退出',
        click: () => {
          quitting = true
          app.quit()
        },
      },
    ])
    tray.setContextMenu(menu)
  }

  tray.on('click', () => {
    if (!win || win.isDestroyed()) return
    if (win.isVisible()) win.hide()
    else showWindow()
  })

  rebuild()
}

function setPin(value) {
  settings.pin = Boolean(value)
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(settings.pin)
  logEvent('pin', { value: settings.pin })
  saveSettings()
  send('pin:update', settings.pin)
  updateTray()
}

function buildContextMenu() {
  return Menu.buildFromTemplate([
    {
      label: '打开面板',
      click: () => {
        showWindow()
        send('ui:open-panel')
      },
    },
    {
      label: '立即刷新',
      click: () => {
        refreshNow()
      },
    },
    { type: 'separator' },
    {
      label: '始终置顶',
      type: 'checkbox',
      checked: settings.pin,
      click: (item) => setPin(item.checked),
    },
    {
      label: '设置',
      click: () => {
        showWindow()
        send('ui:open-settings')
      },
    },
    {
      label: '打开日志目录',
      click: () => openLogFolder(),
    },
    { type: 'separator' },
    {
      label: '隐藏宠物',
      click: () => {
        if (win && !win.isDestroyed()) win.hide()
      },
    },
    {
      label: '退出',
      click: () => {
        quitting = true
        app.quit()
      },
    },
  ])
}

function applySnapshot(next) {
  const previous = snapshot
  snapshot = next
  if (
    previous.connection !== next.connection ||
    previous.state !== next.state ||
    previous.pending !== next.pending ||
    previous.running !== next.running
  ) {
    // 只有真正换状态才写一行，方便事后从 pet.log 判断宠物有没有跟上 DSH。
    logEvent('state-change', {
      from: {
        connection: previous.connection,
        state: previous.state,
        pending: previous.pending,
        running: previous.running,
      },
      to: {
        connection: next.connection,
        state: next.state,
        pending: next.pending,
        running: next.running,
      },
      pendingSessions: next.sessions
        .filter((session) => session.pending)
        .map((session) => ({ id: session.id, title: session.displayTitle, kinds: session.pendingInput })),
    })
  }
  send('state:update', snapshot)
  updateTray()
}

async function refreshNow(forceList = false) {
  if (pollPromise) return pollPromise

  pollPromise = (async () => {
    try {
      let items = cachedItems
      const listIsStale = forceList || cachedItems.length === 0 || Date.now() - cachedAt >= LIST_TTL_MS
      if (listIsStale) {
        items = await client.listSessions()
        cachedItems = items
        cachedAt = Date.now()
      }

      const targets = new Map()
      const recent = items
        .filter((item) => item && typeof item.sessionId === 'string' && (!item.blank || item.running))
        .sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0))
        .slice(0, STATE_TARGET_LIMIT)

      for (const item of recent) targets.set(item.sessionId, item)
      for (const item of items) {
        if (item.running) targets.set(item.sessionId, item)
      }

      const states = new Map()
      await mapLimit([...targets.values()], 4, async (item) => {
        try {
          states.set(item.sessionId, await client.sessionState(item.sessionId))
        } catch {
          states.set(item.sessionId, null)
        }
      })

      applySnapshot(buildSnapshot(items, states))
    } catch (error) {
      const text = connectionErrorText(error)
      logEvent('poll-error', { message: text.message, hint: text.hint })
      applySnapshot({
        connection: 'offline',
        state: 'offline',
        running: 0,
        pending: 0,
        total: 0,
        sessions: [],
        message: text.message,
        hint: text.hint,
        updatedAt: Date.now(),
      })
    }
    return snapshot
  })()

  try {
    return await pollPromise
  } finally {
    pollPromise = null
  }
}

// 轮询必须自己保证「下一拍一定排上」。任何一次抓取、渲染或托盘调用出异常都不能
// 让循环停在这里，否则宠物会永远停在上一帧（典型表现：确认完了还一直显示待确认）。
function pollOnce() {
  return runPollCycle(
    () => refreshNow(),
    (error) => logEvent('poll-cycle-failed', { message: String(error) }),
    schedulePoll,
  )
}

function schedulePoll() {
  clearTimeout(pollTimer)
  const base = Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, settings.intervalSec * 1000))
  const delay = snapshot.connection === 'offline' ? Math.max(5000, base) : base
  pollTimer = setTimeout(pollOnce, delay)
}

function startPolling() {
  clearTimeout(pollTimer)
  void pollOnce()
}

ipcMain.on('app:open-log-folder', () => openLogFolder())

ipcMain.on('app:renderer-log', (_event, payload) => {
  if (!payload || typeof payload !== 'object') return
  logEvent('renderer', payload)
})

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  platform: process.platform,
  logFile: logger ? logger.file : null,
}))

ipcMain.handle('state:get', () => snapshot)

ipcMain.handle('state:refresh', async () => {
  return refreshNow(true)
})

ipcMain.handle('settings:get', () => publicSettings())

ipcMain.handle('settings:test', async (_event, form) => {
  try {
    const candidate = new DshClient({
      host: form.host,
      port: form.port,
      token: form.token,
      timeoutMs: 6000,
    })
    const result = await candidate.ping()
    return { ok: true, sessions: result.sessions, message: `连接成功，读取到 ${result.sessions} 个会话。` }
  } catch (error) {
    const text = connectionErrorText(error)
    return { ok: false, message: text.message, hint: text.hint }
  }
})

ipcMain.handle('settings:save', async (_event, form) => {
  const host = String(form.host || '').trim()
  const port = Number(form.port)
  if (host === '' || !Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, message: '地址和端口不完整。' }
  }

  const intervalSec = Math.min(30, Math.max(1, Math.round(Number(form.intervalSec) || 2)))
  const token = String(form.token || '').trim()

  settings = { ...settings, host, port, token, intervalSec }
  logEvent('settings-save', { host, port, intervalSec, hasToken: token !== '' })
  client = makeClient(settings)
  cachedItems = []
  cachedAt = 0
  saveSettings()
  send('settings:update', publicSettings())

  if (pollPromise) {
    try { await pollPromise } catch {}
  }
  const snap = await refreshNow(true)
  return { ok: true, snapshot: snap }
})

ipcMain.handle('app:open-dsh', async (_event, sessionId) => {
  if (!client) return { ok: false, message: '还没有连接 DSH。' }
  try {
    await shell.openExternal(client.webUrl)
    return { ok: true }
  } catch (error) {
    return { ok: false, message: '打开浏览器失败。' }
  }
})

ipcMain.handle('app:hide', () => {
  if (win && !win.isDestroyed()) win.hide()
})

ipcMain.handle('app:quit', () => {
  quitting = true
  app.quit()
})

ipcMain.handle('window:toggle-pin', () => {
  setPin(!settings.pin)
  return settings.pin
})

ipcMain.handle('window:focus', () => {
  if (win && !win.isDestroyed()) {
    setIgnoreMouse(false)
    win.focus()
  }
})

function setIgnoreMouse(ignore) {
  if (!win || win.isDestroyed()) return
  const next = Boolean(ignore)
  if (next === mouseIgnored) return
  mouseIgnored = next
  win.setIgnoreMouseEvents(next, { forward: true })
  logEvent('passthrough', { ignore: next, cursor: screen.getCursorScreenPoint() })
}

function updateMousePassthrough() {
  if (!win || win.isDestroyed() || !win.isVisible()) return
  if (dragLoop !== null) {
    setIgnoreMouse(false)
    return
  }

  const bounds = win.getContentBounds()
  const cursor = screen.getCursorScreenPoint()
  const x = cursor.x - bounds.x
  const y = cursor.y - bounds.y
  const padding = 10

  const inside = interactiveRects.some((rect) =>
    x >= rect.x - padding &&
    x <= rect.x + rect.width + padding &&
    y >= rect.y - padding &&
    y <= rect.y + rect.height + padding,
  )

  setIgnoreMouse(!inside)
}

function startCursorWatcher() {
  clearInterval(cursorTimer)
  cursorTimer = setInterval(updateMousePassthrough, 25)
}

ipcMain.on('window:interactive-rects', (_event, rects) => {
  if (!Array.isArray(rects)) return
  interactiveRects = rects
    .filter((rect) => rect && Number.isFinite(rect.x) && Number.isFinite(rect.y) &&
      Number.isFinite(rect.width) && Number.isFinite(rect.height))
    .slice(0, 8)
  updateMousePassthrough()
})

function stopDragging(save) {
  const wasDragging = dragLoop !== null
  if (dragLoop !== null) {
    clearInterval(dragLoop)
    dragLoop = null
  }
  dragCursorPhysical = null
  dragAccumX = 0
  dragAccumY = 0
  if (save && win && !win.isDestroyed()) {
    const [x, y] = win.getPosition()
    settings.x = x
    settings.y = y
    saveSettings()
    ensurePetVisible()
  }
  if (wasDragging && win && !win.isDestroyed()) {
    logEvent('drag-end', { save: Boolean(save), position: win.getPosition() })
  }
  updateMousePassthrough()
}

// Windows 的 DIP 坐标是「按显示器缩放」的，跨不同缩放的显示器时，
// 用「光标绝对 DIP - 窗口绝对 DIP」这种算法会让窗口在边界上跳错位置。
// 这里改成物理像素增量：光标物理位移 / 窗口当前所在屏的 scaleFactor，
// 累加成 DIP 位移后逐步应用；每帧位移与窗口实际位置无关，误差不累积。
// 返回 { point, physical }。physical 为 true 时 point 是硬件像素，
// 需要除以窗口所在屏的 scaleFactor 才能换成 DIP 位移；否则 point 已经是 DIP。
function readCursor() {
  const raw = screen.getCursorScreenPoint()
  if (typeof screen.dipToScreenPoint !== 'function') return { point: raw, physical: false }
  try {
    return { point: screen.dipToScreenPoint(raw), physical: true }
  } catch {
    return { point: raw, physical: false }
  }
}

function windowScaleFactor() {
  const display = screen.getDisplayMatching(win.getBounds())
  const scale = display && Number.isFinite(display.scaleFactor) ? display.scaleFactor : 1
  return scale > 0 ? scale : 1
}

function logEvent(event, data) {
  if (!logger) return
  logger.log(event, data)
}

function displaySnapshot() {
  return screen.getAllDisplays().map((display) => ({
    id: display.id,
    scale: display.scaleFactor,
    bounds: display.bounds,
    workArea: display.workArea,
  }))
}

ipcMain.on('window:drag-start', () => {
  if (!win || win.isDestroyed()) return
  setIgnoreMouse(false)
  stopDragging(false)

  const cursor = readCursor()
  dragCursorPhysical = cursor.point
  dragAccumX = 0
  dragAccumY = 0
  dragStartedAt = Date.now()

  const bounds = win.getBounds()
  logEvent('drag-start', {
    bounds,
    scale: windowScaleFactor(),
    cursor: cursor.point,
    cursorIsPhysical: cursor.physical,
    cursorDip: screen.getCursorScreenPoint(),
    displays: displaySnapshot(),
  })

  dragLoop = setInterval(() => {
    if (!dragCursorPhysical || !win || win.isDestroyed()) {
      stopDragging(false)
      return
    }
    if (Date.now() - dragStartedAt > 60000) {
      stopDragging(true)
      return
    }

    const cursor = readCursor()
    const scale = cursor.physical ? windowScaleFactor() : 1

    // 物理位移换算成 DIP 位移，余数留在累加器里，避免 1.5x 屏上每帧都差半个像素。
    const stepX = stepFromPhysicalDelta(dragAccumX, cursor.point.x - dragCursorPhysical.x, scale)
    const stepY = stepFromPhysicalDelta(dragAccumY, cursor.point.y - dragCursorPhysical.y, scale)
    dragCursorPhysical = cursor.point
    dragAccumX = stepX.remainder
    dragAccumY = stepY.remainder
    if (stepX.step === 0 && stepY.step === 0) return

    const [currentX, currentY] = win.getPosition()
    win.setPosition(currentX + stepX.step, currentY + stepY.step, false)
    logEvent('drag-move', {
      cursor: cursor.point,
      cursorIsPhysical: cursor.physical,
      scale,
      from: [currentX, currentY],
      step: [stepX.step, stepY.step],
    })
  }, 16)
})

ipcMain.on('window:drag-end', () => {
  stopDragging(true)
})

ipcMain.on('app:context-menu', () => {
  buildContextMenu().popup({ window: win })
})

app.on('before-quit', () => {
  quitting = true
  logEvent('app-quit', { position: win && !win.isDestroyed() ? win.getPosition() : null })
  stopDragging(false)
  clearInterval(cursorTimer)
  clearTimeout(pollTimer)
  if (win && !win.isDestroyed()) {
    const [x, y] = win.getPosition()
    settings.x = x
    settings.y = y
  }
  saveSettings()
  if (logger) logger.flush()
})

app.on('window-all-closed', () => {
  // 宠物常驻托盘，不随窗口关闭退出。
})
