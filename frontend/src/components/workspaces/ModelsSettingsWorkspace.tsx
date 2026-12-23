import { useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  HardDrive,
  KeyRound,
  Trash2,
} from 'lucide-react'
import type { CloudSettingsStatus, EngineManifest, GcReport, SchedulerStatus } from '../../api/client'
import { InlineBadge, MetricPill } from '../../primitives/StudioPrimitives'

const ENGINE_GROUPS: Array<{ title: string; ids: string[] }> = [
  { title: '写歌引擎', ids: ['ace_music_flash_gguf', 'ace_music_flash_mlx', 'ace_step_1_5'] },
  { title: '配音与换声引擎', ids: ['breeze_tts_2', 'cosyvoice_3', 'qwen3_asr'] },
  { title: '音效与氛围引擎', ids: ['stable_audio_3'] },
  { title: '分轨与降噪引擎', ids: ['bs_roformer'] },
  { title: '辅助语言模型（可选）', ids: ['qwen3_5_4b', 'cloud_llm'] },
]

export function ModelsSettingsWorkspace({
  scheduler,
  cloudSettings,
  gcReport,
  busy,
  onInstallEngine,
  onCancelInstall,
  onLoadEngine,
  onEvictEngine,
  onDeleteWeights,
  onSaveCloudSettings,
  onRunGc,
}: {
  scheduler: SchedulerStatus | null
  cloudSettings: CloudSettingsStatus | null
  gcReport: GcReport | null
  busy: string | null
  onInstallEngine: (engineId: string) => void
  onCancelInstall: (engineId: string) => void
  onLoadEngine: (engineId: string) => void
  onEvictEngine: (engineId: string) => void
  onDeleteWeights: (engineId: string) => void
  onSaveCloudSettings: (body: { openai_compat_api_key?: string; openai_compat_base_url?: string; openai_compat_model?: string }) => void
  onRunGc: (dryRun: boolean) => void
}) {
  const [cloudOpen, setCloudOpen] = useState(false)
  const [baseUrl, setBaseUrl] = useState('')
  const [modelName, setModelName] = useState('')
  const [apiKey, setApiKey] = useState('')

  useEffect(() => {
    if (!cloudSettings) return
    setBaseUrl(cloudSettings.openai_compat_base_url || '')
    setModelName(cloudSettings.openai_compat_model || '')
  }, [cloudSettings])

  const enginesById = new Map<string, EngineManifest>((scheduler?.engines ?? []).map((e) => [e.engine_id, e]))
  const usedPct =
    scheduler && scheduler.budget_mb > 0
      ? Math.min(100, Math.round((scheduler.used_mb / scheduler.budget_mb) * 100))
      : 0

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-7 py-6">
      <div className="max-w-[1040px] mx-auto space-y-5">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-tight text-[var(--ink-primary)]">
            模型与设置
          </h1>
          <p className="text-[13px] text-[var(--ink-secondary)] mt-0.5">
            按需安装各工作台对应的本地模型。所有推理均在本机运行，切换任务时自动释放空闲显存与内存。
          </p>
        </div>

        {/* Hardware & Memory Summary */}
        {scheduler && (
          <div className="rounded-[14px] bg-[var(--surface-card)] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                <Cpu className="w-4 h-4 text-[var(--signal-accent)]" />
                本机算力配置 · {scheduler.hardware.recommendation_label}
              </div>
              <MetricPill
                label="运行环境"
                value={`${scheduler.hardware.os_name} / ${scheduler.hardware.arch}`}
              />
            </div>

            <div className="text-[12px] text-[var(--ink-muted)]">{scheduler.hardware.gpu_hint}</div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px] font-mono-tabular text-[var(--ink-secondary)]">
                <span>已加载模型内存占用</span>
                <span>
                  {scheduler.used_mb} / {scheduler.budget_mb} MB
                </span>
              </div>
              <div className="h-2 rounded-full bg-[var(--surface-recessed)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--signal-accent)] transition-all"
                  style={{ width: `${usedPct}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Engine Groups */}
        <div className="space-y-4">
          {ENGINE_GROUPS.map((group) => {
            const list = group.ids
              .map((id) => enginesById.get(id))
              .filter((e): e is EngineManifest => Boolean(e))
            if (list.length === 0) return null
            return (
              <div key={group.title} className="space-y-2">
                <h2 className="text-[12.5px] font-semibold text-[var(--ink-secondary)] px-0.5">
                  {group.title}
                </h2>
                <div className="grid md:grid-cols-2 gap-3">
                  {list.map((eng) => {
                    const prog = eng.install_progress
                    const progState = prog?.state ?? ''
                    const progPct = prog?.percent ?? 0
                    const isInstalling =
                      Boolean(prog) && ['downloading', 'installing', 'running', 'preparing'].includes(progState)
                    return (
                      <div
                        key={eng.engine_id}
                        className="rounded-[12px] bg-[var(--surface-card)] p-4 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <InlineBadge
                              dotColor={eng.loaded ? '#10b981' : eng.installed ? '#E59328' : '#6b7280'}
                              label={eng.display_name}
                            />
                            <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)] shrink-0">
                              {eng.loaded ? '已加载' : eng.installed ? '已安装' : eng.is_cloud ? '按需启用' : '未安装'}
                            </span>
                          </div>
                          <p className="text-[12px] leading-relaxed text-[var(--ink-secondary)]">
                            {eng.description}
                          </p>
                          <div className="flex items-center gap-2 flex-wrap text-[11px] font-mono-tabular text-[var(--ink-muted)]">
                            {eng.memory_mb > 0 && <span>约需 {Math.round(eng.memory_mb / 1024 * 10) / 10} GB 内存</span>}
                            {eng.license_note && <span>· {eng.license_note}</span>}
                          </div>
                        </div>

                        {isInstalling && prog && (
                          <div className="space-y-1">
                            <div className="h-1.5 rounded-full bg-[var(--surface-recessed)] overflow-hidden">
                              <div
                                className="h-full bg-[var(--signal-accent)] transition-all"
                                style={{ width: `${Math.min(100, progPct)}%` }}
                              />
                            </div>
                            <div className="text-[11px] font-mono-tabular text-[var(--ink-muted)] truncate">
                              {prog.message || `下载中 ${progPct.toFixed(0)}%`}
                            </div>
                          </div>
                        )}

                        {!eng.is_cloud && (
                          <div className="flex items-center justify-end gap-2 pt-1 border-t border-[var(--border-subtle)]">
                            {isInstalling ? (
                              <button
                                type="button"
                                onClick={() => onCancelInstall(eng.engine_id)}
                                className="h-7 px-3 rounded-[7px] bg-[var(--status-rose-bg)] text-[var(--status-rose-ink)] text-[12px] cursor-pointer"
                              >
                                取消安装
                              </button>
                            ) : !eng.installed && eng.installable ? (
                              <button
                                type="button"
                                onClick={() => onInstallEngine(eng.engine_id)}
                                className="h-7 px-3 rounded-[7px] bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" /> 一键安装
                              </button>
                            ) : eng.installed ? (
                              <>
                                {eng.loaded ? (
                                  <button
                                    type="button"
                                    onClick={() => onEvictEngine(eng.engine_id)}
                                    className="h-7 px-2.5 rounded-[7px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                                  >
                                    释放内存
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => onLoadEngine(eng.engine_id)}
                                    className="h-7 px-2.5 rounded-[7px] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-ink)] text-[12px] cursor-pointer"
                                  >
                                    预热加载
                                  </button>
                                )}
                                {eng.installable && (
                                  <button
                                    type="button"
                                    onClick={() => onDeleteWeights(eng.engine_id)}
                                    title="卸载并删除本地权重文件"
                                    className="w-7 h-7 rounded-[7px] bg-[var(--surface-recessed)] hover:bg-[var(--status-rose-bg)] text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            ) : (
                              <span className="text-[11px] text-[var(--ink-muted)]">仅限 Apple Silicon</span>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>

        {/* Cloud LLM Settings (Collapsed by Default) */}
        <div className="rounded-[14px] bg-[var(--surface-card)] p-4 space-y-3">
          <button
            type="button"
            onClick={() => setCloudOpen((v) => !v)}
            className="w-full flex items-center justify-between text-[13px] font-medium text-[var(--ink-primary)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[var(--ink-muted)]" />
              云端大模型接口（可选，密钥仅保存在本机 .env 0600）
            </span>
            <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-muted)]">
              {cloudSettings?.has_openai_compat_key ? '已配置' : '未配置'}
              {cloudOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </span>
          </button>

          {cloudOpen && (
            <div className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)] max-w-lg">
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="Base URL，例如 https://api.openai.com/v1"
                className="w-full h-9 rounded-[8px] bg-[var(--surface-recessed)] px-3 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
              />
              <input
                type="text"
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                placeholder="模型名，例如 gpt-4o-mini"
                className="w-full h-9 rounded-[8px] bg-[var(--surface-recessed)] px-3 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
              />
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={cloudSettings?.has_openai_compat_key ? '已配置 API Key（留空则保持不变）' : '输入 API Key'}
                className="w-full h-9 rounded-[8px] bg-[var(--surface-recessed)] px-3 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
              />
              <button
                type="button"
                onClick={() => {
                  onSaveCloudSettings({
                    openai_compat_base_url: baseUrl.trim(),
                    openai_compat_model: modelName.trim(),
                    ...(apiKey.trim() ? { openai_compat_api_key: apiKey.trim() } : {}),
                  })
                  setApiKey('')
                }}
                className="h-8 px-4 rounded-[8px] bg-[var(--signal-accent)] text-[var(--signal-accent-ink)] text-[12.5px] font-semibold cursor-pointer"
              >
                保存至本机 .env
              </button>
            </div>
          )}
        </div>

        {/* Storage & Cache Cleanup */}
        <div className="rounded-[14px] bg-[var(--surface-card)] p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ink-primary)]">
            <HardDrive className="w-4 h-4 text-[var(--ink-muted)]" />
            本地存储与音频缓存清理
          </div>
          {cloudSettings && (
            <div className="text-[11.5px] font-mono-tabular text-[var(--ink-muted)] space-y-0.5 break-all">
              <div>模型目录：{cloudSettings.models_dir || '—'}</div>
              <div>导出目录：{cloudSettings.export_dir || '—'}</div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onRunGc(true)}
              className="h-8 px-3 rounded-[8px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-primary)] cursor-pointer"
            >
              扫描未使用的音频缓存
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || !gcReport || gcReport.orphan_count === 0}
              onClick={() => onRunGc(false)}
              className="h-8 px-3 rounded-[8px] bg-[var(--status-rose-bg)] text-[var(--status-rose-ink)] text-[12px] disabled:opacity-45 cursor-pointer"
            >
              清理闲置缓存
            </button>
          </div>
          {gcReport && (
            <div className="flex items-center gap-2 flex-wrap">
              <MetricPill label="已扫描" value={`${gcReport.scanned}`} />
              <MetricPill label="引用中" value={`${gcReport.referenced}`} tone="emerald" />
              <MetricPill label="可清理" value={`${gcReport.orphan_count}`} tone={gcReport.orphan_count > 0 ? 'amber' : 'neutral'} />
              <MetricPill label="空间" value={`${(gcReport.reclaimed_bytes / 1024 / 1024).toFixed(2)} MB`} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
