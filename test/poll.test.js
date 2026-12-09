'use strict'

const assert = require('node:assert')
const { runPollCycle } = require('../src/poll')

async function main() {
  /* 正常一拍：抓取成功，照常排下一拍 */
  {
    const calls = []
    await runPollCycle(
      async () => { calls.push('refresh') },
      () => { calls.push('error') },
      () => { calls.push('schedule') },
    )
    assert.deepEqual(calls, ['refresh', 'schedule'])
  }

  /* 抓取抛错：记录错误后仍然排下一拍，循环不能停 */
  {
    const calls = []
    await runPollCycle(
      async () => { throw new Error('boom') },
      (error) => { calls.push(['error', error.message]) },
      () => { calls.push('schedule') },
    )
    assert.deepEqual(calls, [['error', 'boom'], 'schedule'])
  }

  /* 同步抛错（不是 reject）同样要兜住并排下一拍 */
  {
    const calls = []
    await runPollCycle(
      () => { throw new Error('sync') },
      () => { calls.push('error') },
      () => { calls.push('schedule') },
    )
    assert.deepEqual(calls, ['error', 'schedule'])
  }

  /* 记录错误本身再抛错，也不能吞掉下一拍 */
  {
    const calls = []
    await runPollCycle(
      async () => { throw new Error('first') },
      () => { throw new Error('logger') },
      () => { calls.push('schedule') },
    )
    assert.deepEqual(calls, ['schedule'])
  }

  /* 每一拍都只排一次，不能因为出错多排一次导致请求翻倍 */
  {
    let scheduled = 0
    await runPollCycle(
      async () => { throw new Error('x') },
      () => {},
      () => { scheduled += 1 },
    )
    assert.equal(scheduled, 1)
  }

  console.log('poll.test: ok')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
