# Sonora 3.0 Beta 架构说明

> 本文描述 `beta` 分支重塑后的真实实现：彻底告别 1.3 万行巨石 `server.py`、20MB `studio_state.json` 全量同步与 10 个割裂模型页面，保留并直连全部核心本地音频推理引擎，打造「以作品为中心的 AI 原生个人音频工作室」。

## 1. 六大核心架构支柱

1. **产品范式（4 个独立心智工作台 + 素材库与模型中心）**：打开 `/` 后左侧固定导航栏（移动端为抽屉）直达 **写歌 / 配音 / 音效 / 音频处理 / 素材库 / 模型与设置**。写歌、配音、音效和已有素材处理是四种互不干扰的工作心智，每个工作台只呈现本场景需要的参数、波形和常驻可见操作按钮（带内联意图输入栏如改词重唱、选段补字、换声线与响度母带规整），底部提供统一试听条，支持响度对齐实时 A/B 切换与一键 WAV / 分轨导出。
2. **后端唯一真相源（SQLite WAL + CAS + SSE）**：
   - `sonora/projects/store.py`：SQLite (WAL) 存储 `projects / tracks / clips / takes / media_assets / lineage_edges / operations / agent_proposals / pipeline_runs / events`，支持跨应用重启的线性撤销/重做与可移植 `.sonora` 工程包。
   - `sonora/media/cas.py`：SHA-256 内容寻址音频存储、256-bin 波形峰值缓存与基于 SQL 精确引用计数的软回收 GC；`/api/media/{id}/download` 提供带文件名安全清洗的 WAV 下载。
   - `sonora/events/bus.py`：持久化单调 `seq` 与 `Last-Event-ID` 断点回放的 SSE 事件总线。
3. **统一算力调度器 + 真实引擎直连**：
   - `sonora/engines/hardware.py` 与 `registry.py`：自动探测硬件内存推荐 `lite / balanced / pro` 预算，以声明式 `EngineManifest` 统一描述 11 个本地/云端引擎。
   - `sonora/engines/scheduler.py`：带活动任务租约保护（`ResourceBusyError`）的内存预算 LRU 槽位驱逐器。
   - `sonora/engines/runtime.py` 与 `dispatcher.py`：真正实例化并调度仓库保留的本地引擎（`breeze_engine.py`、`sfx_engine.py`、`audiocpp_addons.py`、`local_llm_engine.py`、`flash_native.py`、`audio_mastering.py`），支持写歌（BPM/纯音乐开关）、配音（语气/参考声线克隆/ADR 补字）、音效（类型标签）、音频处理（人声伴奏分离/隔离/CosyVoice3 换声线）直连；未安装神经权重时自动回退到内置 4x 过采样软限幅 DSP 引擎并在各工作台顶部坦诚提示。
4. **拓扑 DAG 管线引擎（`sonora/pipeline/dag.py`）**：将生成、选区/整段处理、分轨拆轨（返回 `stem_clip_ids` / `stem_asset_ids`）与混缩母带编排为持久化 DAG，实时向前端推送每个节点状态与耗时。
5. **长了耳朵的制作人（Audio-in-the-Loop Ear + Diff Producer）**：
   - `sonora/agent/auditor.py`：实测活动片段的响度、峰值、削波、直流偏置、静音空档、频段比例及跨轨掩蔽问题。
   - `sonora/agent/producer.py`：优先结合已安装的本地 Qwen3.5-4B 或 `.env (0600)` 配置的云端 LLM（无配置时走确定性听觉规划器），在「音频处理」的折叠助手中提供可勾选应用的原子检查点建议。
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
  api/{router,runtime}.py  # /api/* 路由（含 /media/{id}/download）与运行时容器
frontend/src/              # 4 个独立工作台 + 素材库 + 模型与设置（SidebarNav + SingleClipWorkbench + BottomPlayerBar）
src-tauri/                 # Tauri 2 原生桌面壳（与 /api/health 及 sidecar 完全兼容）
```
