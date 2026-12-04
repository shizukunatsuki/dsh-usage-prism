# AGENTS.md

给接手这个仓库的 agent 的操作说明。读者是 agent，不是用户——用户文档在 README。

## 这个仓库是什么

dsh（DeepSeek Harness）的插件，公开开源版。一块只读的用量面板：把本机会话日志折成统计，按本日 / 本周 / 本月 / 本年展示。

| 路径 | 是什么 |
|---|---|
| `index.js` | Host 半边：一次只读快照 + 磁盘摘要缓存 |
| `lib/fold.js` | 纯折叠：事件数组 → 按天 / 按小时 / 按模型的计数 |
| `client.js` | Client 半边：侧栏图标与面板本体 |
| `locale/`、`icon.svg`、`docs/` | Plugins 页的标题、描述、图标、详情图 |
| `test/` | 口径、渲染、缓存、演示数据四组测试 |
| `demo/` | 合成数据与 README 截图脚本 |
| `.github/workflows/publish.yml` | 发布流水线（见下） |

## 不能破的东西

- **设计边界**（README「设计取向」）：只展示统计。**不要**加计费换算、预算 / 额度告警、用量预测这类功能，也不要为了「更全」把上游价格表搬进来。上游计费规则变动频繁，写死的换算只会过期。
- **界面标签**：面板就叫「用量」/「Usage」（`client.js` 的 `TEXT.panel`、`locale/*/meta.title`）。`dsh-usage-prism` 是项目名，别拿它当界面文字。
- **口径与 dsh 对齐**：记账规则照 `@deepseek-ai/dsh-session-stats` 与 `tokenUsage` 投影，不发明指标；`npm run test:conformance` 要能逐项相等。
- **`FOLD_VERSION`**：改 `lib/fold.js` 的记账规则就加一。它是磁盘摘要键的前缀，不加的话旧摘要会被当成「会话没变化」继续复用。
- **文档语气**：面向读者，不写内部路径、决定编号、私有环境信息，也不写「我做了什么」这类流水账。

## 改完必须验证

| 改了什么 | 跑什么 |
|---|---|
| `lib/fold.js` | `npm test`，必要时 `npm run test:conformance` |
| `client.js` | `npm test`（渲染测试挡住未定义变量、CSS 网格行高、两张卡职责等） |
| `index.js` 的缓存逻辑 | `npm test`（`test/cache.test.mjs` 覆盖跨进程命中、版本失效、坏文件自愈） |
| `demo/` 或截图 | `npm run demo`，再 `npm test`（真实厂商名和确定性由 `test/demo-data.test.mjs` 把守） |

改动前先跑一遍 `npm test` 拿基线；**不要**为了让测试变绿去改期望值。

## 发布：push 即发布

发布已经完全自动化。**不要在本地跑 `npm publish`**：

- 本机 npm 账号是 passkey 2FA，而 npm CLI 不支持 passkey 挑战，`npm publish` 只会返回一个没有信息量的 403。
- 已经用 `npm trust` 把 GitHub Actions 绑成 Trusted Publisher，`file` 固定为 `publish.yml`。发布不需要任何 token、不需要 2FA、不需要批准。

发版流程：

1. 改 `package.json` 的 `version`（顺手在 `CHANGELOG.md` 记一条）
2. `git push` 到 `main`

流水线会：跑测试 → 查这个版本在 registry 上有没有 → 没有就 `npm publish --provenance`（OIDC 短期凭证）。已有版本就跳过，不会重复发。打 `v*` tag 走同一条，但 tag 必须和 `package.json` 的版本一致，否则直接失败。

几条经验：

- 发布后 npm 侧要两三分钟处理，`npm view` 一时看不到新版本是正常的，别急着重新触发。
- 不要在仓库里加 `NPM_TOKEN` secret，也不要把 token 写进 `.npmrc`——绑定了 Trusted Publisher 就不需要。
- 查看 / 撤销绑定：`npm trust list dsh-usage-prism`、`npm trust revoke dsh-usage-prism --id=<id>`。
- 别把 `private` 加回 `package.json`，那会直接挡住发布。

## 其他

- `demo/out/` 是构建中间产物，已在 `.gitignore` 里，不要提交。
- 截图里的 provider / 模型名只能是占位符（`momoai`、`kirara`、`mintlab`），这是公开仓库。
- 仓库没有依赖、没有构建步骤：`npm test` 只需要 Node 和仓库本身。