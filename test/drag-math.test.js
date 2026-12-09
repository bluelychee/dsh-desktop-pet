'use strict'

const assert = require('node:assert')
const { stepFromPhysicalDelta } = require('../src/drag')

// 1:1 屏：物理位移直接就是 DIP 位移
assert.deepEqual(stepFromPhysicalDelta(0, 10, 1), { step: 10, remainder: 0 })
assert.deepEqual(stepFromPhysicalDelta(0, -7, 1), { step: -7, remainder: 0 })

// 1.5x 屏：10 物理像素 = 6.67 DIP，先走 7，约 -0.33 DIP 留给下次
const atOnePointFive = stepFromPhysicalDelta(0, 10, 1.5)
assert.equal(atOnePointFive.step, 7)
assert.ok(Math.abs(atOnePointFive.remainder + 1 / 3) < 1e-9)

// 连续三帧各 1 物理像素，累计应为 2 DIP（3 / 1.5），不能每帧四舍五入成 1+1+1
let remainder = 0
let total = 0
for (let i = 0; i < 3; i += 1) {
  const result = stepFromPhysicalDelta(remainder, 1, 1.5)
  remainder = result.remainder
  total += result.step
}
assert.equal(total, 2, '1.5x 屏累计位移不能多走')

// 反向移动同样不能丢步
remainder = 0
total = 0
for (let i = 0; i < 3; i += 1) {
  const result = stepFromPhysicalDelta(remainder, -1, 1.5)
  remainder = result.remainder
  total += result.step
}
assert.equal(total, -2, '1.5x 屏反向累计位移不能少走')

// 非法 scale 按 1 处理，不能产生 NaN
assert.deepEqual(stepFromPhysicalDelta(0, 5, 0), { step: 5, remainder: 0 })
assert.deepEqual(stepFromPhysicalDelta(0, 5, NaN), { step: 5, remainder: 0 })

// 余数累计到整步后必须清零，不能无限累积
const first = stepFromPhysicalDelta(0, 1, 2)   // 0.5 -> step 1, remainder -0.5
assert.equal(first.step, 1)
const second = stepFromPhysicalDelta(first.remainder, 1, 2) // 0 -> step 0, remainder 0
assert.equal(second.step, 0)
assert.ok(Math.abs(second.remainder) < 1e-9)

console.log('drag math tests: 1.5x accumulation passed')
