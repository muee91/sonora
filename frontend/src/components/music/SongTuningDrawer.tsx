import { useRef, useState } from 'react'
import { LoraPopoverRow, PillButton, SlidingTabs, playUiSound } from '@/components/beui'
import {
  AdaptiveStepper,
  AdaptiveStepperDecrement,
  AdaptiveStepperIncrement,
  AdaptiveStepperValue,
} from '@/components/motion/adaptive-stepper'
import { Drawer } from '@/components/motion/drawer'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/motion/select'
import { Switch } from '@/components/motion/switch'
import { FlashTuning } from '@/components/music/FlashControls'
import { FlashLibrary } from '@/components/music/FlashLibrary'
import { TIME_SIG_OPTIONS } from '@/components/music/songFormatting'
import { KEY_OPTIONS } from '@/components/music/songPresets'
import { defaults as flashDefaults } from '@/components/music/useFlash'
import { type SongStudioModel } from '@/components/music/useSongStudio'
import { buildPortableSongParamsJson, parsePortableSongParamsJson } from '@/data/songPromptLibrary'
import { apiPost, safeFileStem } from '@/lib/api'
import { COPY, txt } from '@/lib/copy'
import { SONG_BPM_DEFAULT, SONG_BPM_MAX, SONG_BPM_MIN } from '@/lib/storage'
import { ArrowLeft, ChevronRight, Dices, Download, FolderOpen, Upload, X } from 'lucide-react'
import {
  STUDIO_DRAWER_BACKDROP_CLS,
  STUDIO_DRAWER_CLOSE_CLS,
  STUDIO_DRAWER_TITLE_CLS,
} from '@/components/beui/drawer-styles'

export function SongTuningPanel({
  tuning,
  inline = false,
  onClose,
}: {
  tuning: SongStudioModel['tuning']
  inline?: boolean
  onClose?: () => void
}) {
  const importFile = useRef<HTMLInputElement>(null)
  const [editing, edit] = useState<{time:number; action:'rename'|'copy'; name:string}>()
  const [confirmDelete, setConfirmDelete] = useState<number>()
  const {
    setTuneOpen, isZh, yue, isYue2Gguf, isHeartMula, isMulaCover, isAceMusic, nativeStep, flash, isNative, isAceStep, hasCustomTuning,
    soundEnabled, setBpm, setKeyscale, setTimesignature, setNegativePrompt, setRefVoiceId,
    setEnableThinking, setLmTemperature, setLmGuidanceScale, setLmTopK, setRetakeSeed,
    setLmTopP, setLmRepetitionPenalty, setSamplerMode, setAceSteps, setAceCfgSteps,
    setAceGuidanceScale, setAceShift, setRetakeVariance, setCoverNoiseStrength,
    aceTrackName, setAceTrackName, aceCompleteTrackClasses, setAceCompleteTrackClasses,
    yueCot, setYueCot, yueLyricsGuidance, setYueLyricsGuidance, yueExportSemantic, setYueExportSemantic,
    yueArLoraPath, setYueArLoraPath, yueArLoraScale, setYueArLoraScale,
    yueNarLoraPath, setYueNarLoraPath, yueNarLoraScale, setYueNarLoraScale,
    setGenerateScore, setLoopDepth, setAceMusicSampler, setAceMusicSteps, setSeed, arrangement,
    bpm, keyscale, timesignature, onOpenScore, openFlashDraft, composerMode, simpleIdea,
    stylePrompt, instrumental, lyrics, durationSec, seed, setDurationSec, onNotify,
    negativePrompt, refVoiceId, localRefVoices, enableThinking, lmTemperature, lmGuidanceScale,
    lmTopK, lmTopP, lmRepetitionPenalty, samplerMode, isAceStepNonTurbo, aceCfgSteps,
    aceGuidanceScale, aceSteps, aceShift, retakeVariance, retakeSeed, effectiveRoute,
    coverNoiseStrength, setLoraOpen, loraPath, loraScale, loraOpen, setLoraPath, setLoraStatus,
    effectiveSongModel, loraPicking, setLoraPicking, setLoraScale, loraStatus, generateScore,
    styleExpanded, loopDepth, aceMusicSampler, aceMusicSteps, state, roll, recovery, restoreDraft, recoverEntry, generating,
    localDecode, repaintStart, paramsImportRef,
    userPickedModeRef, setComposerMode, setStylePrompt, setInstrumental, setLyrics, setLanguage,
    applyAceTuning, aiDraftTitle, language, aceTuning,
  } = tuning
  const closePanel = () => (onClose ? onClose() : setTuneOpen(false))
  return (
    <div className="flex flex-col h-full min-h-0 gap-3">
      <div className={`shrink-0 ${inline ? 'pb-3.5' : 'px-0 pb-3'} border-b border-[var(--border-subtle)] flex items-start justify-between gap-2`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {inline && (
              <button
                type="button"
                aria-label={isZh ? '返回最近作品' : 'Back to Recent Tracks'}
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  closePanel()
                }}
                className="w-6.5 h-6.5 -ml-1 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h2 className={STUDIO_DRAWER_TITLE_CLS}>
              {isZh ? '编曲与生成微调' : 'Arrangement Tuning'}
            </h2>
          </div>
          <div className="text-[12px] text-[var(--ink-muted)] mt-1 leading-relaxed">
            {yue
              ? (isZh ? '参考乐谱 · 整曲生成' : 'Reference score · whole song')
              : isYue2Gguf
                ? (isZh ? 'YuE2 GGUF · CoT 提示、歌词引导、语义导出与 AR/NAR LoRA' : 'YuE2 GGUF · CoT, lyrics guidance, semantic export & AR/NAR LoRA')
                : isHeartMula
                  ? (isZh ? 'HeartMuLa 3B · 轻量写歌（种子与结构微调）' : 'HeartMuLa 3B · Compact song generation')
                  : isMulaCover
                    ? (isZh ? 'MuLaCover · 旋律参考改编与重编' : 'MuLaCover · Reference melody cover')
                    : nativeStep ? `LM ${flash.recipe?.lm} · ${flash.recipe?.dit}` : isNative ? (isZh?'编曲计划、流式试听与乐谱':'Plan, live preview and score') : isAceStep
                      ? isZh
                        ? 'BPM、调性、拍号、负向词、音轨定向、音色参考与种子'
                        : 'BPM, key, time sig, negative prompt, track steering, ref & seed'
                      : isZh
                        ? 'ABC 先谱曲、思考循环深度、采样器与步数'
                        : 'ABC score, loop depth, sampler & steps'}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {hasCustomTuning && (
            <button
              type="button"
              onClick={() => {
                playUiSound('tap', soundEnabled)
                if (isNative) {
                  if (yue) {
                    flash.setYueMode('full')
                    flash.setYueScore('')
                    flash.setYueBatch(1)
                  } else flash.setOptions((prev) => ({ ...flashDefaults, streaming: prev.streaming }))
                  setBpm('')
                  setKeyscale('')
                  setTimesignature('')
                } else if (isAceStep) {
                  setBpm('')
                  setKeyscale('')
                  setTimesignature('')
                  setNegativePrompt('')
                  setRefVoiceId('')
                  setEnableThinking(true)
                  setLmTemperature(0.85)
                  setLmGuidanceScale(2.0)
                  setLmTopK(0)
                  setRetakeSeed('')
                  setLmTopP(0.9)
                  setLmRepetitionPenalty(1.0)
                  setSamplerMode('euler')
                  setAceSteps(8)
                  setAceCfgSteps(32)
                  setAceGuidanceScale(7.0)
                  setAceShift(3.0)
                  setRetakeVariance(0.0)
                  setCoverNoiseStrength(0.0)
                  setAceTrackName('')
                  setAceCompleteTrackClasses([])
                  setLoraPath('')
                  setLoraScale(1.0)
                  setLoraStatus(null)
                  flash.setStepBatch(1)
                } else if (isYue2Gguf) {
                  setYueCot('full')
                  setYueLyricsGuidance(1.0)
                  setYueExportSemantic(false)
                  setYueArLoraPath('')
                  setYueArLoraScale(1.0)
                  setYueNarLoraPath('')
                  setYueNarLoraScale(1.0)
                } else if (isAceMusic) {
                  setGenerateScore(false)
                  setLoopDepth(2)
                  setAceMusicSampler('ab3')
                  setAceMusicSteps(15)
                }
                setSeed('')
              }}
              className="text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer px-1.5 py-0.5 rounded-[5px] hover:bg-[var(--surface-hover)]"
            >
              {isZh ? '重置' : 'Reset'}
            </button>
          )}
          <button
            type="button"
            aria-label={isZh ? '关闭' : 'Close'}
            onClick={() => {
              playUiSound('tap', soundEnabled)
              closePanel()
            }}
            className={STUDIO_DRAWER_CLOSE_CLS}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
      <div className="space-y-3 flex-1 min-h-0 overflow-y-auto pr-1 subtle-scroll">

          {arrangement && (
            <>
              <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11.5px] font-medium text-[var(--ink-primary)]">BPM</div>
                  <div className="text-[11px] text-[var(--ink-muted)]">
                    {bpm ? `${bpm} BPM` : isZh ? '当前：自动' : 'Current: Auto'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <AdaptiveStepper
                    size="sm"
                    min={SONG_BPM_MIN}
                    max={SONG_BPM_MAX}
                    step={2}
                    value={
                      bpm
                        ? Math.min(SONG_BPM_MAX, Math.max(SONG_BPM_MIN, Number(bpm) || SONG_BPM_DEFAULT))
                        : SONG_BPM_DEFAULT
                    }
                    onValueChange={(v) => setBpm(String(v))}
                    aria-label={txt(COPY.a11y.bpmField, isZh)}
                  >
                    <AdaptiveStepperDecrement />
                    <AdaptiveStepperValue>{bpm ? Number(bpm) : isZh ? '自动' : 'Auto'}</AdaptiveStepperValue>
                    <AdaptiveStepperIncrement />
                  </AdaptiveStepper>
                  {bpm && (
                    <button
                      type="button"
                      onClick={() => setBpm('')}
                      className="h-7 px-2 rounded-[6px] text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
                    >
                      {isZh ? '自动' : 'Auto'}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2">
                  <label className="block text-[11px] text-[var(--ink-muted)] mb-1">
                    {isZh ? '调性 Key' : 'Key'}
                  </label>
                  <Select value={keyscale} onValueChange={setKeyscale}>
                    <SelectTrigger className="h-8 px-2.5 rounded-[6px] bg-[var(--surface-card)] border-[var(--border-default)] text-[11.5px]">
                      <SelectValue placeholder={isZh ? '自动' : 'Auto'} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">{isZh ? '自动' : 'Auto'}</SelectItem>
                      {KEY_OPTIONS.filter(Boolean).map((k) => (
                        <SelectItem key={k} value={k}>
                          {k}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2">
                  <label className="block text-[11px] text-[var(--ink-muted)] mb-1">
                    {isZh ? '拍号' : 'Time Sig'}
                  </label>
                  <Select value={timesignature} onValueChange={setTimesignature}>
                    <SelectTrigger
                      aria-label={isZh ? '拍号' : 'Time Signature'}
                      className="h-8 px-2.5 rounded-[6px] bg-[var(--surface-card)] border-[var(--border-default)] font-mono-tabular text-[11.5px]"
                    >
                      <SelectValue placeholder={isZh ? '自动' : 'Auto'} />
                    </SelectTrigger>
                    <SelectContent>
                      {TIME_SIG_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value || 'auto'} value={opt.value}>
                          {isZh ? opt.labelZh : opt.labelEn}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

            </>
          )}
          {yue ? <div className="space-y-3">
            <SlidingTabs layoutId="yue-mode" ariaLabel={isZh ? '乐谱模式' : 'Score mode'} size="xs" soundEnabled={soundEnabled}
              value={flash.yueMode} onChange={flash.setYueMode}
              options={[
                {value:'full', label:isZh ? '旋律与和弦' : 'Melody + chords'},
                {value:'melody', label:isZh ? '仅旋律' : 'Melody'},
                {value:'off', label:isZh ? '无谱直出' : 'No score'},
              ]}/>
            {flash.yueMode !== 'off' && <>
              <label className="block text-xs text-ink-muted">
                {isZh ? '参考乐谱 · ABC（可选）' : 'Reference score · ABC (optional)'}
                <textarea rows={3} maxLength={32000} placeholder="X:1" className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-inner p-2 font-mono text-ink-primary"
                  value={flash.yueScore} onChange={e => flash.setYueScore(e.target.value)}/>
              </label>
              {onOpenScore && flash.yueScore.trim() && <PillButton soundEnabled={soundEnabled} size="xs" onClick={() => openFlashDraft(flash.yueScore)}>
                {isZh ? '编辑乐谱' : 'Edit score'}
              </PillButton>}
            </>}
            <InlineSlider label={isZh ? '生成版本数 · 整曲完成后试听' : 'Versions · listen after rendering'}
              min={1} max={4} step={1} value={flash.yueBatch} onValueChange={flash.setYueBatch} format={String}/>
          </div> : nativeStep ? <div className="space-y-3">
            <InlineSlider
              label={isZh ? '生成版本数 · 依次生成，仅试听首版' : 'Versions · sequential, preview first only'}
              min={1} max={4} step={1} value={flash.stepBatch}
              onValueChange={flash.setStepBatch} format={String}
            />
            <div className="flex items-center justify-between text-[12px] text-[var(--ink-primary)]">
              <span>{isZh ? '边生成边听（流式试听）' : 'Live preview (streaming)'}</span>
              <Switch
                size="sm"
                ariaLabel={isZh ? '边生成边听（流式试听）' : 'Live preview (streaming)'}
                checked={flash.options.streaming}
                onCheckedChange={(v) => {
                  playUiSound('switch', soundEnabled)
                  flash.setOptions((prev) => ({ ...prev, streaming: v }))
                  if (!v) flash.mute()
                }}
              />
            </div>
          </div> : isNative ? <FlashTuning flash={flash} zh={isZh} sound={soundEnabled} edit={openFlashDraft}
            preview={async(scoreOnly = false)=>{
            try {
              const {plan,abc,stopped,seed:plannedSeed}=await flash.run({
                caption:composerMode==='simple' && simpleIdea.trim()?simpleIdea.trim():stylePrompt,
                lyrics:instrumental || composerMode==='simple'?'':lyrics, duration:durationSec>0?durationSec:undefined,
                seed:seed.trim()?Number(seed):undefined,
                bpm: bpm && scoreOnly ? Number(bpm) : undefined,
                keyscale: scoreOnly && keyscale ? keyscale : undefined,
                timesignature: scoreOnly && timesignature ? Number(timesignature) : undefined,
              },()=>{},true,scoreOnly)
              if (stopped) return
              if (scoreOnly && abc) {
                if (!flash.options.score.trim()) flash.setOptions(prev => ({...prev, score:abc, abc:true}))
                openFlashDraft(abc)
              }
              if (plan.bpm) setBpm(String(plan.bpm))
              if (plan.keyscale) setKeyscale(plan.keyscale)
              if (plan.timesignature) setTimesignature(String(plan.timesignature))
              if (plan.duration) setDurationSec(plan.duration)
              if (plannedSeed!=null) setSeed(String(plannedSeed))
              flash.setOptions(prev=>({...prev,plan_caption:plan.caption||''}))
            } catch(err){if ((err as Error).name !== 'AbortError') onNotify(String(err),'error')}
          }}/> : isAceStep ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2">
                  <label className="block text-[11px] text-[var(--ink-muted)] mb-1">
                    {isZh ? '负向提示词' : 'Negative Prompt'}
                  </label>
                  <input
                    type="text"
                    value={negativePrompt}
                    onChange={(e) => setNegativePrompt(e.target.value)}
                    placeholder={isZh ? 'noisy, distorted' : 'e.g. noisy, off-key'}
                    className="w-full h-8 px-2.5 rounded-[6px] bg-[var(--surface-card)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)]"
                  />
                </div>

                <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2">
                  <label className="block text-[11px] text-[var(--ink-muted)] mb-1">
                    {isZh ? '参考音色声优' : 'Timbre Reference'}
                  </label>
                  <Select value={refVoiceId} onValueChange={setRefVoiceId}>
                    <SelectTrigger className="h-8 px-2.5 rounded-[6px] bg-[var(--surface-card)] border-[var(--border-default)] text-[11.5px]">
                      <SelectValue placeholder={isZh ? '不指定' : 'None'} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">{isZh ? '不指定（风格驱动）' : 'None (style-driven)'}</SelectItem>
                      {localRefVoices.map((v) => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* ACE-Step 1.5 Native 5Hz LM Planner Controls */}
              <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-medium text-[var(--ink-primary)]">
                    {isZh ? '内置 1.7B · 5Hz 编曲' : 'Built-in 1.7B · 5Hz LM'}
                  </span>
                  <div className="inline-flex items-center gap-2">
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      {isZh ? '开启思考' : 'Thinking'}
                    </span>
                    <Switch
                      size="sm"
                      checked={enableThinking}
                      ariaLabel={isZh ? '开启思考 (enable_thinking)' : 'Enable thinking'}
                      onCheckedChange={(v) => {
                        playUiSound('switch', soundEnabled)
                        setEnableThinking(v)
                      }}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 pt-0.5">
                  <InlineSlider
                    label={isZh ? '旋律创意度' : 'LM Temp'}
                    min={0.3}
                    max={1.5}
                    step={0.05}
                    value={lmTemperature}
                    onValueChange={setLmTemperature}
                    format={(v) => v.toFixed(2)}
                    showTicks={false}
                  />
                  <InlineSlider
                    label={isZh ? '词曲遵循度' : 'LM Guidance'}
                    min={1.0}
                    max={4.0}
                    step={0.1}
                    value={lmGuidanceScale}
                    onValueChange={setLmGuidanceScale}
                    format={(v) => v.toFixed(1)}
                    showTicks={false}
                  />
                  <InlineSlider
                    label={isZh ? '候选数 Top-K' : 'LM Top-K'}
                    min={0}
                    max={500}
                    step={1}
                    value={lmTopK}
                    onValueChange={setLmTopK}
                    format={v => v ? String(v) : (isZh ? '关闭' : 'Off')}
                    showTicks={false}
                  />
                  <InlineSlider
                    label={isZh ? '核采样 Top-P' : 'LM Top-P'}
                    min={0.1}
                    max={1.0}
                    step={0.05}
                    value={lmTopP}
                    onValueChange={setLmTopP}
                    format={(v) => v.toFixed(2)}
                    showTicks={false}
                  />
                  <InlineSlider
                    label={isZh ? '重复惩罚' : 'Repetition'}
                    min={0.8}
                    max={1.5}
                    step={0.05}
                    value={lmRepetitionPenalty}
                    onValueChange={setLmRepetitionPenalty}
                    format={(v) => v.toFixed(2)}
                    showTicks={false}
                  />
                </div>
              </div>

              {/* ACE-Step 1.5 Native DiT Sampling & Retake Variance */}
              <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium text-[var(--ink-primary)]">
                    {isZh ? 'DiT 采样器' : 'DiT Sampler'}
                  </span>
                  <SlidingTabs<'euler' | 'heun'>
                    layoutId="song-dit-sampler"
                    size="xs"
                    soundEnabled={soundEnabled}
                    value={samplerMode}
                    onChange={setSamplerMode}
                    options={[
                      { value: 'euler', label: 'EULER' },
                      { value: 'heun', label: 'HEUN' },
                    ]}
                  />
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {isAceStepNonTurbo ? (
                    <>
                      <InlineSlider
                        label={isZh ? '步数 (Base/XL)' : 'Steps (Base/XL)'}
                        min={8}
                        max={60}
                        step={1}
                        value={aceCfgSteps}
                        onValueChange={setAceCfgSteps}
                        format={(v) => String(Math.round(v))}
                        showTicks={false}
                      />
                      <div className="flex items-center gap-1.5 -mt-0.5">
                        {[24, 32, 50].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              setAceCfgSteps(preset)
                            }}
                            className={`h-6.5 px-2.5 rounded-[6px] text-[11px] font-mono-tabular border transition-colors cursor-pointer ${
                              aceCfgSteps === preset
                                ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] border-[var(--status-amber-border)]'
                                : 'bg-[var(--surface-card)] text-[var(--ink-muted)] border-[var(--border-subtle)] hover:text-[var(--ink-primary)]'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                        <span className="text-[10.5px] text-[var(--ink-muted)] ml-1">
                          {isZh ? '非蒸馏 · 越稳越慢' : 'CFG · steadier, slower'}
                        </span>
                      </div>
                      <InlineSlider
                        label={isZh ? 'CFG 引导强度' : 'CFG Scale'}
                        min={1.0}
                        max={15.0}
                        step={0.5}
                        value={aceGuidanceScale}
                        onValueChange={setAceGuidanceScale}
                        format={(v) => v.toFixed(1)}
                        showTicks={false}
                      />
                    </>
                  ) : (
                    <InlineSlider
                      label={isZh ? '步数 (Turbo≤8)' : 'Steps (≤8)'}
                      min={4}
                      max={8}
                      step={1}
                      value={aceSteps}
                      onValueChange={setAceSteps}
                      format={(v) => String(Math.round(v))}
                      showTicks={false}
                    />
                  )}
                  <InlineSlider
                    label={isZh ? '时间步偏移 Shift' : 'Shift'}
                    min={1.0}
                    max={5.0}
                    step={0.1}
                    value={aceShift}
                    onValueChange={setAceShift}
                    format={(v) => v.toFixed(1)}
                    showTicks={false}
                  />
                  <InlineSlider
                    label={isZh ? '同 Seed 变体微调' : 'Retake Variance'}
                    min={0}
                    max={1}
                    step={0.05}
                    value={retakeVariance}
                    onValueChange={setRetakeVariance}
                    format={(v) => v.toFixed(2)}
                    showTicks={false}
                  />
                  {retakeVariance > 0 && (
                    <label className="flex items-center justify-between gap-2 text-xs text-ink-secondary">
                      {isZh ? '变体种子' : 'Variation seed'}
                      <input value={retakeSeed} inputMode="numeric" maxLength={10}
                        placeholder={isZh ? '根据主种子自动生成' : 'Derived from seed'}
                        className="w-40 rounded-xl border border-border-subtle bg-surface-inner px-2 py-1 text-ink-primary"
                        onChange={e => {
                          const value = e.target.value
                          if (/^\d*$/.test(value) && Number(value) <= 2147483647) setRetakeSeed(value)
                        }} />
                    </label>
                  )}
                  {effectiveRoute === 'cover' && (
                    <InlineSlider
                      label={isZh ? '换风噪声强度' : 'Cover Noise'}
                      min={0}
                      max={1}
                      step={0.05}
                      value={coverNoiseStrength}
                      onValueChange={setCoverNoiseStrength}
                      format={(v) => v.toFixed(2)}
                      showTicks={false}
                    />
                  )}
                </div>

                {/* ACE-Step 1.5 Track Steering (track_name & complete_track_classes) */}
                <details className="pt-2 border-t border-[var(--border-subtle)] group">
                  <summary className="list-none cursor-pointer flex items-center justify-between text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors [&::-webkit-details-marker]:hidden">
                    <span>{isZh ? '音轨定向与补全（高级）' : 'Track Steering & Complete (Advanced)'}</span>
                    <span className="text-[10.5px] text-[var(--ink-muted)] font-mono-tabular">
                      {aceTrackName.trim() || aceCompleteTrackClasses.length > 0
                        ? [aceTrackName.trim(), aceCompleteTrackClasses.length ? `+${aceCompleteTrackClasses.length}` : ''].filter(Boolean).join(' ')
                        : isZh ? '默认全轨' : 'Full mix'}
                    </span>
                  </summary>
                  <div className="mt-2 space-y-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[var(--ink-muted)]">
                        {isZh ? '定向生成音轨 (track_name)' : 'Target Track (track_name)'}
                      </label>
                      <Select value={aceTrackName} onValueChange={setAceTrackName}>
                        <SelectTrigger
                          aria-label={isZh ? '定向生成音轨' : 'Target Track'}
                          className="h-8 px-2.5 rounded-[6px] bg-[var(--surface-card)] border-[var(--border-default)] text-[11.5px]"
                        >
                          <SelectValue placeholder={isZh ? '自动（完整混音）' : 'Auto (full mix)'} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="">{isZh ? '自动（完整混音）' : 'Auto (full mix)'}</SelectItem>
                          {(['vocals', 'drums', 'bass', 'guitar', 'piano', 'strings', 'synth', 'brass'] as const).map((t) => (
                            <SelectItem key={t} value={t}>{t}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <span className="block text-[11px] text-[var(--ink-muted)]">
                        {isZh ? '补全伴奏乐器类 (complete_track_classes)' : 'Complete Track Classes'}
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {(['vocals', 'drums', 'bass', 'guitar', 'piano', 'strings', 'synth', 'brass'] as const).map((cls) => {
                          const selected = aceCompleteTrackClasses.includes(cls)
                          return (
                            <button
                              key={cls}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => {
                                playUiSound('tick', soundEnabled)
                                setAceCompleteTrackClasses((prev) =>
                                  prev.includes(cls) ? prev.filter((x) => x !== cls) : [...prev, cls],
                                )
                              }}
                              className={`h-6 px-2 rounded-[5px] font-mono-tabular text-[11px] border transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                                  : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                              }`}
                            >
                              {cls}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                </details>
                {/* Collapsed optional LoRA adapter mounting (ACE-Step 1.5) */}
                <div className="pt-2 border-t border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => setLoraOpen((v) => !v)}
                    className="w-full flex items-center justify-between text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors"
                  >
                    <span>{isZh ? 'LoRA 风格适配器（高级）' : 'LoRA Adapter (Advanced)'}</span>
                    <span className="text-[10.5px] text-[var(--ink-muted)]">
                      {loraPath.trim()
                        ? `${loraScale.toFixed(2)}×`
                        : loraOpen
                          ? isZh ? '收起' : 'Hide'
                          : isZh ? '展开' : 'Expand'}
                    </span>
                  </button>
                  {loraOpen && (
                    <div className="mt-2 space-y-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={loraPath}
                          onChange={(e) => {
                            setLoraPath(e.target.value)
                            setLoraStatus(null)
                          }}
                          placeholder={isZh ? '本地 .safetensors 或适配器目录路径' : 'Local .safetensors or adapter dir'}
                          className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-[var(--surface-recessed)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-amber-400/50"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const p = loraPath.trim()
                            if (!p) return
                            try {
                              const r = await apiPost<{ ok: boolean; name: string; tensor_count: number }>(
                                '/api/music/lora/validate',
                                { lora_path: p, lora_scale: loraScale, model_id: effectiveSongModel },
                              )
                              setLoraStatus({
                                ok: true,
                                msg: isZh
                                  ? `校验通过：${r.name}（${r.tensor_count} 个张量）`
                                  : `Valid: ${r.name} (${r.tensor_count} tensors)`,
                              })
                            } catch (err) {
                              setLoraStatus({
                                ok: false,
                                msg: err instanceof Error ? err.message : String(err),
                              })
                            }
                          }}
                          className="h-8 px-2.5 rounded-lg bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[11px] font-medium text-[var(--ink-primary)] shrink-0 transition-colors"
                        >
                          {isZh ? '校验' : 'Check'}
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {(['file', 'folder'] as const).map((pickKind) => (
                          <button
                            key={pickKind}
                            type="button"
                            disabled={loraPicking}
                            onClick={async () => {
                              setLoraPicking(true)
                              try {
                                const res = await apiPost<{ ok: boolean; cancelled: boolean; path: string }>(
                                  '/api/music/lora/pick',
                                  { kind: pickKind },
                                )
                                if (!res.cancelled && res.path) {
                                  setLoraPath(res.path)
                                  setLoraStatus(null)
                                  try {
                                    const vr = await apiPost<{ ok: boolean; name: string; tensor_count: number }>(
                                      '/api/music/lora/validate',
                                      { lora_path: res.path, lora_scale: loraScale, model_id: effectiveSongModel },
                                    )
                                    setLoraStatus({
                                      ok: true,
                                      msg: isZh
                                        ? `校验通过：${vr.name}（${vr.tensor_count} 个张量）`
                                        : `Valid: ${vr.name} (${vr.tensor_count} tensors)`,
                                    })
                                  } catch (verr) {
                                    setLoraStatus({
                                      ok: false,
                                      msg: verr instanceof Error ? verr.message : String(verr),
                                    })
                                  }
                                }
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : String(err), 'error')
                              } finally {
                                setLoraPicking(false)
                              }
                            }}
                            className="inline-flex items-center gap-1 h-6.5 px-2.5 rounded-[6px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <FolderOpen className="w-3 h-3 text-amber-400/80" />
                            <span>
                              {pickKind === 'file'
                                ? isZh ? '选择 .safetensors' : 'Pick .safetensors'
                                : isZh ? '选择目录' : 'Pick Folder'}
                            </span>
                          </button>
                        ))}
                      </div>
                      <InlineSlider
                        label={isZh ? 'LoRA 强度' : 'LoRA Scale'}
                        min={0.1}
                        max={2.0}
                        step={0.05}
                        value={loraScale}
                        onValueChange={setLoraScale}
                        format={(v) => `${v.toFixed(2)}×`}
                        showTicks={false}
                      />
                      {loraStatus && (
                        <div
                          className={`text-[10.5px] leading-snug ${
                            loraStatus.ok ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {loraStatus.msg}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : isYue2Gguf ? (
            <div className="space-y-3 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3">
              <div className="space-y-1.5">
                <span className="block text-[11.5px] font-medium text-[var(--ink-primary)]">
                  {isZh ? '乐谱规划路由 (cot)' : 'Symbolic Planning Route (cot)'}
                </span>
                <SlidingTabs<'full' | 'melody' | 'off'>
                  layoutId="yue2-gguf-cot"
                  ariaLabel={isZh ? 'YuE2 乐谱规划路由' : 'YuE2 CoT route'}
                  size="xs"
                  soundEnabled={soundEnabled}
                  value={yueCot}
                  onChange={setYueCot}
                  className="w-full grid grid-cols-3"
                  options={[
                    { value: 'full', label: isZh ? '旋律+和弦' : 'Full' },
                    { value: 'melody', label: isZh ? '仅旋律' : 'Melody' },
                    { value: 'off', label: isZh ? '无谱直出' : 'Off' },
                  ]}
                />
              </div>

              <InlineSlider
                label={isZh ? '歌词遵循度 (Lyrics Guidance)' : 'Lyrics Guidance Scale'}
                min={0.0}
                max={20.0}
                step={0.1}
                value={yueLyricsGuidance}
                onValueChange={setYueLyricsGuidance}
                format={(v) => (Math.abs(v - 1.0) < 0.01 ? (isZh ? '默认 1.0' : 'Default 1.0') : v.toFixed(1))}
                showTicks={false}
              />

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[var(--ink-primary)]">
                    {isZh ? '导出语义编码 (export_semantic)' : 'Export Semantic Tokens'}
                  </div>
                  <div className="text-[11px] text-[var(--ink-muted)]">
                    {isZh ? '保留一阶段语义编码用于二次续写或精修' : 'Save stage-1 semantic tokens for reuse'}
                  </div>
                </div>
                <Switch
                  size="sm"
                  checked={yueExportSemantic}
                  ariaLabel={isZh ? '导出语义编码' : 'Export semantic tokens'}
                  onCheckedChange={(v) => {
                    playUiSound('switch', soundEnabled)
                    setYueExportSemantic(v)
                  }}
                />
              </div>

              <div className="space-y-2 pt-1 border-t border-[var(--border-subtle)]">
                <LoraPopoverRow
                  compact
                  family="yue2"
                  labelZh="YuE2 AR 阶段 LoRA (ar_lora_path)"
                  labelEn="YuE2 Stage-1 AR LoRA"
                  loraPath={yueArLoraPath}
                  loraScale={yueArLoraScale}
                  onChange={({ loraPath: p, loraScale: s }) => {
                    setYueArLoraPath(p)
                    setYueArLoraScale(s)
                  }}
                  isZh={isZh}
                  soundEnabled={soundEnabled}
                />
                <LoraPopoverRow
                  compact
                  family="yue2"
                  labelZh="YuE2 NAR 阶段 LoRA (nar_lora_path)"
                  labelEn="YuE2 Stage-2 NAR LoRA"
                  loraPath={yueNarLoraPath}
                  loraScale={yueNarLoraScale}
                  onChange={({ loraPath: p, loraScale: s }) => {
                    setYueNarLoraPath(p)
                    setYueNarLoraScale(s)
                  }}
                  isZh={isZh}
                  soundEnabled={soundEnabled}
                />
              </div>
            </div>
          ) : isHeartMula || isMulaCover ? (
            <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3 text-[12px] text-[var(--ink-muted)] leading-relaxed">
              {isMulaCover
                ? isZh
                  ? 'MuLaCover · 支持参考原曲旋律与和弦进行换风/换乐器重编（最长 300s），可在下方锁定随机种子。'
                  : 'MuLaCover · Re-arranges source melody & chords with new styles/lyrics (up to 300s).'
                : isZh
                  ? 'HeartMuLa 3B · 轻量 48kHz 立体声写歌模型（最长 300s），可在下方锁定随机种子复现结果。'
                  : 'HeartMuLa 3B · Compact 48kHz stereo vocal song model (up to 300s).'}
            </div>
          ) : (
            <div className="space-y-3 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[var(--ink-primary)]">
                    {isZh ? '内部 ABC 乐谱规划（可选）' : 'Internal ABC Score Planning'}
                  </div>
                  <div className="text-[10.5px] text-[var(--ink-muted)] leading-snug">
                    {isZh
                      ? '生成前先内部规划曲式与和弦（谱面回传取决于 GGUF 引擎版本，可在 Flash MLX 编曲微调中填写 ABC）'
                      : 'Plans chords internally before synthesis (ABC output depends on the GGUF runtime. Enter ABC in Flash MLX tuning)'}
                  </div>
                </div>
                <Switch
                  size="sm"
                  checked={generateScore}
                  ariaLabel={isZh ? '内部 ABC 乐谱规划' : 'Internal ABC Score Planning'}
                  onCheckedChange={(v) => {
                    playUiSound('switch', soundEnabled)
                    setGenerateScore(v)
                  }}
                />
              </div>

              <div className={`flex flex-col gap-1.5 ${styleExpanded ? 'lg:flex-1 lg:min-h-0' : ''}`}>
                <div className="text-[11px] text-[var(--ink-muted)]">
                  {isZh ? '思考循环深度 (Loop Depth)' : 'Loop Depth'}
                </div>
                <SlidingTabs<'1' | '2' | '3'>
                  layoutId="acemusic-loop-depth"
                  size="xs"
                  soundEnabled={soundEnabled}
                  value={String(loopDepth) as '1' | '2' | '3'}
                  onChange={(v) => setLoopDepth(Number(v) as 1 | 2 | 3)}
                  activeTextClassName="text-amber-300"
                  className="w-full grid grid-cols-3"
                  options={[
                    { value: '1', label: isZh ? '1 · 极速' : '1 · Fast' },
                    { value: '2', label: isZh ? '2 · 均衡' : '2 · Balanced' },
                    { value: '3', label: isZh ? '3 · 精雕' : '3 · Deep' },
                  ]}
                />
              </div>

              <div className={`flex flex-col gap-1.5 ${styleExpanded ? 'lg:flex-1 lg:min-h-0' : ''}`}>
                <div className="text-[11px] text-[var(--ink-muted)]">
                  {isZh ? '采样器 (Sampler)' : 'Sampler'}
                </div>
                <SlidingTabs<'ab3' | 'euler'>
                  layoutId="acemusic-sampler"
                  size="xs"
                  soundEnabled={soundEnabled}
                  value={aceMusicSampler}
                  onChange={setAceMusicSampler}
                  activeTextClassName="text-amber-300"
                  className="w-full grid grid-cols-2"
                  options={[
                    { value: 'ab3', label: isZh ? 'AB3（推荐）' : 'AB3 (Default)' },
                    { value: 'euler', label: 'Euler' },
                  ]}
                />
              </div>

              <InlineSlider
                label={isZh ? '推理步数' : 'Inference Steps'}
                min={4}
                max={40}
                step={1}
                value={aceMusicSteps}
                onValueChange={setAceMusicSteps}
                format={(v) => String(Math.round(v))}
                showTicks={false}
              />
            </div>
          )}

          <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2.5">
            <label className="block text-[11px] text-[var(--ink-muted)] mb-1.5">
              {isZh ? '随机种子 (Seed)' : 'Random Seed'}
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                placeholder={isZh ? '留空为每次随机' : 'Random each run'}
                className="flex-1 h-8 px-2.5 rounded-[6px] bg-[var(--surface-card)] border border-[var(--border-default)] font-mono-tabular text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--ring)] transition-colors"
              />
              <button
                type="button"
                title={isZh ? '随机锁定一个种子' : 'Lock random seed'}
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  setSeed(String(Math.floor(10000 + Math.random() * 89999)))
                }}
                className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-[6px] bg-[var(--surface-card)] border border-[var(--border-default)] text-[var(--ink-secondary)] hover:text-[var(--mod-song)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
              >
                <Dices className="w-3.5 h-3.5" />
              </button>
            </div>
            {nativeStep && (effectiveRoute === 'repaint' || effectiveRoute === 'extend') && !(localDecode && repaintStart >= 22) && (
              <p className="mt-1.5 text-[11px] text-[var(--ink-muted)] leading-relaxed">
                {isZh ? '固定种子后，重复编辑时可自动复用匹配的解码进度。' : 'Set a fixed seed to reuse matching decoder checkpoints across edits.'}
              </p>
            )}
          </div>

          <div className="pt-4 border-t border-[var(--border-subtle)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium tracking-wide text-[var(--ink-muted)]">
                {isZh ? '工程与缓存' : 'Projects & cache'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={generating || recovery.projectBusy || recovery.projects.length >= 10}
                  onClick={() => recovery.saveProject()}
                  className="h-6.5 px-2 rounded-[6px] text-[11px] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {isZh ? '存快照' : 'Snapshot'} · {recovery.projects.length}/10
                </button>
                <input ref={importFile} hidden type="file" accept=".sonora" onChange={event => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) void recovery.importProject(file)
                }} />
                <button
                  type="button"
                  disabled={generating || recovery.projectBusy || recovery.projects.length >= 10}
                  onClick={() => importFile.current?.click()}
                  className="h-6.5 px-2 rounded-[6px] text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {isZh ? '导入' : 'Import'}
                </button>
                {roll.text && (
                  <button
                    type="button"
                    onClick={() => openFlashDraft(roll.text, roll.engine === 'yue')}
                    className="h-6.5 px-2 rounded-[6px] text-[11px] text-[var(--mod-song)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                  >
                    {isZh ? '编辑乐谱' : 'Score'}
                  </button>
                )}
              </div>
            </div>

            {recovery.projectError && (
              <p role="alert" className="text-[11px] text-[var(--status-rose-ink)] break-words">
                {recovery.projectError}
              </p>
            )}
            {recovery.failed && (
              <p role="alert" className="text-[11px] text-[var(--status-rose-ink)]">
                {isZh ? '本地草稿保存失败' : 'Draft storage unavailable'}
              </p>
            )}

            <div>
              {[recovery.projects, recovery.versions].map((list, i) =>
                !!list.length && (
                  <details key={i} className="group border-t border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)]">
                    <summary className="py-2.5 flex items-center justify-between gap-2 list-none cursor-pointer hover:text-[var(--ink-primary)] transition-colors [&::-webkit-details-marker]:hidden">
                      <span className="inline-flex items-center gap-1.5">
                        <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] transition-transform duration-150 group-open:rotate-90 shrink-0" />
                        <span className="font-medium">
                          {i === 0 ? (isZh ? '工程快照' : 'Snapshots') : (isZh ? '自动草稿' : 'Auto drafts')}
                        </span>
                        <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)]">{list.length}</span>
                      </span>
                      <span className="text-[11px] text-[var(--ink-muted)]">{isZh ? '查看' : 'View'}</span>
                    </summary>
                    <div className="pb-2 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                      {list.map((v) => {
                        const dt = new Date(v.time)
                        const pad = (n: number) => String(n).padStart(2, '0')
                        const shortTs = `${pad(dt.getMonth() + 1)}/${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`
                        return (
                          <div key={v.time} className="py-2 space-y-1.5">
                            <div className="flex items-baseline justify-between gap-2 min-w-0">
                              <p className="truncate text-[12px] text-[var(--ink-primary)]">
                                {v.name || (v.data.composerMode === 'simple' ? v.data.simpleIdea : v.data.lyrics || v.data.stylePrompt) || (isZh ? '未命名' : 'Untitled')}
                              </p>
                              <span className="font-mono-tabular text-[11px] text-[var(--ink-muted)] shrink-0">
                                {shortTs}
                              </span>
                            </div>
                            {i === 0 && (['source', 'attached'] as const).map((role) => {
                              const audio = v.data.media?.[role]
                              const id = role === 'source' ? v.data.sourceSongId : v.data.project?.attachedId
                              const song = id && state.songHistory.find((s) => s.id === id)
                              if (!audio && !id) return null
                              const label = role === 'source' ? (isZh ? '原曲' : 'Source') : (isZh ? '附加曲' : 'Attached')
                              return (
                                <p key={role} className="truncate text-[11px] text-[var(--ink-muted)]" title={audio?.file}>
                                  {label} · {audio ? audio.name || audio.file : song ? song.title || id : (isZh ? '需要重新关联' : 'Relink required')}
                                </p>
                              )
                            })}
                            {i === 0 && editing?.time === v.time ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  aria-label={isZh ? '工程名称' : 'Project name'}
                                  className="min-w-0 flex-1 h-7 rounded-[6px] px-2.5 bg-[var(--surface-recessed)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--ring)]"
                                  maxLength={80}
                                  value={editing.name}
                                  onChange={(e) => edit({ ...editing, name: e.target.value })}
                                />
                                <PillButton size="xs" disabled={recovery.projectBusy || !editing.name.trim()} onClick={async () => {
                                  if (await recovery.manageProject(v, editing.action, editing.name.trim())) edit(undefined)
                                }}>{isZh ? '保存' : 'Save'}</PillButton>
                                <PillButton size="xs" variant="ghost" disabled={recovery.projectBusy} onClick={() => edit(undefined)}>{isZh ? '取消' : 'Cancel'}</PillButton>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-[11px]">
                                  {i === 0 && (['rename', 'copy'] as const).map((action) => (
                                    <button
                                      key={action}
                                      type="button"
                                      disabled={recovery.projectBusy || (action === 'copy' && recovery.projects.length >= 10)}
                                      onClick={() => {
                                        const base = v.name || (v.data.simpleIdea || v.data.stylePrompt || new Date(v.time).toLocaleString()).slice(0, 64)
                                        setConfirmDelete(undefined)
                                        edit({ time: v.time, action, name: action === 'copy' ? base.slice(0, 72) + (isZh ? ' 副本' : ' Copy') : base })
                                      }}
                                      className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-45"
                                    >
                                      {action === 'copy' ? (isZh ? '复制' : 'Copy') : (isZh ? '重命名' : 'Rename')}
                                    </button>
                                  ))}
                                  {i === 0 && (
                                    <button
                                      type="button"
                                      disabled={recovery.projectBusy}
                                      onClick={() => recovery.exportProject(v)}
                                      className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-45"
                                    >
                                      {isZh ? '导出' : 'Export'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (i !== 0) return recovery.discard(v)
                                      if (confirmDelete !== v.time) return setConfirmDelete(v.time)
                                      recovery.saveProject(v)
                                      setConfirmDelete(undefined)
                                    }}
                                    className={`transition-colors cursor-pointer ${
                                      i === 0 && confirmDelete === v.time
                                        ? 'text-[var(--status-rose-ink)] font-medium'
                                        : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                                    }`}
                                  >
                                    {i === 0 && confirmDelete === v.time ? (isZh ? '确认删除' : 'Confirm') : (isZh ? '丢弃' : 'Discard')}
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  disabled={generating}
                                  onClick={() => restoreDraft(v.data)}
                                  className="h-6.5 px-2 rounded-[6px] text-[11px] font-medium border border-[var(--border-default)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-45"
                                >
                                  {isZh ? '恢复' : 'Restore'}
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </details>
                ),
              )}
              {isNative && (
                <FlashLibrary
                  flash={flash}
                  zh={isZh}
                  sound={soundEnabled}
                  existing={state.songHistory.map((item) => item.id)}
                  recover={recoverEntry}
                />
              )}
            </div>
          </div>
      </div>
      <div className="pt-3 border-t border-border-subtle flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <input
            ref={paramsImportRef}
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              try {
                const parsed = parsePortableSongParamsJson(await file.text())
                userPickedModeRef.current = true
                setComposerMode('custom')
                setStylePrompt(parsed.stylePrompt)
                setInstrumental(Boolean(parsed.instrumental))
                setLyrics(parsed.instrumental ? '' : parsed.lyrics)
                if (parsed.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(parsed.language)) {
                  setLanguage(parsed.language as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
                }
                if (parsed.durationSec != null) setDurationSec(parsed.durationSec)
                if (parsed.bpm != null) setBpm(String(parsed.bpm))
                if (parsed.keyscale !== undefined) setKeyscale(parsed.keyscale)
                if (parsed.timesignature !== undefined) setTimesignature(parsed.timesignature)
                if (parsed.negativePrompt !== undefined) setNegativePrompt(parsed.negativePrompt)
                setSeed(parsed.seed != null ? String(parsed.seed) : '')
                if (parsed.aceTuning && isAceStep) applyAceTuning(parsed.aceTuning)
                if (parsed.loraPath !== undefined) setLoraPath(parsed.loraPath)
                if (parsed.loraScale !== undefined) setLoraScale(parsed.loraScale)
                playUiSound('success', soundEnabled)
                onNotify(isZh ? `已导入生成参数：${file.name}` : `Imported params from ${file.name}`, 'success')
              } catch (err) {
                onNotify(err instanceof Error ? err.message : String(err), 'error')
              }
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => paramsImportRef.current?.click()}
            className="inline-flex items-center gap-1 h-7.5 px-2.5 rounded-[6px] bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            <Upload className="w-3 h-3" />
            <span>{isZh ? '导入 JSON' : 'Import JSON'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const jsonText = buildPortableSongParamsJson({
                title: aiDraftTitle || undefined,
                stylePrompt: stylePrompt.trim(),
                lyrics: instrumental ? '[Instrumental]' : lyrics.trim(),
                language,
                instrumental,
                durationSec,
                bpm: bpm.trim() ? Number(bpm) : null,
                keyscale: keyscale || undefined,
                timesignature: timesignature || undefined,
                negativePrompt: negativePrompt.trim() || undefined,
                seed: seed.trim() ? Number(seed) : null,
                modelId: effectiveSongModel,
                aceTuning: isAceStep ? aceTuning : undefined,
                loraPath: loraPath.trim() || undefined,
                loraScale: loraPath.trim() ? loraScale : undefined,
              })
              const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' })
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url
              a.download = `${safeFileStem(aiDraftTitle || 'sonora_song_params', 'sonora_song_params')}.json`
              a.click()
              URL.revokeObjectURL(url)
              playUiSound('success', soundEnabled)
            }}
            className="inline-flex items-center gap-1 h-7.5 px-2.5 rounded-[6px] bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            <Download className="w-3 h-3" />
            <span>{isZh ? '导出 JSON' : 'Export JSON'}</span>
          </button>
        </div>
        <PillButton variant="secondary" size="sm" soundEnabled={soundEnabled} onClick={closePanel}>
          {isZh ? '完成' : 'Done'}
        </PillButton>
      </div>
    </div>
  )
}

export function SongTuningDrawer({ tuning }: { tuning: SongStudioModel['tuning'] }) {
  return (
    <Drawer
      open={tuning.tuneOpen}
      onOpenChange={tuning.setTuneOpen}
      side="right"
      ariaLabel={tuning.isZh ? '编曲微调' : 'Arrangement Tuning'}
      className="z-[90] w-[400px] max-w-[92vw] bg-[var(--surface-card)] border-l border-[var(--border-default)] p-5 flex flex-col overflow-hidden"
      backdropClassName={STUDIO_DRAWER_BACKDROP_CLS}
    >
      <SongTuningPanel tuning={tuning} onClose={() => tuning.setTuneOpen(false)} />
    </Drawer>
  )
}
