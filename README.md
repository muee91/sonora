# Sonora · 声澜

一个面向创作者的 **Windows / macOS 跨平台桌面语音与音效工作台**（**本地离线引擎 + Gemini 云端双引擎**，支持中英双语配音、零样本声音克隆、长篇剧本制作、录音改词 ADR 与本地音效生成）。

* **GitHub 仓库**：[https://github.com/muee91/sonora](https://github.com/muee91/sonora)
* **开箱即用原生安装包（Tauri 2 + 内置 Python Sidecar + FFmpeg）**：前往 [GitHub Releases](https://github.com/muee91/sonora/releases) 下载 Windows（`.exe` / `.msi`）或 macOS（`.dmg`）安装包，无需手动安装 Python、FFmpeg 或配置命令行。
* **内置版本检查**：在「引擎与设置」底部卡片可查看当前版本并自动检测 GitHub 新版本；从 Git 源码运行时还支持一键更新代码与本地环境。

> **Disclaimer / 免责声明**：本项目为独立开源社区作品，非 Google、BreezeBlue 或 Stability AI 官方产品。

---

## 核心功能 | Features

| 工作区 | 核心能力 | 引擎支持 |
| :--- | :--- | :--- |
| **配音台 · 快速配音 / 克隆** | 选声优快速生成、5–30 秒干声零样本克隆、文字造音（Voice Design）、4 候选盲测对比、参考音一键降噪与自动识别、可点击定位的真实波形预览 | Breeze-TTS-2 (本地 Metal / CPU) / Gemini 3.8 Flash (云端) |
| **配音台 · 长篇剧本** | 批量贴稿自动分段、多角色对戏、单段改词标脏重录、版本切换、AI 导演编排（支持一键撤销与自动调音）、母带润色与 WAV/MP3/ZIP/SRT 导出 | Breeze-TTS-2 / Gemini 3.8 Flash + FFmpeg |
| **音效工坊 (SFX)** | 输入中/英文场景描述 + 1–60s 时长直接生成 44.1kHz 立体声 WAV 拟音与环境氛围音，支持 8 组快捷预设与 Seed 复用 | Stable Audio 3 Small SFX (macOS MLX / Windows CUDA & CPU) |
| **录音改词 (ADR)** | 导入或现录真实录音 → 自动切句 → 听单句定位 → 像改文档一样改错字 → 自动克隆原声、匹配响度局部补录并交叉淡化无缝拼回 | Breeze-TTS-2 (免授权原声补录) / Gemini 3.8 Flash |
| **声优库** | 清晰区分 `仅限 Breeze` / `双引擎配方` / `仅限 Gemini` 边界，支持**自定义试听台词**横向对比、试听先行音色微调（Remix A/B）与一键加入剧本 | 全引擎统一管理 |
| **引擎与设置** | 统一语音引擎切换（Breeze-TTS-2 本地 / Gemini 3.8 Flash 云端）、本地模型一键下载与内存释放、Whisper 本地 ASR 模型管理与云端 API Key 配置 | 单一权威控制中心 |

---

## 安装与使用 | Download Native Installers

### 方式一：直接下载原生安装包（推荐，零配置）

Sonora 桌面版采用 **Tauri 2（Windows WebView2 / macOS WKWebView）+ 打包后的独立 Python Sidecar (`sonora-backend`) + 内置 `ffmpeg`** 架构，安装包体积轻、冷启动快、关闭即彻底清理后台进程：

* **Windows 10 / 11 (x64)**：从 [Releases](https://github.com/muee91/sonora/releases) 下载 `Sonora_*_x64-setup.exe`（NSIS 安装包）或 `.msi` 双击安装，无需安装 Python 或 FFmpeg。
* **macOS (Apple Silicon M1/M2/M3/M4)**：从 [Releases](https://github.com/muee91/sonora/releases) 下载 `Sonora_*_aarch64.dmg`，拖入「应用程序」即可运行。

桌面打包版的配置文件 `.env`、本地模型 `models/`、生成音频 `workspace_audio/` 与日志均自动存放在系统应用数据目录（不会污染安装目录）：
* **Windows**：`%LOCALAPPDATA%\com.local.sonora\`
* **macOS**：`~/Library/Application Support/com.local.sonora/`

### 首次启动引导（Day-0）

首次打开应用时，无需手动改终端配置，任选一条路线即可开用：
1. **免费离线本地路线**：在顶部引导条或「引擎与设置」点击 **一键下载 Breeze-TTS-2 (~5.1 GB)**（Apple Silicon 开箱即用 Metal 加速）；需要音效时在「音效工坊」或「引擎与设置」点击 **一键下载 Stable Audio 3 Small SFX (~3.5 GB)**（macOS 自动使用 MLX，Windows 自动适配 CUDA / CPU）；
2. **零下载云端路线（全平台通用）**：在「引擎与设置 → 当前语音引擎 / 云端配置」切换为 **Gemini 3.8 Flash** 并粘贴 `GEMINI_API_KEY`（原子写入本地 `.env`，即时生效）。

高级环境变量说明见 [.env.example](.env.example)。

---

## 源码运行与本地打包 | Local Dev & Build

### 环境要求

* Python `>= 3.10`（主服务端依赖见 [requirements.txt](requirements.txt)）
* Node.js `>= 20`（推荐 Node 22，用于构建 `frontend/` 中的 React 19 + TypeScript + Tailwind v4 + Framer Motion + beUI 前端）
* [`ffmpeg`](https://ffmpeg.org/)（音频转码、降噪、母带响度与 ADR 拼接）
* [`uv`](https://docs.astral.sh/uv/)（用于隔离安装本地音效环境，不污染主 `.venv`）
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

> macOS 用户依然可使用旧版轻量 Swift 包装脚本 `build_macos_app.py` 或双击 `Launch Studio.command` 直接在本地源码目录运行。

### 自动发版（GitHub Actions）

推送语义化版本标签（如 `git tag v1.1.0 && git push origin v1.1.0`）或在 Actions 页面手动触发 **Release Desktop Installers**，CI 将自动在 `windows-latest` 与 `macos-latest` 并行构建 `frontend/dist`、打包 Sidecar 与内置 FFmpeg，并生成 Tauri 2 安装包（`.exe` / `.msi` / `.dmg`）发布到 GitHub Release。

---

## 服务端口与安全架构 | Architecture & Security

* **beUI 现代前端 (`frontend/`)**：基于 React 19 + TypeScript + Tailwind CSS v4 + Framer Motion + Lucide 的同心圆角深色工作台（支持 `⌘K` 命令面板、交互式点击定位波形、悬浮胶囊全局播放器、可选 Web Audio 微交互音效与中英双语），编译为静态 `frontend/dist/` 由后端白名单路由安全托管。
* **Tauri 2 桌面外壳 (`src-tauri/`)**：启动时自动探测 `127.0.0.1:8788`（若被非 Sonora 进程占用则自动分配空闲本地端口），无黑窗静默拉起 `sonora-backend`，健康检查就绪后平滑切换至主界面；外部链接统一由系统默认浏览器打开，窗口关闭或退出时完整清理子进程树。
* `127.0.0.1:<port>`（默认 `8788`）— 主 FastAPI 服务 & 严格白名单静态前端（[server.py](server.py)，仅暴露 `frontend/dist/` 静态产物与音频子目录，禁止访问 `.env`、源码及引擎日志）
* `127.0.0.1:17868` — 托管本地 `audio.cpp` 服务（[breeze_engine.py](breeze_engine.py)，按需启动，可随时一键卸载释放内存）
* `127.0.0.1:17869` — 独立 `uv` 隔离的音效 Worker（[sfx_engine.py](sfx_engine.py) / [sfx_worker.py](sfx_worker.py)，仅允许向 `workspace_audio/sfx/` 写入，可随时一键卸载释放内存）

---

## 开源协议与第三方模型声明 | License & Third-Party Weights

* **本项目源代码**：采用 [MIT License](LICENSE) 开源；
* **第三方模型权重（运行期按需由用户从官方/社区仓库自行下载，不包含在本代码仓中）**：
  * **Breeze-TTS-2**（via `audio.cpp` GGUF）：推理引擎代码为 Apache-2.0，**模型权重仅限研究与非商业用途**，使用前请遵守上游模型卡条款；
  * **Stable Audio 3 Small SFX**（Apple Silicon via `mlx-community/stable-audio-3-small-sfx` / Windows & Linux via Diffusers）：遵循 **Stability AI Community License**（年营收 \$100 万美元以下可免费商用）；
  * **faster-whisper**：MIT License；
  * **RNNoise（可选降噪模型）**：BSD-3-Clause。
* **演示音频提示**：`demo_audio/` 仅供本地功能演示；如你进行二次分发，请替换为自有版权或 CC0 音频素材。

---

## 开发与测试 | Development & Tests

```bash
# 构建前端（TypeScript 类型检查 + Vite 生产打包）
cd frontend && npm run build && cd ..

# 运行全部后端单元测试
.venv/bin/python -m unittest discover -s tests -v

# 后端语法与 Lint 检查
ruff check --select E4,E7,E9,F server.py breeze_engine.py sfx_engine.py sfx_worker.py build_macos_app.py build_sidecar.py tests/test_server.py
.venv/bin/python -m py_compile server.py breeze_engine.py sfx_engine.py sfx_worker.py build_macos_app.py build_sidecar.py tests/test_server.py

# Rust / Tauri 2 桌面壳编译、静态检查与测试
cargo check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```
