/**
 * 会话事件 → 用量汇总的纯折叠。不读盘、不取当前时间，只吃事件数组，
 * 所以测试可以喂进固定的事件、也拿真实日志逐项对账。
 *
 * 记账口径跟着 dsh 自己的 `@deepseek-ai/dsh-session-stats` 与 `tokenUsage` 投影走，
 * 不自己发明：一个步骤的模型时间 = `assistant/message` 落盘 − `step/start`，
 * 首 token = 首个非空增量块，生成 = 落盘 − 首 token，工具 = `tool/result` − `tool/call`。
 * 这三段相加恰好等于投影里的 llm + tool，没有第四桶。
 */

/** 本地日历日 key（YYYY-MM-DD）。不折时区：「本日」就是这台机器的今天。 */
export function dayKey(ms) {
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * 折叠口径的版本。改了这里的记账规则——哪怕字段没变、只是算法变了——就把它加一。
 * Host 拿它给磁盘摘要的键做前缀；不加的话旧摘要会以「会话没变化」的身份被复用，
 * 面板显示的就是上一版口径的数字，还得等会话再长一点才自愈。
 */
export const FOLD_VERSION = 1

/** 本地小时 key（YYYY-MM-DDTHH），只给「本日」那 24 格用。 */
export function hourKey(ms) {
  return `${dayKey(ms)}T${String(new Date(ms).getHours()).padStart(2, '0')}`
}

function count(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

/** 一个增量块是否算「模型真的吐了东西」（`isTokenDelta`）。 */
function isTokenDelta(chunk) {
  if (chunk === null || typeof chunk !== 'object') return false
  switch (chunk.type) {
    case 'text-delta':
    case 'reasoning-delta':
      return chunk.text !== ''
    case 'tool-call-delta':
      return chunk.argumentsDelta !== '' || chunk.name !== undefined
    default:
      return false
  }
}

/** 打包块里第一个满足条件的片段的时刻（`firstRunMemberTime`）。 */
function firstRunMemberTime(run, predicate) {
  const fragments = run.type === 'tool-call-chunks' ? run.args : run.texts
  if (!Array.isArray(fragments)) return undefined
  let time = run.time0
  for (let i = 0; i < fragments.length; i += 1) {
    if (i > 0) time += run.dt?.[i - 1] ?? 0
    if (predicate(fragments[i])) return time
  }
  return undefined
}

/** 一条流里首个非空输出的时刻（`assistantStreamFirstTokenTime`）。 */
export function firstTokenTime(stream) {
  if (!Array.isArray(stream)) return undefined
  for (const record of stream) {
    if (record === null || typeof record !== 'object') continue
    let time
    if (record.type === 'chunk') time = isTokenDelta(record.chunk) ? record.time : undefined
    else if (record.type === 'tool-call-chunks' && record.name !== undefined) time = record.time0
    else time = firstRunMemberTime(record, (fragment) => fragment !== '')
    if (time !== undefined) return time
  }
  return undefined
}

/**
 * 一条事件携带的用量样本：优先 `data.usage`，否则流里最后一个 `usage` 块
 * （`tokenUsage` 投影对 `assistant/attempt` 就是这么取的）。
 */
export function usageOf(event) {
  const direct = event?.data?.usage
  if (direct !== null && typeof direct === 'object') return direct
  const stream = event?.data?.stream
  if (!Array.isArray(stream)) return undefined
  for (let i = stream.length - 1; i >= 0; i -= 1) {
    const record = stream[i]
    const chunk = record?.type === 'chunk' ? record.chunk : undefined
    if (chunk?.type === 'usage' && chunk.usage !== null && typeof chunk.usage === 'object') return chunk.usage
  }
  return undefined
}

export function emptyTotals() {
  return { tokens: 0, inTok: 0, outTok: 0, cacheRead: 0, turns: 0, steps: 0, tools: 0, waitMs: 0, genMs: 0, toolMs: 0 }
}

function addInto(target, source) {
  target.tokens += source.tokens
  target.inTok += source.inTok
  target.outTok += source.outTok
  target.cacheRead += source.cacheRead
  target.turns += source.turns
  target.steps += source.steps
  target.tools += source.tools
  target.waitMs += source.waitMs
  target.genMs += source.genMs
  target.toolMs += source.toolMs
  return target
}

/** 一个（天｜小时）× 模型的计数行。样本数组只在天这一层留。 */
function modelRow(map, key) {
  let row = map.get(key)
  if (row === undefined) {
    row = { tokens: 0, inTok: 0, outTok: 0, cacheRead: 0, n: 0, tools: 0, ttft: [], tps: [] }
    map.set(key, row)
  }
  return row
}

/** 减一行计数（`modelRow()` 出来的行和 `bucket()` 出来的行都吃这个）。 */
function subtractInto(target, row) {
  target.tokens -= row.tokens
  target.inTok -= row.inTok
  target.outTok -= row.outTok
  target.cacheRead -= row.cacheRead
  return target
}

/** 减完归零的桶就删掉，别在按天 / 按小时的表里留空行。 */
function isZeroBucket(row) {
  return (
    row.tokens === 0 &&
    row.inTok === 0 &&
    row.outTok === 0 &&
    row.cacheRead === 0 &&
    row.turns === 0 &&
    row.steps === 0 &&
    row.tools === 0 &&
    row.waitMs === 0 &&
    row.genMs === 0 &&
    row.toolMs === 0
  )
}

/** 同一个 (turn, step) 前后两次样本的模型不同时，旧模型的记账减完会归零。 */
function isZeroModel(row) {
  return row.tokens === 0 && row.inTok === 0 && row.outTok === 0 && row.cacheRead === 0 && row.n === 0
}

/** 天｜小时的计数行。 */
function bucket(map, key) {
  let row = map.get(key)
  if (row === undefined) {
    row = { ...emptyTotals(), models: new Map() }
    map.set(key, row)
  }
  return row
}

function sourceKey(source) {
  const provider = typeof source?.provider === 'string' ? source.provider : '—'
  const model = typeof source?.model === 'string' ? source.model : '—'
  return `${provider}/${model}`
}

/**
 * 折一个会话的全部事件。
 * @param sessionId - 会话 id，只用于「这个范围有几个会话」去重。
 * @param events - 原始事件数组（seq 升序）。
 * @returns 会话摘要：按天、按小时、按模型的计数与样本。
 */
export function foldSession(sessionId, events) {
  const days = new Map()
  const hours = new Map()
  const pendingCalls = new Map()
  let open = null
  let currentModel = '—/—'
  let lastSample = null
  let lastTurn = null

  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    switch (event.type) {
      case 'request/context': {
        const key = sourceKey(event.data)
        if (key !== '—/—') currentModel = key
        break
      }
      case 'request/header': {
        const key = sourceKey(event.data?.header?.config)
        if (key !== '—/—') currentModel = key
        break
      }
      case 'step/start':
        open = { turn: event.data?.turn, step: event.data?.step, start: event.time, first: null }
        break
      case 'llm/retry-started':
        // 重试结束「同名样本」的替换窗口（同 tokenUsage 投影）。
        if (lastSample !== null && lastSample.turn === event.data?.turn && lastSample.step === event.data?.step) {
          lastSample = null
        }
        break
      case 'assistant/attempt': {
        const sample = usageOf(event)
        if (sample !== undefined) recordUsage(event, sample, currentModel)
        if (open === null) break
        if (open.turn !== event.data?.turn || open.step !== event.data?.step) break
        const first = firstTokenTime(event.data?.stream)
        if (open.first === null && first !== undefined) open.first = first
        break
      }
      case 'assistant/message': {
        // 用量无条件记账（`tokenUsage` 投影就是这么加的）；耗时才要求对上 step 边界。
        const time = event.time
        const key = sourceKey(event.data?.message?.source)
        if (key !== '—/—') currentModel = key
        const sample = usageOf(event)
        if (sample !== undefined) recordUsage(event, sample, currentModel, key)

        const matched = open !== null && open.turn === event.data?.turn && open.step === event.data?.step
        if (!matched) break
        const day = bucket(days, dayKey(time))
        const hour = bucket(hours, hourKey(time))
        const first = open.first ?? firstTokenTime(event.data?.stream)
        if (first !== undefined) {
          const ttft = Math.max(0, first - open.start)
          day.waitMs += ttft
          hour.waitMs += ttft
          const dayModel = modelRow(day.models, key)
          dayModel.n += 1
          dayModel.ttft.push(ttft)
          const outTokens = event.data?.usage?.outputTokens
          if (typeof outTokens === 'number' && Number.isFinite(outTokens) && outTokens >= 0) {
            const decode = Math.max(0, time - first)
            day.genMs += decode
            hour.genMs += decode
            // t/s 的样本只收真吐过 token 的那一次：0 会把中位数一路往下拽。
            if (decode > 0 && outTokens > 0) dayModel.tps.push((outTokens * 1000) / decode)
          }
        }
        open = null
        break
      }
      case 'tool/call': {
        const callId = event.data?.callId
        if (typeof callId === 'string') pendingCalls.set(callId, event.time)
        break
      }
      case 'tool/result': {
        const callId = event.data?.message?.source?.callId
        if (typeof callId !== 'string' || !pendingCalls.has(callId)) break
        const spent = Math.max(0, event.time - pendingCalls.get(callId))
        pendingCalls.delete(callId)
        for (const target of [bucket(days, dayKey(event.time)), bucket(hours, hourKey(event.time))]) {
          target.toolMs += spent
          target.tools += 1
        }
        break
      }
      case 'turn/end':
        // 没落地的工具调用属于取消或失败的轮，丢掉，别跨天挂着（同 projection）。
        pendingCalls.clear()
        break
      case 'step/end': {
        // 步骤每个 step/end 记一次，轮次只在这一轮的第一个 step/end 记（同 sessionStats）。
        // 步骤数不是「组装出消息的次数」：取消 / 失败 / max-tokens 的步骤也各落一个 step/end。
        const newTurn = lastTurn !== event.data?.turn
        lastTurn = event.data?.turn
        for (const target of [bucket(days, dayKey(event.time)), bucket(hours, hourKey(event.time))]) {
          if (newTurn) target.turns += 1
          target.steps += 1
        }
        open = null
        break
      }
      default:
        break
    }
  }

  return { id: sessionId, days, hours }

  /** 一条用量样本按 (turn, step) 后写覆盖前写；覆盖时先把上一次的贡献扣掉。 */
  function recordUsage(event, usage, fallbackKey, explicitKey) {
    const turn = event.data?.turn
    const step = event.data?.step
    const key = explicitKey !== undefined && explicitKey !== '—/—' ? explicitKey : fallbackKey
    const uncached = count(usage?.inputTokens)
    const outTok = count(usage?.outputTokens)
    const cacheRead = count(usage?.cacheReadTokens)
    const cacheWrite = count(usage?.cacheWriteTokens)
    // 输入侧记「模型实际吃进去的量」：未缓存 + 缓存读 + 缓存写。
    // 只记未缓存会把命中率 98~99% 的会话少算几十倍。
    const inTok = uncached + cacheRead + cacheWrite
    const same = lastSample !== null && lastSample.turn === turn && lastSample.step === step
    if (same) dropContribution(lastSample)
    const contribution = {
      turn,
      step,
      day: dayKey(event.time),
      hour: hourKey(event.time),
      key,
      tokens: inTok + outTok,
      inTok,
      outTok,
      cacheRead,
    }
    addContribution(contribution)
    lastSample = contribution
  }

  function addContribution(row) {
    const day = bucket(days, row.day)
    day.tokens += row.tokens
    day.inTok += row.inTok
    day.outTok += row.outTok
    day.cacheRead += row.cacheRead
    const dayModel = modelRow(day.models, row.key)
    dayModel.tokens += row.tokens
    dayModel.inTok += row.inTok
    dayModel.outTok += row.outTok
    dayModel.cacheRead += row.cacheRead
    const hour = bucket(hours, row.hour)
    hour.tokens += row.tokens
    hour.inTok += row.inTok
    hour.outTok += row.outTok
    hour.cacheRead += row.cacheRead
    const hourModel = modelRow(hour.models, row.key)
    hourModel.tokens += row.tokens
    hourModel.inTok += row.inTok
    hourModel.outTok += row.outTok
    hourModel.cacheRead += row.cacheRead
  }

  function dropContribution(row) {
    // 只用 get：为了扣一笔而新建一个桶，扣完再删，纯属绕路。
    const day = days.get(row.day)
    if (day !== undefined) {
      subtractInto(day, row)
      const dayModel = day.models.get(row.key)
      if (dayModel !== undefined) {
        subtractInto(dayModel, row)
        if (isZeroModel(dayModel)) day.models.delete(row.key)
      }
      if (isZeroBucket(day)) days.delete(row.day)
    }
    const hour = hours.get(row.hour)
    if (hour !== undefined) {
      subtractInto(hour, row)
      const hourModel = hour.models.get(row.key)
      if (hourModel !== undefined) {
        subtractInto(hourModel, row)
        if (isZeroModel(hourModel)) hour.models.delete(row.key)
      }
      if (isZeroBucket(hour)) hours.delete(row.hour)
    }
  }
}

/**
 * 摘要 ↔ 纯 JSON。`foldSession()` 的返回值里有两层 Map，直接 `JSON.stringify` 会变成
 * `{}`，所以显式转成数组；Host 用它把摘要写进本地缓存，重启后不必再解压日志。
 */
function encodeBucket(row) {
  return { ...row, models: [...row.models].map(([key, model]) => [key, model]) }
}

function decodeBucket(row) {
  const { models, ...rest } = row
  return {
    ...rest,
    models: new Map((models ?? []).map(([key, model]) => [key, { ...model, ttft: model.ttft ?? [], tps: model.tps ?? [] }])),
  }
}

export function encodeSummary(summary) {
  return {
    id: summary.id,
    days: [...summary.days].map(([key, row]) => [key, encodeBucket(row)]),
    hours: [...summary.hours].map(([key, row]) => [key, encodeBucket(row)]),
  }
}

export function decodeSummary(payload) {
  return {
    id: payload.id,
    days: new Map((payload.days ?? []).map(([key, row]) => [key, decodeBucket(row)])),
    hours: new Map((payload.hours ?? []).map(([key, row]) => [key, decodeBucket(row)])),
  }
}

/** 中位数；没有样本给 null（前端据此显示「—」）。 */
export function median(samples) {
  if (!Array.isArray(samples) || samples.length === 0) return null
  const sorted = [...samples].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function shareRows(models, limit = 3) {
  const rows = []
  for (const [key, row] of models) rows.push({ key, tokens: row.tokens })
  rows.sort((a, b) => b.tokens - a.tokens)
  return { rows: rows.slice(0, limit), otherTokens: rows.slice(limit).reduce((sum, row) => sum + row.tokens, 0) }
}

function publicBucket(row, keyName, key, sessions) {
  const shares = shareRows(row.models)
  return {
    [keyName]: key,
    tokens: row.tokens,
    inTok: row.inTok,
    outTok: row.outTok,
    cacheRead: row.cacheRead,
    sessions,
    turns: row.turns,
    steps: row.steps,
    tools: row.tools,
    waitMs: row.waitMs,
    genMs: row.genMs,
    toolMs: row.toolMs,
    models: shares.rows,
    otherTokens: shares.otherTokens,
    // 前 3 名之外还有多少，悬浮卡用来说「其他 N 个」（不然卡片各行加起来 ≠ 格子）。
    modelCount: row.models.size,
  }
}

/**
 * 把一串会话摘要折成某段日期上的快照（两端都含；日期是 YYYY-MM-DD，字符串比较即可）。
 * @param summaries - `foldSession()` 的返回值数组。
 * @param range - `{ from, to }`，本地日期字符串。
 */
export function aggregate(summaries, range) {
  const { from, to } = range
  const days = new Map()
  const hours = new Map()
  const models = new Map()
  const sessionsPerDay = new Map()
  const totals = { ...emptyTotals(), sessions: 0 }

  for (const summary of summaries) {
    let inRange = false
    for (const [key, row] of summary.days) {
      if (key < from || key > to) continue
      inRange = true
      sessionsPerDay.set(key, (sessionsPerDay.get(key) ?? 0) + 1)
      addInto(bucket(days, key), row)
      for (const [modelKey, model] of row.models) {
        const dayModel = modelRow(bucket(days, key).models, modelKey)
        dayModel.tokens += model.tokens
        dayModel.inTok += model.inTok
        dayModel.outTok += model.outTok
        dayModel.cacheRead += model.cacheRead
        dayModel.n += model.n
        dayModel.tools += model.tools
        const into = modelRow(models, modelKey)
        into.tokens += model.tokens
        into.inTok += model.inTok
        into.outTok += model.outTok
        into.cacheRead += model.cacheRead
        into.n += model.n
        into.tools += model.tools
        for (const sample of model.ttft) into.ttft.push(sample)
        for (const sample of model.tps) into.tps.push(sample)
      }
    }
    if (inRange) totals.sessions += 1

    for (const [key, row] of summary.hours) {
      const day = key.slice(0, 10)
      if (day < from || day > to) continue
      addInto(bucket(hours, key), row)
      for (const [modelKey, model] of row.models) {
        const hourModel = modelRow(bucket(hours, key).models, modelKey)
        hourModel.tokens += model.tokens
        hourModel.n += model.n
      }
    }
  }

  const dayRows = [...days.keys()].sort().map((key) => {
    const row = days.get(key)
    addInto(totals, row)
    return publicBucket(row, 'day', key, sessionsPerDay.get(key) ?? 0)
  })

  const hourRows = [...hours.keys()].sort().map((key) => publicBucket(hours.get(key), 'hour', key, 0))

  const modelRows = [...models.keys()]
    .map((key) => {
      const row = models.get(key)
      const slash = key.indexOf('/')
      const sampled = row.inTok
      return {
        key,
        provider: slash < 0 ? key : key.slice(0, slash),
        model: slash < 0 ? '' : key.slice(slash + 1),
        n: row.n,
        tokens: row.tokens,
        inTok: row.inTok,
        outTok: row.outTok,
        cacheRead: row.cacheRead,
        cacheRate: sampled > 0 ? row.cacheRead / sampled : null,
        ttftMs: median(row.ttft),
        tps: median(row.tps),
        tools: row.tools,
      }
    })
    .sort((a, b) => b.tokens - a.tokens)

  return { totals, days: dayRows, hours: hourRows, models: modelRows }
}