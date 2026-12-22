<p align="center">
  <img src="assets/brand/sonora-hero-banner.png" alt="Sonora · 声澜 — Unified AI Audio, Voice & Music Workstation" width="100%" />
</p>

<p align="center">
  <img src="assets/brand/sonora-lockup-dark.svg#gh-dark-mode-only" alt="Sonora · 声澜 Logo (Dark)" height="64" />
  <img src="assets/brand/sonora-lockup-light.svg#gh-light-mode-only" alt="Sonora · 声澜 Logo (Light)" height="64" />
</p>

# Sonora · 声澜

一个面向创作者的 **Windows / macOS 跨平台桌面全能音频工作台**（**本地离线多引擎 + Gemini / 第三方 LLM 云端双引擎**，一站覆盖双语配音与零样本克隆、原声换声、长篇剧本制作、AI 写歌与翻唱、音效配乐、录音改词 ADR 与内置离线写词导演 LLM）。

* **GitHub 仓库**：[https://github.com/muee91/sonora](https://github.com/muee91/sonora)
* **品牌视觉规范**：[docs/BRAND_GUIDELINES.md](docs/BRAND_GUIDELINES.md) · 全套矢量 SVG 与多平台图标位于 [`assets/brand/`](assets/brand/)（由 [`scripts/build_brand_icons.py`](scripts/build_brand_icons.py) 统一生成）。
* **开箱即用原生安装包（Tauri 2 + 内置 Python Sidecar + FFmpeg）**：前往 [GitHub Releases](https://github.com/muee91/sonora/releases) 下载 Windows（`.exe` / `.msi`）或 macOS（`.dmg`）安装包，无需手动安装 Python、FFmpeg 或配置命令行。
* **内置版本检查**：在「引擎与设置 → 关于」卡片可查看当前版本并自动检测 GitHub 新版本；从 Git 源码运行时支持一键更新代码与本地环境（校验 `origin` 严格指向官方仓库、当前非 detached HEAD、工作区干净且无引擎任务在跑，随后执行 `git fetch/pull --ff-only origin <branch>` 并按需更新 Python/前端依赖；若后续步骤失败会回滚代码提交，并如实提示已变更的依赖或构建产物）。打包版（`.dmg` / `.exe` / `.msi`）会在「关于」页提供「前往 GitHub Releases 下载最新版」入口。不希望启动时联网检查更新可在 `.env` 设置 `SONORA_DISABLE_UPDATE_CHECK=1`。

### 🚀 只想做文字转语音（最快 3 步）

> 本地模型权重不随安装包/仓库分发（见 [docs/MODELS.md](docs/MODELS.md)），首次使用需要一次性下载语音模型（约 5.1 GB，之后可完全离线），或者配置 Gemini API Key 走云端。

1. 下载安装包，或按本文「源码运行」启动后打开 `http://127.0.0.1:8788/`。
2. 首次进入若提示还没有语音模型：点「去下载配音模型」→ 在「引擎与设置 → 引擎与模型」点击 **下载 Breeze-TTS-2（约 5.1 GB）**（也可只用 Gemini 云端：在同一页填写 Gemini API Key）。其它模型可全部跳过。
3. 回到「配音台 → 文字转语音」，粘贴台词 → 点「生成语音」→ 试听后点「下载 MP3 / 下载 WAV」，成品保存在导出目录（默认 `~/Music/Sonora/Exports`，界面会提示完整路径）。

### 🎵 只想 AI 写歌（最快 3 步）

1. 打开「引擎与设置 → 引擎与模型」，按内存推荐下载 **ACE Music V1 Flash · Q8（6.31 GB，新手首选，社区商用）**；若想体验一句话自动写词，顺便下载内置离线 **Qwen3.5-4B（2.6 GB）**（或配置云端 API Key）；如需精准歌词滚动可加装 **Qwen3-ASR 0.6B + ForcedAligner**。
2. 切到「歌曲工坊 → 灵感写歌」，输入一句主题（如“雨夜霓虹下的粤语抒情歌”）并选语种，点「一键生成」（首次生成约 1–3 分钟，可切去其他页面后台继续跑）。
3. 试听后可在卡片点封面编辑歌名/专辑/封面，在「导出」菜单导出 **MP3 320k / FLAC（含封面）** 或 **WAV**。

> **Disclaimer / 免责声明**：本项目为独立开源社区作品，非 Google、BreezeBlue、Stability AI、Alibaba Qwen 或 ACE-Step 官方产品。

---

## 🎬 官方宣传片 | Official Demo Video

> **《雨夜电台》全链路实录（03:46）**：全片配音、声音克隆、原声换声、长篇对白、ADR 局部改词、拟音配乐、AI 写歌与 AI 翻唱均由 **Sonora 本地离线实跑生成**。

https://github.com/user-attachments/assets/c361605e-a29a-4ca0-aca9-65fd08358d0b

---

## 核心工作台与能力 | Studios & Features

| 工作区 | 核心能力 | 引擎支持 |
| :--- | :--- | :--- |
| **1. 配音台（快速配音 / 原声换声 / 长篇剧本）** | 选声优快速配音、5–30 秒干声零样本克隆、文字造音（Voice Design）与 4 候选盲测；**原声换声**保留原语气/节奏一键换音色；**长篇剧本**批量分段、多角色对戏、标脏重录、AI 导演编排（支持一键撤销与自动调音）、母带润色与 WAV/MP3/ZIP/SRT 导出 | **Breeze-TTS-2** (本地 Metal/GGUF) · **CosyVoice3** (S2S 原声换声) · **Gemini 3.8 Flash TTS** (云端) |
| **2. 歌曲工坊（AI 写歌 / AI 翻唱 / 改词纠音）** | **AI 写歌**支持灵感模式与专业模式完整歌曲创作，涵盖歌曲续写、风格重塑（换风）与波形区间重绘（Repaint），以及封面/标签编辑与沉浸全屏滚动歌词；**AI 翻唱**支持原词翻唱、改词填词、自动音域适配、变调微调与人声/伴奏分离；**改词纠音**支持逐句 ASR 对齐（含 ForcedAligner 精修）与局部重唱 | **ACE Music V1 Flash**（Q8/Q4 主推）· **ACE-Step 1.5**（Turbo / Base / XL SFT）· **HeartMuLa 3B**（兼容）· **SoulX-Singer** / **YingMusic-Singer+** · **BS-RoFormer** |
| **3. 音效工坊（音效 / 配乐 / 乐器 Loop）** | 中/英文场景描述直出 44.1kHz 立体声拟音、长时长氛围配乐（Medium 最高支持 380s）与节拍精准乐器素材，支持 **BPM 自动算时**、无缝循环 Loop 导出、快捷预设与 Seed 复用 | **Stable Audio 3**（Medium 380s / Small-SFX / Small-Music；macOS MLX + Windows/Linux `audio.cpp v0.9.8` GGUF） |
| **4. 录音改词（ADR）** | 导入或现录人声 → **字级高亮与点字精准跳转** → 像改文档一样改错字局部补录并交叉淡化无缝拼回；支持 48kHz 棚录级人声降噪去混响，并支持字级/句级 **SRT & ASS** 字幕导出 | **Qwen3-ASR 0.6B / 1.7B + ForcedAligner** (本地多语方言识别与字级对齐) · **Voice Isolator** (48kHz 人声隔离) |
| **5. 内置离线 LLM & 第三方接入** | 离线即可驱动歌曲灵感写词/编曲、长篇剧本 AI 导演、提示词润色与多语翻译；支持一键自动扫描本机 **Ollama / LM Studio**，以及 DeepSeek / 通义千问 / 智谱 GLM / Kimi / 硅基流动等国内 OpenAI 兼容 API 预设、在线拉取模型列表与连通性测试 | **llama.cpp + Qwen3.5-4B** (内置离线免 Key) · **Ollama / LM Studio** · **Gemini / 国内 API 预设** |
| **声优库 & 引擎与设置** | 统一管理本地克隆声优、内置配方与云端声库（自定义试听台词、试听先行 Remix A/B 微调）；单一控制中心集中管理所有本地模型的一键下载（断点续传/实时进度/暂停）、按需预热与显存/内存释放 | 全引擎统一管理与生命周期调度 |

---

## 安装与使用 | Download Native Installers

### 方式一：直接下载原生安装包（推荐，零配置）

Sonora 桌面版采用 **Tauri 2（Windows WebView2 / macOS WKWebView）+ 打包后的独立 Python Sidecar (`sonora-backend`) + 内置 `ffmpeg`** 架构，安装包体积轻、冷启动快、关闭即彻底清理后台进程：

* **Windows 10 / 11 (x64)**：从 [Releases](https://github.com/muee91/sonora/releases) 下载 `Sonora_2.1.0_x64-setup.exe`（NSIS 安装包）或 `Sonora_2.1.0_x64_en-US.msi` 双击安装，无需安装 Python 或 FFmpeg。（注：未签名社区预览包可能会触发 SmartScreen 提示）
* **macOS (Apple Silicon M1/M2/M3/M4)**：从 [Releases](https://github.com/muee91/sonora/releases) 下载 `Sonora_2.1.0_aarch64.dmg`，拖入「应用程序」即可运行。
  * **首次打开提示（未公证社区预览包）**：若 macOS 提示“无法验证开发者”或“已损坏”，可先右键点击 `Sonora.app` 选择「打开」确认，或在终端执行 `xattr -cr /Applications/Sonora.app` 后再打开（仅需一次）。
* **已验证范围与已知限制**：端到端功能已于 Apple Silicon macOS 实机验证；干净 Windows 机器安装包冒烟与 VoiceOver 读屏人工抽查待补；原生 MLX 歌曲引擎（Flash / Step / YuE2）仅支持 macOS Apple Silicon（Windows / Linux 使用兼容 GGUF 引擎）。

**数据存放在哪（源码运行 vs 安装包）**——配置文件、运行期状态、模型与作品分属不同目录，卸载/清理前请对照下表：

| 内容 | 源码运行（`python server.py`） | 安装包 / Tauri 桌面版 |
|---|---|---|
| `.env`（API Key，界面保存时权限 0600）、日志 | 仓库根 `.env`；后端标准输出 / `logs/sonora-backend.log` | `~/Library/Application Support/com.local.sonora/`（macOS）、`%LOCALAPPDATA%\com.local.sonora\`（Windows） |
| 运行期状态 `studio_state.json`、引擎日志/配置 | `~/Library/Application Support/Sonora/`（macOS）、`%LOCALAPPDATA%\Sonora\`（Windows）、`~/.local/share/sonora/`（Linux） | 同上（`SONORA_DATA_DIR` 指向的目录） |
| 本地模型 | `~/Music/Sonora/Models/`（若旧目录 `models/` 已有数据则沿用旧目录） | 同左 |
| 作品与缓存 | `~/Music/Sonora/Projects/`（旧目录 `workspace_audio/` 有数据时沿用） | 同左 |
| 导出成品 | `~/Music/Sonora/Exports/` | 同左 |

> 可在「引擎与设置 → 偏好 → 存储路径」修改（环境变量 `SONORA_MODELS_DIR` / `SONORA_WORKSPACE_DIR` / `SONORA_EXPORT_DIR` / `SONORA_RUNTIME_DIR` 优先级最高），所有可选环境变量汇总见 [.env.example](.env.example)。

### 首次启动引导（Day-0）

首次打开应用时，无需手动改终端配置，任选或自由组合以下路线即可开用：
1. **免费全本地离线路线**：在「引擎与设置 → 引擎与模型」按需一键下载 **ACE Music V1 Flash · Q8**（写歌新手首选）、**Breeze-TTS-2**（配音与克隆，仅非商研究）、**Stable Audio 3**（音效/配乐/Loop）、**Qwen3-ASR + ForcedAligner**（录音改词与歌词同步对齐）、**Voice Isolator**（48kHz 人声降噪）、**CosyVoice3**（原声换声）、**ACE-Step 1.5**（续写/重绘/重编）、**SoulX-Singer / YingMusic-Singer+**（AI 翻唱）以及 **Qwen3.5-4B**（内置离线写词/导演 LLM，免 API Key）。所有本地模型均为按需懒加载，并支持随时释放内存。
2. **云端 / 第三方 LLM 路线**：在「引擎与设置」配置 `GEMINI_API_KEY` 使用 **Gemini 3.8 Flash TTS** 云端语音；在「引擎与设置 → 偏好 → AI 写词、导演与润色 LLM」可一键扫描本机 **Ollama / LM Studio**，或选择 DeepSeek / 通义千问 / 智谱 GLM / Kimi / 硅基流动预设并在线拉取模型与测试连接（API Key 安全存储于本地 `.env`）。

高级环境变量说明见 [.env.example](.env.example)。

---

## 源码运行与本地打包 | Local Dev & Build

### 环境要求

* Python `>= 3.10`（主服务端依赖见 [requirements.txt](requirements.txt)）
* Node.js `>= 20`（推荐 Node 22，用于构建 `frontend/` 中的 React 19 + TypeScript + Tailwind v4 + Framer Motion + beUI 前端）
* [`ffmpeg`](https://ffmpeg.org/)（音频转码、母带响度、伴奏混音与 ADR 拼接）
* [`uv`](https://docs.astral.sh/uv/)（用于 macOS Apple Silicon 隔离安装 MLX 音效环境，不污染主 `.venv`）
* Rust + Cargo（仅构建 Tauri 2 原生桌面壳时需要）

### 1. 纯源码快速启动 Web / 本地服务

```bash
# macOS Homebrew 示例（Windows 可使用 winget/choco 安装 ffmpeg 与 uv）
brew install ffmpeg uv

# 1. 构建 beUI 前端（输出至 frontend/dist/）
cd frontend && npm install && npm run build && cd ..

# 2. 创建虚拟环境并安装主服务依赖
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt

# 3. 启动工作台（默认监听 http://127.0.0.1:8788）
.venv/bin/python server.py
```

前端热更新开发模式（将 `/api`、`/demo_audio`、`/workspace_audio` 代理至本地 `127.0.0.1:8788`）：

```bash
cd frontend && npm run dev
```

### 2. 构建 Tauri 2 原生桌面端（Frontend + Sidecar + 桌面安装包）

```bash
# 1. 构建前端静态产物（frontend/dist/）
cd frontend && npm ci && npm run build && cd ..

# 2. 安装开发/打包依赖（含 PyInstaller）
uv pip install --python .venv/bin/python -r requirements-dev.txt

# 3. 使用 PyInstaller 构建当前平台的 Sidecar（内置 frontend/dist/，可选 --bundle-ffmpeg 同步打包 ffmpeg）
.venv/bin/python scripts/build_sidecar.py --bundle-ffmpeg

# 4. 安装 Tauri CLI v2 并打包桌面安装包（Windows 输出 .exe/.msi，macOS 输出 .dmg）
cargo install tauri-cli --version "^2" --locked
cd src-tauri && cargo tauri build
```

开发调试 Tauri 桌面壳时，也可以不先打 PyInstaller 包，直接从源码运行（Rust 会自动回退启动 `.venv` 中的 `server.py`）：

```bash
SONORA_USE_DEV_PYTHON=1 cargo run --manifest-path src-tauri/Cargo.toml
```

> 桌面端统一使用 Tauri 2 (`src-tauri/`) 打包发布，或双击 `scripts/Launch Studio.command` 直接在本地源码目录运行。

### 自动发版（GitHub Actions）

推送语义化版本标签（如 `git tag -a v2.1.0 -m "Sonora v2.1.0" && git push origin v2.1.0`）或在 Actions 页面手动触发 **Release Desktop Installers**，CI 将先执行测试与版本一致性门禁，再于 `windows-latest` 与 `macos-latest` 并行构建 `frontend/dist`、打包 Sidecar 与内置静态 FFmpeg，并生成 Tauri 2 安装包（`.exe` / `.msi` / `.dmg`）及 `THIRD_PARTY_NOTICES.md`、`SHA256SUMS` 发布到 GitHub Release。

---

## 服务端口与安全架构 | Architecture & Security

* **beUI 现代前端 (`frontend/`)**：基于 React 19 + TypeScript + Tailwind CSS v4 + Framer Motion + Lucide 的同心圆角深色工作台（支持 `⌘K` 命令面板、可拖拽波形与区间重绘、悬浮胶囊全局播放器与增益调节、可选 Web Audio 微交互音效与中英双语），编译为静态 `frontend/dist/` 由后端白名单路由安全托管。
* **Tauri 2 桌面外壳 (`src-tauri/`)**：启动时自动探测 `127.0.0.1:8788`（若被非 Sonora 进程占用则自动分配空闲本地端口），无黑窗静默拉起 `sonora-backend`，健康检查就绪后平滑切换至主界面；外部链接统一由系统默认浏览器打开，窗口关闭或退出时完整清理子进程树。
* `127.0.0.1:<port>`（默认 `8788`）— 主 FastAPI 服务 & 严格白名单静态前端（[server.py](server.py)，仅暴露 `frontend/dist/` 静态产物与音频子目录，禁止访问 `.env`、`studio_state.json`、源码及引擎日志）
* `127.0.0.1:17868` — 托管本地 `audio.cpp` 主配音服务（[breeze_engine.py](breeze_engine.py)，按需启动，可随时一键卸载释放内存）
* `127.0.0.1:17869` — 本地音效 Worker（[sfx_engine.py](sfx_engine.py) / [sfx_worker.py](sfx_worker.py)，macOS 独立 `uv` MLX 隔离环境，Windows/Linux 自动复用 `audio.cpp v0.9.9` GGUF）
* `127.0.0.1:17871` — 独立 `audio.cpp v0.9.9` 增强模型槽位服务（[audiocpp_addons.py](audiocpp_addons.py)，单槽位按需切换 20 个扩展模型：CosyVoice3 / Voice Isolator / Qwen3-ASR / ACE Music V1 Flash / ACE-Step 1.5 (Turbo/Base/XL SFT/XL Turbo) / HeartMuLa / SoulX-Singer / YingMusic-Singer+ / BS-RoFormer / Magenta RT2 & RT3 等，避免多模型常驻挤占内存）
* `127.0.0.1:17872` — 独立按需懒加载 `llama-server` 本地离线 LLM 服务（[local_llm_engine.py](local_llm_engine.py)，运行 `Qwen3.5-4B-Q4_K_M`，可随时一键释放内存）
* `127.0.0.1:23861` — macOS 原生 MLX 歌曲推理服务（[flash_native.py](flash_native.py)，按需启动运行 ACE Music V1 Flash / Step MLX / YuE2，支持后台自动保存与离线恢复）
* `<单一局域网 IPv4>:8799`（**默认关闭**，严格拒绝绑定 `0.0.0.0` 或公网地址，需在「引擎与设置」手动开启）— 局域网伴生创作服务（[remote_control.py](remote_control.py)，手机扫码配对远程创作与试听，支持 HttpOnly Cookie + CSRF + 会话吊销与来源校验）
* **本地请求防护**：默认只监听 `127.0.0.1`；后端校验 `Host` 必须是回环地址（测试进程 `testserver` 除外）、写请求的 `Origin` 必须精确命中本机允许来源（`null` 与外部来源一律 403）、按路由上限预检 `Content-Length`；前端 HTML 附带 CSP（`script-src 'self' 'unsafe-inline'` 等）。
* **会联网的时机（透明说明）**：① 启动约 3 秒后默认请求一次 GitHub 检查新版本（可设 `SONORA_DISABLE_UPDATE_CHECK=1` 关闭）；② 仅在配置了 `GEMINI_API_KEY` 时，调用 Gemini TTS/LLM 或显式选择 Gemini 转写/识别引擎才会把文本或音频发往 Google——本地 Qwen3-ASR 识别失败时**默认不会**自动上传云端，需设置 `SONORA_ALLOW_CLOUD_ASR_FALLBACK=1` 才启用回退；③ 下载模型/引擎时访问 HuggingFace、ModelScope、hf-mirror、gh-proxy 或 GitHub Releases（`SONORA_DOWNLOAD_SOURCE=official` 可只用官方源）；④ 一键更新访问 GitHub。
* **Tauri 备用端口说明**：当 8788 被非 Sonora 进程占用时外壳会改用临时端口运行，此时受 capability 限制，标题栏拖拽/双击最大化不可用并在界面给出提示；释放 8788 后重启即可恢复。

---

## 开源协议与第三方模型声明 | License & Third-Party Weights

* **本项目源代码**：采用 [MIT License](LICENSE) 开源；
* **随安装包内置的第三方二进制**：Desktop 安装包内置独立的 **FFmpeg / FFprobe** 可执行文件（GPL-3.0-or-later），许可全文与对应源码获取方式见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)（随安装包及 GitHub Release 资产一并附带）。
* **第三方模型权重（运行期按需由用户从官方/社区仓库自行下载，不包含在本代码仓中）**：
  * **Breeze-TTS-2**（via `audio.cpp` GGUF）：推理引擎代码为 Apache-2.0，**模型权重仅限研究与非商业用途**，使用前请遵守上游模型卡条款；
  * **Stable Audio 3**（Medium / Small-SFX / Small-Music，via MLX / `audio.cpp` GGUF）：遵循 **Stability AI Community License**（年营收 \$100 万美元以下可免费商用）；
  * **ACE Music V1 Flash / ACE-Step 1.5 / Qwen3-ASR / Qwen3-ForcedAligner / Qwen3.5-4B / CosyVoice3 / HeartMuLa / SoulX-Singer / YingMusic-Singer+ / BS-RoFormer / Voice Isolator / RNNoise**：各自遵循对应上游仓库与模型卡的开源或社区许可条款（其中 ACE Music V1 Flash 等带营收门槛或署名要求），商业使用前请核对上游声明。
* **演示音频提示**：`demo_audio/` 仅供本地功能演示；如你进行二次分发，请替换为自有版权或 CC0 音频素材。

---

## 项目文档 | Documentation

* 架构、进程/端口与安全边界：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
* HTTP API 概览与错误码：[docs/API.md](docs/API.md)
* 本地模型清单与 SHA-256 校验说明：[docs/MODELS.md](docs/MODELS.md)
* 全站文案字典（术语表 / 菜单路径 / 可访问名称规范）：[docs/COPY_DICTIONARY.md](docs/COPY_DICTIONARY.md)
* 可访问性与读屏实测报告（axe 深/浅双主题、键盘走查、首次引导/Toast 实测）：[docs/A11Y_REPORT.md](docs/A11Y_REPORT.md)
* 故障排查：[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)

## 开发与测试 | Development & Tests

```bash
# 构建前端（TypeScript 类型检查 + Vite 生产打包）
cd frontend && npm install && npm run build && cd ..

# 前端单元测试（vitest：状态同步/合并、API 错误解析、存储清洗）
cd frontend && npm test && cd ..

# 运行全部后端单元测试
.venv/bin/python -m unittest discover -s tests -v

# 后端语法与 Lint 检查（ruff 已加入 requirements-dev.txt：uv pip install --python .venv/bin/python -r requirements-dev.txt）
.venv/bin/ruff check --select E4,E7,E9,F *.py scripts/build_sidecar.py
.venv/bin/python -m py_compile *.py scripts/build_sidecar.py

# Rust / Tauri 2 桌面壳编译、静态检查与测试
# 注意：Tauri 要求 externalBin 对应文件存在才能通过 cargo 校验，需先放一个占位 sidecar（真实打包前由 build_sidecar.py 覆盖）：
mkdir -p src-tauri/binaries
TRIPLE=$(rustc -vV | awk '/^host:/ {print $2}' | tr -d '\r')
EXT=""
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) EXT=".exe" ;; esac
[ "${OS:-}" = "Windows_NT" ] && EXT=".exe"
touch "src-tauri/binaries/sonora-backend-${TRIPLE}${EXT}"
cargo check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

> 前端 vitest 测试覆盖（52 个测试文件）包括纯函数（`state-sync.ts`、`api.ts`、`storage.ts`、`playback.ts`、`llm.ts`、`song-extend.ts`、`audio-shutdown.ts`、`platform.ts`、`copy.ts` 文案字典守卫）以及局域网遥控组件；后端单测位于 `tests/`（含 `test_server.py`、`test_flash_native.py`、`test_ace_native.py`、`test_remote_control.py` 等）。
>
> 可访问性/读屏自动化实测（axe-core + 真实键盘 Tab/Escape + 对比度计算，覆盖 13 个视图、首次引导与命令面板，深/浅双主题）：
>
> ```bash
> cd frontend && npm run a11y:audit                        # 深色
> cd frontend && npm run a11y:audit -- --theme light      # 浅色
> ```
>
> 结果与局限说明见 [docs/A11Y_REPORT.md](docs/A11Y_REPORT.md)。
