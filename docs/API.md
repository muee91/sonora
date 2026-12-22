# Sonora HTTP API 概览

- 基址：`http://127.0.0.1:8788`
- 机器可读契约：FastAPI 运行时自动提供 `/openapi.json` 与 `/docs`（本机访问）。
- 通用约定：
  - JSON 请求/响应，错误体为 `{"detail": "..."}`。状态码语义：400 业务/参数拒绝；403 非回环 Host 或非白名单 Origin（含 `Origin: null`）；404 文件/资源不存在；409 冲突（更新/迁移时引擎忙碌、状态文件缺失或损坏时清理被拒绝等）；413 请求体超过 `Content-Length` 上限（封面 9MB，视频导入 520MB，归档恢复 1GB，音频上传 300MB，其余 64MB）或读取超限；422 请求校验失败或 ffmpeg 无法解析输入；499 任务取消；500 内部错误（含更新失败已回滚/回滚失败）；502 上游 LLM/ASR/TTS 响应异常；503 本地引擎不可用、ffmpeg 缺失或启动超时；504 本地合成/转码超时。
  - 上游 HTTP 状态码在部分 Gemini 调用中会被透传（`http_json` 将上游 4xx/5xx 作为同码 HTTPException 抛回）；OpenAI 兼容 `/api/llm/*` 将 401/403 映射为 400、其余上游异常映射为 502。
  - 非回环 Host 头返回 403（仅进程内测试客户端 `testclient` 配合 `Host: testserver` 例外）；写请求的 `Origin` 必须精确匹配 `allowed_origins`（含 Vite 开发源 `http://127.0.0.1:5173` / `http://localhost:5173`），`Origin: null` 与其它来源一律 403。
  - 音频 URL 字段（`audio_url` / `ref_audio` 等）只能是 `/workspace_audio/...` 或 `/demo_audio/...` 白名单子目录内的文件，越界返回 403。
  - 长任务均为同步 HTTP 请求；重启客户端或断网不会取消后端任务，但结果文件仍会写入工作目录。

## 端点分组（OpenAPI 实测 166 paths / 179 operations，完整契约以 `/openapi.json` 为准）

| 前缀 | 操作数 | 说明 |
|---|---|---|
| `/api/health` | 1 | 汇总版本、密钥掩码、ffmpeg/引擎/本地模型状态 |
| `/api/state` | 2 | GET 读取状态（含 `saved_at`）；PUT 原子落盘（可带 `saved_at` epoch ms） |
| `/api/settings/*` | 7 | `download-source`、`gemini-key`、`llm-key`（可带 `base_url` 绑定主机）、`memory-policy` 等 |
| `/api/tts/*` | 3 | `synthesize`、`dialogue`（多轮，失败自动回滚已生成分段）等 |
| `/api/voices/*` | 13 | 云端声库列表/试听/删除、Voice Design、Cast Arena、Remix、Replicate |
| `/api/adr/*` | 5 | `import`、`patch`（分段经 `AdrSegment` 校验）、`cut`、`trim-silences`、`export-subtitles` |
| `/api/export/*` | 2 | `srt`、`master`（响度/角色 stems） |
| `/api/music/*` | 54 | 写歌、续写、对齐歌词、分轨、扒谱、重绘、翻唱、改词、封面、原生 Flash/Step/YuE2 与工程草稿 |
| `/api/vc/*` | 1 | 原声换声（CosyVoice3） |
| `/api/audio/*` | 2 | `denoise`、`transcribe` |
| `/api/sfx/*` | 5 | 音效 / 配乐 / Loop 生成、取消与历史 |
| `/api/local/*` | 27 | breeze、addons、llm、sfx 四类本地引擎状态/安装/取消/卸载/选择模型/试听 |
| `/api/llm/*` | 3 | `discover-local`、`models`、`test`（OpenAI 兼容，带 SSRF 与主机绑定校验） |
| `/api/storage/*` | 7 | 统计、孤儿清理、路径读取/迁移、打开/选择目录 |
| `/api/system/*` | 1 | 内存/芯片/内存档位 |
| `/api/app/*` | 2 | 检查更新（含 `is_git_repo`）、一键更新（仅源码运行且工作区干净） |
| `/api/agent/*` | 26 | 制作人 / 配音导演 / 音效 Agent 运行、工具、记忆与审批 |
| `/api/remote/*` | 6 | 局域网手机伴生创作服务配对/状态/开关（默认关闭） |
| `/api/media-assets/*` | 6 | 作品归档、恢复（上限 1GB）与回收站管理 |
| `/api/director` | 1 | 剧本 AI 导演 |
| 静态资源 | 4 | `/`、`/index.html`、`/favicon.ico`、`/assets/{file_path}`、`/covers/{file_name}`（仅托管白名单静态资源；HTML 附带 CSP） |

## 幂等与副作用说明

- 合成类接口每次调用都会新建随机文件名产物（`take_*` / `turn_*` / `song_*` 等），重复提交不会覆盖旧文件；失败时会回滚本次创建的临时/分段文件。
- `POST /api/settings/llm-key`：`api_key` 非空时写入 `.env`；提供非回环 `base_url` 时先经 SSRF 校验再以该主机覆盖 `OPENAI_COMPAT_API_HOSTS`（空 key 会清除两者）。
- `POST /api/storage/cleanup`：扫描 `WORK_DIR`（跳过 `.stem_cache`）与 `RUNTIME_DIR/exports_tmp`，仅软删除 `_SAFE_CLEANUP_EXTS` 扩展名、未被 `studio_state.json` 引用且超过 `min_age_sec` 的音频文件（移入 `workspace_trash` 保留 7 天）；状态文件不存在或解析失败返回 409，拒绝清理。
- `POST /api/app/update`：仅源码运行、`.git` 存在、origin 严格匹配 `https://github.com/<owner>/<repo>[.git]` 或 SSH 等价格式、非 detached HEAD、无未提交的已跟踪改动且无引擎任务运行时可用；执行 `git fetch/pull --ff-only origin <branch>` 后按变更运行 pip/npm/build，后续步骤失败会回滚代码提交并如实提示已变更的依赖或构建产物；返回 `deps_updated / frontend_rebuilt / restart_required`（非 Git 打包版请在「关于」页跳转 GitHub Releases 下载最新版）。
- `POST /api/music/song/align-lyrics`：使用本地 Qwen3-ASR + ForcedAligner 精修；不可用或失败时返回 `mode: "estimated"` 并附带 `fallback_reason` 与 `warning` 提示。
- `POST /api/llm/models`：Gemini 列表请求通过 `x-goog-api-key` 请求头鉴权（不在 URL query 传密钥）。
- `POST /api/local/breeze/cancel`：取消正在进行的 Breeze 合成（重置本地引擎进程），`{"ok": true, "cancelled": bool}`。
- 快速配音导出复用 `POST /api/music/song/export`（`audio_url` 指向 `/workspace_audio/takes/...`，`format` 为 `mp3`/`wav`/`flac`，建议 `save_to_export_dir: true` 写入导出目录并返回 `saved_path`）。
- `POST /api/music/song/export`：当 `save_to_export_dir` 为真（或全局自动保存开启）时用原子占位命名写入导出目录；否则以附件流返回。
