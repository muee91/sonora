<p align="center">
  <img src="assets/brand/sonora-hero-banner.png" alt="Sonora · 声澜 — 桌面端全能 AI 音频、语音与音乐工作台" width="100%" />
</p>

<p align="center">
  <img src="assets/brand/sonora-lockup-dark.svg#gh-dark-mode-only" alt="Sonora · 声澜 Logo (Dark)" height="64" />
  <img src="assets/brand/sonora-lockup-light.svg#gh-light-mode-only" alt="Sonora · 声澜 Logo (Light)" height="64" />
</p>

<p align="center">
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/muee91/sonora/releases">下载安装包 (v2.1.1)</a> ·
  <a href="docs/ARCHITECTURE.md">架构说明</a> ·
  <a href="docs/MODELS.md">模型清单</a> ·
  <a href="docs/API.md">API 文档</a> ·
  <a href="docs/TROUBLESHOOTING.md">故障排查</a> ·
  <a href="LICENSE">MIT 协议</a>
</p>

# Sonora · 声澜

**Sonora（声澜）** 是一款面向创作者的 **Windows / macOS 跨平台桌面全能 AI 音频工作台**——以**本地离线多引擎**为主、可选接入 **Gemini / Ollama / LM Studio / 国内 OpenAI 兼容 API**，在一个原生桌面应用里打通 **AI 写歌与编曲、AI 翻唱与改词纠音、双语配音与零样本克隆、原声换声、长篇剧本对戏、音效配乐与录音改词（ADR）**。

- **开箱即用**：基于 **Tauri 2 + 内置 Python Sidecar + FFmpeg**，从 [GitHub Releases](https://github.com/muee91/sonora/releases) 下载安装包即可使用，无需手动配置 Python、FFmpeg 或命令行。
- **本地优先**：所有本地模型权重按需下载、懒加载、支持一键释放内存，敏感 API Key 仅存本机 `.env`（权限 `0600`）。
- **内置版本更新**：在「引擎与设置 → 关于」可检测 GitHub 新版本；源码运行时支持一键更新（校验官方 `origin`、干净工作区且无任务运行后 `git pull --ff-only`，失败自动回滚代码）；安装包版提供直达 Releases 的下载入口。如不想启动时联网检查更新，可在 `.env` 中设置 `SONORA_DISABLE_UPDATE_CHECK=1`。

> **免责声明**：本项目为独立开源社区作品，与 Google、BreezeBlue、Stability AI、Alibaba Qwen、ACE-Step 或 ACE Music 无隶属关系。

---

## v2.1.0 核心亮点

- **对话式灵感写歌与制作人 Agent**：单窗口「灵感写歌」模式下，一句话即可聊方案、写词编曲或直接出歌；内置「音乐制作人」抽屉与「专业模式」编曲工作台无缝衔接，理解 Sonora 各模型真实能力边界，避免无效参数组合。
- **macOS 原生 MLX 歌曲推理**：在 Apple Silicon 上独立运行 **ACE Music V1 Flash / Step MLX / YuE2**，支持流式边听边写、后台自动保存与离线恢复、钢琴卷帘与 ABC 乐谱编辑、按时间点/小节重做，以及 LoRA 与会话管理。
- **统一母带响度标准**：原生与兼容生成路径统一执行响度规整（歌曲目标 `-9.5 LUFS`，配音目标 `-14.0 LUFS`），消除不同引擎间音量偏小或跳变问题。
- **全能创作闭环**：覆盖文字转语音、零样本克隆、文字造音、原声换声、长篇多角色剧本、AI 翻唱、逐句改词纠音、6 轨分轨、扒谱、48kHz 人声降噪隔离、字级 ADR 改词与 SRT/ASS 字幕导出。
- **单中心模型生命周期与手机伴生遥控**：所有本地模型统一在「引擎与设置」断点续传下载并校验 SHA-256，支持自动槽位回收与手动释放内存；可选开启局域网手机扫码伴生遥控（默认关闭）。

---

## 快速上手（3 步出片）

> 本地模型权重不随仓库或安装包分发（见 [docs/MODELS.md](docs/MODELS.md)），首次使用按需一键下载一次，之后即可完全离线运行；也可直接配置云端 API Key 使用。

### 🎵 AI 写歌
1. 打开「引擎与设置 → 引擎与模型」：
   - **Apple Silicon Mac**：推荐安装原生 **ACE Music V1 Flash**（MLX 加速、流式试听）。
   - **Windows / 通用设备**：推荐下载 **ACE Music V1 Flash · Q8（约 6.31 GB）**。
   - 若希望一句主题自动写词编曲，可同时下载内置离线 **Qwen3.5-4B（约 2.6 GB）** 或配置云端 LLM Key；如需精准滚动歌词，加装 **Qwen3-ASR 0.6B + ForcedAligner**。
2. 进入「歌曲工坊 → 灵感写歌」，输入一句主题（如“深夜听雨的温柔中文民谣”），点「发送」一起聊方案，或直接点「生成歌曲」（切至后台也可继续完成）。
3. 在右侧作品卡点击封面编辑歌名/专辑/封面，通过「导出」保存 **MP3 320k / FLAC（含封面）** 或 **WAV**。

### 🎙️ 文字转语音 / 配音
1. 下载安装包或源码启动后打开应用（源码默认 `http://127.0.0.1:8788/`）。
2. 在「引擎与设置 → 引擎与模型」下载 **Breeze-TTS-2（约 5.08 GB，仅非商研究）**，或直接填写 `GEMINI_API_KEY` 使用云端 TTS；其余模型均可跳过。
3. 切到「配音台 → 文字转语音」，输入台词并点击「生成语音」，试听后导出 **MP3 / WAV**（默认保存至 `~/Music/Sonora/Exports`）。

---

## 工作台与能力矩阵

| 工作区 | 核心能力 | 引擎支持 |
| :--- | :--- | :--- |
| **歌曲工坊**<br>写歌 / 翻唱 / 改词纠音 | 灵感 Agent 单窗口创作 & 专业编曲双模式；流式试听、钢琴卷帘与 ABC 乐谱编辑、续写延长、局部重绘（Repaint）、风格重编、按时间点/小节重做、6 轨分轨、扒谱、全屏滚动歌词与封面标签；AI 翻唱支持原词/改词、自动音域适配与人声伴奏分离；改词纠音支持逐句 ASR 对齐与局部重唱 | **ACE Music V1 Flash**（MLX / GGUF Q8·Q4）· **Step MLX / ACE-Step 1.5**（Turbo / Base / XL SFT / XL Turbo）· **YuE2** · **HeartMuLa 3B** · **SoulX-Singer** · **YingMusic-Singer+** · **BS-RoFormer SW** · **SheetSage2** |
| **配音台**<br>快速配音 / 原声换声 / 长篇剧本 | 选声优快速配音、5–30 秒干声零样本克隆、文字造音（Voice Design）与 4 候选盲测；原声换声保留原语气与节奏一键换音色；长篇剧本批量分段、多角色对戏、标脏重录、AI 导演编排（支持撤销与自动调音）、母带润色与 WAV/MP3/ZIP/SRT 导出 | **Breeze-TTS-2**（本地 Metal/GGUF，仅非商研究）· **CosyVoice3**（S2S 原声换声）· **Gemini 3.8 Flash TTS**（云端） |
| **音效与配乐**<br>拟音 / 配乐 / Loop | 中/英文描述生成 44.1kHz 立体声拟音、氛围配乐（Medium 最高 380s）与节拍精准乐器 Loop，支持 **BPM 自动算时**、无缝循环导出、快捷预设与 Seed 复用 | **Stable Audio 3**（Medium / Small-SFX / Small-Music；macOS MLX + Windows/Linux `audio.cpp v0.9.10-preview` GGUF） |
| **录音改词（ADR）** | 导入或现录人声 → **字级高亮与点字精准跳转** → 像改文档一样改错字局部补录并交叉淡化无缝拼回；支持 48kHz 棚录级人声降噪去混响，导出字级/句级 **SRT & ASS** 字幕 | **Qwen3-ASR 0.6B / 1.7B + ForcedAligner**（多语方言识别与字级对齐）· **Voice Isolator**（48kHz 人声隔离） |
| **离线 LLM & 云端接入** | 驱动歌曲灵感写词/制作人 Agent、长篇剧本 AI 导演、提示词润色与多语翻译；一键扫描本机 **Ollama / LM Studio**，内置 DeepSeek / 通义千问 / 智谱 GLM / Kimi / 硅基流动 / OpenRouter 预设、在线拉取模型与连通性测试 | **llama.cpp + Qwen3.5-4B**（内置离线免 Key）· **Ollama / LM Studio** · **Gemini / OpenAI 兼容 API** |
| **声优库 & 引擎设置** | 统一管理克隆声优、内置配方与云端声库（试听先行 Remix A/B 微调）；单中心模型下载（断点续传/校验/暂停）、按需预热与显存/内存释放；可选局域网手机扫码伴生遥控 | 全引擎统一调度与生命周期管理 |

---

## 安装与数据目录

### 下载原生安装包（推荐）

* **Windows 10 / 11 (x64)**：从 [GitHub Releases](https://github.com/muee91/sonora/releases) 下载 `Sonora_2.1.1_x64-setup.exe`（NSIS）或 `Sonora_2.1.1_x64_en-US.msi`。未签名社区预览包可能触发 SmartScreen 提示。
* **macOS (Apple Silicon M1–M4)**：下载 `Sonora_2.1.1_aarch64.dmg` 并拖入「应用程序」。
  * **首次打开提示（未公证社区预览包）**：若提示“无法验证开发者”或“已损坏”，可右键点击 `Sonora.app` 选择「打开」，或在终端执行一次：
    ```bash
    xattr -cr /Applications/Sonora.app
    ```
* **已验证范围与限制**：端到端功能已在 Apple Silicon macOS 实机验证；干净 Windows 机器的安装包冒烟与 VoiceOver 人工读屏抽查待补。原生 MLX 歌曲引擎（Flash / Step / YuE2）仅支持 macOS Apple Silicon，Windows / Linux 自动使用兼容 GGUF 引擎。

### 数据存放位置

| 内容 | 源码运行（`python server.py`） | 安装包 / Tauri 桌面版 |
| :--- | :--- | :--- |
| `.env`（API Key，权限 `0600`）与日志 | 仓库根 `.env`；stdout / `logs/sonora-backend.log` | `~/Library/Application Support/com.local.sonora/`（macOS）<br>`%LOCALAPPDATA%\com.local.sonora\`（Windows） |
| 运行期状态 `studio_state.json` | `~/Library/Application Support/Sonora/`（macOS）<br>`%LOCALAPPDATA%\Sonora\`（Windows）<br>`~/.local/share/sonora/`（Linux） | 同上（`SONORA_DATA_DIR` 指定目录） |
| 本地模型 | `~/Music/Sonora/Models/`（旧目录 `models/` 有数据时沿用） | 同左 |
| 作品与缓存 | `~/Music/Sonora/Projects/`（旧目录 `workspace_audio/` 有数据时沿用） | 同左 |
| 导出成品 | `~/Music/Sonora/Exports/` | 同左 |

> 可在「引擎与设置 → 偏好 → 存储路径」自定义，环境变量 `SONORA_MODELS_DIR` / `SONORA_WORKSPACE_DIR` / `SONORA_EXPORT_DIR` / `SONORA_RUNTIME_DIR` 优先级最高，完整说明见 [.env.example](.env.example)。

---

## 源码运行与本地打包

### 环境要求
* Python `>= 3.10`（依赖见 [requirements.txt](requirements.txt)）
* Node.js `>= 20`（推荐 Node 22，用于构建 `frontend/`）
* [`ffmpeg`](https://ffmpeg.org/)（转码、响度规整、混音与 ADR 拼接）
* [`uv`](https://docs.astral.sh/uv/)（macOS Apple Silicon 隔离安装 MLX 音效环境，不污染主 `.venv`）
* Rust + Cargo（仅构建 Tauri 2 桌面端时需要）

### 1. 快速启动本地 Web 服务

```bash
# macOS 示例（Windows 可用 winget/choco 安装 ffmpeg 与 uv）
brew install ffmpeg uv

# 构建前端产物（frontend/dist/）
cd frontend && npm install && npm run build && cd ..

# 创建虚拟环境并安装依赖
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt

# 启动工作台（默认 http://127.0.0.1:8788）
.venv/bin/python server.py
```

前端热更新开发（代理 `/api`、`/demo_audio`、`/workspace_audio` 至 `127.0.0.1:8788`）：

```bash
cd frontend && npm run dev
```

### 2. 构建 Tauri 2 原生安装包

```bash
cd frontend && npm ci && npm run build && cd ..
uv pip install --python .venv/bin/python -r requirements-dev.txt
.venv/bin/python scripts/build_sidecar.py --bundle-ffmpeg

cargo install tauri-cli --version "^2" --locked
cd src-tauri && cargo tauri build
```

调试桌面壳时可直接回退运行 `.venv` 中的源码后端：

```bash
SONORA_USE_DEV_PYTHON=1 cargo run --manifest-path src-tauri/Cargo.toml
```

> 推送语义化版本标签（如 `v2.1.1`）或在 GitHub Actions 手动触发 **Release Desktop Installers**，将自动执行测试与版本一致性门禁，并在 `windows-latest` 与 `macos-latest` 并行打包 `.exe` / `.msi` / `.dmg`、`THIRD_PARTY_NOTICES.md`、`GPL-3.0.txt` 与 `SHA256SUMS`。

---

## 架构、端口与隐私说明

* **现代桌面前端（`frontend/`）**：React 19 + TypeScript + Tailwind CSS v4 + Framer Motion + Lucide，支持深/浅双主题、`⌘K` 命令面板、可拖拽波形与区间重绘、悬浮全局播放器、可选 Web Audio 微交互音效与中英双语，编译为 `frontend/dist/` 由后端白名单路由托管。
* **Tauri 2 外壳（`src-tauri/`）**：优先探测 `127.0.0.1:8788`（被非 Sonora 进程占用时自动切换临时端口），静默托管 `sonora-backend` 并在退出时回收整个进程组。
* **本地服务端口**：
  * `127.0.0.1:8788` — 主 FastAPI 服务与静态前端（[server.py](server.py)）
  * `127.0.0.1:17868` — `audio.cpp` 主配音服务（[breeze_engine.py](breeze_engine.py)，按需启动）
  * `127.0.0.1:17869` — 音效 Worker（[sfx_engine.py](sfx_engine.py) / [sfx_worker.py](sfx_worker.py)，macOS MLX 隔离环境，Windows/Linux `audio.cpp v0.9.10-preview` GGUF）
  * `127.0.0.1:17871` — `audio.cpp v0.9.10-preview` 扩展模型单槽位服务（[audiocpp_addons.py](audiocpp_addons.py)，按需切换 20 个扩展模型）
  * `127.0.0.1:17872` — 内置离线 `llama-server`（[local_llm_engine.py](local_llm_engine.py)，`Qwen3.5-4B-Q4_K_M`）
  * `127.0.0.1:23861` — macOS 原生 MLX 歌曲服务（[flash_native.py](flash_native.py)，支持后台自动保存与离线恢复）
  * `<单一局域网 IPv4>:8799` — 手机伴生创作服务（[remote_control.py](remote_control.py)，**默认关闭**，严格拒绝绑定 `0.0.0.0` 或公网地址，使用二维码配对 + HttpOnly Cookie + CSRF + 会话吊销）
* **本地防护**：默认仅监听 `127.0.0.1`；强制校验回环 `Host`、精确匹配写请求 `Origin`（拒绝 `null` 与跨站来源）、按路由上限预检 `Content-Length`，并对 HTML 下发 CSP。
* **联网时机（透明清单）**：① 启动约 3 秒后检查一次 GitHub 新版本（可设 `SONORA_DISABLE_UPDATE_CHECK=1` 关闭）；② 仅在显式配置/选择云端模型时才把文本或音频发往对应服务——本地 Qwen3-ASR 失败默认**不会**自动上传云端（需 `SONORA_ALLOW_CLOUD_ASR_FALLBACK=1` 才会回退）；③ 下载模型或引擎时访问 HuggingFace / ModelScope / hf-mirror / gh-proxy / GitHub Releases（可设 `SONORA_DOWNLOAD_SOURCE=official` 仅用官方源）；④ 手动一键更新访问 GitHub。
* **备用端口说明**：当 `8788` 被占用回退临时端口时，受 Tauri capability 限制，标题栏拖拽/双击最大化不可用并会在界面提示；释放 `8788` 后重启即可恢复。

---

## 开源协议与第三方声明

* **本项目源代码**：采用 [MIT License](LICENSE) 开源。
* **安装包内置第三方二进制**：桌面安装包随附独立的 **FFmpeg / FFprobe**（GPL-3.0-or-later），许可全文见 [LICENSES/GPL-3.0.txt](LICENSES/GPL-3.0.txt)，源码获取与书面要约见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
* **第三方模型权重（按需自行下载，不含于本仓库）**：
  * **Breeze-TTS-2**（via `audio.cpp` GGUF）：推理引擎 Apache-2.0，**模型权重仅限研究与非商业用途**。
  * **Stable Audio 3**（Medium / Small-SFX / Small-Music）：遵循 **Stability AI Community License**（年营收 `$1M` 以下可免费商用）。
  * **ACE Music V1 Flash / ACE-Step 1.5 / Qwen3-ASR / Qwen3-ForcedAligner / Qwen3.5-4B / CosyVoice3 / HeartMuLa / YuE2 / SoulX-Singer / YingMusic-Singer+ / BS-RoFormer / Voice Isolator / RNNoise**：各自遵循上游仓库与模型卡条款（其中 ACE Music V1 Flash 含年营收 `<$500K` 与署名等社区商用条款），商用前请核对上游说明。
* **演示音频提示**：`demo_audio/` 仅供本地功能演示；二次分发时请替换为自有版权或 CC0 素材。

---

## 文档与测试

* 架构、进程/端口与安全边界：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
* HTTP API 概览与错误码：[docs/API.md](docs/API.md)
* 本地模型清单与 SHA-256 校验：[docs/MODELS.md](docs/MODELS.md)
* 原生 MLX 歌曲引擎说明：[docs/FLASH_NATIVE.md](docs/FLASH_NATIVE.md)
* 品牌视觉规范与图标资产：[docs/BRAND_GUIDELINES.md](docs/BRAND_GUIDELINES.md) · [`assets/brand/`](assets/brand/)
* 全站文案字典：[docs/COPY_DICTIONARY.md](docs/COPY_DICTIONARY.md)
* 可访问性实测报告：[docs/A11Y_REPORT.md](docs/A11Y_REPORT.md)
* 故障排查：[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)

```bash
# 前端构建与单元测试（vitest：52 个测试文件 / 270 项）
cd frontend && npm ci && npm run build && npm test -- --run && cd ..

# 后端静态检查、健康审计与单元测试（423 项）
.venv/bin/ruff check --select E4,E7,E9,F *.py scripts/build_sidecar.py scripts/audit_health.py scripts/flash/*.py
.venv/bin/python -m py_compile *.py scripts/build_sidecar.py scripts/audit_health.py scripts/flash/*.py
.venv/bin/python scripts/audit_health.py --static-only
.venv/bin/python -m pytest -q tests/

# Rust / Tauri 2 桌面壳检查与单测（4 项；需先放占位 sidecar）
mkdir -p src-tauri/binaries
TRIPLE=$(rustc -vV | awk '/^host:/ {print $2}' | tr -d '\r')
touch "src-tauri/binaries/sonora-backend-${TRIPLE}"
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml --lib

# 可访问性审计（深 / 浅双主题）
cd frontend && npm run a11y:audit
cd frontend && npm run a11y:audit -- --theme light
```
