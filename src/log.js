'use strict'

const fs = require('node:fs')

const DEFAULT_MAX_BYTES = 1024 * 1024
const FLUSH_DELAY_MS = 250
const FLUSH_LINES = 400

function stamp() {
  const now = new Date()
  const pad = (value, width) => String(value).padStart(width || 2, '0')
  const offsetMinutes = -now.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const offsetHours = pad(Math.floor(Math.abs(offsetMinutes) / 60))
  const offsetRest = pad(Math.abs(offsetMinutes) % 60)
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)} ` +
    `${sign}${offsetHours}:${offsetRest}`
}

// 异步批量追加的调试日志：拖动每帧都会写，但真正落盘按 250ms 或 400 行合并一次，
// 不打断 16ms 的拖动循环。超过 maxBytes 时把当前文件改名成 <file>.1（旧的 .1 丢弃）。
function createLogger(file, options) {
  const config = options || {}
  const maxBytes = Number.isFinite(config.maxBytes) ? config.maxBytes : DEFAULT_MAX_BYTES

  let buffer = []
  let timer = null
  let writing = false

  function rotateIfNeeded() {
    try {
      const stat = fs.statSync(file)
      if (stat.size < maxBytes) return
      const backup = file + '.1'
      fs.rmSync(backup, { force: true })
      fs.renameSync(file, backup)
    } catch {
      // 文件还不存在或没权限，跳过轮转
    }
  }

  function drain() {
    if (writing || buffer.length === 0) return
    rotateIfNeeded()
    const chunk = buffer.join('\n') + '\n'
    buffer = []
    writing = true
    fs.appendFile(file, chunk, (error) => {
      writing = false
      if (error) console.error('[log] append failed', error)
      if (buffer.length > 0) drain()
    })
  }

  function schedule() {
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      drain()
    }, FLUSH_DELAY_MS)
  }

  function log(event, data) {
    const body = data === undefined ? '' : ' ' + JSON.stringify(data)
    buffer.push(`${stamp()} [${event}]${body}`)
    if (buffer.length >= FLUSH_LINES) {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      drain()
      return
    }
    schedule()
  }

  function flush() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (buffer.length === 0) return
    rotateIfNeeded()
    const chunk = buffer.join('\n') + '\n'
    buffer = []
    try {
      fs.appendFileSync(file, chunk)
    } catch (error) {
      console.error('[log] flush failed', error)
    }
  }

  return { file, log, flush }
}

module.exports = { createLogger, DEFAULT_MAX_BYTES }
