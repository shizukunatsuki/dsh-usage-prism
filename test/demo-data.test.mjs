/**
 * 演示数据的护栏：
 *   1. 生成是确定性的，截图不会今天一张、明天一张；
 *   2. provider / model 只能是占位符，不许混进真实厂商名；
 *   3. 快照自洽（四档齐全，合计等于按天相加）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { DEMO_TODAY, buildSnapshots, demoSessions } from '../demo/data.mjs'

/** 演示里允许出现的 provider。加新的占位符就加在这里。 */
const PLACEHOLDER_PROVIDERS = ['momoai', 'kirara', 'mintlab']

/** 真实厂商名：出现在演示数据里就说明有人偷懒复制了真实日志。 */
const REAL_VENDORS = ['deepseek', 'anthropic', 'openai', 'google', 'gemini', 'moonshot', 'zhipu', 'qwen', 'alibaba', 'mistral', 'meta-llama', 'x-ai']

test('演示数据是确定性的', () => {
  const first = buildSnapshots()
  const second = buildSnapshots()
  assert.deepEqual(first.week.totals, second.week.totals)
  assert.equal(demoSessions().length, demoSessions().length)
})

test('演示数据只用占位 provider / model', () => {
  const snapshots = buildSnapshots()
  const keys = snapshots.year.models.map((model) => model.key)
  assert.ok(keys.length >= 2, '演示数据至少要有两个模型')
  for (const key of keys) {
    const provider = key.slice(0, key.indexOf('/'))
    assert.ok(PLACEHOLDER_PROVIDERS.includes(provider), `出现了不在占位符名单里的 provider：${key}`)
    for (const vendor of REAL_VENDORS) {
      assert.equal(key.toLowerCase().includes(vendor), false, `模型名里混进了真实厂商名：${key}`)
    }
  }
})

test('四档快照齐全，合计对得上', () => {
  const snapshots = buildSnapshots()
  for (const scope of ['day', 'week', 'month', 'year']) {
    const snapshot = snapshots[scope]
    assert.equal(snapshot.scope, scope)
    assert.ok(snapshot.totals.tokens > 0, `${scope} 没有数据`)
    assert.ok(snapshot.totals.sessions > 0, `${scope} 没有会话`)
    assert.ok(snapshot.days.length >= 1, `${scope} 没有按天的行`)
    const sum = snapshot.days.reduce((total, day) => total + day.tokens, 0)
    assert.equal(sum, snapshot.totals.tokens, `${scope} 的按天合计跟总数不一致`)
    assert.ok(snapshot.from <= snapshot.to)
  }
  assert.equal(snapshots.day.hours.length > 0, true, '本日视图需要按小时的格子')
  assert.equal(snapshots.week.hours.length, 0, '本日以外的尺度不带按小时的数据')
  assert.ok(snapshots.week.days.length <= 7)
  assert.equal(snapshots.day.today, snapshots.day.from)
})

test('演示的「今天」之后的会话不会被算进去', () => {
  const snapshots = buildSnapshots()
  const todayKey = snapshots.day.today
  const lastDay = snapshots.year.days.at(-1).day
  assert.ok(lastDay <= todayKey, `按天的最后一行 ${lastDay} 超过了今天 ${todayKey}`)
  // 今天只到 DEMO_TODAY 那一刻：最后一个小时不该晚于它
  const lastHour = snapshots.day.hours.at(-1).hour.slice(11, 13)
  assert.ok(Number(lastHour) <= new Date(DEMO_TODAY).getHours(), '今天出现了还没到的时间段')
})