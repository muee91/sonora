# 本地模型与运行时清单

> 数据来源：`audiocpp_addons.py:ADDON_MAP`、`speech_addons.py`、`breeze_engine.py`、`sfx_engine.py`、`local_llm_engine.py`、`beat_tracker.py`、`scripts/flash/native_models.json`。
> 所有 audio.cpp addon、Local LLM、Beat This! ONNX 与 Stable Audio 3 GGUF 权重均在代码中固定精确 `size_bytes` 与 `sha256`，安装时逐一校验；下文容量统一采用二进制 **MiB / GiB**（`1 MiB = 2^20 B`, `1 GiB = 2^30 B`）。模型权重本身不随仓库分发。

## 1. 共享运行时与内置本地 LLM 档位

| 组件 | 版本 / 标识 | 位置 | 校验 |
|---|---|---|---|
| audio.cpp server (`audiocpp_server`) | macOS `v0.9.9-97ec890`；Windows `v0.9.9`（Vulkan / CUDA 12.4 / CPU） | `models/breeze/bin` 或二进制搜索路径 | SHA-256（`breeze_engine.py`） |
| llama.cpp `llama-server` | `b13171` | `models/llm/bin` | SHA-256（`local_llm_engine.py`） |
| eSpeak-ng 音素库（`YingMusic-Singer+` 英文支持） | `espeakng-loader==0.2.4`（GPL-3.0-or-later 动态加载库） | 随依赖/sidecar 分发（`espeak-ng-data/phontab`） | PyPI wheel SHA-256 |
| RNNoise 语音降噪权重 | `rnnoise.rnnn` | `models/denoise/rnnoise.rnnn` | 可选内置降噪模型 |
| SFX 隔离环境（macOS MLX） | `mlx` / `mlx-audio` / `torch` / `soundfile` / `diffusers` | uv 隔离 venv | 依赖上游包 |
| macOS Native MLX 音乐引擎 | Flash / ACE-Step / YuE2 Native（`scripts/flash/native_models.json`） | `~/.local/share/sonora/flash` | HF revision + 校验 |

### 内置离线 Local LLM 多档位目录（`local_llm_engine.py`）

通过 `POST /api/local/llm/select-tier` 与 `POST /api/local/llm/install`（支持 `{"tier_id": "..."}`）切换：

| `tier_id` | 文件名 | 容量（GiB） | 说明 |
|---|---|---:|---|
| `qwen3.5-4b-q4` | `Qwen3.5-4B-Q4_K_M.gguf` | 2.55 | 经典轻量默认（向后兼容旧安装） |
| `qwen3.5-4b-ud-q4` | `Qwen3.5-4B-UD-Q4_K_XL.gguf` | 2.71 | Unsloth Dynamic 2.0 4-bit XL（8–16 GB 内存友好） |
| `qwen3.5-4b-q8` | `Qwen3.5-4B-Q8_0.gguf` | 4.17 | **推荐默认** · 4B 高质量 8-bit 量化 |
| `qwen3.5-9b-ud-q6` | `Qwen3.5-9B-UD-Q6_K_XL.gguf` | 8.16 | **9B Pro 推荐** · Dynamic 6-bit XL（建议 >=24 GB 内存） |
| `qwen3.5-9b-q8` | `Qwen3.5-9B-Q8_0.gguf` | 8.87 | 9B 统一 8-bit（建议 >=32 GB 内存） |

## 2. audio.cpp 扩展模型清单（核心 + Tier 1/2/3）

| ID | 名称 | 任务 | 文件（大小 MiB） |
|---|---|---|---|
| `cosyvoice3_vc` | CosyVoice3 原声换色 / TTS | vc | `cosyvoice3-q8_0.gguf` (2153.1) |
| `voice_isolator` | Voice Isolator 48kHz 人声降噪隔离（保留自然混响） | s2s | `voice-isolator-offline-f32.gguf` (244.4) |
| `mossformer2_se_48k` | MossFormer2 SE 48K 棚录降噪+去混响（F32, Apache-2.0） | s2s | `mossformer2-se-48k-f32.gguf` (211.0) |
| `mossformer2_sr_48k` | MossFormer2 SR 48K 语音超分修复（F16, Apache-2.0） | s2s | `mossformer2-sr-48k-f16.gguf` (209.7) |
| `fish_s2_pro` | Fish Audio S2 Pro 44.1kHz 流式配音（Q8_0, 内联表演标签） | tts | `fish-audio-s2-pro-q8_0.gguf` (6025.2) |
| `fish_s2_pro_bf16` | Fish Audio S2 Pro 44.1kHz 旗舰原精度（BF16） | tts | `fish-audio-s2-pro-bf16.gguf` (9755.4) |
| `indextts25` | IndexTTS-2.5 22.05kHz 解耦情绪 + ADR 时长控制（F16） | tts | `index-tts2_5-f16.gguf` (4336.7) |
| `voxcpm2` | VoxCPM2 48kHz 造音 / 可控克隆 / 极致克隆（BF16, Apache-2.0） | tts | `voxcpm2-bf16.gguf` (4551.2) |
| `qwen3_asr` | Qwen3-ASR 0.6B + ForcedAligner | asr | `qwen3-asr-0.6b-q8_0.gguf` (1097.9), `qwen3-forced-aligner-0.6b-q8_0.gguf` (1089.7) |
| `qwen3_asr_1_7b` | Qwen3-ASR 1.7B + 共享 Aligner | asr | `qwen3-asr-1.7b-q8_0.gguf` (2358.5), `qwen3-forced-aligner-0.6b-q8_0.gguf` (1089.7) |
| `mel_band_roformer` | Mel-Band RoFormer 2 轨人声/伴奏分离（F16, 44.1kHz） | sep | `mel-band-roformer-f16.gguf` (435.4) |
| `bs_roformer_6stem` | BS-RoFormer SW 6 轨分轨（Q8_0） | sep | `bs-roformer-sw-q8_0.gguf` (179.6) |
| `bs_roformer_6stem_f32` | BS-RoFormer SW 6 轨分轨高精版（F32） | sep | `bs-roformer-sw-f32.gguf` (666.5) |
| `ace_step` | ACE-Step 1.5 Turbo（BF16） | gen | `ace-step-1.5-turbo-bf16.gguf` (9623.0) |
| `ace_step_q8` | ACE-Step 1.5 Turbo（Q8_0） | gen | `ace-step-1.5-turbo-q8_0.gguf` (5898.9) |
| `ace_step_base_q8` | ACE-Step 1.5 Base（Q8_0，非蒸馏全 CFG 续写/重绘） | gen | `ace-step-1.5-base-q8_0.gguf` (5898.9) |
| `ace_step_xl_turbo_q8dit` | ACE-Step 1.5 XL Turbo（4B Q8 DiT + BF16 规划器） | gen | `ace-step-1.5-xl-turbo-q8dit.gguf` (10214.4) |
| `ace_step_xl_sft_q8dit` | ACE-Step 1.5 XL SFT（4B Q8 DiT + BF16 规划器） | gen | `ace-step-1.5-xl-sft-q8dit.gguf` (10214.4) |
| `ace_music` | ACE Music V1 Flash（Q8_0，`grow` 流式 640ms TTFA） | gen | `ace-music-v1-flash-q8_0.gguf` (6459.2) |
| `ace_music_f16` | ACE Music V1 Flash（F16 原精度） | gen | `ace-music-v1-flash-f16.gguf` (9824.4) |
| `ace_music_q4` | ACE Music V1 Flash（Q4_0） | gen | `ace-music-v1-flash-q4_0.gguf` (4663.2) |
| `magenta_rt2` | Magenta RT2 钢琴卷帘配器（Q8_0） | music | `magenta-rt2-small-q8_0.gguf` (1264.8) |
| `magenta_rt3` | Magenta RT3 录音实时伴奏（Q8_0） | music | `magenta-rt3-base-q8_0.gguf` (3428.1) |
| `heartmula` | HeartMuLa 3B（Q8_0） | gen | `heartmula-q8_0.gguf` (7304.9) |
| `soulx_singer_svc` | SoulX-Singer SVC 翻唱（Q8_0 + BS-RoFormer） | svc | `soulx-singer-svc-q8_0.gguf` (1520.1), `bs-roformer-ep368-q8_0.gguf` (164.5) |
| `soulx_singer_svc_f16` | SoulX-Singer SVC 翻唱高精版（F16） | svc | `soulx-singer-svc-f16.gguf` (1866.0) |
| `soulx_singer_svs` | SoulX-Singer SVS 乐谱直出演唱（F16, Apache-2.0） | gen | `soulx-singer-f16.gguf` (1465.2) |
| `rosvot` | ROSVOT 演唱音符/词边界提取（F32, Apache-2.0） | midi | `rosvot-f32.gguf` (435.3) |
| `yingmusic_singer_plus` | YingMusic-Singer+ 改词翻唱（F16 + BS-RoFormer） | gen | `yingmusic-singer-plus-f16.gguf` (1782.5), `bs-roformer-ep368-q8_0.gguf` (164.5) |
| `yingmusic_singer_plus_f32` | YingMusic-Singer+ 改词翻唱原精度（F32） | gen | `yingmusic-singer-plus-f32.gguf` (2398.6) |
| `vevo2` | Vevo2 风格翻唱与转换（F16, 24kHz） | svc | `vevo2-f16.gguf` (4788.5) |
| `seed_vc` | SeedVC 44.1kHz 高保真翻唱（F16） | svc | `seed-vc-mlx-f16.gguf` (3461.1) |
| `sheetsage2` | SheetSage2 音频转 ABC 五线谱（F32 orig） | midi | `sheetsage2-orig.gguf` (2582.8) |
| `muscriptor_large` | MuScriptor-Large 多乐器复调 MIDI 扒谱（1.366B F32） | midi | `muscriptor-large-f32.gguf` (5212.5) |
| `muscriptor_medium` | MuScriptor-Medium 多乐器复调 MIDI 扒谱（307M F32） | midi | `muscriptor-medium-f32.gguf` (1171.3) |
| `yue2` | YuE2 3B 乐谱写歌（Q8_0） | music | `yue2-3b-q8_0.gguf` (4066.7), `yue2-vae-f16.gguf` (252.9), `sidecars/` (<3 MiB) |
| `mulacover` | MuLaCover 旋律改编（Q8_0） | music | `mulacover-q8_0.gguf` (7839.6) |
| `stable_audio_medium_f16` | Stable Audio 3 Medium（F16 跨平台音频引导/重绘） | gen | `stable-audio-3-medium-f16.gguf` (5564.1) |
| `stable_audio_small_music_f16` | Stable Audio 3 Small-Music（F16） | gen | `stable-audio-3-small-music-f16.gguf` (2249.2) |
| `stable_audio_small_sfx_f16` | Stable Audio 3 Small-SFX（F16） | gen | `stable-audio-3-small-sfx-f16.gguf` (2249.2) |

### 独立 ONNX 节拍追踪模块（`beat_tracker.py`）

- **`Beat This!` ONNX（MIT, 零 PyTorch）**：通过 `/api/local/beats/install` 按需下载并校验 SHA-256：
  - `beat_this_final0.onnx`（`openmirlab/beat-this-onnx` @ `1677583e5382330c61ea206c5b84a1460f5cbe0a`，`83,164,295` B / 79.3 MiB）
  - `logmel.onnx`（`nilsbc/beat-this-onnx` @ `0d66b58ee1b3b42ec5e82334949626295f3ed82b`，`4,468,830` B / 4.3 MiB）

## 3. Breeze-TTS-2 与 Stable Audio 3

- **Breeze-TTS-2**：由 `breeze_engine.py` 管理，以 `mode="streaming"` 启动（同时兼容实时 24kHz PCM 流式与整段 WAV 合成），请求默认携带 `text_chunk_mode="tag_aware"` 与 `guidance_scale`；许可证为 BreezeBlue Research & Non-Commercial（界面标注“仅非商研究”）。
  - **Q8_0（默认）**：`breeze-tts-2-q8_0.gguf`（`5,079,668,352` B / 4.73 GiB，安装后强制校验 SHA-256）。
  - **BF16（可选旗舰）**：`breeze-tts-2-bf16.gguf`（`7,342,918,784` B / 6.84 GiB，`audio-cpp/audio.cpp-gguf` @ `b0cc520b36ebcf0434a97184224a670677379895`），可通过 `POST /api/local/breeze/variant` 切换。
  - 下载支持 `.part` + HTTP Range 断点续传；管理目录下的 `audiocpp_server` 通过 `.audiocpp_server.sha256` 标记校验完整性。
- **Stable Audio 3（Medium / Small-SFX / Small-Music）**：
  - **文本生音频（macOS Apple Silicon）**：走 MLX 隔离环境（`sfx_engine.py` 通过 `huggingface_hub` `snapshot_download` 拉取并固定仓库 revision：medium `834efd1f...`、small-music `48bf34ca...`、small-sfx `ca6c3871...`，由 HF 缓存 etag 校验）。
  - **跨平台音频引导 / 局部重绘 / 续写（macOS Metal + Windows/Linux）**：因 `mlx-audio` 转换权重不含 SAME 编码器，所有 `init_audio` / `inpaint_audio` / Continuation 与 Windows/Linux 推理均走 `audiocpp_server` GGUF；`sfx_engine.py`（`SFX_MODEL_MAP` Q8_0）与 `audiocpp_addons.py`（F16）均为全部 GGUF 权重固定精确 `gguf_sha256` 与 `gguf_size_bytes` 校验。

## 3.1 下载镜像策略

`download_mirrors.py`：`SONORA_DOWNLOAD_SOURCE=auto`（默认）在 UTC+8 / 中文 locale 下优先 ModelScope（若该仓库受支持）→ hf-mirror.com → 官方 HuggingFace；GitHub Releases 在中文环境优先 `gh-proxy.com` → 官方。设置 `SONORA_DOWNLOAD_SOURCE=official` 可只用官方源；`cn` 强制国内镜像优先。模型与二进制文件本身均有大小/哈希兜底校验。

## 4. 云端模型（可被环境变量覆盖）

- Gemini：`GEMINI_TTS_MODEL=gemini-3.8-flash-tts`、`GEMINI_TTS_LITE_MODEL=gemini-3.8-flash-lite-tts`、`GEMINI_LLM_MODEL=gemini-4-hydrogen`（另有 `gemini-4-neon` / `gemini-4-argon` / `gemini-3.5-flash-lite` 可选）。
- 第三方 OpenAI 兼容预设主机：`api.deepseek.com`、`dashscope.aliyuncs.com`、`open.bigmodel.cn`、`api.moonshot.cn`、`api.siliconflow.cn`、`openrouter.ai`（保存的密钥只会发送到这些主机或显式绑定的自定义主机）。
- 使用第三方模型前请核对各自许可证与商用条款（详见 `README.md` 末节）。
