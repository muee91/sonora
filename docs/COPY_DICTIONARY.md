# 全站文案字典（Copy Dictionary）

所有跨视图出现的**通用术语、导航/模式标签、引擎名称、菜单路径与可访问名称**集中在
[`frontend/src/lib/copy.ts`](../frontend/src/lib/copy.ts) 的 `COPY` 对象中，中英文成对定义；
组件通过 `txt(entry, isZh)` 取词、`fmt(template, vars)` 填充占位符。

> 目的：避免同一入口在不同页面出现「语音与模型 / 本地模型管理 / 引擎与模型」「魔塔 / 魔搭」
> 或中英文混排的名称漂移；让读屏名称与可见标签跟随语言一起切换。

## 用法

```ts
import { COPY, fmt, txt } from '../lib/copy'

// 简单取词（isZh 为 boolean，或传 'zh' / 'en'）
const label = txt(COPY.studioModes.quick, isZh)          // 文字转语音 / Text to Speech

// 带变量的模板
const msg = fmt(txt(COPY.quick.exported, isZh), { format: 'MP3', path: '/path/a.mp3' })
```

- 词条结构固定为 `{ zh, en }`，`zh` 使用中文标点，`en` 为对应英文；两侧占位符集合必须一致。
- 模型/产品名保留原名（`Breeze-TTS-2`、`CosyVoice3`、`Gemini`、`ModelScope`、`Hugging Face`）。
- 变量占位符写作 `{name}`；缺失变量会保留 `{name}` 原文，便于测试发现遗漏。

## 规范术语表（canonical terms）

### 导航与页面

| 键 | 中文（唯一写法） | English |
|---|---|---|
| `nav.studio` | 配音台 | Studio |
| `nav.song` | 歌曲工坊 | Song Studio |
| `nav.sfx` | 音效与配乐 | SFX & BGM |
| `nav.voices` | 声优库 | Voices |
| `nav.settings` | 引擎与设置 | Engines & Settings |

### 设置分区与菜单路径

| 键 | 中文 | English |
|---|---|---|
| `settingsTabs.engines` | 引擎与模型 | Engines & Models |
| `settingsTabs.prefs` | 偏好 | Preferences |
| `settingsTabs.about` | 关于 | About |
| `paths.enginesModels` | 引擎与设置 → 引擎与模型 | Engines & Settings → Engines & Models |

**废弃写法（测试禁止再出现）**：`语音与模型`、`本地模型管理`、`魔塔社区`、`Studio Navigation`、
`Global audio scrubber`；菜单跳转一律写「引擎与设置 → 引擎与模型」，不再使用 `->` 或「本地模型管理」。

### 工作模式

| 键 | 中文 | English |
|---|---|---|
| `studioModes.quick` | 文字转语音（页签；不再只叫「快速配音」） | Text to Speech |
| `studioModes.longform` | 长篇剧本 | Longform Script |
| `studioModes.vc` | 口播换声（区分于翻唱的「保留原词翻唱」） | Speech Voice Swap |
| `studioModes.adr` | 录音改词 | ADR Patch |
| `songModes.song` | 歌词写歌 | Song Studio |
| `songModes.cover` | AI 翻唱 | AI Cover |
| `songModes.lyric_fix` | 改词纠音 | Fix Lyrics |
| `sfxTrackTypes.sfx` | 音效 SFX | SFX |
| `sfxTrackTypes.music` | 氛围垫乐 | Scoring |
| `sfxTrackTypes.instrument` | 乐器 Loop | Loop |
| `voicesTabs.mine` | 我的声优 | My Voices |
| `voicesTabs.builtin` | 内置与官方 | Built-in & Official |

### 引擎、授权与下载源

| 键 | 中文 | 说明 |
|---|---|---|
| `engines.breeze.name` | Breeze-TTS-2 | 权重许可：**仅非商研究**（`licenseShort`）；授权说明在模型页展示，配音台不再重复提示 |
| `engines.cosyvoice3.name` | CosyVoice3 | Apache-2.0 可商用 |
| `engines.gemini.name` | Gemini 云端 | 需配置 Gemini API Key |
| `downloadSources.auto` | 自动选择 | 按网络选择最快源 |
| `downloadSources.cn` | 魔搭（国内源） | 简称 `downloadSources.cnShort`：魔搭国内源（**不是「魔塔」**） |
| `downloadSources.official` | Hugging Face | 官方上游 |

### 关键动作与错误

| 键 | 中文 | 说明 |
|---|---|---|
| `actions.export` / `exportWav` / `exportMp3` / `exportFlac` | 导出 / WAV（无损 · 文字标签）/ MP3 320k（含封面）/ FLAC（无损 · 含封面） | 结果卡只放一个「导出」下拉入口（操作栏最右端），不再并排占位 MP3/WAV 按钮；删除按钮固定在卡片右上角；导出 Toast 走 `quick.exported` |
| `quick.readyMissingBreeze` 等 | 缺模型/缺 Key 的可操作提示 | 必须包含「引擎与设置 → 引擎与模型」路径 |
| `errors.installVcModel` | 请先在「{path}」下载 CosyVoice3 口播换声模型 | `path` 传 `paths.enginesModels` |
| `onboarding.*` / `settings.*` | 首次引导与设置页关键文案 | 含 `fmt` 变量的百分比/路径提示 |
| `remote.*` | 局域网手机访问桌面设置卡片（一次性配对码倒计时、网卡区分、设备管理、安全与防火墙提示）及手机端 `/remote` 独立页面（配对与失效重连、手机本地 `<audio>` 播放器/队列范围/迷你播控条、任务队列与 `engine_busy`、能力门控快捷创作、成品库本地播放与下载、主题/语言切换与退出登录） | 严格区分为「仅限受信任私有网络 HTTP，不提供端到端加密」与「仅私有网络」防火墙提示；绝不写「已加密」；明确「电脑提供 AI 生成算力，音频在手机播放」，不再包含遥控电脑播放文案 |

### 文案书写规则

1. **面向普通创作者**：报错写「哪里缺什么 + 下一步点哪里」，不直接暴露环境变量、Python 异常或 ffmpeg 版本日志；细节写入服务端日志。
2. **错误 Toast** 以 `tone='error'` 停留 12 秒、warning 6 秒，且正文可选中复制；失败提示不吞掉重试语义。
3. **权限/隐私**：写实描述（例如「已保存到本机 .env（仅当前用户可读，不会上传）」），不得写「已加密」。
4. **中英文**：中文界面用中文标点与全角引号「」；按钮文案避免无宾语缩写（`WAV` → 「下载 WAV」）。
5. **占位符两侧一致**：改文案时同步保留 `{path}` / `{count}` / `{percent}` 等变量，否则测试会失败。

## 可访问名称（`COPY.a11y`）

- 所有图标按钮、无可见文字的输入框必须提供本地化 `aria-label`（来自 `COPY.a11y`），不再写英文硬编码。
  测试禁止 `aria-label="[A-Za-z ...]"` 形式的字面量（品牌缩写 BPM/WAV/MP3/FLAC 除外）。
- 局域网手机访问控件使用 `COPY.a11y.remoteToggle`、`remoteInterfaceSelect`、`remoteQrImage`、`remoteRefreshQr`、`remoteCopyCode`、`remoteCopyLink`、`remoteKickDevice`、`remoteKickAll`，以及手机端 `/remote` 专用标签 `remoteBottomNav`、`remoteMainTabs`、`remoteCreateTabs`、`remoteLibraryFilters`、`remotePlaylistScope`、`remotePrevTrack`、`remoteNextTrack`、`remoteTogglePlay`、`remoteCycleOrder`、`remoteSeekSlider`、`remoteVolumeSlider`、`remoteToggleMute`、`remoteSwitchTheme`、`remoteSwitchLang`、`remoteLogout`、`remoteDismissAlert`、`remoteDownloadItem`、`remotePlayItem`、`remotePlayingItem`、`remotePauseItem`、`remoteResumeItem`、`remoteCancelTask`、`remoteSongInstrumentalToggle`、`remoteSfxTrackTypes`。
- 每个 `role="tablist"` 必须带名称（`SlidingTabs` 的 `ariaLabel` prop），如 `studioModeTabs`、
  `quickVoiceModeTabs`、`settingsTabs`、`adrLangTabs` 等。
- Toast 屏幕阅读器播报使用常驻 `role="status" aria-live="polite"` 区域（错误时为 `role="alert"`），
  视觉 Toast 不再重复带 `role="status"`。
- 表单输入优先用 `<label htmlFor>` 关联；无法关联时使用 `aria-label`。
- 弹窗必须使用 `useFocusTrap`（Tab 循环、Esc 关闭、关闭后归还焦点）。

## 守卫与校验

- `frontend/src/lib/__tests__/copy.test.ts`（5 个用例）：
  1. 每个词条中英文均非空、无首尾空白（当前 454 条）；
  2. 中英文占位符集合一致；
  3. `txt()` / `fmt()` 取词与填充行为；
  4. 扫描 `src/` 禁止出现废弃菜单/术语写法（`copy.ts` 自身除外）；
  5. 扫描 `.tsx` 禁止英文字面量 `aria-label`。
- 运行：`cd frontend && npm test`（合计 156 个前端用例）。
