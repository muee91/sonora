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
* **内置版本检查**：在「引擎与设置」底部卡片可查看当前版本并自动检测 GitHub 新版本；从 Git 源码运行时还支持一键更新代码与本地环境。

> **Disclaimer / 免责声明**：本项目为独立开源社区作品，非 Google、BreezeBlue、Stability AI、Alibaba Qwen 或 ACE-Step 官方产品。

---

## 🎬 官方宣传片 | Official Demo Video

> **《雨夜电台》全链路实录（03:46 · 1080p HD）**：全片配音、声音克隆、原声换声、长篇对白、ADR 局部改词、拟音配乐、AI 写歌与 AI 翻唱均由 **Sonora 本地离线实跑生成**。

<p align="center">
  <a href="https://github.com/muee91/sonora/releases/download/v1.3.2/sonora-promo-16x9.mp4" title="点击观看 / 下载 Sonora 官方宣传片 (1080p HD)">
    <img src="assets/brand/sonora-promo-poster.jpg" alt="Sonora 官方宣传片 — 一台电脑，从零做出《雨夜电台》全部声音" width="100%" />
  </a>
  <br />
  <sub>
    ▶ <a href="https://github.com/muee91/sonora/releases/download/v1.3.2/sonora-promo-16x9.mp4">点击观看 / 下载高清原画 MP4（1080p · 41.5 MB）</a>
  </sub>
</p>

---

## 核心工作台与能力 | Studios & Features

| 工作区 | 核心能力 | 引擎支持 |
| :--- | :--- | :--- |
| **1. 配音台（快速配音 / 原声换声 / 长篇剧本）** | 选声优快速配音、5–30 秒干声零样本克隆、文字造音（Voice Design）与 4 候选盲测；**原声换声**保留原语气/节奏一键换音色；**长篇剧本**批量分段、多角色对戏、标脏重录、AI 导演编排（支持一键撤销与自动调音）、母带润色与 WAV/MP3/ZIP/SRT 导出 | **Breeze-TTS-2** (本地 Metal/GGUF) · **CosyVoice3** (S2S 原声换声) · **Gemini 3.8 Flash TTS** (云端) |
| **2. 歌曲工坊（AI 写歌 / AI 翻唱）** | **AI 写歌**支持灵感模式与专业模式完整歌曲创作，涵盖歌曲续写、风格重塑（换风）与波形区间重绘（Repaint）；**AI 翻唱**支持原词翻唱、改词填词、自动音域适配、变调微调，以及人声/伴奏自动分离与实时重混试听 | **ACE-Step 1.5 Turbo** / **HeartMuLa 3B** · **SoulX-Singer** (原词翻唱) / **YingMusic-Singer+** (改词填词) · **BS-RoFormer** (伴奏分离) |
| **3. 音效工坊（音效 / 配乐 / 乐器 Loop）** | 中/英文场景描述直出 44.1kHz 立体声拟音、长时长氛围配乐（Medium 最高支持 380s）与节拍精准乐器素材，支持 **BPM 自动算时**、无缝循环 Loop 导出、快捷预设与 Seed 复用 | **Stable Audio 3**（Medium 380s / Small-SFX / Small-Music；macOS MLX + Windows/Linux `audio.cpp v0.9.8` GGUF） |
| **4. 录音改词（ADR）** | 导入或现录人声 → **字级高亮与点字精准跳转** → 像改文档一样改错字局部补录并交叉淡化无缝拼回；支持 48kHz 棚录级人声降噪去混响，并支持字级/句级 **SRT & ASS** 字幕导出 | **Qwen3-ASR 0.6B / 1.7B + ForcedAligner** (本地多语方言识别与字级对齐) · **Voice Isolator** (48kHz 人声隔离) |
| **5. 内置离线 LLM & 第三方接入** | 离线即可驱动歌曲灵感写词/编曲、长篇剧本 AI 导演、提示词润色与多语翻译；支持一键自动扫描本机 **Ollama / LM Studio**，以及 DeepSeek / 通义千问 / 智谱 GLM / Kimi / 硅基流动等国内 OpenAI 兼容 API 预设、在线拉取模型列表与连通性测试 | **llama.cpp + Qwen3.5-4B** (内置离线免 Key) · **Ollama / LM Studio** · **Gemini / 国内 API 预设** |
| **声优库 & 引擎与设置** | 统一管理本地克隆声优、内置配方与云端声库（自定义试听台词、试听先行 Remix A/B 微调）；单一控制中心集中管理所有本地模型的一键下载（断点续传/实时进度/暂停）、按需预热与显存/内存释放 | 全引擎统一管理与生命周期调度 |

---

## 安装与使用 | Download Native Installers

### 方式一：直接下载原生安装包（推荐，零配置）

Sonora 桌面版采用 **Tauri 2（Windows WebView2 / macOS WKWebView）+ 打包后的独立 Python Sidecar (`sonora-backend`) + 内置 `ffmpeg`** 架构，安装包体积轻、冷启动快、关闭即彻底清理后台进程：

* **Windows 10 / 11 (x64)**：从 [Releases](https://github.com/muee91/sonora/releases) 下载 `Sonora_1.3.2_x64-setup.exe`（NSIS 安装包）或 `Sonora_1.3.2_x64_en-US.msi` 双击安装，无需安装 Python 或 FFmpeg。
* **macOS (Apple Silicon M1/M2/M3/M4)**：从 [Releases](https://github.com/muee91/sonora/releases) 下载 `Sonora_1.3.2_aarch64.dmg`，拖入「应用程序」即可运行。

桌面打包版的配置文件 `.env`、本地模型 `models/`、生成音频 `workspace_audio/` 与日志均自动存放在系统应用数据目录（不会污染安装目录）：
* **Windows**：`%LOCALAPPDATA%\com.local.sonora\`
* **macOS**：`~/Library/Application Support/com.local.sonora/`

### 首次启动引导（Day-0）

首次打开应用时，无需手动改终端配置，任选或自由组合以下路线即可开用：
1. **免费全本地离线路线**：在「引擎与设置 → 语音与模型」按需一键下载 **Breeze-TTS-2**（配音与克隆）、**Stable Audio 3**（音效/配乐/Loop）、**Qwen3-ASR + ForcedAligner**（录音改词与字级对齐）、**Voice Isolator**（48kHz 人声降噪）、**CosyVoice3**（原声换声）、**ACE-Step 1.5 / HeartMuLa**（写歌）、**SoulX-Singer / YingMusic-Singer+**（AI 翻唱）以及 **Qwen3.5-4B**（内置离线写词/导演 LLM，免 API Key）。所有本地模型均为按需懒加载，并支持随时卸载释放内存。
2. **云端 / 第三方 LLM 路线**：在「引擎与设置」配置 `GEMINI_API_KEY` 使用 **Gemini 3.8 Flash TTS** 云端语音；在「偏好与高级 → AI 写词、导演与润色 LLM」可一键扫描本机 **Ollama / LM Studio**，或选择 DeepSeek / 通义千问 / 智谱 GLM / Kimi / 硅基流动预设并在线拉取模型与测试连接（API Key 安全存储于本地 `.env`）。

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
.venv/bin/python build_sidecar.py --bundle-ffmpeg

# 4. 安装 Tauri CLI v2 并打包桌面安装包（Windows 输出 .exe/.msi，macOS 输出 .dmg）
cargo install tauri-cli --version "^2" --locked
cd src-tauri && cargo tauri build
```

开发调试 Tauri 桌面壳时，也可以不先打 PyInstaller 包，直接从源码运行（Rust 会自动回退启动 `.venv` 中的 `server.py`）：

```bash
SONORA_USE_DEV_PYTHON=1 cargo run --manifest-path src-tauri/Cargo.toml
```

> macOS 用户依然可使用轻量 Swift 包装脚本 `build_macos_app.py` 打包 `/Applications/Sonora.app`，或双击 `Launch Studio.command` 直接在本地源码目录运行。

### 自动发版（GitHub Actions）

推送语义化版本标签（如 `git tag -a v1.3.1 -m "Sonora v1.3.1" && git push origin v1.3.1`）或在 Actions 页面手动触发 **Release Desktop Installers**，CI 将自动在 `windows-latest` 与 `macos-latest` 并行构建 `frontend/dist`、打包 Sidecar 与内置静态 FFmpeg，并生成 Tauri 2 安装包（`.exe` / `.msi` / `.dmg`）发布到 GitHub Release。

---

## 服务端口与安全架构 | Architecture & Security

* **beUI 现代前端 (`frontend/`)**：基于 React 19 + TypeScript + Tailwind CSS v4 + Framer Motion + Lucide 的同心圆角深色工作台（支持 `⌘K` 命令面板、可拖拽波形与区间重绘、悬浮胶囊全局播放器与增益调节、可选 Web Audio 微交互音效与中英双语），编译为静态 `frontend/dist/` 由后端白名单路由安全托管。
* **Tauri 2 桌面外壳 (`src-tauri/`)**：启动时自动探测 `127.0.0.1:8788`（若被非 Sonora 进程占用则自动分配空闲本地端口），无黑窗静默拉起 `sonora-backend`，健康检查就绪后平滑切换至主界面；外部链接统一由系统默认浏览器打开，窗口关闭或退出时完整清理子进程树。
* `127.0.0.1:<port>`（默认 `8788`）— 主 FastAPI 服务 & 严格白名单静态前端（[server.py](server.py)，仅暴露 `frontend/dist/` 静态产物与音频子目录，禁止访问 `.env`、`studio_state.json`、源码及引擎日志）
* `127.0.0.1:17868` — 托管本地 `audio.cpp` 主配音服务（[breeze_engine.py](breeze_engine.py)，按需启动，可随时一键卸载释放内存）
* `127.0.0.1:17869` — 本地音效 Worker（[sfx_engine.py](sfx_engine.py) / [sfx_worker.py](sfx_worker.py)，macOS 独立 `uv` MLX 隔离环境，Windows/Linux 自动复用 `audio.cpp v0.9.8` GGUF）
* `127.0.0.1:17871` — 独立 `audio.cpp v0.9.8` 增强模型槽位服务（[audiocpp_addons.py](audiocpp_addons.py)，单槽位按需切换 CosyVoice3 / Voice Isolator / Qwen3-ASR / ACE-Step / HeartMuLa / SoulX-Singer / YingMusic-Singer+ / BS-RoFormer，避免多模型常驻挤占内存）
* `127.0.0.1:17872` — 独立按需懒加载 `llama-server` 本地离线 LLM 服务（[local_llm_engine.py](local_llm_engine.py)，运行 `Qwen3.5-4B-Q4_K_M`，可随时一键卸载释放内存）

---

## 开源协议与第三方模型声明 | License & Third-Party Weights

* **本项目源代码**：采用 [MIT License](LICENSE) 开源；
* **第三方模型权重（运行期按需由用户从官方/社区仓库自行下载，不包含在本代码仓中）**：
  * **Breeze-TTS-2**（via `audio.cpp` GGUF）：推理引擎代码为 Apache-2.0，**模型权重仅限研究与非商业用途**，使用前请遵守上游模型卡条款；
  * **Stable Audio 3**（Medium / Small-SFX / Small-Music，via MLX / `audio.cpp` GGUF）：遵循 **Stability AI Community License**（年营收 \$100 万美元以下可免费商用）；
  * **Qwen3-ASR / Qwen3-ForcedAligner / Qwen3.5-4B / CosyVoice3 / ACE-Step 1.5 / HeartMuLa / SoulX-Singer / YingMusic-Singer+ / BS-RoFormer / Voice Isolator / RNNoise**：各自遵循对应上游仓库与模型卡的开源或社区许可条款，商业使用前请核对上游声明。
* **演示音频提示**：`demo_audio/` 仅供本地功能演示；如你进行二次分发，请替换为自有版权或 CC0 音频素材。

---

## 开发与测试 | Development & Tests

```bash
# 构建前端（TypeScript 类型检查 + Vite 生产打包）
cd frontend && npm run build && cd ..

# 运行全部后端单元测试
.venv/bin/python -m unittest discover -s tests -v

# 后端语法与 Lint 检查
ruff check --select E4,E7,E9,F server.py breeze_engine.py audiocpp_addons.py local_llm_engine.py sfx_engine.py sfx_worker.py build_macos_app.py build_sidecar.py tests/test_server.py
.venv/bin/python -m py_compile server.py breeze_engine.py audiocpp_addons.py local_llm_engine.py sfx_engine.py sfx_worker.py build_macos_app.py build_sidecar.py tests/test_server.py

# Rust / Tauri 2 桌面壳编译、静态检查与测试
cargo check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```
