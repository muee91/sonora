import { NativeStorage, type NativeRemoval, type NativeStorageInfo } from './NativeStorage'
import { selectSongEngine, useSongPreference } from '../../lib/songPreference'
import { StepSettings, useStepRecipe } from './StepSettings'
import { useEffect, useState } from 'react'
import { Check, Disc3, Download, ExternalLink, Flame, FolderOpen, Loader2, Pause, Play, Power, Trash2, Volume2, VolumeX, X } from 'lucide-react'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import { Switch } from '@/components/motion/switch'
import { ConcentricCard, PillButton, SlidingTabs } from '../beui'
import {
  MODEL_BTN_DOWNLOAD,
  MODEL_BTN_GHOST,
  MODEL_BTN_NEUTRAL,
  MODEL_GHOST_TRASH_CLS,
  MODEL_SEG_GROUP_CLS,
  modelSegBtnCls,
} from '../settings/modelRowStyles'
import { apiGet, apiPost } from '../../lib/api'
import { flashApi, type useFlashStatus, type useFlash } from './useFlash'

const FLASH_LORA_COMMUNITY_URL = 'https://huggingface.co/models?search=ACE-Music-V1-Flash%20LoRA'

type FlashAdapterItem = { path: string; name: string; size?: number; slot?: 'lora' | 'dit_lora' }

type Props = { flash: ReturnType<typeof useFlash>; zh: boolean; sound: boolean }
export function FlashTuning({
  flash,
  zh,
  sound,
  preview,
  edit,
}: Props & {
  preview: (score?: boolean) => void
  edit: (abc: string) => void
}) {
  const o = flash.options
  const parallelism = Math.min(o.batch, flash.available?.flashParallelism ?? 4)
  const set = (values: Partial<typeof o>) => flash.setOptions((prev) => ({ ...prev, ...values }))
  const [adapters, setAdapters] = useState<FlashAdapterItem[]>([])
  const [loraSlot, setLoraSlot] = useState<'lora' | 'dit_lora'>('lora')
  const [loraPicking, setLoraPicking] = useState<'file' | 'folder' | null>(null)
  const [loraError, setLoraError] = useState('')
  const [loraVerifiedName, setLoraVerifiedName] = useState('')

  const activeLoraPath = loraSlot === 'dit_lora' ? o.dit_lora : o.lora
  const activeLoraScale = loraSlot === 'dit_lora' ? o.dit_lora_scale : o.scale

  useEffect(() => {
    let active = true
    apiGet<{ adapters?: FlashAdapterItem[] }>(flashApi + '/library')
      .then((res) => {
        if (active && Array.isArray(res?.adapters)) setAdapters(res.adapters)
      })
      .catch(() => { /* ignore offline library scan */ })
    return () => { active = false }
  }, [])

  const validateAndSetLora = async (rawPath: string, slotOverride?: 'lora' | 'dit_lora') => {
    const targetSlot = slotOverride ?? loraSlot
    const clean = rawPath.trim()
    setLoraError('')
    setLoraVerifiedName('')
    if (!clean) {
      set(targetSlot === 'dit_lora' ? { dit_lora: '' } : { lora: '' })
      return
    }
    try {
      const payload =
        targetSlot === 'dit_lora'
          ? { dit_lora: clean, dit_lora_scale: o.dit_lora_scale }
          : { lora: clean, scale: o.scale }
      const info = await apiPost<{ path: string; name: string }>(flashApi + '/adapter', payload)
      set(targetSlot === 'dit_lora' ? { dit_lora: info.path || clean } : { lora: info.path || clean })
      setLoraVerifiedName(info.name || '')
    } catch (err) {
      setLoraError(err instanceof Error ? err.message : String(err))
    }
  }

  const pickLora = async (kind: 'file' | 'folder') => {
    if (loraPicking) return
    setLoraPicking(kind)
    setLoraError('')
    try {
      const res = await apiPost<{ ok: boolean; cancelled?: boolean; path?: string }>(
        '/api/music/lora/pick',
        { kind },
      )
      if (!res.cancelled && res.path) {
        await validateAndSetLora(res.path)
      }
    } catch (err) {
      setLoraError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoraPicking(null)
    }
  }

  const field =
    'mt-1 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-card)] px-2.5 py-2 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)]'
  return (
    <ConcentricCard level="recessed" padding="sm" className="space-y-3 text-xs text-ink-secondary">
      <div className="flex items-center justify-between">
        <span>{zh ? '编曲计划' : 'Arrangement plan'}</span>
        <PillButton
          size="xs"
          soundEnabled={sound}
          disabled={!!flash.progress.status && !flash.planning}
          onClick={flash.planning ? () => flash.control('stop') : () => preview()}
        >
          {flash.planning ? (zh ? '停止预览' : 'Cancel preview') : zh ? '预览并填入参数' : 'Preview and fill'}
        </PillButton>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <PillButton
          size="xs"
          variant="secondary"
          soundEnabled={sound}
          disabled={!!flash.progress.status}
          onClick={() => preview(true)}
        >
          {zh ? '仅生成乐谱' : 'Compose score only'}
        </PillButton>
        {o.score.trim() && (
          <PillButton
            size="xs"
            variant="ghost"
            soundEnabled={sound}
            disabled={!!flash.progress.status}
            onClick={() => edit(o.score)}
          >
            {zh ? '编辑参考谱' : 'Edit reference'}
          </PillButton>
        )}
      </div>
      {o.plan_caption && (
        <label className="block">
          {zh ? '编曲描述' : 'Plan description'}
          <textarea
            className={field}
            rows={3}
            value={o.plan_caption}
            onChange={(e) => set({ plan_caption: e.target.value })}
          />
        </label>
      )}
      {(['streaming', 'abc'] as const).map((key) => {
        const label =
          key === 'streaming'
            ? zh
              ? '边生成边听'
              : 'Live preview'
            : zh
              ? '先生成乐谱'
              : 'Generate score first'
        return (
          <div key={key} className="flex items-center justify-between">
            {label}
            <Switch size="sm" ariaLabel={label} checked={o[key]} onCheckedChange={(v) => set({ [key]: v })} />
          </div>
        )
      })}
      <label className="block">
        {zh ? '参考乐谱 · ABC（可选）' : 'Reference score · ABC (optional)'}
        <textarea
          rows={2}
          className={field + ' font-mono'}
          placeholder="X:1"
          value={o.score}
          onChange={(e) => set({ score: e.target.value })}
        />
      </label>
      <InlineSlider
        label={zh ? '生成版本数' : 'Versions'}
        min={1}
        max={4}
        step={1}
        value={o.batch}
        onValueChange={(v) => set({ batch: v, concurrency: Math.min(v, o.concurrency) })}
        format={String}
      />
      {parallelism < o.batch && (
        <span className="text-xs text-ink-muted">
          {zh ? `按设备内存分批生成，最多同时生成 ${parallelism} 版` : `Memory budget allows ${parallelism} concurrent versions`}
        </span>
      )}
      {parallelism > 1 && (
        <InlineSlider
          label={zh ? '并发数 · 仅试听首版' : 'Concurrency · preview first only'}
          min={1}
          max={parallelism}
          step={1}
          value={Math.min(o.concurrency, parallelism)}
          onValueChange={(v) => set({ concurrency: v })}
          format={String}
        />
      )}
      <SlidingTabs
        layoutId="flash-solver"
        ariaLabel={zh ? '采样器' : 'Sampler'}
        size="xs"
        soundEnabled={sound}
        value={o.sampler}
        onChange={(sampler) => set({ sampler })}
        options={[
          { value: 'midpoint', label: 'Midpoint' },
          { value: 'ab3', label: 'AB3' },
          { value: 'euler16', label: 'Euler' },
        ]}
      />
      <InlineSlider
        label={zh ? '推理步数' : 'Steps'}
        min={4}
        max={40}
        step={1}
        value={o.steps}
        onValueChange={(steps) => set({ steps })}
        format={String}
      />
      <div className="space-y-2.5 pt-2.5 border-t border-[var(--border-subtle)]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--ink-primary)]">
            {zh ? 'Flash · LoRA 风格适配器' : 'Flash · LoRA Adapter'}
          </span>
          <a
            href={FLASH_LORA_COMMUNITY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11.5px] text-[var(--mod-song)] hover:underline whitespace-nowrap"
          >
            <span>{zh ? '浏览社区' : 'Community'}</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        <div className={MODEL_SEG_GROUP_CLS} role="tablist" aria-label={zh ? 'Flash LoRA 槽位' : 'Flash LoRA slot'}>
          {(
            [
              { id: 'lora' as const, label: zh ? 'LM 编曲 LoRA' : 'LM LoRA', activePath: o.lora },
              { id: 'dit_lora' as const, label: zh ? 'DiT 音色 LoRA' : 'DiT LoRA', activePath: o.dit_lora },
            ] as const
          ).map((tab) => {
            const selected = loraSlot === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setLoraSlot(tab.id)
                  setLoraError('')
                  setLoraVerifiedName('')
                }}
                className={modelSegBtnCls(selected) + ' flex-1 justify-center inline-flex items-center gap-1.5'}
              >
                <span>{tab.label}</span>
                {tab.activePath && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <input
            className={field + ' mt-0 flex-1 min-w-0 font-mono-tabular'}
            placeholder={
              loraSlot === 'dit_lora'
                ? zh ? '.../dit-style.safetensors 或 PEFT 目录' : '.../dit-style.safetensors or PEFT folder'
                : zh ? '.../my-style.safetensors 或 PEFT 目录' : '.../my-style.safetensors or PEFT folder'
            }
            value={activeLoraPath}
            onChange={(e) => {
              setLoraError('')
              setLoraVerifiedName('')
              set(loraSlot === 'dit_lora' ? { dit_lora: e.target.value } : { lora: e.target.value })
            }}
            onBlur={() => {
              if (activeLoraPath.trim()) void validateAndSetLora(activeLoraPath)
            }}
          />
          {activeLoraPath && (
            <button
              type="button"
              aria-label={zh ? '卸载 LoRA' : 'Clear LoRA'}
              onClick={() => {
                set(loraSlot === 'dit_lora' ? { dit_lora: '' } : { lora: '' })
                setLoraError('')
                setLoraVerifiedName('')
              }}
              className="h-8 w-8 shrink-0 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-card)] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={loraPicking !== null}
            onClick={() => void pickLora('file')}
            className="inline-flex items-center gap-1.5 h-7.5 px-2.5 rounded-[6px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)] cursor-pointer disabled:opacity-50 transition-colors"
          >
            {loraPicking === 'file' ? <Loader2 className="w-3 h-3 animate-spin" /> : <FolderOpen className="w-3 h-3 text-[var(--mod-song)]" />}
            <span>{zh ? '选择文件' : 'Choose file'}</span>
          </button>
          <button
            type="button"
            disabled={loraPicking !== null}
            onClick={() => void pickLora('folder')}
            className="inline-flex items-center gap-1.5 h-7.5 px-2.5 rounded-[6px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer disabled:opacity-50 transition-colors"
          >
            {loraPicking === 'folder' && <Loader2 className="w-3 h-3 animate-spin" />}
            <span>{zh ? '选择目录' : 'Folder'}</span>
          </button>
          {loraVerifiedName && (
            <span className="text-[11px] text-[var(--status-emerald-ink)] truncate ml-auto">
              ✓ {loraVerifiedName}
            </span>
          )}
        </div>

        {adapters.filter((a) => !a.slot || a.slot === loraSlot).length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {adapters
              .filter((a) => !a.slot || a.slot === loraSlot)
              .map((a) => {
                const active = activeLoraPath === a.path
                return (
                  <button
                    key={a.path}
                    type="button"
                    onClick={() => void validateAndSetLora(a.path)}
                    className={`h-6.5 px-2 rounded-[5px] text-[11px] border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                        : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {a.name}
                  </button>
                )
              })}
          </div>
        )}

        {loraError && (
          <p role="alert" className="text-[11.5px] text-[var(--status-rose-ink)] leading-relaxed">
            {loraError}
          </p>
        )}

        {activeLoraPath && (
          <InlineSlider
            label={zh ? 'LoRA 强度' : 'LoRA Strength'}
            min={0.05}
            max={2}
            step={0.05}
            value={activeLoraScale}
            onValueChange={(val) => set(loraSlot === 'dit_lora' ? { dit_lora_scale: val } : { scale: val })}
            format={(v) => v.toFixed(2)}
          />
        )}

        <p className="text-[11px] text-[var(--ink-muted)] leading-relaxed">
          {zh
            ? '支持分别加载 Flash 语言模型 LoRA 与音频 DiT LoRA；加载或卸载会重启服务，保留当前歌词和描述。'
            : 'Supports both Flash LM LoRA and Audio DiT LoRA. Loading or clearing restarts the worker while keeping your lyrics & prompt.'}
        </p>
      </div>
    </ConcentricCard>
  )
}

export function FlashTransport({
  flash,
  zh,
  sound,
  size = 'xs',
}: Props & { size?: 'xs' | 'sm' }) {
  const p = flash.progress
  const paused = p.status === 'paused'
  const [pending, setPending] = useState(false)
  async function act(action: 'stop' | 'pause' | 'resume') {
    setPending(true)
    try {
      await flash.control(action)
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="flex items-center gap-1.5">
      {['paused', 'running', 'pausing'].includes(p.status) && (
        <PillButton
          size={size}
          disabled={pending || p.status === 'pausing'}
          soundEnabled={sound}
          onClick={() => act(paused ? 'resume' : 'pause')}
        >
          {paused ? (zh ? '继续' : 'Resume') : zh ? '暂停' : 'Pause'}
        </PillButton>
      )}
      <PillButton
        size={size}
        disabled={pending}
        soundEnabled={sound}
        variant="danger"
        onClick={() => act('stop')}
      >
        {zh ? '停止' : 'Stop'}
      </PillButton>
    </div>
  )
}

export function generationStage(p: Props['flash']['progress'], zh: boolean) {
  const labels: Record<string, string> = zh
    ? {warming:'加载模型', queued:'排队中', paused:'已暂停', pausing:'正在暂停', running:'生成中', complete:'正在保存', stopped:'已停止'}
    : {warming:'Loading', queued:'Queued', paused:'Paused', pausing:'Pausing', running:'Generating', complete:'Saving', stopped:'Stopped'}
  return (p.status === 'running' && p.stage) || labels[p.status] || p.status
}

function formatLiveTime(seconds: number): string {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  const rem = s - m * 60
  return `${String(m).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`
}

export function FlashProgress({
  flash,
  zh,
  sound,
  engine,
  title,
  stylePrompt,
  elapsed,
}: Props & { engine: string; title?: string; stylePrompt?: string; elapsed?: number }) {
  const p = flash.progress
  const engineLabel = engine === 'yue2_native' ? 'YuE2' : engine === 'step_native' ? 'Step' : 'Flash'
  const stageLabel = generationStage(p, zh)
  const displayTitle = (title || '').trim() || (zh ? '正在创作新歌' : 'Creating new song')
  const rightMetric =
    elapsed != null && Number.isFinite(elapsed)
      ? `${elapsed.toFixed(1)}s`
      : engine === 'yue2_native'
        ? p.musicProgress || (zh ? '整曲生成' : 'Whole song')
        : formatLiveTime(p.seconds)
  const totalBars = 48
  const rawPeaks = p.peaks
  const bars = Array.from({ length: totalBars }, (_, i) => {
    if (!rawPeaks.length || p.version !== 1) return 0
    const idx = Math.floor((i / totalBars) * rawPeaks.length)
    return rawPeaks[Math.min(rawPeaks.length - 1, idx)] ?? 0
  })

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-[var(--surface-card)] rounded-[12px] p-3 mb-2.5 border border-[var(--border-default)] transition-colors"
    >
      {/* Top row matching formal SongHistoryCard anatomy */}
      <div className="flex items-start justify-between gap-3.5 mb-3">
        <div className="relative w-14 h-14 rounded-[10px] overflow-hidden shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-inner)] flex items-center justify-center text-[var(--mod-song)]">
          <Disc3 className={`w-6 h-6 ${p.status === 'paused' ? 'opacity-60' : 'animate-spin [animation-duration:4s]'}`} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <span className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)] truncate">
              {displayTitle}
            </span>
            <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)] shrink-0">
              {rightMetric}
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--ink-muted)]">
            <span className="text-[var(--mod-song)] font-medium">
              {engineLabel} · {stageLabel}
            </span>
            {p.total > 1 && (
              <span className="font-mono-tabular">· {p.version}/{p.total}</span>
            )}
            {engine !== 'yue2_native' && p.musicProgress && (
              <span className="font-mono-tabular">· {p.musicProgress}</span>
            )}
          </div>
          {stylePrompt && (
            <p className="mt-0.5 text-[12px] text-[var(--ink-muted)] truncate">
              {stylePrompt}
            </p>
          )}
        </div>
      </div>

      {/* Middle waveform row matching WaveformPlayer anatomy */}
      <div className="flex items-center gap-3">
        {p.canPreview ? (
          <button
            type="button"
            disabled={p.silent && flash.playing}
            aria-label={p.silent ? (zh ? '开启试听' : 'Listen') : (zh ? '停止试听' : 'Mute preview')}
            title={p.silent ? (zh ? '开启实时试听' : 'Enable live preview') : (zh ? '暂停本次实时试听' : 'Mute this live preview')}
            onClick={() => (p.silent ? flash.listen() : flash.mute())}
            className="w-9 h-9 rounded-full shrink-0 border border-[var(--border-default)] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-45"
          >
            {p.silent ? <VolumeX className="w-4 h-4 opacity-75" /> : <Volume2 className="w-4 h-4 text-[var(--mod-song)]" />}
          </button>
        ) : (
          <div className="w-9 h-9 rounded-full shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-recessed)] flex items-center justify-center text-[var(--mod-song)]">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
        )}

        <div aria-hidden className="flex-1 min-w-0 flex h-8 items-center gap-[3px]">
          {bars.map((peak, i) => {
            const hasAudio = rawPeaks.length > 0 && p.version === 1
            const heightPct = hasAudio
              ? Math.min(100, Math.max(12, Math.sqrt(peak) * 100))
              : 14
            return (
              <span
                key={i}
                className={`flex-1 rounded-full transition-[height,background-color] duration-150 ${
                  hasAudio ? 'bg-[#f59e0b]' : 'bg-[var(--border-strong)]/60 animate-pulse'
                }`}
                style={{
                  height: `${heightPct}%`,
                  animationDelay: hasAudio ? undefined : `${(i % 12) * 70}ms`,
                }}
              />
            )
          })}
        </div>

        <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)] shrink-0">
          {p.percent != null ? `${p.percent}%` : formatLiveTime(p.seconds)}
        </span>
      </div>

      {/* Slim integrated progress bar */}
      <div
        role="progressbar"
        aria-label={stageLabel}
        aria-valuenow={p.percent ?? undefined}
        className="mt-2.5 h-[3px] rounded-full bg-[var(--status-amber-bg)] overflow-hidden"
      >
        <div
          className={
            p.percent == null
              ? 'song-progress-wait'
              : 'h-full rounded-full bg-amber-400 motion-safe:transition-[width]'
          }
          style={{
            width: p.percent == null ? undefined : `${p.percent}%`,
            animationPlayState: p.status === 'paused' ? 'paused' : undefined,
          }}
        />
      </div>

      {/* Footer row matching formal SongHistoryCard action bar + integrated transport controls */}
      <div className="mt-3 pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[12px] text-[var(--ink-muted)]">
        <span className="min-w-0 flex-1 truncate">
          {p.status === 'warming'
            ? zh ? '正在唤醒模型，首次加载稍候片刻…' : 'Warming up engine…'
            : p.canPreview && !p.silent && p.status === 'running'
              ? p.audible
                ? zh ? '正在实时试听' : 'Playing live preview'
                : p.seconds > 0
                  ? p.rebufferSec > 0
                    ? zh ? `缓冲中（满 ${p.rebufferSec}s 自动续播，减少卡顿）` : `Buffering (${p.rebufferSec}s cushion)`
                    : zh ? '等待下一段音频…' : 'Waiting for next segment…'
                  : zh ? '首段缓冲满 3s 后自动开声试听' : 'Preview starts after 3s buffered'
              : p.canPreview && p.silent && flash.playing
                ? zh ? '播放器占用中，暂停后可点左侧按钮试听' : 'Pause player to enable live preview'
                : p.percent != null
                  ? zh ? `整曲生成中 · ${p.percent}%` : `Generating · ${p.percent}%`
                  : zh ? '生成完成后将自动保存至列表' : 'Saves automatically when complete'}
        </span>
        <div className="shrink-0 flex items-center gap-1.5">
          {p.canPreview && !p.silent && (
            <button
              type="button"
              onClick={() => {
                flash.mute()
                flash.setOptions((prev) => ({ ...prev, streaming: false }))
              }}
              title={zh ? '静音并关闭后续歌曲的流式试听（可在编曲栏随时重开）' : 'Mute and remember streaming OFF'}
              className="h-7 px-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer whitespace-nowrap"
            >
              {zh ? '关闭流式' : 'Turn off live'}
            </button>
          )}
          <FlashTransport flash={flash} zh={zh} sound={sound} size="xs" />
        </div>
      </div>
    </div>
  )
}

export function FlashSettings({
  zh,
  sound,
  status: s,
  confirmDialog,
  onNotify,
  onStorageInfo,
}: {
  zh: boolean
  sound: boolean
  status: ReturnType<typeof useFlashStatus>
  confirmDialog?: (opts: {
    title: string
    message: string
    okLabel?: string
    cancelLabel?: string
    danger?: boolean
  }) => Promise<boolean>
  onNotify?: (msg: string, variant?: 'default' | 'success' | 'warning' | 'error') => void
  onStorageInfo?: (info: NativeStorageInfo | undefined) => void
}) {
  const preference = useSongPreference()
  const recipe =
    useStepRecipe(
      !!(s?.runtimeInstalled ?? s?.installed) && preference === 'step_native',
      s?.installing,
      (s?.modelsPath ?? '') + ':' + (s?.storageTask?.stage ?? ''),
    ) ??
    s?.stepReady ??
    undefined
  const step = s?.running ? s.step : preference === 'step_native' ? recipe : undefined
  const yue2 = s?.running ? s.yue2 : preference === 'yue2_native' && s?.yuePlan?.ready
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [storageInfo, setStorageInfo] = useState<NativeStorageInfo>()
  const [selectedBits, setSelectedBits] = useState<4 | 8 | 16>(() => s?.flashPrecision ?? 4)
  useEffect(() => {
    const taskBits = s?.flashPrecisionTask?.bits
    if (taskBits === 8 || taskBits === 16) {
      setSelectedBits(taskBits)
      return
    }
    if (s?.flashPrecision === 4 || s?.flashPrecision === 8 || s?.flashPrecision === 16) {
      setSelectedBits(s.flashPrecision)
    }
  }, [s?.flashPrecision, s?.flashPrecisionTask?.bits])

  useEffect(() => {
    if (!s || s.backend === 'unsupported' || s.installing) return
    let alive = true
    apiGet<NativeStorageInfo>(flashApi + '/models/storage')
      .then((value) => {
        if (!alive) return
        setStorageInfo(value)
        onStorageInfo?.(value)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [s?.backend, s?.installing, s?.storageTask?.stage, s?.modelsPath])

  if (!s) return <p role="status" className="text-sm text-ink-muted">{zh ? '正在检查音乐引擎…' : 'Checking music engines…'}</p>
  if (s.backend === 'unsupported') return null

  async function act(action: string, body = {}) {
    setPending(true)
    setError('')
    try {
      await apiPost(flashApi + '/' + action, body)
      window.dispatchEvent(new Event('flash-change'))
    } catch (e) {
      setError(String(e))
    } finally {
      setPending(false)
    }
  }

  async function handleNativeTrash(removal: NativeRemoval) {
    if (pending || s?.running || s?.installing) return
    const sizeGib = (removal.bytes / 2 ** 30).toFixed(2)
    if (confirmDialog) {
      const ok = await confirmDialog({
        title: zh ? `卸载 ${removal.label}` : `Remove ${removal.label}`,
        message: zh
          ? `将 ${removal.count} 个文件（${sizeGib} GiB）移至废纸篓，清空后释放空间。作品不受影响。`
          : `Move ${removal.count} files (${sizeGib} GiB) to Trash. Space is freed when Trash is emptied. Songs are kept.`,
        okLabel: zh ? '移至废纸篓' : 'Move to Trash',
        cancelLabel: zh ? '取消' : 'Cancel',
        danger: true,
      })
      if (!ok) return
    }
    setPending(true)
    setError('')
    try {
      await apiPost(flashApi + '/models/trash', { token: removal.token })
      window.dispatchEvent(new Event('flash-change'))
      onNotify?.(
        zh ? `已将 ${removal.label} 移至废纸篓（${sizeGib} GiB）` : `Moved ${removal.label} to Trash (${sizeGib} GiB)`,
        'default',
      )
    } catch (e) {
      const msg = String(e)
      setError(msg)
      onNotify?.(msg, 'error')
    } finally {
      setPending(false)
    }
  }

  const bitsLabel = (b: 4 | 8 | 16) => (b === 16 ? 'BF16' : `${b}-bit`)
  const activeBits: 4 | 8 | 16 = s.flashPrecision ?? 4
  const fpTask = s.flashPrecisionTask
  const fpDownloading = Boolean(fpTask?.active && s.installing && !s.storageTask?.active)
  const selectedPlan = s.flashPrecisionPlans?.[String(selectedBits) as '4' | '8' | '16']
  const selectedReady = selectedBits === 4 ? Boolean(s.installed) : Boolean(selectedPlan?.ready)
  const selectedDownloading = Boolean(fpDownloading && fpTask?.bits === selectedBits)
  const selectedPaused = Boolean(fpTask?.paused && !fpDownloading && fpTask?.bits === selectedBits)
  const task = s.nativeTask
  const maintaining = !!task && !!s.installing && !s.storageTask?.active
  const paused = task?.paused && !maintaining
  const runtime = s.runtimeInstalled ?? s.installed
  const ready = !!(s.running || step || yue2 || s.installed)
  const isFlashSelected = preference === 'flash_native' || (preference === null && s.installed)
  const isYueSelected = preference === 'yue2_native'
  const isFlashRunning = Boolean(s.running && !s.step && !s.yue2)
  const isStepRunning = Boolean(s.running && s.step)
  const isYueRunning = Boolean(s.running && s.yue2)

  const removals = storageInfo?.removals ?? []
  const precisionRemoval =
    selectedBits === 8
      ? removals.find((r) => r.label === 'Flash 8-bit')
      : selectedBits === 16
        ? removals.find((r) => r.label === 'Flash BF16')
        : undefined
  const stepRemoval = removals.find((r) => r.label === 'Step 1.5')
  const yueRemoval = removals.find((r) => r.label === 'YuE2')

  const install = () =>
    act(
      paused && task?.repair
        ? 'install?repair=true' + (task.kind === 'runtime' ? '&runtime_only=true' : '')
        : 'install',
    )
  const repair = () => act('install?repair=true' + (s.installed && !step && !yue2 ? '' : '&runtime_only=true'))
  const stages: Record<string, string> = zh
    ? { preparing: '准备中', extracting: '解压中', checking: '校验中', downloading: '下载中', publishing: '安装中', verified: '已校验' }
    : { preparing: 'Preparing', extracting: 'Extracting', checking: 'Verifying', downloading: 'Downloading', publishing: 'Installing', verified: 'Verified' }
  const fpStatusText =
    selectedDownloading && fpTask
      ? (fpTask.paused ? (zh ? '正在暂停' : 'Pausing') : stages[fpTask.stage] || (zh ? '下载中' : 'Downloading')) +
        (fpTask.total ? ' · ' + Math.floor((100 * fpTask.done) / fpTask.total) + '%' : '')
      : fpTask?.bits === selectedBits && fpTask.error
        ? fpTask.error
        : selectedPaused
          ? `${zh ? '已暂停' : 'Paused'} · ${((selectedPlan?.remaining ?? 0) / 2 ** 30).toFixed(2)} GiB`
          : !selectedReady
            ? `${s.running ? (zh ? '需释放' : 'Release') : zh ? '未下载' : 'Missing'} · ${((selectedPlan?.remaining ?? 0) / 2 ** 30).toFixed(2)} GiB`
            : ''
  const taskLabel =
    maintaining && task
      ? (task.paused ? (zh ? '正在暂停' : 'Pausing') : stages[task.stage] || '') +
        (task.total ? ' · ' + Math.floor((100 * task.done) / task.total) + '%' : '')
      : paused
        ? zh
          ? '已暂停'
          : 'Paused'
        : ''
  const precisionSwitcher = s.installed ? (
    <div
      role="group"
      aria-label={zh ? 'ACE Music V1 Flash 精度切换' : 'ACE Music V1 Flash precision'}
      className={MODEL_SEG_GROUP_CLS}
    >
      {([4, 8, 16] as const).map((b) => {
        const plan = s.flashPrecisionPlans?.[String(b) as '4' | '8' | '16']
        const isInstalled = b === 4 ? Boolean(s.installed) : Boolean(plan?.ready)
        const isSelected = selectedBits === b
        return (
          <button
            key={b}
            type="button"
            data-testid={`flash-precision-${b}`}
            aria-pressed={isSelected}
            disabled={pending || fpDownloading || s.busy}
            title={
              isInstalled
                ? zh
                  ? `${bitsLabel(b)} · 已下载`
                  : `${bitsLabel(b)} · Installed`
                : zh
                  ? `${bitsLabel(b)} · 需下载 ${((plan?.remaining ?? 0) / 2 ** 30).toFixed(2)} GiB`
                  : `${bitsLabel(b)} · Download ${((plan?.remaining ?? 0) / 2 ** 30).toFixed(2)} GiB`
            }
            onClick={() => {
              setSelectedBits(b)
              if (isInstalled && b !== activeBits) {
                void act('precision', { bits: b })
              }
            }}
            className={modelSegBtnCls(isSelected)}
          >
            <span>{bitsLabel(b)}</span>
            {!isSelected && isInstalled && b !== 4 && (
              <span className="w-1 h-1 rounded-full bg-amber-400/80" aria-hidden="true" />
            )}
          </button>
        )
      })}
    </div>
  ) : null
  const showPrecisionAction = Boolean(s.installed && (!selectedReady || selectedDownloading))
  const precisionActionButton = (
    <button
      type="button"
      disabled={
        pending ||
        s.busy ||
        (selectedDownloading
          ? Boolean(fpTask?.paused || fpTask?.stage === 'publishing')
          : Boolean(s.installing && !s.running))
      }
      onClick={() => {
        if (selectedDownloading) return act('models/pause')
        if (s.running) return act('release')
        return act('models/install', { flash_bits: selectedBits })
      }}
      className={selectedDownloading || s.running ? MODEL_BTN_NEUTRAL : MODEL_BTN_DOWNLOAD}
    >
      {pending ? (
        <Loader2 className="w-3 h-3 animate-spin" />
      ) : selectedDownloading ? (
        <Pause className="w-3 h-3" />
      ) : s.running ? (
        <Power className="w-3 h-3" />
      ) : selectedPaused || selectedPlan?.partial ? (
        <Play className="w-3 h-3" />
      ) : (
        <Download className="w-3 h-3" />
      )}
      <span>
        {selectedDownloading
          ? zh
            ? '暂停'
            : 'Pause'
          : s.running
            ? zh
              ? '释放'
              : 'Release'
            : selectedPaused || selectedPlan?.partial
              ? zh
                ? '继续下载'
                : 'Resume'
              : zh
                ? `下载 ${bitsLabel(selectedBits)}`
                : `Download ${bitsLabel(selectedBits)}`}
      </span>
    </button>
  )
  const renderNativeProgressBar = (
    labelText: string,
    opts: { done?: number; total?: number; remaining?: number; speed?: number; testId?: string },
  ) => {
    const tot = opts.total ?? 0
    const dn = opts.done ?? 0
    const pct = tot > 0 ? Math.min(100, Math.max(2, Math.round((dn / tot) * 100))) : 0
    const rightParts: string[] = []
    if (tot > 0) {
      rightParts.push(`${(dn / 2 ** 30).toFixed(2)} / ${(tot / 2 ** 30).toFixed(2)} GiB`)
    } else if ((opts.remaining ?? 0) > 0) {
      rightParts.push(`${zh ? '剩余 ' : 'Remaining '}${((opts.remaining ?? 0) / 2 ** 30).toFixed(2)} GiB`)
    }
    if ((opts.speed ?? 0) > 0) {
      rightParts.push(`${((opts.speed ?? 0) / 1048576).toFixed(1)} MiB/s`)
    }
    return (
      <div data-testid={opts.testId} className="pl-2 sm:pl-[52px] pr-1.5 pb-2.5 -mt-1 space-y-1.5">
        <div className="h-[3px] w-full rounded-full bg-[var(--surface-recessed)] overflow-hidden">
          <div
            className={
              tot > 0
                ? 'h-full rounded-full bg-amber-400 transition-[width] duration-300'
                : 'h-full w-1/3 rounded-full bg-amber-400/80 animate-pulse'
            }
            style={tot > 0 ? { width: `${pct}%` } : undefined}
          />
        </div>
        <div className="flex items-center justify-between gap-3 text-[11.5px] text-[var(--ink-muted)]">
          <span className="truncate">{labelText}</span>
          {rightParts.length > 0 && (
            <span className="font-mono-tabular whitespace-nowrap shrink-0">
              {rightParts.join(' · ')}
            </span>
          )}
        </div>
      </div>
    )
  }
  const flashStatusTone =
    error || s.error || (fpTask?.bits === selectedBits && fpTask.error)
      ? 'error'
      : selectedDownloading || maintaining
        ? 'active'
        : isFlashRunning
          ? 'running'
          : !s.installed || showPrecisionAction || paused
            ? 'warn'
            : undefined

  return (
    <>
      <section aria-labelledby="model-family-ACE" className="model-family song-family">
        <h3 id="model-family-ACE" className="model-family-title">
          {zh ? 'ACE 系列' : 'ACE family'}
        </h3>
        <div>
          <div className="song-model-row">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="text-sm font-semibold text-ink-primary">ACE Music V1 Flash</span>
                {precisionSwitcher}
              </div>
              <div className="mt-0.5 text-[12.5px] text-ink-muted truncate">
                {zh ? '流式试听、乐谱与分段重做' : 'Streaming, scores and retakes'} · {s.backend.toUpperCase()}
                {s.installed
                  ? ` · ${bitsLabel(isFlashRunning && s.runningFlashBits ? s.runningFlashBits : activeBits)}`
                  : s.flashPlan?.remaining
                    ? ` · ${((s.flashPlan.remaining ?? 0) / 2 ** 30).toFixed(2)} GiB`
                    : ''}
              </div>
              {isFlashRunning && s.mlxMemory && (
                <div className="mt-1 break-words font-mono-tabular text-[11.5px] text-ink-muted">
                  {zh ? 'Flash 音频 MLX · 活跃' : 'Flash audio MLX · Active'} {s.mlxMemory.active} MiB ·{' '}
                  {zh ? '缓存' : 'Cache'} {s.mlxMemory.cache} MiB · {zh ? '峰值' : 'Peak'} {s.mlxMemory.peak} MiB
                </div>
              )}
            </div>
            <span
              role="status"
              data-tone={flashStatusTone}
              className={flashStatusTone === 'error' ? 'min-w-0 break-words' : 'whitespace-nowrap'}
            >
              {showPrecisionAction
                ? error || fpStatusText
                : error ||
                  s.error ||
                  taskLabel ||
                  (isFlashRunning
                    ? zh
                      ? ({ ready: '运行中', warming: '预热中', loading: '加载中' } as Record<string, string>)[
                          s.readiness
                        ] || s.readiness
                      : s.readiness
                    : s.installed
                      ? zh
                        ? '已就绪'
                        : 'Ready'
                      : zh
                        ? '未下载'
                        : 'Missing')}
            </span>
            <div className="song-model-actions">
              {showPrecisionAction ? (
                <>
                  {precisionActionButton}
                  <span className="w-7 shrink-0" aria-hidden="true" />
                </>
              ) : maintaining ? (
                <>
                  <button
                    type="button"
                    disabled={pending || s.busy || task?.paused || task?.stage === 'publishing'}
                    onClick={() => act('models/pause')}
                    className={MODEL_BTN_NEUTRAL}
                  >
                    <Pause className="w-3 h-3" />
                    <span>{zh ? '暂停' : 'Pause'}</span>
                  </button>
                  <span className="w-7 shrink-0" aria-hidden="true" />
                </>
              ) : !s.installed ? (
                <>
                  <button
                    type="button"
                    disabled={pending || s.busy || s.installing}
                    onClick={install}
                    className={MODEL_BTN_DOWNLOAD}
                  >
                    {paused ? <Play className="w-3 h-3" /> : <Download className="w-3 h-3" />}
                    <span>{paused ? (zh ? '继续' : 'Resume') : zh ? '安装' : 'Install'}</span>
                  </button>
                  <span className="w-7 shrink-0" aria-hidden="true" />
                </>
              ) : (
                <>
                  {!isFlashSelected ? (
                    <button
                      type="button"
                      disabled={pending || s.busy}
                      onClick={() => {
                        selectSongEngine('flash_native')
                        onNotify?.(
                          zh ? '已切换写歌引擎为 ACE Music V1 Flash' : 'Song engine set to ACE Music V1 Flash',
                          'success',
                        )
                      }}
                      className={MODEL_BTN_NEUTRAL}
                    >
                      <span>{zh ? '选用' : 'Select'}</span>
                    </button>
                  ) : isFlashRunning ? (
                    <button
                      type="button"
                      disabled={pending || s.busy}
                      onClick={() => act('release')}
                      className={MODEL_BTN_NEUTRAL}
                    >
                      <Power className="w-3 h-3" />
                      <span>{zh ? '释放内存' : 'Free RAM'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={pending || s.busy || s.installing}
                      onClick={() => act('start', {})}
                      className={MODEL_BTN_NEUTRAL}
                    >
                      <Flame className="w-3 h-3 text-ink-muted" />
                      <span>{zh ? '提前加载' : 'Preload'}</span>
                    </button>
                  )}
                  {(selectedBits === 8 || selectedBits === 16) && precisionRemoval && !s.running && !s.installing ? (
                    <button
                      type="button"
                      data-testid="flash-precision-delete"
                      disabled={pending || s.busy}
                      onClick={() => void handleNativeTrash(precisionRemoval)}
                      title={zh ? `卸载 Flash ${bitsLabel(selectedBits)}` : `Remove Flash ${bitsLabel(selectedBits)}`}
                      aria-label={zh ? `卸载 Flash ${bitsLabel(selectedBits)}` : `Remove Flash ${bitsLabel(selectedBits)}`}
                      className={MODEL_GHOST_TRASH_CLS}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <span className="w-7 shrink-0" aria-hidden="true" />
                  )}
                </>
              )}
            </div>
          </div>
          {selectedDownloading &&
            fpTask &&
            renderNativeProgressBar(
              zh ? `正在下载 Flash ${bitsLabel(selectedBits)} 权重…` : `Downloading Flash ${bitsLabel(selectedBits)}…`,
              { done: fpTask.done, total: fpTask.total, speed: s.speed, testId: 'flash-download-progress' },
            )}
          {maintaining &&
            task &&
            renderNativeProgressBar(
              zh ? '正在下载 Flash 基础模型…' : 'Downloading Flash base model…',
              { done: task.done, total: task.total, speed: s.speed, testId: 'flash-base-progress' },
            )}
        </div>
        <StepSettings
          key={(s.modelsPath ?? '') + ':' + (s.storageTask?.stage ?? '')}
          task={s.stepTask}
          download={s.download}
          speed={s.speed}
          zh={zh}
          sound={sound}
          installing={!!s.installing}
          busy={s.busy || pending}
          running={s.running}
          isRunningStep={isStepRunning}
          mlxMemory={isStepRunning ? s.mlxMemory : undefined}
          onRelease={() => void act('release')}
          removal={stepRemoval}
          onRemove={handleNativeTrash}
          removing={pending}
        />
      </section>
      {s.yuePlan && (
        <section aria-labelledby="model-family-YuE" className="model-family song-family">
          <h3 id="model-family-YuE" className="model-family-title">
            {zh ? 'YuE 系列' : 'YuE family'}
          </h3>
          <div>
            <div className="song-model-row">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-ink-primary">YuE2</div>
                <div className="mt-0.5 text-[12.5px] text-ink-muted truncate">
                  {zh
                    ? '整曲生成 · CC BY-NC 4.0，个人创作者另有授权'
                    : 'Whole song · CC BY-NC 4.0 with additional individual creator permissions'}
                </div>
                {isYueRunning && s.mlxMemory && (
                  <div className="mt-1 break-words font-mono-tabular text-[11.5px] text-ink-muted">
                    YuE2 MLX · {zh ? '活跃' : 'Active'} {s.mlxMemory.active} MiB · {zh ? '缓存' : 'Cache'}{' '}
                    {s.mlxMemory.cache} MiB
                  </div>
                )}
              </div>
              <span
                role="status"
                data-tone={
                  s.yueError
                    ? 'error'
                    : s.yueDownloading
                      ? 'active'
                      : isYueRunning
                        ? 'running'
                        : !s.yuePlan.ready
                          ? 'warn'
                          : undefined
                }
                className={s.yueError ? 'min-w-0 break-words' : 'whitespace-nowrap'}
              >
                {isYueRunning
                  ? zh
                    ? '运行中'
                    : 'Active'
                  : s.yuePlan.ready
                    ? zh
                      ? '已就绪'
                      : 'Ready'
                    : s.yueError
                      ? s.yueError
                      : s.yueDownloading
                        ? zh
                          ? '下载中'
                          : 'Downloading'
                        : `${s.yuePaused || s.yuePlan.partial ? (zh ? '已暂停' : 'Paused') : zh ? '未下载' : 'Missing'} · ${(s.yuePlan.remaining / 2 ** 30).toFixed(2)} GiB`}
              </span>
              <div className="song-model-actions">
                {!s.yuePlan.ready || s.yueDownloading ? (
                  <>
                    <button
                      type="button"
                      disabled={pending || (!s.yueDownloading && (s.busy || s.running || s.installing))}
                      onClick={() => (s.yueDownloading ? act('models/pause') : act('models/install', { model: 'yue2' }))}
                      className={s.yueDownloading ? MODEL_BTN_NEUTRAL : MODEL_BTN_DOWNLOAD}
                    >
                      {s.yueDownloading ? (
                        <Pause className="w-3 h-3" />
                      ) : s.yuePaused || s.yuePlan.partial ? (
                        <Play className="w-3 h-3" />
                      ) : (
                        <Download className="w-3 h-3" />
                      )}
                      <span>
                        {s.yueDownloading
                          ? zh
                            ? '暂停下载'
                            : 'Pause'
                          : s.yuePaused || s.yuePlan.partial
                            ? zh
                              ? '继续下载'
                              : 'Resume'
                            : zh
                              ? '下载'
                              : 'Download'}
                      </span>
                    </button>
                    <span className="w-7 shrink-0" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    {isYueRunning ? (
                      <button
                        type="button"
                        disabled={pending || s.busy}
                        onClick={() => act('release')}
                        className={MODEL_BTN_NEUTRAL}
                      >
                        <Power className="w-3 h-3" />
                        <span>{zh ? '释放内存' : 'Free RAM'}</span>
                      </button>
                    ) : isYueSelected ? (
                      <button
                        type="button"
                        disabled={pending || s.busy || s.installing}
                        onClick={() => act('start', { yue2: true })}
                        className={MODEL_BTN_NEUTRAL}
                      >
                        <Flame className="w-3 h-3 text-ink-muted" />
                        <span>{zh ? '提前加载' : 'Preload'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={pending || s.busy}
                        onClick={() => {
                          selectSongEngine('yue2_native')
                          onNotify?.(zh ? '已切换写歌引擎为 YuE2' : 'Song engine set to YuE2', 'success')
                        }}
                        className={MODEL_BTN_NEUTRAL}
                      >
                        <span>{zh ? '选用' : 'Select'}</span>
                      </button>
                    )}
                    {yueRemoval && !s.running && !s.installing ? (
                      <button
                        type="button"
                        data-testid="yue2-delete"
                        disabled={pending || s.busy}
                        onClick={() => void handleNativeTrash(yueRemoval)}
                        title={zh ? '卸载 YuE2' : 'Remove YuE2'}
                        aria-label={zh ? '卸载 YuE2' : 'Remove YuE2'}
                        className={MODEL_GHOST_TRASH_CLS}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <span className="w-7 shrink-0" aria-hidden="true" />
                    )}
                  </>
                )}
              </div>
            </div>
            {s.yueDownloading &&
              renderNativeProgressBar(
                zh ? '正在下载 YuE2 权重…' : 'Downloading YuE2…',
                { remaining: s.yuePlan.remaining, speed: s.speed, testId: 'yue-download-progress' },
              )}
          </div>
        </section>
      )}
      <div className="native-management">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <NativeStorage zh={zh} sound={sound} status={s} storageInfo={storageInfo} />
          </div>
          <div className="pt-2">
            {runtime && s.canMaintain && !s.running && !maintaining && (!paused || ready) && (
              <button
                type="button"
                disabled={pending || s.busy || s.installing}
                onClick={paused ? install : repair}
                className={MODEL_BTN_GHOST}
              >
                {paused
                  ? zh
                    ? '继续'
                    : 'Resume'
                  : s.updateAvailable
                    ? zh
                      ? '更新引擎'
                      : 'Update engine'
                    : zh
                      ? '校验并修复引擎'
                      : 'Verify & repair engine'}
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
