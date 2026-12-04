/**
 * Host 半边：把本机的会话日志折成一份用量快照，只回答一个只读 GET。
 *
 * 数据只从 `ctx.sessionQuery` 来（live 优先的会话视图，底子是本机的会话日志），
 * 不联网、不写回任何会话。折叠口径在 `lib/fold.js`，与 dsh 自带的 `sessionStats` /
 * `tokenUsage` 投影逐项一致（`test/conformance.mjs` 拿真实日志核对）。
 *
 * 每次请求都重新问一遍 `listSessions()`：变了的会话重折，其余直接用上一次的结果，
 * 所以反复打开面板是便宜的。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FOLD_VERSION, aggregate, dayKey, decodeSummary, encodeSummary, foldSession } from './lib/fold.js'

const ROUTE = '/api/usage-prism'
const DAY_MS = 86400000
const STORE_VERSION = 1

/**
 * 摘要缓存的落盘位置：macOS 用 `~/Library/Caches`，其余平台遵守 `XDG_CACHE_HOME`
 * （没设就退回 `~/.cache`）。缓存只用来省掉重启后的重折，删掉会自动重建。
 */
function cacheDir() {
  const home = os.homedir()
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Caches')
  const xdg = process.env.XDG_CACHE_HOME
  return xdg !== undefined && xdg !== '' ? xdg : path.join(home, '.cache')
}

const STORE_FILE = path.join(cacheDir(), 'dsh-usage-prism', 'summaries.json')

/**
 * 一行诊断。固定为 `<标签>: <来源>: <详情>` 的单行文本，写 stderr 而不是日志服务：
 * 面板是不是活着，看一眼终端最直接。`来源` 里不放冒号，`详情` 压成一行并截断，
 * 免得一条异常把整行撑开。
 */
function log(source, detail) {
  const text = String(detail).replace(/\s+/g, ' ').trim().slice(0, 300)
  process.stderr.write(`usage-prism: ${source}: ${text}\n`)
}

function localMidnight(ms) {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** 四种时间尺度的起止日（本地日历，含今天）。 */
export function scopeRange(scope, now = Date.now()) {
  const today = localMidnight(now)
  const day = new Date(today)
  if (scope === 'week') {
    // 周一算一周的头：JS 的 getDay() 里周日是 0，先挪成「离周一差几天」。
    const offset = (day.getDay() + 6) % 7
    return { from: new Date(today - offset * DAY_MS), to: day }
  }
  if (scope === 'month') return { from: new Date(day.getFullYear(), day.getMonth(), 1), to: day }
  if (scope === 'year') return { from: new Date(day.getFullYear(), 0, 1), to: day }
  return { from: day, to: day }
}

export function apply(ctx, config = {}) {
  const cache = new Map()
  let inflight = null
  let lastLine = ''
  let store = null
  let writing = null
  let storePending = false

  const sessionQuery = () => ctx.get('sessionQuery')

  /** 读一次磁盘摘要；坏了就当没有（缓存永远可以重建）。 */
  async function loadStore() {
    if (store !== null) return store
    store = new Map()
    try {
      const payload = JSON.parse(await fs.promises.readFile(STORE_FILE, 'utf8'))
      if (payload?.version !== STORE_VERSION) return store
      for (const [id, entry] of Object.entries(payload.entries ?? {})) {
        if (typeof entry?.key !== 'string' || entry.summary === undefined) continue
        store.set(id, { key: entry.key, summary: decodeSummary(entry.summary) })
      }
    } catch {
      /* 没有缓存或读不动：当空的，下面会重折 */
    }
    return store
  }

  /** 摘要变了就写回去；异步、原子替换，写失败只丢下一次的加速。 */
  function saveStore() {
    // 上一笔还在写：记一笔待办，写完再补一次，别把这一轮算出来的摘要丢掉。
    if (writing !== null) {
      storePending = true
      return
    }
    const entries = {}
    for (const [id, entry] of cache) {
      // 正在写的会话（`live:`）下次启动必然重折，不占磁盘位置。
      if (typeof entry.key !== 'string' || entry.key.startsWith('live:')) continue
      entries[id] = { key: entry.key, summary: encodeSummary(entry.summary) }
    }
    // 一条都存不下来（比如这一轮根本没拿到会话索引）：别拿空表把好缓存冲掉。
    if (Object.keys(entries).length === 0) return
    const body = JSON.stringify({ version: STORE_VERSION, entries })
    writing = (async () => {
      try {
        await fs.promises.mkdir(path.dirname(STORE_FILE), { recursive: true })
        // 临时名带上随机后缀：两个实例同时写也不会撞同一个文件名。
        const temp = `${STORE_FILE}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
        await fs.promises.writeFile(temp, body)
        await fs.promises.rename(temp, STORE_FILE)
        // 本进程眼里磁盘就是这一份了，后面命中直接查它，不必等下次重启。
        store = new Map(cache)
      } catch (error) {
        log('摘要缓存', `没写成：${error instanceof Error ? error.message : String(error)}`)
      } finally {
        writing = null
        if (storePending) {
          storePending = false
          saveStore()
        }
      }
    })()
  }

  async function foldAll() {
    const query = sessionQuery()
    if (query === undefined) throw new Error('sessionQuery 不可用')
    const persistence = ctx.get('sessionPersistence')
    const sessions = ctx.get('sessions')
    const records = await query.listSessions()
    const saved = await loadStore()
    // 一次列全的变化令牌，省掉逐个会话去 stat
    const keys = new Map()
    if (persistence !== undefined) {
      try {
        for (const item of await persistence.list()) {
          if (typeof item?.header?.id !== 'string') continue
          // `revision` 是权威的变化令牌（含字节数与 mtime，跨重启可比），拿不到才退到字节数。
          const token =
            typeof item.revision === 'string' && item.revision !== ''
              ? item.revision
              : typeof item.sizeBytes === 'number'
                ? `${item.sizeBytes}:${item.eventCount ?? ''}`
                : null
          if (token !== null) keys.set(item.header.id, `v${FOLD_VERSION}:${token}`)
        }
      } catch (error) {
        // 列不出来就都当没命中：宁愿这一轮重折，也别拿不准的令牌去命中旧摘要。
        log('索引缺失', `本轮全部重折：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const next = new Map()
    let skipped = 0
    let refolded = 0
    const started = Date.now()

    /** 折一个会话：命中内存 / 磁盘就不读日志，否则读一遍再折。 */
    const foldOne = async (record) => {
      const id = record.header?.id
      if (typeof id !== 'string') return
      const live = record.live === true
      // 稳定的变化令牌：写完的会话用 `revision`（跨重启也成立）；
      // 正在写的会话用内存日志的 seq（磁盘上的那份可能还没落全）。
      let key = keys.get(id) ?? null
      if (live && sessions !== undefined) {
        try {
          const seq = sessions.get(id)?.seq
          if (typeof seq === 'number') key = `live:${seq}`
        } catch {
          /* 读不到就用磁盘那把钥匙 */
        }
      }
      const memo = cache.get(id)
      const disk = saved.get(id)
      // 正在写的会话每次重折（内存里的才最新）；其余只认 key 相同的
      if (!live && key !== null && memo !== undefined && memo.key === key) {
        next.set(id, memo)
        return
      }
      if (!live && key !== null && disk !== undefined && disk.key === key) {
        next.set(id, disk)
        return
      }
      try {
        const snapshot = await query.readSession(id)
        next.set(id, { key, summary: foldSession(id, snapshot.events) })
        refolded += 1
      } catch (error) {
        skipped += 1
        log('跳过', `${id}：${error instanceof Error ? error.message : String(error)}`)
      }
    }

    // 冷启动的时间几乎全花在读日志（解压 + 解析 + 克隆），这几步都是同步的 CPU 活：
    // 同一个线程里并发读没有收益，所以一个个来，省内存。
    for (const record of records) await foldOne(record)

    cache.clear()
    for (const [id, entry] of next) cache.set(id, entry)
    if (refolded > 0) saveStore()
    return {
      summaries: [...next.values()].map((entry) => entry.summary),
      skipped,
      refolded,
      ms: Date.now() - started,
      total: records.length,
    }
  }

  async function snapshot(scope) {
    // 同一时间的多个请求共用一次折叠。
    if (inflight === null) {
      inflight = foldAll().finally(() => {
        inflight = null
      })
    }
    const folded = await inflight
    const now = Date.now()
    const range = scopeRange(scope, now)
    const from = dayKey(range.from.getTime())
    const to = dayKey(range.to.getTime())
    const aggregated = aggregate(folded.summaries, { from, to })
    const snapshot = {
      scope,
      from,
      to,
      today: dayKey(now),
      generatedAt: now,
      corpus: { sessions: folded.total, skipped: folded.skipped, refolded: folded.refolded, buildMs: folded.ms },
      totals: aggregated.totals,
      days: aggregated.days,
      hours: scope === 'day' ? aggregated.hours : [],
      models: aggregated.models,
    }
    const detail = `${scope} ${from}..${to} · ${snapshot.totals.tokens} tokens · ${folded.refolded}/${folded.total} 重折 · ${folded.ms}ms`
    if (detail !== lastLine) {
      log('就绪', detail)
      lastLine = detail
    }
    return snapshot
  }

  ctx.inject(['webServer'], (web) => {
    web.effect(() =>
      web.webServer.register({
        kind: 'exact',
        path: ROUTE,
        // 会话日志是本机隐私：这个端点走 dsh 自己的鉴权。
        auth: 'required',
        resource: async (request) => {
          const url = new URL(request.url)
          const scope = url.searchParams.get('scope') ?? 'week'
          if (!['day', 'week', 'month', 'year'].includes(scope)) {
            return Response.json({ error: 'scope 只能是 day/week/month/year' }, { status: 400 })
          }
          try {
            const body = await snapshot(scope)
            return Response.json(body, { headers: { 'cache-control': 'no-store' } })
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            log('快照失败', message)
            return Response.json({ error: message }, { status: 500, headers: { 'cache-control': 'no-store' } })
          }
        },
      }),
    )
  })
}