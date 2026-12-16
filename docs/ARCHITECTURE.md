# Sonora 架构说明

> 本文描述代码仓实际实现（不是宣传文案）。所有端口、文件路径与锁语义均可在对应源文件中核对。

## 1. 进程与端口

| 进程 / 服务 | 默认地址 | 启动方式 | 代码 |
|---|---|---|---|
| Web 后端（FastAPI + 静态前端） | `127.0.0.1:8788`（`PORT` 可覆盖） | Tauri sidecar 或 `python server.py` | `server.py` |
| Breeze-TTS-2（audio.cpp server） | `127.0.0.1:17868` | 按需拉起，45s 健康等待 | `breeze_engine.py` |
| SFX Worker（MLX / audio.cpp GGUF） | `127.0.0.1:17869` | 按需拉起，30s 健康等待 | `sfx_engine.py` / `sfx_worker.py` |
| audio.cpp 扩展模型槽位 | `127.0.0.1:17871` | 单槽位按需切换模型，20s 健康等待 | `audiocpp_addons.py` |
| 内置离线 LLM（llama-server） | `127.0.0.1:17872` | 按需拉起，90s 健康等待 | `local_llm_engine.py` |

- 桌面壳：`src-tauri/`（Tauri 2，开发回退路径仅限 `#[cfg(debug_assertions)]`）。macOS 本地包装壳位于 `scripts/macos_shell/Main.swift` + `ShellBackendPolicy.swift`（由 `scripts/build_macos_app.py` 通过 `.new`/`.bak` 原子替换安装，以独立进程组启动后端，退出时淡出 Web Audio 并先发 TERM 再发 KILL 清理进程组；严格校验回环协议与当前监听端口）。优先使用 8788；被非 Sonora 进程占用时分配临时端口，后端始终将实际端口合入 `allowed_origins`。
- 非 Windows 平台 sidecar 以独立进程组（`process_group(0)`）启动，退出时向整个进程组发送 TERM/KILL，确保 ffmpeg/引擎子进程被回收。
- Tauri capability 的 `remote.urls` 仅授权 `127.0.0.1:8788` / `localhost:8788`；当 8788 被占用回退临时端口时窗口拖拽/双击最大化不可用，前端会弹出一次提示。
- 每个引擎管理器都有两把锁：`_lock`（状态快照 / 子进程句柄）与 `_start_lock`（冷启动生命周期）。`get_status()` 只取 `_lock`，因此引擎冷启动不会阻塞 `/api/health` 或设置页轮询。

## 2. 数据目录

- **源码运行**：数据目录为仓库根；运行期状态位于 `RUNTIME_DIR`（macOS: `~/Library/Application Support/Sonora`）。
- **安装包 / Tauri**：`SONORA_DATA_DIR` 指向应用数据目录（macOS: `~/Library/Application Support/com.local.sonora`）。
- 存储目录（模型 / 作品 / 导出）由 `paths_config.py` 解析，优先级：环境变量 > `.sonora_paths.json`（冻结版为 `paths.json`）> 默认 `~/Music/Sonora/{Models,Projects,Exports}`。默认值会保留仍含数据的旧目录（`models/`、`workspace_audio/`）。
- 持久化文件：
  - `.env`：`0600` 权限；保存 `GEMINI_API_KEY`、`OPENAI_COMPAT_API_KEY`、`OPENAI_COMPAT_API_HOSTS` 等，绝不写入 `studio_state.json`。
  - `studio_state.json`（位于 `RUNTIME_DIR`，20MB 上限，原子写入）：前端工作台状态。同目录 `studio_state.json.meta.json` 记录 `saved_at`（epoch ms），用于前端启动时按“新旧”合并本地与服务端状态。孤儿清理与服务端“已引用”统计只读取该文件（及旧版 `WORK_DIR/studio_state.json`），状态文件缺失或解析失败时清理接口返回 409（fail-closed），绝不误删在用作品。
  - `.env`：源码手动创建且权限宽于 0600 时，启动会自动收紧为 0600 并写入 warning 日志。
  - 导出文件由 `unique_export_path()` 通过 `O_CREAT|O_EXCL` 原子占位命名。

## 3. 请求安全边界

1. 默认仅监听 `127.0.0.1`（`HOST` 环境变量可覆盖，但不应在不可信网络开放）。
2. `_local_request_guard_middleware`：
   - 拒绝 Host 头非 `127.0.0.1 / localhost / ::1`（测试客户端 `testserver` 例外）的请求 → 403，防 DNS rebinding。
   - 对非 GET/HEAD/OPTIONS 且带 `Origin` 的请求，按 `scheme://host[:port]` 精确匹配允许来源（`allowed_origins` + `http://127.0.0.1:5173` / `http://localhost:5173` 开发源）；`Origin: null` 与非白名单来源一律 403，阻断跨站表单 / multipart CSRF。
   - 按路由上限预检 `Content-Length`（封面 9MB、ADR/VC 视频导入 520MB、其余 64MB），超限在 multipart 落盘前返回 413。
3. 前端 HTML 响应附带 CSP（`server.py:_UI_CSP`）、`X-Content-Type-Options: nosniff` 与 `Referrer-Policy: no-referrer`。
4. 用户上传文件均走有界读取（`_read_upload_limited` / `_stream_upload_to_file`，封面图 8MB 分块限制）；音频读取路径经 `resolve_local_audio` 白名单根目录校验。

## 4. 模型下载与完整性

- addon 权重清单位于 `audiocpp_addons.py:ADDON_MAP`，每个文件包含 `url / size_bytes / sha256`。下载完成后计算 SHA-256，不匹配则删档并换镜像重试一次；已存在文件复用前同样校验。测试可替换 `file_sha256` 模拟。
- `audiocpp_server`、`llama-server` 二进制与 `Qwen3.5-4B` 模型在安装时同样进行 SHA-256 校验（`breeze_engine.py` / `local_llm_engine.py`）。

## 5. LLM 调用与密钥作用域

- 请求方显式传入的 `api_key` 仅用于该次请求。
- 未传时使用 `.env` 中 `OPENAI_COMPAT_API_KEY`，但**只在以下情况附带**：目标是内置预设主机（`_DEFAULT_LLM_KEY_HOSTS`）或通过 `POST /api/settings/llm-key {api_key, base_url}` 显式绑定的主机（存入 `OPENAI_COMPAT_API_HOSTS`，重新保存新自定义主机时会替换旧自定义主机而非累加）。回环地址和未绑定主机永远不会收到已存密钥。
- `_validate_openai_compat_url`：仅允许 http(s)；禁止 URL 内嵌凭据；非回环目标必须 https；拒绝私网/链路本地/回环/保留 IP 字面量；对域名解析全部 A/AAAA 并拒绝指向上述地址或 DNS 解析失败的结果（fail-closed；`198.18.0.0/15` 代理 fake-IP 除外）。外发请求禁用重定向（`_NoRedirectHandler`）。

## 6. 前后端状态同步

- 前端 `App.tsx` 在 state 变化后 450ms 防抖 `PUT /api/state {state, saved_at}`；失败时 toast 提示并按指数退避重试最多 4 次；`pagehide` / `beforeunload` / `visibilitychange(hidden)` 时用 `fetch(keepalive)` 立即落盘。
- 快速配音结果卡提供「下载 MP3 / 下载 WAV」，统一走后端 `/api/music/song/export`（`save_to_export_dir=true`）写入导出目录并返回完整路径提示。
- 启动合并规则（GET `/api/state` 返回 `saved_at`）：旧版遗留恢复 > 本地 `sonora_state_saved_at` 比服务端新 1 秒以上选本地并回写 > richness 比较 > 默认服务端。

## 7. 前端构建

- React 19 + TypeScript(strict) + Vite 6 + Tailwind v4。10 个工作台视图均通过 `React.lazy` 按需加载；`vite.config.ts` 的 `manualChunks` 将 react / motion / icons / abcjs / vendor 拆分。
- 开发代理目标读取 `VITE_API_TARGET`，默认 `http://127.0.0.1:8788`。

## 8. 已知边界

- 后端不设会话令牌（依赖回环绑定 + Host/Origin 校验）；如果必须监听非回环地址，应在外层加反向代理鉴权。
- `server.py` 仍为单体文件（约 9 千行），`SongStudioView.tsx` / `SettingsView.tsx` 等视图仍超过 4 千行；后续改动请优先按领域拆分而非继续追加。
- Breeze-TTS-2 权重固定 SHA-256（`HF_MODEL_SHA256`，约 5.08 GB），下载支持 `.part` + HTTP Range 断点续传并在安装完成时强制校验；托管 `audiocpp_server` 用 `.audiocpp_server.sha256` 标记校验复用；Stable Audio 3 的三个 HF 仓库在 `SFX_MODEL_MAP` 中固定 `revision`。
- 出网清单与开关：启动版本检查（`SONORA_DISABLE_UPDATE_CHECK=1` 关闭）、云端 ASR 自动回退（默认关闭，`SONORA_ALLOW_CLOUD_ASR_FALLBACK=1` 开启）、模型下载镜像（`SONORA_DOWNLOAD_SOURCE=official` 只用官方源）。
- 存储清理（`POST /api/storage/cleanup`）同时覆盖 `WORK_DIR` 与独立的 `RUNTIME_DIR/exports_tmp`，跳过 `SONGS_DIR/.stem_cache` 内部缓存，并复用单次 `studio_state.json` 解析结果；孤儿文件移动至 `workspace_trash` 保留 7 天软删除。
- 环境变量总表见仓库根 `.env.example`。
