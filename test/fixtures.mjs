/**
 * 合成事件。测试不碰这台机器上的任何真实日志：口径、渲染、缓存三组测试都喂这份数据，
 * 所以跑在哪台机器上结果都一样。
 *
 * 两个会话正好覆盖几条最容易写错的规则：
 *   - 同一个 (turn, step) 的用量样本后写覆盖前写（`assistant/attempt` 先记、`assistant/message` 改口）；
 *   - `llm/retry-started` 会关掉替换窗口，重试前后的两份样本各算一次；
 *   - 步骤每个 `step/end` 算一次，轮次只在每轮第一个 `step/end` 算一次；
 *   - 工具耗时按 `tool/call` → `tool/result` 配对，落在那一天的桶里。
 */

/** 本地时间的毫秒数：`dayKey()` 按本地日历切，所以这里也用本地时间构造。 */
function at(day, hour, minute = 0, second = 0) {
  return new Date(2026, 0, day, hour, minute, second, 0).getTime()
}

/** 会话 A：2026-01-05 10:00，一个工具调用、两轮。 */
export const TIME_A = at(5, 10)
/** 会话 B：2026-01-06 09:00，一次重试。 */
export const TIME_B = at(6, 9)

export function eventsA() {
  const t = TIME_A
  return [
    { type: 'session', id: 's-alpha', time: t },
    { type: 'request/context', time: t, data: { provider: 'acme', model: 'alpha' } },
    { type: 'step/start', time: t + 100, data: { turn: 1, step: 1 } },
    {
      // 先报一份样本（模型第一次吐的量），下面 message 会改口
      type: 'assistant/attempt',
      time: t + 900,
      data: {
        turn: 1,
        step: 1,
        usage: { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
        stream: [{ type: 'chunk', time: t + 400, chunk: { type: 'text-delta', text: 'hello' } }],
      },
    },
    {
      type: 'assistant/message',
      time: t + 1400,
      data: {
        turn: 1,
        step: 1,
        usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 900, cacheWriteTokens: 0 },
        message: { source: { provider: 'acme', model: 'alpha' } },
        stream: [{ type: 'chunk', time: t + 500, chunk: { type: 'text-delta', text: ' world' } }],
      },
    },
    { type: 'tool/call', time: t + 1500, data: { callId: 'call-1' } },
    { type: 'tool/result', time: t + 4500, data: { message: { source: { callId: 'call-1' } } } },
    { type: 'step/end', time: t + 4600, data: { turn: 1, step: 1 } },
    { type: 'step/start', time: t + 5000, data: { turn: 2, step: 1 } },
    {
      // 没有用量、也没有流：这一轮只贡献步骤数，不该凭空冒出 tokens
      type: 'assistant/message',
      time: t + 5600,
      data: { turn: 2, step: 1, message: { source: { provider: 'acme', model: 'alpha' } } },
    },
    { type: 'step/end', time: t + 5700, data: { turn: 2, step: 1 } },
    { type: 'turn/end', time: t + 5800, data: { turn: 2 } },
  ]
}

export function eventsB() {
  const t = TIME_B
  return [
    { type: 'session', id: 's-beta', time: t },
    { type: 'request/context', time: t, data: { provider: 'acme', model: 'beta' } },
    { type: 'step/start', time: t + 100, data: { turn: 1, step: 1 } },
    {
      type: 'assistant/attempt',
      time: t + 500,
      data: {
        turn: 1,
        step: 1,
        usage: { inputTokens: 50, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
        stream: [{ type: 'chunk', time: t + 300, chunk: { type: 'text-delta', text: 'x' } }],
      },
    },
    // 重试：替换窗口关掉，前一份样本留在账上
    { type: 'llm/retry-started', time: t + 600, data: { turn: 1, step: 1 } },
    {
      type: 'assistant/message',
      time: t + 1100,
      data: {
        turn: 1,
        step: 1,
        usage: { inputTokens: 200, outputTokens: 20, cacheReadTokens: 800, cacheWriteTokens: 0 },
        message: { source: { provider: 'acme', model: 'beta' } },
        stream: [{ type: 'chunk', time: t + 700, chunk: { type: 'text-delta', text: 'y' } }],
      },
    },
    { type: 'step/end', time: t + 1200, data: { turn: 1, step: 1 } },
  ]
}

/** A、B 都折一遍，按 A、B 的顺序返回。 */
export function allSessions() {
  return [
    { id: 's-alpha', events: eventsA() },
    { id: 's-beta', events: eventsB() },
  ]
}

export const DAY_A = '2026-01-05'
export const DAY_B = '2026-01-06'