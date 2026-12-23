import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  Ear,
  GitBranch,
  GitFork,
  KeyRound,
  Play,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { studioApi } from '../api/client'
import type {
  AssetLineageResponse,
  Clip,
  CloudSettingsStatus,
  GcReport,
  ProducerProposal,
  ProjectGraph,
  SchedulerStatus,
  Take,
} from '../api/client'
import { computeLoudnessDeltaDb } from '../audio/engine'
import {
  InlineBadge,
  InspectorSection,
  MetricPill,
  SegmentControl,
} from '../primitives/StudioPrimitives'
import type { InspectorTab } from '../state/useStudio'

const QUICK_PRODUCER_CHIPS = [
  '把人声提亮并加一段雨声铺底',
  '将主片段拆分为人声与伴奏轨',
  '统一响度并派生温暖 A/B 变体',
]

export function RightInspector({
  tab,
  onTabChange,
  project,
  selectedClip,
  proposals,
  scheduler,
  cloudSettings,
  gcReport,
  loudnessMatch,
  busy,
  onSwitchTake,
  onAuditionTake,
  onQuickFix,
  onSeparateStems,
  onDeleteClip,
  onPropose,
  onApplyProposal,
  onDismissProposal,
  onLoadEngine,
  onEvictEngine,
  onInstallEngine,
  onCancelInstall,
  onSaveCloudSettings,
  onRunGc,
}: {
  tab: InspectorTab
  onTabChange: (t: InspectorTab) => void
  project: ProjectGraph
  selectedClip: Clip | null
  proposals: ProducerProposal[]
  scheduler: SchedulerStatus | null
  cloudSettings: CloudSettingsStatus | null
  gcReport: GcReport | null
  loudnessMatch: boolean
  busy: string | null
  onSwitchTake: (clipId: string, take: Take) => void
  onAuditionTake: (take: Take) => void
  onQuickFix: (clipId: string, startS: number, endS: number, action: string) => void
  onSeparateStems: (clipId: string) => void
  onDeleteClip: (clipId: string) => void
  onPropose: (prompt: string) => void
  onApplyProposal: (proposalId: string, selectedOpIds: string[]) => void
  onDismissProposal: (proposalId: string) => void
  onLoadEngine: (engineId: string) => void
  onEvictEngine: (engineId: string) => void
  onInstallEngine: (engineId: string) => void
  onCancelInstall: (engineId: string) => void
  onSaveCloudSettings: (body: { openai_compat_api_key?: string; openai_compat_base_url?: string; openai_compat_model?: string }) => void
  onRunGc: (dryRun: boolean) => void
}) {
  const [lineage, setLineage] = useState<AssetLineageResponse | null>(null)
  const [producerPrompt, setProducerPrompt] = useState('')
  const [checkedOps, setCheckedOps] = useState<Record<string, boolean>>({})
  const [cloudOpen, setCloudOpen] = useState(false)
  const [baseUrl, setBaseUrl] = useState('')
  const [modelName, setModelName] = useState('')
  const [apiKey, setApiKey] = useState('')
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [tab])

  useEffect(() => {
    if (!cloudSettings) return
    setBaseUrl(cloudSettings.openai_compat_base_url || '')
    setModelName(cloudSettings.openai_compat_model || '')
  }, [cloudSettings])

  const activeTake = selectedClip
    ? (selectedClip.takes ?? []).find((t) => t.id === selectedClip.active_take_id) ??
      (selectedClip.takes ?? [])[(selectedClip.takes ?? []).length - 1]
    : null

  useEffect(() => {
    const aid = activeTake?.asset_id
    if (!aid) {
      setLineage(null)
      return
    }
    let alive = true
    studioApi
      .getLineage(aid)
      .then((res) => {
        if (alive) setLineage(res)
      })
      .catch(() => {
        if (alive) setLineage(null)
      })
    return () => {
      alive = false
    }
  }, [activeTake?.asset_id])

  const openProposal = proposals.find((p) => p.status === 'open') ?? null
  useEffect(() => {
    if (!openProposal) return
    const defaults: Record<string, boolean> = {}
    for (const op of openProposal.ops ?? []) defaults[op.id] = true
    setCheckedOps(defaults)
  }, [openProposal?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const usedPct =
    scheduler && scheduler.budget_mb > 0
      ? Math.min(100, Math.round((scheduler.used_mb / scheduler.budget_mb) * 100))
      : 0

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-center shrink-0">
        <SegmentControl<InspectorTab>
          value={tab}
          onChange={onTabChange}
          options={[
            { value: 'clip', label: '片段 Clip' },
            { value: 'producer', label: '制作人 Agent' },
            { value: 'compute', label: '算力 Compute' },
          ]}
        />
      </div>

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto">
        {/* ==================== TAB 1: CLIP ==================== */}
        {tab === 'clip' && (
          <>
            {!selectedClip ? (
              <div className="px-5 py-10 text-center text-[13px] text-[var(--ink-muted)]">
                在画布中点击任意片段，查看 Take 分支、听觉质检与血缘链。
              </div>
            ) : (
              <>
                <InspectorSection
                  title="选中片段"
                  action={
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => onSeparateStems(selectedClip.id)}
                        title="拆分为人声轨 + 伴奏轨"
                        className="h-6 px-2 rounded-[5px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <GitFork className="w-3 h-3" /> 分轨
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => onDeleteClip(selectedClip.id)}
                        aria-label="删除片段"
                        title="删除片段（⌘Z 可撤销）"
                        className="w-6 h-6 rounded-[5px] bg-[var(--surface-recessed)] hover:bg-[var(--status-rose-bg)] text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  }
                >
                  <div className="space-y-1.5">
                    <div className="text-[14px] font-semibold text-[var(--ink-primary)] truncate">
                      {selectedClip.name}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <MetricPill label="起点" value={`${selectedClip.start_s.toFixed(2)}s`} />
                      <MetricPill label="时长" value={`${selectedClip.duration_s.toFixed(2)}s`} />
                      <MetricPill label="版本" value={`${(selectedClip.takes ?? []).length}`} />
                    </div>
                  </div>
                </InspectorSection>

                <InspectorSection title="Take 分支（响度对齐 A/B）">
                  <div className="space-y-1.5">
                    {(selectedClip.takes ?? []).map((tk) => {
                      const active = tk.id === activeTake?.id
                      const deltaDb = loudnessMatch
                        ? computeLoudnessDeltaDb(tk.lufs, project.target_lufs ?? -14)
                        : null
                      return (
                        <div
                          key={tk.id}
                          className={`rounded-[8px] px-2.5 py-2 flex items-center justify-between gap-2 transition-colors ${
                            active
                              ? 'bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)]'
                              : 'bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onSwitchTake(selectedClip.id, tk)}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5">
                              {active && <Check className="w-3.5 h-3.5 text-[var(--signal-accent)] shrink-0" />}
                              <span className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
                                {tk.label}
                              </span>
                            </div>
                            <div className="text-[10.5px] font-mono-tabular text-[var(--ink-muted)] mt-0.5">
                              {tk.lufs != null ? `${tk.lufs.toFixed(1)} LUFS` : '—'}
                              {deltaDb != null && Math.abs(deltaDb) >= 0.3 && (
                                <span className="text-[var(--status-emerald-ink)]">
                                  {' '}({deltaDb > 0 ? `+${deltaDb}` : deltaDb}dB 匹配)
                                </span>
                              )}
                              {' · '}
                              {tk.engine_id}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => onAuditionTake(tk)}
                            aria-label={`试听 ${tk.label}`}
                            className="w-7 h-7 rounded-full bg-[var(--surface-card)] hover:bg-[var(--signal-accent)] hover:text-[#0b0c0e] flex items-center justify-center cursor-pointer shrink-0"
                          >
                            <Play className="w-3 h-3 ml-0.5" />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </InspectorSection>

                {activeTake?.audit && (
                  <InspectorSection
                    title="听觉耳检测（Acoustic Ear）"
                    action={
                      <MetricPill
                        label="评分"
                        value={`${activeTake.audit.score}/100`}
                        tone={activeTake.audit.score >= 85 ? 'emerald' : activeTake.audit.score >= 70 ? 'amber' : 'rose'}
                      />
                    }
                  >
                    <div className="grid grid-cols-2 gap-1.5 mb-2.5">
                      <MetricPill label="响度" value={`${activeTake.audit.estimated_lufs.toFixed(1)} LUFS`} />
                      <MetricPill label="峰值" value={`${activeTake.audit.peak_dbfs.toFixed(1)} dBFS`} />
                      <MetricPill label="动态" value={`${activeTake.audit.crest_factor_db.toFixed(1)} dB`} />
                      <MetricPill label="削波" value={`${activeTake.audit.clipping_samples}`} />
                    </div>
                    {(activeTake.audit.findings ?? []).length === 0 ? (
                      <div className="text-[12px] text-[var(--status-emerald-ink)]">
                        波形健康，未发现削波、直流偏置或明显响度偏差。
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {(activeTake.audit.findings ?? []).map((f, i) => (
                          <div key={i} className="rounded-[7px] bg-[var(--surface-recessed)] p-2 text-[11.5px] space-y-1.5">
                            <div className="text-[var(--ink-secondary)] leading-relaxed">{f.message}</div>
                            {f.suggested_action && (
                              <button
                                type="button"
                                disabled={Boolean(busy)}
                                onClick={() =>
                                  onQuickFix(
                                    selectedClip.id,
                                    f.start_s ?? 0,
                                    f.end_s ?? Math.max(0.5, selectedClip.duration_s),
                                    f.suggested_action!,
                                  )
                                }
                                className="h-6 px-2 rounded-[5px] bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] text-[11px] font-medium cursor-pointer"
                              >
                                一键修复 ({f.suggested_action})
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </InspectorSection>
                )}

                <InspectorSection title="资产血缘链（CAS Lineage）">
                  {!lineage || ((lineage.ancestors?.length ?? 0) === 0 && (lineage.descendants?.length ?? 0) === 0) ? (
                    <div className="text-[12px] text-[var(--ink-muted)] flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5" /> 暂无衍生记录
                    </div>
                  ) : (
                    <div className="space-y-1.5 text-[11px] font-mono-tabular">
                      {(lineage.ancestors ?? []).map((e) => (
                        <div key={e.id} className="rounded-[6px] bg-[var(--surface-recessed)] px-2.5 py-1.5 text-[var(--ink-secondary)]">
                          <span className="text-[var(--ink-muted)]">{e.parent_asset_id ? e.parent_asset_id.slice(0, 6) : 'origin'}</span>
                          {' → '}
                          <span className="text-[var(--status-amber-ink)]">{e.operation}</span>
                          {' → '}
                          <span className="text-[var(--ink-primary)]">{e.child_asset_id.slice(0, 6)}</span>
                        </div>
                      ))}
                      {(lineage.descendants ?? []).map((e) => (
                        <div key={e.id} className="rounded-[6px] bg-[var(--surface-recessed)] px-2.5 py-1.5 text-[var(--ink-secondary)]">
                          <span className="text-[var(--ink-primary)]">{e.parent_asset_id?.slice(0, 6)}</span>
                          {' → '}
                          <span className="text-[var(--status-emerald-ink)]">{e.operation}</span>
                          {' → '}
                          <span className="text-[var(--ink-muted)]">{e.child_asset_id.slice(0, 6)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </InspectorSection>
              </>
            )}
          </>
        )}

        {/* ==================== TAB 2: PRODUCER AGENT ==================== */}
        {tab === 'producer' && (
          <>
            <InspectorSection title="跨领域制作人（Audio-in-the-Loop）">
              <div className="space-y-2.5">
                <textarea
                  value={producerPrompt}
                  onChange={(e) => setProducerPrompt(e.target.value)}
                  rows={3}
                  placeholder="描述你想要的效果，制作人会先听波形再生成可勾选的时间轴 Diff..."
                  className="w-full resize-none rounded-[8px] bg-[var(--surface-recessed)] px-3 py-2 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
                />
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PRODUCER_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setProducerPrompt(chip)}
                      className="text-[11px] px-2 py-1 rounded-[6px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[var(--ink-secondary)] cursor-pointer"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => onPropose(producerPrompt)}
                    className="flex-1 h-8 rounded-[7px] bg-[var(--signal-accent)] text-[#0b0c0e] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> 生成变更预览
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => onPropose('')}
                    className="h-8 px-2.5 rounded-[7px] bg-[var(--surface-recessed)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] text-[12px] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Ear className="w-3.5 h-3.5" /> 诊断
                  </button>
                </div>
              </div>
            </InspectorSection>

            {openProposal ? (
              <InspectorSection
                title="待审阅的时间轴 Diff"
                action={
                  <MetricPill
                    label="健康分"
                    value={`${openProposal.audit_score ?? 100}`}
                    tone={(openProposal.audit_score ?? 100) >= 85 ? 'emerald' : 'amber'}
                  />
                }
              >
                <p className="text-[12px] text-[var(--ink-secondary)] leading-relaxed mb-3">
                  {openProposal.summary}
                </p>
                <div className="space-y-1.5 mb-3">
                  {(openProposal.ops ?? []).map((op) => {
                    const checked = checkedOps[op.id] ?? true
                    return (
                      <label
                        key={op.id}
                        className="flex items-start gap-2 rounded-[8px] bg-[var(--surface-recessed)] p-2.5 cursor-pointer hover:bg-[var(--surface-hover)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => setCheckedOps((prev) => ({ ...prev, [op.id]: e.target.checked }))}
                          className="mt-0.5 accent-[var(--signal-accent)]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[12.5px] font-medium text-[var(--ink-primary)]">{op.title}</div>
                          <div className="text-[11px] text-[var(--ink-muted)] mt-0.5 leading-snug">{op.reason}</div>
                        </div>
                      </label>
                    )
                  })}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      const ids = (openProposal.ops ?? []).filter((o) => checkedOps[o.id] ?? true).map((o) => o.id)
                      onApplyProposal(openProposal.id, ids)
                    }}
                    className="flex-1 h-8 rounded-[7px] bg-emerald-500 text-[#0b0c0e] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" /> 应用选中（单步可撤销）
                  </button>
                  <button
                    type="button"
                    onClick={() => onDismissProposal(openProposal.id)}
                    className="h-8 px-2.5 rounded-[7px] bg-[var(--surface-recessed)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                    aria-label="忽略建议"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </InspectorSection>
            ) : (
              <InspectorSection title="历史提案">
                {proposals.length === 0 ? (
                  <div className="text-[12px] text-[var(--ink-muted)]">
                    点击「诊断」或选择一个快捷指令，制作人会先检测实测波形再给出 Diff 预览。
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {proposals.slice(0, 6).map((p) => (
                      <div key={p.id} className="rounded-[7px] bg-[var(--surface-recessed)] px-2.5 py-2 text-[11.5px] flex items-center justify-between gap-2">
                        <span className="text-[var(--ink-secondary)] truncate">{p.summary}</span>
                        <MetricPill label="" value={p.status ?? 'open'} />
                      </div>
                    ))}
                  </div>
                )}
              </InspectorSection>
            )}
          </>
        )}

        {/* ==================== TAB 3: COMPUTE & STORAGE ==================== */}
        {tab === 'compute' && scheduler && (
          <>
            <InspectorSection title="本机算力与内存预算">
              <div className="rounded-[9px] bg-[var(--surface-recessed)] p-3 space-y-2">
                <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--ink-primary)]">
                  <Cpu className="w-4 h-4 text-[var(--signal-accent)]" />
                  <span>{scheduler.hardware.recommendation_label}</span>
                </div>
                <div className="text-[11px] font-mono-tabular text-[var(--ink-muted)]">
                  {scheduler.hardware.os_name} / {scheduler.hardware.arch} · {scheduler.hardware.gpu_hint}
                </div>
                <div className="space-y-1 pt-1">
                  <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[var(--ink-secondary)]">
                    <span>LRU 驻留槽位</span>
                    <span>
                      {scheduler.used_mb} / {scheduler.budget_mb} MB
                    </span>
                  </div>
                  <div className="h-2 rounded-[4px] bg-[var(--surface-card)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--signal-accent)] transition-[width] duration-200"
                      style={{ width: `${usedPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </InspectorSection>

            <InspectorSection title="引擎注册表（真实下载 · 自动调度）">
              <div className="space-y-1.5">
                {(scheduler.engines ?? []).map((eng) => {
                  const prog = eng.install_progress
                  const progState = prog?.state ?? ''
                  const progPercent = prog?.percent ?? 0
                  const isInstalling =
                    Boolean(prog) && ['downloading', 'installing', 'running', 'preparing'].includes(progState)
                  return (
                    <div key={eng.engine_id} className="rounded-[8px] bg-[var(--surface-recessed)] px-2.5 py-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <InlineBadge
                            dotColor={eng.loaded ? '#10b981' : eng.installed ? '#E59A38' : '#6b7280'}
                            label={eng.display_name}
                          />
                          <div className="text-[10.5px] font-mono-tabular text-[var(--ink-muted)] mt-0.5 truncate">
                            {eng.memory_mb} MB · {eng.capabilities.slice(0, 3).join(', ')}
                          </div>
                        </div>
                        {!eng.is_builtin && (
                          <div className="flex items-center gap-1 shrink-0">
                            {isInstalling ? (
                              <button
                                type="button"
                                onClick={() => onCancelInstall(eng.engine_id)}
                                className="h-6 px-2 rounded-[5px] bg-[var(--status-rose-bg)] text-[var(--status-rose-ink)] text-[11px] cursor-pointer"
                              >
                                取消
                              </button>
                            ) : !eng.installed && eng.installable ? (
                              <button
                                type="button"
                                onClick={() => onInstallEngine(eng.engine_id)}
                                className="h-6 px-2 rounded-[5px] bg-[var(--surface-card)] text-[11px] text-[var(--status-amber-ink)] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Download className="w-3 h-3" /> 安装
                              </button>
                            ) : eng.loaded ? (
                              <button
                                type="button"
                                onClick={() => onEvictEngine(eng.engine_id)}
                                className="h-6 px-2 rounded-[5px] bg-[var(--surface-card)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                              >
                                释放
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onLoadEngine(eng.engine_id)}
                                className="h-6 px-2 rounded-[5px] bg-[var(--surface-card)] text-[11px] text-[var(--status-emerald-ink)] cursor-pointer"
                              >
                                预热
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      {isInstalling && prog && (
                        <div className="space-y-1">
                          <div className="h-1.5 rounded bg-[var(--surface-card)] overflow-hidden">
                            <div className="h-full bg-[var(--signal-accent)]" style={{ width: `${Math.min(100, progPercent)}%` }} />
                          </div>
                          <div className="text-[10px] font-mono-tabular text-[var(--ink-muted)] truncate">
                            {prog.message || `${progPercent.toFixed(0)}%`}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </InspectorSection>

            <InspectorSection
              title="云端 LLM 密钥（.env 0600）"
              action={
                <button
                  type="button"
                  onClick={() => setCloudOpen((v) => !v)}
                  className="text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] inline-flex items-center gap-0.5 cursor-pointer"
                >
                  {cloudOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  {cloudSettings?.has_openai_compat_key ? '已配置' : '可选'}
                </button>
              }
            >
              {cloudOpen ? (
                <div className="space-y-2">
                  <input
                    type="url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="Base URL（如 https://api.deepseek.com）"
                    className="w-full h-8 px-2.5 rounded-[6px] bg-[var(--surface-recessed)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
                  />
                  <input
                    type="text"
                    value={modelName}
                    onChange={(e) => setModelName(e.target.value)}
                    placeholder="模型名（如 deepseek-chat）"
                    className="w-full h-8 px-2.5 rounded-[6px] bg-[var(--surface-recessed)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
                  />
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={cloudSettings?.has_openai_compat_key ? '已保存（留空保持不变）' : 'API Key'}
                    className="w-full h-8 px-2.5 rounded-[6px] bg-[var(--surface-recessed)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--signal-accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onSaveCloudSettings({
                        openai_compat_base_url: baseUrl,
                        openai_compat_model: modelName,
                        ...(apiKey.trim() ? { openai_compat_api_key: apiKey.trim() } : {}),
                      })
                      setApiKey('')
                    }}
                    className="w-full h-8 rounded-[7px] bg-[var(--surface-card)] border border-[var(--border-default)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> 保存至本机 .env
                  </button>
                </div>
              ) : (
                <div className="text-[11.5px] text-[var(--ink-muted)]">
                  默认完全离线运行；按需展开可接入 OpenAI 兼容云端模型增强制作人推理。
                </div>
              )}
            </InspectorSection>

            <InspectorSection title="CAS 引用计数垃圾回收">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRunGc(true)}
                    className="flex-1 h-8 rounded-[7px] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[12px] text-[var(--ink-primary)] inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Activity className="w-3.5 h-3.5" /> 扫描孤儿资产
                  </button>
                  <button
                    type="button"
                    onClick={() => onRunGc(false)}
                    className="h-8 px-3 rounded-[7px] bg-[var(--status-rose-bg)] text-[var(--status-rose-ink)] text-[12px] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> 软清理
                  </button>
                </div>
                {gcReport && (
                  <div className="text-[11px] font-mono-tabular text-[var(--ink-secondary)] bg-[var(--surface-recessed)] rounded-[7px] p-2">
                    扫描 {gcReport.scanned} · 引用中 {gcReport.referenced} · 孤儿 {gcReport.orphan_count} ·{' '}
                    {(gcReport.reclaimed_bytes / 1024).toFixed(1)} KB ({gcReport.dry_run ? '预览' : '已移入回收站'})
                  </div>
                )}
              </div>
            </InspectorSection>
          </>
        )}
      </div>

      <div className="h-8 px-4 border-t border-[var(--border-subtle)] flex items-center justify-between text-[10.5px] font-mono-tabular text-[var(--ink-muted)] shrink-0">
        <span>seq #{project.latest_seq ?? 0}</span>
        <span>SQLite WAL · CAS</span>
      </div>
    </div>
  )
}
