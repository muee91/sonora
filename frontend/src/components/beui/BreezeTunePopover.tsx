import { useState } from 'react'
import { ArrowLeft, BookOpenCheck, ChevronDown, Dices, Plus, SlidersHorizontal, X } from 'lucide-react'
import { Drawer } from '@/components/motion/drawer'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import { DEFAULT_POLYPHONE_RULES } from '../../lib/storage'
import { resolveSpeechCapabilities } from '../../lib/speechCapabilities'
import type { BreezeTuning, EngineId, Locale } from '../../types'
import {
  STUDIO_DRAWER_BACKDROP_CLS,
  STUDIO_DRAWER_BODY_CLS,
  STUDIO_DRAWER_CLOSE_CLS,
  STUDIO_DRAWER_HEADER_CLS,
  STUDIO_DRAWER_INPUT_CLS,
  STUDIO_DRAWER_PANEL_CLS,
  STUDIO_DRAWER_SECTION_DIVIDER_CLS,
  STUDIO_DRAWER_SUBTITLE_CLS,
  STUDIO_DRAWER_TITLE_CLS,
} from './drawer-styles'
import { LoraPopoverRow } from './LoraSelector'
import { playUiSound } from './uiSound'

export interface BreezeTunePopoverProps {
  tuning: BreezeTuning
  onChange: (next: BreezeTuning) => void
  locale: Locale
  engine?: EngineId
  soundEnabled?: boolean
  align?: 'left' | 'right'
  fullWidth?: boolean
  /** When provided, toggles an in-place inspector panel instead of opening a floating Drawer. */
  onRequestPanel?: () => void
  panelActive?: boolean
}

const BREEZE_CFG_PRESETS = [
  { labelZh: '自动 (1.3 / 2.4)', labelEn: 'Auto (1.3 / 2.4)', hintZh: '克隆 1.3 · 造音 2.4', hintEn: '1.3 clone · 2.4 design', mode: 'auto' as const, cfg: 1.3 },
  { labelZh: '1.2 自然克隆', labelEn: '1.2 Natural', hintZh: '播客与纪录片', hintEn: 'Podcast & doc', mode: 'custom' as const, cfg: 1.2 },
  { labelZh: '1.6 情绪均衡', labelEn: '1.6 Balanced', hintZh: '口播与有声书', hintEn: 'Vlog & stories', mode: 'custom' as const, cfg: 1.6 },
  { labelZh: '2.4 造音表现', labelEn: '2.4 Design', hintZh: '戏剧与文字造音', hintEn: 'Drama & design', mode: 'custom' as const, cfg: 2.4 },
]

const VOXCPM_CFG_PRESETS = [
  { labelZh: '自动 (2.0)', labelEn: 'Auto (2.0)', hintZh: '48kHz 默认平衡', hintEn: '48kHz default balance', mode: 'auto' as const, cfg: 2.0 },
  { labelZh: '1.4 自然松弛', labelEn: '1.4 Natural', hintZh: '贴耳对话感', hintEn: 'Conversational tone', mode: 'custom' as const, cfg: 1.4 },
  { labelZh: '2.0 清晰均衡', labelEn: '2.0 Balanced', hintZh: '可控克隆推荐', hintEn: 'Controllable clone pick', mode: 'custom' as const, cfg: 2.0 },
  { labelZh: '3.0 强风格引导', labelEn: '3.0 Expressive', hintZh: '造音与强人设前缀', hintEn: 'Strong style prefix', mode: 'custom' as const, cfg: 3.0 },
]

const QUICK_POLYPHONES: [string, string][] = [
  ['重新', '崇新'],
  ['音调', '音掉'],
  ['同行', '同航'],
  ['重做', '崇做'],
  ['配乐', '配月'],
]

export interface BreezeTunePanelProps {
  tuning: BreezeTuning
  onChange: (next: BreezeTuning) => void
  locale: Locale
  engine?: EngineId
  soundEnabled?: boolean
  onClose: () => void
  inline?: boolean
}

export function BreezeTunePanel({
  tuning,
  onChange,
  locale,
  engine = 'breeze-tts-2',
  soundEnabled = true,
  onClose,
  inline = false,
}: BreezeTunePanelProps) {
  const [polyOpen, setPolyOpen] = useState(true)
  const [newSrc, setNewSrc] = useState('')
  const [newDst, setNewDst] = useState('')
  const isZh = locale === 'zh'
  const caps = resolveSpeechCapabilities(engine)
  const isVoxCpm = engine === 'voxcpm2'
  const cfgPresets = isVoxCpm ? VOXCPM_CFG_PRESETS : BREEZE_CFG_PRESETS
  const cfgMin = caps.guidanceMin
  const cfgMax = caps.guidanceMax
  const polyEnabled = tuning.polyphoneFixEnabled !== false
  const polyRules =
    tuning.polyphoneRules !== undefined
      ? tuning.polyphoneRules
      : DEFAULT_POLYPHONE_RULES
  const polyCount = Object.keys(polyRules).length
  const availableQuickPolys = QUICK_POLYPHONES.filter(([src]) => !(src in polyRules))

  const addPolyRule = (srcRaw = newSrc, dstRaw = newDst) => {
    const s = srcRaw.trim()
    const d = dstRaw.trim()
    if (!s || !d || s === d) return
    playUiSound('tick', soundEnabled)
    onChange({
      ...tuning,
      polyphoneFixEnabled: true,
      polyphoneRules: { ...polyRules, [s]: d },
    })
    if (srcRaw === newSrc) {
      setNewSrc('')
      setNewDst('')
    }
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className={STUDIO_DRAWER_HEADER_CLS}>
        <div className="min-w-0 pr-1">
          <div className="flex items-center gap-2">
            {inline && (
              <button
                type="button"
                aria-label={isZh ? '返回生成与试听' : 'Back to Takes'}
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  onClose()
                }}
                className="w-6.5 h-6.5 -ml-1 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h2 className={STUDIO_DRAWER_TITLE_CLS}>
              {caps.supportsGuidanceScale
                ? isZh ? '语气表现力与复现微调' : 'Delivery & Seed Fine-Tuning'
                : isZh ? '模型微调与 LoRA' : 'Model & LoRA Tuning'}
            </h2>
          </div>
          <p className={STUDIO_DRAWER_SUBTITLE_CLS}>
            {caps.supportsGuidanceScale
              ? isZh ? '调节语气贴合程度（CFG）与固定复现编号（Seed）' : 'Control expression strength (CFG) & repeatable seed'
              : caps.supportsSeed
                ? isZh ? '调节随机种子（Seed）与本地 LoRA 适配器' : 'Configure reproducible seed & local LoRA adapter'
                : isZh ? '挂载本地 LoRA 适配器并调节强度' : 'Mount a local LoRA adapter and adjust its scale'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {caps.supportsGuidanceScale && (
          <span className="whitespace-nowrap font-mono-tabular text-[11px] px-2 py-0.5 rounded-[5px] bg-[var(--surface-inner)] text-[var(--ink-secondary)] border border-[var(--border-subtle)]">
            {tuning.mode === 'auto' ? (isZh ? '自动' : 'AUTO') : `CFG ${tuning.cfg.toFixed(1)}`}
          </span>
          )}
          <button
            type="button"
            aria-label={inline ? (isZh ? '返回生成与试听' : 'Close panel') : isZh ? '关闭' : 'Close'}
            onClick={() => {
              playUiSound('tap', soundEnabled)
              onClose()
            }}
            className={STUDIO_DRAWER_CLOSE_CLS}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className={STUDIO_DRAWER_BODY_CLS}>
        {caps.supportsGuidanceScale && (
        <>
        <section className="space-y-2.5">
          <div className="studio-section-label">
            {isZh ? '快捷档位' : 'Presets'}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {cfgPresets.map((preset) => {
              const isSelected =
                preset.mode === 'auto'
                  ? tuning.mode === 'auto'
                  : tuning.mode === 'custom' && Math.abs(tuning.cfg - preset.cfg) < 0.05
              return (
                <button
                  key={preset.labelEn}
                  type="button"
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    onChange({
                      ...tuning,
                      mode: preset.mode,
                      cfg: preset.cfg,
                    })
                  }}
                  className={`px-3 py-2 rounded-[6px] text-left border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--surface-hover)] text-[var(--ink-primary)] border-[var(--border-strong)]'
                      : 'bg-transparent text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <div className="text-[12.5px] font-medium leading-4">
                    {isZh ? preset.labelZh : preset.labelEn}
                  </div>
                  <div className="text-[11px] text-[var(--ink-muted)] mt-1 leading-3.5">
                    {isZh ? preset.hintZh : preset.hintEn}
                  </div>
                </button>
              )
            })}
          </div>
        </section>

        <section className={STUDIO_DRAWER_SECTION_DIVIDER_CLS}>
          <InlineSlider
            label={isZh ? '语气表现力（CFG 引导）' : 'Expression Strength (CFG)'}
            aria-label={isZh ? '表现力引导 (CFG)' : 'CFG Guidance Scale'}
            min={cfgMin}
            max={cfgMax}
            step={0.1}
            value={Math.max(cfgMin, Math.min(cfgMax, tuning.cfg))}
            onValueChange={(v) =>
              onChange({
                ...tuning,
                mode: 'custom',
                cfg: v,
              })
            }
            format={(v) =>
              tuning.mode === 'auto'
                ? isZh
                  ? '自动'
                  : 'Auto'
                : v.toFixed(1)
            }
            className={tuning.mode === 'auto' ? 'opacity-70' : ''}
          />
          <div className="relative h-4 mt-1 mx-2 font-mono-tabular text-[11px] text-[var(--ink-muted)]">
            <span className="absolute left-0">{cfgMin.toFixed(1)}</span>
            <span className="absolute left-[28%] -translate-x-1/2 text-[var(--signal-accent)]">
              {isVoxCpm ? '2.0' : '1.6'}
            </span>
            <span className="absolute right-0">{cfgMax.toFixed(1)}</span>
          </div>
        </section>
        </>
        )}

        {caps.supportsSeed && (
        <section className={`space-y-2.5 ${caps.supportsGuidanceScale ? STUDIO_DRAWER_SECTION_DIVIDER_CLS : ''}`}>
          <div className="flex items-center justify-between text-[12px]">
            <span className="studio-section-label" title={isZh ? '填同一数字可复现完全一致的语气发挥' : 'Same number reproduces the same delivery'}>
              {isZh ? '随机编号 (Seed · 复现发挥)' : 'Random Seed (Reproducible)'}
            </span>
            {tuning.seed !== null && (
              <button
                type="button"
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  onChange({ ...tuning, seed: null })
                }}
                className="text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
              >
                {isZh ? '恢复随机' : 'Reset'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              value={tuning.seed ?? ''}
              placeholder={isZh ? '留空为每次随机' : 'Random each run'}
              onChange={(e) => {
                const raw = e.target.value.trim()
                onChange({
                  ...tuning,
                  seed: raw === '' ? null : Math.max(0, Number(raw) || 0),
                })
              }}
              className={`flex-1 font-mono-tabular ${STUDIO_DRAWER_INPUT_CLS}`}
            />
            <button
              type="button"
              title={isZh ? '随机锁定一个种子' : 'Lock random seed'}
              onClick={() => {
                playUiSound('tick', soundEnabled)
                onChange({ ...tuning, seed: Math.floor(10000 + Math.random() * 89999) })
              }}
              className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-[6px] bg-[var(--surface-inner)] border border-[var(--border-default)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
            >
              <Dices className="w-4 h-4" />
            </button>
          </div>
        </section>
        )}

        {caps.supportsLora && caps.loraFamily && (
        <section className={caps.supportsGuidanceScale || caps.supportsSeed ? STUDIO_DRAWER_SECTION_DIVIDER_CLS : ''}>
          <LoraPopoverRow
            family={caps.loraFamily}
            loraPath={tuning.loraPath || ''}
            loraScale={tuning.loraScale ?? 1.0}
            onChange={({ loraPath, loraScale }) =>
              onChange({
                ...tuning,
                loraPath,
                loraScale,
              })
            }
            isZh={isZh}
            soundEnabled={soundEnabled}
          />
        </section>
        )}

        {caps.supportsPolyphoneFixes && (
        <section className={`space-y-3 ${STUDIO_DRAWER_SECTION_DIVIDER_CLS}`}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                playUiSound('tick', soundEnabled)
                setPolyOpen((v) => !v)
              }}
              className="flex items-center gap-2 text-left cursor-pointer group"
            >
              <BookOpenCheck className="w-4 h-4 text-[var(--mod-sfx)] shrink-0" />
              <span className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                {isZh ? '多音字读音纠偏' : 'Polyphone Fixes'}
              </span>
              <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)]">
                ({polyCount})
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[var(--ink-muted)] transition-transform ${polyOpen ? 'rotate-180' : ''}`}
              />
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={polyEnabled}
              aria-label={isZh ? '开关多音字纠偏' : 'Toggle polyphone fixes'}
              onClick={() => {
                playUiSound('switch', soundEnabled)
                onChange({ ...tuning, polyphoneFixEnabled: !polyEnabled })
              }}
              className={`relative w-9 h-5 rounded-full flex items-center px-0.5 transition-colors cursor-pointer ${
                polyEnabled ? 'bg-[var(--mod-sfx)]' : 'bg-[var(--surface-inner)] border border-[var(--border-default)]'
              }`}
            >
              <span
                className={`w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${
                  polyEnabled ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {polyOpen && (
            <div className="space-y-3">
              <p className="text-[11.5px] text-[var(--ink-muted)] leading-relaxed">
                {isZh
                  ? '仅合成时替换为同音字，保留原台词文本与字幕。'
                  : 'Replaces pronunciation before TTS only; preserves script & SRT.'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(polyRules).map(([src, dst]) => (
                  <span
                    key={src}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[var(--surface-inner)] border border-[var(--border-subtle)] text-[11.5px] text-[var(--ink-primary)]"
                  >
                    <span>{src}</span>
                    <span className="text-[var(--mod-sfx)]">→</span>
                    <span>{dst}</span>
                    <button
                      type="button"
                      aria-label={isZh ? `移除规则 ${src}` : `Remove ${src}`}
                      onClick={() => {
                        const next = { ...polyRules }
                        delete next[src]
                        onChange({ ...tuning, polyphoneRules: next })
                      }}
                      className="w-5 h-5 -mr-1 inline-flex items-center justify-center rounded-[4px] text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>

              {isZh && availableQuickPolys.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[var(--ink-muted)]">一键补充常用易错词</div>
                  <div className="flex flex-wrap gap-1.5">
                    {availableQuickPolys.map(([src, dst]) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => addPolyRule(src, dst)}
                        className="h-6.5 px-2 rounded-[5px] bg-transparent hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Plus className="w-2.5 h-2.5 text-[var(--mod-sfx)]" />
                        <span>{src}→{dst}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 pt-0.5">
                <input
                  type="text"
                  aria-label={isZh ? '多音字原词' : 'Source word'}
                  value={newSrc}
                  onChange={(e) => setNewSrc(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addPolyRule()
                    }
                  }}
                  placeholder={isZh ? '原词（如：重录）' : 'Word'}
                  className={`flex-1 min-w-0 ${STUDIO_DRAWER_INPUT_CLS}`}
                />
                <span className="text-[12px] text-[var(--ink-muted)] shrink-0">→</span>
                <input
                  type="text"
                  aria-label={isZh ? '多音字替音' : 'Pronunciation'}
                  value={newDst}
                  onChange={(e) => setNewDst(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addPolyRule()
                    }
                  }}
                  placeholder={isZh ? '替音（崇录）' : 'Sound'}
                  className={`flex-1 min-w-0 ${STUDIO_DRAWER_INPUT_CLS}`}
                />
                <button
                  type="button"
                  disabled={!newSrc.trim() || !newDst.trim() || newSrc.trim() === newDst.trim()}
                  aria-label={isZh ? '添加多音字规则' : 'Add polyphone rule'}
                  onClick={() => addPolyRule()}
                  className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-[6px] bg-[var(--surface-inner)] border border-[var(--border-default)] text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </section>
        )}
      </div>
    </div>
  )
}

export function BreezeTunePopover({
  tuning,
  onChange,
  locale,
  engine = 'breeze-tts-2',
  soundEnabled = true,
  fullWidth = false,
  onRequestPanel,
  panelActive = false,
}: BreezeTunePopoverProps) {
  const [open, setOpen] = useState(false)
  const isZh = locale === 'zh'
  const caps = resolveSpeechCapabilities(engine)
  const active = onRequestPanel ? panelActive : open
  const hasLora = Boolean(caps.supportsLora && tuning.loraPath?.trim())

  const triggerLabel = caps.supportsGuidanceScale
    ? tuning.mode === 'auto'
      ? isZh
        ? '语气微调 · 自动'
        : 'Delivery Tune · Auto'
      : isZh
        ? `语气微调 · 表现力 ${tuning.cfg.toFixed(1)}`
        : `Tune · CFG ${tuning.cfg.toFixed(1)}`
    : hasLora
      ? isZh
        ? `LoRA · ${(tuning.loraScale ?? 1.0).toFixed(2)}×`
        : `LoRA · ${(tuning.loraScale ?? 1.0).toFixed(2)}×`
      : isZh
        ? '微调 / LoRA'
        : 'Tune / LoRA'

  const isCustomized =
    (caps.supportsGuidanceScale && tuning.mode === 'custom') ||
    (caps.supportsSeed && tuning.seed !== null) ||
    hasLora

  return (
    <div className={`relative ${fullWidth ? 'w-full' : 'inline-block'}`}>
      <button
        type="button"
        aria-haspopup={onRequestPanel ? undefined : 'dialog'}
        aria-expanded={active}
        onClick={() => {
          playUiSound('tap', soundEnabled)
          if (onRequestPanel) onRequestPanel()
          else setOpen(true)
        }}
        className={`inline-flex items-center justify-between gap-2 h-8 px-2.5 rounded-[6px] text-[12px] font-medium border transition-colors cursor-pointer ${
          fullWidth ? 'w-full' : ''
        } ${
          active
            ? 'bg-[var(--control-active-bg)] text-[var(--control-active-ink)] border-[var(--control-active-border)]'
            : isCustomized
              ? 'bg-[var(--surface-inner)] text-[var(--ink-primary)] border-[var(--border-default)] hover:border-[var(--border-strong)]'
              : 'bg-[var(--surface-inner)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          {!active && isCustomized && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-[var(--signal-accent)] shrink-0"
              aria-hidden="true"
            />
          )}
          <SlidersHorizontal
            className={`w-3.5 h-3.5 ${active ? 'text-current' : 'text-[var(--ink-muted)]'}`}
          />
          <span className="font-mono-tabular">{triggerLabel}</span>
          {caps.supportsSeed && tuning.seed !== null && (
            <span className="font-mono-tabular text-[10.5px] px-1.5 py-0.5 rounded-[4px] bg-[var(--control-active-bg)] text-[var(--control-active-ink)]">
              #{tuning.seed}
            </span>
          )}
          {hasLora && caps.supportsGuidanceScale && (
            <span className="font-mono-tabular text-[10.5px] px-1.5 py-0.5 rounded-[4px] bg-[var(--control-active-bg)] text-[var(--control-active-ink)]">
              LoRA
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[var(--ink-muted)] transition-transform duration-200 ${active ? '-rotate-90' : ''}`}
        />
      </button>

      {!onRequestPanel && (
        <Drawer
          open={open}
          onOpenChange={setOpen}
          side="right"
          ariaLabel={isZh ? 'Breeze 微调参数' : 'Breeze Fine-Tuning'}
          className={STUDIO_DRAWER_PANEL_CLS}
          backdropClassName={STUDIO_DRAWER_BACKDROP_CLS}
        >
          <BreezeTunePanel
            tuning={tuning}
            onChange={onChange}
            locale={locale}
            engine={engine}
            soundEnabled={soundEnabled}
            onClose={() => setOpen(false)}
          />
        </Drawer>
      )}
    </div>
  )
}
