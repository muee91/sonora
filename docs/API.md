# Sonora HTTP API 概览

- 基址：`http://127.0.0.1:8788`
- 本地服务端口分布：
  - `127.0.0.1:8788`：Sonora FastAPI 主服务（`server.py`）
  - `127.0.0.1:17868`：Breeze-TTS-2 `audiocpp_server`（`breeze_engine.py`）
  - `127.0.0.1:17869`：Stable Audio 3 MLX Worker（`sfx_engine.py`，macOS）
  - `127.0.0.1:17871`：audio.cpp 扩展模型服务（`audiocpp_addons.py`）
  - `127.0.0.1:17872`：内置 Local LLM `llama-server`（`local_llm_engine.py`）
  - `127.0.0.1:23861`：macOS Native MLX 写歌服务（`flash_native.py`）
  - `<LAN IPv4>:8799`：局域网手机伴生创作服务（`remote_control.py`，默认关闭）
- 机器可读契约：FastAPI 运行时自动提供 `/openapi.json` 与 `/docs`（本机访问）。
- 通用约定：
  - JSON 请求/响应，错误体为 `{"detail": "..."}`。状态码语义：400 业务/参数拒绝；403 非回环 Host 或非白名单 Origin（含 `Origin: null`）；404 文件/资源不存在；409 冲突（更新/迁移时引擎忙碌、状态文件缺失或损坏时清理被拒绝等）；413 请求体超过 `Content-Length` 上限（封面 9MB，视频导入 520MB，归档恢复 1GB，音频上传 300MB，其余 64MB）或读取超限；422 请求校验失败或 ffmpeg 无法解析输入；499 任务取消；500 内部错误（含更新失败已回滚/回滚失败）；501 当前引擎版本未启用该可选能力；502 上游 LLM/ASR/TTS 响应异常；503 本地引擎不可用、ffmpeg 缺失或启动超时；504 本地合成/转码超时。
  - 上游 HTTP 状态码在部分 Gemini 调用中会被透传（`http_json` 将上游 4xx/5xx 作为同码 HTTPException 抛回）；OpenAI 兼容 `/api/llm/*` 将 401/403 映射为 400、其余上游异常映射为 502。
  - 非回环 Host 头返回 403（仅进程内测试客户端 `testclient` 配合 `Host: testserver` 例外）；写请求的 `Origin` 必须精确匹配 `allowed_origins`（含 Vite 开发源 `http://127.0.0.1:5173` / `http://localhost:5173`），`Origin: null` 与其它来源一律 403。
  - 音频 URL 字段（`audio_url` / `ref_audio` 等）只能是 `/workspace_audio/...` 或 `/demo_audio/...` 白名单子目录内的文件，越界返回 403。
  - 长任务均为同步 HTTP 请求（`/api/tts/stream` 为 SSE 流式响应）；重启客户端或断网不会取消后端任务，但结果文件仍会写入工作目录。

## 端点分组（OpenAPI 实测 179 paths / 192 operations，完整契约以 `/openapi.json` 为准）

| 前缀 | 操作数 | 说明 |
|---|---|---|
| `/api/health` | 1 | 汇总版本、密钥掩码、ffmpeg/引擎/多语音引擎/本地模型/Beat This! 状态 |
| `/api/state` | 2 | GET 读取状态（含 `saved_at`）；PUT 原子落盘（可带 `saved_at` epoch ms） |
| `/api/settings/*` | 7 | `download-source`、`gemini-key`、`llm-key`（可带 `base_url` 绑定主机）、`memory-policy` 等 |
| `/api/tts/*` | 5 | `POST /api/tts` 与 `POST /api/tts/synthesize`（Breeze / CosyVoice3 / Fish S2 Pro / IndexTTS-2.5 / VoxCPM2 / Gemini）、`POST /api/tts/stream`（SSE 实时 `pcm_s16le` 流 + `-14.0 LUFS` 落盘母带）、`dialogue`、`openai` |
| `/api/voices/*` | 13 | 云端/本地声库管理、Voice Design（支持 Breeze / VoxCPM2 48kHz / Gemini）、Cast Arena、Remix、Replicate、声优包导入导出 |
| `/api/adr/*` | 5 | `import`、`patch`（支持 Breeze / Fish S2 Pro / IndexTTS-2.5 `duration_scale` / VoxCPM2 / CosyVoice3 / Gemini）、`cut`、`trim-silences`、`export-subtitles` |
| `/api/export/*` | 2 | `srt`、`master`（响度/角色 stems） |
| `/api/music/*` | 58 | 写歌、`GET /api/music/song/stream-preview`（ACE Music V1 Flash 实时 WAV 预览）、续写、对齐歌词（人声分离 + 窗口化 ForcedAligner）、分轨（Mel-Band RoFormer 2 轨 / BS-RoFormer 6 轨）、扒谱（SheetSage2 ABC + `POST /api/music/score/transcribe-midi` MuScriptor 复调 MIDI）、`POST /api/music/singing/svs`（SoulX-Singer SVS + ROSVOT）、`POST /api/music/analyze-beats`（Beat This!）、重绘、翻唱（SoulX-Singer / YingMusic / Vevo2 / SeedVC）、改词、封面、原生 Flash/Step/YuE2 与工程草稿 |
| `/api/vc/*` | 1 | 原声换声（CosyVoice3） |
| `/api/audio/*` | 4 | `denoise`、`isolate`、`isolate/upload`（支持 `voice_isolator` / `mossformer2_se_48k` / `mossformer2_sr_48k`）、`transcribe` |
| `/api/sfx/*` | 5 | `generate`（Stable Audio 3 文本 + 原生 `init_audio`/`inpaint_audio`/续写 + CJK 默认自动英译）、`accompany`、`mix`、`roll`、`cancel` |
| `/api/local/*` | 32 | breeze（含 `POST /api/local/breeze/variant`）、addons、llm（含 `POST /api/local/llm/select-tier` 与带 `tier_id` 的 `install`）、sfx、beats（`GET/POST /api/local/beats/{status,install,cancel}`）五类本地引擎管理 |
| `/api/llm/*` | 3 | `discover-local`、`models`、`test`（OpenAI 兼容，带 SSRF 与主机绑定校验） |
| `/api/storage/*` | 7 | 统计、孤儿清理、路径读取/迁移、打开/选择目录 |
| `/api/system/*` | 1 | 内存/芯片/内存档位 |
| `/api/app/*` | 2 | 检查更新（含 `is_git_repo`）、一键更新（仅源码运行且工作区干净） |
| `/api/agent/*` | 26 | 制作人 / 配音导演 / 音效 Agent 运行、工具、记忆与审批 |
| `/api/remote/*` | 6 | 局域网手机伴生创作服务配对/状态/开关（默认关闭） |
| `/api/media-assets/*` | 6 | 作品归档、恢复（上限 1GB）与回收站管理 |
| `/api/director` | 1 | 剧本 AI 导演 |
| 静态资源 | 5 | `/`、`/index.html`、`/favicon.ico`、`/assets/{file_path}`、`/covers/{file_name}`（仅托管白名单静态资源；HTML 附带 CSP） |

## 新增核心接口契约与幂等说明

- **`POST /api/tts/stream`**：返回 `text/event-stream`，依次发送 `meta`（`{sample_rate, channels: 1, engine}`，Breeze 24000 / Fish S2 Pro 44100 / VoxCPM2 48000）、若干 `chunk`（`{audio: "<base64 pcm_s16le>"}`），流结束后将累计 PCM 写入 `TAKES_DIR` 并以 `-14.0 LUFS` 母带化，最后发送 `done`（`{audio_url, duration, peak_db, lufs, engine}`）；非流式引擎自动退化为单块 SSE。
- **`GET /api/music/song/stream-preview`**：在 GGUF `ACE Music V1 Flash` 生成期间将 48kHz 立体声 `pcm_s16le` 实时缓冲包装为合法 RIFF WAV 返回，附带 `X-Sonora-Preview-Seconds` 与 `X-Sonora-Preview-Active` 响应头；无缓冲时返回 `204`。
- **`POST /api/music/song/align-lyrics`**：在已安装人声分离模型（优先级 `mel_band_roformer` > `bs_roformer_2stem` > `bs_roformer_6stem`）且引擎空闲时先缓存分离人声干声再执行 Qwen3-ASR 与 ForcedAligner；当匹配率 `< 0.65` 或置信不足时对剩余歌词分窗（`<=24s`）直接运行 ForcedAligner，响应附带 `vocals_separated` 与 `separator_model`。
- **`POST /api/sfx/generate`**：`auto_translate` 默认为 `null`（中文提示词在本地/云端 LLM 就绪时自动译为英文，显式传 `false` 可关闭）；传入 `source_audio_url` 与 `audio_input_kind`（`init_audio` | `inpaint_audio`）时校验掩码区间（`0 <= start < end`）并跨平台路由至 Stable Audio 3 GGUF，重绘区外默认执行原 PCM 余弦交叉淡化。
- **`POST /api/music/cover`**：支持 `engine` 传入 `vevo2`（附带 `style_ref_url`、`vevo2_route`、`use_prosody_code`、`source_shift_steps`）与 `seed_vc`，自动分离伴奏混音并母带化至 `-9.5 LUFS`。
- **`POST /api/music/singing/svs`**：接受 `voice_ref_url`、`lyrics` 与 `abc_score` 或 `source_audio_url`（ROSVOT 提谱），经 SoulX-Singer SVS 合成并母带化至 `-9.5 LUFS`。
- **`POST /api/music/score/transcribe-midi`**：调用 MuScriptor 输出多乐器复调 `.mid`（`SONGS_DIR`）与 `notes_json`。
- **`POST /api/music/analyze-beats`**：调用 Beat This! ONNX 返回 `{beats, downbeats, bpm, meter}`。
- 合成类接口每次调用都会新建随机文件名产物（`take_*` / `turn_*` / `song_*` / `svs_*` / `midi_*` 等），重复提交不会覆盖旧文件；失败时会回滚本次创建的临时/分段文件。
- `POST /api/settings/llm-key`：`api_key` 非空时写入 `.env`；提供非回环 `base_url` 时先经 SSRF 校验再以该主机覆盖 `OPENAI_COMPAT_API_HOSTS`（空 key 会清除两者）。
- `POST /api/storage/cleanup`：扫描 `WORK_DIR`（跳过 `.stem_cache`）与 `RUNTIME_DIR/exports_tmp`，仅软删除 `_SAFE_CLEANUP_EXTS` 扩展名、未被 `studio_state.json` 引用且超过 `min_age_sec` 的音频文件（移入 `workspace_trash` 保留 7 天）；状态文件不存在或解析失败返回 409，拒绝清理。
- `POST /api/app/update`：仅源码运行、`.git` 存在、origin 严格匹配 `https://github.com/<owner>/<repo>[.git]` 或 SSH 等价格式、非 detached HEAD、无未提交的已跟踪改动且无引擎任务运行时可用；执行 `git fetch/pull --ff-only origin <branch>` 后按变更运行 pip/npm/build，后续步骤失败会回滚代码提交并如实提示已变更的依赖或构建产物；返回 `deps_updated / frontend_rebuilt / restart_required`。
- `POST /api/local/breeze/cancel`：取消正在进行的 Breeze 合成（重置本地引擎进程），`{"ok": true, "cancelled": bool}`。
- `POST /api/music/song/export`：快速配音导出复用此接口；当 `save_to_export_dir` 为真（或全局自动保存开启）时用原子占位命名写入导出目录，否则以附件流返回。
