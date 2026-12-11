# Sonora · 声澜

一个面向创作者的 **Apple Metal 本地离线 + Gemini 云端双引擎**桌面语音与音效工作台（支持中英双语配音、零样本声音克隆、长篇剧本制作、录音改词 ADR 与本地音效生成）。

* **GitHub 仓库**：[https://github.com/muee91/sonora](https://github.com/muee91/sonora)
* **内置版本检查与一键更新**：在「引擎与设置」底部卡片可查看当前版本、自动检测 GitHub 新版本，并在 Git 克隆仓库中一键更新代码、依赖与 `/Applications/Sonora.app`。

> **Disclaimer / 免责声明**：本项目为独立开源社区作品，非 Google、BreezeBlue 或 Stability AI 官方产品。

---

## 核心功能 | Features

| 工作区 | 核心能力 | 引擎支持 |
| :--- | :--- | :--- |
| **配音台 · 快速配音 / 克隆** | 选声优快速生成、5–30 秒干声零样本克隆、文字造音（Voice Design）、4 候选盲测对比、参考音一键降噪与自动识别、可点击定位的真实波形预览 | Breeze-TTS-2 (本地 Metal) / Gemini 3.8 Flash (云端) |
| **配音台 · 长篇剧本** | 批量贴稿自动分段、多角色对戏、单段改词标脏重录、版本切换、AI 导演编排（支持一键撤销与自动调音）、母带润色与 WAV/MP3/ZIP/SRT 导出 | Breeze-TTS-2 / Gemini 3.8 Flash + FFmpeg |
| **音效工坊 (SFX)** | 输入中/英文场景描述 + 1–60s 时长直接生成 44.1kHz 立体声 WAV 拟音与环境氛围音，支持 8 组快捷预设与 Seed 复用 | Stable Audio 3 Small SFX (Apple MLX 独立引擎) |
| **录音改词 (ADR)** | 导入或现录真实录音 → 自动切句 → 听单句定位 → 像改文档一样改错字 → 自动克隆原声、匹配响度局部补录并交叉淡化无缝拼回 | Breeze-TTS-2 (免授权原声补录) / Gemini 3.8 Flash |
| **声优库** | 清晰区分 `仅限 Breeze` / `双引擎配方` / `仅限 Gemini` 边界，支持**自定义试听台词**横向对比、试听先行音色微调（Remix A/B）与一键加入剧本 | 全引擎统一管理 |
| **引擎与设置** | 统一语音引擎切换（Breeze-TTS-2 本地 Metal / Gemini 3.8 Flash 云端）、本地模型一键下载与内存释放、Whisper 本地 ASR 模型管理与云端 API Key 配置 | 单一权威控制中心 |

---

## 环境要求 | Requirements

* **推荐平台**：macOS（Apple Silicon M1/M2/M3/M4）— 可直接享受 **Breeze-TTS-2 (Metal)** 与 **Stable Audio 3 Small SFX (MLX)** 原生本地加速；
* **其他平台 / 无本地模型**：可仅通过 `GEMINI_API_KEY` 使用云端语音、官方声库与字幕对齐；
* **系统依赖**：
  * Python `>= 3.10`（主服务端轻量依赖见 [requirements.txt](requirements.txt)）
  * [`ffmpeg`](https://ffmpeg.org/)（音频转码、降噪、母带响度与 ADR 拼接）
  * [`uv`](https://docs.astral.sh/uv/)（用于隔离安装本地 MLX 音效环境，不污染主 `.venv`）

---

## 3 分钟快速启动 | Quick Start

```bash
# 1. 安装基础依赖（macOS Homebrew 示例）
brew install ffmpeg uv

# 2. 创建虚拟环境并安装主服务依赖
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt

# 3. 启动工作台（默认监听 http://127.0.0.1:8788）
.venv/bin/python server.py
```

macOS 用户也可直接双击 `Launch Studio.command` 启动，或运行下方命令打包为独立原生桌面应用 `/Applications/Sonora.app`：

```bash
uv pip install --python .venv/bin/python -r requirements-dev.txt
.venv/bin/python build_macos_app.py
```

### 首次启动引导（Day-0）

首次打开页面时，无需手动改终端配置，任选一条路线即可开用：
1. **免费离线本地路线（Apple Silicon 推荐）**：在顶部引导条或「引擎与设置」点击 **一键下载 Breeze-TTS-2 (~5.1 GB)**；需要音效时在「音效工坊」或「引擎与设置」点击 **一键下载 Stable Audio 3 Small SFX (~3.5 GB)**；
2. **零下载云端路线**：在「引擎与设置 → 当前语音引擎 / 云端配置」切换为 **Gemini 3.8 Flash** 并粘贴 `GEMINI_API_KEY`（原子写入本地 `.env`，权限 `0600`，即时生效）。

高级环境变量说明见 [.env.example](.env.example)。

---

## 服务端口与安全架构 | Architecture & Security

* `127.0.0.1:8788` — 主 FastAPI 服务 & 严格白名单静态前端（[server.py](server.py)，仅暴露前端静态文件与音频子目录，禁止访问 `.env`、源码及引擎日志）
* `127.0.0.1:17868` — 托管本地 `audio.cpp` 服务（[breeze_engine.py](breeze_engine.py)，按需启动，可随时一键卸载释放内存）
* `127.0.0.1:17869` — 独立 `uv` 隔离的 MLX 音效 Worker（[sfx_engine.py](sfx_engine.py) / [sfx_worker.py](sfx_worker.py)，仅允许向 `workspace_audio/sfx/` 写入，可随时一键卸载释放内存）
* 桌面应用日志与 PID 位于 `~/Library/Logs/Sonora.log` 与 `~/Library/Logs/Sonora.pid`。

---

## 开源协议与第三方模型声明 | License & Third-Party Weights

* **本项目源代码**：采用 [MIT License](LICENSE) 开源；
* **第三方模型权重（运行期按需由用户从官方/社区仓库自行下载，不包含在本代码仓中）**：
  * **Breeze-TTS-2**（via `audio.cpp` GGUF）：推理引擎代码为 Apache-2.0，**模型权重仅限研究与非商业用途**，使用前请遵守上游模型卡条款；
  * **Stable Audio 3 Small SFX**（via `mlx-community/stable-audio-3-small-sfx`）：遵循 **Stability AI Community License**（年营收 \$100 万美元以下可免费商用）；
  * **faster-whisper**：MIT License；
  * **RNNoise（可选降噪模型）**：BSD-3-Clause。
* **演示音频提示**：`demo_audio/` 仅供本地功能演示；如你进行二次分发，请替换为自有版权或 CC0 音频素材。

---

## 开发与测试 | Development & Tests

```bash
# 运行全部后端单元测试
.venv/bin/python -m unittest discover -s tests -v

# 后端语法与代码检查
.venv/bin/python -m py_compile server.py breeze_engine.py sfx_engine.py sfx_worker.py build_macos_app.py tests/test_server.py

# 前端 JS 语法校验
node --check app.js && node --check i18n.js
```
