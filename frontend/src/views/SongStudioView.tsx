import { useEffect, useMemo, useRef, useState } from 'react'
import { buildAgentCoverItem } from '../lib/agentCover'
import { formatDesktopError } from '@/lib/errors'
import { modelGate, ModelAction, ModelNotice, addonInstall } from '../components/beui/ModelGate'
import { submitKey, overlayOpen } from '@/lib/shortcuts'
import {
  BEUI_SPRING_SHEET,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  PillButton,
  SaveSingerVoiceModal,
  ShortScrollArea,
  SlidingTabs,
  SongMetaEditorDrawer,
  StudioWorkbenchShell,
  WaveformRangeSelector,
  playUiSound,
} from '@/components/beui'
import {
  AdaptiveStepper,
  AdaptiveStepperDecrement,
  AdaptiveStepperIncrement,
  AdaptiveStepperValue,
} from '@/components/motion/adaptive-stepper'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import { MorphPopover, MorphPopoverContent, MorphPopoverTrigger } from '@/components/motion/popover-morph'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/motion/select'
import { Switch } from '@/components/motion/switch'
import { TextShimmer } from '@/components/motion/text-shimmer'
import { FlashProgress } from '@/components/music/FlashControls'
import { ProducerChatPane, type ProducerDraft } from '@/components/music/ProducerChatPane'
import { ProducerDraftPanel } from '@/components/music/ProducerDraftPanel'
import { PromptLibraryPanel } from '@/components/music/PromptLibraryDrawer'
import { countSungLines, formatDurationChip } from '@/components/music/songFormatting'
import { SongHistoryCard } from '@/components/music/SongHistoryCard'
import {
  DEFAULT_LYRICS_EN,
  DEFAULT_LYRICS_ZH,
  SIMPLE_INSTRUMENTAL_IDEAS,
  SIMPLE_VOCAL_IDEAS,
  STRUCTURE_TAGS,
  STYLE_TAG_GROUPS,
  TIMBRE_SWAP_PRESETS,
} from '@/components/music/songPresets'
import { AgentChat } from '@/components/agent/AgentChat'
import { SongTuningPanel } from '@/components/music/SongTuningDrawer'
import { draftContextPayload, inspirationPayload } from '@/components/music/songProducer'
import { useAgentSession } from '@/hooks/useAgentSession'
import { readAgentAutoApprove, shouldUseSongDeepAgent } from '@/lib/sonoraAgent'
import {
  HEAVY_AGENT_ACTIONS,
  useSongStudio,
  type RepaintMode,
  type SongRoute,
  type SongStudioViewProps,
} from '@/components/music/useSongStudio'
import { CURATED_SONG_PROMPTS, parseFlashExamples, promptChanges, type SongPromptPreset } from '@/data/songPromptLibrary'
import { apiGet, apiPost } from '@/lib/api'
import { deriveSongTitle, formatTimecode, normalizeAudioUrl, stripLyricPronunciationHints } from '@/lib/audio'
import { COPY, txt } from '@/lib/copy'
import { modEnterShortcutLabel } from '@/lib/platform'
import { pickVocalRefWindow, trimLyricsToSeam } from '@/lib/song-extend'
import { HISTORY_LIMITS } from '@/lib/storage'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowUp,
  BookOpen,
  ChevronDown,
  Dices,
  Disc3,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  Music2,
  Paperclip,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Tags,
  ThumbsUp,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react'
export type { SongStudioViewProps } from '@/components/music/useSongStudio'

export function SongStudioView(props: SongStudioViewProps) {
  const {
    backend, songReady, isZh, onOpenSettings, composerMode, soundEnabled, userPickedModeRef,
    setLyricsExpanded, setStyleExpanded, setComposerMode, attachedSong, supportsInstrumental,
    instrumental, setInstrumental, setDraggingComposer, setAttachedSongId, setAgentPlan,
    handleImportLibrarySong, draggingComposer, attachedSongTitle, simpleIdea, setSimpleIdea,
    agentPlan, handlePlanUnifiedCommand, handleSimpleDirectGenerate, visibleSimpleIdeas,
    producerPlan, setProducerPlan, producerHistory, producerMessages, setProducerMessages, handleSendProducerMessage, sendProducerRef,
    inspiration, setInspiration, inspirationCount, engineAutoMeta,
    handleRestoreProducerVersion, handleUpdateProducerPlan, handleResetProducerChat,
    handleUndoProducerPlan, handleOpenProducerPlanInCustom,
    setIdeaBatchIdx, importingSong, triggerLibraryImport, state, attachedSongId,
    setPromptLibOpen, tuneBtnRef, tuneOpen, setTuneOpen, hasCustomTuning, aiComposing,
    generating, handleAiCompose, handleExecuteAgentPlan, hasLlm, setStylePrompt, stepFamily,
    isAceMusic, yue, language, setLanguage, durationOptions, durationSec, setDurationSec,
    maxDurationSec,
    bothSongEnginesReady, enginePicker, songEngineOptions, handleSwitchSongEngine, switchingEngine, isNative, flash, songTask,
    ggufPreviewAvailable, ggufPreviewSeconds, ggufPreviewPlaying, toggleGgufLivePreview,
    elapsed, abortRef, onNotify,
    agentPlanning, lyricsExpanded, styleExpanded, effectiveRoute, setRepaintMode,
    setRepaintStrength, repaintStart, repaintEnd, sourceSongDuration, setRepaintStart,
    setRepaintEnd, nativeStep, setExtendDraftPending, setExtendTuneOpen, setRoute, canEdit,
    canAdaptTrack, handleOpenAdaptTrack,
    stylePrompt, setAiDraftTitle, tagPickerOpen, setTagPickerOpen, toggleStyleTag,
    setDraggingSource, handleUploadSourceSong, draggingSource, sourceFileInputRef,
    uploadingSource, sourceSongUrl, sourceSongName, setSourceSongId, setSourceSongUrl,
    setSourceSongName, setSourceSongDuration, setSourceOrigLyrics, setExtendManualOffset,
    setRepaintManualRange, setExtendGoal, extendGoal, coverStrength, setCoverStrength,
    repaintMode, editFade, setEditFade, localDecode, setLocalDecode, extendTargetSec,
    extendManualOffset, onPlayTrack, extendTuneOpen, isRepaintSourceActive, player,
    onTogglePlay, sourceVocalGaps, repaintSections, extendingLyrics, lyrics, setExtendingLyrics,
    sourceOrigLyrics, sourceSongItem, extendDraftTargetSec, setLyrics, refVoiceId,
    changedLyricSpan, repaintManualRange, arrangement, bpm, insertStructureTag,
    extendDraftPending, lyricsRef, handleGenerateSong, songListFilter, setSongListFilter,
    libraryImportInputRef, pendingImportActionRef, handleClearHistory, effectiveSongModel,
    songListRef, metaTarget, setMetaTarget, generatingCoverKeys, onGenerateCover, locale,
    onUpdateSongMeta, promptLibOpen, setBpm, setKeyscale, singerModalTarget,
    setSingerModalTarget, setState,
    tuning, historyCard,
  } = useSongStudio(props)
  const gate = modelGate(isZh, 'song', isZh ? '写歌需要安装音乐生成模型' : 'Music generation requires a model',
    flash.available?.installing ? { state: 'downloading' } : addonInstall(backend, backend.song_model || backend.addons?.song_model || 'ace_step'))

  // Mutual exclusion + Escape closes right-column inspector back to Recent Tracks / Draft
  const [rightTab, setRightTab] = useState<'draft' | 'history'>('history')
  const {
    onComposerModeChange,
    agentOpen = false,
    onAgentOpenChange,
    agentLlm: propAgentLlm,
    songAgentContext,
    onSongAgentResult,
  } = props
  useEffect(() => {
    onComposerModeChange?.(composerMode)
  }, [composerMode, onComposerModeChange])
  const agentLlm = useMemo(() => ({
    llm: state.llm as unknown as Record<string, unknown>,
    llm_provider: state.llm.provider,
    llm_model: state.llm.model,
    llm_base_url: state.llm.base_url,
    llm_api_key: state.llm.api_key || '',
  }), [state.llm])
  const agentSession = useAgentSession({ profile: 'song', isZh, llm: agentLlm })
  const [inspirationOpen, setInspirationOpen] = useState(false)
  const [ideaFocusedPulse, setIdeaFocusedPulse] = useState(false)
  const simpleInputRef = useRef<HTMLTextAreaElement | null>(null)
  const prevProducerPlanRef = useRef<typeof producerPlan>(null)
  const hasPendingRefine = Boolean(producerPlan && simpleIdea.trim() && !attachedSong)
  const canShowDraftTab = composerMode === 'simple' && Boolean(producerPlan) && !attachedSong
  const isPureInstrumental = supportsInstrumental && instrumental
  const showSourceAdaptation = stepFamily && (effectiveRoute !== 'text2music' || Boolean(sourceSongUrl))
  useEffect(() => {
    if (producerPlan && producerPlan !== prevProducerPlanRef.current) {
      setPromptLibOpen(false)
      setTuneOpen(false)
      setRightTab('draft')
    } else if (!producerPlan) {
      setRightTab('history')
    }
    prevProducerPlanRef.current = producerPlan
  }, [producerPlan, setPromptLibOpen, setTuneOpen])

  const rightPanel: 'draft' | 'history' | 'prompts' | 'tuning' | 'agent' = promptLibOpen
    ? 'prompts'
    : tuneOpen
      ? 'tuning'
      : agentOpen && composerMode === 'custom'
        ? 'agent'
        : canShowDraftTab && rightTab === 'draft'
          ? 'draft'
          : 'history'
  const closeRightPanel = () => {
    setPromptLibOpen(false)
    setTuneOpen(false)
    onAgentOpenChange?.(false)
  }
  const openPromptsPanel = () => {
    setTuneOpen(false)
    onAgentOpenChange?.(false)
    setPromptLibOpen((v) => !v)
  }
  const openTuningPanel = () => {
    setPromptLibOpen(false)
    onAgentOpenChange?.(false)
    setTuneOpen((v) => !v)
  }
  useEffect(() => {
    if (agentOpen && composerMode === 'custom') {
      setPromptLibOpen(false)
      setTuneOpen(false)
    }
  }, [agentOpen, composerMode, setPromptLibOpen, setTuneOpen])
  useEffect(() => {
    if (!props.isActiveView) return
    if (rightPanel !== 'prompts' && rightPanel !== 'tuning' && rightPanel !== 'agent') return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented || overlayOpen()) return
        const activeEl = document.activeElement as HTMLElement | null
        const tag = activeEl?.tagName?.toLowerCase()
        if (
          rightPanel === 'agent' &&
          (tag === 'input' ||
            tag === 'textarea' ||
            tag === 'select' ||
            activeEl?.isContentEditable ||
            activeEl?.closest?.('[data-agent-chat]'))
        ) {
          return
        }
        setPromptLibOpen(false)
        setTuneOpen(false)
        onAgentOpenChange?.(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [props.isActiveView, rightPanel, setPromptLibOpen, setTuneOpen, onAgentOpenChange])
  useEffect(() => {
    if (generating) {
      setPromptLibOpen(false)
      setTuneOpen(false)
      onAgentOpenChange?.(false)
      setRightTab('history')
    }
  }, [generating, setPromptLibOpen, setTuneOpen, onAgentOpenChange])

  const activeDraftVersion = (() => {
    if (!producerPlan) return undefined
    let v = 0
    for (const m of producerMessages) {
      if (m.role === 'assistant' && m.plan) {
        v += 1
        if (m.plan === producerPlan) return v
      }
    }
    return undefined
  })()

  // Dice random preset (uses ACE official 200 examples when available, falls back to Sonora curated)
  const flashExamplesCacheRef = useRef<SongPromptPreset[] | null>(null)
  const applyPresetFromLibrary = (preset: SongPromptPreset, scope: 'full' | 'style' | 'lyrics' = 'full') => {
    const changes = promptChanges(preset, scope)
    const stayInSimple = composerMode === 'simple' && scope === 'full' && !attachedSong
    if (!stayInSimple) {
      userPickedModeRef.current = true
      setComposerMode('custom')
    }
    if (changes.stylePrompt !== undefined) setStylePrompt(changes.stylePrompt)
    if (changes.instrumental !== undefined) setInstrumental(changes.instrumental)
    if (changes.lyrics !== undefined) setLyrics(changes.lyrics)
    if (changes.language) setLanguage(changes.language)
    if (scope === 'full') {
      setDurationSec(-1)
      if (!isAceMusic) {
        setBpm(changes.metadata?.bpm != null ? String(changes.metadata.bpm) : '')
        setKeyscale(changes.metadata?.keyscale || '')
      } else {
        setBpm('')
        setKeyscale('')
        tuning.setTimesignature('')
      }
      setAiDraftTitle(changes.metadata?.title || '')
    } else if (!isAceMusic) {
      if (changes.metadata?.bpm != null) setBpm(String(changes.metadata.bpm))
      if (changes.metadata?.keyscale) setKeyscale(changes.metadata.keyscale)
    }
    if (stayInSimple) {
      const draft: ProducerDraft = {
        idea: preset.title,
        title: changes.metadata?.title || preset.title,
        stylePrompt: changes.stylePrompt ?? stylePrompt,
        lyrics: changes.lyrics ?? (changes.instrumental ? '[Instrumental]' : lyrics),
        language: changes.language || language,
        bpm: changes.metadata?.bpm ?? null,
        keyscale: changes.metadata?.keyscale ?? null,
        timesignature: null,
        durationSec: null,
        applyMeta: null,
        note: isZh
          ? '已载入范例草稿，可直接点下方生成，或点下面标签一键微调。'
          : 'Loaded preset into draft — generate directly or refine below.',
      }
      setProducerPlan(draft)
      setProducerMessages((prev) => [
        ...prev,
        {
          id: `preset-${Date.now()}`,
          role: 'assistant',
          text: '',
          plan: draft,
        },
      ])
      setPromptLibOpen(false)
      setRightTab('draft')
    }
    onNotify(
      isZh ? `已套用灵感范例「${preset.title}」` : `Applied preset "${preset.title}"`,
      'success',
    )
  }
  const handleRandomSongIdea = async () => {
    playUiSound('spark', soundEnabled)
    let pool = flashExamplesCacheRef.current
    if (!pool) {
      try {
        const raw = await apiGet<unknown>('/api/music/flash/examples')
        const parsed = parseFlashExamples(raw)
        pool = parsed.length ? parsed : CURATED_SONG_PROMPTS
        flashExamplesCacheRef.current = pool
      } catch {
        pool = CURATED_SONG_PROMPTS
      }
    }
    if (!pool.length) return
    const pick = pool[Math.floor(Math.random() * pool.length)]
    applyPresetFromLibrary(pick, 'full')
  }
  const cancelSong = () => {
    abortRef.current?.abort()
    void apiPost('/api/local/addons/task-cancel?expected=song', {}).catch((err) => {
      onNotify(
        isZh
          ? `停止后台任务失败：${formatDesktopError(err, isZh)}`
          : `Cancel failed: ${formatDesktopError(err, isZh)}`,
        'warning',
      )
    })
  }
  const stage = songTask.stage || (isZh ? '准备生成' : 'Preparing')
  const percent = songTask.percent > 0 ? Math.min(100, songTask.percent) : undefined
  const liveCardHidden = rightPanel !== 'history'
  const generatingButton = (
    <button
      type="button"
      disabled={!liveCardHidden}
      onClick={() => {
        if (!liveCardHidden) return
        playUiSound('switch', soundEnabled)
        closeRightPanel()
        setRightTab('history')
      }}
      className={`inline-flex items-center justify-center gap-2 h-9 px-5 rounded-[8px] border text-[13px] font-medium shrink-0 transition-colors bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)] ${
        liveCardHidden ? 'cursor-pointer hover:brightness-110' : 'cursor-default'
      }`}
    >
      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
      <TextShimmer duration={2.0} className="text-[13px] font-medium">
        {liveCardHidden
          ? isZh ? '查看生成进度' : 'View Progress'
          : isZh ? '生成中…' : 'Generating…'}
      </TextShimmer>
    </button>
  )
  const activeBatchCount = yue ? flash.yueBatch : stepFamily && isNative ? flash.stepBatch : flash.options.batch
  const setQuickBatchCount = (n: number) => {
    playUiSound('tick', soundEnabled)
    if (yue) flash.setYueBatch(n)
    else if (stepFamily && isNative) flash.setStepBatch(n)
    else flash.setOptions((prev) => ({ ...prev, batch: n, concurrency: Math.min(n, prev.concurrency) }))
  }
  const activeLoraLabel = flash.options.lora.trim()
    ? flash.options.lora.trim().split(/[\\/]/).pop()?.replace(/\.safetensors$/i, '') || 'LoRA'
    : ''
  const quickBatchToggle = isNative && !generating && !attachedSong ? (
    <div
      role="group"
      aria-label={isZh ? '生成版本数' : 'Versions per run'}
      title={isZh ? '一次生成 1 版或 2 版（A/B 挑歌更省心）' : 'Generate 1 or 2 versions for easy A/B picking'}
      className="inline-flex items-center gap-0.5 h-9 p-0.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] shrink-0"
    >
      {([1, 2] as const).map((n) => {
        const selected = activeBatchCount === n
        return (
          <button
            key={n}
            type="button"
            aria-pressed={selected}
            onClick={() => setQuickBatchCount(n)}
            className={`h-full px-2.5 rounded-[6px] font-mono-tabular text-[12px] font-medium transition-colors cursor-pointer ${
              selected
                ? 'bg-[var(--seg-active-bg)] text-[var(--ink-primary)] border border-[var(--seg-active-border)] [box-shadow:var(--seg-active-shadow)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
            }`}
          >
            ×{n}
          </button>
        )
      })}
    </div>
  ) : null

  const buildAgentContext = () => ({
    active_song_id: attachedSongId || attachedSong?.id || '',
    active_song_title: attachedSongTitle || '',
    language,
    language_explicit: language !== 'auto',
    songs: state.songHistory.slice(0, 30).map((s) => ({
      id: s.id,
      title: (s.title || '').trim() || deriveSongTitle(s.lyrics, s.stylePrompt, isZh),
      duration: s.duration || 0,
      audio_url: s.audioUrl,
      lyrics: s.lyrics || '',
      style_prompt: s.stylePrompt || '',
      model_id: s.modelId || '',
      instrumental: Boolean(s.instrumental),
    })),
    draft: producerPlan
      ? draftContextPayload(producerPlan)
      : composerMode === 'custom' && (stylePrompt.trim() || lyrics.trim())
        ? {
            title: tuning.aiDraftTitle || '',
            style_prompt: stylePrompt,
            lyrics,
            bpm: bpm.trim() !== '' && Number.isFinite(Number(bpm)) ? Number(bpm) : null,
            keyscale: tuning.keyscale,
            timesignature: tuning.timesignature,
            duration_sec: durationSec,
            language,
            instrumental,
          }
        : null,
    inspiration: inspirationPayload(inspiration),
    conversation_history: producerMessages
      .filter((m) => m.role === 'user')
      .slice(-6)
      .map((m) => m.text),
    model_id: effectiveSongModel || '',
  })

  const agentSongTakeKeyRef = useRef('')
  const archivedAgentRunIdRef = useRef('')
  useEffect(() => {
    const res = agentSession.result
    if (!res || (res.profile && res.profile !== 'song')) return
    if (agentSession.restoredRunId && res.run_id === agentSession.restoredRunId) return
    const lg = res.last_generation && typeof res.last_generation === 'object'
      ? (res.last_generation as Record<string, unknown>)
      : null
    if (!lg) return
    const audioUrlRaw = String(lg.audio_url || '')
    if (!audioUrlRaw) return
    const key = `${res.run_id || ''}:${audioUrlRaw}`
    if (agentSongTakeKeyRef.current === key) return
    agentSongTakeKeyRef.current = key
    const normUrl = normalizeAudioUrl(audioUrlRaw)
    const routeVal = String(lg.route || 'text2music')
    if (routeVal === 'ai_cover') {
      setState((prev) => {
        if (prev.coverHistory.some((c) => normalizeAudioUrl(c.audioUrl) === normUrl)) return prev
        return {
          ...prev,
          coverHistory: [
            buildAgentCoverItem(lg, {
              runId: res.run_id,
              isZh,
              localVoices: prev.localBreezeVoices,
              songHistory: prev.songHistory,
            }),
            ...prev.coverHistory,
          ].slice(0, HISTORY_LIMITS.cover),
        }
      })
      return
    }
    const createdAtLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    setState((prev) => {
      if (prev.songHistory.some((s) => normalizeAudioUrl(s.audioUrl) === normUrl)) return prev
      const itemTitle = String(lg.title || res.draft?.title || '').trim()
        || deriveSongTitle(String(lg.lyrics || ''), String(lg.style_prompt || ''), isZh)
      return {
        ...prev,
        songHistory: [
          {
            id: `agent-song-${res.run_id || Date.now().toString(36)}`,
            title: itemTitle,
            audioUrl: normUrl,
            duration: Number(lg.duration || 0),
            stylePrompt: String(lg.style_prompt || res.draft?.style_prompt || ''),
            lyrics: String(lg.lyrics || res.draft?.lyrics || ''),
            instrumental: Boolean(lg.instrumental),
            language: String(lg.language || res.draft?.language || 'zh'),
            modelId: String(lg.model_id || effectiveSongModel || ''),
            route: (routeVal === 'cover' || routeVal === 'repaint' || routeVal === 'extend' ? routeVal : 'text2music') as 'cover' | 'repaint' | 'extend' | 'text2music',
            createdAt: createdAtLabel,
          },
          ...prev.songHistory,
        ].slice(0, HISTORY_LIMITS.songs),
      }
    })
    props.onSongCreated?.()
    setRightTab('history')
    setPromptLibOpen(false)
    setTuneOpen(false)
  }, [agentSession.result, agentSession.restoredRunId, effectiveSongModel, isZh, props, setPromptLibOpen, setState, setTuneOpen])

  const sendProducer = async (overrideText?: string, chipLabel?: string) => {
    const raw = (overrideText ?? simpleIdea).trim()
    if (!raw || aiComposing || agentSession.running) return
    if (attachedSong || shouldUseSongDeepAgent(raw)) {
      const prevRunId = agentSession.result?.run_id || agentSession.run?.id || ''
      const prevMessage = agentSession.result?.message?.trim()
      if (prevRunId && prevMessage && archivedAgentRunIdRef.current !== prevRunId) {
        archivedAgentRunIdRef.current = prevRunId
        setProducerMessages((prev) => [
          ...prev,
          { id: `a-agent-${prevRunId}`, role: 'assistant', text: prevMessage },
        ])
      }
      setSimpleIdea('')
      setAgentPlan(null)
      const msgId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      setProducerMessages((prev) => [...prev, { id: msgId, role: 'user', text: chipLabel || raw }])
      await agentSession.startRun(raw, buildAgentContext(), { autoApprove: readAgentAutoApprove() })
      return
    }
    agentSession.clearRun()
    await handleSendProducerMessage(overrideText, chipLabel)
  }

  const applyAgentDraft = (draft: Record<string, unknown>) => {
    const langRaw = String(draft.language || 'zh')
    const lang: ProducerDraft['language'] =
      langRaw === 'zh' || langRaw === 'yue' || langRaw === 'en' || langRaw === 'ja' || langRaw === 'ko' || langRaw === 'auto'
        ? langRaw
        : 'zh'
    const nextPlan: ProducerDraft = {
      idea: String(draft.title || draft.style_prompt || ''),
      title: String(draft.title || ''),
      stylePrompt: String(draft.style_prompt || ''),
      lyrics: String(draft.lyrics || ''),
      bpm: typeof draft.bpm === 'number' ? draft.bpm : null,
      keyscale: typeof draft.keyscale === 'string' ? draft.keyscale : null,
      timesignature: typeof draft.timesignature === 'string' ? draft.timesignature : null,
      durationSec: typeof draft.duration_sec === 'number' ? draft.duration_sec : null,
      language: lang,
      note: isZh ? '来自制作人 Agent' : 'From Producer Agent',
    }
    setProducerPlan(nextPlan)
    setLanguage(lang)
    setRightTab('draft')
    setPromptLibOpen(false)
    setTuneOpen(false)
  }

  useEffect(() => {
    if (sendProducerRef) sendProducerRef.current = () => sendProducer()
    return () => {
      if (sendProducerRef) sendProducerRef.current = null
    }
  })

  return (
    <>
      <StudioWorkbenchShell
        ratio="7:5"
        rightVariant="divider"
        notice={backend.checked && !songReady ? <ModelNotice gate={gate} /> : undefined}
        leftClassName="lg:overflow-y-auto subtle-scroll pr-0.5 gap-3.5"
        left={
          <>
            {/* Shared fixed composer header — never unmounts or jumps on mode switch */}
            <div className="shrink-0 flex items-end justify-between gap-4">
              <div className="min-w-0">
                <h2 className="studio-page-title">
                  {composerMode === 'simple'
                    ? attachedSong
                      ? isZh ? '改编这首歌' : 'Remix Track'
                      : isZh ? '写一首新歌' : 'Compose a Song'
                    : isZh ? '专业编曲' : 'Custom Studio'}
                </h2>
                <p className="text-[13px] text-[var(--ink-muted)] mt-1.5">
                  {composerMode === 'simple'
                    ? attachedSong
                      ? isZh ? '用一句话说明想怎么调整曲风、乐器或歌词' : 'Describe how to transform the style, instruments, or lyrics'
                      : isZh ? '描述画面、情绪或故事，其余参数按需展开' : 'Describe a scene, mood, or story — expand controls only when needed'
                    : isZh ? '精控曲风描述、段落歌词、原曲重绘与续写' : 'Control style, structured lyrics, repaint, and extend'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <SlidingTabs<'simple' | 'custom'>
                  variant="segmented"
                  layoutId="song-composer-mode"
                  ariaLabel={txt(COPY.a11y.songStageTabs, isZh)}
                  size="xs"
                  soundEnabled={soundEnabled}
                  value={composerMode}
                  onChange={(next) => {
                    userPickedModeRef.current = true
                    if (next === 'simple') {
                      setLyricsExpanded(false)
                      setStyleExpanded(false)
                    }
                    setComposerMode(next)
                  }}
                  className="shrink-0"
                  options={[
                    { value: 'simple', label: isZh ? '灵感写歌' : 'Simple' },
                    { value: 'custom', label: isZh ? '专业模式' : 'Custom' },
                  ]}
                />
              </div>
            </div>

            <AnimatePresence mode="wait" initial={false}>
            {composerMode === 'simple' ? (
              /* SIMPLE MODE: 灵感写歌 (single clean surface, flush full-height, strong typographic lead) */
              <motion.div
                key="song-mode-simple"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="flex flex-col lg:flex-1 lg:min-h-0 gap-3.5"
              >
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setDraggingComposer(true)
                }}
                onDragLeave={() => setDraggingComposer(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDraggingComposer(false)
                  const songId = e.dataTransfer.getData('application/x-sonora-song-id')
                  if (songId) {
                    playUiSound('success', soundEnabled)
                    setAttachedSongId(songId)
                    setAgentPlan(null)
                    return
                  }
                  const file = e.dataTransfer.files?.[0]
                  if (file) void handleImportLibrarySong(file, 'attach')
                }}
                className={`flex flex-col lg:flex-1 lg:min-h-0 gap-3 rounded-[14px] transition-colors ${
                  draggingComposer
                    ? 'bg-[var(--status-amber-bg)] border border-dashed border-[var(--signal-accent)] p-2 -m-2'
                    : ''
                }`}
              >
                <ProducerChatPane
                  messages={producerMessages}
                  activePlan={producerPlan}
                  rightShowingDraft={rightPanel === 'draft'}
                  isZh={isZh}
                  busy={aiComposing}
                  generating={generating}
                  soundEnabled={soundEnabled}
                  attachedSong={Boolean(attachedSong)}
                  attachedSongTitle={attachedSongTitle}
                  starterIdeas={visibleSimpleIdeas.map((st) => ({
                    labelZh: st.labelZh,
                    labelEn: st.labelEn,
                    promptZh: st.ideaZh,
                    promptEn: st.ideaEn,
                  }))}
                  onPickStarter={(prompt) => {
                    setSimpleIdea(prompt)
                    setIdeaFocusedPulse(true)
                    window.setTimeout(() => setIdeaFocusedPulse(false), 650)
                    window.requestAnimationFrame(() => {
                      const el = simpleInputRef.current
                      if (!el) return
                      el.focus()
                      el.setSelectionRange(prompt.length, prompt.length)
                    })
                  }}
                  onRefreshStarters={() => setIdeaBatchIdx((n) => n + 1)}
                  onRandomIdea={() => void handleRandomSongIdea()}
                  promptLibOpen={promptLibOpen}
                  onOpenLibrary={() => {
                    playUiSound('switch', soundEnabled)
                    openPromptsPanel()
                  }}
                  onAttachAction={() => triggerLibraryImport('attach')}
                  onRestoreVersion={(plan) => {
                    handleRestoreProducerVersion(plan)
                    setPromptLibOpen(false)
                    setTuneOpen(false)
                    setRightTab('draft')
                  }}
                  onRevealDraft={() => {
                    setPromptLibOpen(false)
                    setTuneOpen(false)
                    setRightTab('draft')
                  }}
                  onResetChat={() => {
                    if (agentSession.running) return
                    handleResetProducerChat()
                    agentSession.resetSession()
                    setRightTab('history')
                  }}
                  onQuickRemixChip={(cmd) => {
                    setSimpleIdea(cmd)
                    void sendProducer(cmd, cmd)
                  }}
                  onQuickRefineChip={(prompt, label) => {
                    void handleSendProducerMessage(prompt, label)
                  }}
                  agentRun={agentSession.run}
                  agentEvents={agentSession.events}
                  agentResult={agentSession.result}
                  agentRunning={agentSession.running}
                  agentError={agentSession.error}
                  onAgentApprove={() => void agentSession.handleApprove()}
                  onAgentReject={() => void agentSession.handleReject()}
                  onAgentCancel={() => void agentSession.handleCancel()}
                  onAgentResume={() => void agentSession.handleResume()}
                  onApplyAgentDraft={applyAgentDraft}
                  onAgentSuggestion={(s) => setSimpleIdea(s)}
                  agentActivityKey={`${agentSession.events.length}-${agentSession.result ? 'done' : agentSession.running ? 'run' : 'idle'}`}
                />

                {/* In-place confirmation card when a track is attached & routed */}
                <AnimatePresence initial={false}>
                  {agentPlan && (
                    <motion.div
                      key="unified-agent-plan-card"
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={BEUI_SPRING_SNAPPY}
                      className={`shrink-0 px-3.5 py-2.5 rounded-[12px] border flex flex-wrap items-center justify-between gap-2.5 text-[12px] ${
                        agentPlan.action === 'clarify' || !agentPlan.ready
                          ? 'bg-status-amber-bg border-status-amber-border'
                          : 'bg-surface-inner border-amber-400/35'
                      }`}
                    >
                      <div className="flex flex-col gap-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="text-ink-primary">
                            {isZh ? agentPlan.summary_zh : agentPlan.summary_en}
                            {!agentPlan.ready && agentPlan.missing_model && (
                              <span className="text-status-amber-ink ml-1">
                                （{isZh ? `缺少 ${agentPlan.missing_model}` : `Missing ${agentPlan.missing_model}`}）
                              </span>
                            )}
                          </span>
                          <span className="text-[12px] font-mono-tabular text-ink-muted shrink-0 px-1.5 py-0.5 rounded-md bg-surface-inner border border-border-subtle">
                            {agentPlan.planner === 'llm' ? 'AI' : isZh ? '规则' : 'Rule'}
                          </span>
                        </div>
                        {Array.isArray(agentPlan.steps) && agentPlan.steps.length > 1 && (
                          <div className="flex flex-wrap items-center gap-1 pl-5 text-[11px] text-ink-muted">
                            {agentPlan.steps.map((st, idx) => (
                              <span key={`${st.action}-${idx}`} className="inline-flex items-center gap-1">
                                {idx > 0 && <span className="opacity-50">→</span>}
                                <span className="px-1.5 py-0.5 rounded-[5px] bg-surface-inner border border-border-subtle text-ink-secondary">
                                  {(isZh ? st.label_zh : st.label_en) || st.action}
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                        {!agentPlan.ready ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAgentPlan(null)
                              onOpenSettings('song')
                            }}
                            className="h-7 px-3 rounded-[7px] bg-amber-500 hover:bg-amber-400 text-[#090b10] text-[12px] font-semibold cursor-pointer transition-colors"
                          >
                            {isZh ? '去安装模型' : 'Install'}
                          </button>
                        ) : agentPlan.action !== 'clarify' ? (
                          <>
                            {HEAVY_AGENT_ACTIONS.has(agentPlan.action) && !(Array.isArray(agentPlan.steps) && agentPlan.steps.length > 1) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const p = agentPlan
                                  setAgentPlan(null)
                                  setSimpleIdea('')
                                  void handleExecuteAgentPlan(p, 'load')
                                }}
                                className="h-7 px-2.5 rounded-[7px] bg-surface-inner hover:bg-surface-hover border border-border-default text-[12px] font-medium text-ink-primary cursor-pointer transition-colors"
                              >
                                {isZh ? '载入编辑' : 'Load'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                const p = agentPlan
                                setAgentPlan(null)
                                setSimpleIdea('')
                                void handleExecuteAgentPlan(p, 'run')
                              }}
                              className="h-7 px-3 rounded-[7px] bg-amber-500 hover:bg-amber-400 text-[#090b10] text-[12px] font-semibold cursor-pointer transition-colors"
                            >
                              {Array.isArray(agentPlan.steps) && agentPlan.steps.length > 1
                                ? isZh ? '执行计划' : 'Run plan'
                                : HEAVY_AGENT_ACTIONS.has(agentPlan.action)
                                  ? isZh ? '直接生成' : 'Generate'
                                  : isZh ? '立即执行' : 'Run'}
                            </button>
                          </>
                        ) : null}
                        <button
                          type="button"
                          aria-label={isZh ? '关闭指令预览' : 'Dismiss'}
                          onClick={() => setAgentPlan(null)}
                          className="w-7 h-7 rounded-[7px] inline-flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover cursor-pointer transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {!attachedSong && !instrumental && backend.checked && !hasLlm && (
                  <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-ink-muted">
                    <span className="leading-snug">
                      {isZh
                        ? '还没有配置写词模型，对话构思前需先准备离线 Qwen3.5-4B 或云端密钥。'
                        : 'No lyric LLM configured yet. Set up offline Qwen3.5-4B or an API key for conversational drafting.'}
                    </span>
                    <div className="flex items-center gap-3 shrink-0 ml-auto">
                      <button
                        type="button"
                        onClick={() => {
                          userPickedModeRef.current = true
                          if (simpleIdea.trim()) setStylePrompt(simpleIdea.trim())
                          setComposerMode('custom')
                        }}
                        className="text-[12px] text-ink-muted hover:text-ink-primary underline-offset-2 hover:underline cursor-pointer transition-colors"
                      >
                        {isZh ? '手动写词' : 'Write Manually'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenSettings('llm')}
                        className="text-[12px] font-medium text-amber-400 dark:text-amber-300 hover:text-amber-300 dark:hover:text-amber-200 underline underline-offset-2 cursor-pointer transition-colors"
                      >
                        {isZh ? '去配置 / 下载' : 'Configure'}
                      </button>
                    </div>
                  </div>
                )}

                {/* SINGLE bottom input bar */}
                <div className={`shrink-0 rounded-[12px] bg-[var(--surface-card)] border p-2.5 space-y-2 transition-colors ${
                  ideaFocusedPulse
                    ? 'border-[var(--ring)] ring-1 ring-[var(--ring)]/30'
                    : 'border-[var(--border-default)] focus-within:border-[var(--ring)]'
                }`}>
                  {(attachedSong || (!attachedSong && !inspirationOpen && inspirationCount > 0)) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {attachedSong && (
                        <span className="inline-flex items-center gap-1.5 h-6.5 pl-2 pr-1 rounded-[6px] bg-[var(--status-amber-bg)] border border-[var(--status-amber-border)] text-[12px] font-medium text-[var(--status-amber-ink)] max-w-[260px]">
                          <Music2 className="w-3 h-3 text-amber-400 shrink-0" />
                          <span className="truncate">{attachedSongTitle}</span>
                          <button
                            type="button"
                            aria-label={isZh ? '移除附加歌曲' : 'Detach song'}
                            onClick={() => {
                              playUiSound('tap', soundEnabled)
                              setAttachedSongId(null)
                              setAgentPlan(null)
                              if (!agentSession.running) agentSession.clearRun()
                            }}
                            className="w-4 h-4 rounded-[4px] inline-flex items-center justify-center text-[var(--status-amber-ink)]/70 hover:text-[var(--status-amber-ink)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      )}
                      {!attachedSong && !inspirationOpen && inspirationCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setInspirationOpen(true)}
                          className="inline-flex items-center gap-1 h-6.5 px-2 rounded-[6px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"
                        >
                          <SlidersHorizontal className="w-3 h-3 opacity-80" />
                          <span>{isZh ? `创作约束 · ${inspirationCount}` : `Constraints · ${inspirationCount}`}</span>
                        </button>
                      )}
                    </div>
                  )}
                  {!attachedSong && inspirationOpen && (
                    <div className="rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] p-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
                          {isZh ? '创作约束（可选）' : 'Constraints (optional)'}
                        </span>
                        <div className="flex items-center gap-2">
                          {inspirationCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setInspiration({ story: '', keywords: '', mustInclude: '', avoid: '', rhyme: '', referenceLyrics: '' })}
                              className="text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] underline-offset-2 hover:underline cursor-pointer"
                            >
                              {isZh ? '清空' : 'Clear'}
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={isZh ? '收起创作约束' : 'Close constraints'}
                            onClick={() => setInspirationOpen(false)}
                            className="w-5 h-5 rounded-[4px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="text"
                          aria-label={isZh ? '灵感故事' : 'Story'}
                          value={inspiration.story}
                          onChange={(e) => setInspiration({ ...inspiration, story: e.target.value })}
                          placeholder={isZh ? '故事背景 / 想表达的情绪…' : 'Story / mood…'}
                          className="col-span-2 h-7 px-2 rounded-[7px] bg-[var(--surface-card)] border border-[var(--border-subtle)] focus:border-[var(--ring)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none transition-colors"
                        />
                        <input
                          type="text"
                          aria-label={isZh ? '关键词' : 'Keywords'}
                          value={inspiration.keywords}
                          onChange={(e) => setInspiration({ ...inspiration, keywords: e.target.value })}
                          placeholder={isZh ? '关键词：雨夜、旧车站…' : 'Keywords: rain, old station…'}
                          className="h-7 px-2 rounded-[7px] bg-[var(--surface-card)] border border-[var(--border-subtle)] focus:border-[var(--ring)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none transition-colors"
                        />
                        <input
                          type="text"
                          aria-label={isZh ? '必须出现' : 'Must include'}
                          value={inspiration.mustInclude}
                          onChange={(e) => setInspiration({ ...inspiration, mustInclude: e.target.value })}
                          placeholder={isZh ? '必须出现：那句歌词 / 意象…' : 'Must include…'}
                          className="h-7 px-2 rounded-[7px] bg-[var(--surface-card)] border border-[var(--border-subtle)] focus:border-[var(--ring)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none transition-colors"
                        />
                        <input
                          type="text"
                          aria-label={isZh ? '避免' : 'Avoid'}
                          value={inspiration.avoid}
                          onChange={(e) => setInspiration({ ...inspiration, avoid: e.target.value })}
                          placeholder={isZh ? '避免：老套押韵 / 说教…' : 'Avoid…'}
                          className="h-7 px-2 rounded-[7px] bg-[var(--surface-card)] border border-[var(--border-subtle)] focus:border-[var(--ring)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none transition-colors"
                        />
                        <input
                          type="text"
                          aria-label={isZh ? '押韵要求' : 'Rhyme'}
                          value={inspiration.rhyme}
                          onChange={(e) => setInspiration({ ...inspiration, rhyme: e.target.value })}
                          placeholder={isZh ? '押韵：ang / 每句尾韵…' : 'Rhyme scheme…'}
                          className="h-7 px-2 rounded-[7px] bg-[var(--surface-card)] border border-[var(--border-subtle)] focus:border-[var(--ring)] text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none transition-colors"
                        />
                        <textarea
                          rows={2}
                          aria-label={isZh ? '参考歌词片段' : 'Reference lyrics'}
                          value={inspiration.referenceLyrics}
                          onChange={(e) => setInspiration({ ...inspiration, referenceLyrics: e.target.value })}
                          placeholder={isZh ? '参考歌词片段（只学语气节奏，不照抄）…' : 'Reference lyric fragment (tone only)…'}
                          className="col-span-2 min-h-[48px] px-2 py-1.5 rounded-[7px] bg-[var(--surface-card)] border border-[var(--border-subtle)] focus:border-[var(--ring)] text-[12px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none resize-none transition-colors"
                        />
                      </div>
                    </div>
                  )}
                  <div className="flex items-end gap-2">
                    <DropdownMenu sound={soundEnabled}>
                      <DropdownMenuTrigger>
                        <button
                          type="button"
                          aria-label={isZh ? '附加与创作约束' : 'Attach & constraints'}
                          title={isZh ? '从灵感库挑选 / 改编歌曲 / 创作约束' : 'Library, attach song or constraints'}
                          className={`relative inline-flex items-center justify-center w-8.5 h-8.5 rounded-[8px] border transition-colors cursor-pointer shrink-0 ${
                            inspirationOpen || inspirationCount > 0 || promptLibOpen
                              ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                              : 'bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          <Plus className="w-4 h-4" />
                          {inspirationCount > 0 && (
                            <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] text-[9.5px] font-mono-tabular font-semibold inline-flex items-center justify-center">
                              {inspirationCount}
                            </span>
                          )}
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" side="top" className="min-w-[208px]">
                        <DropdownMenuItem onSelect={() => triggerLibraryImport('attach')}>
                          <Paperclip className="w-3.5 h-3.5 mr-2 opacity-80" />
                          <span>{isZh ? '导入本地音频并改编' : 'Import audio to remix'}</span>
                        </DropdownMenuItem>
                        {!attachedSong && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => setInspirationOpen((v) => !v)}>
                              <SlidersHorizontal className="w-3.5 h-3.5 mr-2 opacity-80" />
                              <span>{isZh ? '创作约束（关键词/参考词）' : 'Constraints (keywords/ref)'}</span>
                              {inspirationCount > 0 && (
                                <span className="ml-auto font-mono-tabular text-[11px] text-[var(--ink-muted)]">
                                  {inspirationCount}
                                </span>
                              )}
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <textarea
                      ref={simpleInputRef}
                      rows={1}
                      aria-label={attachedSong ? (isZh ? '改编要求' : 'Remix instructions') : (isZh ? '歌曲灵感' : 'Song idea')}
                      value={simpleIdea}
                      onChange={(e) => {
                        setSimpleIdea(e.target.value)
                        if (agentPlan) setAgentPlan(null)
                        e.target.style.height = 'auto'
                        e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`
                      }}
                      onKeyDown={(e) => {
                        if (submitKey(e.nativeEvent) && !overlayOpen()) {
                          e.preventDefault()
                          e.stopPropagation()
                          if (attachedSong || hasPendingRefine) void sendProducer()
                          else void handleSimpleDirectGenerate()
                          return
                        }
                        if (
                          e.key === 'Enter' &&
                          !e.shiftKey &&
                          !e.nativeEvent.isComposing &&
                          !overlayOpen()
                        ) {
                          e.preventDefault()
                          void sendProducer()
                        }
                      }}
                      placeholder={
                        attachedSong
                          ? isZh
                            ? '问这首歌的歌词翻译/点评，或直接说怎么改编（如提伴奏、换钢琴、翻唱）…'
                            : 'Ask to translate/review lyrics, or describe how to remix this track…'
                          : producerMessages.length > 0
                            ? isZh
                              ? '继续提要求，比如：再温柔一点、加点钢琴声…'
                              : 'Refine your song, e.g. softer, add gentle piano…'
                            : isZh
                              ? '说一句你想写的歌，回车一起聊方案…'
                              : 'Describe the song you want, press Enter to chat…'
                      }
                      className="flex-1 min-h-[36px] max-h-28 py-1.5 px-1 bg-transparent text-[14px] leading-[1.5] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none resize-none"
                    />
                    <button
                      type="button"
                      disabled={!simpleIdea.trim() || aiComposing || agentPlanning || generating || agentSession.running}
                      onClick={() => {
                        void sendProducer()
                      }}
                      className={`inline-flex items-center gap-1 h-8.5 px-3 rounded-[8px] border text-[12.5px] transition-colors cursor-pointer disabled:bg-[var(--surface-inner)] disabled:text-[var(--ink-muted)] disabled:border-[var(--border-default)] disabled:font-medium disabled:cursor-not-allowed shrink-0 ${
                        hasPendingRefine
                          ? 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] border-transparent font-semibold'
                          : 'bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border-[var(--border-default)] text-[var(--ink-primary)] font-medium'
                      }`}
                    >
                      {aiComposing || agentPlanning || agentSession.running ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ArrowUp className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {hasPendingRefine
                          ? (isZh ? '按要求修改' : 'Update draft')
                          : (isZh ? '发送' : 'Send')}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
              </motion.div>
            ) : (
              <motion.div
                key="song-mode-custom"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="flex flex-col lg:flex-1 lg:min-h-0 gap-3"
              >
            {/* ZONE 1: QUIET TITLE & UTILITY BAR (Custom Mode) */}
            {!lyricsExpanded && !styleExpanded && (
              <div className="shrink-0 flex items-center gap-2">
                <div className="flex-1 min-w-0 flex items-center gap-1.5 h-8 px-3 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] focus-within:border-[var(--ring)] transition-colors">
                  <input
                    type="text"
                    value={tuning.aiDraftTitle}
                    maxLength={80}
                    onChange={(e) => setAiDraftTitle(e.target.value)}
                    aria-label={isZh ? '歌曲标题' : 'Song title'}
                    placeholder={isZh ? '歌曲标题（可选，留空自动起名）' : 'Song title (optional)'}
                    className="w-full min-w-0 bg-transparent text-[13px] font-medium text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] placeholder:font-normal focus:outline-none"
                  />
                  {tuning.aiDraftTitle.trim() && (
                    <button
                      type="button"
                      aria-label={isZh ? '清空标题' : 'Clear title'}
                      onClick={() => setAiDraftTitle('')}
                      className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <div className="shrink-0 flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-expanded={promptLibOpen}
                    onClick={() => {
                      playUiSound('switch', soundEnabled)
                      openPromptsPanel()
                    }}
                    className={`shrink-0 inline-flex items-center gap-1 h-8 px-2 rounded-[7px] text-[12px] font-medium transition-colors cursor-pointer ${
                      promptLibOpen
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] border border-[var(--status-amber-border)]'
                        : 'bg-transparent text-[var(--ink-secondary)] border border-transparent hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5 opacity-80" />
                    <span>{isZh ? '灵感库' : 'Library'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRandomSongIdea()}
                    title={isZh ? '随机填入一首官方示例或精选灵感' : 'Fill a random song example'}
                    className="shrink-0 inline-flex items-center gap-1 h-8 px-2 rounded-[7px] text-[12px] font-medium bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                  >
                    <Dices className="w-3.5 h-3.5" />
                    <span>{isZh ? '随机' : 'Dice'}</span>
                  </button>
                  {canAdaptTrack && !showSourceAdaptation && (
                    <button
                      type="button"
                      disabled={switchingEngine || generating}
                      onClick={() => void handleOpenAdaptTrack()}
                      className="shrink-0 inline-flex items-center gap-1 h-8 px-2 rounded-[7px] text-[12px] font-medium bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Paperclip className="w-3.5 h-3.5 opacity-80" />
                      <span>{isZh ? '原曲改编' : 'Adapt Track'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* CONDITIONAL SOURCE SONG ADAPTATION CARD (only shown when adapting an existing track) */}
            <AnimatePresence initial={false}>
              {!lyricsExpanded && !styleExpanded && showSourceAdaptation && (
                <motion.div
                  key="song-source-panel"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={BEUI_SPRING_SHEET}
                  className="overflow-hidden shrink-0"
                >
                  <div className="rounded-[12px] bg-[var(--surface-card)] border border-[var(--border-subtle)] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <SlidingTabs<'cover' | 'repaint' | 'extend'>
                        layoutId="song-route-tabs"
                        ariaLabel={txt(COPY.a11y.songOpTabs, isZh)}
                        size="xs"
                        soundEnabled={soundEnabled}
                        value={effectiveRoute === 'text2music' ? 'cover' : effectiveRoute}
                        onChange={(nextRoute) => {
                          if (nextRoute === 'repaint') {
                            setRepaintMode('aggressive')
                            setRepaintStrength(0.85)
                            if (repaintStart >= repaintEnd) {
                              const maxDur = Math.max(5, Math.round(sourceSongDuration || 20))
                              setRepaintStart(0)
                              setRepaintEnd(Math.min(20, maxDur))
                            }
                            if (nativeStep && sourceSongDuration > 0) {
                              setRepaintStart(0)
                              setRepaintEnd(Math.min(20, sourceSongDuration))
                            }
                          } else if (nextRoute === 'extend') {
                            if (nativeStep && sourceSongDuration > 0) setRepaintStart(Math.min(599, sourceSongDuration))
                            setRepaintMode('balanced')
                            setRepaintStrength(0.65)
                          }
                          setExtendDraftPending(false)
                          setExtendTuneOpen(false)
                          setRoute(nextRoute)
                        }}
                        options={[
                          { value: 'cover', label: isZh ? '换风' : 'Cover' },
                          ...(!canEdit ? [] : [
                            { value: 'repaint' as const, label: isZh ? '重绘' : 'Repaint' },
                            { value: 'extend' as const, label: isZh ? '续写' : 'Extend' },
                          ]),
                        ]}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          playUiSound('tap', soundEnabled)
                          setSourceSongId('')
                          setSourceSongUrl('')
                          setSourceSongName('')
                          setSourceSongDuration(0)
                          setSourceOrigLyrics('')
                          setExtendManualOffset(0)
                          setExtendTuneOpen(false)
                          setExtendDraftPending(false)
                          setRepaintManualRange(false)
                          setRoute('text2music')
                        }}
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-[6px] text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                        <span>{isZh ? '退出改编' : 'Exit'}</span>
                      </button>
                    </div>
                <div
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDraggingSource(true)
                  }}
                  onDragLeave={() => setDraggingSource(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDraggingSource(false)
                    const file = e.dataTransfer.files?.[0]
                    if (file) handleUploadSourceSong(file)
                  }}
                  className={`px-3.5 py-2 rounded-[10px] border transition-colors space-y-1.5 ${
                    draggingSource
                      ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] border-dashed'
                      : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <input
                        ref={sourceFileInputRef}
                        type="file"
                        accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (file) handleUploadSourceSong(file)
                          e.target.value = ''
                        }}
                      />
                      {uploadingSource ? (
                        <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--status-amber-ink)]">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>{isZh ? '正在载入原曲…' : 'Uploading track…'}</span>
                        </span>
                      ) : sourceSongUrl ? (
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                          <span
                            title={sourceSongName}
                            className="text-[12px] font-medium text-[var(--ink-primary)] truncate max-w-[165px]"
                          >
                            {sourceSongName || (isZh ? '已载入原曲' : 'Source Track')}
                          </span>
                          {sourceSongDuration > 0 && (
                            <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)] shrink-0">
                              {formatTimecode(sourceSongDuration)}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => sourceFileInputRef.current?.click()}
                            className="text-[12px] text-[var(--status-amber-ink)] hover:opacity-80 underline cursor-pointer shrink-0 ml-0.5"
                          >
                            {isZh ? '更换' : 'Swap'}
                          </button>
                          <button
                            type="button"
                            aria-label={isZh ? '清除原曲' : 'Clear source track'}
                            onClick={() => {
                              playUiSound('tap', soundEnabled)
                              setSourceSongId('')
                              setSourceSongUrl('')
                              setSourceSongName('')
                              setSourceSongDuration(0)
                              setSourceOrigLyrics('')
                              setExtendManualOffset(0)
                              setExtendTuneOpen(false)
                              setExtendDraftPending(false)
                              setRepaintManualRange(false)
                              setRoute('text2music')
                            }}
                            className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--status-rose-ink)] hover:bg-rose-500/10 cursor-pointer shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => sourceFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[6px] bg-[var(--surface-inner)] hover:bg-[var(--surface-hover)] border border-[var(--border-default)] text-[12px] font-medium text-[var(--ink-primary)] cursor-pointer transition-colors"
                        >
                          <Upload className="w-3 h-3 text-amber-400" />
                          <span>{isZh ? '选择/拖入原曲' : 'Choose / Drop Track'}</span>
                        </button>
                      )}
                    </div>

                    {effectiveRoute === 'extend' ? (
                      <div className="flex items-center gap-1 shrink-0 p-0.5 rounded-full bg-surface-inner border border-border-default">
                        {(
                          [
                            { id: 'section', zh: '续写一段', en: 'Add Section' },
                            { id: 'outro', zh: '自然收尾', en: 'Outro' },
                            { id: 'full', zh: '扩成完整版', en: 'Full' },
                          ] as const
                        ).map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              setExtendGoal(g.id)
                              setExtendManualOffset(0)
                            }}
                            className={`h-6 px-2.5 rounded-full text-[12px] font-medium transition-colors cursor-pointer ${
                              extendGoal === g.id || (extendGoal === 'auto' && g.id === 'section')
                                ? 'bg-status-amber-bg text-status-amber-ink shadow-xs'
                                : 'text-ink-secondary hover:text-ink-primary'
                            }`}
                          >
                            {isZh ? g.zh : g.en}
                          </button>
                        ))}
                      </div>
                    ) : nativeStep && effectiveRoute === 'cover' ? (
                      <span className="text-[12px] text-ink-muted">{isZh ? '跟随原曲时长 · 最长 10 分钟' : 'Source length · up to 10 min'}</span>
                    ) : effectiveRoute === 'cover' ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[12px] text-ink-muted">{isZh ? '保真' : 'Fidelity'}</span>
                        <AdaptiveStepper
                          size="sm"
                          min={0}
                          max={1}
                          step={0.05}
                          value={coverStrength}
                          onValueChange={(v) => setCoverStrength(Number(v.toFixed(2)))}
                          aria-label={isZh ? '保真强度' : 'Cover Fidelity'}
                        >
                          <AdaptiveStepperDecrement />
                          <AdaptiveStepperValue>{coverStrength.toFixed(2)}</AdaptiveStepperValue>
                          <AdaptiveStepperIncrement />
                        </AdaptiveStepper>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        <span className="text-[12px] text-[var(--ink-muted)]">{isZh ? '起点' : 'Start'}</span>
                        <AdaptiveStepper
                          size="sm"
                          min={0}
                          max={600}
                          step={1}
                          value={repaintStart}
                          onValueChange={(v) => {
                            setRepaintManualRange(true)
                            setRepaintStart(v)
                          }}
                          aria-label={isZh ? '重绘起点秒' : 'Repaint start sec'}
                        >
                          <AdaptiveStepperDecrement />
                          <AdaptiveStepperValue>{`${repaintStart}s`}</AdaptiveStepperValue>
                          <AdaptiveStepperIncrement />
                        </AdaptiveStepper>
                        <span className="text-[12px] text-[var(--ink-muted)]">{isZh ? '终点' : 'End'}</span>
                        <AdaptiveStepper
                          size="sm"
                          min={1}
                          max={600}
                          step={1}
                          value={repaintEnd}
                          onValueChange={(v) => {
                            setRepaintManualRange(true)
                            setRepaintEnd(v)
                          }}
                          aria-label={isZh ? '重绘终点秒' : 'Repaint end sec'}
                        >
                          <AdaptiveStepperDecrement />
                          <AdaptiveStepperValue>{`${repaintEnd}s`}</AdaptiveStepperValue>
                          <AdaptiveStepperIncrement />
                        </AdaptiveStepper>
                        {!nativeStep && <Select
                          value={repaintMode}
                          onValueChange={(v) => setRepaintMode(v as RepaintMode)}
                          className="w-[92px]"
                        >
                          <SelectTrigger
                            aria-label={isZh ? '重绘模式' : 'Repaint Mode'}
                            className="h-8 px-2.5 rounded-[7px] bg-[var(--surface-card)] border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)]"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="min-w-[110px]">
                            <SelectItem value="balanced">{isZh ? '平衡' : 'Balanced'}</SelectItem>
                            <SelectItem value="conservative">{isZh ? '保守' : 'Conservative'}</SelectItem>
                            <SelectItem value="aggressive">{isZh ? '激进' : 'Aggressive'}</SelectItem>
                          </SelectContent>
                        </Select>}
                      </div>
                    )}
                  </div>

                  {nativeStep && (effectiveRoute === 'repaint' || effectiveRoute === 'extend') && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-ink-muted">{isZh ? '接缝淡化' : 'Edit fade'}</span>
                      <SlidingTabs<typeof editFade> layoutId="step-edit-fade" size="xs" soundEnabled={soundEnabled}
                        ariaLabel={isZh ? '接缝淡化' : 'Edit fade'} value={editFade} onChange={setEditFade}
                        options={[
                          { value: 'auto', label: isZh ? '自动' : 'Auto' },
                          { value: '20', label: '20 ms' },
                          { value: '80', label: '80 ms' },
                          { value: '200', label: '200 ms' },
                        ]}/>
                    </div>
                  )}

                  {nativeStep && (effectiveRoute === 'repaint' || effectiveRoute === 'extend') && repaintStart >= 22 && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                      <span>{isZh ? '局部加速' : 'Local decode'}</span>
                      <Switch size="sm" checked={localDecode} ariaLabel={isZh ? '局部加速' : 'Local decode'}
                        onCheckedChange={(value) => {
                          playUiSound('switch', soundEnabled)
                          setLocalDecode(value)
                        }}/>
                      <span>{isZh
                        ? '仅用切点前约 20 秒作为解码上下文，生成结果可能不同'
                        : 'Uses about 20s of preceding decoder context. Results may differ.'}</span>
                    </div>
                  )}

                  {/* Quick Instrumental Timbre-Swap Presets (Cover) */}
                  {effectiveRoute === 'cover' && (
                    <div className="pt-1.5 border-t border-[var(--border-subtle)] flex items-center gap-1.5 flex-wrap">
                      <span className="text-[12px] text-[var(--ink-muted)] shrink-0 mr-0.5">
                        {isZh ? '换音色纯音乐：' : 'Re-voice Inst.:'}
                      </span>
                      {TIMBRE_SWAP_PRESETS.map((preset) => {
                        const targetTxt = preset.prompt
                        const active = instrumental && stylePrompt.trim() === targetTxt
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              setInstrumental(true)
                              setStylePrompt(targetTxt)
                              setAiDraftTitle('')
                            }}
                            className={`h-6.5 px-2.5 rounded-[6px] text-[12px] font-medium border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                                : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                            }`}
                          >
                            {isZh ? preset.zh : preset.en}
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {/* Calm 3-row Extend Panel: Summary + Waveform + Collapsible Details */}
                  {effectiveRoute === 'extend' && sourceSongUrl && (
                    <div className="space-y-1.5 pt-1 border-t border-border-subtle">
                      {/* Row 2: concise summary + preview + collapsible tune toggle */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-mono-tabular text-[12px] text-ink-secondary">
                          {isZh ? '从 ' : 'From '}
                          <span className="font-semibold text-[var(--status-amber-ink)]">
                            {formatTimecode(repaintStart)}
                          </span>
                          {isZh ? ' 续写 → 预计 ' : ' → '}
                          <span className="font-semibold text-ink-primary">
                            {formatTimecode(extendTargetSec)}
                          </span>
                          {extendManualOffset !== 0 && (
                            <span
                              className={`ml-1.5 text-[12px] ${
                                Math.abs(extendManualOffset) >= 30
                                  ? 'text-amber-600 dark:text-[var(--status-amber-ink)] font-medium'
                                  : 'text-ink-muted'
                              }`}
                            >
                              ({extendManualOffset > 0 ? '+' : ''}
                              {extendManualOffset}s)
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              playUiSound('tap', soundEnabled)
                              const previewStart = Math.max(0, repaintStart - 4)
                              onPlayTrack(
                                {
                                  id: 'song-repaint-preview',
                                  url: sourceSongUrl,
                                  title: sourceSongName || (isZh ? '续写衔接试听' : 'Seam Preview'),
                                  subtitle: isZh ? '衔接点试听' : 'Seam preview',
                                  duration: sourceSongDuration || Math.max(repaintStart + 2, 30),
                                  source: 'song',
                                  startTime: previewStart,
                                  stopAt: Math.min(sourceSongDuration || repaintStart + 1, repaintStart + 0.8),
                                },
                                previewStart,
                              )
                            }}
                            className="inline-flex items-center gap-1 h-6.5 px-2.5 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[12px] font-medium text-ink-primary transition-colors cursor-pointer"
                          >
                            <Play className="w-2.5 h-2.5 fill-current" />
                            <span>{isZh ? '试听衔接' : 'Preview'}</span>
                          </button>
                          <button
                            type="button"
                            aria-expanded={extendTuneOpen}
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              setExtendTuneOpen((v) => !v)
                            }}
                            className={`inline-flex items-center gap-1 h-6.5 px-2.5 rounded-full border text-[12px] font-medium transition-colors cursor-pointer ${
                              extendTuneOpen || extendManualOffset !== 0
                                ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                                : 'bg-transparent border-border-default text-ink-secondary hover:text-ink-primary hover:bg-surface-hover'
                            }`}
                          >
                            <span>{isZh ? '微调' : 'Adjust'}</span>
                            <ChevronDown
                              className={`w-3 h-3 transition-transform duration-200 ${extendTuneOpen ? 'rotate-180' : ''}`}
                            />
                          </button>
                        </div>
                      </div>

                      {/* Row 3: Waveform selector as the hero control */}
                      <WaveformRangeSelector
                        isZh={isZh}
                        accent="amber"
                        singleHandle
                        startHandleLabel={isZh ? '续写衔接点' : 'Extend seam'}
                        playTitle={isZh ? '从衔接点前试听' : 'Preview seam'}
                        audioUrl={sourceSongUrl}
                        duration={sourceSongDuration || Math.max(repaintStart + 10, 60)}
                        startSec={repaintStart}
                        endSec={sourceSongDuration || Math.max(repaintStart + 10, 60)}
                        onChangeRange={(s) =>
                          setRepaintStart(
                            Math.max(0, Math.min(Number(s.toFixed(1)), Math.max(0, (sourceSongDuration || 60) - 2))),
                          )
                        }
                        isPlaying={isRepaintSourceActive && player.isPlaying}
                        currentTime={isRepaintSourceActive ? player.currentTime : repaintStart}
                        onTogglePlay={onTogglePlay}
                        onPlayAt={(sec) => {
                          onPlayTrack(
                            {
                              id: 'song-repaint-preview',
                              url: sourceSongUrl,
                              title: sourceSongName || (isZh ? '原曲续写选区' : 'Extend Source'),
                              subtitle: isZh ? '原曲续写' : 'Extend source',
                              duration: sourceSongDuration || Math.max(repaintStart + 10, 60),
                              source: 'song',
                              startTime: sec,
                            },
                            sec,
                          )
                        }}
                      />

                      {/* Single-line calm hint only when the source song has a long mid-song vocal-free gap */}
                      {sourceVocalGaps.longestInterlude && sourceVocalGaps.longestInterlude.dur >= 15 && (
                        <div className="flex items-center gap-1.5 flex-wrap text-[12px] text-ink-muted px-0.5">
                          <span>
                            {isZh
                              ? `中段 ${formatTimecode(sourceVocalGaps.longestInterlude.start)}–${formatTimecode(sourceVocalGaps.longestInterlude.end)} 无词 ${Math.round(sourceVocalGaps.longestInterlude.dur)}s`
                              : `${Math.round(sourceVocalGaps.longestInterlude.dur)}s instrumental break at ${formatTimecode(sourceVocalGaps.longestInterlude.start)}–${formatTimecode(sourceVocalGaps.longestInterlude.end)}`}
                          </span>
                          <span className="text-border-strong">·</span>
                          <button
                            type="button"
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              setRepaintStart(Number(sourceVocalGaps.longestInterlude!.start.toFixed(1)))
                              setExtendManualOffset(0)
                            }}
                            className="font-medium text-[var(--status-amber-ink)] hover:underline cursor-pointer"
                          >
                            {isZh
                              ? `从 ${formatTimecode(sourceVocalGaps.longestInterlude.start)} 直接接`
                              : `Extend from ${formatTimecode(sourceVocalGaps.longestInterlude.start)}`}
                          </button>
                        </div>
                      )}

                      {/* Progressive-disclosure drawer for advanced seam & duration controls */}
                      <AnimatePresence initial={false}>
                        {extendTuneOpen && (
                          <motion.div
                            key="extend-tune-drawer"
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                            className="overflow-hidden"
                          >
                            <div className="mt-1 pt-2.5 border-t border-border-subtle space-y-2.5">
                              {(sourceVocalGaps.lastMatchedEnd != null ||
                                sourceSongDuration > 4 ||
                                repaintSections.length > 0) && (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[12px] text-ink-muted shrink-0 mr-0.5">
                                    {isZh ? '跳转衔接点' : 'Jump seam'}
                                  </span>
                                  {sourceVocalGaps.lastMatchedEnd != null && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        playUiSound('tick', soundEnabled)
                                        const maxAllowed = Math.max(0, (sourceSongDuration || 60) - 2)
                                        setRepaintStart(
                                          Number(Math.min(sourceVocalGaps.lastMatchedEnd!, maxAllowed).toFixed(1)),
                                        )
                                        setExtendManualOffset(0)
                                      }}
                                      className={`h-6 px-2.5 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                                        Math.abs(repaintStart - sourceVocalGaps.lastMatchedEnd) <= 0.4
                                          ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                                          : 'bg-surface-inner border-border-default text-ink-secondary hover:text-ink-primary'
                                      }`}
                                    >
                                      {isZh
                                        ? `最后一句后 · ${formatTimecode(sourceVocalGaps.lastMatchedEnd)}`
                                        : `After vocals · ${formatTimecode(sourceVocalGaps.lastMatchedEnd)}`}
                                    </button>
                                  )}
                                  {sourceSongDuration > 4 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        playUiSound('tick', soundEnabled)
                                        setRepaintStart(Math.max(0, Number((sourceSongDuration - 2).toFixed(1))))
                                        setExtendManualOffset(0)
                                      }}
                                      className={`h-6 px-2.5 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                                        Math.abs(repaintStart - (sourceSongDuration - 2)) <= 0.4
                                          ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                                          : 'bg-surface-inner border-border-default text-ink-secondary hover:text-ink-primary'
                                      }`}
                                    >
                                      {isZh
                                        ? `结尾前 2s · ${formatTimecode(Math.max(0, sourceSongDuration - 2))}`
                                        : `Near end · ${formatTimecode(Math.max(0, sourceSongDuration - 2))}`}
                                    </button>
                                  )}
                                  {repaintSections
                                    .filter(
                                      (sec) =>
                                        sourceVocalGaps.lastMatchedEnd == null ||
                                        Math.abs(sec.end - sourceVocalGaps.lastMatchedEnd) > 0.5,
                                    )
                                    .map((sec) => {
                                      const snapEnd = Number(sec.end.toFixed(1))
                                      const active = Math.abs(repaintStart - snapEnd) <= 0.3
                                      return (
                                        <button
                                          key={sec.id}
                                          type="button"
                                          onClick={() => {
                                            playUiSound('tick', soundEnabled)
                                            setRepaintStart(snapEnd)
                                          }}
                                          className={`h-6 px-2.5 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                                            active
                                              ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                                              : 'bg-surface-inner border-border-default text-ink-secondary hover:text-ink-primary'
                                          }`}
                                        >
                                          {`${sec.label}${isZh ? '结束' : ' end'} · ${formatTimecode(snapEnd)}`}
                                        </button>
                                      )
                                    })}
                                </div>
                              )}

                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[12px] text-ink-muted mr-0.5">
                                    {isZh ? '总长微调' : 'Length'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      playUiSound('tick', soundEnabled)
                                      setExtendManualOffset((v) => v - 15)
                                    }}
                                    className="h-6 px-2 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default font-mono-tabular text-[12px] text-ink-secondary hover:text-ink-primary cursor-pointer"
                                  >
                                    -15s
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      playUiSound('tick', soundEnabled)
                                      setExtendManualOffset((v) => v + 15)
                                    }}
                                    className="h-6 px-2 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default font-mono-tabular text-[12px] text-ink-secondary hover:text-ink-primary cursor-pointer"
                                  >
                                    +15s
                                  </button>
                                  {extendManualOffset !== 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        playUiSound('tick', soundEnabled)
                                        setExtendManualOffset(0)
                                      }}
                                      className="text-[12px] text-ink-muted hover:text-ink-primary underline cursor-pointer ml-1"
                                    >
                                      {isZh ? '重置' : 'Reset'}
                                    </button>
                                  )}
                                </div>

                                {!instrumental && (
                                  <button
                                    type="button"
                                    disabled={extendingLyrics || !lyrics.trim()}
                                    onClick={async () => {
                                      if (extendingLyrics || !lyrics.trim()) return
                                      setExtendingLyrics(true)
                                      playUiSound('tap', soundEnabled)
                                      try {
                                        const rawBase = sourceOrigLyrics.trim() || lyrics
                                        const { trimmed: baseLyrics, removedLines } = trimLyricsToSeam(
                                          rawBase,
                                          sourceSongItem?.lyricTimings,
                                          repaintStart,
                                        )
                                        const res = await apiPost<{ ok: boolean; extended_lyrics: string }>(
                                          '/api/music/song/extend-lyrics',
                                          {
                                            lyrics: baseLyrics || rawBase,
                                            style_prompt: stylePrompt,
                                            orig_duration: repaintStart > 0 ? repaintStart : sourceSongDuration || 120,
                                            target_duration: extendDraftTargetSec,
                                            language: language || 'zh',
                                            goal: extendGoal,
                                            llm_provider: state.llm.provider,
                                            llm_model: state.llm.model,
                                            llm_base_url: state.llm.base_url,
                                            llm_api_key: state.llm.api_key || '',
                                            llm: state.llm,
                                          },
                                        )
                                        if (res.extended_lyrics) {
                                          setLyrics(res.extended_lyrics)
                                          setExtendDraftPending(true)
                                          setExtendTuneOpen(false)
                                          playUiSound('success', soundEnabled)
                                          onNotify(
                                            isZh
                                              ? removedLines > 0
                                                ? `已裁掉衔接点后的 ${removedLines} 句旧词并重新续词，请确认后再点「确认续写加长」`
                                                : '已重新草拟后段歌词，请确认后再点「确认续写加长」'
                                              : 'Re-drafted extended lyrics — review before rendering',
                                            'success',
                                          )
                                        }
                                      } catch (err) {
                                        onNotify(formatDesktopError(err, isZh), 'error')
                                      } finally {
                                        setExtendingLyrics(false)
                                      }
                                    }}
                                    className="text-[12px] font-medium text-status-amber-ink hover:underline cursor-pointer disabled:opacity-45"
                                  >
                                    {extendingLyrics ? (isZh ? '续词中…' : 'Drafting…') : isZh ? '重新 AI 续词' : 'Re-draft lyrics'}
                                  </button>
                                )}
                              </div>

                              {(() => {
                                const refWin = !instrumental && !refVoiceId
                                  ? pickVocalRefWindow(
                                      sourceSongDuration || sourceSongItem?.duration || 0,
                                      repaintStart,
                                      null,
                                      sourceSongItem?.lyricTimings,
                                    )
                                  : null
                                const notes = [
                                  sourceVocalGaps.tailGapSec != null && sourceVocalGaps.tailGapSec >= 8
                                    ? isZh
                                      ? `原曲尾奏 ${sourceVocalGaps.tailGapSec.toFixed(1)}s`
                                      : `Outro tail ${sourceVocalGaps.tailGapSec.toFixed(1)}s`
                                    : '',
                                  refWin
                                    ? isZh
                                      ? `音色参考 ${formatTimecode(refWin.start)}–${formatTimecode(refWin.end)}${refWin.vocalSec > 0 ? `（含人声 ${refWin.vocalSec.toFixed(0)}s）` : ''}`
                                      : `Timbre ref ${formatTimecode(refWin.start)}–${formatTimecode(refWin.end)}${refWin.vocalSec > 0 ? ` (${refWin.vocalSec.toFixed(0)}s vocal)` : ''}`
                                    : '',
                                  sourceSongItem?.modelId === 'ace_music' ||
                                  sourceSongItem?.modelId === 'ace_music_f16' ||
                                  sourceSongItem?.modelId === 'ace_music_q4'
                                    ? isZh
                                      ? '原曲来自 ACE Music，续写由 ACE-Step 1.5 完成'
                                      : 'Source: ACE Music, extended with ACE-Step 1.5'
                                    : '',
                                ].filter(Boolean)
                                if (!notes.length) return null
                                return (
                                  <p className="text-[13.5px] text-ink-muted leading-relaxed">
                                    {notes.join(' · ')}
                                  </p>
                                )
                              })()}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* Interactive Draggable Waveform Range Selector when source song loaded in repaint mode */}
                  {effectiveRoute === 'repaint' && sourceSongUrl && (
                    <>
                      {changedLyricSpan && (
                        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-status-amber-bg border border-status-amber-border text-[12px] text-status-amber-ink">
                          <span className="truncate">
                            {isZh
                              ? `已定位第 ${changedLyricSpan.firstLine}${changedLyricSpan.lastLine > changedLyricSpan.firstLine ? `–${changedLyricSpan.lastLine}` : ''} 句改词区间（${formatTimecode(changedLyricSpan.start)}–${formatTimecode(changedLyricSpan.end)}）· 强改词`
                              : `Locked edited line ${changedLyricSpan.firstLine} (${formatTimecode(changedLyricSpan.start)}–${formatTimecode(changedLyricSpan.end)}) · Aggressive`}
                          </span>
                          {repaintManualRange && (
                            <button
                              type="button"
                              onClick={() => {
                                playUiSound('tick', soundEnabled)
                                setRepaintManualRange(false)
                                setRepaintStart(changedLyricSpan.start)
                                setRepaintEnd(changedLyricSpan.end)
                              }}
                              className="shrink-0 underline font-medium cursor-pointer"
                            >
                              {isZh ? '重新定位' : 'Re-lock'}
                            </button>
                          )}
                        </div>
                      )}
                      {repaintSections.length > 0 && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[12px] text-[var(--ink-muted)] shrink-0">
                            {isZh ? '快速选段' : 'Sections'}
                          </span>
                          {repaintSections.map((sec) => {
                            const active =
                              Math.abs(repaintStart - sec.start) <= 0.3 &&
                              Math.abs(repaintEnd - sec.end) <= 0.3
                            return (
                              <button
                                key={sec.id}
                                type="button"
                                title={`${sec.label} · ${formatTimecode(sec.start)}–${formatTimecode(sec.end)}`}
                                onClick={() => {
                                  playUiSound('tick', soundEnabled)
                                  setRepaintManualRange(true)
                                  setRepaintStart(sec.start)
                                  setRepaintEnd(sec.end)
                                }}
                                className={`h-6.5 px-2.5 rounded-[6px] text-[12px] font-medium border transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                                    : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                                }`}
                              >
                                {sec.label}
                              </button>
                            )
                          })}
                        </div>
                      )}
                      <WaveformRangeSelector
                        audioUrl={sourceSongUrl}
                        duration={sourceSongDuration || Math.max(repaintEnd, 30)}
                        startSec={repaintStart}
                        endSec={repaintEnd}
                        onChangeRange={(s, e) => {
                          setRepaintManualRange(true)
                          setRepaintStart(s)
                          setRepaintEnd(e)
                        }}
                        isPlaying={isRepaintSourceActive && player.isPlaying}
                        currentTime={isRepaintSourceActive ? player.currentTime : repaintStart}
                        onTogglePlay={onTogglePlay}
                        onPlayAt={(sec) => {
                          onPlayTrack(
                            {
                              id: 'song-repaint-preview',
                              url: sourceSongUrl,
                              title: sourceSongName || (isZh ? '原曲重绘选区' : 'Repaint Source'),
                              subtitle: `${repaintStart.toFixed(1)}s – ${repaintEnd.toFixed(1)}s`,
                              duration: sourceSongDuration || Math.max(repaintEnd, 30),
                              source: 'song',
                              startTime: sec,
                              stopAt: sec >= repaintStart && sec < repaintEnd ? repaintEnd : undefined,
                            },
                            sec,
                          )
                        }}
                        isZh={isZh}
                        accent="purple"
                        startHandleLabel={isZh ? '拖动调整重绘起点' : 'Drag repaint start'}
                        endHandleLabel={isZh ? '拖动调整重绘终点' : 'Drag repaint end'}
                      />
                      <p className="text-[13.5px] text-[var(--ink-muted)] leading-snug">
                        {isZh
                          ? '选区外原样保留 · 改词保留整首歌词 · 多音字写「柏{百}」'
                          : 'Outside stays intact · Keep full lyrics when editing · Polyphone: 柏{百}'}
                      </p>
                    </>
                  )}
                </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* CARD 1: STYLE & ARRANGEMENT (Custom Mode, clean 2-sided header, auto-expands in instrumental mode) */}
            <AnimatePresence initial={false}>
            {!lyricsExpanded && (
            <motion.div
              key="song-style-card"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={BEUI_SPRING_SHEET}
              className={`overflow-hidden ${styleExpanded || isPureInstrumental ? 'lg:flex-1 lg:min-h-0 flex flex-col' : 'shrink-0'}`}
            >
            <div className={`rounded-[12px] bg-[var(--surface-card)] border border-[var(--border-subtle)] p-3.5 space-y-2 ${styleExpanded || isPureInstrumental ? 'lg:flex-1 lg:min-h-0 flex flex-col' : 'shrink-0'}`}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-[13px] font-semibold text-[var(--ink-primary)]">
                  {isZh ? '风格与编曲' : 'Style & Arrangement'}
                </h2>
                <div className="flex items-center gap-0.5 shrink-0">
                  <MorphPopover open={tagPickerOpen} onOpenChange={setTagPickerOpen}>
                    <MorphPopoverTrigger>
                      <button
                        type="button"
                        onClick={() => playUiSound('tap', soundEnabled)}
                        className={`shrink-0 inline-flex items-center gap-1 h-7 px-2 rounded-[6px] text-[12px] font-medium transition-colors cursor-pointer ${
                          tagPickerOpen
                            ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] border border-[var(--status-amber-border)]'
                            : 'bg-transparent text-[var(--ink-secondary)] border border-transparent hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        <Tags className="w-3 h-3 text-[var(--mod-song)]" />
                        <span>{isZh ? '风格标签' : 'Style Tags'}</span>
                      </button>
                    </MorphPopoverTrigger>
                    <MorphPopoverContent
                      side="bottom"
                      align="end"
                      sideOffset={8}
                      radius={12}
                      clampToMain
                      className="w-[432px] max-w-[calc(100vw-264px)] subtle-scroll bg-[var(--popover)] border-[var(--border-default)] p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-[var(--ink-primary)]">
                          {isZh ? '分类风格标签' : 'Categorized Style Tags'}
                        </span>
                        <span className="text-[11.5px] text-[var(--ink-muted)]">
                          {isZh ? '点击即拼入风格提示词，再点移除' : 'Click to toggle tags in your style prompt'}
                        </span>
                      </div>
                      <div className="space-y-2.5 max-h-[min(360px,52vh)] overflow-y-auto subtle-scroll pr-1 pb-2">
                        {STYLE_TAG_GROUPS.map((grp) => (
                          <div key={grp.id} className="space-y-1.5">
                            <div className="text-[11.5px] font-medium text-[var(--ink-muted)]">
                              {isZh ? grp.labelZh : grp.labelEn}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {grp.tags.map((t) => {
                                const lbl = isZh ? t.zh : t.en
                                const active = stylePrompt.toLowerCase().includes(t.en.toLowerCase()) || stylePrompt.includes(t.zh)
                                return (
                                  <button
                                    key={t.en}
                                    type="button"
                                    onClick={() => toggleStyleTag(lbl)}
                                    className={`h-7 px-2.5 rounded-[7px] text-[12px] border transition-colors cursor-pointer ${
                                      active
                                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] border-[var(--status-amber-border)]'
                                        : 'bg-[var(--surface-recessed)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                                    }`}
                                  >
                                    {lbl}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </MorphPopoverContent>
                  </MorphPopover>
                  {!isPureInstrumental && (
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.94 }}
                      transition={BEUI_SPRING_TACTILE}
                      aria-label={styleExpanded ? (isZh ? '收起风格描述' : 'Restore style') : (isZh ? '放大风格描述' : 'Expand style')}
                      title={styleExpanded ? (isZh ? '收起风格描述' : 'Restore style') : (isZh ? '放大风格描述' : 'Expand style')}
                      onClick={() => {
                        playUiSound('tap', soundEnabled)
                        setStyleExpanded((v) => !v)
                      }}
                      className={`inline-flex items-center gap-1 h-7 px-2 rounded-[6px] text-[12px] font-medium transition-colors cursor-pointer ${
                        styleExpanded
                          ? 'bg-[var(--surface-hover)] text-[var(--ink-primary)]'
                          : 'bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {styleExpanded ? (
                        <>
                          <Minimize2 className="w-3 h-3" />
                          <span>{isZh ? '收起' : 'Restore'}</span>
                        </>
                      ) : (
                        <>
                          <Maximize2 className="w-3 h-3" />
                          <span>{isZh ? '放大' : 'Expand'}</span>
                        </>
                      )}
                    </motion.button>
                  )}
                </div>
              </div>
              <motion.div
                initial={false}
                animate={{ height: styleExpanded || isPureInstrumental ? 'auto' : showSourceAdaptation ? 52 : 76 }}
                transition={BEUI_SPRING_SHEET}
                className={`overflow-hidden rounded-[10px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] focus-within:border-[var(--ring)] transition-colors ${
                  styleExpanded || isPureInstrumental ? 'flex-1 min-h-[140px]' : ''
                }`}
              >
                <textarea
                  aria-label={txt(COPY.a11y.songStylePrompt, isZh)}
                  value={stylePrompt}
                  onChange={(e) => setStylePrompt(e.target.value)}
                  placeholder={
                    isPureInstrumental
                      ? isZh
                        ? '描述器乐编排、主奏乐器、情绪起伏与音色质感…'
                        : 'Describe instrumentation, lead melody, dynamics, and sonic texture…'
                      : isZh
                        ? '描述曲风、人声、乐器与氛围：如温暖治愈的中文流行民谣，清澈女声，木吉他与柔和弦乐…'
                        : 'Style & arrangement: e.g. Warm acoustic pop ballad, clear female vocal, guitar…'
                  }
                  className="w-full h-full px-3.5 py-2.5 bg-transparent text-[13px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none resize-none subtle-scroll"
                />
              </motion.div>
            </div>
            </motion.div>
            )}
            </AnimatePresence>

            {/* CARD 2: LYRICS COMPOSER (auto-collapses to a calm 1-line bar in instrumental mode) */}
            {(() => {
              if (isPureInstrumental && !styleExpanded) {
                return (
                  <div className="shrink-0 flex items-center justify-between gap-2 rounded-[12px] bg-[var(--surface-card)] border border-[var(--border-subtle)] px-3.5 py-2.5">
                    <div className="flex items-center gap-2 text-[12.5px] text-[var(--ink-secondary)]">
                      <Music2 className="w-3.5 h-3.5 text-[var(--mod-song)] shrink-0" />
                      <span>{isZh ? '纯音乐模式 · 不生成人声歌词' : 'Instrumental mode · No vocals'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        setInstrumental(false)
                      }}
                      className="text-[12px] font-medium text-[var(--status-amber-ink)] hover:opacity-80 transition-opacity cursor-pointer shrink-0"
                    >
                      {isZh ? '切回人声写词' : 'Switch to Vocals'}
                    </button>
                  </div>
                )
              }
              const lyricsBodyCollapsed = styleExpanded
              return (
            <div
              className={`flex flex-col rounded-[12px] bg-[var(--surface-card)] border border-[var(--border-subtle)] p-3.5 ${
                lyricsBodyCollapsed
                  ? 'shrink-0 py-2.5'
                  : effectiveRoute === 'extend' && extendTuneOpen
                    ? 'lg:flex-1 lg:min-h-[260px]'
                    : 'lg:flex-1 lg:min-h-0'
              }`}
            >
              <AnimatePresence initial={false}>
              {!lyricsBodyCollapsed && (
              <motion.div
                key="song-lyrics-body"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={BEUI_SPRING_SHEET}
                className="flex flex-col lg:flex-1 lg:min-h-0 overflow-hidden"
              >
              <div className="shrink-0 flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    {isZh ? '歌词编排' : 'Lyrics'}
                  </h2>
                  <PillButton
                    variant="ghost"
                    size="xs"
                    disabled={aiComposing || generating}
                    soundEnabled={soundEnabled}
                    title={isZh ? '按当前风格一键生成完整歌词' : 'Generate full lyrics from current style'}
                    onClick={() => handleAiCompose(stylePrompt || simpleIdea, false, false, false, undefined, { preserveExisting: true })}
                  >
                    {aiComposing ? (
                      <Loader2 className="w-3 h-3 animate-spin text-[var(--mod-song)]" />
                    ) : (
                      <Wand2 className="w-3 h-3 text-[var(--mod-song)]" />
                    )}
                    <span>{isZh ? 'AI 填词' : 'AI Lyrics'}</span>
                  </PillButton>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    title={
                      isZh
                        ? '实际演唱歌词字数（不含 [verse] 等结构标记）'
                        : 'Singable lyrics count (excluding section tags)'
                    }
                    className="font-mono-tabular text-[12px] text-[var(--ink-muted)]"
                  >
                    {supportsInstrumental && instrumental
                      ? isZh ? '纯器乐' : 'Inst.'
                      : `${stripLyricPronunciationHints(lyrics).replace(/\[[^\]]+\]/g, '').replace(/\s+/g, '').length} ${isZh ? '字' : 'chars'}`}
                  </span>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    transition={BEUI_SPRING_TACTILE}
                    aria-label={lyricsExpanded ? (isZh ? '收起歌词框' : 'Restore lyrics') : (isZh ? '放大歌词框' : 'Expand lyrics')}
                    title={lyricsExpanded ? (isZh ? '还原视图 (Esc)' : 'Restore view (Esc)') : (isZh ? '放大编辑歌词' : 'Expand lyrics editor')}
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      setLyricsExpanded((v) => !v)
                    }}
                    className={`inline-flex items-center gap-1 h-7 px-2 rounded-[6px] text-[12px] font-medium transition-colors cursor-pointer ${
                      lyricsExpanded
                        ? 'bg-[var(--surface-hover)] text-[var(--ink-primary)]'
                        : 'bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {lyricsExpanded ? (
                      <>
                        <Minimize2 className="w-3 h-3" />
                        <span>{isZh ? '收起' : 'Restore'}</span>
                      </>
                    ) : (
                      <>
                        <Maximize2 className="w-3 h-3" />
                        <span>{isZh ? '放大' : 'Expand'}</span>
                      </>
                    )}
                  </motion.button>
                </div>
              </div>
              <div className="shrink-0 flex items-center gap-1.5 flex-wrap mb-1.5">
                {STRUCTURE_TAGS.map((item) => (
                  <motion.button
                    key={item.tag}
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    transition={BEUI_SPRING_TACTILE}
                    disabled={supportsInstrumental && instrumental}
                    title={isZh ? `插入 ${item.tag}` : `Insert ${item.tag}`}
                    onClick={() => insertStructureTag(item.tag)}
                    className="h-6 px-2 rounded-[5px] bg-transparent hover:bg-[var(--surface-hover)] border border-transparent text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-40"
                  >
                    {isZh ? item.zh : item.en}
                  </motion.button>
                ))}
              </div>

              {effectiveRoute === 'extend' && extendDraftPending && (
                <div className="shrink-0 mb-2.5 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-status-amber-bg border border-status-amber-border text-[12px] text-status-amber-ink">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {(() => {
                        const keptOrig = trimLyricsToSeam(
                          sourceOrigLyrics,
                          sourceSongItem?.lyricTimings,
                          repaintStart,
                        ).trimmed
                        const addedN = Math.max(0, countSungLines(lyrics) - countSungLines(keptOrig))
                        const renamedOutro =
                          /\[outro[^\]]*\]/i.test(sourceOrigLyrics) &&
                          !/\[outro[^\]]*\]/i.test(lyrics)
                        return isZh
                          ? `已 AI 草拟 ${addedN} 行后段歌词${renamedOutro ? '（原 [outro] 已改为 [refrain]）' : ''}，确认后点「确认续写加长」`
                          : `Drafted ${addedN} new lines — review and click Confirm Extend`
                      })()}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExtendDraftPending(false)}
                    aria-label={isZh ? '关闭提示' : 'Dismiss'}
                    className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div className="lg:flex-1 lg:min-h-[104px] 2xl:min-h-[156px] flex flex-col rounded-[9px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)] focus-within:border-[var(--ring)] transition-colors p-3">
                {supportsInstrumental && instrumental ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center py-6 text-[var(--ink-muted)] space-y-1.5">
                    <Music2 className="w-6 h-6 text-[var(--mod-song)] opacity-70" />
                    <div className="text-[13px] font-medium text-[var(--ink-secondary)]">
                      {isZh ? '纯音乐模式（无歌词人声）' : 'Instrumental Mode (No Vocals)'}
                    </div>
                    <p className="text-[12px] text-[var(--ink-muted)]">
                      {isZh
                        ? '完整曲式纯器乐（已发 [Instrumental]）· 视频垫底或无缝循环请前往「音效与配乐」'
                        : 'Full-structure instrumental ([Instrumental]) · use SFX & Scoring for video beds or loops'}
                    </p>
                  </div>
                ) : (
                    <textarea
                      ref={lyricsRef}
                      rows={4}
                      aria-label={txt(COPY.a11y.lyricsInput, isZh)}
                      value={lyrics}
                      onChange={(e) => setLyrics(e.target.value)}
                      placeholder={isZh ? DEFAULT_LYRICS_ZH : DEFAULT_LYRICS_EN}
                      className="w-full lg:flex-1 lg:min-h-[84px] 2xl:min-h-[132px] bg-transparent text-[14px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none resize-none"
                    />
                  )}
                </div>
                {isNative && !yue && (
                  <div className={`mt-1.5 flex items-center justify-end text-[11px] font-mono-tabular ${stylePrompt.length + lyrics.length > 4096 ? 'text-rose-400 font-medium' : 'text-[var(--ink-muted)]'}`}>
                    <span>
                      {isZh
                        ? `风格+歌词 ${stylePrompt.length + lyrics.length} / 4096 字`
                        : `Style + Lyrics ${stylePrompt.length + lyrics.length} / 4096 chars`}
                    </span>
                  </div>
                )}
              </motion.div>
              )}
              </AnimatePresence>
            </div>
              )
            })()}
              </motion.div>
            )}
            </AnimatePresence>

            {/* SHARED PARAMETER STRIP (LOCKED 0px BASELINE ACROSS SIMPLE & CUSTOM MODES) */}
            {!(composerMode === 'simple' && attachedSong) && (
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  {supportsInstrumental && (
                    <SlidingTabs<'vocal' | 'instrumental'>
                      layoutId="song-track-type"
                      ariaLabel={txt(COPY.a11y.songStageTabs, isZh)}
                      size="xs"
                      soundEnabled={soundEnabled}
                      value={instrumental ? 'instrumental' : 'vocal'}
                      onChange={(v) => setInstrumental(v === 'instrumental')}
                      options={[
                        { value: 'vocal', label: isZh ? '人声' : 'Vocal' },
                        { value: 'instrumental', label: isZh ? '纯音乐' : 'Inst.' },
                      ]}
                    />
                  )}
                  {!(supportsInstrumental && instrumental) && (stepFamily || isAceMusic || yue) && (
                    <Select
                      value={language}
                      onValueChange={(v) =>
                        setLanguage(v as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
                      }
                      className="w-[100px] shrink-0"
                    >
                      <SelectTrigger
                        aria-label={`${isZh ? '歌曲语言' : 'Song Language'}: ${
                          language === 'zh'
                            ? isZh ? '普通话' : 'Mandarin'
                            : language === 'yue'
                              ? isZh ? '粤语' : 'Cantonese'
                              : language === 'en'
                                ? 'English'
                                : language === 'ja'
                                  ? '日本語'
                                  : language === 'ko'
                                    ? isZh ? '韩语' : 'Korean'
                                    : isZh ? '自动语种' : 'Auto'
                        }`}
                        className="h-8 px-2.5 gap-1 rounded-[7px] bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)]"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="min-w-[132px]">
                        <SelectItem value="zh">{isZh ? '普通话' : 'Mandarin'}</SelectItem>
                        <SelectItem value="yue">{isZh ? '粤语' : 'Cantonese'}</SelectItem>
                        <SelectItem value="en">English</SelectItem>
                        <SelectItem value="ja">日本語</SelectItem>
                        <SelectItem value="ko">{isZh ? '韩语' : 'Korean'}</SelectItem>
                        <SelectItem value="auto">
                          {isAceMusic
                            ? isZh ? '自动 (30 语种)' : 'Auto (30 langs)'
                            : isZh ? '自动语种' : 'Auto'}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  )}

                  {(!stepFamily || composerMode === 'simple' || effectiveRoute === 'text2music') && (
                    <Select
                      value={String(durationSec > 0 ? durationSec : -1)}
                      onValueChange={(v) => {
                        playUiSound('switch', soundEnabled)
                        setDurationSec(Number(v))
                      }}
                      className="w-[108px] shrink-0"
                    >
                      <SelectTrigger
                        aria-label={isZh ? '歌曲时长' : 'Song Duration'}
                        className="h-8 px-2.5 gap-1 rounded-[7px] bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)] font-mono-tabular"
                      >
                        <SelectValue placeholder={isZh ? '自动时长' : 'Auto'} />
                      </SelectTrigger>
                      <SelectContent className="min-w-[128px]">
                        {durationOptions.map((sec) => (
                          <SelectItem key={sec} value={String(sec)}>
                            {sec <= 0 ? (isZh ? '自动时长' : 'Auto length') : formatDurationChip(sec, isZh)}
                          </SelectItem>
                        ))}
                        {durationSec > 0 && !durationOptions.includes(durationSec) && (
                          <SelectItem value={String(durationSec)}>
                            {formatDurationChip(Math.min(maxDurationSec, durationSec), isZh)}
                          </SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  )}

                  {effectiveSongModel === 'flash_native' && activeLoraLabel && (
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('tap', soundEnabled)
                        openTuningPanel()
                      }}
                      title={isZh ? `已选 LoRA：${activeLoraLabel}（点开微调或卸载）` : `Active LoRA: ${activeLoraLabel}`}
                      className="h-7 px-2 rounded-[6px] text-[11.5px] font-medium border bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)] cursor-pointer whitespace-nowrap max-w-[140px] truncate"
                    >
                      LoRA · {activeLoraLabel}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {isNative && !yue && (
                    <button
                      type="button"
                      aria-pressed={flash.options.streaming}
                      title={
                        flash.options.streaming
                          ? isZh
                            ? '已开启流式试听，点击关闭（会记住你的选择）'
                            : 'Live preview ON — click to disable (remembered)'
                          : isZh
                            ? '已关闭流式试听（生成完直接播放），点击开启'
                            : 'Live preview OFF — click to enable'
                      }
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        const next = !flash.options.streaming
                        flash.setOptions((prev) => ({ ...prev, streaming: next }))
                        if (!next) flash.mute()
                      }}
                      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[7px] text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                        flash.options.streaming
                          ? 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                          : 'bg-transparent border-transparent text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {flash.options.streaming ? (
                        <Volume2 className="w-3.5 h-3.5 text-[var(--mod-song)]" />
                      ) : (
                        <VolumeX className="w-3.5 h-3.5 opacity-75" />
                      )}
                      <span>{flash.options.streaming ? (isZh ? '流式试听' : 'Live') : (isZh ? '流式已关' : 'No live')}</span>
                    </button>
                  )}
                  <button
                    ref={tuneBtnRef}
                    type="button"
                    aria-expanded={tuneOpen}
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      openTuningPanel()
                    }}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[7px] text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      tuneOpen || hasCustomTuning
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-ink)] border border-[var(--status-amber-border)]'
                        : 'bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] border border-transparent'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 opacity-80" />
                    <span>{isZh ? '编曲微调' : 'Tuning'}</span>
                    {(() => {
                      const summary = [
                        arrangement && bpm.trim() ? `${bpm.trim()}BPM` : '',
                        arrangement && tuning.keyscale.trim() ? tuning.keyscale.trim() : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                      return summary ? (
                        <span className="font-mono-tabular text-[11.5px] text-[var(--mod-song)]">
                          {summary}
                        </span>
                      ) : null
                    })()}
                  </button>
                </div>
              </div>
            )}

            {/* SHARED FOOTER BAR (LOCKED 0px BASELINE ACROSS SIMPLE & CUSTOM MODES) */}
            <div className="shrink-0 pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex min-w-0 max-w-full items-center gap-2 flex-wrap">
                {bothSongEnginesReady ? (
                  composerMode === 'simple' ? (
                    <Select
                      rounded="md"
                      value={effectiveSongModel}
                      disabled={switchingEngine || generating || flash.planning}
                      onValueChange={(v) => {
                        void handleSwitchSongEngine(v as typeof effectiveSongModel)
                      }}
                      className="w-auto min-w-[136px] shrink-0"
                    >
                      <SelectTrigger
                        aria-label={isZh ? '作曲引擎' : 'Song engine'}
                        className="h-9 px-3 gap-2 bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[12px] font-medium text-[var(--ink-primary)]"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="min-w-[168px]">
                        {songEngineOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value} disabled={opt.disabled}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    enginePicker
                  )
                ) : composerMode === 'simple' && attachedSong ? (
                  <span className="text-[12px] text-[var(--ink-muted)]">
                    {isZh
                      ? '移除附加歌曲即可切回「写新歌」'
                      : 'Detach song to write a brand-new track'}
                  </span>
                ) : (
                  <span className="text-[12px] text-[var(--ink-muted)]">
                    {!(supportsInstrumental && instrumental) && (isZh ? '带唱建议 ≥45s' : 'Vocals ≥45s')}
                    {isAceMusic && (
                      <>
                        {!(supportsInstrumental && instrumental) ? ' · ' : ''}
                        <a
                          href="https://acemusic.ai"
                          target="_blank"
                          rel="noreferrer"
                          className="text-[var(--mod-song)] hover:underline"
                        >
                          ACE Music
                        </a>
                      </>
                    )}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 ml-auto max-w-full">
                {quickBatchToggle}
                {generating ? generatingButton : composerMode === 'simple' && attachedSong ? (
                  <PillButton
                    variant="primary"
                    size="md"
                    disabled={agentSession.running || !simpleIdea.trim()}
                    sound="spark"
                    soundEnabled={soundEnabled}
                    onClick={() => void sendProducer()}
                    className="h-9 px-5 text-[13px]"
                  >
                    {agentSession.running ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ArrowUp className="w-3.5 h-3.5" />
                    )}
                    <span>{isZh ? '发送' : 'Send'}</span>
                    <kbd className="font-mono-tabular text-[11px] px-1.5 py-0.5 rounded bg-current/12 text-current opacity-75">
                      {modEnterShortcutLabel()}
                    </kbd>
                  </PillButton>
                ) : backend.checked && !songReady ? (
                  <ModelAction gate={gate} open={onOpenSettings} sound={soundEnabled} />
                ) : composerMode === 'simple' ? (
                  <PillButton
                    variant={hasPendingRefine ? 'secondary' : 'primary'}
                    size="md"
                    disabled={aiComposing}
                    sound="spark"
                    soundEnabled={soundEnabled}
                    onClick={handleSimpleDirectGenerate}
                    title={
                      hasPendingRefine
                        ? isZh
                          ? '会直接按当前右侧草稿生成（若想先应用新要求，请点上方「按要求修改」）'
                          : 'Renders the current draft (click Update draft first to apply new text)'
                        : producerPlan
                          ? isZh
                            ? '按右侧草稿直接生成歌曲，约需 1–3 分钟，可在后台运行'
                            : 'Render the right-hand draft directly (1–3 min in background)'
                          : isZh
                            ? '首次加载与生成整首歌曲约需 1–3 分钟，可在后台运行'
                            : 'First load & generation typically takes 1–3 min and runs in background'
                    }
                    className="h-10 px-5 text-[13px]"
                  >
                    <Music2 className="w-3.5 h-3.5" />
                    <span>
                      {aiComposing
                        ? (
                          <TextShimmer duration={2.0} className="text-[13px] font-medium">
                            {isZh ? '编排中…' : 'Drafting…'}
                          </TextShimmer>
                        )
                        : producerPlan
                          ? hasPendingRefine
                            ? isZh ? '生成当前草稿' : 'Render Draft'
                            : isZh ? '按草稿生成' : 'Generate Draft'
                          : supportsInstrumental && instrumental
                            ? isZh ? '生成纯音乐' : 'Generate Instrumental'
                            : isZh ? '生成歌曲' : 'Generate Song'}
                    </span>
                    <kbd className="font-mono-tabular text-[11px] px-1.5 py-0.5 rounded bg-current/12 text-current opacity-75">
                      {modEnterShortcutLabel()}
                    </kbd>
                  </PillButton>
                ) : (
                  <PillButton
                    variant="primary"
                    size="md"
                    sound="spark"
                    disabled={extendingLyrics}
                    soundEnabled={soundEnabled}
                    onClick={() => handleGenerateSong()}
                    className="h-10 px-5 text-[13px]"
                  >
                    {extendingLyrics ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Music2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {effectiveRoute === 'cover'
                        ? supportsInstrumental && instrumental
                          ? isZh ? '换音色纯音乐重奏' : 'Re-voice Instrumental'
                          : isZh ? '生成换风翻唱' : 'Generate Cover'
                        : effectiveRoute === 'extend'
                          ? extendingLyrics
                            ? (
                              <TextShimmer duration={2.0} className="text-[13px] font-medium">
                                {isZh ? 'AI 续词中…' : 'Drafting…'}
                              </TextShimmer>
                            )
                            : extendDraftPending
                              ? isZh ? '确认续写加长' : 'Confirm Extend'
                              : hasLlm &&
                                  !instrumental &&
                                  sourceOrigLyrics.trim() &&
                                  countSungLines(lyrics) <=
                                    countSungLines(
                                      trimLyricsToSeam(
                                        sourceOrigLyrics,
                                        sourceSongItem?.lyricTimings,
                                        repaintStart,
                                      ).trimmed,
                                    )
                                ? isZh ? 'AI 续词并预览' : 'Draft Lyrics First'
                                : isZh ? '执行续写加长' : 'Extend Song'
                          : effectiveRoute === 'repaint'
                            ? isZh ? '执行局部重绘' : 'Run Repaint'
                            : supportsInstrumental && instrumental
                              ? isZh ? '生成纯音乐' : 'Generate Instrumental'
                              : isZh ? '生成歌曲' : 'Generate Song'}
                    </span>
                    <kbd className="font-mono-tabular text-[11px] px-1.5 py-0.5 rounded bg-current/12 text-current opacity-75">
                      {modEnterShortcutLabel()}
                    </kbd>
                  </PillButton>
                )}
              </div>
            </div>
          </>
        }
        right={
            <AnimatePresence mode="wait" initial={false}>
              {rightPanel === 'prompts' ? (
                <motion.div
                  key="song-right-prompts"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
                >
                  <PromptLibraryPanel
                    inline
                    locale={locale}
                    soundEnabled={soundEnabled}
                    currentStylePrompt={stylePrompt}
                    currentLyrics={lyrics}
                    currentLanguage={language}
                    currentInstrumental={instrumental}
                    onNotify={onNotify}
                    onClose={closeRightPanel}
                    onApplyPreset={applyPresetFromLibrary}
                  />
                </motion.div>
              ) : rightPanel === 'tuning' ? (
                <motion.div
                  key="song-right-tuning"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
                >
                  <SongTuningPanel
                    inline
                    tuning={tuning}
                    onClose={closeRightPanel}
                  />
                </motion.div>
              ) : rightPanel === 'agent' ? (
                <motion.div
                  key="song-right-agent"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
                >
                  <AgentChat
                    profile="song"
                    variant="panel"
                    isZh={isZh}
                    context={buildAgentContext()}
                    llm={propAgentLlm ?? agentLlm}
                    active={Boolean(props.isActiveView) && rightPanel === 'agent'}
                    onPlayTrack={onPlayTrack}
                    onResult={(res) => {
                      const d = res?.draft
                      if (d && typeof d === 'object') {
                        if (typeof d.title === 'string' && d.title.trim()) setAiDraftTitle(d.title.trim())
                        if (typeof d.style_prompt === 'string' && d.style_prompt.trim()) setStylePrompt(d.style_prompt)
                        if (typeof d.lyrics === 'string') setLyrics(d.lyrics)
                        if (d.bpm != null && Number.isFinite(Number(d.bpm))) setBpm(String(d.bpm))
                        if (typeof d.keyscale === 'string' && d.keyscale) tuning.setKeyscale(d.keyscale)
                        if (typeof d.timesignature === 'string' && d.timesignature) tuning.setTimesignature(d.timesignature)
                        if (typeof d.language === 'string' && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(d.language)) {
                          setLanguage(d.language as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
                        }
                        if (typeof d.instrumental === 'boolean') setInstrumental(d.instrumental)
                      }
                      onSongAgentResult?.(res)
                    }}
                    onClose={closeRightPanel}
                  />
                </motion.div>
              ) : (
                <div className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden">
                  {canShowDraftTab ? (
                    <div className="shrink-0 flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--border-subtle)]">
                      <SlidingTabs<'draft' | 'history'>
                        variant="underline"
                        layoutId="song-right-column-tab"
                        ariaLabel={isZh ? '右侧面板' : 'Right panel'}
                        size="sm"
                        soundEnabled={soundEnabled}
                        value={rightTab}
                        onChange={setRightTab}
                        options={[
                          { value: 'draft', label: isZh ? '当前草稿' : 'Draft' },
                          {
                            value: 'history',
                            label: isZh
                              ? state.songHistory.length > 0 ? `最近作品 ${state.songHistory.length}` : '最近作品'
                              : state.songHistory.length > 0 ? `Recent ${state.songHistory.length}` : 'Recent',
                          },
                        ]}
                      />
                      {rightTab === 'history' && (
                        <div className="flex items-center gap-1">
                          <PillButton
                            variant="ghost"
                            size="xs"
                            disabled={importingSong}
                            soundEnabled={soundEnabled}
                            onClick={() => triggerLibraryImport('none')}
                          >
                            {importingSong ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Upload className="w-3 h-3 opacity-80" />
                            )}
                            <span>{isZh ? '导入音频' : 'Import'}</span>
                          </PillButton>
                          {state.songHistory.length > 0 && (
                            <PillButton
                              variant="ghost"
                              size="xs"
                              soundEnabled={soundEnabled}
                              onClick={handleClearHistory}
                            >
                              <Trash2 className="w-3 h-3 opacity-75" />
                              <span>{isZh ? '清空' : 'Clear'}</span>
                            </PillButton>
                          )}
                        </div>
                      )}
                    </div>
                  ) : null}

                  <AnimatePresence initial={false}>
                  {rightPanel === 'draft' && producerPlan ? (
                    <motion.div
                      key="song-right-draft"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                      className="flex-1 min-h-0 flex flex-col overflow-hidden"
                    >
                      <ProducerDraftPanel
                        plan={producerPlan}
                        versionNumber={activeDraftVersion}
                        isZh={isZh}
                        busy={aiComposing}
                        generating={generating}
                        soundEnabled={soundEnabled}
                        canUndo={producerHistory.length > 0}
                        engineAutoMeta={engineAutoMeta}
                        onUpdate={handleUpdateProducerPlan}
                        onRefineChip={(prompt, label) => void handleSendProducerMessage(prompt, label)}
                        onUndo={handleUndoProducerPlan}
                        onOpenCustom={handleOpenProducerPlanInCustom}
                      />
                    </motion.div>
                  ) : (
                <motion.div
                  key="song-right-history"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  className="flex-1 min-h-0 flex flex-col overflow-hidden"
                >
              {!canShowDraftTab && (
              <div className="shrink-0 flex items-center justify-between gap-2 pb-3.5 border-b border-[var(--border-subtle)]">
                <div className="flex items-baseline gap-2">
                  <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)]">
                    {isZh ? '最近作品' : 'Recent Tracks'}
                  </h2>
                  {state.songHistory.length > 0 && (
                    <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
                      {songListFilter === 'like'
                        ? state.songHistory.filter((s) => s.rating === 'like').length
                        : state.songHistory.length}
                    </span>
                  )}
                  {(songListFilter === 'like' || state.songHistory.some((s) => s.rating === 'like')) && (
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        setSongListFilter((f) => (f === 'like' ? 'all' : 'like'))
                      }}
                      className={`inline-flex items-center gap-1 h-6 px-2 rounded-[5px] text-[12px] transition-colors cursor-pointer ${
                        songListFilter === 'like'
                          ? 'bg-[var(--surface-hover)] text-[var(--ink-primary)] font-medium'
                          : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <ThumbsUp className="w-2.5 h-2.5" />
                      <span>{isZh ? '喜欢' : 'Liked'}</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <PillButton
                    variant="ghost"
                    size="xs"
                    disabled={importingSong}
                    soundEnabled={soundEnabled}
                    onClick={() => triggerLibraryImport('none')}
                  >
                    {importingSong ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Upload className="w-3 h-3 opacity-80" />
                    )}
                    <span>{isZh ? '导入音频' : 'Import'}</span>
                  </PillButton>
                  {state.songHistory.length > 0 && (
                    <PillButton
                      variant="ghost"
                      size="xs"
                      soundEnabled={soundEnabled}
                      onClick={handleClearHistory}
                    >
                      <Trash2 className="w-3 h-3 opacity-75" />
                      <span>{isZh ? '清空' : 'Clear'}</span>
                    </PillButton>
                  )}
                </div>
              </div>
              )}
              <input
                ref={libraryImportInputRef}
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  const act = pendingImportActionRef.current
                  pendingImportActionRef.current = 'none'
                  if (file) void handleImportLibrarySong(file, act)
                  e.target.value = ''
                }}
              />

              <ShortScrollArea
                scrollRef={songListRef}
                className="flex-1 min-h-0"
                gutterClassName="pr-3.5"
                contentClassName="pt-3 pb-24 space-y-1"
              >
                {flash.progress.status && (
                  <FlashProgress
                    engine={effectiveSongModel}
                    flash={flash}
                    zh={isZh}
                    sound={soundEnabled}
                    elapsed={elapsed}
                    title={
                      composerMode === 'simple'
                        ? (producerPlan?.title || '').trim() || deriveSongTitle(producerPlan?.lyrics || '', producerPlan?.stylePrompt || simpleIdea, isZh)
                        : (tuning.aiDraftTitle || '').trim() || deriveSongTitle(lyrics, stylePrompt, isZh)
                    }
                    stylePrompt={
                      composerMode === 'simple'
                        ? producerPlan?.stylePrompt || simpleIdea.trim()
                        : stylePrompt.trim()
                    }
                  />
                )}
                {generating && !flash.progress.status && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="bg-[var(--surface-card)] rounded-[12px] p-3 mb-2.5 border border-[var(--border-default)] transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3.5 mb-3">
                      <div className="relative w-14 h-14 rounded-[10px] overflow-hidden shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-inner)] flex items-center justify-center text-[var(--mod-song)]">
                        <Disc3 className="w-6 h-6 animate-spin [animation-duration:4s]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <span className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)] truncate">
                            {composerMode === 'simple'
                              ? (producerPlan?.title || '').trim() || deriveSongTitle(producerPlan?.lyrics || '', producerPlan?.stylePrompt || simpleIdea, isZh)
                              : (tuning.aiDraftTitle || '').trim() || deriveSongTitle(lyrics, stylePrompt, isZh)}
                          </span>
                          <span className="font-mono-tabular text-[12px] text-[var(--ink-muted)] shrink-0">
                            {elapsed.toFixed(1)}s
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--ink-muted)]">
                          <span className="text-[var(--mod-song)] font-medium">
                            {stage}
                          </span>
                          {percent != null && (
                            <span className="font-mono-tabular">· {Math.floor(percent)}%</span>
                          )}
                        </div>
                        {(composerMode === 'simple' ? producerPlan?.stylePrompt || simpleIdea.trim() : stylePrompt.trim()) && (
                          <p className="mt-0.5 text-[12px] text-[var(--ink-muted)] truncate">
                            {composerMode === 'simple' ? producerPlan?.stylePrompt || simpleIdea.trim() : stylePrompt.trim()}
                          </p>
                        )}
                      </div>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={stage}
                      aria-valuenow={percent}
                      className="h-[3px] rounded-full bg-[var(--status-amber-bg)] overflow-hidden"
                    >
                      <div
                        className={percent == null ? 'song-progress-wait' : 'h-full rounded-full bg-amber-400 motion-safe:transition-[width]'}
                        style={{ width: percent == null ? undefined : `${percent}%` }}
                      />
                    </div>
                    <div className="mt-3 pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--ink-muted)]">
                      <span className="min-w-0 flex-1 truncate">
                        {ggufPreviewAvailable
                          ? isZh
                            ? `已生成 ${ggufPreviewSeconds.toFixed(1)}s，可边写边听`
                            : `${ggufPreviewSeconds.toFixed(1)}s buffered — listen live`
                          : isZh
                            ? '生成完成后将自动保存至列表'
                            : 'Saves automatically when complete'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {ggufPreviewAvailable && (
                          <PillButton
                            size="xs"
                            variant={ggufPreviewPlaying ? 'emerald' : 'secondary'}
                            soundEnabled={soundEnabled}
                            onClick={toggleGgufLivePreview}
                          >
                            {ggufPreviewPlaying ? (
                              <Pause className="w-3 h-3 fill-current" />
                            ) : (
                              <Play className="w-3 h-3 fill-current" />
                            )}
                            <span>
                              {ggufPreviewPlaying
                                ? isZh
                                  ? `暂停试听 · ${ggufPreviewSeconds.toFixed(0)}s`
                                  : `Pause Live · ${ggufPreviewSeconds.toFixed(0)}s`
                                : isZh
                                  ? `边写边听 · ${ggufPreviewSeconds.toFixed(0)}s`
                                  : `Listen Live · ${ggufPreviewSeconds.toFixed(0)}s`}
                            </span>
                          </PillButton>
                        )}
                        <PillButton size="xs" variant="danger" soundEnabled={soundEnabled} onClick={cancelSong}>
                          {isZh ? '取消' : 'Cancel'}
                        </PillButton>
                      </div>
                    </div>
                  </div>
                )}
                {(() => {
                  const visibleSongs = state.songHistory.filter((s) =>
                    songListFilter === 'like' ? s.rating === 'like' : true,
                  )
                  if (visibleSongs.length === 0 && !flash.progress.status && !generating) {
                    if (songListFilter === 'like' && state.songHistory.length > 0) {
                      return (
                        <div className="py-14 px-5 text-center space-y-2.5">
                          <Music2 className="w-5 h-5 text-[var(--ink-muted)] mx-auto opacity-70" />
                          <div className="text-[13.5px] font-medium text-[var(--ink-primary)]">
                            {isZh ? '暂无喜欢的歌曲' : 'No liked songs yet'}
                          </div>
                          <p className="text-[12.5px] text-[var(--ink-muted)]">
                            {isZh ? '给满意的作品点赞后，会收在这里方便回听' : 'Liked tracks will appear here'}
                          </p>
                          <div className="pt-1">
                            <PillButton
                              size="xs"
                              variant="secondary"
                              soundEnabled={soundEnabled}
                              onClick={() => setSongListFilter('all')}
                            >
                              {isZh ? '查看全部作品' : 'Show all songs'}
                            </PillButton>
                          </div>
                        </div>
                      )
                    }
                    return (
                      <div className="py-16 px-5 text-center">
                        <Music2 className="w-6 h-6 text-[var(--mod-song)] mx-auto mb-3 opacity-80" />
                        <div className="text-[13.5px] font-medium text-[var(--ink-primary)]">
                          {isZh ? '还没有生成的歌曲' : 'No songs generated yet'}
                        </div>
                        <p className="text-[13px] text-[var(--ink-muted)] mt-1.5 leading-relaxed max-w-[280px] mx-auto">
                          {composerMode === 'simple'
                            ? isZh
                              ? `在左侧写下一句话灵感，按 ${modEnterShortcutLabel()} 即可生成完整歌曲`
                              : `Describe a one-line idea on the left and press ${modEnterShortcutLabel()} to compose`
                            : isZh
                              ? `写下风格与歌词，按 ${modEnterShortcutLabel()} 即可生成`
                              : `Write style and lyrics, then press ${modEnterShortcutLabel()}`}
                        </p>
                      </div>
                    )
                  }
                  return (
                    <AnimatePresence initial={false}>
                      {visibleSongs.map((item) => (
                        <SongHistoryCard key={item.id} item={item} actions={historyCard} />
                      ))}
                    </AnimatePresence>
                  )
                })()}
              </ShortScrollArea>
                </motion.div>
                  )}
                  </AnimatePresence>
                </div>
              )}
            </AnimatePresence>
        }
      />


      <SongMetaEditorDrawer
        open={Boolean(metaTarget)}
        onOpenChange={(open) => {
          if (!open) setMetaTarget(null)
        }}
        target={
          metaTarget
            ? {
                id: metaTarget.id,
                title:
                  metaTarget.title ||
                  deriveSongTitle(metaTarget.lyrics, metaTarget.stylePrompt, isZh, metaTarget.title),
                artist: metaTarget.artist ?? '',
                album: metaTarget.album ?? '',
                year: metaTarget.year ?? '',
                genre: metaTarget.genre ?? '',
                comment: metaTarget.comment ?? '',
                coverUrl: metaTarget.coverUrl,
                stylePrompt: metaTarget.stylePrompt,
                lyrics: metaTarget.lyrics,
              }
            : null
        }
        defaultCoverUrl={state.defaultSongMetadata?.coverUrl}
        coverGenProviders={backend.cover_gen_providers}
        coverModels={backend.cover_models}
        isGeneratingCover={Boolean(metaTarget && generatingCoverKeys?.[metaTarget.id])}
        onGenerateCover={onGenerateCover}
        onOpenSettings={() => onOpenSettings('api')}
        locale={locale}
        soundEnabled={soundEnabled}
        onSave={(songId, patch) => {
          onUpdateSongMeta?.(songId, patch)
          setMetaTarget(null)
        }}
        onNotify={(msg, tone) => onNotify(msg, tone)}
      />
      <SaveSingerVoiceModal
        open={Boolean(singerModalTarget)}
        locale={locale}
        soundEnabled={soundEnabled}
        defaultName={singerModalTarget?.name || ''}
        vocalsUrl={singerModalTarget?.vocalsUrl || ''}
        lang={singerModalTarget?.lang}
        duration={singerModalTarget?.duration}
        onClose={() => setSingerModalTarget(null)}
        onNotify={onNotify}
        onSaved={(voice, range) => {
          setState((prev) => ({
            ...prev,
            localBreezeVoices: [voice, ...prev.localBreezeVoices].slice(0, HISTORY_LIMITS.voices),
          }))
          onNotify(
            isZh
              ? `已保存歌手音色「${voice.name}」（截取 ${range.startSec.toFixed(0)}s–${range.endSec.toFixed(0)}s），可在 AI 翻唱、ACE-Step 参考音色及配音台使用`
              : `Saved singer voice "${voice.name}" (${range.startSec.toFixed(0)}s–${range.endSec.toFixed(0)}s)`,
            'success',
          )
        }}
      />
    </>
  )
}
