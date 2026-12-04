# dsh-usage-prism

dsh 的侧边栏用量面板：看 token 用量、时间去向与逐模型性能，按**本日 / 本周 / 本月 / 本年**四个尺度分开统计。

![用量面板示意图：热力图、token 用量与时间去向两张卡、逐模型明细表](https://raw.githubusercontent.com/shizukunatsuki/dsh-usage-prism/main/docs/banner.svg)

## 设计取向

这个插件只做一件事：**展示统计信息**。

它读本机的会话日志，把已经发生的用量整理成看得懂的统计。按什么尺度切、列哪些指标、用什么形式画，都会随实际需要变化；不变的是它只呈现事实，不做判断。

明确不做三件事：

- **不做计费统计。** 不把用量换算成金额。计费口径与余额接口分散在一家家 provider 手里，变动频繁；写死的换算会在某次上游调整后失效，剩下的只有错数。
- **不做预算与额度管理。** 不设阈值、不发提醒、不拦请求。那是策略层的事，该由别的工具去做。
- **不做预测和建议。** 不外推趋势，也不替人下「这个模型该换掉了」这样的结论。

统计口径只跟 dsh 自己的投影走（见下面的「口径」），不发明指标。不记账、不管钱、不做决定。

## 面板里有什么

- **热力图**：本日 24 格、本周 7 格、本月按日历、本年按周分列。颜色表示**本期内的相对高低**，不是绝对刻度；绝对值看悬浮卡和明细表。
- **量**（左卡）：tokens 总数，拆成缓存读 / 新输入 / 输出三段；输入与输出的占比；缓存命中率；会话 / 轮次 / 步 / 次工具。
- **时间去向**（右卡）：总时长 = 等待 + 生成 + 工具，三个桶各带占比。
- **明细表**：逐模型的 tokens、首 token 中位数、生成速度（t/s）、缓存命中率，点表头可排序。
- **悬浮卡**：鼠标停在格子上，看这一格的模型分布（前 3 名 + 其他）、输入输出、轮次 / 步 / 工具。

## 效果图

截图用的是合成数据，模型名是占位符。

![本周视图：七个热力格子、token 用量与时间去向两张卡、逐模型明细表](https://raw.githubusercontent.com/shizukunatsuki/dsh-usage-prism/main/docs/preview.png)

<table>
  <tr>
    <td width="50%" align="center"><img src="https://raw.githubusercontent.com/shizukunatsuki/dsh-usage-prism/main/docs/images/day-light.png" alt="本日视图，鼠标停在 14:00 那一格上，弹出模型分布与输入输出" width="470"></td>
    <td width="50%" align="center"><img src="https://raw.githubusercontent.com/shizukunatsuki/dsh-usage-prism/main/docs/images/week-dark.png" alt="深色主题下的本周视图" width="470"></td>
  </tr>
  <tr>
    <td align="center"><b>本日</b> · 24 格按小时，悬浮看明细</td>
    <td align="center"><b>本周</b> · 深色主题</td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="https://raw.githubusercontent.com/shizukunatsuki/dsh-usage-prism/main/docs/images/month-light.png" alt="本月视图：按日历铺开的热力图" width="470"></td>
    <td width="50%" align="center"><img src="https://raw.githubusercontent.com/shizukunatsuki/dsh-usage-prism/main/docs/images/year-light.png" alt="本年视图：按周分列的热力图" width="470"></td>
  </tr>
  <tr>
    <td align="center"><b>本月</b> · 按日历铺开</td>
    <td align="center"><b>本年</b> · 按周分列</td>
  </tr>
</table>

## 口径

记账规则与 dsh 自带的 `@deepseek-ai/dsh-session-stats`、`tokenUsage` 投影一致，不自己发明：

| 指标 | 怎么算 |
|---|---|
| tokens | 未缓存输入 + 缓存读 + 缓存写 + 输出（输入侧 = 模型实际吃进去的量） |
| 等待 | 首个非空增量块 − `step/start` |
| 生成 | `assistant/message` 落盘 − 首个非空增量块 |
| 工具 | `tool/result` − `tool/call` |
| 轮次 | 每轮的第一个 `step/end` 记一次 |
| 步 | 每个 `step/end` 记一次（取消、失败、max-tokens 的步骤也各算一步） |

三个时间桶相加恰好等于投影里的模型时间加工具时间，没有第四桶。同一 `(turn, step)` 的用量样本后写覆盖前写，与 `tokenUsage` 投影相同。缓存命中率 = `cacheRead / 输入侧总量`。

`npm run test:conformance` 会拿本机真实日志逐会话、逐项与 dsh 的投影核对（要求完全相等，不是近似）。

## 安装

需要 dsh `^0.2.3-alpha.3`。打开 **Plugins** 页 → **Add plugin**，填 GitHub 地址或本地目录都可以：

| 填什么 | 例子 |
|---|---|
| npm 包名 | `dsh-usage-prism` |
| GitHub 仓库地址 | `https://github.com/shizukunatsuki/dsh-usage-prism` |
| 本地目录（绝对路径） | `/your/path/dsh-usage-prism` |

## 使用

装好后 **Plugins** 页多一行「用量」，左侧栏也多一个同名图标（没出现就重启一次 dsh）。点开就是面板：

- 顶部的四个 chip 切尺度：本日 / 本周 / 本月 / 本年。
- 鼠标停在热力格子上看这一格的明细。
- 点明细表的表头排序，再点一次反向。
- 第一次打开要读一遍全部会话日志，会话多的时候要几秒；之后靠摘要缓存，只重折变过的会话。

## 数据与隐私

- 只读：会话来自 `ctx.sessionQuery`，本机日志由 dsh 自己读，插件不写会话、不追加事件类型、不联网。
- 插件起的 HTTP 端点 `/api/usage-prism` 要求 dsh 的鉴权（`auth: 'required'`），不是公开路由。
- 唯一的写入是自己那份可以丢掉的摘要缓存：
  - macOS：`~/Library/Caches/dsh-usage-prism/summaries.json`
  - 其他平台：`$XDG_CACHE_HOME/dsh-usage-prism/summaries.json`，没设 XDG 时是 `~/.cache/dsh-usage-prism/summaries.json`
  - 删掉它只会让下一次打开面板慢一点，不会丢任何数据。
- 卸载插件，面板整块消失。

## 已知限制

- **fork 出来的会话会把父会话的历史整段带在日志里**，而折叠按「每条日志独立计算」，所以同一段历史在父会话和每个 fork 副本里各算一次，跨会话合计会偏高。单个会话自己的数字不受影响。
- 「本日」「本周」等都按本机时区的本地日历算，不跨时区归一。
- 只统计本机：换一台机器就是另一份数据。

## 开发

```sh
npm test                 # 折叠口径、渲染、缓存三组测试（不需要真实日志）
npm run test:conformance # 可选：拿本机真实日志与 dsh 投影对账
npm run demo             # 重新生成 README 里的截图（需要本机 Chrome）
```

`npm test` 只用合成事件和假 React，跑在哪台机器上结果都一样；`test:conformance` 需要本机有 dsh 的会话日志与投影缓存，找不到会直接跳过。

`npm run demo` 生成一套确定性的合成会话，渲染成静态 HTML 后用 Chrome 截图到 `docs/`。主题变量优先取本机 dsh 的主题包，找不到时用内置的近似配色。

| 路径 | 是什么 |
|---|---|
| `index.js` | Host 半边：一次只读快照 + 摘要缓存 |
| `lib/fold.js` | 纯折叠：事件数组 → 按天 / 按小时 / 按模型的计数 |
| `client.js` | Client 半边：侧边栏图标与面板本体 |
| `test/*.test.mjs` | 口径、渲染、缓存三组测试 |
| `test/conformance.mjs` | 与 dsh 投影逐项对账（可选） |
| `demo/` | 合成数据与截图脚本（`npm run demo`） |
| `locale/`、`icon.svg`、`docs/` | Plugins 页的标题、描述、图标与预览 |

改 `lib/fold.js` 的记账规则时，记得把 `FOLD_VERSION` 加一——它会作为磁盘摘要键的前缀，不加的话旧摘要会被当成「会话没变化」继续复用。

## 发布

改 `package.json` 的 `version` 推到 `main` 就会发布——`.github/workflows/publish.yml` 会先跑测试，再看这个版本是不是已经在 registry 上。打 `v*` tag 走同一条流水线，也可以在 Actions 里手动触发。

用的是 npm 的 Trusted Publishing：仓库里不存任何长期令牌，发布权限来自 GitHub 的 OIDC 短期凭证。包还没在 npm 上注册时，流水线只留一条提示、不报错。

第一次发布需要手动一次（registry 上还不存在的包无法绑定 Trusted Publisher）：

1. 本地 `npm login`，然后 `npm publish`
2. 在 npm 的包设置 → Trusted Publishing 填：Organization or user `shizukunatsuki`、Repository `dsh-usage-prism`、Workflow filename `publish.yml`
3. 之后只改版本号、push

## 许可

MIT
