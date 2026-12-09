'use strict'

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createLogger } = require('../src/log')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-log-'))
const file = path.join(dir, 'pet.log')

const logger = createLogger(file, { maxBytes: 1024 })
logger.log('boot', { version: '0.1.4', platform: 'win32' })
logger.log('drag-move', { step: [1, -2] })
logger.flush()

const first = fs.readFileSync(file, 'utf8')
assert.ok(first.includes('[boot]'), '应写入事件名')
assert.ok(first.includes('"version":"0.1.4"'), '应写入结构化数据')
assert.ok(first.includes('[drag-move]'), '应写入后续事件')
assert.ok(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} [+-]\d{2}:\d{2} \[/.test(first), '每行应带本地时间戳')

// 轮转：写满超过 maxBytes 后旧文件改名 .1，新文件从空开始
logger.log('big', { text: 'x'.repeat(300) })
logger.flush()
logger.log('big', { text: 'y'.repeat(300) })
logger.flush()
logger.log('big', { text: 'z'.repeat(300) })
logger.flush()
logger.log('big', { text: 'w'.repeat(300) })
logger.flush()

assert.ok(fs.existsSync(file + '.1'), '超过上限应轮转出 .1 文件')
assert.ok(fs.statSync(file).size < 1024, '轮转后当前文件应重新开始')
assert.ok(fs.readFileSync(file + '.1', 'utf8').includes('"text":"x'), '.1 应保留轮转前内容')
assert.ok(fs.readFileSync(file, 'utf8').includes('"text":"w'), '轮转后新写入应落在当前文件')

fs.rmSync(dir, { recursive: true, force: true })
console.log('log tests: 时间戳、结构化字段与轮转 passed')