/**
 * 摘要缓存的全链路检查：跨进程命中、只重折变了的会话、口径版本失效、坏文件自愈。
 *
 * 为什么要有：这份缓存是「重启后打开面板不用等」的唯一依靠，而它经过的路径
 * （`sessionPersistence.list()` → 变化令牌 → 命中 / 重折）在折叠测试和渲染测试里都碰不到。
 * 这里用假 ctx 把 `index.js` 的 `apply()` 真跑起来，把 HOME 指到临时目录，不碰真实缓存。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-usage-prism-'))
process.env.HOME = home
process.env.XDG_CACHE_HOME = path.join(home, '.cache')

// HOME 必须先定下来：STORE_FILE 在 index.js 加载时就算好了。
const { apply } = await import('../index.js')
const { FOLD_VERSION } = await import('../lib/fold.js')
/** 磁盘键前缀跟着折叠口径走：断言用它，免得每升一次版本都改一遍这里。 */
const V = `v${FOLD_VERSION}:`
/** 与 index.js 的 cacheDir() 相同：macOS 走 Library/Caches，其余平台走 XDG_CACHE_HOME。 */
const STORE_FILE =
  process.platform === 'darwin'
    ? path.join(home, 'Library', 'Caches', 'dsh-usage-prism', 'summaries.json')
    : path.join(process.env.XDG_CACHE_HOME, 'dsh-usage-prism', 'summaries.json')

const IDS = ['s-a', 's-b', 's-c']
const LIVE = 's-c'
const NOW = Date.now()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 摘要文件的修改时间；还没写出来就是 0。 */
function storeMtime() {
  try {
    return fs.statSync(STORE_FILE).mtimeMs
  } catch {
    return 0
  }
}

/**
 * 写盘是异步的（tmp + rename），测试得等它落地。
 * 不用固定 sleep：机器一忙就会短上几十毫秒，读到的还是上一轮的文件。
 */
async function settleWrites(before) {
  const deadline = Date.now() + 1500
  let last = storeMtime()
  let stableSince = Date.now()
  while (Date.now() < deadline) {
    const now = storeMtime()
    if (now !== last) {
      last = now
      stableSince = Date.now()
    }
    // 变过了、而且安静了一小会儿：这一轮的写已经落完
    if (now !== before && Date.now() - stableSince >= 30) return
    // 一直没变：这一轮本来就不该写（比如拿不到会话索引），别干等
    if (now === before && Date.now() - stableSince >= 300) return
    await sleep(10)
  }
}

/* 插件写 stderr 的每一行都收起来，顺手验一下日志形状。 */
const logged = []
const writeToStderr = process.stderr.write.bind(process.stderr)
process.stderr.write = (chunk, ...rest) => {
  logged.push(String(chunk))
  return writeToStderr(chunk, ...rest)
}

/** 一个会话的日志：一条 assistant/message，带一份用量样本。 */
function eventsOf(id) {
  return [
    { type: 'session', id, time: NOW },
    {
      type: 'assistant/message',
      time: NOW,
      data: {
        turn: 1,
        step: 1,
        usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 0 },
        message: { source: { provider: 'p', model: 'm' } },
      },
    },
  ]
}

function state() {
  return {
    revisions: Object.fromEntries(IDS.map((id) => [id, 'r1'])),
    reads: 0,
    listFails: false,
    noRevision: false,
    sizes: {},
  }
}

/** 起一个 `apply()` 实例（= 一个 dsh 进程），返回打一次请求的办法。 */
function boot(current) {
  let route = null
  const web = {
    webServer: {
      register(options) {
        route = options.resource
      },
    },
    effect(fn) {
      fn()
    },
  }
  const ctx = {
    get(name) {
      if (name === 'sessionQuery') {
        return {
          listSessions: async () => IDS.map((id) => ({ header: { id }, live: id === LIVE })),
          readSession: async (id) => {
            current.reads += 1
            return { events: eventsOf(id) }
          },
        }
      }
      if (name === 'sessionPersistence') {
        return {
          list: async () => {
            if (current.listFails) throw new Error('索引还没就绪')
            return IDS.map((id) =>
              current.noRevision
                ? { header: { id }, sizeBytes: current.sizes[id] ?? 0 }
                : { header: { id }, revision: current.revisions[id] },
            )
          },
        }
      }
      if (name === 'sessions') return { get: (id) => ({ seq: id === LIVE ? 7 : undefined }) }
      if (name === 'webServer') return web
      return undefined
    },
    inject(_names, callback) {
      callback(web)
    },
  }
  apply(ctx)
  return async () => {
    const before = storeMtime()
    const response = await route(new Request('http://local/api/usage-prism?scope=day'))
    assert.equal(response.status, 200, `请求失败：${response.status}`)
    const body = await response.json()
    await settleWrites(before)
    return body
  }
}

const readStore = () => JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'))

test('冷启动：磁盘空，全部重折并写盘', async () => {
  const current = state()
  const body = await boot(current)()
  assert.equal(body.corpus.refolded, 3)
  assert.equal(body.corpus.sessions, 3)
  assert.equal(current.reads, 3)
  assert.ok(fs.existsSync(STORE_FILE), '摘要没落盘')

  const payload = readStore()
  assert.equal(typeof payload.version, 'number')
  const keys = Object.values(payload.entries).map((entry) => entry.key)
  assert.equal(keys.some((key) => key.startsWith('live:')), false, '正在写的会话不该写进磁盘缓存')
  assert.ok(keys.every((key) => key.startsWith(V)), `磁盘键没带口径版本（应为 ${V}）：${keys.join(',')}`)

  // 日志行是给人看的单行文本，不该被异常撑成多行
  const mine = logged.filter((line) => line.startsWith('usage-prism:'))
  assert.ok(mine.length > 0, '一条插件日志都没抓到')
  for (const line of mine) {
    assert.equal(line.includes('\n\n'), false, '日志行里有空行')
    assert.match(line, /^usage-prism: [^:\s][^:]*: \S/, `日志行形状不对：${line.trim()}`)
  }
  assert.ok(mine.some((line) => /^usage-prism: 就绪: day /.test(line)), '就绪行没有带来源段')
})

test('重启：命中磁盘，只重折正在写的那个会话', async () => {
  const current = state()
  const body = await boot(current)()
  assert.equal(body.corpus.refolded, 1)
  assert.equal(current.reads, 1)
})

test('会话变了：只重折它', async () => {
  const current = state()
  current.revisions['s-a'] = 'r2'
  const body = await boot(current)()
  assert.equal(body.corpus.refolded, 2)
  assert.equal(current.reads, 2)
})

test('折叠口径变了：旧摘要整份失效', async () => {
  const payload = readStore()
  for (const entry of Object.values(payload.entries)) entry.key = entry.key.replace(V, 'v0:')
  fs.writeFileSync(STORE_FILE, JSON.stringify(payload))

  const current = state()
  const body = await boot(current)()
  assert.equal(body.corpus.refolded, 3)
})

test('坏文件：当空的，重折后自己长回来', async () => {
  fs.writeFileSync(STORE_FILE, '{ 这不是 JSON')
  const first = state()
  assert.equal((await boot(first)()).corpus.refolded, 3)
  const second = state()
  assert.equal((await boot(second)()).corpus.refolded, 1)
})

test('会话索引取不到：全量重折，但不拿空表冲掉好缓存', async () => {
  const before = readStore().entries
  const broken = state()
  broken.listFails = true
  const body = await boot(broken)()
  assert.equal(body.corpus.refolded, 3)
  const after = readStore().entries
  assert.equal(Object.keys(after).length, Object.keys(before).length)

  const recovered = state()
  assert.equal((await boot(recovered)()).corpus.refolded, 1)
})

test('拿不到 revision 时退回字节数令牌', async () => {
  const sizes = { 's-a': 100, 's-b': 200, 's-c': 300 }
  const first = state()
  first.noRevision = true
  first.sizes = sizes
  assert.equal((await boot(first)()).corpus.refolded, 3)
  const stored = Object.values(readStore().entries).map((entry) => entry.key)
  assert.ok(stored.includes(`${V}100:`), `没退回字节数令牌：${stored.join(',')}`)

  const second = state()
  second.noRevision = true
  second.sizes = sizes
  assert.equal((await boot(second)()).corpus.refolded, 1)
})

test('清理临时目录', () => {
  fs.rmSync(home, { recursive: true, force: true })
})
