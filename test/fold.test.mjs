/**
 * 折叠口径的单元测试：喂合成事件，断言逐项数字。
 *
 * 这里要求**精确相等**，不是「差不多」——数字错了，面板上的一切都跟着错。
 * 与 dsh 自身投影的对账在 `test/conformance.mjs`，那份需要本机真实日志。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { FOLD_VERSION, aggregate, dayKey, decodeSummary, encodeSummary, foldSession, hourKey, median } from '../lib/fold.js'
import { DAY_A, DAY_B, TIME_A, eventsA, eventsB } from './fixtures.mjs'

const summaryA = () => foldSession('s-alpha', eventsA())
const summaryB = () => foldSession('s-beta', eventsB())

/** 一天 / 一小时的行摊平成普通对象，断言起来直观。 */
function totalsOf(row) {
  return {
    tokens: row.tokens,
    inTok: row.inTok,
    outTok: row.outTok,
    cacheRead: row.cacheRead,
    turns: row.turns,
    steps: row.steps,
    tools: row.tools,
    waitMs: row.waitMs,
    genMs: row.genMs,
    toolMs: row.toolMs,
  }
}

test('时间桶：等待、生成、工具三段各归各位', () => {
  const day = summaryA().days.get(DAY_A)
  assert.deepEqual(totalsOf(day), {
    tokens: 1020,
    inTok: 1000,
    outTok: 20,
    cacheRead: 900,
    turns: 2,
    steps: 2,
    tools: 1,
    waitMs: 300,
    genMs: 1000,
    toolMs: 3000,
  })
  // 小时桶跟天一个口径，只是粒度不同
  assert.equal(summaryA().hours.get(`${DAY_A}T10`).tokens, 1020)
  assert.equal(hourKey(TIME_A), `${DAY_A}T10`)
})

test('用量样本后写覆盖前写：attempt 报过一次，message 改口后只算一次', () => {
  const day = summaryA().days.get(DAY_A)
  // attempt 报 1010、message 报 1020；若没扣掉前一份会是 2030
  assert.equal(day.tokens, 1020)
  assert.equal(day.inTok, 1000)
  assert.equal(day.models.get('acme/alpha').tokens, 1020)
})

test('重试窗口：retry-started 之后的两份样本各算一次', () => {
  const day = summaryB().days.get(DAY_B)
  assert.equal(day.tokens, 1075)
  assert.equal(day.inTok, 1050)
  assert.equal(day.models.get('acme/beta').tokens, 1075)
  assert.equal(day.models.get('acme/beta').n, 1)
})

test('步骤与轮次：每个 step/end 算一步，轮次只算每轮第一个', () => {
  const day = summaryA().days.get(DAY_A)
  assert.equal(day.steps, 2)
  assert.equal(day.turns, 2)
})

test('按模型的样本：首 token 与 t/s 各自留一份，取中位数', () => {
  const alpha = summaryA().days.get(DAY_A).models.get('acme/alpha')
  assert.deepEqual(alpha.ttft, [300])
  assert.deepEqual(alpha.tps, [20])
  assert.equal(median(alpha.tps), 20)
  assert.equal(median([]), null)
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([1, 2, 3, 4]), 2.5)
})

test('没有用量的步骤不凭空生出 tokens，也不留空桶', () => {
  const summary = summaryA()
  assert.deepEqual([...summary.days.keys()], [DAY_A])
  assert.equal(summary.days.get(DAY_A).tokens, 1020)
})

test('摘要过一遍 JSON 之后数字不变', () => {
  const summaries = [summaryA(), summaryB()]
  const roundTrip = summaries.map((summary) => decodeSummary(JSON.parse(JSON.stringify(encodeSummary(summary)))))
  const whole = { from: '0000-00-00', to: '9999-99-99' }
  assert.deepEqual(aggregate(roundTrip, whole), aggregate(summaries, whole))
  assert.equal(FOLD_VERSION, 1)
})

test('聚合：两端都含、按天排序、会话去重', () => {
  const summaries = [summaryA(), summaryB()]
  const month = aggregate(summaries, { from: '2026-01-01', to: '2026-01-31' })
  assert.deepEqual(
    month.days.map((row) => row.day),
    [DAY_A, DAY_B],
  )
  assert.equal(month.totals.sessions, 2)
  assert.equal(month.totals.tokens, 2095)
  assert.equal(month.totals.waitMs, 500)
  assert.equal(month.totals.genMs, 1800)
  assert.equal(month.totals.toolMs, 3000)
  // 时间段收窄到一天，只剩那一天的会话
  const onlyB = aggregate(summaries, { from: DAY_B, to: DAY_B })
  assert.equal(onlyB.totals.sessions, 1)
  assert.equal(onlyB.totals.tokens, 1075)
  assert.deepEqual(
    onlyB.hours.map((row) => row.hour),
    [`${DAY_B}T09`],
  )
  // 范围外什么都没有
  const nothing = aggregate(summaries, { from: '2025-01-01', to: '2025-01-02' })
  assert.equal(nothing.totals.sessions, 0)
  assert.equal(nothing.totals.tokens, 0)
  assert.deepEqual(nothing.days, [])
  assert.deepEqual(nothing.models, [])
})

test('聚合：按模型汇总 tokens、命中率与中位数', () => {
  const month = aggregate([summaryA(), summaryB()], { from: '2026-01-01', to: '2026-01-31' })
  assert.deepEqual(
    month.models.map((row) => row.key),
    ['acme/beta', 'acme/alpha'],
  )
  const beta = month.models[0]
  assert.equal(beta.provider, 'acme')
  assert.equal(beta.model, 'beta')
  assert.equal(beta.tokens, 1075)
  assert.equal(beta.cacheRate, 800 / 1050)
  assert.equal(beta.ttftMs, 200)
  assert.equal(beta.tps, 25)
  const alpha = month.models[1]
  assert.equal(alpha.cacheRate, 0.9)
  assert.equal(alpha.ttftMs, 300)
})

test('聚合：每格的模型分布只留前 3 名，其余并成 otherTokens', () => {
  // 造一个模型很多的会话：4 个模型、花费依次递减
  const base = new Date(2026, 0, 7, 8, 0, 0, 0).getTime()
  const events = [{ type: 'session', id: 's-many', time: base }]
  ;['a', 'b', 'c', 'd'].forEach((model, index) => {
    events.push({
      type: 'assistant/message',
      time: base + index,
      data: {
        turn: 1,
        step: index + 1,
        usage: { inputTokens: 100 - index * 10, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
        message: { source: { provider: 'p', model } },
      },
    })
  })
  const row = aggregate([foldSession('s-many', events)], { from: '2026-01-07', to: '2026-01-07' }).days[0]
  assert.equal(row.tokens, 100 + 90 + 80 + 70)
  assert.equal(row.models.length, 3)
  assert.equal(row.otherTokens, 70)
  assert.equal(row.modelCount, 4)
  assert.deepEqual(
    row.models.map((model) => model.key),
    ['p/a', 'p/b', 'p/c'],
  )
})

test('日期与小时的 key 用本地日历', () => {
  const local = new Date(2026, 0, 5, 23, 30, 0, 0).getTime()
  assert.equal(dayKey(local), '2026-01-05')
  assert.equal(hourKey(local), '2026-01-05T23')
})