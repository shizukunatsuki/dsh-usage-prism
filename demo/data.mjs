/**
 * 演示数据：一整套**合成**会话事件，用来给 README 截图。
 *
 * 只生成事件、再走一遍真实的 `foldSession()`，所以截图里的数字是折叠算出来的，
 * 不是手写的常数。provider / model 全是占位符，跟任何真实服务无关。
 *
 * 生成是确定性的（固定种子），同一份代码永远得到同一批数字。
 */
import { aggregate, dayKey, foldSession } from '../lib/fold.js'
import { scopeRange } from '../index.js'

/** 演示用的「今天」：2026-11-27（周五）下午五点。 */
export const DEMO_TODAY = new Date(2026, 10, 27, 17, 0, 0, 0)

/** 数据从今年 1 月 1 日开始。 */
const DEMO_START = new Date(2026, 0, 1)

/**
 * 占位模型。名字是编的，别当真：`momo-9.9-pro` 只是演示里最好用的那一个。
 */
const MODELS = [
  { provider: 'momoai', model: 'momo-9.9-pro', share: 0.48, ttft: 900, tps: 82, out: [600, 2400] },
  { provider: 'momoai', model: 'momo-9.9-lite', share: 0.22, ttft: 380, tps: 150, out: [180, 900] },
  { provider: 'kirara', model: 'kirara-3.2', share: 0.18, ttft: 1500, tps: 58, out: [300, 1600] },
  { provider: 'mintlab', model: 'mint-1.5', share: 0.12, ttft: 700, tps: 110, out: [250, 1200] },
]

/** mulberry32：小而稳的伪随机，种子固定，结果可复现。 */
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const between = (rnd, low, high) => low + rnd() * (high - low)
const pickInt = (rnd, low, high) => Math.floor(between(rnd, low, high + 1))

/** 按 share 挑一个模型。 */
function pickModel(rnd) {
  let roll = rnd()
  for (const model of MODELS) {
    if (roll < model.share) return model
    roll -= model.share
  }
  return MODELS[0]
}

/** 一天里什么时候开工：上午一个坡、下午一个坡、晚上偶尔加个班。 */
const HOUR_WEIGHTS = [
  [9, 6],
  [10, 9],
  [11, 7],
  [13, 8],
  [14, 10],
  [15, 9],
  [16, 8],
  [17, 6],
  [18, 4],
  [20, 5],
  [21, 6],
  [22, 4],
  [23, 2],
]

function pickHour(rnd) {
  const total = HOUR_WEIGHTS.reduce((sum, [, weight]) => sum + weight, 0)
  let roll = rnd() * total
  for (const [hour, weight] of HOUR_WEIGHTS) {
    if (roll < weight) return hour
    roll -= weight
  }
  return 14
}

/**
 * 一个会话的事件。步骤里的用量先由 `assistant/attempt` 报一份，再由
 * `assistant/message` 改口——跟真实日志一样，于是折叠会走「后写覆盖前写」那条路。
 */
function sessionEvents(id, start, rnd) {
  const model = pickModel(rnd)
  const events = [
    { type: 'session', id, time: start },
    { type: 'request/context', time: start, data: { provider: model.provider, model: model.model } },
  ]
  let t = start
  const turns = pickInt(rnd, 2, 8)
  for (let turn = 1; turn <= turns; turn += 1) {
    const steps = pickInt(rnd, 1, 4)
    // 同一个会话里上下文一路长上去
    let context = between(rnd, 22000, 68000)
    for (let step = 1; step <= steps; step += 1) {
      context *= between(rnd, 1.18, 1.75)
      const startedAt = t
      events.push({ type: 'step/start', time: startedAt, data: { turn, step } })

      const ttft = Math.round(model.ttft * between(rnd, 0.65, 1.5))
      const firstTokenAt = startedAt + ttft
      const output = Math.round(between(rnd, model.out[0], model.out[1]))
      const genMs = Math.round((output / model.tps) * 1000 * between(rnd, 0.85, 1.2))

      // 缓存读占大头：真实会话里命中率是 96~99%
      const cacheRatio = between(rnd, 0.958, 0.992)
      const cacheRead = Math.round(context * cacheRatio)
      const cacheWrite = rnd() < 0.25 ? Math.round(context * between(rnd, 0.01, 0.04)) : 0
      const uncached = Math.max(0, Math.round(context) - cacheRead)
      const provisional = {
        inputTokens: Math.round(uncached * 0.7),
        outputTokens: Math.round(output * 0.4),
        cacheReadTokens: Math.round(cacheRead * 0.95),
        cacheWriteTokens: 0,
      }
      const final = { inputTokens: uncached, outputTokens: output, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite }

      events.push({
        type: 'assistant/attempt',
        time: firstTokenAt + Math.round(genMs * 0.2),
        data: {
          turn,
          step,
          usage: provisional,
          stream: [{ type: 'chunk', time: firstTokenAt, chunk: { type: 'text-delta', text: '…' } }],
        },
      })
      events.push({
        type: 'assistant/message',
        time: firstTokenAt + genMs,
        data: {
          turn,
          step,
          usage: final,
          message: { source: { provider: model.provider, model: model.model } },
          stream: [{ type: 'chunk', time: firstTokenAt, chunk: { type: 'text-delta', text: '…' } }],
        },
      })
      t = firstTokenAt + genMs

      // 有些步骤会调工具：一次 1.5 秒到 45 秒
      if (rnd() < 0.45) {
        const tools = pickInt(rnd, 1, 2)
        for (let index = 0; index < tools; index += 1) {
          const callId = `${id}-t${turn}s${step}c${index}`
          events.push({ type: 'tool/call', time: t + 200, data: { callId } })
          t += Math.round(between(rnd, 1500, 45000))
          events.push({ type: 'tool/result', time: t, data: { message: { source: { callId } } } })
        }
      }

      events.push({ type: 'step/end', time: t + pickInt(rnd, 80, 900), data: { turn, step } })
      t += between(rnd, 300, 2500)
    }
    events.push({ type: 'turn/end', time: t, data: { turn } })
    t += between(rnd, 400, 3000)
  }
  return events
}

/** 生成 2026-01-01 .. 今天 的全部会话。 */
export function demoSessions() {
  const rnd = rng(20261204)
  const sessions = []
  const todayMidnight = new Date(DEMO_TODAY).setHours(0, 0, 0, 0)
  for (let day = new Date(DEMO_START); day <= DEMO_TODAY; day.setDate(day.getDate() + 1)) {
    const weekend = day.getDay() === 0 || day.getDay() === 6
    // 偶尔整天空着（休息一天），其余日子有浓有淡，热力图才看得出高低
    if (rnd() < 0.06) continue
    const intensity = weekend ? between(rnd, 0.35, 1.0) : between(rnd, 0.45, 1.55)
    const count = Math.max(0, Math.round((weekend ? 7 : 18) * intensity))
    for (let index = 0; index < count; index += 1) {
      const start = new Date(day)
      start.setHours(pickHour(rnd), pickInt(rnd, 0, 59), pickInt(rnd, 0, 59), 0)
      // 「今天」只到中午：还没发生的时间段不该有会话
      if (day.getTime() === todayMidnight && start.getTime() > DEMO_TODAY.getTime()) continue
      const id = `demo-${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}-${index + 1}`
      sessions.push({ id, events: sessionEvents(id, start.getTime(), rnd) })
    }
  }
  return sessions
}

/** 四种尺度的快照，形状与 Host 返回的一致。 */
export function buildSnapshots(now = DEMO_TODAY.getTime()) {
  const sessions = demoSessions()
  const summaries = sessions.map((session) => foldSession(session.id, session.events))
  const snapshots = {}
  for (const scope of ['day', 'week', 'month', 'year']) {
    const range = scopeRange(scope, now)
    const from = dayKey(range.from.getTime())
    const to = dayKey(range.to.getTime())
    const aggregated = aggregate(summaries, { from, to })
    snapshots[scope] = {
      scope,
      from,
      to,
      today: dayKey(now),
      generatedAt: now,
      corpus: { sessions: sessions.length, skipped: 0, refolded: 3, buildMs: 412 },
      totals: aggregated.totals,
      days: aggregated.days,
      hours: scope === 'day' ? aggregated.hours : [],
      models: aggregated.models,
    }
  }
  return snapshots
}