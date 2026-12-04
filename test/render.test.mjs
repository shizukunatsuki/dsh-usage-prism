/**
 * 离线渲染检查：用极小的假 React 把面板组件跑一遍，不需要浏览器。
 *
 * 为什么要这样测：面板在浏览器里抛一个 `t.xxx` 未定义，整块就是空白，而控制台不在这里。
 * 这里做三件事——
 *   1. 用假 hooks 调 `Panel()`，确认它能走到返回一棵树（不抛异常）；
 *   2. 用固定快照调 Summary / TimeSplit / Detail / Calendar，把整棵树递归渲染成字符串，
 *      顺带确认每个时间尺度都画得出来、文案表没有漏键；
 *   3. 把几条纯函数的边界（热力分档、悬浮卡落点、数字进位）钉住。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { aggregate, dayKey, foldSession } from '../lib/fold.js'
import { scopeRange } from '../index.js'
import { eventsA, eventsB } from './fixtures.mjs'
import { React, loadPanelParts, renderToString as render } from './helpers/mini-react.mjs'

/* ---------- 假 React：跟截图脚本共用一份 ---------- */
const { api, parts } = await loadPanelParts()

const locale = { getLocale: () => ({ active: 'zh' }), subscribe: () => () => {}, resolveText: (text) => text.zh }
const registered = {}
api.apply({
  slots: {
    inject: (_key, callback) => callback(),
    register: (options, component) => {
      registered[options.id ?? options.key] = component
      return () => {}
    },
  },
  locale,
})

/* ---------- 固定快照：2026-01-06 中午 ---------- */
const NOW = new Date(2026, 0, 6, 12, 0, 0, 0).getTime()
const summaries = [foldSession('s-alpha', eventsA()), foldSession('s-beta', eventsB())]

function snapshotFor(scope) {
  const range = scopeRange(scope, NOW)
  const from = dayKey(range.from.getTime())
  const to = dayKey(range.to.getTime())
  const aggregated = aggregate(summaries, { from, to })
  return {
    scope,
    from,
    to,
    today: dayKey(NOW),
    generatedAt: NOW,
    corpus: { sessions: summaries.length, skipped: 0, refolded: 0, buildMs: 0 },
    totals: aggregated.totals,
    days: aggregated.days,
    hours: scope === 'day' ? aggregated.hours : [],
    models: aggregated.models,
  }
}

test('CSS 给每个尺度的热力格子都写了尺寸', () => {
  // 格子是空 div，没内容也没行高：漏掉自己那一档就塌成 0 高，整行热力图看不见
  for (const kind of ['day', 'week', 'month', 'year']) {
    const rule = new RegExp(`\\.up-cal\\[data-kind="${kind}"\\] \\.up-cell\\{[^}]*(height|aspect-ratio):`)
    assert.match(parts.CSS, rule, `CSS 缺少 ${kind} 尺度的格子尺寸规则`)
  }
})

test('悬浮卡落点永远避开光标所在的格子', () => {
  const tipSize = { width: 260, height: 120 }
  const viewBand = { top: -106, bottom: 900 }
  /** 真的相交才算压住：贴在上方 / 下方时横向重叠是正常的。 */
  const overlaps = (spot, anchor) =>
    spot.left < anchor.right &&
    spot.left + tipSize.width > anchor.left &&
    spot.top < anchor.bottom &&
    spot.top + tipSize.height > anchor.top

  // 右侧放得下：贴右，纵向跟格子居中
  const anchor = { left: 100, right: 170, top: 20, bottom: 78 }
  assert.deepEqual(parts.placeTip(anchor, { width: 1000 }, viewBand, tipSize), { left: 178, top: -11 })
  // 右边放不下：换到左侧
  const rightEdge = { left: 900, right: 970, top: 20, bottom: 78 }
  assert.equal(parts.placeTip(rightEdge, { width: 1000 }, viewBand, tipSize).left, 632)

  // 窄面板时左右都放不下，只能挪到格子上下——那里照样不许压住格子
  for (const hostWidth of [1000, 390, 240]) {
    for (let left = 0; left + 70 <= hostWidth; left += 7) {
      const cell = { left, right: left + 70, top: 300, bottom: 358 }
      const spot = parts.placeTip(cell, { width: hostWidth }, viewBand, tipSize)
      assert.equal(overlaps(spot, cell), false, `悬浮卡压住了格子（host=${hostWidth}，left=${spot.left}/${spot.top}）`)
      assert.ok(spot.left >= 0, `悬浮卡左边越出容器（host=${hostWidth}）`)
    }
  }
})

test('热力分档：6 档、同值同档、没记录的不发色', () => {
  const cells = [10, 20, 30, 40, 50, 60].map((tokens, index) => ({ key: `k${index}`, tokens }))
  const level = parts.levelScale(cells)
  assert.deepEqual(
    cells.map((cell) => level(cell.tokens)),
    [1, 2, 3, 4, 5, 6],
  )
  assert.equal(level(0), 0)

  const tied = [5, 5, 1].map((tokens, index) => ({ key: `t${index}`, tokens }))
  const tieLevel = parts.levelScale(tied)
  assert.equal(tieLevel(5), tieLevel(5))
  assert.ok(tieLevel(1) < tieLevel(5))
  // 并列最高时最深档必须够得着：同值取名次的最后一个
  assert.equal(tieLevel(5), 6)

  const flat = [10, 10, 10].map((tokens, index) => ({ key: `f${index}`, tokens }))
  assert.equal(parts.levelScale(flat)(10), 6)
})

test('数字带单位：边界值要进位', () => {
  for (const [input, want] of [
    [0, '0'],
    [999, '999'],
    [1234, '1k'],
    [999999, '1M'],
    [540000000, '540M'],
    [999999999, '1G'],
    [1500000000000, '1.5T'],
  ]) {
    assert.equal(parts.fmtTok(input), want, `fmtTok(${input})`)
  }
})

test('悬浮卡：前 3 名之外的模型并成「其他」，各行加起来才等于格子', () => {
  const tip = {
    anchor: { left: 100, right: 170, top: 20, bottom: 78 },
    head: '12:00 · 1k tokens',
    models: [
      { key: 'a/1', tokens: 500 },
      { key: 'b/2', tokens: 300 },
      { key: 'c/3', tokens: 120 },
    ],
    other: { label: '其他 2 个模型', tokens: 80 },
    subs: ['输入 900 · 输出 100'],
  }
  const html = render(React.createElement(parts.HoverCard, { tip }))
  assert.ok(html.includes('其他 2 个模型'))
  assert.ok(html.includes('80'))
  const plain = render(React.createElement(parts.HoverCard, { tip: { ...tip, other: null } }))
  assert.equal(plain.includes('其他'), false, '没有剩余模型时不该画「其他」行')
})

test('两张卡：小标题同一套规则，用量卡图例占比合 100', () => {
  const data = snapshotFor('week')
  const t = parts.TEXT.zh
  const summaryHtml = render(React.createElement(parts.Summary, { data, t }))

  for (const [name, component] of [
    ['Summary', parts.Summary],
    ['TimeSplit', parts.TimeSplit],
  ]) {
    const html = render(React.createElement(component, { data, t }))
    assert.equal(html.includes('up-sum-h'), false, `${name} 还在用旧的标题类 up-sum-h`)
    assert.ok(html.includes('class="up-c1 up-sec-h"><h2>'), `${name} 的小标题没走 up-c1 up-sec-h + h2`)
  }

  // 标题行是固定 18px 的网格行：标题和日期的行高都得跟它一致，否则基线对齐会把标题挤下去
  const colRule = parts.CSS.match(/\.up-col\{([^}]*)\}/)
  assert.notEqual(colRule, null, 'CSS 里找不到 .up-col')
  const rowHeight = colRule[1].match(/grid-template-rows:(\d+)px/)
  assert.notEqual(rowHeight, null, 'CSS 里找不到 .up-col 的第一行高度')
  const titleRule = parts.CSS.match(/\.up-sec-h h2\{([^}]*)\}/)
  assert.notEqual(titleRule, null, 'CSS 里找不到 .up-sec-h h2')
  const titleLine = titleRule[1].match(/line-height:(\d+)px/)
  assert.equal(titleLine?.[1], rowHeight[1], '标题行高和卡片网格第一行不一致')
  const rangeRule = parts.CSS.match(/\.up-sec-h \.up-range\{([^}]*)\}/)
  assert.notEqual(rangeRule, null, '标题后的日期范围没用自己的类 .up-range')
  assert.equal(/margin/.test(rangeRule[1]), false, '日期范围带了外边距，会把标题行挤变形')
  assert.equal(rangeRule[1].match(/line-height:(\d+)px/)?.[1], rowHeight[1], '日期范围的行高和标题不一致')
  assert.ok(summaryHtml.includes('class="up-range"'))

  // 占比：输入 / 输出各一项、一位小数、合起来正好 100
  const shares = [...summaryHtml.matchAll(/<em>([\d.]+)%<\/em>/g)].map((found) => Number(found[1]))
  assert.equal(shares.length, 2)
  assert.ok(shares.every((value) => Number.isFinite(value)))
  assert.ok(Math.abs(shares[0] + shares[1] - 100) < 1e-9, `两项占比合计 ${shares[0] + shares[1]}`)
  assert.ok(shares.every((value) => Math.round(value * 10) === value * 10), '占比没停在一位小数')

  // 左卡底部四项的顺序固定：会话 → 轮次 → 步 → 次工具
  for (const lang of ['zh', 'en']) {
    const tt = parts.TEXT[lang]
    const html = render(React.createElement(parts.Summary, { data, t: tt }))
    const at = html.indexOf('class="up-meta"')
    assert.ok(at >= 0, `${lang} 用量卡底部没有 .up-meta 那一行`)
    const meta = html.slice(at)
    const spots = [tt.sessions, tt.turns, tt.steps, tt.tools].map((label) => meta.indexOf(label))
    assert.ok(spots.every((spot) => spot >= 0), `${lang} 用量卡底部缺项`)
    assert.ok(
      spots.every((spot, i) => i === 0 || spots[i - 1] < spot),
      `${lang} 用量卡底部顺序不是 会话 → 轮次 → 步 → 次工具`,
    )
    assert.ok(meta.includes(String(data.totals.steps)))
  }

  // 没有记录时不许冒出 0% / NaN
  const empty = { ...data, totals: { ...data.totals, tokens: 0, inTok: 0, outTok: 0, cacheRead: 0 } }
  assert.equal(/<em>/.test(render(React.createElement(parts.Summary, { data: empty, t }))), false)
})

test('四个尺度 × 两种语言都能画出来', () => {
  for (const scope of ['day', 'week', 'month', 'year']) {
    const data = snapshotFor(scope)
    // 悬浮卡只列前 3 名再加一行「其他」：两者相加必须正好是这一格的 tokens
    for (const row of [...data.days, ...data.hours]) {
      const shown = row.models.reduce((sum, model) => sum + model.tokens, 0) + row.otherTokens
      assert.equal(shown, row.tokens, `${scope} ${row.day ?? row.hour}：模型分布合计不等于格子 tokens`)
      assert.ok(row.modelCount >= row.models.length)
    }

    for (const lang of ['zh', 'en']) {
      const t = parts.TEXT[lang]
      const cal = parts.buildCalendar(data, t)
      // 用量卡只说量、时间卡只说时间
      const summaryHtml = render(React.createElement(parts.Summary, { data, t }))
      assert.equal(summaryHtml.includes(t.runtime), false, `${scope}/${lang} 用量卡里混进了时长`)
      const runtimeMs = (data.totals.waitMs ?? 0) + (data.totals.genMs ?? 0) + (data.totals.toolMs ?? 0)
      if (runtimeMs > 0) {
        assert.ok(render(React.createElement(parts.TimeSplit, { data, t })).includes(t.runtime))
      }

      const html = render([
        React.createElement(parts.Summary, { data, t }),
        React.createElement(parts.TimeSplit, { data, t }),
        React.createElement(parts.Calendar, { data, cal, onHover: () => {}, tip: null, t }),
        React.createElement(parts.Detail, { data, t }),
      ])
      assert.ok(html.length > 200, `${scope}/${lang} 渲染出来几乎为空（${html.length} 字节）`)
      if (lang === 'zh') assert.ok(html.includes('详情'), `${scope} 中文文案没出来`)
      assert.ok(html.includes(`data-kind="${scope}"`), `${scope} 的日历没有挂 data-kind，格子拿不到尺寸`)
      const drawn = (html.match(/data-lv=/g) ?? []).length
      const expected = cal.cells.filter((cell) => !cell.blank).length
      assert.equal(drawn, expected, `${scope}/${lang} 画的格子数不对`)
    }
  }
})

test('Panel 本体能走到一棵树（loading 分支）', () => {
  const panel = registered['usage-prism']
  assert.equal(typeof panel, 'function', '侧边栏面板没注册在 usage-prism 这个 id 上')
  const html = render(React.createElement(panel, {}))
  assert.ok(html.length > 100, `Panel 渲染出来几乎为空（${html.length} 字节）`)
  assert.ok(html.includes('用量'), 'Panel 中文标题没出来')
})

test('中英文案表的键一致', () => {
  assert.deepEqual(Object.keys(parts.TEXT.zh).sort(), Object.keys(parts.TEXT.en).sort())
})