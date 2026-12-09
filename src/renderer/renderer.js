'use strict'

const api = window.pet

function logEvent(event, data) {
  if (api && typeof api.log === 'function') api.log(event, data)
}

window.addEventListener('error', (event) => {
  logEvent('renderer-error', { message: event.message, source: event.filename, line: event.lineno })
})
window.addEventListener('unhandledrejection', (event) => {
  logEvent('renderer-rejection', { reason: String(event.reason) })
})

const body = document.body
const layer = document.getElementById('petLayer')
const petEl = document.getElementById('pet')
const petTagEl = document.getElementById('petTag')
const bubbleEl = document.getElementById('bubble')
const panelEl = document.getElementById('panel')
const bubbleTitle = document.getElementById('bubbleTitle')
const bubbleSub = document.getElementById('bubbleSub')
const bubbleTime = document.getElementById('bubbleTime')
const tagText = document.getElementById('tagText')
const tagCount = document.getElementById('tagCount')
const sessionList = document.getElementById('sessionList')
const connAddr = document.getElementById('connAddr')
const connMeta = document.getElementById('connMeta')
const toastEl = document.getElementById('toast')
const testResult = document.getElementById('testResult')
const pinInput = document.getElementById('pinInput')

const GROUP_LABELS = { confirm: '待你确认', working: '猛猛工作中', idle: '最近空闲' }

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
let settings = { host: '127.0.0.1', port: 3080, intervalSec: 2, pin: true }
let toastTimer = 0
let dragging = false
let started = false
let rectsFrame = 0
let rectsTimer = 0

function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]))
}

function showToast(message) {
  toastEl.textContent = message
  toastEl.classList.add('is-open')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toastEl.classList.remove('is-open'), 2400)
}

function relativeTime(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
  const diff = Date.now() - timestamp
  if (diff < 60 * 1000) return '刚刚'
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`
  if (diff < 48 * 60 * 60 * 1000) return '昨天'
  return `${Math.floor(diff / 86400000)} 天前`
}

function updatedLabel(timestamp) {
  const text = relativeTime(timestamp)
  return text === '刚刚' ? '刚刚检查过' : text === '' ? '还没有检查过' : `${text}检查过`
}

function viewState() {
  if (snapshot.connection === 'connecting') return 'connecting'
  if (snapshot.connection === 'offline') return 'offline'
  return snapshot.state
}

function applyBubble() {
  const view = viewState()
  const address = `${settings.host}:${settings.port}`

  if (view === 'connecting') {
    bubbleTitle.textContent = '正在连接 DSH…'
    bubbleSub.textContent = address
    bubbleTime.textContent = '第一次连接'
    tagText.textContent = '连接中'
    tagCount.textContent = '正在找 DSH'
    return
  }

  if (view === 'offline') {
    bubbleTitle.textContent = '连不上 DSH'
    bubbleSub.textContent = snapshot.message || '检查地址、端口和网络'
    bubbleTime.textContent = '重试中…'
    tagText.textContent = '已断开'
    tagCount.textContent = '连接失败'
    return
  }

  if (view === 'confirm') {
    bubbleTitle.textContent = `有 ${snapshot.pending} 个确认在等你`
    bubbleSub.textContent = '处理完才会继续跑'
    bubbleTime.textContent = '需要你处理'
    tagText.textContent = '待确认'
    tagCount.textContent = `${snapshot.pending} 个等你点头`
    return
  }

  if (view === 'working') {
    bubbleTitle.textContent = `${snapshot.running} 个会话猛猛工作中`
    bubbleSub.textContent = '别催，正在干'
    bubbleTime.textContent = updatedLabel(snapshot.updatedAt)
    tagText.textContent = '工作中'
    tagCount.textContent = `${snapshot.running} 个会话在跑`
    return
  }

  bubbleTitle.textContent = '海面很静，都在发呆'
  bubbleSub.textContent = '0 个会话运行中 · 都闲着'
  bubbleTime.textContent = updatedLabel(snapshot.updatedAt)
  tagText.textContent = '空闲'
  tagCount.textContent = '没有会话在跑'
}

function applyConnectionRow() {
  const view = viewState()
  connAddr.textContent = `${settings.host}:${settings.port}`

  if (view === 'offline') {
    connMeta.textContent = '未连接'
  } else if (view === 'connecting') {
    connMeta.textContent = '连接中'
  } else if (snapshot.state === 'confirm') {
    connMeta.textContent = `${snapshot.pending} 个待确认 · ${snapshot.running} 个运行中`
  } else if (snapshot.state === 'working') {
    connMeta.textContent = `${snapshot.running} 个运行中`
  } else {
    connMeta.textContent = '暂无运行中'
  }
}

function sessionMeta(session) {
  const cwd = session.shortCwd || ''
  if (session.pending) {
    return cwd === '' ? session.pendingLabel : `${cwd} · ${session.pendingLabel}`
  }
  if (session.running) return cwd === '' ? '正在忙' : `${cwd} · 正在忙`
  return cwd === '' ? '空闲' : `${cwd} · 空闲`
}

function setSessionHtml(html) {
  const scrollTop = sessionList.scrollTop
  sessionList.innerHTML = html
  sessionList.scrollTop = scrollTop
}

function renderSessions() {
  const view = viewState()

  if (view === 'connecting') {
    setSessionHtml(
      '<div class="connecting-box"><div class="spinner"></div><p>正在读取会话状态…</p></div>',
    )
    return
  }

  if (view === 'offline') {
    setSessionHtml(
      '<div class="offline-box">' +
        `<strong>${esc(snapshot.message || '没有连上 DSH')}</strong>` +
        `<p>${esc(snapshot.hint || '确认地址、端口，以及两台机器是否互通。')}</p>` +
        '<button class="btn" type="button" data-action="settings">检查连接设置</button>' +
      '</div>',
    )
    return
  }

  if (snapshot.sessions.length === 0) {
    setSessionHtml(
      '<div class="empty">' +
        '<div class="empty-title">还没有会话</div>' +
        '<p>在 DSH 里开一个会话，宠物就会动起来。</p>' +
      '</div>',
    )
    return
  }

  const groups = []
  let current = null
  for (const session of snapshot.sessions) {
    if (!current || current.state !== session.state) {
      current = { state: session.state, items: [] }
      groups.push(current)
    }
    current.items.push(session)
  }

  let html = ''
  for (const group of groups) {
    html += `<div class="group-label">${esc(GROUP_LABELS[group.state] || '会话')}</div>`
    for (const session of group.items) {
      const badge = session.pending ? '<span class="s-badge">待确认</span>' : ''
      const time = relativeTime(session.updatedAt)
      html +=
        `<button class="session" type="button" data-s="${esc(session.state)}" data-session-id="${esc(session.id)}">` +
          '<span class="s-dot"></span>' +
          '<span class="s-main">' +
            `<span class="s-title">${esc(session.displayTitle || session.title)}</span>` +
            `<span class="s-meta">${esc(sessionMeta(session))}</span>` +
          '</span>' +
          '<span class="s-side">' +
            (time ? `<span class="s-time">${esc(time)}</span>` : '') +
            badge +
          '</span>' +
        '</button>'
    }
  }
  setSessionHtml(html)
}

function applySnapshot(next) {
  if (!next || typeof next !== 'object') return
  snapshot = next
  body.dataset.state = viewState()
  applyBubble()
  applyConnectionRow()
  renderSessions()
  const openButton = document.getElementById('openDsh')
  openButton.disabled = viewState() === 'offline' || viewState() === 'connecting'
  scheduleInteractiveRects()
}

function setPanel(open) {
  const next = Boolean(open)
  logEvent('panel', { open: next })
  body.classList.toggle('panel-open', next)
  petEl.setAttribute('aria-expanded', String(next))
  if (!next) {
    body.classList.remove('settings-open')
    testResult.textContent = ''
    testResult.classList.remove('is-error')
  }
  scheduleInteractiveRects()
}

function currentForm() {
  return {
    host: document.getElementById('hostInput').value.trim(),
    port: Number(document.getElementById('portInput').value),
    token: document.getElementById('tokenInput').value.trim(),
    intervalSec: Number(document.getElementById('intervalInput').value),
  }
}

function fillSettingsForm() {
  document.getElementById('hostInput').value = settings.host
  document.getElementById('portInput').value = String(settings.port)
  document.getElementById('tokenInput').value = settings.token || ''
  document.getElementById('intervalInput').value = String(settings.intervalSec || 2)
  pinInput.checked = Boolean(settings.pin)
  testResult.textContent = ''
  testResult.classList.remove('is-error')
}

function openSettingsView() {
  fillSettingsForm()
  body.classList.add('settings-open')
  scheduleInteractiveRects()
  api.focusWindow()
  setTimeout(() => document.getElementById('hostInput').focus(), 60)
}

async function openSession(sessionId) {
  const result = await api.openDsh(sessionId)
  if (result && result.ok) {
    showToast('正在浏览器里打开 DSH…')
  } else {
    showToast((result && result.message) || '打开 DSH 失败')
  }
}

async function refresh(showResult) {
  body.classList.add('is-refreshing')
  try {
    const next = await api.refresh()
    if (next) applySnapshot(next)
    if (showResult) {
      if (next && next.connection === 'offline') showToast(next.message || '还是没有连上')
      else showToast('状态已刷新')
    }
  } finally {
    body.classList.remove('is-refreshing')
  }
}

/* ---------- 事件绑定 ---------- */
document.getElementById('closePanel').addEventListener('click', () => setPanel(false))
document.getElementById('backToMain').addEventListener('click', () => {
  body.classList.remove('settings-open')
  scheduleInteractiveRects()
})
document.getElementById('refreshBtn').addEventListener('click', () => refresh(true))
document.getElementById('hidePet').addEventListener('click', () => {
  setPanel(false)
  api.hide()
})
document.getElementById('openSettings').addEventListener('click', openSettingsView)
document.getElementById('openDsh').addEventListener('click', () => {
  if (viewState() !== 'offline' && viewState() !== 'connecting') openSession(null)
  else showToast('还没连上 DSH')
})

sessionList.addEventListener('click', (event) => {
  const action = event.target.closest('[data-action]')
  if (action && action.dataset.action === 'settings') {
    openSettingsView()
    return
  }
  const row = event.target.closest('[data-session-id]')
  if (row) openSession(row.dataset.sessionId)
})

document.getElementById('openLogs').addEventListener('click', () => {
  if (typeof api.openLogFolder === 'function') api.openLogFolder()
  showToast('已打开日志目录')
})

document.getElementById('testConn').addEventListener('click', async () => {
  const form = currentForm()
  testResult.classList.remove('is-error')

  if (form.host === '' || !Number.isInteger(form.port) || form.port < 1 || form.port > 65535) {
    testResult.textContent = '地址或端口不完整。'
    testResult.classList.add('is-error')
    return
  }

  const button = document.getElementById('testConn')
  button.disabled = true
  testResult.textContent = '正在连接…'

  try {
    const result = await api.testConnection(form)
    testResult.textContent = result.ok ? result.message : `${result.message}${result.hint ? ' ' + result.hint : ''}`
    testResult.classList.toggle('is-error', !result.ok)
  } catch {
    testResult.textContent = '测试连接失败，请稍后再试。'
    testResult.classList.add('is-error')
  } finally {
    button.disabled = false
  }
})

document.getElementById('saveSettings').addEventListener('click', async () => {
  const form = currentForm()
  testResult.classList.remove('is-error')

  if (form.host === '' || !Number.isInteger(form.port) || form.port < 1 || form.port > 65535) {
    testResult.textContent = '地址或端口不完整。'
    testResult.classList.add('is-error')
    return
  }

  if (!Number.isInteger(form.intervalSec) || form.intervalSec < 1 || form.intervalSec > 30) {
    testResult.textContent = '刷新间隔填 1 到 30 秒。'
    testResult.classList.add('is-error')
    return
  }

  const button = document.getElementById('saveSettings')
  button.disabled = true
  try {
    const result = await api.saveSettings(form)
    if (!result.ok) {
      testResult.textContent = result.message || '保存失败。'
      testResult.classList.add('is-error')
      return
    }
    settings = { ...settings, ...form }
    body.classList.remove('settings-open')
    if (result.snapshot) applySnapshot(result.snapshot)
    showToast('设置已保存')
  } finally {
    button.disabled = false
  }
})

pinInput.addEventListener('change', async () => {
  const pinned = await api.togglePin()
  settings.pin = Boolean(pinned)
  showToast(settings.pin ? '已置顶' : '已取消置顶')
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (body.classList.contains('settings-open')) {
      body.classList.remove('settings-open')
      scheduleInteractiveRects()
    } else {
      setPanel(false)
    }
  }
})

document.addEventListener('pointerdown', (event) => {
  if (!body.classList.contains('panel-open')) return
  if (layer.contains(event.target)) return
  setPanel(false)
})

/* ---------- 拖动 ---------- */
let drag = null

function bindDraggable(element, options) {
  const config = options || {}

  element.addEventListener('contextmenu', (event) => {
    if (!config.menu) return
    event.preventDefault()
    api.showContextMenu()
  })

  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    drag = {
      id: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      active: false,
      element,
      onTap: config.onTap,
    }
    // 捕获只是为了让 pointerup 尽量回到元素；判拖动全部挂在 window 上，
    // 因此丢失捕获（窗口被主进程移动时很常见）不会打断拖动。
    try {
      element.setPointerCapture(event.pointerId)
    } catch {}
    event.preventDefault()
  })
}

// 判定挂在 window 捕获阶段：指针移出宠物、捕获被系统收回，事件仍然收得到。
window.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.id) return
  if (drag.active) return
  const distance = Math.abs(event.clientX - drag.startClientX) + Math.abs(event.clientY - drag.startClientY)
  if (distance <= 5) return
  drag.active = true
  dragging = true
  layer.classList.add('is-dragging')
  logEvent('drag-trigger', { distance, x: event.clientX, y: event.clientY })
  api.dragStart()
}, true)

function endDrag(event, cancelled) {
  if (!drag) return
  if (event && Number.isInteger(event.pointerId) && event.pointerId !== drag.id) return
  const wasActive = drag.active
  const onTap = drag.onTap
  const elementId = drag.element ? drag.element.id : ''
  drag = null
  if (wasActive) {
    dragging = false
    layer.classList.remove('is-dragging')
    logEvent('drag-end-renderer', { cancelled: Boolean(cancelled) })
    api.dragEnd()
    scheduleInteractiveRects()
  } else if (!cancelled && onTap) {
    logEvent('tap', { element: elementId })
    onTap()
  }
}

// 兜底：pointerup 若没落在拖动元素上（捕获失效/窗口被移出光标），仍然结束拖动并保存位置。
window.addEventListener('pointerup', (event) => endDrag(event, false), true)
window.addEventListener('pointercancel', (event) => endDrag(event, true), true)
window.addEventListener('blur', () => endDrag(null, true))

bindDraggable(petEl, {
  menu: true,
  onTap: () => setPanel(!body.classList.contains('panel-open')),
})

bindDraggable(bubbleEl, {
  menu: true,
  onTap: () => setPanel(!body.classList.contains('panel-open')),
})

bindDraggable(petTagEl, {
  menu: true,
  onTap: () => setPanel(!body.classList.contains('panel-open')),
})

/* ---------- 点击穿透 ---------- */
function scheduleInteractiveRects() {
  if (rectsFrame !== 0) cancelAnimationFrame(rectsFrame)
  rectsFrame = requestAnimationFrame(() => {
    rectsFrame = 0
    updateInteractiveRects()
    clearTimeout(rectsTimer)
    rectsTimer = setTimeout(updateInteractiveRects, 280)
  })
}

function pushRect(rects, element) {
  const rect = element.getBoundingClientRect()
  if (rect.width > 1 && rect.height > 1) {
    rects.push({
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    })
  }
}

function updateInteractiveRects() {
  if (typeof api.setInteractiveRects !== 'function') return
  const rects = []
  pushRect(rects, petEl)
  pushRect(rects, petTagEl)
  if (body.classList.contains('panel-open')) pushRect(rects, panelEl)
  else pushRect(rects, bubbleEl)
  api.setInteractiveRects(rects)
}

window.addEventListener('resize', scheduleInteractiveRects)

/* ---------- 主进程事件 ---------- */
api.onSnapshot(applySnapshot)
api.onSettings((next) => {
  settings = { ...settings, ...next }
  applyConnectionRow()
  applyBubble()
})
api.onPin((value) => {
  settings.pin = Boolean(value)
  pinInput.checked = settings.pin
})
api.onOpenPanel(() => setPanel(true))
api.onOpenSettings(() => {
  setPanel(true)
  openSettingsView()
})

/* ---------- 启动 ---------- */
async function start() {
  if (started) return
  started = true
  try {
    const loaded = await api.getSettings()
    if (loaded) settings = { ...settings, ...loaded }
  } catch {
    // 使用默认值
  }
  try {
    const initial = await api.getSnapshot()
    if (initial) applySnapshot(initial)
    else applySnapshot(snapshot)
  } catch {
    applySnapshot(snapshot)
  }
  applyConnectionRow()
  applyBubble()
  renderSessions()
  scheduleInteractiveRects()
  loadAppInfo()
}

async function loadAppInfo() {
  if (typeof api.getAppInfo !== 'function') return
  try {
    const info = await api.getAppInfo()
    if (info) {
      document.getElementById('appInfo').textContent =
        `版本 ${info.version} · Electron ${info.electron} · ${info.platform}`
    }
  } catch {
    // 版本信息拿不到不影响使用
  }
}

start()
