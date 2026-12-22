import { useMemo, useState } from 'react'
import { COPY } from '../../lib/copy'
import { CANONICAL_MODEL_META } from '../../lib/model-meta'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  Film,
  Loader2,
  Mic2,
  Music2,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import type {
  AddonId,
  AddonsStatus,
  BreezeStatus,
  LocalLlmStatus,
  Locale,
  SfxStatus,
  StorageStats,
  SystemProfile,
} from '../../types'
import { ConcentricCard } from '../beui'

export type BundleTarget =
  | { kind: 'breeze' }
  | { kind: 'sfx'; modelId: string }
  | { kind: 'addon'; addonId: AddonId }
  | { kind: 'native_flash' }
  | { kind: 'local_llm' }

export interface SystemSetupPanelProps {
  locale: Locale
  soundEnabled?: boolean
  downloadSource?: 'auto' | 'cn' | 'official'
  onChangeDownloadSource?: (next: 'auto' | 'cn' | 'official') => void
  systemProfile: SystemProfile | null
  storageStats: StorageStats | null
  storageBusy: boolean
  bundleInstalling: boolean
  breezeStatus: BreezeStatus | null
  sfxStatus: SfxStatus | null
  addonsStatus: AddonsStatus | null
  localLlmStatus: LocalLlmStatus | null
  nativeFlashSupported?: boolean
  nativeFlashInstalled?: boolean
  nativeFlashDownloading?: boolean
  nativeFlashSizeGb?: number
  /** False when backend health is offline or model statuses have not been fetched yet. */
  statusAvailable?: boolean
  onRetryConnect?: () => void
  onRefreshStorage: () => void
  onCleanupStorage: () => void
  onInstallBundle: (targets: BundleTarget[], bundleTitle: string) => void
  onOpenModelLibrary?: () => void
}

const FALLBACK_GB: Record<string, number> = {
  breeze: 4.7,
  native_flash: 6.8,
  'sfx:small-sfx': CANONICAL_MODEL_META.sfx_small.sizeGb,
  'sfx:small-music': CANONICAL_MODEL_META.sfx_small.sizeGb,
  'sfx:medium': CANONICAL_MODEL_META.sfx_medium.sizeGb,
  'addon:qwen3_asr': 2.14,
  'addon:voice_isolator': 0.24,
  'addon:cosyvoice3_vc': CANONICAL_MODEL_META.cosyvoice3.sizeGb,
  'addon:ace_step': 10.09,
  'addon:ace_step_q8': CANONICAL_MODEL_META.ace_step_q8.sizeGb,
  'addon:ace_step_base_q8': 5.76,
  'addon:ace_step_xl_turbo_q8dit': 9.97,
  'addon:ace_step_xl_sft_q8dit': 9.97,
  'addon:soulx_singer_svc': 1.77,
  local_llm: CANONICAL_MODEL_META.local_llm.sizeGb,
}

function targetKey(t: BundleTarget): string {
  if (t.kind === 'sfx') return `sfx:${t.modelId}`
  if (t.kind === 'addon') return `addon:${t.addonId}`
  return t.kind
}

export function SystemSetupPanel({
  locale,
  downloadSource = 'auto',
  onChangeDownloadSource,
  systemProfile,
  storageStats,
  storageBusy,
  bundleInstalling,
  breezeStatus,
  sfxStatus,
  addonsStatus,
  localLlmStatus,
  nativeFlashSupported = false,
  nativeFlashInstalled = false,
  nativeFlashDownloading = false,
  nativeFlashSizeGb,
  statusAvailable,
  onRetryConnect,
  onRefreshStorage,
  onCleanupStorage,
  onInstallBundle,
  onOpenModelLibrary,
}: SystemSetupPanelProps) {
  const isZh = locale === 'zh'
  const isStatusAvailable =
    statusAvailable ?? Boolean(breezeStatus || sfxStatus || addonsStatus || localLlmStatus)

  const isTargetInstalled = (t: BundleTarget): boolean => {
    if (t.kind === 'breeze') return Boolean(breezeStatus?.ready || breezeStatus?.model_ready)
    if (t.kind === 'native_flash') return Boolean(nativeFlashInstalled)
    if (t.kind === 'local_llm') return Boolean(localLlmStatus?.installed || localLlmStatus?.ready)
    if (t.kind === 'sfx') {
      const m = sfxStatus?.models?.find((x) => x.id === t.modelId)
      return Boolean(m?.installed)
    }
    const a = addonsStatus?.addons?.find((x) => x.id === t.addonId)
    return Boolean(a?.installed)
  }

  const isTargetDownloading = (t: BundleTarget): boolean => {
    const activeStates = new Set(['downloading', 'queued', 'verifying', 'extracting', 'preparing', 'installing'])
    if (t.kind === 'breeze') return activeStates.has(String(breezeStatus?.install?.state || ''))
    if (t.kind === 'native_flash') return Boolean(nativeFlashDownloading)
    if (t.kind === 'local_llm') return activeStates.has(String(localLlmStatus?.install?.state || ''))
    if (t.kind === 'sfx') {
      const st = sfxStatus?.install as { state?: string; model_id?: string } | undefined
      return activeStates.has(String(st?.state || '')) && (!st?.model_id || st.model_id === t.modelId)
    }
    const a = addonsStatus?.addons?.find((x) => x.id === t.addonId)
    return activeStates.has(String(a?.install?.state || ''))
  }

  const getTargetSizeGb = (t: BundleTarget): number => {
    if (t.kind === 'breeze') return breezeStatus?.model_size_gb || FALLBACK_GB.breeze
    if (t.kind === 'native_flash') return nativeFlashSizeGb || FALLBACK_GB.native_flash
    if (t.kind === 'local_llm') return localLlmStatus?.model_size_gb || FALLBACK_GB.local_llm
    if (t.kind === 'sfx') {
      const m = sfxStatus?.models?.find((x) => x.id === t.modelId)
      return m?.size_gb || FALLBACK_GB[targetKey(t)] || 3.5
    }
    const a = addonsStatus?.addons?.find((x) => x.id === t.addonId)
    return a?.size_gb || FALLBACK_GB[targetKey(t)] || 2.0
  }

  // Default collapsed as a compact summary so API Key & Core Engines stay visible above the fold.
  const [bundlesExpanded, setBundlesExpanded] = useState<boolean>(false)

  const bundles = useMemo(() => {
    const preferCompactSong =
      systemProfile?.ram_tier === 'low' || systemProfile?.ram_tier === 'mid'
    const songAddon: AddonId = preferCompactSong ? 'ace_step_q8' : 'ace_step'

    return [
      {
        id: 'podcast',
        icon: Mic2,
        titleZh: '口播 / 播客轻量包',
        titleEn: 'Voice & Podcast Starter',
        descZh: '配音克隆、录音改词 ADR 与 48kHz 棚录降噪',
        descEn: 'Voice cloning, word-level ADR & 48kHz studio denoise',
        licenseZh: '含非商配音模型',
        licenseEn: 'Includes non-commercial TTS',
        licenseCommercialSafe: false,
        minRamGb: 8,
        targets: [
          { kind: 'breeze' },
          { kind: 'addon', addonId: 'qwen3_asr' },
          { kind: 'addon', addonId: 'voice_isolator' },
        ] as BundleTarget[],
      },
      {
        id: 'cinema',
        icon: Film,
        titleZh: '影视 / 剧本全能包',
        titleEn: 'Cinema & Script Suite',
        descZh: '多角色剧本、口播换声、AI 导演、拟音与字级字幕',
        descEn: 'Multi-role scripts, voice swap, AI director, foley & SRT',
        licenseZh: '含非商配音模型',
        licenseEn: 'Includes non-commercial TTS',
        licenseCommercialSafe: false,
        minRamGb: 16,
        targets: [
          { kind: 'breeze' },
          { kind: 'addon', addonId: 'cosyvoice3_vc' },
          { kind: 'sfx', modelId: 'small-sfx' },
          { kind: 'addon', addonId: 'qwen3_asr' },
          { kind: 'addon', addonId: 'voice_isolator' },
          { kind: 'local_llm' },
        ] as BundleTarget[],
      },
      {
        id: 'music',
        icon: Music2,
        titleZh: 'AI 音乐创作包',
        titleEn: 'AI Music Studio',
        descZh: nativeFlashSupported
          ? 'ACE Music V1 Flash 原生写歌 + 翻唱 + 歌词同步 + 乐器循环 + 离线写词'
          : preferCompactSong
            ? 'ACE-Step 1.5 Q8 写歌 + 翻唱 + 歌词同步 + 乐器循环 + 离线写词'
            : 'ACE-Step 1.5 写歌 + 翻唱 + 歌词同步 + 乐器循环 + 离线写词',
        descEn: nativeFlashSupported
          ? 'ACE Music V1 Flash native song, SVC cover, lyric sync, loops & offline LLM'
          : preferCompactSong
            ? 'ACE-Step 1.5 Q8 song, SVC cover, lyric sync, loops & offline LLM'
            : 'ACE-Step 1.5 song, SVC cover, lyric sync, loops & offline LLM',
        licenseZh: '全部可商用 / 社区商用',
        licenseEn: 'Commercial / Community OK',
        licenseCommercialSafe: true,
        minRamGb: nativeFlashSupported ? 16 : preferCompactSong ? 16 : 24,
        targets: [
          nativeFlashSupported ? { kind: 'native_flash' } : { kind: 'addon', addonId: songAddon },
          { kind: 'addon', addonId: 'soulx_singer_svc' },
          { kind: 'addon', addonId: 'qwen3_asr' },
          { kind: 'sfx', modelId: 'small-music' },
          { kind: 'local_llm' },
        ] as BundleTarget[],
      },
    ]
  }, [systemProfile?.ram_tier, nativeFlashSupported])

  const orphanCount = storageStats?.orphan_count ?? 0
  const orphanMb = storageStats?.orphan_mb ?? 0
  const diskFreeGb = storageStats?.disk_free_gb ?? systemProfile?.disk_free_gb ?? null
  const modelsGb = storageStats?.models_gb ?? null

  return (
    <ConcentricCard level="outer" padding="none" className="overflow-hidden">
      {/* Row 1: Calm Typographic Hardware & Storage Summary */}
      <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 text-[12px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink-primary">
            <Cpu className="w-3.5 h-3.5 text-ink-muted shrink-0" />
            <span className="truncate max-w-[240px]">
              {!isStatusAvailable && !systemProfile?.chip_label
                ? isZh
                  ? '本地引擎未连接'
                  : 'Engine offline'
                : systemProfile?.chip_label || (isZh ? '正在检测硬件…' : 'Detecting hardware…')}
            </span>
          </span>

          {systemProfile?.total_ram_gb != null && (
            <>
              <span className="text-border-strong">·</span>
              <span className="font-mono-tabular text-ink-secondary">
                {systemProfile.total_ram_gb} GB
              </span>
            </>
          )}

          {diskFreeGb != null && (
            <>
              <span className="text-border-strong">·</span>
              <span className="font-mono-tabular text-ink-muted">
                {isZh ? `可用 ${diskFreeGb} GB` : `${diskFreeGb} GB free`}
                {modelsGb != null ? ` / ${isZh ? '模型' : 'Models'} ${modelsGb} GB` : ''}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[12px]">
          <span
            className={`font-mono-tabular ${
              orphanCount > 0 ? 'text-amber-400/90' : 'text-ink-muted'
            }`}
          >
            {isZh
              ? `闲置缓存 ${orphanMb.toFixed(0)} MB`
              : `Cache ${orphanMb.toFixed(0)} MB`}
          </span>
          <button
            type="button"
            disabled={storageBusy || orphanCount === 0}
            onClick={onCleanupStorage}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-surface-inner hover:bg-surface-hover border border-border-default text-[12px] font-medium text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {storageBusy ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Trash2 className="w-3 h-3" />
            )}
            <span>{isZh ? '清理' : 'Clean'}</span>
          </button>
          <button
            type="button"
            disabled={storageBusy}
            onClick={onRefreshStorage}
            title={isZh ? '刷新磁盘统计' : 'Refresh storage stats'}
            aria-label={isZh ? '刷新磁盘统计' : 'Refresh storage stats'}
            className="w-7 h-7 rounded-lg hover:bg-surface-hover flex items-center justify-center text-ink-muted hover:text-ink-primary transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${storageBusy ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Row 2: Download Channel + Starter Bundles Toggle */}
      <div className="px-5 py-2.5 border-t border-border-subtle flex flex-wrap items-center justify-between gap-3 bg-surface-recessed/40">
        {onChangeDownloadSource ? (
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-[12px] font-medium text-ink-secondary shrink-0">
              {isZh ? '下载通道' : 'Source'}
            </span>
            <div className="inline-flex items-center gap-0.5 rounded-lg bg-surface-inner p-0.5 border border-border-subtle">
              {(
                [
                  { id: 'auto' as const, zh: '自动', en: 'Auto' },
                  { id: 'cn' as const, zh: COPY.downloadSources.cnShort.zh, en: COPY.downloadSources.cnShort.en },
                  { id: 'official' as const, zh: '官方源', en: 'Official' },
                ]
              ).map((opt) => {
                const active = downloadSource === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      if (!active) onChangeDownloadSource(opt.id)
                    }}
                    className={`h-6 px-2.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-status-amber-bg text-amber-300 border border-status-amber-border'
                        : 'text-ink-muted hover:text-ink-primary border border-transparent'
                    }`}
                  >
                    {isZh ? opt.zh : opt.en}
                  </button>
                )
              })}
            </div>
          </div>
        ) : (
          <span />
        )}

        <button
          type="button"
          aria-expanded={bundlesExpanded}
          onClick={() => {
            setBundlesExpanded((v) => !v)
          }}
          className="inline-flex items-center gap-2 h-7 px-2 rounded-lg text-[12px] font-medium text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
        >
          <span>{isZh ? '场景化推荐套装' : 'Starter Bundles'}</span>
          {!bundlesExpanded && (
            <span
              title={
                isStatusAvailable
                  ? undefined
                  : isZh
                    ? '引擎服务未连接或正在检查状态，暂无法统计模型数量'
                    : 'Engine service offline or checking — counts unavailable'
              }
              className="hidden sm:inline-flex items-center gap-1.5 font-mono-tabular text-[11px] text-ink-muted"
            >
              {bundles.map((b) => {
                const ready = isStatusAvailable
                  ? b.targets.filter((t) => isTargetInstalled(t)).length
                  : null
                const short =
                  b.id === 'podcast'
                    ? isZh
                      ? '口播'
                      : 'Voice'
                    : b.id === 'cinema'
                      ? isZh
                        ? '剧本'
                        : 'Script'
                      : isZh
                        ? '音乐'
                        : 'Music'
                return (
                  <span key={b.id} className="whitespace-nowrap">
                    {ready == null ? `${short} --` : `${short} ${ready}/${b.targets.length}`}
                  </span>
                )
              })}
            </span>
          )}
          {bundlesExpanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-ink-muted" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-ink-muted" />
          )}
        </button>
      </div>

      {/* Expandable Starter Bundles Grid */}
      {bundlesExpanded && (
        <div className="beui-disclosure px-5 py-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          {!isStatusAvailable ? (
            <div
              data-testid="setup-panel-offline"
              className="md:col-span-3 rounded-xl px-1 py-2 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="font-display text-[13px] font-semibold text-ink-primary">
                  {isZh
                    ? '本地引擎服务未连接，无法获取套装与模型状态'
                    : 'Local engine service offline — bundle status unavailable'}
                </div>
                <div className="text-[12px] text-ink-muted">
                  {isZh
                    ? '请先启动或重新连接本地服务，拿到真实状态后将显示各套装就绪进度与下载入口。'
                    : 'Reconnect the local engine service to inspect bundle readiness and install models.'}
                </div>
              </div>
              <button
                type="button"
                onClick={onRetryConnect || onRefreshStorage}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-surface-inner hover:bg-surface-hover border border-border-default text-[12px] font-medium text-ink-primary transition-colors cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{isZh ? '重新连接' : 'Reconnect'}</span>
              </button>
            </div>
          ) : (
            bundles.map((b) => {
            const Icon = b.icon
            const missing = b.targets.filter((t) => !isTargetInstalled(t))
            const downloadingCount = missing.filter((t) => isTargetDownloading(t)).length
            const installedCount = b.targets.length - missing.length
            const remainingGb = missing.reduce((acc, t) => acc + getTargetSizeGb(t), 0)
            const allReady = missing.length === 0
            const lowDisk = diskFreeGb != null && !allReady && diskFreeGb < remainingGb + 2
            const tightRam =
              systemProfile?.total_ram_gb != null && systemProfile.total_ram_gb < b.minRamGb

            return (
              <div
                key={b.id}
                className="rounded-xl bg-surface-card border border-border-subtle p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="flex items-center justify-center shrink-0"
                      style={{
                        color:
                          b.id === 'podcast'
                            ? 'var(--mod-voice)'
                            : b.id === 'cinema'
                              ? 'var(--mod-sfx)'
                              : 'var(--mod-song)',
                      }}
                    >
                      <Icon className="w-4.5 h-4.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="font-display text-[13px] font-semibold text-ink-primary truncate">
                        {isZh ? b.titleZh : b.titleEn}
                      </div>
                      <div className="font-mono-tabular text-[11px] text-ink-muted">
                        {isZh
                          ? `已就绪 ${installedCount}/${b.targets.length}`
                          : `${installedCount}/${b.targets.length} ready`}
                      </div>
                    </div>
                  </div>

                  <p className="text-[13.5px] text-ink-secondary leading-relaxed">
                    {isZh ? b.descZh : b.descEn}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <span
                      className={
                        b.licenseCommercialSafe ? 'text-emerald-400/80' : 'text-amber-400/85'
                      }
                    >
                      {isZh ? b.licenseZh : b.licenseEn}
                    </span>
                    {(lowDisk || tightRam) && (
                      <span className="text-rose-400">
                        ·{' '}
                        {lowDisk
                          ? isZh
                            ? '磁盘空间偏紧'
                            : 'Low disk'
                          : isZh
                            ? `建议 ${b.minRamGb}GB+`
                            : `${b.minRamGb}GB+ RAM`}
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-1">
                  {allReady ? (
                    <div className="w-full h-8 rounded-lg bg-surface-inner border border-border-subtle text-ink-muted text-[12px] font-medium flex items-center justify-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400/80" />
                      <span>{isZh ? '已全部就绪' : 'All Ready'}</span>
                    </div>
                  ) : downloadingCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => onOpenModelLibrary?.()}
                      className="w-full h-8 rounded-full border border-status-amber-border bg-status-amber-bg text-[var(--status-amber-ink)] text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer hover:opacity-90"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>
                        {isZh
                          ? `下载中 (${downloadingCount}) · 查看进度`
                          : `Downloading (${downloadingCount}) · View`}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={bundleInstalling}
                      onClick={() => onInstallBundle(missing, isZh ? b.titleZh : b.titleEn)}
                      className="w-full h-8 rounded-full border border-border-strong text-ink-primary hover:border-amber-400 hover:bg-status-amber-bg text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {bundleInstalling ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isZh
                          ? `一键安装缺失项 (~${remainingGb.toFixed(1)} GB)`
                          : `Install Missing (~${remainingGb.toFixed(1)} GB)`}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )
          })
          )}
        </div>
      )}
    </ConcentricCard>
  )
}
