'use strict'

// 轮询循环的“下一拍一定排上”语义：一次抓取失败只记录，不影响重新排期。
// 单独抽出来是为了能测——之前直接在 setTimeout 回调里 await 抓取，
// 任何一次抛错都会让整条轮询链静默停掉，宠物就永远停在上一帧。
async function runPollCycle(refresh, onError, schedule) {
  try {
    await refresh()
  } catch (error) {
    try {
      onError(error)
    } catch {
      // 记录失败本身也不能挡住重新排期
    }
  } finally {
    schedule()
  }
}

module.exports = { runPollCycle }
