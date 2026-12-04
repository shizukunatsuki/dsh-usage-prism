/**
 * 生成 README 用的截图。
 *
 * 做法：用合成数据 + 面板自己的组件渲染出一张静态 HTML，再让本机的 Chrome
 * 以 2 倍像素密度截一张图。浏览器里不跑 React，所以截出来的是真实 CSS 布局。
 *
 * 主题变量优先取本机 dsh 的 `@deepseek-ai/dsh-client-ui-theme`；找不到就用内置的
 * 一套近似值，脚本在这台机器之外也能跑。
 *
 * 用法：node demo/build.mjs [--chrome <path>] [--only <name>]
 * 产物：docs/images/*.png（会被提交），中间文件在 demo/out/（不提交）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { DEMO_TODAY, buildSnapshots } from './data.mjs'
import { React, loadPanelParts, renderToString } from '../test/helpers/mini-react.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT_DIR = path.join(ROOT, 'demo', 'out')
const IMAGE_DIR = path.join(ROOT, 'docs', 'images')

const CHROME_CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter((candidate) => typeof candidate === 'string' && candidate !== '')

function findChrome() {
  const found = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate))
  if (found === undefined) throw new Error('找不到 Chrome，用 --chrome <path> 或 CHROME 环境变量指定')
  return found
}

/* ---------- 主题变量 ---------- */

/** 找不到 dsh 时用的近似值，够截图看。 */
const FALLBACK_THEME = `
:root{color-scheme:light}
body{--dsw-alias-bg-base:#fff;--dsw-alias-label-primary:#17171a;--dsw-alias-label-secondary:#5c5f66;
  --dsw-alias-border-l1:#0000000f;--dsw-alias-border-l2:#0000001f;--dsw-alias-state-error-primary:#dc2626;
  --dsw-alias-hovercard-bg:#2b2b2e;--dsw-alias-hovercard-label-primary:#fff;--dsw-alias-hovercard-label-secondary:#d0d2d6;
  --dsw-shadow-lv3:0 0 1px 0 #0003,0 0 4px 0 #00000005,0 12px 32px 0 #00000014}
body[data-ds-dark-theme]{--dsw-alias-bg-base:#151517;--dsw-alias-label-primary:#f2f3f5;--dsw-alias-label-secondary:#a5a8ae;
  --dsw-alias-border-l1:#ffffff0f;--dsw-alias-border-l2:#ffffff1f;--dsw-alias-state-error-primary:#f25a5a;
  --dsw-alias-hovercard-bg:#2c2c2e;--dsw-alias-hovercard-label-primary:#fff;--dsw-alias-hovercard-label-secondary:#cfd1d5;
  --dsw-shadow-lv3:0 0 1px 0 #0006,0 12px 32px 0 #00000066}
html[data-theme="dark"]{color-scheme:dark}
html[data-theme="light"]{color-scheme:light}
`

/** dsh 装在哪：`$DSH_HOME` 通常是 `<repo>/home`，主题包在上一层的 node_modules 里。 */
function findThemeDir() {
  const candidates = [process.env.DSH_THEME_DIR]
  if (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME !== '') {
    const home = process.env.DSH_HOME
    candidates.push(path.join(home, 'node_modules', '@deepseek-ai', 'dsh-client-ui-theme', 'src', 'styles'))
    candidates.push(path.join(home, '..', 'node_modules', '@deepseek-ai', 'dsh-client-ui-theme', 'src', 'styles'))
    candidates.push(path.join(home, '..', '..', 'node_modules', '@deepseek-ai', 'dsh-client-ui-theme', 'src', 'styles'))
  }
  return candidates.find((dir) => typeof dir === 'string' && fs.existsSync(path.join(dir, 'design-platform.css'))) ?? null
}

function themeCss() {
  const dir = findThemeDir()
  if (dir === null) {
    console.log('· 没找到 dsh 主题变量，用内置的近似配色')
    return FALLBACK_THEME
  }
  console.log(`· 主题变量取自 ${dir}`)
  const files = ['base.css', 'design-platform.css', 'gradient-shadow-text.css', 'scrollbar.css']
  const css = files
    .map((file) => path.join(dir, file))
    .filter((file) => fs.existsSync(file))
    .map((file) => fs.readFileSync(file, 'utf8'))
    .join('\n')
  // 页面里没有 dsh 的 <html data-platform>，补一条不碍事的平台标记
  return `${css}\nhtml[data-theme="dark"]{color-scheme:dark}\nhtml[data-theme="light"]{color-scheme:light}\n`
}

/* ---------- 页面 ---------- */

const PAGE_CSS = `
html,body{margin:0;padding:0;background:var(--dsw-alias-bg-base)}
.up-root{height:auto;overflow:visible;min-height:0}
.up-tip{left:0;top:0}
`

function page({ body, dark, hoverScript, scope }) {
  const theme = dark ? 'dark' : 'light'
  return `<!doctype html>
<html lang="zh-CN" data-theme="${theme}">
<head>
<meta charset="utf-8">
<title>dsh-usage-prism</title>
<style>${themeCss()}</style>
<style>${PAGE_CSS}</style>
</head>
<body${dark ? ' data-ds-dark-theme' : ''}>
${body}
${hoverScript ?? ''}
<script>
  document.title = 'H' + Math.ceil(document.body.scrollHeight)
</script>
</body>
</html>`
}

const SHOTS = [
  // Plugins 页的详情图：跟 README 头图用同一张，省得两处各维护一份
  { name: 'preview', scope: 'week', width: 1120, output: path.join('docs', 'preview.png') },
  { name: 'week-dark', scope: 'week', width: 1180, dark: true },
  { name: 'month-light', scope: 'month', width: 1180 },
  { name: 'year-light', scope: 'year', width: 1180 },
  { name: 'day-light', scope: 'day', width: 1180, hover: 14 },
]

/* ---------- Chrome ---------- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function runChrome(chrome, args) {
  return execFileSync(chrome, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
}

async function main() {
  const chrome = findChrome()
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null
  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.mkdirSync(IMAGE_DIR, { recursive: true })

  const { api, parts } = await loadPanelParts()
  api.apply({
    slots: { inject: (_key, callback) => callback(), register: () => () => {} },
    locale: { getLocale: () => ({ active: 'zh' }), subscribe: () => () => {}, resolveText: (text) => text.zh },
  })

  const snapshots = buildSnapshots(DEMO_TODAY.getTime())
  console.log(
    `· 合成数据：${snapshots.week.totals.sessions} 个本周会话，本周 ${(snapshots.week.totals.tokens / 1e6).toFixed(1)}M tokens`,
  )

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-usage-prism-shot-'))
  const common = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', `--user-data-dir=${profile}`]

  try {
    for (const shot of SHOTS) {
      if (only !== null && shot.name !== only) continue
      const body = renderToString(
        React.createElement('div', { className: 'up-root-wrap' }, React.createElement(parts.Panel, { snapshot: snapshots, initialScope: shot.scope })),
      )
      const script = shot.hover === undefined ? null : `<script>${hoverBody(parts, shot.hover)}</script>`
      const html = page({ body, dark: shot.dark === true, hoverScript: script, scope: shot.scope })
      const htmlFile = path.join(OUT_DIR, `${shot.name}.html`)
      fs.writeFileSync(htmlFile, html)

      const url = `file://${htmlFile}`
      let height = shot.height
      if (height === undefined) {
        const dom = runChrome(chrome, [...common, `--window-size=${shot.width},1200`, '--virtual-time-budget=1500', '--dump-dom', url])
        const found = dom.match(/<title>H(\d+)<\/title>/)
        if (found === null) throw new Error(`${shot.name}：量不出页面高度`)
        height = Number(found[1])
      }

      const image = shot.output === undefined ? path.join(IMAGE_DIR, `${shot.name}.png`) : path.join(ROOT, shot.output)
      runChrome(chrome, [
        ...common,
        `--window-size=${shot.width},${height}`,
        '--virtual-time-budget=1500',
        `--screenshot=${image}`,
        url,
      ])
      if (!fs.existsSync(image)) throw new Error(`${shot.name}：截图没生成`)
      const size = fs.statSync(image).size
      console.log(`✓ ${path.relative(ROOT, image)}  ${shot.width}×${height} @2x  ${(size / 1024).toFixed(0)}KB`)
      await sleep(60)
    }
  } finally {
    fs.rmSync(profile, { recursive: true, force: true })
  }
}

/**
 * 悬浮卡截图：把卡片插进日历，再用面板自己的 `placeTip()` 摆位置——
 * 位置算法只有一份，截图不会跟真面板不一致。
 */
function hoverBody(parts, hour) {
  const placeTip = parts.placeTip.toString()
  return `
const placeTip = ${placeTip};
const root = document.querySelector('.up-root');
const cal = document.querySelector('.up-cal');
if (cal !== null) {
  const cells = [...cal.querySelectorAll('.up-cell')];
  const cell = cells[${hour}];
  const tip = document.createElement('div');
  tip.className = 'up-tip';
  tip.innerHTML = ${JSON.stringify(shootTipHtml(parts, hour))};
  cal.appendChild(tip);
  if (cell !== undefined) {
    cell.dataset.hover = '1';
    const box = cell.getBoundingClientRect();
    const origin = cal.getBoundingClientRect();
    const view = (root ?? cal).getBoundingClientRect();
    const spot = placeTip(
      { left: box.left - origin.left, right: box.right - origin.left, top: box.top - origin.top, bottom: box.bottom - origin.top },
      { width: cal.clientWidth },
      { top: view.top - origin.top, bottom: view.bottom - origin.top },
      { width: tip.offsetWidth, height: tip.offsetHeight }
    );
    tip.style.left = spot.left + 'px';
    tip.style.top = spot.top + 'px';
  }
}
`
}

/**
 * 悬浮卡的内容照 `HoverCard` 的结构手写一份：静态页里没有 React，
 * 卡片里的数字必须跟快照里对应那一格对得上。
 */
function shootTipHtml(parts, hour) {
  const snapshot = buildSnapshots(DEMO_TODAY.getTime()).day
  const row = snapshot.hours.find((item) => Number(item.hour.slice(11, 13)) === hour)
  const models = row === undefined ? [] : row.models
  const fmt = parts.fmtTok
  const colors = ['var(--up-rose-4)', 'var(--up-mint)', 'light-dark(#d3cbd0,#776f74)']
  const partsOf = []
  partsOf.push(`<b>14:00 – 15:00 · ${fmt(row?.tokens ?? 0)} tokens</b>`)
  models.forEach((model, index) => {
    partsOf.push(
      `<div class="up-tp"><i class="up-dot" style="background:${colors[index % 3]}"></i>${model.key}<b>${fmt(model.tokens)}</b></div>`,
    )
  })
  if (row !== undefined && row.otherTokens > 0) {
    const others = Math.max(1, row.modelCount - row.models.length)
    partsOf.push(
      `<div class="up-tp"><i class="up-dot" style="background:light-dark(#d3cbd0,#776f74)"></i>其他 ${others} 个模型<b>${fmt(row.otherTokens)}</b></div>`,
    )
  }
  if (row === undefined) {
    partsOf.push('<div class="up-x">没有记录</div>')
  } else {
    partsOf.push(`<div class="up-x">输入 ${fmt(row.inTok)} · 输出 ${fmt(row.outTok)}</div>`)
    if (row.inTok > 0) partsOf.push(`<div class="up-x">缓存命中 ${Math.round((row.cacheRead / row.inTok) * 100)}%</div>`)
    partsOf.push(`<div class="up-x">${row.turns} 轮次 · ${row.steps} 步 · ${row.tools} 次工具</div>`)
  }
  return partsOf.join('')
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})