'use strict'

const { randomUUID } = require('node:crypto')

class DshError extends Error {
  constructor(code, message, details) {
    super(message)
    this.name = 'DshError'
    this.code = code
    this.details = details
  }
}

function normalizeHost(host) {
  return String(host || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
}

function normalizePort(port) {
  const value = Number(String(port).trim())
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new DshError('config', '端口需要是 1 到 65535 之间的整数')
  }
  return value
}

class DshClient {
  constructor(options = {}) {
    this.host = normalizeHost(options.host || '127.0.0.1')
    if (this.host === '') throw new DshError('config', '请填写 DSH 地址')
    this.port = normalizePort(options.port == null ? 3080 : options.port)
    this.token = String(options.token || '').trim()
    this.timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 6000
    this.cookie = ''
  }

  get origin() {
    return `http://${this.host}:${this.port}`
  }

  get webUrl() {
    if (this.token === '') return `${this.origin}/`
    return `${this.origin}/?token=${encodeURIComponent(this.token)}`
  }

  async ensureAuth() {
    if (this.token === '') return
    if (this.cookie !== '') return

    let response
    try {
      response = await fetch(`${this.origin}/connect?token=${encodeURIComponent(this.token)}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (error) {
      throw new DshError('network', '连接不上 DSH', error)
    }

    const cookies = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean)

    if (cookies.length === 0) {
      if (response.status === 401 || response.status === 403) {
        throw new DshError('unauthorized', '访问令牌无效或已过期')
      }
      throw new DshError('auth', 'DSH 没有返回登录状态')
    }

    this.cookie = cookies.map((item) => item.split(';')[0]).join('; ')
  }

  async request(endpoint, args, retryAuth = true) {
    await this.ensureAuth()

    const rpcId = randomUUID()
    const headers = { 'content-type': 'application/json' }
    if (this.cookie !== '') headers.cookie = this.cookie

    let response
    try {
      response = await fetch(`${this.origin}/api/${endpoint}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          type: 'client-request',
          rpcId,
          method: endpoint,
          payload: { args },
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (error) {
      throw new DshError('network', '连接不上 DSH', error)
    }

    if (response.status === 401) {
      this.cookie = ''
      if (this.token !== '' && retryAuth) {
        return this.request(endpoint, args, false)
      }
      throw new DshError('unauthorized', '需要访问令牌')
    }

    if (!response.ok) {
      throw new DshError('http', `DSH 返回了 HTTP ${response.status}`)
    }

    let envelope
    try {
      envelope = await response.json()
    } catch (error) {
      throw new DshError('protocol', 'DSH 返回了无法解析的数据', error)
    }

    if (!envelope || envelope.type !== 'server-response' || envelope.rpcId !== rpcId) {
      throw new DshError('protocol', 'DSH 返回了无法识别的响应')
    }

    const result = envelope.result
    if (!result || result.ok !== true) {
      const error = result && result.error ? result.error : {}
      throw new DshError(
        String(error.code || 'rpc'),
        String(error.message || 'DSH 处理请求失败'),
        error.details,
      )
    }

    return result.value
  }

  async listSessions() {
    const value = await this.request('session/list', { _request: {} })
    return Array.isArray(value && value.items) ? value.items : []
  }

  async sessionState(sessionId) {
    return this.request('session/state', { request: { sessionId } })
  }

  async ping() {
    const items = await this.listSessions()
    return { sessions: items.length }
  }
}

module.exports = { DshClient, DshError, normalizeHost, normalizePort }
