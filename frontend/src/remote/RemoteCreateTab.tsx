import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Loader2, Mic, Music, RefreshCw, Sparkles } from 'lucide-react'
import { COPY, fmt, txt } from '../lib/copy'
import {
  copyErrorDesc,
  describeRemoteError,
  resolveRemoteError,
  type RemoteErrorDesc,
  type RemoteGenerateSfxInput,
  type RemoteGenerateSongInput,
  type RemoteGenerateTtsInput,
  type RemotePresetsDto,
  type RemoteSfxTrackType,
  type RemoteTtsModelId,
  type RemoteVoicePresetDto,
} from './remote-client'
import { resolveSpeechCapabilities, speechEngineDisplayName } from '../lib/speechCapabilities'

export type RemoteCreateMode = 'tts' | 'sfx' | 'song'
export type RemotePresetsStatus = 'loading' | 'ready' | 'error'

export interface RemoteCreateDraft {
  mode: RemoteCreateMode
  ttsModel: string
  ttsText: string
  ttsVoiceId: string
  ttsStyle: string
  ttsEmotionText: string
  ttsEmotionAlpha: number
  ttsUltimateClone: boolean
  sfxPrompt: string
  sfxType: RemoteSfxTrackType
  sfxDuration: number
  songTitle: string
  songStyle: string
  songLyrics: string
  songInstrumental: boolean
  songDuration: number
  songLang: string
}

export const INITIAL_REMOTE_CREATE_DRAFT: RemoteCreateDraft = {
  mode: 'tts',
  ttsModel: '',
  ttsText: '',
  ttsVoiceId: 'breeze_preset_06',
  ttsStyle: '',
  ttsEmotionText: '',
  ttsEmotionAlpha: 0.8,
  ttsUltimateClone: false,
  sfxPrompt: '',
  sfxType: 'sfx',
  sfxDuration: 8,
  songTitle: '',
  songStyle: '',
  songLyrics: '',
  songInstrumental: false,
  songDuration: 60,
  songLang: 'zh',
}

/** RemoteGenerateSongReq.duration_sec contract (remote_control.py: ge=15, le=240). */
export const REMOTE_SONG_DURATION_MIN = 15
export const REMOTE_SONG_DURATION_MAX = 240
export const REMOTE_SONG_DURATION_OPTIONS: readonly number[] = [15, 30, 60, 90, 120, 150, 180, 240]

export function clampRemoteSongDuration(sec: number): number {
  if (!Number.isFinite(sec)) return 60
  return Math.max(REMOTE_SONG_DURATION_MIN, Math.min(REMOTE_SONG_DURATION_MAX, Math.round(sec)))
}

const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const LATIN_RE = /[A-Za-z]/

/**
 * TTS `language` follows what is actually being spoken, not the phone UI locale:
 * Han script -> zh-CN, Latin script -> en-US, otherwise the selected voice's language,
 * and only as a last resort the UI locale.
 */
export function deriveRemoteTtsLanguage(text: string, voiceLang: string | null | undefined, isZh: boolean): string {
  if (HAN_RE.test(text)) return 'zh-CN'
  if (LATIN_RE.test(text)) return 'en-US'
  const lang = String(voiceLang || '').trim().toLowerCase()
  if (lang.startsWith('zh')) return 'zh-CN'
  if (lang.startsWith('en')) return 'en-US'
  return isZh ? 'zh-CN' : 'en-US'
}

/**
 * Voices selectable on the phone for the installed/selected TTS engines (mirrors remote_generate_tts):
 * - cloud voices require a Gemini engine;
 * - local voices require at least one local engine (Breeze, CosyVoice3, Fish S2, IndexTTS-2.5, VoxCPM2);
 * - text-only `design` voices (no reference audio) require a local engine with `requiresSpeakerRef === false`
 *   (Breeze, VoxCPM2, or Fish S2 Pro) and are hidden when only CosyVoice3 / IndexTTS-2.5 are available.
 */
export function filterRemoteVoicesForEngines(
  voices: readonly RemoteVoicePresetDto[],
  engines: readonly string[],
): RemoteVoicePresetDto[] {
  const localEngines = engines.filter((eng) => {
    if (!eng || eng.startsWith('gemini-')) return false
    return resolveSpeechCapabilities(eng).isLocal
  })
  const hasAnyLocal = localEngines.length > 0
  const hasRefFreeLocal = localEngines.some(
    (eng) => !resolveSpeechCapabilities(eng).requiresSpeakerRef,
  )
  const hasCloud = engines.some((eng) => eng.startsWith('gemini-'))
  return voices.filter((v) => {
    if (v.source === 'cloud') return hasCloud
    if (!hasAnyLocal) return false
    if (v.source === 'design' && !hasRefFreeLocal) return false
    return true
  })
}

interface RemoteCreateTabProps {
  isZh: boolean
  presets: RemotePresetsDto | null
  presetsStatus: RemotePresetsStatus
  presetsError?: string | null
  draft: RemoteCreateDraft
  onDraftChange: (updater: (prev: RemoteCreateDraft) => RemoteCreateDraft) => void
  onRetryPresets: () => Promise<void>
  submitting: boolean
  onSubmitTts: (input: RemoteGenerateTtsInput) => Promise<boolean>
  onSubmitSfx: (input: RemoteGenerateSfxInput) => Promise<boolean>
  onSubmitSong: (input: RemoteGenerateSongInput) => Promise<boolean>
}

export function RemoteCreateTab({
  isZh,
  presets,
  presetsStatus,
  presetsError = null,
  draft,
  onDraftChange,
  onRetryPresets,
  submitting,
  onSubmitTts,
  onSubmitSfx,
  onSubmitSong,
}: RemoteCreateTabProps) {
  const {
    mode,
    ttsModel,
    ttsText,
    ttsVoiceId,
    ttsStyle,
    ttsEmotionText,
    ttsEmotionAlpha,
    ttsUltimateClone,
    sfxPrompt,
    sfxType,
    sfxDuration,
    songTitle,
    songStyle,
    songLyrics,
    songInstrumental,
    songDuration,
    songLang,
  } = draft

  const [formError, setFormError] = useState<RemoteErrorDesc | null>(null)
  const formErrorText = resolveRemoteError(formError, isZh)
  const formErrorRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (formError && formErrorRef.current && typeof formErrorRef.current.scrollIntoView === 'function') {
      formErrorRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [formError])

  const presetsLoading = presetsStatus === 'loading' && !presets
  const presetsFailed = presetsStatus === 'error' && !presets

  const caps = presets?.capabilities
  const ttsReady = Boolean(caps?.tts)
  const sfxReady = Boolean(caps?.sfx)
  const songReady = Boolean(caps?.song)

  const installedTtsEngines = useMemo(() => caps?.tts_engines ?? [], [caps?.tts_engines])
  const effectiveTtsModel = useMemo(() => {
    if (ttsModel && installedTtsEngines.includes(ttsModel)) return ttsModel
    return installedTtsEngines[0] || ''
  }, [ttsModel, installedTtsEngines])
  const activeTtsCaps = useMemo(
    () => (effectiveTtsModel ? resolveSpeechCapabilities(effectiveTtsModel) : null),
    [effectiveTtsModel],
  )

  // Filter voices to those compatible with the selected (or installed) TTS engines
  const availableVoices = useMemo(
    () =>
      filterRemoteVoicesForEngines(
        presets?.voices ?? [],
        effectiveTtsModel ? [effectiveTtsModel] : installedTtsEngines,
      ),
    [presets?.voices, effectiveTtsModel, installedTtsEngines],
  )

  useEffect(() => {
    if (availableVoices.length > 0 && !availableVoices.some((v) => v.id === ttsVoiceId)) {
      onDraftChange((prev) => ({ ...prev, ttsVoiceId: availableVoices[0].id }))
    }
  }, [availableVoices, onDraftChange, ttsVoiceId])

  useEffect(() => {
    if (presets?.sfx_defaults) {
      const maxDur = presets.sfx_defaults.max_duration || 60
      if (sfxDuration > maxDur) {
        onDraftChange((prev) => ({ ...prev, sfxDuration: Math.min(prev.sfxDuration, maxDur) }))
      }
    }
  }, [onDraftChange, presets?.sfx_defaults, sfxDuration])

  // Align default song duration with backend song_defaults (RemoteGenerateSongReq allows 15..240s)
  useEffect(() => {
    const backendDefault = presets?.song_defaults?.duration_sec
    if (typeof backendDefault !== 'number' || !Number.isFinite(backendDefault) || backendDefault <= 0) return
    const safeDefault = clampRemoteSongDuration(backendDefault)
    onDraftChange((prev) => (prev.songDuration === safeDefault ? prev : { ...prev, songDuration: safeDefault }))
  }, [onDraftChange, presets?.song_defaults?.duration_sec])

  const songDurationOptions = useMemo(() => {
    const current = clampRemoteSongDuration(songDuration)
    return REMOTE_SONG_DURATION_OPTIONS.includes(current)
      ? [...REMOTE_SONG_DURATION_OPTIONS]
      : [...REMOTE_SONG_DURATION_OPTIONS, current].sort((a, b) => a - b)
  }, [songDuration])

  const sfxMaxDur = Math.max(4, Math.min(60, Math.round(presets?.sfx_defaults?.max_duration || 30)))

  const handleTtsSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    const text = ttsText.trim()
    if (!ttsReady || !text) return
    try {
      const ttsPayload: RemoteGenerateTtsInput = {
        text,
        voice_id: ttsVoiceId,
        style: activeTtsCaps?.supportsInstructions === false ? '' : ttsStyle.trim(),
        language: deriveRemoteTtsLanguage(
          text,
          availableVoices.find((v) => v.id === ttsVoiceId)?.lang,
          isZh,
        ),
      }
      if (effectiveTtsModel) {
        ttsPayload.model = effectiveTtsModel as RemoteTtsModelId
      }
      if (activeTtsCaps?.supportsDisentangledEmotion && ttsEmotionText.trim()) {
        ttsPayload.emotion_text = ttsEmotionText.trim()
        ttsPayload.emotion_alpha = Math.max(0, Math.min(1, Number(ttsEmotionAlpha.toFixed(2))))
      }
      if (activeTtsCaps?.supportsUltimateClone && ttsUltimateClone) {
        ttsPayload.ultimate_clone = true
      }
      const submitted = await onSubmitTts(ttsPayload)
      if (submitted) {
        onDraftChange((prev) => ({ ...prev, ttsText: '', ttsStyle: '' }))
      }
    } catch (err) {
      setFormError(describeRemoteError(err, 'request'))
    }
  }

  const handleSfxSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    const prompt = sfxPrompt.trim()
    if (!sfxReady || !prompt) return
    try {
      const submitted = await onSubmitSfx({
        prompt,
        duration: sfxDuration,
        track_type: sfxType,
        normalize: true,
        loop_crossfade: sfxType === 'instrument',
      })
      if (submitted) {
        onDraftChange((prev) => ({ ...prev, sfxPrompt: '' }))
      }
    } catch (err) {
      setFormError(describeRemoteError(err, 'request'))
    }
  }

  const handleSongSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    const style = songStyle.trim()
    const lyrics = songLyrics.trim()
    if (!songReady || !style) return
    if (!songInstrumental && !lyrics) {
      setFormError(copyErrorDesc(COPY.remote.songLyricsRequired))
      return
    }
    try {
      const submitted = await onSubmitSong({
        title: songTitle.trim(),
        style_prompt: style,
        lyrics: songInstrumental ? '' : lyrics,
        instrumental: songInstrumental,
        duration_sec: songDuration,
        language: songLang,
        model_id: 'auto',
      })
      if (submitted) {
        onDraftChange((prev) => ({ ...prev, songTitle: '', songStyle: '', songLyrics: '' }))
      }
    } catch (err) {
      setFormError(describeRemoteError(err, 'request'))
    }
  }

  const langOptionLabel = (code: string): string => {
    if (code === 'zh') return txt(COPY.remote.langZh, isZh)
    if (code === 'en') return txt(COPY.remote.langEn, isZh)
    if (code === 'ja') return txt(COPY.remote.langJa, isZh)
    if (code === 'ko') return txt(COPY.remote.langKo, isZh)
    return txt(COPY.remote.langAuto, isZh)
  }

  const sfxTypeLabel = (t: RemoteSfxTrackType): string => {
    if (t === 'music') return txt(COPY.sfxTrackTypes.music, isZh)
    if (t === 'instrument') return txt(COPY.sfxTrackTypes.instrument, isZh)
    return txt(COPY.sfxTrackTypes.sfx, isZh)
  }

  const etaHint =
    mode === 'tts'
      ? txt(COPY.remote.createEtaTts, isZh)
      : mode === 'sfx'
        ? txt(COPY.remote.createEtaSfx, isZh)
        : txt(COPY.remote.createEtaSong, isZh)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-lg font-semibold text-[var(--ink-primary)]">
          {txt(COPY.remote.createHeading, isZh)}
        </h1>
        <span className="text-[11px] text-[var(--ink-secondary)]">
          {txt(COPY.remote.createRequiredHint, isZh)}
        </span>
      </div>

      <div
        data-testid="remote-create-eta-hint"
        className="rounded-2xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] px-3.5 py-2.5 text-xs text-[var(--ink-secondary)] leading-relaxed space-y-1"
      >
        <p>{etaHint}</p>
        <p className="text-[var(--ink-secondary)]">{txt(COPY.remote.createQueueBusyHint, isZh)}</p>
      </div>

      {/* Mode selector tabs */}
      <div
        role="tablist"
        aria-label={txt(COPY.a11y.remoteCreateTabs, isZh)}
        className="grid grid-cols-3 gap-2 p-1 rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)]"
      >
        {(
          [
            { id: 'tts' as const, label: txt(COPY.remote.createModeTts, isZh), Icon: Mic },
            { id: 'sfx' as const, label: txt(COPY.remote.createModeSfx, isZh), Icon: Sparkles },
            { id: 'song' as const, label: txt(COPY.remote.createModeSong, isZh), Icon: Music },
          ]
        ).map(({ id, label, Icon }) => {
          const active = mode === id
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`remote-create-tab-${id}`}
              aria-selected={active}
              aria-controls={`remote-create-panel-${id}`}
              data-testid={`remote-create-mode-${id}`}
              onClick={() => {
                onDraftChange((prev) => ({ ...prev, mode: id }))
                setFormError(null)
              }}
              className={`min-h-[44px] rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                active
                  ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] border border-[var(--border-strong)] shadow-sm'
                  : 'text-[var(--ink-secondary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          )
        })}
      </div>

      {/* Presets loading / error state (never falsely report missing engine before presets load) */}
      {presetsLoading ? (
        <div
          data-testid="remote-presets-loading"
          className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-6 flex items-center justify-center gap-2 text-sm text-[var(--ink-secondary)]"
        >
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>{txt(COPY.remote.presetsLoading, isZh)}</span>
        </div>
      ) : presetsFailed ? (
        <div
          role="alert"
          data-testid="remote-presets-error"
          className="rounded-3xl bg-[var(--surface-card)] border border-[var(--status-rose-border)] p-5 space-y-3"
        >
          <div className="flex items-start gap-2.5 text-xs text-[var(--status-rose-ink)] leading-relaxed">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{presetsError || txt(COPY.remote.presetsLoadFailed, isZh)}</span>
          </div>
          <button
            type="button"
            data-testid="remote-presets-retry"
            onClick={() => void onRetryPresets()}
            className="w-full min-h-[44px] rounded-full bg-amber-400 text-[#0b0d12] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>{txt(COPY.actions.retry, isZh)}</span>
          </button>
        </div>
      ) : (
        <>
          {/* TTS Panel */}
          {mode === 'tts' && (
            <div
              id="remote-create-panel-tts"
              role="tabpanel"
              aria-labelledby="remote-create-tab-tts"
            >
              <form
                onSubmit={(e) => void handleTtsSubmit(e)}
                className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 space-y-4"
              >
                {!ttsReady && (
                  <div
                    role="status"
                    data-testid="remote-tts-unavailable"
                    className="rounded-2xl p-3.5 bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)] space-y-1"
                  >
                    <p className="text-xs font-semibold inline-flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                      <span>{txt(COPY.remote.createUnavailableTitle, isZh)}</span>
                    </p>
                    <p className="text-xs">{txt(COPY.remote.createTtsUnavailable, isZh)}</p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="remote-tts-text" className="text-xs font-medium text-[var(--ink-primary)]">
                      {txt(COPY.remote.ttsTextLabel, isZh)} <span aria-hidden="true" className="text-[var(--status-rose-ink)]">*</span>
                    </label>
                    <span className="text-xs font-mono-tabular text-[var(--ink-secondary)]">
                      {ttsText.length}/900
                    </span>
                  </div>
                  <textarea
                    id="remote-tts-text"
                    rows={4}
                    maxLength={900}
                    disabled={!ttsReady || submitting}
                    value={ttsText}
                    onChange={(e) => onDraftChange((prev) => ({ ...prev, ttsText: e.target.value }))}
                    placeholder={txt(COPY.remote.ttsTextPlaceholder, isZh)}
                    className="w-full rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 py-2.5 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
                  />
                </div>

                {installedTtsEngines.length > 1 && (
                  <div className="space-y-1.5">
                    <label htmlFor="remote-tts-engine" className="block text-xs font-medium text-[var(--ink-primary)]">
                      {isZh ? '语音引擎' : 'Speech Engine'}
                    </label>
                    <select
                      id="remote-tts-engine"
                      data-testid="remote-tts-engine"
                      disabled={!ttsReady || submitting}
                      value={effectiveTtsModel}
                      onChange={(e) => onDraftChange((prev) => ({ ...prev, ttsModel: e.target.value }))}
                      className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-base text-[var(--ink-primary)] disabled:opacity-50"
                    >
                      {installedTtsEngines.map((eng) => (
                        <option key={eng} value={eng}>
                          {speechEngineDisplayName(eng, isZh)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="remote-tts-voice" className="block text-xs font-medium text-[var(--ink-primary)]">
                    {txt(COPY.remote.ttsVoiceLabel, isZh)}
                  </label>
                  <select
                    id="remote-tts-voice"
                    disabled={!ttsReady || submitting || availableVoices.length === 0}
                    value={ttsVoiceId}
                    onChange={(e) => onDraftChange((prev) => ({ ...prev, ttsVoiceId: e.target.value }))}
                    className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-base text-[var(--ink-primary)] disabled:opacity-50"
                  >
                    {availableVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {isZh ? v.name : v.name_en || v.name}
                      </option>
                    ))}
                  </select>
                </div>

                {activeTtsCaps?.supportsDisentangledEmotion && (
                  <div className="space-y-2 rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-3">
                    <label htmlFor="remote-tts-emotion" className="block text-xs font-medium text-[var(--ink-primary)]">
                      {isZh ? '情感描述 (IndexTTS-2.5)' : 'Emotion Description (IndexTTS-2.5)'}
                    </label>
                    <input
                      id="remote-tts-emotion"
                      type="text"
                      maxLength={200}
                      disabled={!ttsReady || submitting}
                      value={ttsEmotionText}
                      onChange={(e) => onDraftChange((prev) => ({ ...prev, ttsEmotionText: e.target.value }))}
                      placeholder={isZh ? '例如：悲伤哽咽、兴奋急促（可选）' : 'e.g. tearful, excited (optional)'}
                      className="w-full min-h-[40px] rounded-xl bg-[var(--surface-card)] border border-[var(--border-default)] px-3 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)]"
                    />
                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-secondary)]">
                      <span>{isZh ? '情感强度' : 'Emotion Alpha'}</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        aria-label={isZh ? '情感强度' : 'Emotion Alpha'}
                        value={ttsEmotionAlpha}
                        onChange={(e) =>
                          onDraftChange((prev) => ({ ...prev, ttsEmotionAlpha: Number(e.target.value) }))
                        }
                        className="flex-1 accent-amber-500"
                      />
                      <span className="font-mono-tabular w-9 text-right">
                        {Math.round(ttsEmotionAlpha * 100)}%
                      </span>
                    </div>
                  </div>
                )}

                {activeTtsCaps?.supportsUltimateClone && (
                  <label className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] px-3.5 py-2.5 text-xs text-[var(--ink-primary)] cursor-pointer">
                    <span>{isZh ? 'VoxCPM2 终极克隆（保持原韵律）' : 'VoxCPM2 Ultimate Clone (preserve prosody)'}</span>
                    <input
                      type="checkbox"
                      checked={ttsUltimateClone}
                      onChange={(e) =>
                        onDraftChange((prev) => ({ ...prev, ttsUltimateClone: e.target.checked }))
                      }
                      className="accent-amber-500 w-4 h-4"
                    />
                  </label>
                )}

                {activeTtsCaps?.supportsInstructions !== false && !(activeTtsCaps?.supportsUltimateClone && ttsUltimateClone) && (
                <div className="space-y-1.5">
                  <label htmlFor="remote-tts-style" className="block text-xs font-medium text-[var(--ink-primary)]">
                    {txt(COPY.remote.ttsStyleLabel, isZh)}
                  </label>
                  <input
                    id="remote-tts-style"
                    type="text"
                    maxLength={300}
                    disabled={!ttsReady || submitting}
                    value={ttsStyle}
                    onChange={(e) => onDraftChange((prev) => ({ ...prev, ttsStyle: e.target.value }))}
                    placeholder={txt(COPY.remote.ttsStylePlaceholder, isZh)}
                    className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
                  />
                </div>
                )}

                {formErrorText && (
                  <div
                    ref={formErrorRef}
                    role="alert"
                    data-testid="remote-create-form-error"
                    className="rounded-2xl px-3.5 py-2.5 text-xs bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)]"
                  >
                    {formErrorText}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!ttsReady || submitting || !ttsText.trim()}
                  data-testid="remote-tts-submit"
                  className="w-full min-h-[48px] rounded-full bg-amber-400 text-[#0b0d12] text-sm font-semibold cursor-pointer disabled:opacity-45"
                >
                  {submitting ? txt(COPY.remote.submitting, isZh) : txt(COPY.remote.ttsSubmit, isZh)}
                </button>
              </form>
            </div>
          )}

          {/* SFX Panel */}
          {mode === 'sfx' && (
            <div
              id="remote-create-panel-sfx"
              role="tabpanel"
              aria-labelledby="remote-create-tab-sfx"
            >
              <form
                onSubmit={(e) => void handleSfxSubmit(e)}
                className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 space-y-4"
              >
                {!sfxReady && (
                  <div
                    role="status"
                    data-testid="remote-sfx-unavailable"
                    className="rounded-2xl p-3.5 bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)] space-y-1"
                  >
                    <p className="text-xs font-semibold inline-flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                      <span>{txt(COPY.remote.createUnavailableTitle, isZh)}</span>
                    </p>
                    <p className="text-xs">{txt(COPY.remote.createSfxUnavailable, isZh)}</p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="remote-sfx-prompt" className="text-xs font-medium text-[var(--ink-primary)]">
                      {txt(COPY.remote.sfxPromptLabel, isZh)} <span aria-hidden="true" className="text-[var(--status-rose-ink)]">*</span>
                    </label>
                    <span data-testid="remote-sfx-prompt-count" className="text-xs font-mono-tabular text-[var(--ink-secondary)]">
                      {sfxPrompt.length}/600
                    </span>
                  </div>
                  <textarea
                    id="remote-sfx-prompt"
                    rows={3}
                    maxLength={600}
                    disabled={!sfxReady || submitting}
                    value={sfxPrompt}
                    onChange={(e) => onDraftChange((prev) => ({ ...prev, sfxPrompt: e.target.value }))}
                    placeholder={txt(COPY.remote.sfxPromptPlaceholder, isZh)}
                    className="w-full rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 py-2.5 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[var(--ink-primary)]">
                    {txt(COPY.remote.sfxTypeLabel, isZh)}
                  </span>
                  <div
                    role="group"
                    aria-label={txt(COPY.a11y.remoteSfxTrackTypes, isZh)}
                    className="grid grid-cols-3 gap-2"
                  >
                    {(['sfx', 'music', 'instrument'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        disabled={!sfxReady || submitting}
                        aria-pressed={sfxType === t}
                        onClick={() => onDraftChange((prev) => ({ ...prev, sfxType: t }))}
                        className={`min-h-[44px] rounded-xl text-xs font-medium border cursor-pointer disabled:opacity-45 ${
                          sfxType === t
                            ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                            : 'bg-[var(--surface-inner)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                        }`}
                      >
                        {sfxTypeLabel(t)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="remote-sfx-duration" className="block text-xs font-medium text-[var(--ink-primary)]">
                    {fmt(txt(COPY.remote.sfxDurationLabel, isZh), { sec: sfxDuration })}
                  </label>
                  <input
                    id="remote-sfx-duration"
                    type="range"
                    min={1}
                    max={sfxMaxDur}
                    step={1}
                    disabled={!sfxReady || submitting}
                    value={sfxDuration}
                    onChange={(e) => onDraftChange((prev) => ({ ...prev, sfxDuration: Number(e.target.value) }))}
                    className="beui-slider w-full min-h-[44px] disabled:opacity-45"
                  />
                </div>

                {formErrorText && (
                  <div
                    ref={formErrorRef}
                    role="alert"
                    data-testid="remote-create-form-error"
                    className="rounded-2xl px-3.5 py-2.5 text-xs bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)]"
                  >
                    {formErrorText}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!sfxReady || submitting || !sfxPrompt.trim()}
                  data-testid="remote-sfx-submit"
                  className="w-full min-h-[48px] rounded-full bg-amber-400 text-[#0b0d12] text-sm font-semibold cursor-pointer disabled:opacity-45"
                >
                  {submitting ? txt(COPY.remote.submitting, isZh) : txt(COPY.remote.sfxSubmit, isZh)}
                </button>
              </form>
            </div>
          )}

          {/* Song Panel */}
          {mode === 'song' && (
            <div
              id="remote-create-panel-song"
              role="tabpanel"
              aria-labelledby="remote-create-tab-song"
            >
              <form
                onSubmit={(e) => void handleSongSubmit(e)}
                className="rounded-3xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 space-y-4"
              >
                {!songReady && (
                  <div
                    role="status"
                    data-testid="remote-song-unavailable"
                    className="rounded-2xl p-3.5 bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[var(--status-amber-ink)] space-y-1"
                  >
                    <p className="text-xs font-semibold inline-flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                      <span>{txt(COPY.remote.createUnavailableTitle, isZh)}</span>
                    </p>
                    <p className="text-xs">{txt(COPY.remote.createSongUnavailable, isZh)}</p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="remote-song-title" className="block text-xs font-medium text-[var(--ink-primary)]">
                    {txt(COPY.remote.songTitleLabel, isZh)}
                  </label>
                  <input
                    id="remote-song-title"
                    type="text"
                    maxLength={120}
                    disabled={!songReady || submitting}
                    value={songTitle}
                    onChange={(e) => onDraftChange((prev) => ({ ...prev, songTitle: e.target.value }))}
                    placeholder={txt(COPY.remote.songTitlePlaceholder, isZh)}
                    className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="remote-song-style" className="text-xs font-medium text-[var(--ink-primary)]">
                      {txt(COPY.remote.songStyleLabel, isZh)} <span aria-hidden="true" className="text-[var(--status-rose-ink)]">*</span>
                    </label>
                    <span data-testid="remote-song-style-count" className="text-xs font-mono-tabular text-[var(--ink-secondary)]">
                      {songStyle.length}/600
                    </span>
                  </div>
                  <textarea
                    id="remote-song-style"
                    rows={2}
                    maxLength={600}
                    disabled={!songReady || submitting}
                    value={songStyle}
                    onChange={(e) => onDraftChange((prev) => ({ ...prev, songStyle: e.target.value }))}
                    placeholder={txt(COPY.remote.songStylePlaceholder, isZh)}
                    className="w-full rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 py-2.5 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
                  />
                </div>

                <div className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface-inner)] border border-[var(--border-subtle)] px-3.5 py-2">
                  <span className="text-xs font-medium text-[var(--ink-primary)]">
                    {txt(COPY.remote.songInstrumentalLabel, isZh)}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={songInstrumental}
                    aria-label={txt(COPY.a11y.remoteSongInstrumentalToggle, isZh)}
                    disabled={!songReady || submitting}
                    onClick={() => onDraftChange((prev) => ({ ...prev, songInstrumental: !prev.songInstrumental }))}
                    className="min-w-[52px] min-h-[44px] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
                  >
                    <span
                      className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center ${
                        songInstrumental
                          ? 'bg-amber-400 justify-end'
                          : 'bg-[var(--surface-recessed)] border border-[var(--border-strong)] justify-start'
                      }`}
                    >
                      <span className="w-5 h-5 rounded-full bg-[var(--surface-card)] shadow-sm block" />
                    </span>
                  </button>
                </div>

                {!songInstrumental && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="remote-song-lyrics" className="text-xs font-medium text-[var(--ink-primary)]">
                        {txt(COPY.remote.songLyricsLabel, isZh)} <span aria-hidden="true" className="text-[var(--status-rose-ink)]">*</span>
                      </label>
                      <span data-testid="remote-song-lyrics-count" className="text-xs font-mono-tabular text-[var(--ink-secondary)]">
                        {songLyrics.length}/4000
                      </span>
                    </div>
                    <textarea
                      id="remote-song-lyrics"
                      rows={4}
                      maxLength={4000}
                      disabled={!songReady || submitting}
                      value={songLyrics}
                      onChange={(e) => onDraftChange((prev) => ({ ...prev, songLyrics: e.target.value }))}
                      placeholder={txt(COPY.remote.songLyricsPlaceholder, isZh)}
                      className="w-full rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 py-2.5 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="remote-song-duration" className="block text-xs font-medium text-[var(--ink-primary)]">
                      {txt(COPY.remote.songDurationLabel, isZh)}
                    </label>
                    <select
                      id="remote-song-duration"
                      disabled={!songReady || submitting}
                      value={songDuration}
                      onChange={(e) => onDraftChange((prev) => ({ ...prev, songDuration: Number(e.target.value) }))}
                      className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3 text-base text-[var(--ink-primary)] disabled:opacity-50"
                    >
                      {songDurationOptions.map((sec) => (
                        <option key={sec} value={sec}>
                          {sec}s
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="remote-song-lang" className="block text-xs font-medium text-[var(--ink-primary)]">
                      {txt(COPY.remote.songLanguageLabel, isZh)}
                    </label>
                    <select
                      id="remote-song-lang"
                      disabled={!songReady || submitting}
                      value={songLang}
                      onChange={(e) => onDraftChange((prev) => ({ ...prev, songLang: e.target.value }))}
                      className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3 text-base text-[var(--ink-primary)] disabled:opacity-50"
                    >
                      {(presets?.song_defaults?.languages ?? ['zh', 'en', 'ja', 'ko', 'auto']).map((l) => (
                        <option key={l} value={l}>
                          {langOptionLabel(l)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {formErrorText && (
                  <div
                    ref={formErrorRef}
                    role="alert"
                    data-testid="remote-create-form-error"
                    className="rounded-2xl px-3.5 py-2.5 text-xs bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)]"
                  >
                    {formErrorText}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!songReady || submitting || !songStyle.trim() || (!songInstrumental && !songLyrics.trim())}
                  data-testid="remote-song-submit"
                  className="w-full min-h-[48px] rounded-full bg-amber-400 text-[#0b0d12] text-sm font-semibold cursor-pointer disabled:opacity-45"
                >
                  {submitting ? txt(COPY.remote.submitting, isZh) : txt(COPY.remote.songSubmit, isZh)}
                </button>
              </form>
            </div>
          )}
        </>
      )}
    </div>
  )
}
