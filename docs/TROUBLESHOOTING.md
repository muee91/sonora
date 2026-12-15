# 故障排查（Troubleshooting）

## 启动与端口

- **8788 被占用**：Tauri 外壳会改用临时空闲端口；源码运行时请设置 `PORT=8789 python server.py` 并同步调整前端/脚本访问地址。`vite` 开发代理目标可用 `VITE_API_TARGET` 覆盖（默认 `http://127.0.0.1:8788`）。
- **`npm run dev` 后接口全部失败**：确认后端已启动且占用 8788，或在 `frontend/` 下执行 `VITE_API_TARGET=http://127.0.0.1:<PORT> npm run dev`。
- **前端提示 “Frontend build not found”**：执行 `cd frontend && npm ci && npm run build`。
- **403 `Forbidden: non-local Host header` / `cross-origin write request`**：请求的 Host/Origin 不是本机回环地址；这是防 DNS rebinding/CSRF 的保护。请通过 `http://127.0.0.1:<PORT>` 或 `http://localhost:<PORT>` 访问。

## 本地模型

- **冷启动很慢**：首次加载 2–10GB 权重需要数十秒；`/api/health` 现在不会再被启动锁阻塞，但设置页卡片会在引擎启动完成前显示未运行。
- **下载后提示 “SHA-256 校验失败”**：镜像/网络返回了损坏或被替换的文件，系统已删除坏档并重试过一次；再次失败请切换下载源（`/api/settings/download-source`）或检查代理。
- **磁盘空间**：模型默认位于 `~/Music/Sonora/Models`，作品位于 `~/Music/Sonora/Projects`；可在设置 → 存储路径中迁移（迁移会先复制并校验字节数，保留原目录作为备份）。
- **端口 17868/17869/17871/17872 被其他进程占用**：可在 `.env` 设置 `BREEZE_PORT` / `SFX_PORT` / `AUDIOCPP_ADDON_PORT` / `SONORA_LOCAL_LLM_PORT`（兼容旧名 `LOCAL_LLM_PORT`）。引擎只会终止命令行匹配自身进程名的 PID。
- **Breeze-TTS-2 下载中断**：重新点击下载会从 `.part` 断点续传（HTTP Range），无需从头再来；下载完成会自动做 SHA-256 校验，不匹配会删除并提示重试或切换下载源。
- **Tauri 桌面版 8788 被占用**：会自动改用临时端口启动，此时标题栏拖拽/双击最大化不可用（界面会提示一次）；关闭占用 8788 的进程后重启 Sonora 恢复。
- **退出后仍有残留进程**：Tauri 外壳在类 Unix 平台按进程组终止 sidecar；源码运行时按 `Ctrl+C` 等待 lifespan 清理，或手动结束 `audiocpp_server` / `llama-server` / `sfx_worker.py`。

## LLM 与 API Key

- **提示 “Private or link-local OpenAI-compatible base_url is blocked”**：目标域名解析到了内网/回环地址。代理工具（Clash fake-IP 的 `198.18.0.0/15`）已被允许；如使用其它 fake-IP 网段，请调整代理设置，或仅在可信环境设置 `ALLOW_REMOTE_LLM_BASE_URL=1`。
- **自定义提供商 401/403**：保存 Key 时请确保设置页当前填写的 Base URL 即该提供商地址（前端会把它绑定为允许接收密钥的主机）；重新保存即可。
- **连接测试失败后重定向被拒**：外发 LLM 请求不再跟随 HTTP 重定向；请直接填写最终可用的 https 基址。

## 状态与数据

- **清理孤立文件返回 409**：服务端未找到或无法解析 `studio_state.json`（应为避免误删而在状态文件缺失/损坏时 fail-closed）。先打开一次工作台生成/保存状态，或检查 `~/Library/Application Support/Sonora/studio_state.json` 是否可读。
- **设置没保存/被回滚**：状态写入本地 localStorage 并 450ms 防抖同步到服务端；同步失败会弹出警告并自动重试，关闭窗口前会用 keepalive 立即提交。若仍异常，检查 `studio_state.json` 所在目录是否可写（`~/Library/Application Support/Sonora`）。
- **孤儿音频占用磁盘**：设置 → 存储 → 清理孤立文件（仅删除未被状态引用的音频/字幕/zip，10 分钟内新文件受保护）。多轮/批量合成失败产生的中间文件现已自动回滚，不再残留。

## 测试与自检

```bash
.venv/bin/python -m unittest discover -s tests -v       # 后端单测
.venv/bin/ruff check --select E4,E7,E9,F server.py breeze_engine.py audiocpp_addons.py local_llm_engine.py sfx_engine.py sfx_worker.py paths_config.py download_mirrors.py scripts/build_macos_app.py scripts/build_sidecar.py tests/test_server.py
cd frontend && npm test && npm run build                # vitest 单测 30 例（含文案字典 5 例）+ tsc + vite build
cd frontend && npm run a11y:audit -- --theme light      # 可访问性实测（深色省略 --theme；需系统 Chrome）
# Rust 壳单测（Tauri 需要 externalBin 占位文件才能编译）：
mkdir -p src-tauri/binaries && touch "src-tauri/binaries/sonora-backend-$(rustc -vV | awk '/^host:/ {print $2}' | tr -d '\r')"
cargo test --manifest-path src-tauri/Cargo.toml --lib
```
