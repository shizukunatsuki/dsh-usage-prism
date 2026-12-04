/**
 * Client 半边：左侧栏里的「用量」面板。
 *
 * 这一半只负责画面：打开面板、切换尺度时各取一次快照，然后把数字摆出来，
 * 悬浮时显示那一格的明细。数据全部来自 Host 的 `GET /api/usage-prism?scope=…`，
 * 浏览器不自己折会话事件——折叠口径只存在一个地方。
 *
 * 颜色分两层：容器、文字、分隔线一律用 `--dsw-alias-*`（跟着深浅色与主题走）；
 * 只有热力图色阶和两条进度条是数据色——它们是图，不是外壳。
 */

const PANEL_ID = 'usage-prism'
const SCOPES = ['day', 'week', 'month', 'year']

/** 文案只备简体中文与英语：`zh*` 走中文，其余一律英语（跟随 dsh 的语言配置）。 */
const TEXT = {
  zh: {
    panel: '用量',
    sub: '近况',
    through: '统计到',
    scopes: { day: '本日', week: '本周', month: '本月', year: '本年' },
    tokens: 'tokens',
    runtime: '运行',
    inLabel: '输入',
    outLabel: '输出',
    cache: '缓存',
    sessions: '会话',
    turns: '轮次',
    steps: '步',
    tools: '次工具',
    timeSplit: '时间去向',
    wait: '等待',
    gen: '生成',
    tool: '工具',
    detail: '详情',
    columns: { model: '模型', n: 'n', tokens: 'tokens', ttft: '首 token', tps: 't/s', cache: '缓存命中' },
    loading: '统计中…',
    loadError: '读不到用量：',
    nothingHere: '这个范围没有记录',
    noModels: '这个范围没有模型记录',
    noRecord: '没有记录',
    otherModels: (n) => `其他 ${n} 个模型`,
    today: '今天',
    skipped: (n) => `有 ${n} 个会话的日志读不出来，已跳过。`,
    weekday: ['日', '一', '二', '三', '四', '五', '六'],
    months: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
  },
  en: {
    panel: 'Usage',
    sub: 'Recent',
    through: 'Through',
    scopes: { day: 'Today', week: 'This week', month: 'This month', year: 'This year' },
    tokens: 'tokens',
    runtime: 'runtime',
    inLabel: 'In',
    outLabel: 'Out',
    cache: 'Cache',
    sessions: 'sessions',
    turns: 'turns',
    steps: 'steps',
    tools: 'tool calls',
    timeSplit: 'Where time went',
    wait: 'Waiting',
    gen: 'Generating',
    tool: 'Tools',
    detail: 'Details',
    columns: { model: 'Model', n: 'n', tokens: 'tokens', ttft: 'First token', tps: 't/s', cache: 'Cache hit' },
    loading: 'Counting…',
    loadError: 'Cannot read usage: ',
    nothingHere: 'Nothing recorded in this range',
    noModels: 'No model activity in this range',
    noRecord: 'no record',
    otherModels: (n) => `${n} more model${n === 1 ? '' : 's'}`,
    today: 'today',
    skipped: (n) => `${n} session log(s) could not be read and were skipped.`,
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  },
}

const CSS = `
.up-root{container-type:inline-size;display:block;height:100%;overflow:auto;color:var(--dsw-alias-label-primary);
  background:var(--dsw-alias-bg-base);font:14px/1.6 -apple-system,"Hiragino Sans","Noto Sans SC",sans-serif;
  --up-rose-1:light-dark(#fde8f0,#a76080);--up-rose-2:light-dark(#fbcee0,#c57197);
  --up-rose-3:light-dark(#f7b4d0,#df85ae);--up-rose-4:light-dark(#f09bc0,#efa2c3);
  --up-rose-5:light-dark(#e584b0,#fcc0d9);--up-rose-6:light-dark(#da6ca0,#fee3ed);
  --up-rose:light-dark(#dd79a7,#f198bb);--up-mint:light-dark(#88d7b9,#7fd9b8);
  --up-lilac:light-dark(#c4bcf1,#bbaff6);--up-accent:light-dark(#bf4a7f,#fe9ac2);
  --up-dim:var(--dsw-alias-label-secondary);--up-rule:var(--dsw-alias-border-l1);
  --up-track:color-mix(in oklab,var(--dsw-alias-label-primary) 9%,transparent)}
.up-inner{max-width:1120px;margin:0 auto;padding:22px 26px 40px;box-sizing:border-box}
.up-head{display:flex;align-items:baseline;gap:10px;margin-bottom:16px}
.up-head h1{font-size:15px;font-weight:600;margin:0}
.up-head .up-sub{font-size:12px;color:var(--up-dim)}
.up-head .up-sp{flex:1}
.up-head .up-stamp{font-size:11px;color:var(--up-dim);font-variant-numeric:tabular-nums}
.up-chips{display:flex;gap:6px;margin-bottom:18px}
.up-chip{line-height:1;padding:6px 12px;border-radius:999px;cursor:pointer;font:inherit;font-size:12px;
  border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--up-dim)}
.up-chip:hover{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.up-chip[data-on="1"]{border-color:var(--up-rose);color:var(--up-accent);font-weight:600;
  background:color-mix(in oklab,var(--up-rose) 14%,transparent)}
.up-cal{position:relative;margin-bottom:24px}
.up-grid{display:grid}
.up-cell{position:relative;border-radius:3px;background:transparent;box-sizing:border-box;cursor:default}
.up-cell[data-lv="0"]{background:light-dark(transparent,color-mix(in oklab,var(--up-rose-4) 16%,transparent))}
.up-cell[data-lv="1"]{background:var(--up-rose-1)}
.up-cell[data-lv="2"]{background:var(--up-rose-2)}
.up-cell[data-lv="3"]{background:var(--up-rose-3)}
.up-cell[data-lv="4"]{background:var(--up-rose-4)}
.up-cell[data-lv="5"]{background:var(--up-rose-5)}
.up-cell[data-lv="6"]{background:var(--up-rose-6)}
.up-cell[data-now="1"]{box-shadow:inset 0 0 0 1.5px var(--up-accent)}
.up-cell[data-lv="5"][data-now="1"],.up-cell[data-lv="6"][data-now="1"]{box-shadow:inset 0 0 0 1.5px light-dark(#fff,rgba(22,16,19,.6))}
.up-cell[data-hover="1"]{outline:1.5px solid var(--up-accent);outline-offset:1px}
.up-cal[data-kind="day"] .up-cell{height:54px;border-radius:4px}
.up-cal[data-kind="week"] .up-cell{height:58px;border-radius:5px}
.up-cal[data-kind="month"] .up-cell{height:42px}
.up-cal[data-kind="year"] .up-cell{aspect-ratio:1 / 1}
.up-cell .up-num{position:absolute;left:3px;top:1px;font-size:9px;line-height:1.2;color:var(--up-dim);font-variant-numeric:tabular-nums}
.up-cell:not([data-lv="0"]) .up-num{color:light-dark(rgba(74,38,54,.55),rgba(22,14,18,.72))}
.up-labels{display:grid;margin-top:5px;font-size:10px;color:var(--up-dim);text-align:center}
.up-labels .up-tdy{color:var(--up-accent)}
.up-months{display:grid;height:14px;margin-left:22px;font-size:9px;color:var(--up-dim);line-height:1}
.up-months span{white-space:nowrap;overflow:visible}
.up-tip{position:absolute;z-index:20;pointer-events:none;background:var(--dsw-alias-hovercard-bg);
  border-radius:10px;box-shadow:var(--dsw-shadow-lv3,rgba(0,0,0,.28) 0 8px 24px);padding:8px 12px;
  font-size:11px;line-height:1.55;white-space:nowrap;color:var(--dsw-alias-hovercard-label-secondary)}
.up-tip b{display:block;color:var(--dsw-alias-hovercard-label-primary);font-weight:600;font-variant-numeric:tabular-nums}
.up-tip .up-tp{display:flex;align-items:baseline;gap:6px;margin-top:2px}
.up-tip .up-dot{flex:none;width:6px;height:6px;border-radius:2px}
.up-tip .up-tp b{margin-left:auto;font-weight:600}
.up-tip .up-x{margin-top:2px}
.up-cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 26px;align-items:start}
.up-col{display:grid;grid-template-rows:18px 46px auto auto;align-content:start}
.up-c1{display:flex;align-items:baseline;gap:8px;min-width:0}
.up-c2{display:flex;align-items:flex-start;min-width:0}
.up-c3{padding:10px 0}
.up-buckets{display:flex;align-items:center;gap:14px;row-gap:6px;flex-wrap:wrap;font-size:10.5px;
  color:var(--up-dim);font-variant-numeric:tabular-nums;white-space:nowrap}
.up-buckets .up-bk{display:flex;align-items:center;gap:4px}
.up-buckets .up-sw{width:6px;height:6px;border-radius:2px;flex:none;display:inline-block}
.up-buckets b{color:var(--dsw-alias-label-primary);font-weight:600;font-size:11px}
.up-buckets em{font-style:normal;font-size:10px}
/* 小标题（两张卡共用）：行高写死成 .up-col 网格第一行的高度（18px）；右边的日期范围
   是同一行的副文本，也取 18px，两者才落在同一条基线上。
   这里不能用 .up-c1 的 align-items:baseline：标题 12px、日期 11px，字号不一样时
   基线对齐会把整行往下顶，标题就压到大数字上。
   日期用自己的 .up-range，别借 .up-note——那是面板底部「读不出的会话」那一行，带 margin-top。 */
.up-c1.up-sec-h{align-items:flex-start}
.up-sec-h h2{font-size:12px;font-weight:600;margin:0;color:var(--up-dim);letter-spacing:.06em;line-height:18px}
.up-sec-h .up-range{font-size:11px;line-height:18px;color:var(--up-dim);font-variant-numeric:tabular-nums}
.up-sum-row{display:flex;align-items:baseline;gap:26px}
.up-big{display:flex;align-items:baseline;gap:7px;min-width:0}
.up-big b{font-size:27px;font-weight:600;line-height:1.1;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.up-big span{font-size:11px;color:var(--up-dim)}
.up-bar{display:flex;height:9px;border-radius:5px;overflow:hidden;background:var(--up-track)}
.up-bar i{display:block;height:100%}
.up-bar .up-wait{background:var(--up-lilac)}
.up-bar .up-gen,.up-bar .up-in{background:var(--up-rose)}
.up-bar .up-cached{background:var(--up-rose-2)}
.up-bar .up-tool,.up-bar .up-out{background:var(--up-mint)}
.up-ioms{display:flex;align-items:center;gap:12px;font-size:10.5px;color:var(--up-dim);
  font-variant-numeric:tabular-nums;white-space:nowrap;flex-wrap:wrap;row-gap:6px}
.up-ioms .up-lg{display:flex;align-items:center;gap:4px}
.up-ioms .up-sw{width:6px;height:6px;border-radius:2px;flex:none;display:inline-block}
.up-ioms b{color:var(--dsw-alias-label-primary);font-weight:600;font-size:11px}
.up-ioms em{font-style:normal;font-size:10px}
.up-ioms .up-cache{margin-left:auto;display:flex;align-items:center;gap:5px}
.up-meter{display:inline-block;width:42px;height:5px;border-radius:3px;background:var(--up-track);overflow:hidden}
.up-meter i{display:block;height:100%;background:var(--up-rose-2);border-radius:3px}
.up-meta{display:flex;gap:18px;margin-top:14px;font-size:12px;color:var(--up-dim);font-variant-numeric:tabular-nums;flex-wrap:wrap}
.up-meta b{color:var(--dsw-alias-label-primary);font-weight:600}
.up-legend{display:flex;gap:8px;row-gap:4px;font-size:10.5px;color:var(--up-dim);flex-wrap:wrap;white-space:nowrap;margin-top:9px}
.up-legend span{display:flex;align-items:baseline;gap:4px;font-variant-numeric:tabular-nums}
.up-legend b{color:var(--dsw-alias-label-primary);font-weight:600;font-size:12px}
.up-legend em{font-style:normal;font-size:10px}
.up-legend .up-sw{width:7px;height:7px;border-radius:2px;margin-right:4px;flex:none;display:inline-block}
.up-detail{margin-top:26px;border-top:1px solid var(--up-rule);padding-top:16px}
.up-rows{border-top:1px solid var(--up-rule);border-bottom:1px solid var(--up-rule)}
.up-row{display:grid;grid-template-columns:minmax(0,1fr) 34px 62px 66px 46px 62px;align-items:center;gap:10px;
  padding:9px 0;border-bottom:1px solid var(--up-rule);font-size:13px}
.up-row:last-child{border-bottom:none}
.up-row.up-th{font-size:11px;color:var(--up-dim);letter-spacing:.04em;padding:7px 0}
.up-th button{background:none;border:0;padding:0;font:inherit;color:inherit;cursor:pointer;text-align:right;
  white-space:nowrap;letter-spacing:inherit}
.up-th button:first-child{text-align:left}
.up-th button:hover{color:var(--dsw-alias-label-primary)}
.up-th button[data-on="1"]{color:var(--dsw-alias-label-primary);font-weight:600}
.up-th .up-ar{display:inline-block;width:10px;text-align:right;font-size:9px;opacity:0}
.up-th button[data-on="1"] .up-ar{opacity:.7}
.up-name{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.up-name .up-pv{color:var(--up-dim)}
.up-v{text-align:right;font-variant-numeric:tabular-nums;color:var(--up-dim)}
.up-v[data-on="1"]{color:var(--dsw-alias-label-primary);font-weight:600}
.up-n{text-align:right;font-size:12px;color:var(--up-dim);font-variant-numeric:tabular-nums}
.up-n[data-on="1"]{color:var(--dsw-alias-label-primary);font-weight:600}
.up-empty{padding:26px 0;font-size:12px;color:var(--up-dim)}
.up-err{padding:20px 0;font-size:12px;color:var(--dsw-alias-state-error-primary)}
.up-note{margin-top:10px;font-size:11px;color:var(--up-dim)}
@container (max-width:720px){
  .up-inner{padding:16px 16px 32px}
  .up-cols{grid-template-columns:minmax(0,1fr);gap:18px}
  .up-col{grid-template-rows:auto auto auto auto;gap:8px}
  .up-c2{min-height:0}
  .up-c3{padding:2px 0}
  .up-buckets{gap:2px 12px}
  .up-ioms{white-space:normal}
  .up-big b{font-size:22px}
  .up-row{grid-template-columns:minmax(0,1fr) 26px 52px 56px 40px 52px;gap:8px;font-size:12px}
  .up-legend{gap:6px;font-size:9.5px}
  .up-sum-row{gap:18px}
  .up-ioms{font-size:9.5px;gap:9px}
}
`

/**
 * 带单位的 token 数。边界值必须进位：999999 不该写成「1000k」，999999999 也不该写成
 * 「1000M」。所以先判断「换算成这个单位会不会凑满 1000」再定单位；k 取整数，其余两位小数。
 */
function fmtTok(value) {
  const n = Math.max(0, Number(value) || 0)
  if (n < 1000) return String(Math.round(n))
  const units = [
    ['k', 1e3, 0],
    ['M', 1e6, 2],
    ['G', 1e9, 2],
    ['T', 1e12, 2],
  ]
  for (let index = 0; index < units.length; index += 1) {
    const [suffix, size, digits] = units[index]
    const scaled = n / size
    const limit = digits === 0 ? 999.5 : 999.995
    if (scaled < limit || index === units.length - 1) {
      if (digits === 0) return `${Math.round(scaled)}${suffix}`
      return `${scaled.toFixed(digits).replace(/\.?0+$/, '')}${suffix}`
    }
  }
  return String(n)
}

function pct(part, whole) {
  if (!whole) return 0
  return Math.round((Number(part) / Number(whole)) * 100)
}

function fmtDur(ms) {
  const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  const hour = Math.floor(min / 60)
  if (hour >= 48) return `${Math.round(sec / 3600)}h`
  if (hour > 0) return `${hour}h ${String(min % 60).padStart(2, '0')}m`
  return `${min}m`
}

function two(n) {
  return String(n).padStart(2, '0')
}

function parseDay(key) {
  const [y, m, d] = String(key).split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

function shortDay(key) {
  if (typeof key !== 'string' || key.length < 10) return '—'
  const date = parseDay(key)
  return `${date.getMonth() + 1}/${date.getDate()}`
}

/**
 * 热力分档：只在「本期有记录」的格子里按名次分 6 档，同值同档。
 * 不用 tokens / max 的比例：一周里几天常常都挤在最大值附近，按比例分会整片落进最深一档，
 * 看不出差别；按名次分才能看出相对高低。
 * 颜色只表示本期内的相对高低，绝对值看悬浮卡和下面的明细表。
 */
function levelScale(cells) {
  const values = cells
    .filter((cell) => !cell.blank && cell.tokens > 0)
    .map((cell) => cell.tokens)
    .sort((a, b) => a - b)
  if (values.length === 0) return () => 0
  const ranks = new Map()
  // 同一个值取**最后**一个下标：取第一个的话，并列最高的那几天永远到不了最深档
  // （一周里两天并列时最深只到 4/6，全周同值时整片停在最浅）。
  values.forEach((value, index) => ranks.set(value, index))
  const last = values.length - 1
  return (tokens) => {
    if (!tokens) return 0
    if (last === 0) return 6
    return 1 + Math.floor((5 * (ranks.get(tokens) ?? 0)) / last)
  }
}

/**
 * 悬浮卡落在哪（坐标都相对日历容器）。
 * 先贴格子右侧，右边塞不下换到左侧；两侧都塞不下（面板太窄）就挪到格子下方或上方，
 * 横向跟格子居中。纵向夹进面板可见的那一段（view 也是相对容器的上下沿）。
 * 无论走哪条路，落点都跟格子不重叠——光标正压在格子上，卡片压上去就看不见了。
 */
function placeTip(anchor, host, view, size) {
  const gap = 8
  const pad = 2
  const maxLeft = Math.max(pad, host.width - size.width - pad)
  const clampLeft = (x) => Math.max(pad, Math.min(maxLeft, x))
  const lowTop = view.top + gap
  const highTop = view.bottom - size.height - gap
  const clampTop = (y) => (highTop > lowTop ? Math.max(lowTop, Math.min(highTop, y)) : lowTop)
  const middle = (anchor.top + anchor.bottom) / 2 - size.height / 2
  // 先右后左：这两个落点都不会跟格子相交。
  const right = anchor.right + gap
  if (right + size.width <= host.width - pad) return { left: right, top: clampTop(middle) }
  const leftSide = anchor.left - gap - size.width
  if (leftSide >= pad) return { left: leftSide, top: clampTop(middle) }
  // 面板窄到卡片横着塞不下：挪到格子下方或上方，横向跟格子居中对齐。
  const centered = clampLeft(anchor.left + (anchor.right - anchor.left) / 2 - size.width / 2)
  if (anchor.bottom + gap + size.height <= view.bottom) return { left: centered, top: anchor.bottom + gap }
  if (anchor.top - gap - size.height >= view.top) return { left: centered, top: anchor.top - gap - size.height }
  // 上下也放不下（可见段比卡片还矮）：挑空间大的那一侧夹进去。
  const roomBelow = view.bottom - (anchor.bottom + gap)
  const roomAbove = anchor.top - gap - view.top
  return {
    left: centered,
    top: clampTop(roomBelow >= roomAbove ? anchor.bottom + gap : anchor.top - gap - size.height),
  }
}

function buildCalendar(data, t) {
  const to = parseDay(data.to)
  const todayKey = data.today
  if (data.scope === 'day') {
    const byHour = new Map()
    for (const row of data.hours ?? []) byHour.set(Number(row.hour.slice(11, 13)), row)
    const cells = []
    for (let hour = 0; hour < 24; hour += 1) {
      const row = byHour.get(hour) ?? null
      cells.push({
        key: row?.hour ?? `${data.today}T${two(hour)}`,
        label: `${two(hour)}:00 – ${two((hour + 1) % 24)}:00`,
        hour,
        row,
        tokens: row?.tokens ?? 0,
      })
    }
    return { kind: 'hours', cells }
  }

  const byDay = new Map()
  for (const row of data.days ?? []) byDay.set(row.day, row)
  const cellOf = (date) => {
    const key = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
    const row = byDay.get(key) ?? null
    return {
      key,
      row,
      tokens: row?.tokens ?? 0,
      dayNum: date.getDate(),
      future: key > todayKey,
      now: key === todayKey,
    }
  }

  if (data.scope === 'week') {
    const monday = new Date(to)
    monday.setDate(to.getDate() - ((to.getDay() + 6) % 7))
    const cells = []
    for (let i = 0; i < 7; i += 1) {
      const date = new Date(monday)
      date.setDate(monday.getDate() + i)
      const cell = cellOf(date)
      cell.label = `${shortDay(cell.key)} ${t.weekday[date.getDay()]}`
      cells.push(cell)
    }
    return { kind: 'week', cells }
  }

  if (data.scope === 'month') {
    const first = new Date(to.getFullYear(), to.getMonth(), 1)
    const last = new Date(to.getFullYear(), to.getMonth() + 1, 0)
    const lead = (first.getDay() + 6) % 7
    const cells = []
    for (let i = 0; i < lead; i += 1) cells.push({ key: `blank-${i}`, blank: true })
    for (let d = 1; d <= last.getDate(); d += 1) {
      const cell = cellOf(new Date(to.getFullYear(), to.getMonth(), d))
      cell.label = shortDay(cell.key)
      cells.push(cell)
    }
    return { kind: 'month', cells }
  }

  // 年：按周分列，周一起头
  const yearStart = new Date(to.getFullYear(), 0, 1)
  const yearEnd = new Date(to.getFullYear(), 11, 31)
  const cursor = new Date(yearStart)
  cursor.setDate(cursor.getDate() - ((cursor.getDay() + 6) % 7))
  const cells = []
  const months = []
  let lastMonth = -1
  while (cursor <= yearEnd) {
    const inside = new Date(Math.max(cursor.getTime(), yearStart.getTime()))
    months.push(inside.getMonth() !== lastMonth ? t.months[inside.getMonth()] : '')
    lastMonth = inside.getMonth()
    for (let i = 0; i < 7; i += 1) {
      const date = new Date(cursor)
      date.setDate(cursor.getDate() + i)
      if (date < yearStart || date > yearEnd || date > to) {
        cells.push({ key: `${date.getTime()}`, blank: true })
        continue
      }
      const cell = cellOf(date)
      cell.label = shortDay(cell.key)
      cells.push(cell)
    }
    cursor.setDate(cursor.getDate() + 7)
  }
  return { kind: 'year', cells, months, columns: months.length }
}

window.__ModuleLoader__.load({
  id: 'dsh-usage-prism',
  factory(require) {
  const React = require('react')
  const h = React.createElement

  /** `apply()` 给的 ctx，这里只用来读语言配置。 */
  let clientCtx = null

  /**
   * 当前语言的一份文案。优先问 locale 服务（`resolveText` 走回退链：简体中文拿 zh，
   * 其余落到 en）；服务形状不对时退回自己读 active 语言。
   */
  function currentText() {
    const locale = clientCtx?.locale
    try {
      const resolved = locale?.resolveText?.(TEXT)
      if (resolved !== null && typeof resolved === 'object') return resolved
    } catch {
      /* 服务形状变了就退到下面那条路 */
    }
    try {
      const snapshot = locale?.getLocale?.() ?? locale?.getSnapshot?.() ?? {}
      const id = String(snapshot.active ?? snapshot.id ?? 'en')
      return /^zh/i.test(id) ? TEXT.zh : TEXT.en
    } catch {
      return TEXT.en
    }
  }

  /** 跟着 dsh 的语言设置走：切语言不重载页面，只重渲染这一块。 */
  function useText() {
    const [text, setText] = React.useState(currentText)
    React.useEffect(() => {
      const locale = clientCtx?.locale
      if (typeof locale?.subscribe !== 'function') return undefined
      return locale.subscribe(() => setText(currentText()))
    }, [])
    return text
  }

  function UsageIcon(props) {
    const size = props?.size ?? 20
    const active = props?.active === true
    return h(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 20 20',
        fill: 'none',
        'aria-hidden': true,
        style: { display: 'block' },
      },
      h('rect', { x: 3, y: 10, width: 3.2, height: 7, rx: 1, fill: 'currentColor', opacity: active ? 1 : 0.55 }),
      h('rect', { x: 8.4, y: 5, width: 3.2, height: 12, rx: 1, fill: 'currentColor', opacity: active ? 1 : 0.8 }),
      h('rect', { x: 13.8, y: 8, width: 3.2, height: 9, rx: 1, fill: 'currentColor', opacity: active ? 1 : 0.4 }),
    )
  }

  function useSnapshot(scope) {
    // 先清空再取：切换尺度时旧尺度的数字不能在标题边上留一秒。
    const [state, setState] = React.useState({ status: 'loading' })
    React.useEffect(() => {
      let alive = true
      setState((prev) => (prev.status === 'ready' && prev.scope === scope ? { ...prev, status: 'ready' } : { status: 'loading', scope }))
      fetch(`/api/usage-prism?scope=${encodeURIComponent(scope)}`, { headers: { accept: 'application/json' } })
        .then(async (response) => {
          const body = await response.json().catch(() => ({}))
          if (!response.ok) throw new Error(body?.error ?? `HTTP ${response.status}`)
          return body
        })
        .then((body) => {
          if (alive) setState({ status: 'ready', scope, data: body })
        })
        .catch((error) => {
          if (alive) setState({ status: 'error', scope, error: error instanceof Error ? error.message : String(error) })
        })
      return () => {
        alive = false
      }
    }, [scope])
    return state
  }

  /**
   * 悬浮卡：贴光标所在格子的右侧，右边放不下换左侧，纵向跟格子居中对齐。
   * 位置在首次绘制前按实际尺寸算好，所以卡片不压在格子上；纵向又夹在面板可见范围里，
   * 面板滚到顶时也不会被上沿切掉。
   */
  function HoverCard({ tip }) {
    const ref = React.useRef(null)
    const anchor = tip?.anchor ?? null
    React.useLayoutEffect(() => {
      const node = ref.current
      const host = node?.parentElement
      if (!node || !host || anchor === null) return
      const box = host.getBoundingClientRect()
      const root = node.closest('.up-root')
      const view = (root ?? host).getBoundingClientRect()
      const spot = placeTip(
        anchor,
        { width: host.clientWidth },
        { top: view.top - box.top, bottom: view.bottom - box.top },
        { width: node.offsetWidth, height: node.offsetHeight },
      )
      node.style.left = `${spot.left}px`
      node.style.top = `${spot.top}px`
    }, [anchor])

    if (!tip) return null
    return h(
      'div',
      { ref, className: 'up-tip' },
      h('b', null, tip.head),
      ...tip.models.map((row, index) =>
        h(
          'div',
          { className: 'up-tp', key: `m${index}` },
          h('i', { className: 'up-dot', style: { background: ['var(--up-rose-4)', 'var(--up-mint)', 'light-dark(#d3cbd0,#776f74)'][index % 3] } }),
          row.key,
          h('b', null, `${fmtTok(row.tokens)}`),
        ),
      ),
      tip.other === null || tip.other === undefined
        ? null
        : h(
            'div',
            { className: 'up-tp', key: 'other' },
            h('i', { className: 'up-dot', style: { background: 'light-dark(#d3cbd0,#776f74)' } }),
            tip.other.label,
            h('b', null, fmtTok(tip.other.tokens)),
          ),
      ...tip.subs.map((text, index) => h('div', { className: 'up-x', key: `s${index}` }, text)),
    )
  }

  function Calendar({ data, cal, onHover, tip, t = TEXT.en }) {
    if (cal === null) return null
    const cells = cal.cells
    const level = levelScale(cells)

    const cellNode = (cell, index) => {
      if (cell.blank) return h('div', { className: 'up-cell', key: cell.key ?? `b${index}`, style: { opacity: 0 } })
      const common = {
        className: 'up-cell',
        key: cell.key,
        'data-lv': String(level(cell.tokens)),
        'data-now': cell.now || (cal.kind === 'hours' && cell.hour === new Date().getHours() && data.scope === 'day') ? '1' : '0',
        onMouseEnter: (event) => onHover(cell, event.currentTarget),
        onMouseLeave: () => onHover(null, null),
      }
      return h('div', common, cal.kind === 'month' || cal.kind === 'week' ? h('span', { className: 'up-num' }, cell.dayNum) : null)
    }

    if (cal.kind === 'hours') {
      return h(
        'div',
        { className: 'up-cal', 'data-kind': 'day' },
        h('div', { className: 'up-grid', style: { gridTemplateColumns: 'repeat(24,minmax(0,1fr))', gap: '3px' } }, ...cells.map(cellNode)),
        h(
          'div',
          { className: 'up-labels', style: { gridTemplateColumns: 'repeat(24,minmax(0,1fr))', gap: '3px' } },
          ...cells.map((cell) => h('span', { key: `l${cell.hour}` }, cell.hour % 3 === 0 ? String(cell.hour) : '')),
        ),
        h(HoverCard, { tip }),
      )
    }

    if (cal.kind === 'week') {
      return h(
        'div',
        { className: 'up-cal', 'data-kind': 'week' },
        h('div', { className: 'up-grid', style: { gridTemplateColumns: 'repeat(7,minmax(0,1fr))', gap: '6px', maxWidth: '520px' } },
          ...cells.map((cell) =>
            h(
              'div',
              {
                className: 'up-cell',
                key: cell.key,
                'data-lv': String(level(cell.tokens)),
                'data-now': cell.now ? '1' : '0',
                onMouseEnter: (event) => onHover(cell, event.currentTarget),
                onMouseLeave: () => onHover(null, null),
              },
              h('span', { className: 'up-num', style: { left: '5px', top: '3px', fontSize: '10px' } }, cell.dayNum),
            ),
          )),
        h(
          'div',
          { className: 'up-labels', style: { gridTemplateColumns: 'repeat(7,minmax(0,1fr))', gap: '6px', maxWidth: '520px' } },
          ...cells.map((cell, index) => {
            const date = parseDay(cell.key)
            return h(
              'span',
              { key: `d${index}` },
              t.weekday[date.getDay()],
              cell.now ? h('span', { className: 'up-tdy' }, ` ${t.today}`) : null,
            )
          }),
        ),
        h(HoverCard, { tip }),
      )
    }

    if (cal.kind === 'month') {
      return h(
        'div',
        { className: 'up-cal', 'data-kind': 'month' },
        h(
          'div',
          { className: 'up-labels', style: { gridTemplateColumns: 'repeat(7,minmax(0,1fr))', gap: '4px', maxWidth: '560px', marginTop: 0, marginBottom: '4px' } },
          ...[1, 2, 3, 4, 5, 6, 0].map((index) => h('span', { key: index }, t.weekday[index])),
        ),
        h(
          'div',
          { className: 'up-grid', style: { gridTemplateColumns: 'repeat(7,minmax(0,1fr))', gap: '4px', maxWidth: '560px' } },
          ...cells.map((cell, index) =>
            cell.blank
              ? h('div', { key: `b${index}` })
              : h(
                  'div',
                  {
                    className: 'up-cell',
                    key: cell.key,
                    'data-lv': String(level(cell.tokens)),
                    'data-now': cell.now ? '1' : '0',
                    onMouseEnter: (event) => onHover(cell, event.currentTarget),
                    onMouseLeave: () => onHover(null, null),
                  },
                  h('span', { className: 'up-num' }, cell.dayNum),
                ),
          ),
        ),
        h(HoverCard, { tip }),
      )
    }

    // 年
    const columns = cal.columns
    return h(
      'div',
      { className: 'up-cal', 'data-kind': 'year' },
      h(
        'div',
        { className: 'up-months', style: { gridTemplateColumns: `repeat(${columns},minmax(0,1fr))`, columnGap: '2px' } },
        ...cal.months.map((label, index) => h('span', { key: `m${index}` }, label)),
      ),
      h(
        'div',
        {
          className: 'up-grid',
          style: {
            gridTemplateColumns: `repeat(${columns},minmax(0,1fr))`,
            gridTemplateRows: 'repeat(7,1fr)',
            gridAutoFlow: 'column',
            columnGap: '2px',
            rowGap: '2px',
            marginLeft: '22px',
          },
        },
        ...cells.map((cell, index) =>
          cell.blank
            ? h('div', { key: `b${index}`, className: 'up-cell' })
            : h('div', {
                className: 'up-cell',
                key: cell.key,
                'data-lv': String(level(cell.tokens)),
                'data-now': cell.now ? '1' : '0',
                onMouseEnter: (event) => onHover(cell, event.currentTarget),
                onMouseLeave: () => onHover(null, null),
              }),
        ),
      ),
      h(HoverCard, { tip }),
    )
  }

  function Summary({ data, t = TEXT.en }) {
    const totals = data.totals ?? {}
    const cacheRate = (totals.inTok ?? 0) > 0 ? pct(totals.cacheRead, totals.inTok) : null
    // 图例上的占比：输入 / 输出是同一个总量的两半（tokens = inTok + outTok）。
    // 输入四舍五入到一位小数、输出直接取补数，两项必然正好合 100.0；
    // 这样也避开了「99.5 / 0.5 各自取整后变成 100% / 0%」。
    const tokens = Math.max(0, totals.tokens ?? 0)
    const inShare = tokens > 0 ? Math.round((Math.min(totals.inTok ?? 0, tokens) / tokens) * 1000) / 10 : null
    const outShare = inShare === null ? null : Math.round((100 - inShare) * 10) / 10
    // 输入侧几乎全是缓存重读，整条画成一个颜色就看不出别的了，
    // 所以这条进度条分三段：缓存读 / 新输入 / 输出。
    const cached = Math.max(0, Math.min(totals.cacheRead ?? 0, totals.inTok ?? 0))
    const fresh = Math.max(0, (totals.inTok ?? 0) - cached)
    const total = Math.max(1, tokens)
    return h(
      'div',
      { className: 'up-col' },
      h(
        'div',
        { className: 'up-c1 up-sec-h' },
        h('h2', null, t.scopes[data.scope]),
        h('span', { className: 'up-range' }, `${shortDay(data.from)}${data.from === data.to ? '' : ` – ${shortDay(data.to)}`}`),
      ),
      // 用量卡只说量：时间（运行时长与三个桶）都归右边的时间卡
      h(
        'div',
        { className: 'up-c2 up-sum-row' },
        h('div', { className: 'up-big' }, h('b', null, fmtTok(totals.tokens)), h('span', null, t.tokens)),
      ),
      h(
        'div',
        { className: 'up-c3' },
        h(
          'div',
          { className: 'up-bar' },
          h('i', { className: 'up-cached', style: { width: `${pct(cached, total)}%` } }),
          h('i', { className: 'up-in', style: { width: `${pct(fresh, total)}%` } }),
          h('i', { className: 'up-out', style: { width: `${pct(totals.outTok, total)}%` } }),
        ),
      ),
      h(
        'div',
        { className: 'up-c4' },
        h(
          'div',
          { className: 'up-ioms' },
          h(
            'span',
            { className: 'up-lg' },
            h('i', { className: 'up-sw', style: { background: 'var(--up-rose)' } }),
            `${t.inLabel} `,
            h('b', null, fmtTok(totals.inTok)),
            inShare === null ? null : h('em', null, `${inShare}%`),
          ),
          h(
            'span',
            { className: 'up-lg' },
            h('i', { className: 'up-sw', style: { background: 'var(--up-mint)' } }),
            `${t.outLabel} `,
            h('b', null, fmtTok(totals.outTok)),
            outShare === null ? null : h('em', null, `${outShare}%`),
          ),
          cacheRate === null
            ? null
            : h(
                'span',
                { className: 'up-cache' },
                t.cache,
                h('i', { className: 'up-meter' }, h('i', { style: { width: `${cacheRate}%` } })),
                h('b', null, `${cacheRate}%`),
              ),
        ),
        h(
          'div',
          { className: 'up-meta' },
          h('span', null, h('b', null, totals.sessions ?? 0), ` ${t.sessions}`),
          h('span', null, h('b', null, totals.turns ?? 0), ` ${t.turns}`),
          h('span', null, h('b', null, totals.steps ?? 0), ` ${t.steps}`),
          h('span', null, h('b', null, totals.tools ?? 0), ` ${t.tools}`),
        ),
      ),
    )
  }

  function TimeSplit({ data, t = TEXT.en }) {
    const totals = data.totals ?? {}
    const wait = totals.waitMs ?? 0
    const gen = totals.genMs ?? 0
    const tool = totals.toolMs ?? 0
    const total = wait + gen + tool
    const parts = [
      { key: 'wait', label: t.wait, ms: wait, color: '--up-lilac' },
      { key: 'gen', label: t.gen, ms: gen, color: '--up-rose' },
      { key: 'tool', label: t.tool, ms: tool, color: '--up-mint' },
    ]
    return h(
      'div',
      { className: 'up-col' },
      h('div', { className: 'up-c1 up-sec-h' }, h('h2', null, t.timeSplit)),
      // 时间卡只说时间：大数字就是下面三个桶相加
      h(
        'div',
        { className: 'up-c2 up-sum-row' },
        h('div', { className: 'up-big' }, h('b', null, fmtDur(total)), h('span', null, t.runtime)),
      ),
      h(
        'div',
        { className: 'up-c3' },
        h(
          'div',
          { className: 'up-bar' },
          ...parts.map((part) => h('i', { key: part.key, className: `up-${part.key}`, style: { width: `${pct(part.ms, total)}%` } })),
        ),
      ),
      h(
        'div',
        { className: 'up-c4' },
        total === 0
          ? h('div', { className: 'up-empty' }, t.nothingHere)
          : h(
              'div',
              { className: 'up-buckets' },
              ...parts.map((part) =>
                h(
                  'span',
                  { className: 'up-bk', key: part.key },
                  h('i', { className: 'up-sw', style: { background: `var(${part.color})` } }),
                  part.label,
                  h('b', null, fmtDur(part.ms)),
                  h('em', null, `${pct(part.ms, total)}%`),
                ),
              ),
            ),
      ),
    )
  }

  const COLUMNS = ['model', 'n', 'tokens', 'ttft', 'tps', 'cache']

  function valueOf(row, key) {
    if (key === 'model') return `${row.provider}/${row.model}`
    if (key === 'ttft') return typeof row.ttftMs === 'number' ? row.ttftMs : null
    if (key === 'cache') return typeof row.cacheRate === 'number' ? row.cacheRate : null
    if (key === 'tps') return typeof row.tps === 'number' ? row.tps : null
    return Number(row[key] ?? 0)
  }

  function Detail({ data, t = TEXT.en }) {
    const [sort, setSort] = React.useState({ key: 'tokens', dir: -1 })
    const rows = React.useMemo(() => {
      const list = [...(data.models ?? [])]
      list.sort((a, b) => {
        const left = valueOf(a, sort.key)
        const right = valueOf(b, sort.key)
        if (typeof left === 'string' || typeof right === 'string') {
          return sort.dir * String(left).localeCompare(String(right))
        }
        if (left === null && right === null) return 0
        if (left === null) return 1
        if (right === null) return -1
        return sort.dir * (left - right)
      })
      return list
    }, [data, sort])

    const toggle = (key) => {
      setSort((prev) => (prev.key === key ? { key, dir: -prev.dir } : { key, dir: -1 }))
    }

    const header = h(
      'div',
      { className: 'up-row up-th' },
      ...COLUMNS.map((key) =>
        h(
          'button',
          {
            key,
            type: 'button',
            'data-on': sort.key === key ? '1' : '0',
            onClick: () => toggle(key),
          },
          t.columns[key],
          h('span', { className: 'up-ar' }, sort.key === key ? (sort.dir < 0 ? '↓' : '↑') : ''),
        ),
      ),
    )

    const body = rows.map((row) => {
      const dim = (key) => (sort.key === key ? '1' : '0')
      return h(
        'div',
        { className: 'up-row', key: row.key },
        h('div', { className: 'up-name', title: row.key },
          h('span', { className: 'up-pv' }, `${row.provider}/`),
          row.model),
        h('div', { className: 'up-n', 'data-on': dim('n') }, String(row.n ?? 0)),
        h('div', { className: 'up-v', 'data-on': dim('tokens') }, fmtTok(row.tokens)),
        h('div', { className: 'up-v', 'data-on': dim('ttft') }, typeof row.ttftMs === 'number' ? `${(row.ttftMs / 1000).toFixed(1)}s` : '—'),
        h('div', { className: 'up-v', 'data-on': dim('tps') }, typeof row.tps === 'number' ? String(Math.round(row.tps)) : '—'),
        h('div', { className: 'up-v', 'data-on': dim('cache') }, typeof row.cacheRate === 'number' ? `${Math.round(row.cacheRate * 100)}%` : '—'),
      )
    })

    return h(
      'div',
      { className: 'up-detail' },
      h('div', { className: 'up-sec-h' }, h('h2', null, t.detail)),
      rows.length === 0
        ? h('div', { className: 'up-empty' }, t.noModels)
        : h('div', { className: 'up-rows' }, header, ...body),
    )
  }

  /** 渲染兜底：面板里哪一处抛了异常，就把原因画出来，别留一块白。 */
  class Boundary extends React.Component {
    constructor(props) {
      super(props)
      this.state = { error: null }
    }

    static getDerivedStateFromError(error) {
      return { error }
    }

    render() {
      if (this.state.error !== null) {
        const message = this.state.error?.message ?? String(this.state.error)
        return h(
          'div',
          { className: 'up-root' },
          h('style', null, CSS),
          h('div', { className: 'up-inner' }, h('div', { className: 'up-err' }, `panel crashed: ${message}`)),
        )
      }
      return this.props.children
    }
  }

  /**
   * `snapshot` / `initialScope` 是给测试与截图留的入口：直接给一份快照就照着画，
   * 不去取数据。dsh 装载面板时不传这两个参数，行为完全不变。
   */
  function Panel({ snapshot = null, initialScope = 'week' } = {}) {
    const t = useText()
    const [scope, setScope] = React.useState(initialScope)
    const live = useSnapshot(scope)
    const state = snapshot === null ? live : { status: 'ready', scope, data: snapshot[scope] }
    const [tip, setTip] = React.useState(null)
    const calRef = React.useRef(null)

    const onHover = React.useCallback((cell, node) => {
      if (cell === null || node === null || !calRef.current) {
        setTip(null)
        return
      }
      const host = calRef.current
      const box = node.getBoundingClientRect()
      const origin = host.getBoundingClientRect()
      setTip({
        anchor: {
          left: box.left - origin.left,
          right: box.right - origin.left,
          top: box.top - origin.top,
          bottom: box.bottom - origin.top,
        },
        head: `${cell.label ?? cell.key} · ${fmtTok(cell.tokens)} tokens`,
        models: (cell.row?.models ?? []).map((row) => ({ key: row.key, tokens: row.tokens })),
        // 只列前 3 名，剩下的并成一行，否则卡片各行的和跟格子的 tokens 对不上。
        other:
          (cell.row?.otherTokens ?? 0) > 0
            ? {
                label: t.otherModels(Math.max(1, (cell.row?.modelCount ?? 0) - (cell.row?.models?.length ?? 0))),
                tokens: cell.row.otherTokens,
              }
            : null,
        subs: cell.row === null
          ? [t.noRecord]
          : [
              `${t.inLabel} ${fmtTok(cell.row.inTok)} · ${t.outLabel} ${fmtTok(cell.row.outTok)}`,
              (cell.row.inTok ?? 0) > 0
                ? `${t.columns.cache} ${pct(cell.row.cacheRead, cell.row.inTok)}%`
                : null,
              [cell.row.sessions ? `${cell.row.sessions} ${t.sessions}` : null, `${cell.row.turns ?? 0} ${t.turns}`, `${cell.row.steps ?? 0} ${t.steps}`, `${cell.row.tools ?? 0} ${t.tools}`]
                .filter(Boolean)
                .join(' · '),
            ].filter(Boolean),
      })
    }, [])

    const data = state.status === 'ready' ? state.data : null
    const cal = data === null ? null : buildCalendar(data, t)

    return h(
      Boundary,
      null,
      h(
      'div',
      { className: 'up-root' },
      h('style', null, CSS),
      h(
        'div',
        { className: 'up-inner' },
        h(
          'div',
          { className: 'up-head' },
          h('h1', null, t.panel),
          h('span', { className: 'up-sub' }, t.sub),
          h('span', { className: 'up-sp' }),
          h('span', { className: 'up-stamp' }, data === null ? '' : `${t.through} ${shortDay(data.today)}`),
        ),
        h(
          'div',
          { className: 'up-chips' },
          ...SCOPES.map((item) =>
            h(
              'button',
              {
                key: item,
                type: 'button',
                className: 'up-chip',
                'data-on': item === scope ? '1' : '0',
                onClick: () => setScope(item),
              },
              t.scopes[item],
            ),
          ),
        ),
        state.status === 'error'
          ? h('div', { className: 'up-err' }, `${t.loadError}${state.error}`)
          : data === null
            ? h('div', { className: 'up-empty' }, t.loading)
            : h(
                'div',
                { ref: calRef },
                h(Calendar, { data, cal, onHover, tip, t }),
              ),
        data === null
          ? null
          : h(
              'div',
              { className: 'up-cols' },
              h(Summary, { data, t }),
              h(TimeSplit, { data, t }),
            ),
        data === null ? null : h(Detail, { data, t }),
        data === null || (data.corpus?.skipped ?? 0) === 0
          ? null
          : h('div', { className: 'up-note' }, t.skipped(data.corpus.skipped)),
      ),
      ),
    )
  }

    return {
      inject: ['slots', 'locale'],
      // 测试缝：`test/render.test.mjs` 用假 React 直接调这些组件，不需要浏览器。
      __parts: {
        Panel,
        Summary,
        TimeSplit,
        Detail,
        Calendar,
        HoverCard,
        buildCalendar,
        placeTip,
        levelScale,
        fmtTok,
        TEXT,
        CSS,
      },
      apply(ctx) {
        clientCtx = ctx
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 12, label: () => currentText().panel },
            UsageIcon,
          ),
        )
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, Panel))
      },
    }
  },
})
