import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  ChevronDown,
  Dices,
  Download,
  Languages,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Waves,
} from 'lucide-react'
import {
  BEUI_SPRING_GENTLE,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  WaveformPlayer,
  playUiSound,
} from '../components/beui'
import { apiPost, downloadAudioFile } from '../lib/api'
import { normalizeAudioUrl } from '../lib/audio'
import type { AudioTrack, SfxHistoryItem, SfxViewProps } from '../types'

interface FoleyPreset {
  id: string
  labelZh: string
  labelEn: string
  promptZh: string
  promptEn: string
  duration: number
}

interface StarterScene {
  id: string
  titleZh: string
  titleEn: string
  tagZh: string
  tagEn: string
  promptZh: string
  promptEn: string
  duration: number
  steps: number
  cfgScale: number
}

const FOLEY_PRESETS: FoleyPreset[] = [
  {
    id: 'rain',
    labelZh: '雨夜窗檐',
    labelEn: 'Rainy Window',
    promptZh: '雨夜木质窗檐滴落声，远处低沉雷声缓缓滚过，室内安静柔和空间感',
    promptEn: 'Raindrops tapping a wooden window ledge at night, distant soft rolling thunder, warm room air',
    duration: 8,
  },
  {
    id: 'keyboard',
    labelZh: '老式机械键盘',
    labelEn: 'Mechanical Keys',
    promptZh: '复古机械键盘清脆段落轴连续敲击声，夹杂偶尔的回车键回弹声，近场干声',
    promptEn: 'Crisp tactile vintage mechanical keyboard typing, close-mic dry foley with decisive Enter key snaps',
    duration: 5,
  },
  {
    id: 'neon',
    labelZh: '赛博霓虹电流',
    labelEn: 'Cyber Neon Hum',
    promptZh: '潮湿赛博街巷霓虹灯管轻微电流嗡鸣与火花闪烁声，低频立体声铺底',
    promptEn: 'Buzzing neon sign tube electrical hum in a rain-slick cyber alley, subtle high-voltage crackle',
    duration: 6,
  },
  {
    id: 'forest',
    labelZh: '森林晨风',
    labelEn: 'Forest Breeze',
    promptZh: '清晨松林微风穿过树梢沙沙作响，远处隐约清脆鸟鸣，开阔立体声自然声场',
    promptEn: 'Gentle morning breeze rustling through tall pine needles, distant crisp birdsong, wide stereo field',
    duration: 10,
  },
  {
    id: 'sonar',
    labelZh: '深海声纳回响',
    labelEn: 'Abyssal Sonar',
    promptZh: '深海潜艇声纳脉冲金属回响，伴随深水低频压力涌动与微弱舱壁嗡鸣',
    promptEn: 'Deep submarine sonar ping echoing across abyssal water with low metallic hull resonance',
    duration: 6,
  },
  {
    id: 'projector',
    labelZh: '35mm 胶片机',
    labelEn: '35mm Projector',
    promptZh: '老式 35 毫米胶片放映机齿轮匀速转动咔嗒声，温暖模拟底噪',
    promptEn: 'Vintage 35mm cinema film projector rhythmic mechanical clicking and warm analog motor hum',
    duration: 6,
  },
  {
    id: 'campfire',
    labelZh: '壁炉木柴噼啪',
    labelEn: 'Crackling Fire',
    promptZh: '冬夜石砌壁炉松木燃烧噼啪爆裂声，近场细腻火星弹跳',
    promptEn: 'Warm stone hearth fireplace crackling dry pine logs with intimate ember pops',
    duration: 8,
  },
  {
    id: 'subway',
    labelZh: '地铁进站风声',
    labelEn: 'Subway Arrival',
    promptZh: '地下车站隧道风声渐强，金属轨道轰鸣与列车平稳减速制动气刹声',
    promptEn: 'Underground metro tunnel wind rush building into heavy rail rumble and pneumatic brake hiss',
    duration: 8,
  },
]

const STARTER_SCENES: StarterScene[] = [
  {
    id: 'scene-sub',
    titleZh: '深海监听站舱内压迫',
    titleEn: 'Abyssal Station Hull',
    tagZh: '悬疑 · 8s · Stereo',
    tagEn: 'Tension · 8s · Stereo',
    promptZh: '深海三千米监听站厚重钢壳轻微形变呻吟，远处间隔三秒的声纳滴答回响，极致沉浸空间感',
    promptEn: 'Deep-sea listening post steel hull creaking softly under pressure, distant 3-second sonar pings, wide spatial stereo',
    duration: 8,
    steps: 8,
    cfgScale: 1.0,
  },
  {
    id: 'scene-kyoto',
    titleZh: '京都枯山水庭院细雨',
    titleEn: 'Kyoto Garden Rain',
    tagZh: '治愈 · 10s · Ambience',
    tagEn: 'Calm · 10s · Ambience',
    promptZh: '细密春雨落在青石板与竹叶上，偶有清脆鹿威竹筒敲石声，立体声宽场环境音',
    promptEn: 'Fine spring rain over wet slate and bamboo leaves, occasional hollow shishi-odoshi bamboo knock, lush stereo ambience',
    duration: 10,
    steps: 8,
    cfgScale: 1.0,
  },
  {
    id: 'scene-vinyl',
    titleZh: '黑胶落针与温暖底噪',
    titleEn: 'Vinyl Needle Drop',
    tagZh: '复古 · 5s · Close-Mic',
    tagEn: 'Analog · 5s · Close-Mic',
    promptZh: '黑胶唱针轻落唱盘瞬间的闷响，紧接细腻温暖的模拟炒豆声与安静房间空气感',
    promptEn: 'Tactile vinyl stylus needle drop thump followed by warm analog surface crackle and intimate room tone',
    duration: 5,
    steps: 8,
    cfgScale: 1.0,
  },
]

export function SfxView({
  locale,
  state,
  setState,
  backend,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify,
  onOpenSettings,
}: SfxViewProps) {
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const sfxCfg = state.sfx
  const sfxTakes = state.sfxHistory

  const [prompt, setPrompt] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)

  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      if (timerRef.current) window.clearInterval(timerRef.current)
    }
  }, [])

  const updateSfx = (patch: Partial<typeof sfxCfg>) => {
    setState((prev) => ({
      ...prev,
      sfx: { ...prev.sfx, ...patch },
    }))
  }

  const buildSfxTrack = (take: SfxHistoryItem): AudioTrack => ({
    id: `sfx-track-${take.id}`,
    url: normalizeAudioUrl(take.audioUrl),
    title: take.prompt.length > 34 ? `${take.prompt.slice(0, 34)}…` : take.prompt,
    subtitle: `${(take.sampleRate / 1000).toFixed(1)} kHz Stereo · Steps ${take.steps} · CFG ${take.cfgScale.toFixed(1)}`,
    duration: take.duration,
    source: 'sfx',
    meta: take.seed != null ? `Seed ${take.seed}` : undefined,
  })

  const handlePlayTake = (take: SfxHistoryItem, seekTime?: number) => {
    const trackId = `sfx-track-${take.id}`
    if (player.track?.id === trackId && seekTime === undefined) {
      onTogglePlay()
      return
    }
    if (player.track?.id === trackId && seekTime !== undefined) {
      onSeek(seekTime)
      return
    }
    onPlayTrack(buildSfxTrack(take), seekTime)
  }

  const handleCancel = () => {
    abortRef.current?.abort()
    abortRef.current = null
    if (timerRef.current) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    setIsGenerating(false)
    setElapsedSec(0)
    playUiSound('tap', soundEnabled)
    onNotify(isZh ? '已取消音效生成' : 'Cancelled SFX generation')
  }

  const handleGenerate = async (override?: {
    prompt: string
    duration: number
    steps?: number
    cfgScale?: number
  }) => {
    const activePrompt = (override?.prompt ?? prompt).trim()
    const activeDuration = override?.duration ?? sfxCfg.duration
    const activeSteps = override?.steps ?? sfxCfg.steps
    const activeCfg = override?.cfgScale ?? sfxCfg.cfgScale

    if (!activePrompt) {
      onNotify(isZh ? '请先输入音效场景描述' : 'Please describe the sound effect first', 'warning')
      return
    }
    if (isGenerating) return

    playUiSound('spark', soundEnabled)
    setIsGenerating(true)
    setElapsedSec(0)
    const startedAt = Date.now()
    timerRef.current = window.setInterval(() => {
      setElapsedSec((Date.now() - startedAt) / 1000)
    }, 100)

    const ctrl = new AbortController()
    abortRef.current = ctrl

    const parsedSeed = Number.parseInt(sfxCfg.seed.trim(), 10)
    const seedVal = Number.isFinite(parsedSeed) && parsedSeed >= 0 ? parsedSeed : null

    try {
      const res = await apiPost<{
        ok: boolean
        id: string
        audio_url: string
        duration: number
        sample_rate: number
        elapsed_sec?: number
        seed?: number
        steps: number
        cfg_scale: number
        prompt: string
        effective_prompt?: string
        negative_prompt?: string
        translated?: boolean
        translation_note?: string
      }>(
        '/api/sfx/generate',
        {
          prompt: activePrompt,
          negative_prompt: sfxCfg.negativePrompt.trim(),
          duration: activeDuration,
          steps: activeSteps,
          cfg_scale: activeCfg,
          seed: seedVal,
          auto_translate: sfxCfg.autoTranslate,
          llm: state.llm,
        },
        { signal: ctrl.signal },
      )

      const newTake: SfxHistoryItem = {
        id: res.id || `sfx_${Date.now().toString(36)}`,
        prompt: res.prompt || activePrompt,
        effectivePrompt: res.effective_prompt,
        negativePrompt: res.negative_prompt || sfxCfg.negativePrompt.trim(),
        audioUrl: normalizeAudioUrl(res.audio_url),
        duration: res.duration || activeDuration,
        sampleRate: res.sample_rate || 44100,
        steps: res.steps ?? activeSteps,
        cfgScale: res.cfg_scale ?? activeCfg,
        seed: res.seed != null ? res.seed : seedVal,
        elapsedSec: res.elapsed_sec,
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      }

      setState((prev) => ({
        ...prev,
        sfxHistory: [newTake, ...prev.sfxHistory].slice(0, 60),
      }))

      playUiSound('success', soundEnabled)
      onPlayTrack(buildSfxTrack(newTake))

      if (res.translation_note) {
        onNotify(res.translation_note, 'warning')
      } else {
        onNotify(
          isZh
            ? `音效生成完成 (${newTake.duration.toFixed(1)}s · ${(newTake.sampleRate / 1000).toFixed(1)}kHz Stereo)`
            : `SFX generated (${newTake.duration.toFixed(1)}s · Stereo)`,
          'success',
        )
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `音效生成失败：${msg}` : `SFX generation failed: ${msg}`, 'error')
    } finally {
      if (timerRef.current) {
        window.clearInterval(timerRef.current)
        timerRef.current = null
      }
      abortRef.current = null
      setIsGenerating(false)
    }
  }

  const handleReuseParams = (take: SfxHistoryItem) => {
    playUiSound('tap', soundEnabled)
    setPrompt(take.prompt)
    updateSfx({
      duration: take.duration,
      steps: take.steps,
      cfgScale: take.cfgScale,
      negativePrompt: take.negativePrompt || '',
      seed: take.seed != null ? String(take.seed) : '',
    })
    onNotify(isZh ? '已将参数与种子回填到左侧控制台' : 'Restored parameters and seed into composer')
  }

  const handleDownloadWav = async (take: SfxHistoryItem) => {
    try {
      playUiSound('tap', soundEnabled)
      const fname = `sonora_sfx_${take.seed != null ? take.seed : take.id}.wav`
      await downloadAudioFile(take.audioUrl, fname)
      onNotify(isZh ? `已保存 ${fname}` : `Downloaded ${fname}`, 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onNotify(isZh ? `下载失败：${msg}` : `Download failed: ${msg}`, 'error')
    }
  }

  const handleDeleteTake = (id: string) => {
    playUiSound('tap', soundEnabled)
    setState((prev) => ({
      ...prev,
      sfxHistory: prev.sfxHistory.filter((item) => item.id !== id),
    }))
  }

  const sfxInstalled = Boolean(backend.sfx?.ready)
  const sfxRunning = Boolean(backend.sfx?.running)

  return (
    <div className="max-w-6xl mx-auto space-y-4 pb-28">
      {/* Install Prompt Banner when Stable Audio 3 SFX is not yet installed */}
      {backend.checked && backend.ok && !sfxInstalled && (
        <ConcentricCard level="inner" accent="amber" padding="md">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
                <AlertTriangle className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-amber-100">
                  {isZh
                    ? 'Stable Audio 3 本地音效引擎尚未安装'
                    : 'Stable Audio 3 Local SFX Engine Not Installed'}
                </div>
                <p className="text-[12px] text-amber-200/75 mt-0.5">
                  {isZh
                    ? '前往「引擎与设置」一键下载 Stable Audio 3 权重后，即可完全离线生成 44.1kHz 立体声音效。'
                    : 'Install Stable Audio 3 in Settings to synthesize 44.1 kHz stereo foley locally.'}
                </p>
              </div>
            </div>
            <PillButton
              variant="primary"
              size="sm"
              soundEnabled={soundEnabled}
              onClick={() => onOpenSettings(false)}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>{isZh ? '前往设置安装' : 'Open Settings'}</span>
            </PillButton>
          </div>
        </ConcentricCard>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column — Concentric Foley Composer */}
        <div className="lg:col-span-5 space-y-4">
          <ConcentricCard level="outer" padding="lg" className="space-y-5">
            {/* Top Model Status Row */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-amber-500/14 border border-amber-400/25 flex items-center justify-center text-amber-300">
                  <Waves className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                    {isZh ? '场景音效台' : 'Foley Composer'}
                  </h2>
                  <p className="font-mono-tabular text-[11px] text-[#7a8296]">
                    Stable Audio 3 · 44.1 kHz Stereo
                  </p>
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border ${
                  sfxRunning
                    ? 'bg-emerald-500/12 border-emerald-400/25 text-emerald-300'
                    : sfxInstalled
                      ? 'bg-white/[0.05] border-white/[0.1] text-[#b4bac9]'
                      : 'bg-amber-500/12 border-amber-400/30 text-amber-300'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    sfxRunning
                      ? 'bg-emerald-400'
                      : sfxInstalled
                        ? 'bg-[#8d95a7]'
                        : 'bg-amber-400'
                  }`}
                />
                {sfxRunning
                  ? isZh
                    ? '已预热就绪'
                    : 'Running'
                  : sfxInstalled
                    ? isZh
                      ? '按需启动'
                      : 'Installed'
                    : isZh
                      ? '未安装'
                      : 'Not Installed'}
              </span>
            </div>

            {/* Scene Prompt Textarea */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-medium text-[#a1a7b5]">
                  {isZh ? '画面与声场描述' : 'Acoustic Scene Prompt'}
                </label>
                <span className="font-mono-tabular text-[11px] text-[#666e82]">
                  {isZh ? '中英文均支持' : 'ZH / EN'}
                </span>
              </div>
              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    handleGenerate()
                  }
                }}
                placeholder={
                  isZh
                    ? '描述声音材质、空间混响与远近层次，例如：雨滴敲打铁皮屋檐，远处传来闷雷…'
                    : 'Describe texture, space, and distance—e.g. rain hitting a tin roof with distant thunder…'
                }
                className="w-full rounded-2xl bg-[#0b0d12]/95 border border-white/[0.08] px-4 py-3 text-[13.5px] leading-relaxed text-[#f4f5f8] placeholder:text-[#586073] focus:outline-none focus:border-amber-400/45 resize-none shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]"
              />
            </div>

            {/* Duration Pill Slider */}
            <ConcentricCard level="recessed" padding="sm" className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-[#a1a7b5]">
                  {isZh ? '目标时长' : 'Target Duration'}
                </span>
                <span className="font-mono-tabular text-[13px] font-semibold text-amber-300 px-2.5 py-0.5 rounded-full bg-amber-500/12 border border-amber-400/25">
                  {sfxCfg.duration.toFixed(1)} s
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={30}
                step={0.5}
                value={sfxCfg.duration}
                onChange={(e) => updateSfx({ duration: Number(e.target.value) })}
                className="w-full beui-slider"
                aria-label="Duration seconds"
              />
              <div className="flex items-center justify-between gap-1.5 pt-0.5">
                {[3, 5, 8, 15, 30].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => {
                      playUiSound('tick', soundEnabled)
                      updateSfx({ duration: sec })
                    }}
                    className={`flex-1 h-6 rounded-full font-mono-tabular text-[11px] border transition-colors cursor-pointer ${
                      Math.abs(sfxCfg.duration - sec) < 0.01
                        ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                        : 'bg-white/[0.03] border-white/[0.06] text-[#838b9e] hover:text-[#d5d9e3]'
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </ConcentricCard>

            {/* 8 Quick Foley Preset Pills */}
            <div className="space-y-2">
              <span className="text-[12px] font-medium text-[#8d95a7] block">
                {isZh ? '8 组高频拟音速填' : 'Quick Foley Presets'}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {FOLEY_PRESETS.map((preset) => (
                  <motion.button
                    key={preset.id}
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    transition={BEUI_SPRING_TACTILE}
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      setPrompt(isZh ? preset.promptZh : preset.promptEn)
                      updateSfx({ duration: preset.duration })
                    }}
                    className="h-7 px-3 rounded-full text-[11.5px] font-medium bg-[#161922] hover:bg-[#202534] border border-white/[0.08] hover:border-amber-400/35 text-[#c7cddb] hover:text-amber-200 transition-colors cursor-pointer"
                  >
                    {isZh ? preset.labelZh : preset.labelEn}
                  </motion.button>
                ))}
              </div>
            </div>

            {/* Collapsible Advanced Steps / CFG / Negative Prompt / Seed Disclosure */}
            <div className="rounded-2xl bg-[#0b0d12]/80 border border-white/[0.06] overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  playUiSound('switch', soundEnabled)
                  setAdvancedOpen((v) => !v)
                }}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-[12px] font-medium text-[#9aa1b2] hover:text-[#f4f5f8] cursor-pointer transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-amber-300/80" />
                  <span>{isZh ? '高级推理参数' : 'Advanced Diffusion Params'}</span>
                </span>
                <span className="inline-flex items-center gap-2 font-mono-tabular text-[11px] text-[#6d7588]">
                  <span>
                    {sfxCfg.steps} steps · CFG {sfxCfg.cfgScale.toFixed(1)}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-200 ${
                      advancedOpen ? 'rotate-180' : ''
                    }`}
                  />
                </span>
              </button>

              <AnimatePresence initial={false}>
                {advancedOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={BEUI_SPRING_GENTLE}
                    className="overflow-hidden"
                  >
                    <div className="px-3.5 pb-3.5 pt-2 space-y-3 border-t border-white/[0.06]">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="text-[#8d95a7]">{isZh ? '采样步数 (Steps)' : 'Steps'}</span>
                          <span className="font-mono-tabular text-[#d5d9e3]">{sfxCfg.steps}</span>
                        </div>
                        <input
                          type="range"
                          min={4}
                          max={32}
                          step={1}
                          value={sfxCfg.steps}
                          onChange={(e) => updateSfx({ steps: Number(e.target.value) })}
                          className="w-full beui-slider"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="text-[#8d95a7]">{isZh ? '引导强度 (CFG)' : 'CFG Scale'}</span>
                          <span className="font-mono-tabular text-[#d5d9e3]">
                            {sfxCfg.cfgScale.toFixed(1)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={7}
                          step={0.5}
                          value={sfxCfg.cfgScale}
                          onChange={(e) => updateSfx({ cfgScale: Number(e.target.value) })}
                          className="w-full beui-slider"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11.5px] text-[#8d95a7] block">
                          {isZh ? '负向提示词 (排除声素)' : 'Negative Prompt'}
                        </label>
                        <input
                          type="text"
                          value={sfxCfg.negativePrompt}
                          onChange={(e) => updateSfx({ negativePrompt: e.target.value })}
                          placeholder={isZh ? '例如：speech, music, low quality' : 'e.g. speech, music, clipping'}
                          className="w-full h-8 px-3 rounded-xl bg-[#131620] border border-white/[0.08] text-[12px] text-[#f4f5f8] placeholder:text-[#5c6477] focus:outline-none focus:border-amber-400/45"
                        />
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[11.5px] text-[#8d95a7] shrink-0">Seed</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={sfxCfg.seed}
                          onChange={(e) =>
                            updateSfx({ seed: e.target.value.replace(/[^\d]/g, '') })
                          }
                          placeholder={isZh ? '留空自动随机' : 'Random'}
                          className="flex-1 h-8 px-3 rounded-xl bg-[#131620] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#5c6477] focus:outline-none focus:border-amber-400/45"
                        />
                        <PillButton
                          variant="secondary"
                          size="xs"
                          soundEnabled={soundEnabled}
                          onClick={() =>
                            updateSfx({ seed: String(Math.floor(10000 + Math.random() * 89999)) })
                          }
                        >
                          <Dices className="w-3.5 h-3.5" />
                          <span>{isZh ? '随机' : 'Dice'}</span>
                        </PillButton>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          playUiSound('switch', soundEnabled)
                          updateSfx({ autoTranslate: !sfxCfg.autoTranslate })
                        }}
                        className="w-full flex items-center justify-between pt-1 text-[11.5px] text-[#9aa1b2] hover:text-[#f4f5f8] cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Languages className="w-3.5 h-3.5 text-amber-300" />
                          <span>
                            {isZh ? '中文描述自动译为英文提示词' : 'Auto-translate Chinese prompts'}
                          </span>
                        </span>
                        <span
                          className={`relative w-7 h-4 rounded-full flex items-center px-0.5 transition-colors ${
                            sfxCfg.autoTranslate ? 'bg-amber-400' : 'bg-white/[0.14]'
                          }`}
                        >
                          <motion.span
                            layout
                            transition={BEUI_SPRING_SNAPPY}
                            className={`w-3 h-3 rounded-full bg-[#08090d] ${
                              sfxCfg.autoTranslate ? 'ml-auto' : 'ml-0'
                            }`}
                          />
                        </span>
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Live Elapsed Timer + Generate / Cancel CTA */}
            <div className="space-y-2">
              {isGenerating && (
                <div className="flex items-center justify-between text-[11.5px] font-mono-tabular text-amber-300 px-1">
                  <span>{isZh ? '正在本地扩散渲染 44.1kHz 立体声…' : 'Diffusing 44.1kHz stereo…'}</span>
                  <span>{elapsedSec.toFixed(1)} s</span>
                </div>
              )}

              <div className="flex items-center gap-2">
                <PillButton
                  variant="primary"
                  size="lg"
                  disabled={isGenerating}
                  soundEnabled={soundEnabled}
                  onClick={() => handleGenerate()}
                  className="flex-1"
                >
                  <Sparkles className={`w-4 h-4 ${isGenerating ? 'animate-spin' : ''}`} />
                  <span>
                    {isGenerating
                      ? isZh
                        ? `生成中 ${elapsedSec.toFixed(1)}s…`
                        : `Generating ${elapsedSec.toFixed(1)}s…`
                      : isZh
                        ? '生成音效'
                        : 'Generate SFX'}
                  </span>
                  {!isGenerating && (
                    <kbd className="ml-1 font-mono-tabular text-[11px] px-1.5 py-0.5 rounded-md bg-black/20 text-[#0b0d12]/80">
                      ⌘↵
                    </kbd>
                  )}
                </PillButton>

                {isGenerating && (
                  <PillButton
                    variant="danger"
                    size="lg"
                    soundEnabled={soundEnabled}
                    onClick={handleCancel}
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>{isZh ? '取消' : 'Cancel'}</span>
                  </PillButton>
                )}
              </div>
            </div>
          </ConcentricCard>
        </div>

        {/* Right Column — Living Output Stage & 3 Starter Scenes */}
        <div className="lg:col-span-7 space-y-5">
          <ConcentricCard level="outer" padding="lg" className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                  {isZh ? '实时音效输出台' : 'Live Output Stage'}
                </h3>
                <p className="text-[12px] text-[#7a8296]">
                  {isZh
                    ? '真实 44.1kHz 立体声 WAV 波形解码，支持任意位置跳转试听与参数复用'
                    : 'Real 44.1 kHz stereo WAV playback with decoded waveforms & parameter recall'}
                </p>
              </div>
              <span className="font-mono-tabular text-[11px] px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] text-[#aeb5c5]">
                {sfxTakes.length} {isZh ? '条母带' : 'takes'}
              </span>
            </div>

            {sfxTakes.length === 0 ? (
              <ConcentricCard level="recessed" padding="lg" className="text-center py-10">
                <p className="text-[13.5px] text-[#b4bac9]">
                  {isZh ? '还没有生成的音效' : 'No SFX generated yet'}
                </p>
                <p className="text-[12px] text-[#6d7588] mt-1">
                  {isZh
                    ? '输入画面描述或点击下方灵感场景卡即可一键生成真实立体声音效'
                    : 'Enter a prompt or pick a starter scene below to synthesize real stereo audio'}
                </p>
              </ConcentricCard>
            ) : (
              <div className="space-y-3">
                <AnimatePresence initial={false}>
                  {sfxTakes.map((take) => {
                    const trackId = `sfx-track-${take.id}`
                    const isActive = player.track?.id === trackId
                    const isPlaying = isActive && player.isPlaying

                    return (
                      <motion.div
                        key={take.id}
                        layout
                        initial={{ opacity: 0, y: -10, scale: 0.985 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.96 }}
                        transition={BEUI_SPRING_TACTILE}
                      >
                        <ConcentricCard
                          level="inner"
                          accent={isActive ? 'amber' : 'none'}
                          padding="md"
                          className="space-y-3.5"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-[13.5px] leading-relaxed text-[#eef0f5] font-medium">
                                {take.prompt}
                              </p>
                              {take.effectivePrompt && take.effectivePrompt !== take.prompt && (
                                <p className="text-[11px] text-[#737c91] truncate">
                                  EN: {take.effectivePrompt}
                                </p>
                              )}
                            </div>
                            <span className="shrink-0 font-mono-tabular text-[11px] text-[#737c91]">
                              {take.createdAt}
                            </span>
                          </div>

                          {/* Real Audio Interactive Stereo Waveform */}
                          <div className="rounded-xl bg-[#0b0d12]/90 border border-white/[0.06] px-3.5 py-2.5">
                            <WaveformPlayer
                              audioUrl={normalizeAudioUrl(take.audioUrl)}
                              duration={take.duration}
                              isActive={isActive}
                              isPlaying={isPlaying}
                              currentTime={isActive ? player.currentTime : 0}
                              onPlayPause={() => handlePlayTake(take)}
                              onSeek={(t) => handlePlayTake(take, t)}
                              accent="amber"
                              soundEnabled={soundEnabled}
                            />
                          </div>

                          {/* Technical Badges + Actions */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div className="flex flex-wrap items-center gap-1.5 font-mono-tabular text-[10.5px]">
                              <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/25 text-emerald-300">
                                {(take.sampleRate / 1000).toFixed(1)} kHz · Stereo
                              </span>
                              {take.seed != null && (
                                <span className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#9aa1b2]">
                                  Seed {take.seed}
                                </span>
                              )}
                              <span className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[#8d95a7]">
                                {take.steps} steps · CFG {take.cfgScale.toFixed(1)}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <PillButton
                                variant="secondary"
                                size="xs"
                                soundEnabled={soundEnabled}
                                onClick={() => handleReuseParams(take)}
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>{isZh ? '复用参数' : 'Reuse'}</span>
                              </PillButton>
                              <PillButton
                                variant="secondary"
                                size="xs"
                                soundEnabled={soundEnabled}
                                onClick={() => handleDownloadWav(take)}
                              >
                                <Download className="w-3 h-3 text-amber-300" />
                                <span>WAV</span>
                              </PillButton>
                              <PillButton
                                variant="ghost"
                                size="xs"
                                soundEnabled={soundEnabled}
                                onClick={() => handleDeleteTake(take.id)}
                                aria-label="Delete take"
                              >
                                <Trash2 className="w-3 h-3 text-[#7f8799] hover:text-rose-300" />
                              </PillButton>
                            </div>
                          </div>
                        </ConcentricCard>
                      </motion.div>
                    )
                  })}
                </AnimatePresence>
              </div>
            )}
          </ConcentricCard>

          {/* 3 Curated 1-Click Starter Scene Cards */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[12px] font-medium text-[#8d95a7]">
                {isZh ? '精选场景灵感 · 一键生成' : 'Curated Starter Scenes · 1-Click'}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {STARTER_SCENES.map((scene) => (
                <motion.button
                  key={scene.id}
                  type="button"
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.98 }}
                  transition={BEUI_SPRING_TACTILE}
                  disabled={isGenerating}
                  onClick={() => {
                    const text = isZh ? scene.promptZh : scene.promptEn
                    setPrompt(text)
                    updateSfx({
                      duration: scene.duration,
                      steps: scene.steps,
                      cfgScale: scene.cfgScale,
                    })
                    handleGenerate({
                      prompt: text,
                      duration: scene.duration,
                      steps: scene.steps,
                      cfgScale: scene.cfgScale,
                    })
                  }}
                  className="text-left rounded-2xl bg-[#12151e]/90 hover:bg-[#181c28] border border-white/[0.07] hover:border-amber-400/35 p-4 space-y-2 transition-colors cursor-pointer group disabled:opacity-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[10.5px] px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-400/20 text-amber-300">
                      {isZh ? scene.tagZh : scene.tagEn}
                    </span>
                    <Sparkles className="w-3.5 h-3.5 text-[#666e82] group-hover:text-amber-300 transition-colors" />
                  </div>
                  <h4 className="font-display text-[13.5px] font-semibold text-[#f0f2f7]">
                    {isZh ? scene.titleZh : scene.titleEn}
                  </h4>
                  <p className="text-[11.5px] leading-relaxed text-[#7e879b] line-clamp-2">
                    {isZh ? scene.promptZh : scene.promptEn}
                  </p>
                </motion.button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
