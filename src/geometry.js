'use strict'

function petRect(position, size) {
  return {
    x: position.x + size.width - 224,
    y: position.y + size.height - 218,
    width: 210,
    height: 206,
  }
}

function rectsIntersect(left, right) {
  return left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
}

function isPetVisible(position, size, displays) {
  return displays.some((display) => rectsIntersect(petRect(position, size), display.workArea))
}

function bottomRightPosition(area, size) {
  return {
    x: Math.round(area.x + area.width - size.width - 24),
    y: Math.round(area.y + area.height - size.height - 16),
  }
}

// 只保证宠物矩形落进工作区，允许窗口的透明区域出屏（桌宠窗口大半是透明的，
// 上半部分没内容；用户把宠物拖到屏幕边缘时不该整窗弹回）。
function clampPetPosition(position, size, area) {
  const rect = petRect(position, size)
  let x = position.x
  let y = position.y
  if (rect.x < area.x) x += area.x - rect.x
  else if (rect.x + rect.width > area.x + area.width) x -= rect.x + rect.width - (area.x + area.width)
  if (rect.y < area.y) y += area.y - rect.y
  else if (rect.y + rect.height > area.y + area.height) y -= rect.y + rect.height - (area.y + area.height)
  return { x: Math.round(x), y: Math.round(y) }
}

module.exports = { petRect, rectsIntersect, isPetVisible, bottomRightPosition, clampPetPosition }
