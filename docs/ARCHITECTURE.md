# Sonora 3.0 Beta 架构说明

> 本文描述 `beta` 分支重塑后的真实实现：彻底告别 1.3 万行巨石 `server.py`、20MB `studio_state.json` 全量同步与 10 个割裂模型页面，保留并直连全部核心本地音频推理引擎，打造「以作品为中心的 AI 原生个人音频工作室」。

## 1. 六大核心架构支柱

1. **产品范式（单工作台双视角）**：打开 `/` 即唯一工作台，在 **「灵感 Scratchpad」**（单窗口直觉创作 + Take 试听架）与 **「画布 Canvas」**（非破坏式 HiDPI 多轨时间轴）间无缝切换。AI 能力不再是独立页面，而是直接作用在时间轴选区 `[start_s, end_s]` 上的上下文动作（重绘编曲 / 改词重唱 / 换声线 / ADR 补字 / 音效铺底 / 人声隔离 / 拆轨分轨 / 响度规整 / 生成变体），每次生成都派生为可响度对齐瞬时 A/B 试听的 **Take 分支**。
2. **后端唯一真相源（SQLite WAL + CAS + SSE）**：
   - `sonora/projects/store.py`：SQLite (WAL) 存储 `projects / tracks / clips / takes / media_assets / lineage_edges / operations / agent_proposals / pipeline_runs / events`，支持跨应用重启的线性撤销/重做与可移植 `.sonora` 工程包。
   - `sonora/media/cas.py`：SHA-256 内容寻址音频存储、256-bin 波形峰值缓存与基于 SQL 精确引用计数的软回收 GC。
   - `sonora/events/bus.py`：持久化单调 `seq` 与 `Last-Event-ID` 断点回放的 SSE 事件总线。
3. **统一算力调度器 + 真实引擎直连**：
   - `sonora/engines/hardware.py` 与 `registry.py`：自动探测硬件内存推荐 `lite / balanced / pro` 预算，以声明式 `EngineManifest` 统一描述 11 个本地/云端引擎。
   - `sonora/engines/scheduler.py`：带活动任务租约保护（`ResourceBusyError`）的内存预算 LRU 槽位驱逐器。
   - `sonora/engines/runtime.py` 与 `dispatcher.py`：真正实例化并调度仓库保留的本地引擎（`breeze_engine.py`、`sfx_engine.py`、`audiocpp_addons.py`、`local_llm_engine.py`、`flash_native.py`、`audio_mastering.py`），支持在 UI 一键后台下载安装与进度追踪；未安装神经权重时自动回退到内置 4x 过采样软限幅 DSP 引擎。
4. **拓扑 DAG 管线引擎（`sonora/pipeline/dag.py`）**：将灵感生成、选区编辑、分轨拆轨与多轨母带混缩编排为持久化 DAG，实时向前端推送每个节点状态与耗时。
5. **长了耳朵的制作人（Audio-in-the-Loop Ear + Diff Producer）**：
   - `sonora/agent/auditor.py`：实测每条轨道活动片段的响度、峰值、削波、直流偏置、静音空档、频段比例及跨轨伴奏压人声问题。
   - `sonora/agent/producer.py`：优先结合已安装的本地 Qwen3.5-4B 或 `.env (0600)` 配置的云端 LLM（无配置时走确定性听觉规划器），输出可逐项勾选并在时间轴以虚线叠加预览的 **Timeline Diff 提案**，应用后合并为单步 `⌘Z` 可整体撤销的原子检查点。
6. **垂直领域切片 + OpenAPI 单一契约生成**：
   - `server.py` 精简至约 160 行装配入口（保留完整本地回环 Host/Origin CSRF 防护、CSP、无目录穿越静态托管与 Tauri 2 健康探针 `/api/health`、`/api/local/inference/status`）。
   - `scripts/gen_contract.py` 从 FastAPI OpenAPI 直接生成 `frontend/src/api/schema.generated.ts`，并在测试中以 `--check` 强校验零漂移。

## 2. 目录结构

```text
server.py                  # ~160 行 FastAPI 装配入口、安全中间件与静态托管
sonora/
  config.py                # 路径解析 (paths_config.py)、.env (0600) 与 SSRF/Origin 防护
  contracts/schemas.py     # 单一真相 Pydantic v2 契约
  media/{dsp,cas}.py       # 4x 过采样软限幅 (audio_mastering.py)、Ear 听觉分析、SHA-256 CAS
  events/bus.py            # SQLite 持久化 SSE 事件总线
  projects/{store,bundle}.py # SQLite WAL 项目图谱、跨重启撤销/重做、.sonora 工程包与旧版迁移
  engines/{hardware,registry,scheduler,runtime,dispatcher}.py # 统一算力调度与真实本地引擎接入
  pipeline/dag.py          # 拓扑 DAG 管线执行器
  agent/{auditor,producer}.py # 听觉耳检测与跨领域 Diff 制作人
  api/{router,runtime}.py  # /api/* 路由与运行时容器
frontend/src/              # 单一统一工作台（StudioApp + Scratchpad + TimelineCanvas + RightInspector + ⌘K）
src-tauri/                 # Tauri 2 原生桌面壳（与 /api/health 及 sidecar 完全兼容）
```
