/**
 * 极小的假 React：把面板组件渲染成 HTML 字符串，不需要浏览器。
 *
 * 渲染测试和 README 截图共用这一份，免得两边各写一个半吊子的渲染器。
 * 它只支持这个面板用到的那一小撮 API：createElement、几个 hooks、类组件。
 */

export const React = {
  createElement(type, props, ...children) {
    const flat = children.flat()
    // 真 React 会把 children 也放进 props 里，类组件的 this.props.children 靠它
    return { type, props: { ...(props ?? {}), children: flat.length === 1 ? flat[0] : flat }, children: flat }
  },
  useState(initial) {
    return [typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useEffect() {},
  useLayoutEffect() {},
  useMemo(factory) {
    return factory()
  },
  useCallback(fn) {
    return fn
  },
  useRef(value) {
    return { current: value ?? null }
  },
  Component: class {
    constructor(props) {
      this.props = props
    }

    setState() {}
  },
}

function escape(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * 递归渲染成字符串。组件照 React 的调用方式喊一声。
 * `<style>` 里的文字原样输出：CSS 里的 `>` 被转义成 `&gt;` 就不是 CSS 了。
 */
export function renderToString(node, raw = false) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return raw ? String(node) : escape(node)
  if (Array.isArray(node)) return node.map((child) => renderToString(child, raw)).join('')
  const { type, props, children } = node
  if (typeof type === 'function') {
    const isClass = typeof type.prototype?.render === 'function'
    const instance = isClass ? new type(props) : null
    return renderToString(instance === null ? type(props) : instance.render(), raw)
  }
  const attrs = []
  if (typeof props.className === 'string') attrs.push(` class="${props.className}"`)
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('data-') && typeof value === 'string') attrs.push(` ${key}="${value}"`)
  }
  // 内联样式必须原样落到 HTML 上：日历的网格列宽、色条宽度全靠它
  if (props.style !== null && typeof props.style === 'object') {
    const declarations = Object.entries(props.style)
      .map(([key, value]) => `${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}:${value}`)
      .join(';')
    if (declarations !== '') attrs.push(` style="${declarations}"`)
  }
  if (typeof props.title === 'string') attrs.push(` title="${escape(props.title)}"`)
  const inner = type === 'style' || type === 'script' ? true : raw
  return `<${type}${attrs.join('')}>${children.map((child) => renderToString(child, inner)).join('')}</${type}>`
}

/**
 * 把 `client.js` 当模块加载，拿到 `__parts`。
 * 一个进程只加载一次：`window.__ModuleLoader__` 只认第一次调用。
 */
let cached = null

export async function loadPanelParts() {
  if (cached !== null) return cached
  let loaded = null
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) {
        loaded = definition
      },
    },
  }
  await import('../../client.js')
  if (loaded === null) throw new Error('client.js 没有调用 window.__ModuleLoader__.load')
  const api = loaded.factory((name) => (name === 'react' ? React : undefined))
  if (api.__parts === undefined) throw new Error('没有拿到 __parts（测试缝被删了？）')
  cached = { api, parts: api.__parts }
  return cached
}