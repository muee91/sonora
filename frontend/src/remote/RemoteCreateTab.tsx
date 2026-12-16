import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Mic, Music, Sparkles } from 'lucide-react'
import { COPY, fmt, txt } from '../lib/copy'
import type {
  RemoteGenerateSfxInput,
  RemoteGenerateSongInput,
  RemoteGenerateTtsInput,
  RemotePresetsDto,
  RemoteSfxTrackType,
} from './remote-client'

type CreateMode = 'tts' | 'sfx' | 'song'

interface RemoteCreateTabProps {
  isZh: boolean
  presets: RemotePresetsDto | null
  submitting: boolean
  onSubmitTts: (input: RemoteGenerateTtsInput) => Promise<void>
  onSubmitSfx: (input: RemoteGenerateSfxInput) => Promise<void>
  onSubmitSong: (input: RemoteGenerateSongInput) => Promise<void>
}

export function RemoteCreateTab({
  isZh,
  presets,
  submitting,
  onSubmitTts,
  onSubmitSfx,
  onSubmitSong,
}: RemoteCreateTabProps) {
  const [mode, setMode] = useState<CreateMode>('tts')

  // TTS form state
  const [ttsText, setTtsText] = useState('')
  const [ttsVoiceId, setTtsVoiceId] = useState('breeze_preset_06')
  const [ttsStyle, setTtsStyle] = useState('')

  // SFX form state
  const [sfxPrompt, setSfxPrompt] = useState('')
  const [sfxType, setSfxType] = useState<RemoteSfxTrackType>('sfx')
  const [sfxDuration, setSfxDuration] = useState(8)

  // Song form state
  const [songTitle, setSongTitle] = useState('')
  const [songStyle, setSongStyle] = useState('')
  const [songLyrics, setSongLyrics] = useState('')
  const [songInstrumental, setSongInstrumental] = useState(false)
  const [songDuration, setSongDuration] = useState(60)
  const [songLang, setSongLang] = useState('zh')

  const [formError, setFormError] = useState<string | null>(null)

  const caps = presets?.capabilities
  const ttsReady = Boolean(caps?.tts)
  const sfxReady = Boolean(caps?.sfx)
  const songReady = Boolean(caps?.song)

  // Filter voices to those compatible with active TTS engines
  const availableVoices = useMemo(() => {
    const all = presets?.voices ?? []
    const engines = caps?.tts_engines ?? []
    const hasLocal = engines.includes('breeze-tts-2') || engines.includes('cosyvoice3-tts')
    const hasCloud = engines.some((eng) => eng.startsWith('gemini-'))
    return all.filter((v) => {
      if (v.source === 'cloud') return hasCloud
      return hasLocal
    })
  }, [presets?.voices, caps?.tts_engines])

  useEffect(() => {
    if (availableVoices.length > 0 && !availableVoices.some((v) => v.id === ttsVoiceId)) {
      setTtsVoiceId(availableVoices[0].id)
    }
  }, [availableVoices, ttsVoiceId])

  useEffect(() => {
    if (presets?.sfx_defaults) {
      setSfxDuration((prev) => Math.min(prev, presets.sfx_defaults.max_duration || 60))
    }
  }, [presets?.sfx_defaults])

  const sfxMaxDur = Math.max(4, Math.min(60, Math.round(presets?.sfx_defaults?.max_duration || 30)))

  const handleTtsSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    const text = ttsText.trim()
    if (!ttsReady || !text) return
    try {
      await onSubmitTts({
        text,
        voice_id: ttsVoiceId,
        style: ttsStyle.trim(),
        language: isZh ? 'zh-CN' : 'en-US',
      })
      setTtsText('')
      setTtsStyle('')
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSfxSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    const prompt = sfxPrompt.trim()
    if (!sfxReady || !prompt) return
    try {
      await onSubmitSfx({
        prompt,
        duration: sfxDuration,
        track_type: sfxType,
        normalize: true,
        loop_crossfade: sfxType === 'instrument',
      })
      setSfxPrompt('')
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSongSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    const style = songStyle.trim()
    const lyrics = songLyrics.trim()
    if (!songReady || !style) return
    if (!songInstrumental && !lyrics) {
      setFormError(txt(COPY.remote.songLyricsRequired, isZh))
      return
    }
    try {
      await onSubmitSong({
        title: songTitle.trim(),
        style_prompt: style,
        lyrics: songInstrumental ? '' : lyrics,
        instrumental: songInstrumental,
        duration_sec: songDuration,
        language: songLang,
        model_id: 'auto',
      })
      setSongTitle('')
      setSongStyle('')
      setSongLyrics('')
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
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

  return (
    <div className="space-y-4">
      <h1 className="font-display text-lg font-semibold text-[var(--ink-primary)]">
        {txt(COPY.remote.createHeading, isZh)}
      </h1>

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
                setMode(id)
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

      {formError && (
        <div
          role="alert"
          className="rounded-2xl px-3.5 py-2.5 text-xs bg-[var(--status-rose-bg)] border border-[var(--status-rose-border)] text-[var(--status-rose-ink)]"
        >
          {formError}
        </div>
      )}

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
                {txt(COPY.remote.ttsTextLabel, isZh)}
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
              onChange={(e) => setTtsText(e.target.value)}
              placeholder={txt(COPY.remote.ttsTextPlaceholder, isZh)}
              className="w-full rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="remote-tts-voice" className="block text-xs font-medium text-[var(--ink-primary)]">
              {txt(COPY.remote.ttsVoiceLabel, isZh)}
            </label>
            <select
              id="remote-tts-voice"
              disabled={!ttsReady || submitting || availableVoices.length === 0}
              value={ttsVoiceId}
              onChange={(e) => setTtsVoiceId(e.target.value)}
              className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-sm text-[var(--ink-primary)] disabled:opacity-50"
            >
              {availableVoices.map((v) => (
                <option key={v.id} value={v.id}>
                  {isZh ? v.name : v.name_en || v.name}
                </option>
              ))}
            </select>
          </div>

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
              onChange={(e) => setTtsStyle(e.target.value)}
              placeholder={txt(COPY.remote.ttsStylePlaceholder, isZh)}
              className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
            />
          </div>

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
            <label htmlFor="remote-sfx-prompt" className="block text-xs font-medium text-[var(--ink-primary)]">
              {txt(COPY.remote.sfxPromptLabel, isZh)}
            </label>
            <textarea
              id="remote-sfx-prompt"
              rows={3}
              maxLength={600}
              disabled={!sfxReady || submitting}
              value={sfxPrompt}
              onChange={(e) => setSfxPrompt(e.target.value)}
              placeholder={txt(COPY.remote.sfxPromptPlaceholder, isZh)}
              className="w-full rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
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
                  onClick={() => setSfxType(t)}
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
              onChange={(e) => setSfxDuration(Number(e.target.value))}
              className="beui-slider w-full min-h-[44px] disabled:opacity-45"
            />
          </div>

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
              onChange={(e) => setSongTitle(e.target.value)}
              placeholder={txt(COPY.remote.songTitlePlaceholder, isZh)}
              className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="remote-song-style" className="block text-xs font-medium text-[var(--ink-primary)]">
              {txt(COPY.remote.songStyleLabel, isZh)}
            </label>
            <textarea
              id="remote-song-style"
              rows={2}
              maxLength={600}
              disabled={!songReady || submitting}
              value={songStyle}
              onChange={(e) => setSongStyle(e.target.value)}
              placeholder={txt(COPY.remote.songStylePlaceholder, isZh)}
              className="w-full rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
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
              onClick={() => setSongInstrumental((v) => !v)}
              className={`min-w-[52px] min-h-[44px] inline-flex items-center justify-center cursor-pointer disabled:opacity-45`}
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
              <label htmlFor="remote-song-lyrics" className="block text-xs font-medium text-[var(--ink-primary)]">
                {txt(COPY.remote.songLyricsLabel, isZh)}
              </label>
              <textarea
                id="remote-song-lyrics"
                rows={4}
                maxLength={4000}
                disabled={!songReady || submitting}
                value={songLyrics}
                onChange={(e) => setSongLyrics(e.target.value)}
                placeholder={txt(COPY.remote.songLyricsPlaceholder, isZh)}
                className="w-full rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] disabled:opacity-50"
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
                onChange={(e) => setSongDuration(Number(e.target.value))}
                className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3 text-sm text-[var(--ink-primary)] disabled:opacity-50"
              >
                <option value={30}>30s</option>
                <option value={60}>60s</option>
                <option value={90}>90s</option>
                <option value={120}>120s</option>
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
                onChange={(e) => setSongLang(e.target.value)}
                className="w-full min-h-[44px] rounded-2xl bg-[var(--surface-recessed)] border border-[var(--border-strong)] px-3 text-sm text-[var(--ink-primary)] disabled:opacity-50"
              >
                {(presets?.song_defaults?.languages ?? ['zh', 'en', 'ja', 'ko', 'auto']).map((l) => (
                  <option key={l} value={l}>
                    {langOptionLabel(l)}
                  </option>
                ))}
              </select>
            </div>
          </div>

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
    </div>
  )
}
