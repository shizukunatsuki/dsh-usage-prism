/**
 * 与 dsh 自己的投影对账：逐会话把 `foldSession()` 的结果和 `sessionStats` / `tokenUsage`
 * 投影比，要求**逐项相等**（不是近似）。两者口径本来就该一样，差一点都说明折叠写歪了。
 *
 * 这是个可选脚本，不属于 `npm test`：它要读本机的真实会话日志与投影缓存。
 * 找不到日志、找不到投影、或者这台机器的 node 没有 zstd 时，它会直说原因并跳过，
 * 不会报一个假的通过。
 *
 * 用法：
 *   node test/conformance.mjs [--sessions <dir>] [--projcache <dir>]
 * 不给参数时自动找 `$DSH_HOME`、当前目录下的 `home/`、`~/.dsh`。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { aggregate, dayKey, decodeSummary, encodeSummary, foldSession } from '../lib/fold.js'

/** 命令行只认两个可选的目录参数，够用了。 */
function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (flag === '--sessions' && value !== undefined) {
      out.sessions = path.resolve(value)
      i += 1
    } else if (flag === '--projcache' && value !== undefined) {
      out.projcache = path.resolve(value)
      i += 1
    }
  }
  return out
}

/** 依次找这几个位置，第一个存在的胜出。 */
function firstExisting(candidates) {
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir
  }
  return null
}

function listLogs(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) listLogs(full, out)
    else if (entry.name.endsWith('.jsonl.zstd')) out.push(full)
  }
  return out
}

function readEvents(file) {
  const text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8')
  const events = []
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      events.push(JSON.parse(line))
    } catch {
      /* 真实日志里出现过半行：坏行跳过，不该让整次对账失败 */
    }
  }
  return events
}

function sumDays(summary) {
  const out = {
    tokens: 0,
    inTok: 0,
    outTok: 0,
    cacheRead: 0,
    turns: 0,
    steps: 0,
    tools: 0,
    waitMs: 0,
    genMs: 0,
    toolMs: 0,
    ttftSteps: 0,
  }
  for (const row of summary.days.values()) {
    out.tokens += row.tokens
    out.inTok += row.inTok
    out.outTok += row.outTok
    out.cacheRead += row.cacheRead
    out.turns += row.turns
    out.steps += row.steps
    out.tools += row.tools
    out.waitMs += row.waitMs
    out.genMs += row.genMs
    out.toolMs += row.toolMs
    for (const model of row.models.values()) out.ttftSteps += model.ttft.length
  }
  return out
}

function skip(reason) {
  console.log(`SKIP ${reason}`)
  process.exit(0)
}

if (typeof zlib.zstdDecompressSync !== 'function') {
  skip(`这个 node（${process.version}）没有 zstd，读不了会话日志`)
}

const args = parseArgs(process.argv.slice(2))
const dshHome = process.env.DSH_HOME
const roots = [...(dshHome !== undefined && dshHome !== '' ? [dshHome] : []), path.resolve('home'), path.join(os.homedir(), '.dsh')]

const sessionsRoot =
  args.sessions ??
  firstExisting(roots.flatMap((root) => [path.join(root, 'sessions'), path.join(root, 'home', 'sessions')]))
if (sessionsRoot === null) skip('没找到会话日志目录（试过 $DSH_HOME、./home、~/.dsh），可以用 --sessions 指定')

const projcacheRoot =
  args.projcache ??
  firstExisting(
    roots.flatMap((root) => [
      path.join(root, 'storages', 'session_projcache', 'sessions'),
      path.join(root, 'home', 'storages', 'session_projcache', 'sessions'),
    ]),
  )
if (projcacheRoot === null) skip('没找到投影缓存目录，可以用 --projcache 指定')

const logs = listLogs(sessionsRoot)
if (logs.length === 0) skip(`${sessionsRoot} 里没有会话日志`)

let checked = 0
let skipped = 0
let withoutProjection = 0
const failures = []
const allSummaries = []

for (const file of logs) {
  const events = readEvents(file)
  const header = events[0]
  if (header?.type !== 'session' || typeof header.id !== 'string') {
    skipped += 1
    continue
  }
  const summary = foldSession(header.id, events)
  allSummaries.push(summary)

  const cacheFile = [path.join(projcacheRoot, `${header.id}.json`), path.join(projcacheRoot, `${header.id.replace(/^session-/, '')}.json`)].find(
    (candidate) => fs.existsSync(candidate),
  )
  if (cacheFile === undefined) {
    withoutProjection += 1
    continue
  }
  const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
  const rows = cached?.record?.rows ?? {}
  const stats = rows.sessionStats?.val
  const usage = rows.tokenUsage?.val
  const seq = rows.sessionStats?.seq
  if (stats === undefined || usage === undefined || typeof seq !== 'number') {
    withoutProjection += 1
    continue
  }

  // 投影缓存停在 asOfSeq：只折到那一条，才是同一时刻的量。
  const bounded = foldSession(
    header.id,
    events.filter((event) => typeof event.seq === 'number' && event.seq <= seq),
  )
  const mine = sumDays(bounded)
  checked += 1

  const expect = {
    waitMs: stats.ttftMs,
    genMs: stats.decodeMs,
    toolMs: stats.toolMs,
    turns: stats.turns,
    // 步骤数不是「组装出消息的步骤」：取消 / 失败 / max-tokens 也各落一个 step/end。
    steps: stats.steps,
    ttftSteps: stats.ttftSteps,
    // 输入侧含缓存：未缓存 + 缓存读 + 缓存写，三者都对得上才叫准
    inTok: usage.totals.uncachedInputTokens + usage.totals.cacheReadTokens + (usage.totals.cacheWriteTokens ?? 0),
    outTok: usage.totals.outputTokens,
    cacheRead: usage.totals.cacheReadTokens,
  }
  for (const [key, want] of Object.entries(expect)) {
    if (mine[key] !== want) failures.push(`${header.id} ${key}: fold=${mine[key]} projection=${want}`)
  }
}

console.log(`核对 ${checked} 个会话（${skipped} 个日志不完整、${withoutProjection} 个没有可用投影）`)
if (failures.length > 0) {
  console.log(`FAIL 不一致 ${failures.length} 处：`)
  for (const line of failures.slice(0, 20)) console.log(`  ${line}`)
  process.exit(1)
}

// 摘要要能原样走一遍 JSON（Host 会把摘要存磁盘，重启后直接复用）：绕一圈数字必须不变。
{
  const roundTrip = allSummaries.map((summary) => decodeSummary(JSON.parse(JSON.stringify(encodeSummary(summary)))))
  const whole = { from: '0000-00-00', to: '9999-99-99' }
  if (JSON.stringify(aggregate(allSummaries, whole)) !== JSON.stringify(aggregate(roundTrip, whole))) {
    console.log('FAIL 摘要过一遍 JSON 之后数字变了（磁盘缓存的编码 / 解码有问题）')
    process.exit(1)
  }
}

// 再自检一次聚合：所有天加起来必须等于所有会话加起来。
{
  const bySession = allSummaries.reduce((sum, summary) => sum + sumDays(summary).waitMs, 0)
  const byDay = aggregate(allSummaries, { from: '0000-00-00', to: '9999-99-99' }).days.reduce((sum, day) => sum + day.waitMs, 0)
  if (bySession !== byDay) {
    console.log(`FAIL 聚合不等：按会话=${bySession} 按天=${byDay}`)
    process.exit(1)
  }
}

const today = dayKey(Date.now())
const snapshot = aggregate(allSummaries, { from: today, to: today })
console.log(`OK 口径一致；今天 ${snapshot.totals.tokens} tokens / ${snapshot.models.length} 个模型 / 共 ${allSummaries.length} 个会话`)