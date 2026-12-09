'use strict'

// 需要本机或局域网里已运行的 DSH。设置 DSH_TOKEN（以及可选的 DSH_HOST / DSH_PORT）。
const assert = require('node:assert')
const { DshClient } = require('../src/dsh-client')
const { collectSnapshot } = require('../src/aggregate')

const token = process.env.DSH_TOKEN || ''
if (token === '') {
  console.log('skip: 没有设置 DSH_TOKEN')
  process.exit(0)
}

;(async () => {
  const client = new DshClient({
    host: process.env.DSH_HOST || '127.0.0.1',
    port: Number(process.env.DSH_PORT || 3080),
    token,
  })

  const snapshot = await collectSnapshot(client)
  assert.equal(snapshot.connection, 'online')
  assert.ok(['idle', 'working', 'confirm'].includes(snapshot.state))
  assert.ok(Array.isArray(snapshot.sessions))

  console.log(
    `client test passed: ${snapshot.sessions.length} visible sessions, ` +
    `${snapshot.running} running, ${snapshot.pending} pending, state=${snapshot.state}`,
  )
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
