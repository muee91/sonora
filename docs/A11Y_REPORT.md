# 可访问性 / 读屏实测报告（2026-12-15）

> 对应审计条目 **#26（可访问性）** 与 **#10（错误提示/可读性）** 的补测。
> 本报告只记录可复现的实测结果；脚本位于 [`frontend/scripts/a11y-audit.mjs`](../frontend/scripts/a11y-audit.mjs)。

## 1. 测试环境与方法

| 项目 | 取值 |
|---|---|
| 被测实例 | 本机运行中的 `http://127.0.0.1:8788`（`frontend/dist` 最新构建产物） |
| 浏览器引擎 | 本机 Google Chrome 158（`playwright-core 1.66.0`，`channel: chrome`，无头，1440×900，`zh-CN`） |
| 规则引擎 | `axe-core 4.14.1`，标签：`wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice` |
| 主题 | 深色、浅色各完整跑一遍（种子状态 `theme=dark` / `theme=light`） |
| 只读保障 | 非 GET API 请求全部桩为 `{ok:true}`；`GET /api/state` 桩为空状态；页面用独立 localStorage 种子状态，**不读写用户真实工作台状态** |
| 覆盖界面 | 13 个主视图（见下表，种子状态内置 1 条配音结果卡与 1 条歌曲历史卡）+ 全新配置的首次引导弹窗 + 命令面板（⌘K） |
| 交互实测 | 真实键盘 `Tab` / `Shift+Tab` / `Escape` 事件、初始焦点、焦点陷阱、Toast 实时播报区文本、axe 对比度计算 |

### 复现命令

```bash
# 终端 A：启动后端（若未运行）
.venv/bin/python server.py

# 终端 B：深色 + 浅色各跑一遍（只读，不修改用户状态）
cd frontend
npm run a11y:audit                         # 默认 deep=dark，可加 -- --out /tmp/a11y-dark.json
npm run a11y:audit -- --theme light --out /tmp/a11y-light.json
```

## 2. 汇总结果（深色 / 浅色均为 0 违规）

- **axe 违规节点数：深色 0 / 浅色 0**（13 个视图 + 首次引导 + 命令面板）。
- **无名称交互控件：0 / 506（深色）、0 / 506（浅色）**；所有 `tablist` 均有可访问名称。
- **首次引导**：`role="dialog"`、`aria-modal="true"`、`aria-label="Sonora 首次启动向导"`、标题 `h2`「欢迎使用 Sonora · 声澜」；初始焦点在「开始做第一条配音」；连续 14 次 `Tab` + 4 次 `Shift+Tab` 焦点始终留在弹窗内（`focusStayedInside=True`）；`Escape` 可关闭（`closedByEscape=True`）。
- **命令面板**：打开后焦点进入对话框，6 次 `Tab` 保持在弹窗内，`Escape` 关闭（`stayedInsideDialog=True`, `closedByEscape=True`）。
- **Toast 读屏播报**：点击「检查更新」触发提示后，常驻状态区 `role=status`、`aria-live=polite`、`aria-atomic=true`，文本为：`当前已是最新版本 v2.0.1`；错误态另用 `role=alert`（`aria-live=assertive`）。

### 各视图逐项

| 视图 | 深色 axe 违规 | 深色 无名控件/总数 | 浅色 axe 违规 | 浅色 无名控件/总数 |
|---|---:|---:|---:|---:|
| `studio/quick` | 0 | 0/44 | 0 | 0/44 |
| `studio/longform` | 0 | 0/58 | 0 | 0/58 |
| `studio/vc` | 0 | 0/24 | 0 | 0/24 |
| `studio/adr` | 0 | 0/21 | 0 | 0/21 |
| `song/song` | 0 | 0/61 | 0 | 0/61 |
| `song/cover` | 0 | 0/29 | 0 | 0/29 |
| `song/lyric_fix` | 0 | 0/24 | 0 | 0/24 |
| `sfx/sfx` | 0 | 0/38 | 0 | 0/38 |
| `voices/mine` | 0 | 0/16 | 0 | 0/16 |
| `voices/builtin` | 0 | 0/85 | 0 | 0/85 |
| `settings/engines` | 0 | 0/48 | 0 | 0/48 |
| `settings/prefs` | 0 | 0/39 | 0 | 0/39 |
| `settings/about` | 0 | 0/19 | 0 | 0/19 |
| 首次引导弹窗 | 0 | 0（表单均带 `aria-label`） | 0 | 0 |
| 命令面板 | 0 | 0 | 0 | 0 |

## 3. 键盘焦点顺序实测（设置 → 引擎与模型，18 步）

从文档顶部连续按 `Tab`，读取 `document.activeElement` 的 role / 可访问名称 / 计算样式：

1. `button`「配音台」 — 焦点环：有
2. `button`「歌曲工坊」 — 焦点环：有
3. `button`「音效与配乐」 — 焦点环：有
4. `button`「声优库 14」 — 焦点环：有
5. `button`「引擎与设置」 — 焦点环：有
6. `button`「Breeze」 — 焦点环：有
7. `button`「收起为仅图标栏」 — 焦点环：有
8. `tab`「引擎与模型」 — 焦点环：有
9. `tab`「偏好」 — 焦点环：有
10. `tab`「关于」 — 焦点环：有
11. `button`「打开命令面板 ⌘K」 — 焦点环：有
12. `radio`「深色主题」 — 焦点环：有
13. `radio`「浅色主题」 — 焦点环：有
14. `radio`「跟随系统」 — 焦点环：有
15. `button`「检查更新」 — 焦点环：有
16. `a`「发布页」 — 焦点环：有
17. `a`「@muee91」 — 焦点环：有
18. `a`「ACE Music (acemusic.ai)」 — 焦点环：有

- 所有步骤 `:focus-visible` 为真且存在可见焦点环（导航按钮为 2px outline，页签为 `outline 2px solid`）。
- 本轮实测发现 `SlidingTabs` 原 `focus-visible:ring-2 ring-amber-400/70` 的计算 `box-shadow` 为全透明（实际不可见），已改为 `outline-2 outline-offset-2 outline-amber-400/80`，复测可见。

## 4. 基线 → 修复 → 复测

| # | 基线实测发现 | 修复 | 复测 |
|---|---|---|---|
| 1 | 首次引导：焦点在「开始做第一条配音」后按 1 次 Tab 即逃逸到 `BODY`（无焦点陷阱） | `OnboardingModal` 接入 `useFocusTrap(open, panelRef, { onEscape })`，卡片 `tabIndex={-1}`，移除手写 Escape 监听避免双触发 | 14 次 Tab + 4 次 Shift+Tab 全程在弹窗内，Esc 关闭 |
| 2 | 深色 2 个色值低对比度：`#6d7588` 4.21:1、`#757e92` 3.84–4.35:1（10.5–11px 提示字） | `index.css` 深色下限规则统一提升为 `#8a93a6`（各深色底 ≥5.7:1） | 深色违规 0 |
| 3 | 浅色初始 137 个对比度节点：muted `#64748b` 4.28:1、amber `#d97706` 3.19:1、深色内嵌卡片未映射等 | 浅色 muted → `#526078`（白底 6.36:1 / `#f1f3f7` 5.72:1）、`text-amber-400` → `#a14a08`、`text-amber-300` → `#92400e`；内嵌深色卡片覆盖改为包含透明度后缀的 `[class*='bg-[#12151e]']` 等选择器；去掉 2 处 `opacity-75` 和 2 处 `text-ink-muted/70` 的降透明度 | 浅色违规 137 → 17 → 4 → 0 |
| 4 | 15 个未命名输入框（快速配音语气输入、克隆台词/命名、长篇批量粘贴/分句语气/台词/参考台词、歌曲风格/歌词、音效提示词、改词纠音歌词、声优试听句、存储路径 3 项） | 全部加 `aria-label` 或 `htmlFor/id` 关联 | 各视图无名称控件 0 |
| 5 | 英文硬编码 `aria-label` 10 处（导航、播放/暂停、进度、音量、删除预设/翻唱/作品、关闭、BPM） | 统一走 `COPY.a11y.*` 中英双语 | 测试禁止英文字面量；逐页检查 0 残留 |
| 6 | 6 个 `span` 带 `aria-label` 无角色（`aria-prohibited-attr`） | `LicenseBadge` 紧凑态改 `span role="img"` + `aria-hidden` 图标，避免嵌套在行按钮内形成 `nested-interactive` | settings/engines 0 违规 |
| 7 | 4 个 `nested-interactive`（引擎行内可聚焦徽章）、翻唱拖拽区 `role=button` 包着录音按钮 | 徽章改为非聚焦 `role=img`；拖拽区改为普通容器 + 内部真正的上传 `<button>`，录音按钮移出为兄弟节点 | 0 违规 |
| 8 | 无名称按钮 1 个（长篇检查器关闭图标）、无关联 `label` 1 处、2 处 18×18 删除热区、Sfx 标题跳级 h3/h4、Voices h3 跳级、无 h1、无名 tablist 多处 | 补 `aria-label`、`htmlFor`；热区改 24×24；标题层级修正为 `h2`/`h3`；App 主区域加 `sr-only h1`；`SlidingTabs` 新增 `ariaLabel` 并给全部顶层/内层页签补名（含 ADR 的 A/B 与语种） | 0 违规 |
| 9 | Toast 仅在挂载瞬间有 `role=status`，读屏不稳定；命令面板按钮 `aria-label` 与可见 `⌘K` 括号不一致触发 `label-content-name-mismatch` | 常驻 `data-testid="sr-live-status"` 状态区（错误另设 `role=alert`），移除视觉 Toast 的 `role=status`；命令面板按钮改用 `sr-only` 文案包含可见文本 | 播报文本实测命中；命令面板与全站无 mismatch |
| 10 | 命令面板焦点陷阱通过，但复测因动画 300ms 未结束误报关闭失败 | 脚本改用可见 dialog 判断并等待 700ms | 稳定通过 |
| 11 | 缺失的文本更新与页签：`语音与模型` 等旧写法、`魔塔` 与 `魔搭` 混用 | 统一文案字典（146 词条）+ 测试守卫 | 30/30 前端测试通过 |

## 5. 局限与未实测项

1. 本次“读屏”实测使用 **Chromium/Chrome 的无障碍树与 axe 规则 + 真实键盘事件**，**不是** Apple VoiceOver / NVDA 的人耳听读会话，也未采集合成语音音频。
2. Tauri 桌面包内嵌的是 macOS WKWebView，与 Chrome Blink 的无障碍实现存在差异；发布前建议在 `/Applications/Sonora.app` 上用 VoiceOver（⌘F5）抽查首屏、首次引导与设置页 3–5 分钟。
3. 扫描覆盖 13 个主视图与两个弹窗；更深层的二级弹窗（导出、重混、储存清理确认等）未逐个打开扫描，但它们复用的 `PillButton`/`SlidingTabs`/`Tooltip`/`useFocusTrap` 组件已在本轮修复。
4. 不涉及动态内容节流播报（例如长时间进度更新是否过于聒噪）与 Reduced Motion 偏好的专项测试；留待后续按需补充。

## 6. 产物

- 测试脚本：`frontend/scripts/a11y-audit.mjs`（`npm run a11y:audit`）
- 依赖（devDependencies）：`playwright-core@^1.66.0`、`axe-core@^4.14.1`、`@types/node@^22`（`playwright-core` 使用系统已装 Chrome，不下载浏览器）
- 文案字典与规则：`docs/COPY_DICTIONARY.md`、`frontend/src/lib/copy.ts`
- 最近一次运行数据：`/tmp/a11y-dark-final.json`、`/tmp/a11y-light-final.json`（可由上面的复现命令重新生成）
