'use strict'

const assert = require('node:assert')
const { petRect, rectsIntersect, isPetVisible, bottomRightPosition, clampPetPosition } = require('../src/geometry')

const size = { width: 460, height: 700 }
const primary = { workArea: { x: 0, y: 0, width: 2560, height: 1400 } }
const right = { workArea: { x: 2560, y: 0, width: 1920, height: 1040 } }
const below = { workArea: { x: 0, y: 1400, width: 1920, height: 1040 } }

const rect = petRect({ x: 100, y: 100 }, size)
assert.deepEqual(rect, { x: 336, y: 582, width: 210, height: 206 })
assert.equal(rectsIntersect(rect, { x: 300, y: 600, width: 100, height: 100 }), true)
assert.equal(rectsIntersect(rect, { x: 0, y: 0, width: 100, height: 100 }), false)

const savedRight = bottomRightPosition(right.workArea, size)
assert.equal(isPetVisible(savedRight, size, [primary, right]), true)

const savedBelow = bottomRightPosition(below.workArea, size)
assert.equal(savedBelow.y, 1400 + 1040 - 700 - 16)
assert.equal(isPetVisible(savedBelow, size, [primary, below]), true)

const disconnected = { x: 5000, y: 100 }
assert.equal(isPetVisible(disconnected, size, [primary, below]), false)

// 混合 DPI 多屏下，松手后窗口可能落在工作区外（副屏在主屏左侧时 x 为负）。
// clampPetPosition 只保证宠物矩形落进 workArea，允许窗口透明区出屏。
const left = { workArea: { x: -1920, y: 0, width: 1920, height: 1040 } }
const inside = clampPetPosition({ x: 100, y: 120 }, size, primary.workArea)
assert.deepEqual(inside, { x: 100, y: 120 }, '屏内位置不应被改动')

const overflowRight = clampPetPosition({ x: 2600, y: 700 }, size, primary.workArea)
assert.deepEqual(overflowRight, { x: 2114, y: 700 }, '宠物右边越界时只把宠物拉回')
assert.equal(isPetVisible(overflowRight, size, [primary]), true, '拉回后宠物必须可见')

const pulledUp = clampPetPosition({ x: 100, y: -300 }, size, primary.workArea)
assert.deepEqual(pulledUp, { x: 100, y: -300 }, '窗口上半出屏但宠物可见时不应整窗弹回')
assert.equal(isPetVisible(pulledUp, size, [primary]), true)

const onLeftScreen = clampPetPosition({ x: -1900, y: 900 }, size, left.workArea)
assert.deepEqual(onLeftScreen, { x: -1900, y: 352 }, '左侧副屏（负坐标）按各自 workArea 钳制宠物')
assert.equal(isPetVisible(onLeftScreen, size, [primary, left]), true)

const oversizeArea = { x: 0, y: 0, width: 300, height: 300 }
assert.deepEqual(clampPetPosition({ x: 500, y: 500 }, size, oversizeArea), { x: -146, y: -388 }, '工作区小于窗口时把宠物右下角贴进工作区')
assert.equal(isPetVisible({ x: -146, y: -388 }, size, [{ workArea: oversizeArea }]), true)

console.log('geometry tests: multi-display visibility, fallback and clamping passed')
