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

- **4 个独立心智工作台 + 统一素材库与模型中心**：打开 `/` 即可在左侧一眼看到 **写歌 / 配音 / 音效 / 音频处理 / 素材库 / 模型与设置** 六个入口；每个工作台只保留当前任务真正需要的表单、常驻可见的操作按钮与内联参数栏（如改词重唱、选段补字、换声线、响度母带规整、人声/伴奏分离），不再把不同创作心智强行揉进同一张多轨时间轴，也不再堆砌底层工程术语。
- **诚实透明的本地模型状态与一键导出**：每个工作台顶部明确提示对应本地模型是否已安装（未安装时说明为内置试听/处理模式并提供一键跳转安装），所有音频均支持响度对齐 A/B 试听与直连 `GET /api/media/{id}/download` 导出 WAV / 分轨。
- **后端 SQLite WAL + CAS 单一真相源**：彻底移除 20MB `studio_state.json` 全量同步；项目、音频资产、版本历史、跨重启撤销/重做与 SSE 事件流全由后端 SQLite 统一驱动；SHA-256 内容寻址媒体库（CAS）支持精确引用计数清理与 `.sonora` 备份导入导出（含旧版 `studio_state.json` 只读迁移）。
- **统一算力调度器 + 保留并直连全部核心本地引擎**：`server.py` 从 12,900+ 行瘦身至约 **160 行**，所有核心引擎（`breeze_engine.py`、`sfx_engine.py`、`audiocpp_addons.py`、`local_llm_engine.py`、`flash_native.py`、`audio_mastering.py`）统一注册到内存预算 LRU 调度器中，支持在「模型与设置」一键安装/取消/预热/释放/删除权重；未下载神经权重时自动回退至零显存内置 DSP，开箱即用。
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
