<p align="center">
  <img src="assets/brand/sonora-hero-banner.png" alt="Sonora · 声澜 — AI 原生个人音频工作室 (v3 Beta)" width="100%" />
</p>

<p align="center">
  <img src="assets/brand/sonora-lockup-dark.svg#gh-dark-mode-only" alt="Sonora · 声澜 Logo (Dark)" height="64" />
  <img src="assets/brand/sonora-lockup-light.svg#gh-light-mode-only" alt="Sonora · 声澜 Logo (Light)" height="64" />
</p>

# Sonora · 声澜（`beta` — v3 理想架构实验分支）

> 本分支是在不影响 `main` 的前提下，完全跳出旧版 10 页面与 1.3 万行单体结构约束、按第一性原理重塑的 **Sonora 3.0 Beta**。

## 相比 `main` 的核心重构

- **一个作品画布，告别 10 个割裂页面**：打开 `/` 直接进入统一工作室——在 **「灵感 Scratchpad」**（一句话出声 + 试听架）与 **「画布 Canvas」**（HiDPI 多轨非破坏式时间轴）间自由切换；拖拽波形选区即可触发重绘编曲、改词重唱、换声线、ADR 补字、音效铺底、人声隔离、拆轨分轨与 4x 过采样响度母带，每次操作派生为支持**响度对齐瞬时 A/B 切换**的 Take 分支。
- **后端 SQLite WAL + CAS 单一真相源**：彻底移除 20MB `studio_state.json` 全量同步；项目图谱、资产血缘链、跨重启线性撤销/重做与 SSE 事件流全由后端 SQLite 统一驱动；SHA-256 内容寻址媒体库（CAS）支持精确 SQL 引用计数软回收与 `.sonora` 便携工程包导入导出（亦提供旧版 `studio_state.json` 只读迁移入口）。
- **统一算力调度器 + 保留并直连全部核心本地引擎**：`server.py` 从 12,900+ 行瘦身至约 **160 行**，所有核心引擎（`breeze_engine.py`、`sfx_engine.py`、`audiocpp_addons.py`、`local_llm_engine.py`、`flash_native.py`、`audio_mastering.py`）统一注册到内存预算 LRU 调度器中，支持在右侧「算力 Compute」一键安装/预热/释放；未下载神经权重时自动回退至零显存内置 DSP，开箱即用。
- **长了耳朵的跨领域制作人（Audio-in-the-Loop）**：先用真实波形检测 LUFS、峰值、削波、直流偏置、静音空档与跨轨掩蔽，再生成可逐项勾选、并在时间轴虚线预览的 **Timeline Diff 提案**，应用后合并为单步 `⌘Z` 整体撤销检查点。
- **单一契约自动生成**：后端 Pydantic v2 Schema 通过 `scripts/gen_contract.py` 自动生成 `frontend/src/api/schema.generated.ts`，杜绝前后端手写类型漂移。

完整架构说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 本地启动与验证

```bash
# 1. 构建前端
cd frontend && npm ci && npm run build && cd ..

# 2. 准备 Python 环境（需已安装 ffmpeg）
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt pytest ruff httpx

# 3. 启动工作台（默认 http://127.0.0.1:8788）
.venv/bin/python server.py
```

### 运行测试与契约校验

```bash
# 校验 OpenAPI -> TypeScript 契约零漂移
.venv/bin/python scripts/gen_contract.py --check

# 前端单测与生产构建
cd frontend && npm test && npm run build && cd ..

# 后端静态检查与全量单测（含保留的原生引擎与 sidecar 测试）
.venv/bin/ruff check --select E4,E7,E9,F server.py sonora scripts/build_sidecar.py scripts/gen_contract.py scripts/flash/*.py
.venv/bin/python -m py_compile server.py scripts/build_sidecar.py scripts/gen_contract.py
.venv/bin/python -m pytest -q tests/
```
