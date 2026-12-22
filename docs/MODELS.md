# 本地模型与运行时清单

> 数据来源：`audiocpp_addons.py:ADDON_MAP`、`breeze_engine.py`、`sfx_engine.py`、`local_llm_engine.py`。
> 所有 addon 权重文件均在代码中固定 `size_bytes` 与 `sha256`，安装时逐一校验；哈希取自 HuggingFace 仓库元数据（LFS oid）或对小文件直接计算。模型权重本身不随仓库分发。

## 1. 共享运行时

| 组件 | 版本 / 标识 | 位置 | 校验 |
|---|---|---|---|
| audio.cpp server (`audiocpp_server`) | `AUDIOCPP_VERSION`（macOS `v0.9.9`） | `models/breeze/bin` 或二进制搜索路径 | SHA-256（`breeze_engine.py`） |
| llama.cpp `llama-server` | `b13171` | `models/llm/bin` | SHA-256（`local_llm_engine.py`） |
| 内置离线 LLM 模型 | `qwen3.5-4b` / `Qwen3.5-4B-Q4_K_M.gguf`（2.74 GB） | `models/llm` | `LOCAL_LLM_MODEL_SHA256` |
| SFX 隔离环境（macOS MLX） | `mlx` / `mlx-audio` / `torch` / `soundfile` / `diffusers` | uv 隔离 venv | 依赖上游包 |

## 2. audio.cpp 扩展模型（20 个 addon）

| ID | 名称 | 任务 | 文件（大小 MB） |
|---|---|---|---|
| `cosyvoice3_vc` | CosyVoice3 原声换色 | vc | cosyvoice3-q8_0.gguf (2153.1) |
| `voice_isolator` | Voice Isolator 48kHz 降噪 | s2s | voice-isolator-offline-f32.gguf (244.4) |
| `qwen3_asr` | Qwen3-ASR 0.6B + ForcedAligner | asr | qwen3-asr-0.6b-q8_0.gguf (1097.9), qwen3-forced-aligner-0.6b-q8_0.gguf (1089.7) |
| `qwen3_asr_1_7b` | Qwen3-ASR 1.7B + 共享 Aligner | asr | qwen3-asr-1.7b-q8_0.gguf (2358.5), qwen3-forced-aligner-0.6b-q8_0.gguf (1089.7) |
| `ace_step` | ACE-Step 1.5 Turbo (bf16) | gen | ace-step-1.5-turbo-bf16.gguf (9623.0) |
| `ace_step_q8` | ACE-Step 1.5 Turbo (q8) | gen | ace-step-1.5-turbo-q8_0.gguf (5898.9) |
| `ace_step_base_q8` | ACE-Step 1.5 Base (q8) | gen | ace-step-1.5-base-q8_0.gguf（含非蒸馏全 CFG 续写/重绘） |
| `ace_step_xl_sft_q8dit` | ACE-Step 1.5 XL SFT (q8 DiT) | gen | 4B Q8 DiT + BF16 规划器（建议 24GB+ 内存） |
| `ace_step_xl_turbo_q8dit` | ACE-Step 1.5 XL Turbo (q8 DiT) | gen | 4B Q8 Turbo DiT + 规划器 |
| `magenta_rt2` | Magenta RT2 | music | 实时音乐生成扩展（以 `audiocpp_addons.py` 为准） |
| `magenta_rt3` | Magenta RT3 | music | 实时音乐生成扩展（以 `audiocpp_addons.py` 为准） |
| `heartmula` | HeartMuLa 3B | gen | heartmula-q8_0.gguf (7304.9) |
| `soulx_singer_svc` | SoulX-Singer | svc | soulx-singer-svc-q8_0.gguf (1520.1), bs-roformer-ep368-q8_0.gguf (164.5) |
| `yingmusic_singer_plus` | YingMusic-Singer+ | gen | yingmusic-singer-plus-f16.gguf (1782.5), bs-roformer-ep368-q8_0.gguf (164.5) |
| `ace_music` | ACE Music V1 Flash (q8) | gen | ace-music-v1-flash-q8_0.gguf (6459.2) |
| `ace_music_q4` | ACE Music V1 Flash (q4) | gen | ace-music-v1-flash-q4_0.gguf (4663.2) |
| `bs_roformer_6stem` | BS-RoFormer SW 6 轨分轨 | sep | bs-roformer-sw-q8_0.gguf (179.6) |
| `sheetsage2` | SheetSage2 扒谱 | midi | sheetsage2-orig.gguf (2582.8) |
| `yue2` | YuE2 3B (q8) | music | yue2-3b-q8_0.gguf (4066.7), yue2-vae-f16.gguf (252.9), sidecars/（4 个小文件，总共 <3 MB） |
| `mulacover` | MuLaCover (q8) | music | mulacover-q8_0.gguf (7839.6) |

## 3. Breeze-TTS-2 与 Stable Audio 3

- Breeze-TTS-2：`breeze-tts-2-q8_0.gguf` + `audiocpp_server`，由 `breeze_engine.py` 定位；许可证为 BreezeBlue Research & Non-Commercial（界面标注“仅非商研究”，配音台与克隆确认文案均有提示）。
  - 权重固定于 HuggingFace 提交 `dc6fecccc2b0c6bdda0a8b2f38fa61394fee0b9c`，`size = 5,079,668,352` 字节（约 5.08 GB），`SHA-256 = 0de52d61560f9f6b2dfeca79f9100f8fce0c2b17c52ec30622e23e150df1ad88`；安装完成后强制校验，不匹配即删除并报错。
  - 下载使用 `.part` 文件 + HTTP Range 断点续传（中断后保留断点，下次安装自动续传）；管理目录下的 `audiocpp_server` 通过 `.audiocpp_server.sha256` 标记在复用前校验完整性（旧安装首次复用按 TOFU 记录；外部 `BREEZE_AUDIOCPP_BIN` 仅记录警告不校验）。
- Stable Audio 3（Medium / Small-SFX / Small-Music）：macOS 走 MLX 隔离环境（`sfx_engine.py` 通过 HuggingFace `snapshot_download` 下载，仓库 revision 固定为：medium `834efd1f09288051f1b58e05de705ca298863da8`、small-music `48bf34ca57d6f5a2e37282602066210dc6ff3eac`、small-sfx `ca6c38718d27cd2b446a4661c8851f1f3d0a3870`），Windows/Linux 走 `audio.cpp` GGUF。HF 缓存由 `huggingface_hub` 管理，本项目未固定逐文件 sha256（缓存文件自带 etag 校验）。

## 3.1 下载镜像策略

`download_mirrors.py`：`SONORA_DOWNLOAD_SOURCE=auto`（默认）在 UTC+8 / 中文 locale 下优先 ModelScope（若该仓库受支持）→ hf-mirror.com → 官方 HuggingFace；GitHub Releases 在中文环境优先 `gh-proxy.com` → 官方。设置 `SONORA_DOWNLOAD_SOURCE=official` 可只用官方源；`cn` 强制国内镜像优先。模型与二进制文件本身均有大小/哈希兜底校验。

## 4. 云端模型（可被环境变量覆盖）

- Gemini：`GEMINI_TTS_MODEL=gemini-3.8-flash-tts`、`GEMINI_TTS_LITE_MODEL=gemini-3.8-flash-lite-tts`、`GEMINI_LLM_MODEL=gemini-4-hydrogen`（另有 `gemini-4-neon` / `gemini-4-argon` / `gemini-3.5-flash-lite` 可选）。
- 第三方 OpenAI 兼容预设主机：`api.deepseek.com`、`dashscope.aliyuncs.com`、`open.bigmodel.cn`、`api.moonshot.cn`、`api.siliconflow.cn`、`openrouter.ai`（保存的密钥只会发送到这些主机或显式绑定的自定义主机）。
- 使用第三方模型前请核对各自许可证与商用条款（详见 `README.md` 末节）。
