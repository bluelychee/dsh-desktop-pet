'use strict'

// 拖动累积器：把「物理像素位移」换算成「窗口所在屏的 DIP 位移」，
// 并把不足 1 DIP 的余数留到下一次，避免 1.5x 屏上每帧丢半个像素。
// scale 是窗口当前所在显示器的 scaleFactor；非法值按 1 处理。
function stepFromPhysicalDelta(remainder, deltaPhysical, scale) {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1
  const total = remainder + deltaPhysical / safeScale
  const step = Math.round(total)
  return { step, remainder: total - step }
}

module.exports = { stepFromPhysicalDelta }
