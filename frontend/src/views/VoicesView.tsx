import { useMemo, useRef, useState } from 'react'
import {
  buildSpeechTtsPayload,
  isMossFormer2SeReady,
  isMossFormer2SrReady,
  isSpeechEngineReady,
  resolvePrecleanDenoiseEngine,
  resolveSpeechCapabilities,
  speechTightRhythm,
  type PrecleanDenoiseEngine,
} from '../lib/speechCapabilities'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines,
  Check,
  Cloud,
  Copy,
  Download,
  Filter,
  ListPlus,
  Loader2,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react'
import {
  BEUI_SPRING_SHEET,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  SlidingTabs,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import { apiDelete, apiGet, apiPost, apiPostBlob, apiPostForm, downloadBlob } from '../lib/api'
import { formatDesktopError } from '../lib/errors'
import { useFocusTrap } from '../lib/hooks/use-focus-trap'
import { decodeVoiceShareCode, encodeVoiceShareCode } from '../lib/voice-share'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import { Switch } from '@/components/motion/switch'
import { TextShimmer } from '@/components/motion/text-shimmer'
import { normalizeAudioUrl } from '../lib/audio'
import { COPY, txt } from '../lib/copy'
import { CASTING_POOL, HISTORY_LIMITS, getEffectivePolyphoneMap } from '../lib/storage'
import { COSYVOICE3_SPEED_PRESETS, isGeminiTtsModel, resolveDefaultCloudTtsModel } from '../lib/model-meta'
import type { AudioTrack, LocalVoice, VoicesViewProps } from '../types'

type RemixAge = 'same' | 'younger' | 'older'
type RemixWarmth = 'balanced' | 'lighter' | 'warmer'
type RemixPitch = 'same' | 'deeper' | 'brighter'
type RemixPace = 'same' | 'slower' | 'faster'

interface UnifiedVoiceCard {
  id: string
  name: string
  code: string
  badge: string
  category: 'mine' | 'builtin'
  compatibility: 'breeze' | 'gemini' | 'both'
  kind: 'local_saved' | 'local_preset' | 'recipe' | 'cloud_custom' | 'cloud_standard'
  lang: string
  gender: string
  desc: string
  accentColor: string
  tags: string[]
  duration: number
  previewAudio?: string
  refAudio?: string
  refText?: string
  persona?: string
  canRename: boolean
  canDelete: boolean
  canRemix: boolean
  group?: string
  moodTag?: string
}

const ACCENT_PALETTE = ['#f59e0b', '#10b981', '#38bdf8', '#a855f7', '#ec4899', '#14b8a6']

function pickAccent(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return ACCENT_PALETTE[h % ACCENT_PALETTE.length]
}

export function VoicesView({
  locale,
  state,
  setState,
  backend,
  cloudVoices,
  cloudVoicesLoading,
  refreshCloudVoices,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify,
  confirmDialog,
  onOpenSettings,
  onUseInQuickStudio,
  onAddToLongform,
  onOpenReplicate,
}: VoicesViewProps) {
  const isZh = locale === 'zh'
  const engine = state.model
  const soundEnabled = state.uiSound
  const category = state.voicesTab
  const onlyCurrentEngine = state.voicesCompatOnly

  const [auditionLine, setAuditionLine] = useState('')
  const [auditioningId, setAuditioningId] = useState<string | null>(null)
  const [cachedPreviews, setCachedPreviews] = useState<Record<string, { url: string; dur: number }>>(
    {},
  )
  const auditionTokenRef = useRef(0)

  // Inline rename state (local saved voices)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [editingGroup, setEditingGroup] = useState('')
  const [editingMood, setEditingMood] = useState('')
  const [selectedGroup, setSelectedGroup] = useState<string>('all')

  // Audition-first Remix Modal state
  const [remixSource, setRemixSource] = useState<UnifiedVoiceCard | null>(null)
  // Share / Import Voice state (short code SONORA-V1 + offline .sonora-voice pack)
  const [shareTarget, setShareTarget] = useState<UnifiedVoiceCard | null>(null)
  const [shareCodeText, setShareCodeText] = useState('')
  const [shareExporting, setShareExporting] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importTab, setImportTab] = useState<'code' | 'pack'>('code')
  const [importCodeInput, setImportCodeInput] = useState('')
  const [importConsent, setImportConsent] = useState(false)
  const [importingPack, setImportingPack] = useState(false)
  const packInputRef = useRef<HTMLInputElement>(null)
  const remixPanelRef = useRef<HTMLDivElement>(null)
  const sharePanelRef = useRef<HTMLDivElement>(null)
  const importPanelRef = useRef<HTMLDivElement>(null)
  const [remixName, setRemixName] = useState('')
  const [remixAge, setRemixAge] = useState<RemixAge>('same')
  const [remixWarmth, setRemixWarmth] = useState<RemixWarmth>('warmer')
  const [remixPitch, setRemixPitch] = useState<RemixPitch>('same')
  const [remixPace, setRemixPace] = useState<RemixPace>('same')
  const [remixNote, setRemixNote] = useState('')
  const [remixAuditionText, setRemixAuditionText] = useState('')
  const [remixPreviewing, setRemixPreviewing] = useState(false)
  const [remixSaving, setRemixSaving] = useState(false)
  const [remixPreviewAudio, setRemixPreviewAudio] = useState<{ url: string; dur: number } | null>(
    null,
  )
  const [remixCompare, setRemixCompare] = useState<'original' | 'remixed'>('original')
  const [cosySpeed, setCosySpeed] = useState<number>(1.0)
  const mossSeReady = isMossFormer2SeReady(backend)
  const mossSrReady = isMossFormer2SrReady(backend)
  const hasMossEnhancer = mossSeReady || mossSrReady
  const [precleanEngine, setPrecleanEngine] = useState<PrecleanDenoiseEngine>('voice_isolator')
  const [cleaningVoiceId, setCleaningVoiceId] = useState<string | null>(null)

  const handlePrecleanSavedVoice = async (voice: UnifiedVoiceCard) => {
    if (cleaningVoiceId || voice.kind !== 'local_saved') return
    const rawLocal = state.localBreezeVoices.find((lv) => lv.id === voice.id)
    const srcAudio = rawLocal?.origRefAudio || rawLocal?.refAudio
    if (!rawLocal || !srcAudio) return
    const effEngine = resolvePrecleanDenoiseEngine(precleanEngine, mossSeReady, mossSrReady)
    setCleaningVoiceId(voice.id)
    playUiSound('spark', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        clean_audio: string
        engine?: string
        duration?: number
      }>('/api/audio/denoise', {
        audio_url: srcAudio,
        engine: effEngine,
        denoise_engine: effEngine,
        strength: 'standard',
        re_transcribe: false,
      })
      const nextUrl = normalizeAudioUrl(res.clean_audio)
      setState((prev) => ({
        ...prev,
        localBreezeVoices: prev.localBreezeVoices.map((lv) =>
          lv.id === voice.id
            ? {
                ...lv,
                origRefAudio: lv.origRefAudio || lv.refAudio,
                refAudio: nextUrl,
                previewAudio: nextUrl,
                denoised: true,
                dur: res.duration || lv.dur,
              }
            : lv,
        ),
      }))
      playUiSound('success', soundEnabled)
      onNotify(
        effEngine === 'mossformer2_se_48k'
          ? isZh ? `已用 MossFormer2 48K 棚录去混响清理「${voice.name}」` : `Cleaned "${voice.name}" with MossFormer2 48K`
          : effEngine === 'mossformer2_sr_48k'
            ? isZh ? `已用 48kHz 超分修复「${voice.name}」` : `Enhanced "${voice.name}" with 48kHz Super-Res`
            : isZh ? `已用 Voice Isolator 清理「${voice.name}」` : `Cleaned "${voice.name}" with Voice Isolator`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setCleaningVoiceId(null)
    }
  }

  const isCompatible = (compat: UnifiedVoiceCard['compatibility'], refAudio?: string): boolean => {
    const engineCaps = resolveSpeechCapabilities(engine)
    if (!engineCaps.isLocal) return compat === 'gemini' || compat === 'both'
    if (engineCaps.requiresSpeakerRef) return (compat === 'breeze' || compat === 'both') && Boolean(refAudio)
    return compat === 'breeze' || compat === 'both'
  }

  // Pick the model that can actually synthesize this voice when the active engine is incompatible.
  const resolveVoiceModel = (voice: UnifiedVoiceCard): string => {
    if (isCompatible(voice.compatibility, voice.refAudio)) return state.model
    if (voice.compatibility === 'gemini') return resolveDefaultCloudTtsModel(backend)
    return 'breeze-tts-2'
  }

  // Build unified voice catalog from real local saved voices, local presets, recipes, and cloud voices
  const allVoices = useMemo<UnifiedVoiceCard[]>(() => {
    const list: UnifiedVoiceCard[] = []

    // 1. Saved local Breeze voices (Mine)
    const genericDescs = new Set(['工作台保存', '文字造音保存', '本地克隆参考音色', 'Saved take'])
    for (const lv of state.localBreezeVoices) {
      const sourceLabel =
        lv.source === 'singer'
          ? isZh
            ? '歌手'
            : 'Singer'
          : lv.source === 'remix'
            ? isZh
              ? '微调'
              : 'Remix'
            : lv.source === 'design'
              ? isZh
                ? '造音'
                : 'Design'
              : lv.denoised
                ? isZh
                  ? '已降噪'
                  : 'Denoised'
                : ''
      const cleanDesc =
        lv.desc && !genericDescs.has(lv.desc.trim())
          ? lv.desc
          : lv.persona || (lv.refText ? `“${lv.refText.slice(0, 48)}”` : '')
      list.push({
        id: lv.id,
        name: lv.name,
        code:
          lv.source === 'singer'
            ? 'SG'
            : lv.source === 'remix'
              ? 'RX'
              : lv.source === 'design'
                ? 'DS'
                : 'CL',
        badge: sourceLabel,
        category: 'mine',
        compatibility: 'breeze',
        kind: 'local_saved',
        lang: lv.lang || 'zh-CN',
        gender: lv.gender || 'neutral',
        desc: cleanDesc,
        accentColor:
          lv.source === 'singer'
            ? '#f43f5e'
            : lv.source === 'remix'
              ? '#f59e0b'
              : '#10b981',
        tags: [],
        duration: lv.dur || 6.0,
        previewAudio: lv.previewAudio || lv.refAudio,
        refAudio: lv.refAudio,
        refText: lv.refText || '',
        persona: lv.persona || '',
        canRename: true,
        canDelete: true,
        canRemix: true,
        group: lv.group,
        moodTag: lv.moodTag,
      })
    }

    // 2. Cloud custom voices (Mine) & Cloud standard voices (Built-in)
    for (const cv of cloudVoices) {
      const id = cv.id || cv.voice_id || ''
      if (!id) continue
      const isCustom = cv.type === 'prompted' || cv.type === 'replicated'
      const lang = cv.language_code || cv.language_codes?.[0] || 'en-US'
      const displayName = cv.display_name || cv.name || id
      const code =
        displayName
          .replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '')
          .slice(0, 2)
          .toUpperCase() || 'GM'
      list.push({
        id,
        name: displayName,
        code,
        badge: cv.gender ? cv.gender.toLowerCase() : '',
        category: isCustom ? 'mine' : 'builtin',
        compatibility: 'gemini',
        kind: isCustom ? 'cloud_custom' : 'cloud_standard',
        lang,
        gender: (cv.gender || 'neutral').toLowerCase(),
        desc: cv.description || '',
        accentColor: isCustom ? '#a855f7' : '#38bdf8',
        tags: [],
        duration: 5.0,
        previewAudio: cv.preview_url || cachedPreviews[id]?.url,
        canRename: false,
        canDelete: isCustom && id.startsWith('voice_'),
        canRemix: true,
      })
    }

    // 3. Built-in CASTING_POOL presets (real demo_audio/casting/v01..v09.wav) & persona recipes
    for (const preset of [...CASTING_POOL].sort((a, b) => Number(a.num) - Number(b.num))) {
      const isLocalPreset = Boolean(preset.hasRealAudio && preset.isLocalPreset)
      list.push({
        id: preset.id,
        name: isZh ? preset.nameZh : preset.nameEn,
        code: preset.num,
        badge: `${preset.age}${isZh ? '岁' : 'yo'}`,
        category: 'builtin',
        compatibility: 'breeze',
        kind: isLocalPreset ? 'local_preset' : 'recipe',
        lang: preset.lang,
        gender: preset.gender,
        desc: isZh ? preset.descZh : preset.descEn,
        accentColor: pickAccent(preset.id),
        tags: [],
        duration: preset.dur || cachedPreviews[preset.id]?.dur || 5.0,
        previewAudio: preset.audio || cachedPreviews[preset.id]?.url,
        refAudio: preset.audio || undefined,
        refText: '',
        persona: preset.persona,
        canRename: false,
        canDelete: false,
        canRemix: isLocalPreset || resolveSpeechCapabilities(engine).supportsVoiceDesign || (resolveSpeechCapabilities(engine).isLocal && Boolean(preset.audio)),
      })
    }

    return list
  }, [state.localBreezeVoices, cloudVoices, cachedPreviews, isZh, engine])

  const distinctGroups = useMemo(
    () =>
      Array.from(
        new Set(
          state.localBreezeVoices.map((v) => (v.group || '').trim()).filter(Boolean),
        ),
      ),
    [state.localBreezeVoices],
  )

  const categoryTotalCount = useMemo(
    () => allVoices.filter((v) => v.category === category).length,
    [allVoices, category],
  )

  const visibleVoices = useMemo(
    () =>
      allVoices.filter((v) => {
        if (v.category !== category) return false
        if (onlyCurrentEngine && !isCompatible(v.compatibility, v.refAudio)) return false
        if (category === 'mine' && selectedGroup !== 'all' && (v.group || '').trim() !== selectedGroup) {
          return false
        }
        return true
      }),
    [allVoices, category, onlyCurrentEngine, engine, selectedGroup],
  )

  const resolveDefaultPreviewUrl = async (voice: UnifiedVoiceCard): Promise<{ url: string; dur: number }> => {
    if (voice.previewAudio) {
      return { url: normalizeAudioUrl(voice.previewAudio), dur: voice.duration }
    }
    if (cachedPreviews[voice.id]) {
      return cachedPreviews[voice.id]
    }
    if (voice.kind === 'cloud_custom' || voice.kind === 'cloud_standard') {
      const qs = new URLSearchParams({ lang: voice.lang })
      const res = await apiGet<{ ok: boolean; audio_url: string; duration: number }>(
        `/api/voices/cloud/${encodeURIComponent(voice.id)}/preview?${qs.toString()}`,
      )
      const hit = { url: normalizeAudioUrl(res.audio_url), dur: res.duration || 5.0 }
      setCachedPreviews((prev) => ({ ...prev, [voice.id]: hit }))
      return hit
    }
    // Recipe voice without static sample -> synthesize using active engine if compatible
    const sampleText = voice.lang.toLowerCase().startsWith('zh')
      ? '有些故事，不需要大声宣讲，时间会替它说话。'
      : 'Every great story begins with a voice that feels unmistakably real.'
    const effModel = resolveVoiceModel(voice)
    const effCaps = resolveSpeechCapabilities(effModel)
    if (effCaps.requiresSpeakerRef && !voice.refAudio) {
      throw new Error(isZh ? `${effCaps.displayNameZh} 需要带参考音频的音色` : `${effCaps.displayNameEn} requires a voice with reference audio`)
    }
    const res = await apiPost<{ ok: boolean; audio_url: string; duration: number }>(
      '/api/tts/synthesize',
      buildSpeechTtsPayload({
        model: effModel,
        voiceId: voice.id,
        text: sampleText,
        style: '',
        refAudio: voice.refAudio || null,
        refText: voice.refText || '',
        voicePersona: voice.refAudio ? '' : voice.persona || '',
        language: voice.lang,
        guidanceScale: effCaps.supportsGuidanceScale ? state.breeze.guidanceScale : null,
        tightRhythm: speechTightRhythm(state.breeze.tightRhythm),
        polyphoneFixes: effCaps.supportsPolyphoneFixes ? getEffectivePolyphoneMap(state.breeze) : null,
        speed: effModel === 'cosyvoice3-tts' ? cosySpeed : null,
      }),
    )
    const hit = { url: normalizeAudioUrl(res.audio_url), dur: res.duration || 5.0 }
    setCachedPreviews((prev) => ({ ...prev, [voice.id]: hit }))
    return hit
  }

  const handleAudition = async (voice: UnifiedVoiceCard, seekTime?: number) => {
    const customText = auditionLine.trim()
    const trackId = customText ? `voice-custom-${voice.id}` : `voice-audition-${voice.id}`

    if (player.track?.id === trackId && seekTime === undefined && !auditioningId) {
      onTogglePlay()
      return
    }
    if (player.track?.id === trackId && seekTime !== undefined) {
      onSeek(seekTime)
      return
    }

    const token = ++auditionTokenRef.current
    try {
      let audioUrl = ''
      let dur = voice.duration

      if (!customText) {
        if (voice.previewAudio) {
          audioUrl = normalizeAudioUrl(voice.previewAudio)
        } else {
          setAuditioningId(voice.id)
          const hit = await resolveDefaultPreviewUrl(voice)
          if (auditionTokenRef.current !== token) return
          audioUrl = hit.url
          dur = hit.dur
        }
      } else {
        setAuditioningId(voice.id)
        if (voice.kind === 'cloud_custom' || voice.kind === 'cloud_standard') {
          const qs = new URLSearchParams({ lang: voice.lang, text: customText })
          const res = await apiGet<{ ok: boolean; audio_url: string; duration: number }>(
            `/api/voices/cloud/${encodeURIComponent(voice.id)}/preview?${qs.toString()}`,
          )
          if (auditionTokenRef.current !== token) return
          audioUrl = normalizeAudioUrl(res.audio_url)
          dur = res.duration || 5.0
        } else {
          const effModel = resolveVoiceModel(voice)
          const effCaps = resolveSpeechCapabilities(effModel)
          if (effCaps.requiresSpeakerRef && !voice.refAudio) {
            throw new Error(isZh ? `${effCaps.displayNameZh} 需要带参考音频的音色，请切换 Breeze 或选择克隆/预设音色` : `${effCaps.displayNameEn} requires a voice with reference audio`)
          }
          const parsedSeed = Number.parseInt(state.breeze.seed.trim(), 10)
          const res = await apiPost<{ ok: boolean; audio_url: string; duration: number }>(
            '/api/tts/synthesize',
            buildSpeechTtsPayload({
              model: effModel,
              text: customText,
              style: '',
              voiceId: voice.id,
              refAudio: voice.refAudio || null,
              refText: voice.refText || '',
              voicePersona: voice.refAudio ? '' : voice.persona || '',
              language: voice.lang,
              guidanceScale: effCaps.supportsGuidanceScale ? state.breeze.guidanceScale : null,
              seed: Number.isFinite(parsedSeed) && parsedSeed >= 0 ? parsedSeed : null,
              tightRhythm: speechTightRhythm(state.breeze.tightRhythm),
              polyphoneFixes: effCaps.supportsPolyphoneFixes ? getEffectivePolyphoneMap(state.breeze) : null,
              speed: effModel === 'cosyvoice3-tts' ? cosySpeed : null,
            }),
          )
          if (auditionTokenRef.current !== token) return
          audioUrl = normalizeAudioUrl(res.audio_url)
          dur = res.duration || 5.0
        }
      }

      if (auditionTokenRef.current !== token) return
      const track: AudioTrack = {
        id: trackId,
        url: audioUrl,
        title: voice.name,
        subtitle: customText || voice.desc,
        duration: dur,
        source: 'voice',
        meta: `${voice.badge} · ${voice.lang}`,
      }
      onPlayTrack(track, seekTime)
    } catch (err) {
      if (auditionTokenRef.current !== token) return
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `试听失败：${msg}` : `Audition failed: ${msg}`, 'error')
    } finally {
      if (auditionTokenRef.current === token) {
        setAuditioningId(null)
      }
    }
  }

  const startInlineRename = (voice: UnifiedVoiceCard) => {
    setEditingId(voice.id)
    setEditingName(voice.name)
    setEditingGroup(voice.group || '')
    setEditingMood(voice.moodTag || '')
  }

  const commitInlineRename = (voiceId: string) => {
    const trimmed = editingName.trim()
    const nextGroup = editingGroup.trim() || undefined
    const nextMood = editingMood.trim() || undefined
    setEditingId(null)
    if (!trimmed) return
    playUiSound('success', soundEnabled)
    setState((prev) => ({
      ...prev,
      localBreezeVoices: prev.localBreezeVoices.map((v) =>
        v.id === voiceId ? { ...v, name: trimmed, group: nextGroup, moodTag: nextMood } : v,
      ),
    }))
    onNotify(isZh ? `已更新「${trimmed}」` : `Updated "${trimmed}"`, 'success')
  }

  const cleanupOrphanVoiceRefs = (deletedId: string) => {
    const isBreeze = resolveSpeechCapabilities(state.model).isLocal
    setState((prev) => ({
      ...prev,
      localBreezeVoices: prev.localBreezeVoices.filter((v) => v.id !== deletedId),
      projects: prev.projects.map((p) => ({
        ...p,
        cast: p.cast.map((role) =>
          role.voiceId === deletedId
            ? isBreeze
              ? {
                  ...role,
                  voiceId: 'breeze_preset_06',
                  refAudio: 'demo_audio/casting/v06.wav',
                  previewAudio: 'demo_audio/casting/v06.wav',
                  refText: '',
                }
              : {
                  ...role,
                  voiceId: 'Kore',
                  refAudio: '',
                  previewAudio: '',
                  refText: '',
                }
            : role,
        ),
      })),
    }))
  }

  const handleDeleteVoice = async (voice: UnifiedVoiceCard) => {
    const ok = await confirmDialog({
      title: isZh ? `删除声优「${voice.name}」` : `Delete "${voice.name}"`,
      message:
        voice.kind === 'cloud_custom'
          ? isZh
            ? '将从 Gemini 云端永久删除该自定义音色，并自动清理剧本中的失效绑定。确认继续？'
            : 'This permanently deletes the custom voice from Gemini Cloud and resets orphan project assignments.'
          : isZh
            ? '将从我的声优库移除该本地音色，并自动清理剧本中的失效绑定。确认继续？'
            : 'Removes this local voice from your library and resets any orphan project bindings.',
      okLabel: isZh ? '确认删除' : 'Delete',
      cancelLabel: isZh ? '取消' : 'Cancel',
      danger: true,
    })
    if (!ok) return

    try {
      if (voice.kind === 'cloud_custom') {
        await apiDelete(`/api/voices/cloud/${encodeURIComponent(voice.id)}`)
        cleanupOrphanVoiceRefs(voice.id)
        await refreshCloudVoices(true)
      } else {
        cleanupOrphanVoiceRefs(voice.id)
      }
      playUiSound('tap', soundEnabled)
      onNotify(
        isZh ? `已删除声优「${voice.name}」` : `Deleted voice "${voice.name}"`,
        'success',
      )
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `删除失败：${msg}` : `Delete failed: ${msg}`, 'error')
    }
  }

  const openShareModal = (voice: UnifiedVoiceCard) => {
    const rawLocal = state.localBreezeVoices.find((v) => v.id === voice.id)
    try {
      const code = encodeVoiceShareCode({
        name: voice.name,
        lang: voice.lang,
        gender: (rawLocal?.gender || (voice.gender === 'male' || voice.gender === 'female' ? voice.gender : 'neutral')),
        desc: rawLocal?.desc || voice.desc,
        persona: rawLocal?.persona || voice.persona,
        group: rawLocal?.group || voice.group,
        moodTag: rawLocal?.moodTag || voice.moodTag,
        refText: rawLocal?.refText || voice.refText,
        source: rawLocal?.source || 'design',
      })
      setShareCodeText(code)
    } catch {
      setShareCodeText('')
    }
    setShareTarget(voice)
    playUiSound('pop', soundEnabled)
  }

  const handleExportVoicePack = async (voice: UnifiedVoiceCard) => {
    const rawLocal = state.localBreezeVoices.find((v) => v.id === voice.id)
    if (!rawLocal?.refAudio) {
      onNotify(
        isZh ? '该音色没有本地参考音频，请使用文字分享码。' : 'No local reference audio; use share code.',
        'warning',
      )
      return
    }
    setShareExporting(true)
    playUiSound('tap', soundEnabled)
    try {
      const { blob, filename } = await apiPostBlob('/api/voices/export-pack', { voice: rawLocal })
      const fname = filename || `${voice.name}.sonora-voice`
      await downloadBlob(blob, fname)
      playUiSound('success', soundEnabled)
      onNotify(
        isZh ? `已导出音色包 ${fname}（含无损参考音频）` : `Exported voice pack ${fname}`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setShareExporting(false)
    }
  }

  const handleImportShareCode = () => {
    try {
      const data = decodeVoiceShareCode(importCodeInput)
      const newVoice: LocalVoice = {
        id: `voice_code_${Date.now()}`,
        name: data.name,
        lang: data.lang,
        gender: data.gender || 'neutral',
        refAudio: '',
        refText: data.refText || '',
        desc: data.desc || data.persona || (isZh ? '通过分享码导入' : 'Imported via share code'),
        persona: data.persona || '',
        group: data.group,
        moodTag: data.moodTag,
        source: data.source === 'clone' || data.source === 'singer' ? 'design' : data.source || 'design',
        createdAt: new Date().toISOString().slice(0, 10),
      }
      setState((prev) => ({
        ...prev,
        voicesTab: 'mine',
        localBreezeVoices: [newVoice, ...prev.localBreezeVoices].slice(0, HISTORY_LIMITS.voices),
      }))
      setImportCodeInput('')
      setImportOpen(false)
      playUiSound('success', soundEnabled)
      onNotify(
        isZh
          ? `已导入「${newVoice.name}」设定（如需克隆干声，请导入 .sonora-voice 音色包）`
          : `Imported voice profile "${newVoice.name}"`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'warning')
    }
  }

  const handleImportVoicePackFile = async (file: File) => {
    if (!importConsent) {
      onNotify(isZh ? '请先勾选授权使用确认。' : 'Please confirm authorization first.', 'warning')
      return
    }
    setImportingPack(true)
    playUiSound('spark', soundEnabled)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await apiPostForm<{ ok: boolean; voice: LocalVoice }>('/api/voices/import-pack', fd)
      setState((prev) => ({
        ...prev,
        voicesTab: 'mine',
        localBreezeVoices: [res.voice, ...prev.localBreezeVoices].slice(0, HISTORY_LIMITS.voices),
      }))
      setImportOpen(false)
      setImportConsent(false)
      playUiSound('success', soundEnabled)
      onNotify(
        isZh ? `已导入音色包「${res.voice.name}」（含无损参考音频，可直接使用）` : `Imported "${res.voice.name}"`,
        'success',
      )
    } catch (err) {
      onNotify(formatDesktopError(err, isZh), 'error')
    } finally {
      setImportingPack(false)
    }
  }

  const openRemixModal = (voice: UnifiedVoiceCard) => {
    playUiSound('pop', soundEnabled)
    setRemixSource(voice)
    setRemixName(isZh ? `${voice.name} · 微调` : `${voice.name} · Remix`)
    setRemixAge('same')
    setRemixWarmth('warmer')
    setRemixPitch('same')
    setRemixPace('same')
    setRemixNote('')
    setRemixAuditionText(
      auditionLine.trim() ||
        (voice.lang.toLowerCase().startsWith('zh')
          ? '有些故事，不需要大声宣讲，时间会替它说话。'
          : 'Every great story begins with a voice that feels unmistakably real.'),
    )
    setRemixPreviewAudio(null)
    setRemixCompare('original')
  }

  const closeRemixModal = () => {
    setRemixSource(null)
    setRemixPreviewing(false)
    setRemixSaving(false)
  }

  useFocusTrap(Boolean(remixSource), remixPanelRef, {
    onEscape: () => {
      if (!remixSaving && !remixPreviewing) closeRemixModal()
    },
  })
  useFocusTrap(Boolean(shareTarget), sharePanelRef, {
    onEscape: () => {
      if (!shareExporting) setShareTarget(null)
    },
  })
  useFocusTrap(importOpen, importPanelRef, {
    onEscape: () => {
      if (!importingPack) setImportOpen(false)
    },
  })

  const markRemixDirty = () => {
    if (remixPreviewAudio) setRemixPreviewAudio(null)
  }

  const buildRemixPayload = (previewOnly: boolean) => {
    if (!remixSource) return null
    const activeLocal = resolveSpeechCapabilities(state.model).isLocal
    const isBreeze =
      remixSource.kind === 'local_saved' ||
      remixSource.kind === 'local_preset' ||
      (remixSource.kind === 'recipe' && activeLocal) ||
      remixSource.id.startsWith('breeze_')
    return {
      base_voice: remixSource.id,
      base_persona: remixSource.persona || remixSource.desc || '',
      display_name: remixName.trim() || `${remixSource.name} Remix`,
      language_code: remixSource.lang || 'zh-CN',
      age_shift: remixAge,
      warmth: remixWarmth,
      pitch_shift: remixPitch,
      pace_shift: remixPace,
      note: remixNote.trim(),
      audition_text: remixAuditionText.trim(),
      model: isBreeze ? (activeLocal ? state.model : 'breeze-tts-2') : resolveDefaultCloudTtsModel(backend),
      ref_audio: remixSource.refAudio || null,
      ref_text: remixSource.refText || '',
      preview_only: previewOnly,
      auto_translate_note: true,
      llm_config: state.llm,
    }
  }

  const handleAuditionRemix = async () => {
    const payload = buildRemixPayload(true)
    if (!payload || !remixSource || remixPreviewing) return
    playUiSound('spark', soundEnabled)
    setRemixPreviewing(true)
    try {
      const res = await apiPost<{
        ok: boolean
        preview_url?: string
        audio?: string
        duration?: number
        translation_note?: string
      }>('/api/voices/remix', payload)
      const url = normalizeAudioUrl(res.preview_url || res.audio || '')
      if (!url) throw new Error(isZh ? '后端未返回试听音频' : 'No preview audio returned')
      const dur = res.duration || 5.0
      setRemixPreviewAudio({ url, dur })
      setRemixCompare('remixed')
      playUiSound('success', soundEnabled)
      if (res.translation_note) {
        onNotify(res.translation_note, 'warning')
      }
      onPlayTrack({
        id: `remix-preview-${remixSource.id}`,
        url,
        title: `${remixName.trim() || remixSource.name} (${isZh ? '微调预览' : 'Remix Preview'})`,
        subtitle: remixAuditionText.trim() || remixSource.desc,
        duration: dur,
        source: 'voice',
        meta: 'REMIX PREVIEW',
      })
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `微调试听失败：${msg}` : `Remix preview failed: ${msg}`, 'error')
    } finally {
      setRemixPreviewing(false)
    }
  }

  const handleSaveRemix = async () => {
    const payload = buildRemixPayload(false)
    if (!payload || !remixSource || remixSaving) return
    playUiSound('spark', soundEnabled)
    setRemixSaving(true)
    try {
      const res = await apiPost<{
        ok: boolean
        voice_id: string
        preview_url?: string
        audio?: string
        duration?: number
        display_name?: string
        ref_audio?: string
        ref_text?: string
        persona?: string
        direction?: string
        local?: boolean
        translation_note?: string
      }>('/api/voices/remix', payload)

      if (res.translation_note) {
        onNotify(res.translation_note, 'warning')
      }

      if (res.local) {
        const savedUrl = normalizeAudioUrl(res.ref_audio || res.preview_url || res.audio || '')
        const newLocal: LocalVoice = {
          id: res.voice_id || `breeze_remix_${Date.now().toString(36)}`,
          name: res.display_name || remixName.trim() || `${remixSource.name} · ${isZh ? '微调' : 'Remix'}`,
          lang: remixSource.lang || 'zh-CN',
          gender: (remixSource.gender as 'male' | 'female' | 'neutral') || 'neutral',
          refAudio: savedUrl,
          refText: res.ref_text || remixAuditionText.trim(),
          previewAudio: normalizeAudioUrl(res.preview_url || res.audio || savedUrl),
          dur: res.duration || 5.0,
          desc: res.direction || res.persona || '',
          persona: res.persona || '',
          source: 'remix',
          createdAt: new Date().toISOString(),
        }
        setState((prev) => ({
          ...prev,
          voicesTab: 'mine',
          localBreezeVoices: [newLocal, ...prev.localBreezeVoices].slice(0, HISTORY_LIMITS.voices),
        }))
      } else {
        setState((prev) => ({ ...prev, voicesTab: 'mine' }))
        await refreshCloudVoices(true)
      }

      playUiSound('success', soundEnabled)
      onNotify(
        isZh
          ? `已保存微调音色「${res.display_name || remixName.trim()}」`
          : `Saved remixed voice "${res.display_name || remixName.trim()}"`,
        'success',
      )
      closeRemixModal()
    } catch (err) {
      const msg = formatDesktopError(err, isZh)
      onNotify(isZh ? `保存微调失败：${msg}` : `Save remix failed: ${msg}`, 'error')
    } finally {
      setRemixSaving(false)
    }
  }

  const compatBadge = (compat: UnifiedVoiceCard['compatibility']) => {
    if (compat === 'both') {
      return {
        label: isZh ? '双引擎' : 'Dual Engine',
        cls: 'bg-emerald-500/12 text-[var(--status-emerald-ink)] border-emerald-400/25',
      }
    }
    if (compat === 'breeze') {
      return {
        label: isZh ? '本地通用' : 'Local',
        cls: 'bg-amber-500/12 text-[var(--status-amber-ink)] border-amber-400/25',
      }
    }
    return {
      label: isZh ? '仅限 Gemini' : 'Gemini Only',
      cls: 'bg-sky-500/12 text-sky-300 border-sky-400/25',
    }
  }

  const remixActiveUrl =
    remixCompare === 'remixed' && remixPreviewAudio
      ? remixPreviewAudio.url
      : normalizeAudioUrl(remixSource?.previewAudio || cachedPreviews[remixSource?.id || '']?.url)
  const remixActiveTrackId = remixSource
    ? remixCompare === 'remixed'
      ? `remix-preview-${remixSource.id}`
      : `voice-audition-${remixSource.id}`
    : ''

  return (
    <div className="h-full overflow-y-auto px-5 sm:px-7 pt-5 pb-24">
      <div className="max-w-[1360px] mx-auto space-y-5">
      {/* Header Control Bar — page title + group chips & filters flush here */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-baseline gap-2 shrink-0">
            <h2 className="studio-page-title">
              {isZh ? '声优库' : 'Voice Library'}
            </h2>
            <span className="font-mono-tabular text-[12.5px] text-[var(--ink-muted)]">
              {visibleVoices.length}
            </span>
          </div>
          {category === 'mine' && distinctGroups.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  setSelectedGroup('all')
                }}
                className={`px-3 py-1 rounded-full border text-[12px] font-medium transition-colors cursor-pointer ${
                  selectedGroup === 'all'
                    ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                    : 'bg-surface-inner border-border-subtle text-ink-muted hover:text-ink-primary'
                }`}
              >
                {isZh ? '全部分组' : 'All Groups'}
              </button>
              {distinctGroups.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    playUiSound('tick', soundEnabled)
                    setSelectedGroup(g)
                  }}
                  className={`px-3 py-1 rounded-full border text-[12px] font-medium transition-colors cursor-pointer ${
                    selectedGroup === g
                      ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                      : 'bg-surface-inner border-border-subtle text-ink-muted hover:text-ink-primary'
                  }`}
                >
                  {g}
                </button>
              ))}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {/* Cloud-only actions when Gemini Cloud is active */}
          {isGeminiTtsModel(engine) && (
            <>
              <PillButton
                variant="secondary"
                size="sm"
                disabled={cloudVoicesLoading || !backend.has_gemini_key}
                soundEnabled={soundEnabled}
                onClick={() => refreshCloudVoices(true)}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${cloudVoicesLoading ? 'animate-spin' : ''}`} />
                <span>{isZh ? '刷新云端' : 'Refresh Cloud'}</span>
              </PillButton>
              <PillButton
                variant="secondary"
                size="sm"
                disabled={!backend.has_gemini_key}
                soundEnabled={soundEnabled}
                onClick={onOpenReplicate}
              >
                <UserPlus className="w-3.5 h-3.5 text-[var(--mod-voices)]" />
                <span>{isZh ? 'Gemini 授权克隆' : 'Gemini Replicate'}</span>
              </PillButton>
            </>
          )}

          <PillButton
            variant="secondary"
            size="sm"
            soundEnabled={soundEnabled}
            onClick={() => {
              playUiSound('pop', soundEnabled)
              setImportTab('code')
              setImportOpen(true)
              if (state.voicesTab !== 'mine') {
                setState((prev) => ({ ...prev, voicesTab: 'mine' }))
              }
            }}
          >
            <Upload className="w-3.5 h-3.5 opacity-80" />
            <span>{isZh ? '导入音色' : 'Import'}</span>
          </PillButton>

          <div className="inline-flex items-center gap-2.5 h-8 px-2.5 rounded-full text-[12px] font-medium text-ink-secondary select-none">
            <Filter className="w-3.5 h-3.5 text-ink-muted" />
            <span>{isZh ? '仅当前引擎可用' : 'Current engine only'}</span>
            <Switch
              size="sm"
              checked={onlyCurrentEngine}
              ariaLabel={isZh ? '仅当前引擎可用' : 'Current engine only'}
              onCheckedChange={(next) => {
                playUiSound('switch', soundEnabled)
                setState((prev) => ({ ...prev, voicesCompatOnly: next }))
              }}
            />
          </div>
        </div>
      </div>

      {/* Full-width Tactile Custom Audition Line Bar */}
      <ConcentricCard level="outer" padding="sm">
        <div className="flex items-center gap-3 px-1">
          <div className="w-6 flex items-center justify-center text-[var(--mod-voices)] shrink-0">
            <AudioLines className="w-4.5 h-4.5" />
          </div>
          <div className="flex-1 min-w-0">
            <input
              type="text"
              aria-label={txt(COPY.a11y.voiceAudition, isZh)}
              value={auditionLine}
              onChange={(e) => setAuditionLine(e.target.value)}
              placeholder={
                isZh
                  ? '输入任意试听句后点下方声优实时合成试听（留空则直接播放样音）…'
                  : 'Type a custom audition line to synthesize on click (leave empty for instant sample)…'
              }
              className="w-full bg-transparent text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
          </div>
          {engine === 'cosyvoice3-tts' && (
            <Select
              value={String(cosySpeed)}
              onValueChange={(v) => setCosySpeed(Number(v))}
              rounded="sm"
              className="w-[84px] shrink-0"
            >
              <SelectTrigger
                aria-label={isZh ? 'CosyVoice3 试听语速' : 'CosyVoice3 audition speed'}
                className="h-7 px-2 bg-[var(--surface-inner)] border-[var(--border-subtle)] font-mono-tabular text-[11.5px] text-[var(--status-amber-ink)]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="min-w-[80px]">
                {COSYVOICE3_SPEED_PRESETS.map((spd) => (
                  <SelectItem key={spd} value={String(spd)}>
                    {`${spd}x`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {auditionLine.trim().length > 0 && (
            <>
              <span className="hidden sm:inline-flex font-mono-tabular text-[12px] text-[var(--ink-secondary)] px-2.5 py-1 rounded-[6px] bg-[var(--surface-inner)] border border-[var(--border-subtle)]">
                {isZh ? '实时试听模式' : 'Live Custom Line'}
              </span>
              <PillButton
                variant="ghost"
                size="xs"
                soundEnabled={soundEnabled}
                onClick={() => setAuditionLine('')}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{isZh ? '清空' : 'Clear'}</span>
              </PillButton>
            </>
          )}
        </div>
      </ConcentricCard>

      {/* Compact MossFormer2 48K Pre-Clean Engine Pill when installed and viewing My Voices */}
      {category === 'mine' && hasMossEnhancer && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <span className="text-[12px] text-[var(--ink-muted)]">
            {isZh ? '克隆参考音预清理引擎（点击声优菜单「清理参考音」应用）' : 'Clone Reference Pre-Clean Engine (apply via voice card menu)'}
          </span>
          <div
            role="radiogroup"
            aria-label={isZh ? '声优参考音预清理引擎' : 'Voice reference pre-clean engine'}
            className="inline-flex flex-wrap items-center gap-1"
          >
            {(
              [
                {
                  id: 'voice_isolator' as PrecleanDenoiseEngine,
                  zh: '保留混响降噪 Voice Isolator',
                  en: 'Voice Isolator',
                  ready: true,
                },
                {
                  id: 'mossformer2_se_48k' as PrecleanDenoiseEngine,
                  zh: '棚录去混响 MossFormer2 48K',
                  en: 'MossFormer2 48K',
                  ready: mossSeReady,
                },
                {
                  id: 'mossformer2_sr_48k' as PrecleanDenoiseEngine,
                  zh: '48kHz 超分修复',
                  en: '48kHz Super-Res',
                  ready: mossSrReady,
                },
              ] as const
            )
              .filter((opt) => opt.ready)
              .map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={precleanEngine === opt.id}
                  onClick={() => {
                    playUiSound('switch', soundEnabled)
                    setPrecleanEngine(opt.id)
                  }}
                  className={`h-7 px-2.5 rounded-[7px] text-[11.5px] font-medium border transition-colors cursor-pointer ${
                    precleanEngine === opt.id
                      ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                      : 'bg-[var(--surface-recessed)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {isZh ? opt.zh : opt.en}
                </button>
              ))}
          </div>
        </div>
      )}

      {/* Cloud hint banner if on Gemini without key */}
      {isGeminiTtsModel(engine) && !backend.has_gemini_key && (
        <ConcentricCard level="inner" accent="amber" padding="sm">
          <div className="flex flex-wrap items-center justify-between gap-3 text-[12.5px]">
            <div className="flex items-center gap-2 text-[var(--status-amber-ink)]">
              <Cloud className="w-4 h-4 shrink-0" />
              <span>
                {isZh
                  ? '当前为 Gemini 云端引擎，但尚未配置 API Key，无法加载云端声优列表。'
                  : 'Gemini Cloud is active without an API Key. Configure your key in Settings to load cloud voices.'}
              </span>
            </div>
            <PillButton
              variant="primary"
              size="xs"
              soundEnabled={soundEnabled}
              onClick={() => onOpenSettings('api')}
            >
              <span>{isZh ? '去设置配置 Key' : 'Configure Key'}</span>
            </PillButton>
          </div>
        </ConcentricCard>
      )}

      {/* Voice Cards Grid */}
      {visibleVoices.length === 0 ? (
        <ConcentricCard level="outer" padding="lg" className="text-center py-14">
          <div className="mx-auto flex items-center justify-center text-[var(--mod-voices)] opacity-75 mb-3">
            <AudioLines className="w-7 h-7" />
          </div>
          <p className="text-[14px] font-medium text-[var(--ink-secondary)]">
            {category === 'mine'
              ? isZh
                ? '还没有保存的个人声优'
                : 'No personal voices saved yet'
              : isZh
                ? '当前筛选条件下暂无可用声优'
                : 'No voices match the current filter'}
          </p>
          <p className="text-[12.5px] text-[var(--ink-muted)] mt-1">
            {category === 'mine'
              ? isZh
                ? `在「${txt(COPY.nav.studio, true)} → ${txt(COPY.studioModes.quick, true)}」中完成克隆或文字造音后点击保存，或对内置声优进行微调即可出现在这里。`
                : `Save cloned or designed voices in "${txt(COPY.nav.studio, false)} → ${txt(COPY.studioModes.quick, false)}", or remix any built-in voice to see it here.`
              : isZh
                ? '关闭「仅当前引擎可用」或切换声优分类即可查看全部音色。'
                : 'Disable "Current engine only" or switch category to inspect all voices.'}
          </p>
          {category === 'mine' && categoryTotalCount === 0 ? (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <PillButton
                variant="primary"
                size="sm"
                soundEnabled={soundEnabled}
                onClick={() => setState((prev) => ({ ...prev, voicesTab: 'builtin' }))}
              >
                {isZh ? '浏览内置声优库' : 'Browse Built-in Voices'}
              </PillButton>
              <PillButton
                variant="secondary"
                size="sm"
                soundEnabled={soundEnabled}
                onClick={() => {
                  playUiSound('pop', soundEnabled)
                  setImportOpen(true)
                }}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isZh ? '导入音色' : 'Import Voice'}</span>
              </PillButton>
            </div>
          ) : onlyCurrentEngine || (category === 'mine' && selectedGroup !== 'all') ? (
            <div className="mt-4">
              <PillButton
                variant="secondary"
                size="sm"
                soundEnabled={soundEnabled}
                onClick={() => {
                  setSelectedGroup('all')
                  setState((prev) => ({ ...prev, voicesCompatOnly: false }))
                }}
              >
                {isZh ? '显示全部声优' : 'Show all voices'}
              </PillButton>
            </div>
          ) : null}
        </ConcentricCard>
      ) : (
        <motion.div layout className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          <AnimatePresence mode="popLayout">
            {visibleVoices.map((voice) => {
              const compatible = isCompatible(voice.compatibility, voice.refAudio)
              const trackId = auditionLine.trim()
                ? `voice-custom-${voice.id}`
                : `voice-audition-${voice.id}`
              const isActive =
                player.track?.id === trackId ||
                player.track?.id === `voice-audition-${voice.id}` ||
                player.track?.id === `voice-custom-${voice.id}`
              const isPlaying = isActive && player.isPlaying
              const isLoadingAudio = auditioningId === voice.id
              const badge = compatBadge(voice.compatibility)
              const isEditing = editingId === voice.id

              return (
                <div key={voice.id}>
                  <ConcentricCard
                    level="inner"
                    accent={isActive ? 'amber' : 'none'}
                    padding="md"
                    className={`h-full flex flex-col justify-between gap-4 transition-colors ${
                      compatible ? '' : 'opacity-72'
                    }`}
                  >
                    <div className="space-y-3.5">
                      {/* Top Identity Row */}
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center font-mono-tabular font-semibold text-[13px] shrink-0 border transition-colors ${
                              isActive
                                ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                                : 'bg-surface-inner border-border-default text-ink-secondary'
                            }`}
                          >
                            {voice.code}
                          </div>
                          <div className="min-w-0 flex-1">
                            {isEditing ? (
                              <div className="space-y-1.5">
                                <div className="flex items-center gap-1">
                                  <input
                                    type="text"
                                    autoFocus
                                    aria-label={isZh ? '声优名称' : 'Voice name'}
                                    value={editingName}
                                    onChange={(e) => setEditingName(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') commitInlineRename(voice.id)
                                      if (e.key === 'Escape') setEditingId(null)
                                    }}
                                    className="w-full h-7 px-3 rounded-full bg-[var(--surface-recessed)] border border-amber-400/50 text-[13px] text-[var(--ink-primary)] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    aria-label={isZh ? '保存声优信息' : 'Save voice details'}
                                    onClick={() => commitInlineRename(voice.id)}
                                    className="h-7 px-3 rounded-full bg-status-emerald-bg border border-status-emerald-border text-status-emerald-ink text-[12px] font-medium cursor-pointer shrink-0"
                                  >
                                    {isZh ? '保存' : 'Save'}
                                  </button>
                                </div>
                                <div className="grid grid-cols-2 gap-1">
                                  <input
                                    type="text"
                                    aria-label={isZh ? '角色分组' : 'Character group'}
                                    value={editingGroup}
                                    onChange={(e) => setEditingGroup(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') commitInlineRename(voice.id)
                                      if (e.key === 'Escape') setEditingId(null)
                                    }}
                                    placeholder={isZh ? '角色分组(可选)' : 'Group (opt)'}
                                    className="w-full h-6.5 px-2.5 rounded-full bg-[var(--surface-recessed)] border border-[var(--border-default)] text-[12px] text-[var(--ink-secondary)] focus:outline-none"
                                  />
                                  <input
                                    type="text"
                                    aria-label={isZh ? '情绪标签' : 'Mood tag'}
                                    value={editingMood}
                                    onChange={(e) => setEditingMood(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') commitInlineRename(voice.id)
                                      if (e.key === 'Escape') setEditingId(null)
                                    }}
                                    placeholder={isZh ? '情绪标签(可选)' : 'Mood (opt)'}
                                    className="w-full h-6.5 px-2.5 rounded-full bg-[var(--surface-recessed)] border border-[var(--border-default)] text-[12px] text-[var(--ink-secondary)] focus:outline-none"
                                  />
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <h2 className="font-display text-[15px] font-semibold text-[var(--ink-primary)] truncate">
                                  {voice.name}
                                </h2>
                                {voice.canRename && (
                                  <button
                                    type="button"
                                    aria-label={isZh ? `重命名 ${voice.name}` : `Rename ${voice.name}`}
                                    onClick={() => startInlineRename(voice)}
                                    className="text-[var(--ink-muted)] hover:text-[var(--status-amber-ink)] cursor-pointer shrink-0 transition-colors"
                                    title={isZh ? '重命名' : 'Rename'}
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[12px] text-[var(--ink-muted)] font-mono-tabular">
                              <span className="truncate">{voice.lang}</span>
                              {voice.badge && (
                                <>
                                  <span>·</span>
                                  <span className="truncate">{voice.badge}</span>
                                </>
                              )}
                              {voice.group && (
                                <span className="text-ink-secondary">
                                  · {voice.group}
                                </span>
                              )}
                              {voice.moodTag && (
                                <span className="text-amber-400/85">
                                  · {voice.moodTag}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!compatible ? (() => {
                            const targetModel =
                              voice.compatibility === 'gemini'
                                ? backend.has_gemini_key
                                  ? resolveDefaultCloudTtsModel(backend)
                                  : null
                                : !voice.refAudio
                                  ? backend.breeze_ready
                                    ? 'breeze-tts-2'
                                    : isSpeechEngineReady('voxcpm2', backend)
                                      ? 'voxcpm2'
                                      : null
                                  : (['breeze-tts-2', 'voxcpm2', 'fish-s2-pro', 'indextts-2.5', 'cosyvoice3-tts'] as const).find(
                                      (m) => isSpeechEngineReady(m, backend),
                                    ) ?? null
                            if (!targetModel) {
                              return (
                                <span className="shrink-0 text-[12px] font-medium px-2 py-0.5 rounded-lg border bg-rose-500/10 border-rose-400/25 text-[var(--status-rose-ink)]">
                                  {isZh ? '需切换引擎' : 'Switch engine'}
                                </span>
                              )
                            }
                            const targetCaps = resolveSpeechCapabilities(targetModel)
                            const readableModel = isGeminiTtsModel(targetModel)
                              ? 'Gemini'
                              : targetCaps.displayNameZh
                            const labelZh = `切至 ${targetCaps.shortLabel}`
                            const labelEn = `Use ${targetCaps.shortLabel}`
                            return (
                              <button
                                type="button"
                                onClick={() => {
                                  playUiSound('switch', soundEnabled)
                                  setState((prev) => ({ ...prev, model: targetModel }))
                                  onNotify(
                                    isZh
                                      ? `已切换至 ${readableModel}，现在可以直接使用该声优`
                                      : `Switched to ${readableModel} — voice is ready`,
                                    'success',
                                  )
                                }}
                                className="shrink-0 text-[12px] font-medium px-2 py-0.5 rounded-lg border bg-amber-500/12 border-amber-400/35 text-[var(--status-amber-ink)] hover:bg-amber-500/20 transition-colors cursor-pointer"
                              >
                                {isZh ? labelZh : labelEn}
                              </button>
                            )
                          })() : voice.compatibility === 'gemini' ? (
                            <span
                              className={`shrink-0 text-[12px] font-medium px-2 py-0.5 rounded-full border ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          ) : null}

                          {(voice.kind === 'local_saved' || voice.canDelete) && (
                            <DropdownMenu sound={soundEnabled}>
                              <DropdownMenuTrigger>
                                <button
                                  type="button"
                                  aria-label={isZh ? `更多操作 ${voice.name}` : `More actions for ${voice.name}`}
                                  className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-[var(--surface-hover)] transition-colors cursor-pointer shrink-0"
                                >
                                  <MoreHorizontal className="w-4 h-4" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-44 bg-surface-card border border-border-strong">
                                {voice.kind === 'local_saved' && voice.refAudio && (
                                  <DropdownMenuItem
                                    disabled={cleaningVoiceId === voice.id}
                                    onSelect={() => void handlePrecleanSavedVoice(voice)}
                                  >
                                    <Sparkles className="w-3.5 h-3.5 mr-2 text-emerald-400" />
                                    <span>
                                      {cleaningVoiceId === voice.id
                                        ? isZh ? '清理中…' : 'Cleaning…'
                                        : isZh ? '清理参考音' : 'Pre-Clean Ref'}
                                    </span>
                                  </DropdownMenuItem>
                                )}
                                {voice.kind === 'local_saved' && (
                                  <DropdownMenuItem onSelect={() => openShareModal(voice)}>
                                    <Share2 className="w-3.5 h-3.5 mr-2 text-amber-400" />
                                    <span>{isZh ? '分享 / 导出音色包' : 'Share / Export'}</span>
                                  </DropdownMenuItem>
                                )}
                                {voice.kind === 'local_saved' && voice.canDelete && <DropdownMenuSeparator />}
                                {voice.canDelete && (
                                  <DropdownMenuItem
                                    onSelect={() => handleDeleteVoice(voice)}
                                    className="text-rose-400 focus:text-[var(--status-rose-ink)]"
                                  >
                                    <Trash2 className="w-3.5 h-3.5 mr-2" />
                                    <span>{isZh ? '删除声优' : 'Delete voice'}</span>
                                  </DropdownMenuItem>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </div>
                      </div>

                      {/* Concise 1-line Description (only when non-empty) */}
                      {voice.desc && (
                        <p className="text-[13.5px] leading-relaxed text-[var(--ink-secondary)] line-clamp-1">
                          {voice.desc}
                        </p>
                      )}

                      {/* Airy borderless mini waveform (removes nested card-in-card box noise) */}
                      <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.03] px-2.5 py-1.5 space-y-1">
                        {isLoadingAudio && (
                          <div className="flex items-center gap-1.5 text-[12px] text-[var(--status-amber-ink)]">
                            <TextShimmer className="text-[12px]">
                              {isZh ? '正在合成试听…' : 'Synthesizing audition…'}
                            </TextShimmer>
                          </div>
                        )}
                        <WaveformPlayer
                          audioUrl={
                            voice.previewAudio ? normalizeAudioUrl(voice.previewAudio) : undefined
                          }
                          duration={isActive && player.duration > 0 ? player.duration : voice.duration}
                          isActive={isActive}
                          isPlaying={isPlaying}
                          currentTime={isActive ? player.currentTime : 0}
                          onPlayPause={() => handleAudition(voice)}
                          onSeek={(t) => handleAudition(voice, t)}
                          compact
                          accent="amber"
                          soundEnabled={soundEnabled}
                        />
                      </div>
                    </div>

                    {/* Card Actions — single clean row matching built-in cards */}
                    <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-[var(--border-subtle)]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <PillButton
                          variant="secondary"
                          size="xs"
                          disabled={!compatible}
                          soundEnabled={soundEnabled}
                          onClick={() => onUseInQuickStudio(voice.id)}
                          title={
                            !compatible
                              ? isZh
                                ? '该声优与当前激活引擎不兼容，请先在设置切换引擎'
                                : 'Incompatible with current active engine'
                              : undefined
                          }
                        >
                          <Wand2 className="w-3 h-3 opacity-75" />
                          <span>{isZh ? '去配音' : 'Use'}</span>
                        </PillButton>

                        <PillButton
                          variant="ghost"
                          size="xs"
                          disabled={!compatible}
                          soundEnabled={soundEnabled}
                          onClick={() =>
                            onAddToLongform({
                              voiceId: voice.id,
                              name: voice.name,
                              lang: voice.lang,
                              refAudio: voice.refAudio,
                              refText: voice.refText,
                              previewAudio: voice.previewAudio,
                              persona: voice.persona,
                              desc: voice.desc,
                            })
                          }
                        >
                          <ListPlus className="w-3 h-3" />
                          <span>{isZh ? '+ 剧本' : '+ Script'}</span>
                        </PillButton>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {voice.canRemix && (
                          <PillButton
                            variant="ghost"
                            size="xs"
                            disabled={!compatible}
                            soundEnabled={soundEnabled}
                            onClick={() => openRemixModal(voice)}
                            title={
                              !compatible
                                ? isZh
                                  ? '请先切换到兼容该声优的引擎再微调'
                                  : 'Switch to a compatible engine to remix'
                                : undefined
                            }
                          >
                            <SlidersHorizontal className="w-3 h-3 opacity-75" />
                            <span>{isZh ? '微调' : 'Remix'}</span>
                          </PillButton>
                        )}
                      </div>
                    </div>
                  </ConcentricCard>
                </div>
              )
            })}
          </AnimatePresence>
        </motion.div>
      )}

      {/* Real Audition-First Voice Remix Modal */}
      <AnimatePresence>
        {remixSource && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
            onClick={() => { if (!remixSaving && !remixPreviewing) closeRemixModal() }}
          >
            <motion.div
              ref={remixPanelRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label={isZh ? '音色微调' : 'Voice Remix'}
              initial={{ opacity: 0, y: 20, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.97 }}
              transition={BEUI_SPRING_SHEET}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl max-h-[90vh] overflow-y-auto outline-none"
            >
              <ConcentricCard level="outer" padding="lg" className="space-y-4 border-[var(--border-default)]">
                {/* Modal Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-10 h-10 rounded-2xl flex items-center justify-center font-display font-bold text-[13px] border"
                      style={{
                        backgroundColor: `${remixSource.accentColor}1c`,
                        borderColor: `${remixSource.accentColor}48`,
                        color: remixSource.accentColor,
                      }}
                    >
                      {remixSource.code}
                    </div>
                    <div>
                      <h2 className="font-display text-[17px] font-semibold text-[var(--ink-primary)]">
                        {isZh ? '音色微调 · Remix' : 'Voice Remix'}
                      </h2>
                      <p className="text-[12px] text-[var(--ink-muted)]">
                        {isZh
                          ? `母版音色：${remixSource.name} · 真实合成 A/B 对比，满意后再保存`
                          : `Source: ${remixSource.name} · Audition real A/B synthesis before saving`}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={remixSaving || remixPreviewing}
                    onClick={closeRemixModal}
                    className="w-8 h-8 rounded-lg bg-[var(--surface-recessed)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    aria-label={txt(COPY.a11y.closeDialog, isZh)}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* New Name + Custom Note */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-[12px] font-medium text-[var(--ink-muted)]">
                      {isZh ? '新音色名称' : 'Remixed Voice Name'}
                    </label>
                    <input
                      type="text"
                      value={remixName}
                      onChange={(e) => setRemixName(e.target.value)}
                      className="w-full h-9 px-3 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)] focus:outline-none focus:border-amber-400/45"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[12px] font-medium text-[var(--ink-muted)]">
                      {isZh ? '微调补充说明（可选）' : 'Extra Direction (Optional)'}
                    </label>
                    <input
                      type="text"
                      value={remixNote}
                      onChange={(e) => {
                        setRemixNote(e.target.value)
                        markRemixDirty()
                      }}
                      placeholder={isZh ? '例如：略带气声、更贴近话筒' : 'e.g. slightly airy, close mic'}
                      className="w-full h-9 px-3 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-amber-400/45"
                    />
                  </div>
                </div>

                {/* 4 Tactile Acoustic Control Pill Groups mapped to real server.py enums */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <span className="text-[12px] text-[var(--ink-muted)] block">
                      {isZh ? '年龄感' : 'Age Shift'}
                    </span>
                    <SlidingTabs<RemixAge>
                      layoutId="remix-age"
                      size="sm"
                      value={remixAge}
                      onChange={(v) => {
                        setRemixAge(v)
                        markRemixDirty()
                      }}
                      soundEnabled={soundEnabled}
                      className="w-full justify-between"
                      options={[
                        { value: 'younger', label: isZh ? '年轻' : 'Younger' },
                        { value: 'same', label: isZh ? '原声' : 'Keep' },
                        { value: 'older', label: isZh ? '成熟' : 'Older' },
                      ]}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[12px] text-[var(--ink-muted)] block">
                      {isZh ? '温暖度' : 'Warmth'}
                    </span>
                    <SlidingTabs<RemixWarmth>
                      layoutId="remix-warmth"
                      size="sm"
                      value={remixWarmth}
                      onChange={(v) => {
                        setRemixWarmth(v)
                        markRemixDirty()
                      }}
                      soundEnabled={soundEnabled}
                      className="w-full justify-between"
                      options={[
                        { value: 'lighter', label: isZh ? '清亮' : 'Lighter' },
                        { value: 'balanced', label: isZh ? '均衡' : 'Balanced' },
                        { value: 'warmer', label: isZh ? '醇厚' : 'Warmer' },
                      ]}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[12px] text-[var(--ink-muted)] block">
                      {isZh ? '音高偏移' : 'Pitch'}
                    </span>
                    <SlidingTabs<RemixPitch>
                      layoutId="remix-pitch"
                      size="sm"
                      value={remixPitch}
                      onChange={(v) => {
                        setRemixPitch(v)
                        markRemixDirty()
                      }}
                      soundEnabled={soundEnabled}
                      className="w-full justify-between"
                      options={[
                        { value: 'deeper', label: isZh ? '更低沉' : 'Deeper' },
                        { value: 'same', label: isZh ? '原调' : 'Same' },
                        { value: 'brighter', label: isZh ? '更高亮' : 'Brighter' },
                      ]}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[12px] text-[var(--ink-muted)] block">
                      {isZh ? '语速基调' : 'Pacing'}
                    </span>
                    <SlidingTabs<RemixPace>
                      layoutId="remix-pace"
                      size="sm"
                      value={remixPace}
                      onChange={(v) => {
                        setRemixPace(v)
                        markRemixDirty()
                      }}
                      soundEnabled={soundEnabled}
                      className="w-full justify-between"
                      options={[
                        { value: 'slower', label: isZh ? '更舒缓' : 'Slower' },
                        { value: 'same', label: isZh ? '原速' : 'Same' },
                        { value: 'faster', label: isZh ? '更明快' : 'Faster' },
                      ]}
                    />
                  </div>
                </div>

                {/* Audition Text for Remix */}
                <div className="space-y-1.5">
                  <label className="text-[12px] font-medium text-[var(--ink-muted)]">
                    {isZh ? '微调试听台词' : 'Remix Audition Line'}
                  </label>
                  <input
                    type="text"
                    value={remixAuditionText}
                    onChange={(e) => setRemixAuditionText(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl bg-[var(--surface-recessed)] border border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)] focus:outline-none focus:border-amber-400/45"
                  />
                </div>

                {/* Real Audition-First A/B Compare Stage */}
                <ConcentricCard
                  level="recessed"
                  accent={remixPreviewAudio ? 'amber' : 'none'}
                  padding="md"
                  className="space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                        {isZh ? 'A/B 真实听感对比' : 'A/B Live Audition'}
                      </span>
                      {remixPreviewAudio && (
                        <span className="inline-flex items-center gap-1 text-[12px] px-2 py-0.5 rounded-lg bg-emerald-500/15 text-[var(--status-emerald-ink)] border border-emerald-400/25">
                          <Check className="w-3 h-3" />
                          {isZh ? '微调预览就绪' : 'Preview ready'}
                        </span>
                      )}
                    </div>

                    <SlidingTabs<'original' | 'remixed'>
                      layoutId="remix-ab-switch"
                      size="sm"
                      value={remixCompare}
                      onChange={(next) => {
                        if (next === 'remixed' && !remixPreviewAudio) {
                          handleAuditionRemix()
                          return
                        }
                        setRemixCompare(next)
                        if (next === 'original') {
                          handleAudition(remixSource)
                        } else if (remixPreviewAudio) {
                          onPlayTrack({
                            id: `remix-preview-${remixSource.id}`,
                            url: remixPreviewAudio.url,
                            title: `${remixName.trim() || remixSource.name} (${
                              isZh ? '微调预览' : 'Remix Preview'
                            })`,
                            subtitle: remixAuditionText.trim(),
                            duration: remixPreviewAudio.dur,
                            source: 'voice',
                            meta: 'REMIX PREVIEW',
                          })
                        }
                      }}
                      soundEnabled={soundEnabled}
                      options={[
                        { value: 'original', label: isZh ? '原音 A' : 'Original A' },
                        { value: 'remixed', label: isZh ? '微调预览 B' : 'Remixed B' },
                      ]}
                    />
                  </div>

                  <WaveformPlayer
                    audioUrl={remixActiveUrl || undefined}
                    duration={
                      remixCompare === 'remixed' && remixPreviewAudio
                        ? remixPreviewAudio.dur
                        : remixSource.duration
                    }
                    isActive={player.track?.id === remixActiveTrackId}
                    isPlaying={player.track?.id === remixActiveTrackId && player.isPlaying}
                    currentTime={player.track?.id === remixActiveTrackId ? player.currentTime : 0}
                    onPlayPause={() => {
                      if (remixCompare === 'original') {
                        handleAudition(remixSource)
                      } else if (!remixPreviewAudio) {
                        handleAuditionRemix()
                      } else if (player.track?.id === remixActiveTrackId) {
                        onTogglePlay()
                      } else {
                        onPlayTrack({
                          id: `remix-preview-${remixSource.id}`,
                          url: remixPreviewAudio.url,
                          title: `${remixName.trim() || remixSource.name} (${
                            isZh ? '微调预览' : 'Remix Preview'
                          })`,
                          subtitle: remixAuditionText.trim(),
                          duration: remixPreviewAudio.dur,
                          source: 'voice',
                        })
                      }
                    }}
                    onSeek={(t) => {
                      if (player.track?.id === remixActiveTrackId) {
                        onSeek(t)
                      } else if (remixCompare === 'original') {
                        handleAudition(remixSource, t)
                      } else if (remixPreviewAudio) {
                        onPlayTrack(
                          {
                            id: `remix-preview-${remixSource.id}`,
                            url: remixPreviewAudio.url,
                            title: `${remixName.trim() || remixSource.name} (${
                              isZh ? '微调预览' : 'Remix Preview'
                            })`,
                            subtitle: remixAuditionText.trim(),
                            duration: remixPreviewAudio.dur,
                            source: 'voice',
                          },
                          t,
                        )
                      }
                    }}
                    accent={remixCompare === 'remixed' ? 'amber' : 'emerald'}
                    soundEnabled={soundEnabled}
                  />

                  <div className="flex items-center justify-end pt-0.5">
                    <PillButton
                      variant="secondary"
                      size="xs"
                      disabled={remixPreviewing || remixSaving}
                      soundEnabled={soundEnabled}
                      onClick={handleAuditionRemix}
                    >
                      <Sparkles
                        className={`w-3.5 h-3.5 text-[var(--status-amber-ink)] ${
                          remixPreviewing ? 'animate-spin' : ''
                        }`}
                      />
                      <span>
                        {remixPreviewing
                          ? isZh
                            ? '正在合成微调预览…'
                            : 'Synthesizing preview…'
                          : isZh
                            ? '试听微调效果'
                            : 'Audition Remix'}
                      </span>
                    </PillButton>
                  </div>
                </ConcentricCard>

                {/* Modal Footer */}
                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[12px] text-[var(--ink-muted)]">
                    {remixPreviewAudio
                      ? isZh
                        ? '已听过微调预览，可直接保存为新音色'
                        : 'Preview ready — save when satisfied'
                      : isZh
                        ? '建议先点击「试听微调效果」再保存'
                        : 'Audition the remix before saving'}
                  </span>
                  <div className="flex items-center gap-2">
                    <PillButton
                      variant="ghost"
                      size="sm"
                      disabled={remixSaving}
                      soundEnabled={soundEnabled}
                      onClick={closeRemixModal}
                    >
                      {isZh ? '取消' : 'Cancel'}
                    </PillButton>
                    <PillButton
                      variant="primary"
                      size="sm"
                      disabled={remixSaving || remixPreviewing}
                      soundEnabled={soundEnabled}
                      onClick={handleSaveRemix}
                    >
                      {remixSaving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {remixSaving
                          ? isZh
                            ? '保存中…'
                            : 'Saving…'
                          : isZh
                            ? '保存为新音色'
                            : 'Save as New Voice'}
                      </span>
                    </PillButton>
                  </div>
                </div>
              </ConcentricCard>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Share Voice Modal (Short Code + Offline .sonora-voice Pack) */}
      <AnimatePresence>
        {shareTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => { if (!shareExporting) setShareTarget(null) }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
          >
            <motion.div
              ref={sharePanelRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label={isZh ? `分享「${shareTarget.name}」` : `Share "${shareTarget.name}"`}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md outline-none"
            >
              <ConcentricCard className="p-5 space-y-4 bg-surface-card border border-border-strong shadow-2xl">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-[15px] font-semibold text-ink-primary">
                      {isZh ? `分享「${shareTarget.name}」` : `Share "${shareTarget.name}"`}
                    </h3>
                    <p className="text-[12px] text-ink-muted mt-0.5">
                      {isZh
                        ? '文字分享码适合设计/参数；克隆音色推荐导出 .sonora-voice 音色包'
                        : 'Text codes share parameters; .sonora-voice packs bundle lossless audio'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={shareExporting}
                    onClick={() => setShareTarget(null)}
                    aria-label={isZh ? '关闭' : 'Close'}
                    className="w-7 h-7 rounded-full flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="text-[12px] font-medium text-ink-secondary">
                    {isZh ? '短分享码（纯文字 · 微信秒传）' : 'Share Code (Text only)'}
                  </div>
                  <textarea
                    readOnly
                    rows={3}
                    value={shareCodeText}
                    className="w-full p-2.5 rounded-xl bg-surface-inner border border-border-default font-mono-tabular text-[12px] text-ink-secondary break-all resize-none focus:outline-none"
                  />
                  <div className="flex items-center gap-2">
                    <PillButton
                      size="xs"
                      variant="secondary"
                      soundEnabled={soundEnabled}
                      onClick={() => {
                        void navigator.clipboard?.writeText(shareCodeText).catch(() => {})
                        playUiSound('success', soundEnabled)
                        onNotify(isZh ? '已复制分享码到剪贴板' : 'Copied share code', 'success')
                      }}
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{isZh ? '复制分享码' : 'Copy Code'}</span>
                    </PillButton>
                    {shareTarget.refAudio && (
                      <PillButton
                        size="xs"
                        variant="primary"
                        disabled={shareExporting}
                        soundEnabled={soundEnabled}
                        onClick={() => void handleExportVoicePack(shareTarget)}
                      >
                        {shareExporting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>{isZh ? '导出 .sonora-voice 音色包' : 'Export .sonora-voice'}</span>
                      </PillButton>
                    )}
                  </div>
                </div>
              </ConcentricCard>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Import Voice Modal */}
      <AnimatePresence>
        {importOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => { if (!importingPack) setImportOpen(false) }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
          >
            <motion.div
              ref={importPanelRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label={isZh ? '导入音色' : 'Import Voice'}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md outline-none"
            >
              <ConcentricCard className="p-5 space-y-4 bg-surface-card border border-border-strong shadow-2xl">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-[15px] font-semibold text-ink-primary">
                      {isZh ? '导入音色' : 'Import Voice'}
                    </h3>
                    <p className="text-[12px] text-ink-muted mt-0.5">
                      {isZh ? '支持 SONORA-V1 短分享码或离线 .sonora-voice 音色包' : 'Paste a SONORA-V1 code or load a .sonora-voice pack'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={importingPack}
                    onClick={() => setImportOpen(false)}
                    aria-label={isZh ? '关闭' : 'Close'}
                    className="w-7 h-7 rounded-full flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setImportTab('code')}
                    className={`h-7 px-3 rounded-full text-[12px] font-medium transition-colors cursor-pointer ${
                      importTab === 'code'
                        ? 'bg-amber-400/18 text-amber-400'
                        : 'text-ink-muted hover:text-ink-primary bg-surface-inner'
                    }`}
                  >
                    {isZh ? '分享码' : 'Share Code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportTab('pack')}
                    className={`h-7 px-3 rounded-full text-[12px] font-medium transition-colors cursor-pointer ${
                      importTab === 'pack'
                        ? 'bg-amber-400/18 text-amber-400'
                        : 'text-ink-muted hover:text-ink-primary bg-surface-inner'
                    }`}
                  >
                    {isZh ? '.sonora-voice 音色包' : '.sonora-voice Pack'}
                  </button>
                </div>

                {importTab === 'code' ? (
                  <div className="space-y-3">
                    <textarea
                      rows={4}
                      value={importCodeInput}
                      onChange={(e) => setImportCodeInput(e.target.value)}
                      placeholder={isZh ? '粘贴以 SONORA-V1. 开头的分享码…' : 'Paste SONORA-V1. share code…'}
                      className="w-full p-3 rounded-xl bg-surface-inner border border-border-default font-mono-tabular text-[12px] text-ink-primary placeholder:text-ink-muted/60 resize-none focus:outline-none focus:border-amber-400/55"
                    />
                    <div className="flex justify-end gap-2">
                      <PillButton size="sm" variant="ghost" disabled={importingPack} soundEnabled={soundEnabled} onClick={() => setImportOpen(false)}>
                        {isZh ? '取消' : 'Cancel'}
                      </PillButton>
                      <PillButton size="sm" variant="primary" soundEnabled={soundEnabled} onClick={handleImportShareCode}>
                        <Check className="w-3.5 h-3.5" />
                        <span>{isZh ? '解析并导入' : 'Import Code'}</span>
                      </PillButton>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <input
                      ref={packInputRef}
                      type="file"
                      accept=".sonora-voice,.zip"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) void handleImportVoicePackFile(f)
                        e.target.value = ''
                      }}
                    />
                    <label className="flex items-start gap-2.5 text-[12px] text-ink-secondary cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={importConsent}
                        onChange={(e) => setImportConsent(e.target.checked)}
                        className="mt-0.5 accent-amber-500"
                      />
                      <span>
                        {isZh
                          ? '我确认已获得该音色音频的合法授权，仅用于合规创作。'
                          : 'I confirm I have authorization to use this voice audio.'}
                      </span>
                    </label>
                    <div className="flex justify-end gap-2 pt-1">
                      <PillButton size="sm" variant="ghost" disabled={importingPack} soundEnabled={soundEnabled} onClick={() => setImportOpen(false)}>
                        {isZh ? '取消' : 'Cancel'}
                      </PillButton>
                      <PillButton
                        size="sm"
                        variant="primary"
                        disabled={importingPack || !importConsent}
                        soundEnabled={soundEnabled}
                        onClick={() => packInputRef.current?.click()}
                      >
                        {importingPack ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                        <span>{importingPack ? (isZh ? '校验导入中…' : 'Importing…') : isZh ? '选择音色包文件' : 'Choose Pack File'}</span>
                      </PillButton>
                    </div>
                  </div>
                )}
              </ConcentricCard>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      </div>
    </div>
  )
}
