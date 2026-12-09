'use strict'

const assert = require('node:assert')
const { collectSnapshot } = require('../src/aggregate')
const { DshError } = require('../src/dsh-client')

function item(id, extra = {}) {
  return {
    sessionId: id,
    title: extra.title || id,
    cwd: '/root/demo',
    updatedAt: Date.now(),
    running: false,
    blank: false,
    projections: { values: { title: extra.title || id } },
    ...extra,
  }
}

function client(items, states = {}) {
  return {
    listSessions: async () => items,
    sessionState: async (id) => states[id] || { running: false, pendingInput: [] },
  }
}

async function main() {
  const idle = await collectSnapshot(client([item('a')]))
  assert.equal(idle.state, 'idle')
  assert.equal(idle.running, 0)

  const working = await collectSnapshot(
    client([item('a', { running: true })], { a: { running: true, pendingInput: [] } }),
  )
  assert.equal(working.state, 'working')
  assert.equal(working.running, 1)

  const confirm = await collectSnapshot(
    client([item('a', { running: true })], { a: { running: true, pendingInput: ['approval'] } }),
  )
  assert.equal(confirm.state, 'confirm')
  assert.equal(confirm.pending, 1)
  assert.equal(confirm.sessions[0].pendingLabel, '等待权限确认')

  const question = await collectSnapshot(
    client([item('a', { running: true })], { a: { running: true, pendingInput: ['question'] } }),
  )
  assert.equal(question.state, 'confirm')
  assert.equal(question.sessions[0].pendingLabel, '等待你回答')

  const blank = await collectSnapshot(client([item('blank', { blank: true })]))
  assert.equal(blank.sessions.length, 0, '空白会话不应出现在列表里')

  const parentRunning = item('parent', { running: true })
  const childRunning = item('child', { running: true, origin: 'subagent', parentSessionId: 'parent' })
  const childIdle = item('child-idle', { origin: 'subagent', parentSessionId: 'parent' })
  const tree = await collectSnapshot(
    client([parentRunning, childRunning, childIdle], {
      parent: { running: true, pendingInput: [] },
      child: { running: true, pendingInput: [] },
    }),
  )
  assert.equal(tree.running, 1, '子会话跟着父会话计数一次')
  assert.equal(tree.sessions.length, 1)
  assert.equal(tree.sessions[0].id, 'parent')

  const off = await collectSnapshot({
    listSessions: async () => {
      throw new DshError('network', 'offline')
    },
  })
  assert.equal(off.connection, 'offline')
  assert.match(off.message, /连接不上 DSH/)

  console.log('aggregate tests: 8 checks passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
