'use strict'

const { DshError } = require('./dsh-client')

const STATE_ORDER = { confirm: 0, working: 1, idle: 2 }

function shortPath(value) {
  const path = String(value || '').replace(/[\\/]+$/, '')
  if (path === '') return ''
  const parts = path.split(/[\\/]/).filter(Boolean)
  if (parts.length <= 2) return path
  return `…/${parts.slice(-2).join('/')}`
}

function titleOf(item) {
  const projected = item && item.projections && item.projections.values
  const title = projected && projected.title
  if (typeof title === 'string' && title.trim() !== '') return title.trim()

  const base = shortPath(item && item.cwd)
  if (base !== '') return base.split('/').pop()
  return '未命名会话'
}

function pendingLabel(kinds) {
  if (kinds.includes('approval')) return '等待权限确认'
  if (kinds.includes('question')) return '等待你回答'
  return '等待你处理'
}

function normalizeSession(item, state) {
  const pendingInput = Array.isArray(state && state.pendingInput) ? state.pendingInput : []
  const running = state ? Boolean(state.running) : Boolean(item.running)
  const isSubagent = item.origin === 'subagent'
  return {
    id: String(item.sessionId),
    title: titleOf(item),
    displayTitle: isSubagent ? `子会话 · ${titleOf(item)}` : titleOf(item),
    cwd: typeof item.cwd === 'string' ? item.cwd : '',
    shortCwd: shortPath(item.cwd),
    running,
    pendingInput,
    pending: pendingInput.length > 0,
    pendingLabel: pendingInput.length > 0 ? pendingLabel(pendingInput) : '',
    state: pendingInput.length > 0 ? 'confirm' : running ? 'working' : 'idle',
    updatedAt: Number(item.updatedAt || 0),
    origin: isSubagent ? 'subagent' : 'session',
    parentSessionId: item.parentSessionId || null,
    isSubagent,
    blank: Boolean(item.blank),
  }
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  const runners = new Array(Math.min(limit, items.length)).fill(null).map(async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

function connectionErrorText(error) {
  const reason = error instanceof DshError ? error.code : 'unknown'
  let message = '连接不上 DSH，请检查地址和端口。'
  let hint = '确认 DSH 正在运行，并且这台机器能访问它的端口。'

  if (reason === 'unauthorized') {
    message = '这台 DSH 需要访问令牌。'
    hint = '在设置里粘贴 DSH 启动日志中 token= 后面的那串字符。'
  } else if (reason === 'auth') {
    message = '访问令牌失效了。'
    hint = '重新复制 DSH 启动日志里的 token，再保存一次。'
  } else if (reason === 'network') {
    message = '连接不上 DSH。'
    hint = '检查地址、端口，以及两台机器是否在同一网络。'
  } else if (reason === 'config') {
    message = error.message
    hint = '地址填 IP 或主机名，端口填 1 到 65535 之间的数字。'
  } else if (reason === 'protocol' || reason === 'http' || reason === 'rpc') {
    message = 'DSH 暂时无法响应。'
    hint = '确认 DSH 版本正常，稍后再试。'
  }

  return { message, hint }
}

function offlineSnapshot(error) {
  const text = connectionErrorText(error)
  return {
    connection: 'offline',
    state: 'offline',
    running: 0,
    pending: 0,
    total: 0,
    sessions: [],
    message: text.message,
    hint: text.hint,
    updatedAt: Date.now(),
  }
}

function buildSnapshot(items, states, options = {}) {
  const limit = Number.isFinite(options.sessionLimit) ? options.sessionLimit : 12

  const sessions = items
    .filter((item) => item && typeof item.sessionId === 'string')
    .map((item) => normalizeSession(item, states.get(item.sessionId)))

  const pending = sessions.filter((session) => session.pending)
  const running = sessions.filter((session) => session.running)
  const runningIds = new Set(running.map((session) => session.id))
  const activeRunning = running.filter(
    (session) => !session.isSubagent || !runningIds.has(session.parentSessionId),
  )

  const visible = sessions
    .filter((session) => session.pending || session.running || !session.blank)
    .filter((session) => !session.isSubagent || session.pending)
    .sort((left, right) => {
      const order = STATE_ORDER[left.state] - STATE_ORDER[right.state]
      if (order !== 0) return order
      return right.updatedAt - left.updatedAt
    })
    .slice(0, limit)

  return {
    connection: 'online',
    state: pending.length > 0 ? 'confirm' : activeRunning.length > 0 ? 'working' : 'idle',
    running: activeRunning.length,
    pending: pending.length,
    total: sessions.length,
    sessions: visible,
    message: '',
    hint: '',
    updatedAt: Date.now(),
  }
}

async function collectSnapshot(client, options = {}) {
  let items
  try {
    items = await client.listSessions()
  } catch (error) {
    if (error instanceof DshError) return offlineSnapshot(error)
    throw error
  }

  const runningItems = items.filter((item) => item && item.running)
  const states = new Map()

  await mapLimit(runningItems, 4, async (item) => {
    try {
      states.set(item.sessionId, await client.sessionState(item.sessionId))
    } catch (error) {
      states.set(item.sessionId, null)
    }
  })

  return buildSnapshot(items, states, options)
}

module.exports = {
  buildSnapshot,
  collectSnapshot,
  connectionErrorText,
  normalizeSession,
  shortPath,
  titleOf,
  mapLimit,
}
