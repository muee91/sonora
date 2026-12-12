import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines,
  BookOpenText,
  CornerDownLeft,
  Globe,
  Mic2,
  PenLine,
  Search,
  Settings2,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react'
import type {
  CastingPreset,
  CloudVoice,
  LocalVoice,
  Locale,
  StarterRecipe,
  StudioSubMode,
  WorkspaceTab,
} from '../../types'
import { BEUI_SPRING_SNAPPY } from './springs'
import { playUiSound } from './uiSound'

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  locale: Locale
  soundEnabled: boolean
  presets: CastingPreset[]
  localVoices: LocalVoice[]
  cloudVoices: CloudVoice[]
  recipes: StarterRecipe[]
  onNavigate: (tab: WorkspaceTab, studioMode?: StudioSubMode) => void
  onSelectVoice: (voiceId: string) => void
  onApplyRecipe: (recipe: StarterRecipe) => void
  onToggleLocale: () => void
  onToggleSound: () => void
}

interface PaletteItem {
  id: string
  group: string
  label: string
  hint: string
  keywords: string
  icon: React.ReactNode
  run: () => void
}

export function CommandPalette({
  open,
  onClose,
  locale,
  soundEnabled,
  presets,
  localVoices,
  cloudVoices,
  recipes,
  onNavigate,
  onSelectVoice,
  onApplyRecipe,
  onToggleLocale,
  onToggleSound,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const isZh = locale === 'zh'

  const items = useMemo<PaletteItem[]>(() => {
    const navGroup = isZh ? '工作区切换' : 'Navigation'
    const recipeGroup = isZh ? '灵感配方 · 一键载入' : 'Starter Recipes'
    const voiceGroup = isZh ? '快速切换声优' : 'Voices'
    const prefGroup = isZh ? '界面与偏好' : 'Preferences'

    const voiceEntries: PaletteItem[] = [
      ...localVoices.map((v) => ({
        id: `lv-${v.id}`,
        group: voiceGroup,
        label: v.name,
        hint: `MY VOICE · ${v.lang}`,
        keywords: `${v.name} ${v.lang} local clone`,
        icon: <Mic2 className="w-4 h-4 text-emerald-400" />,
        run: () => onSelectVoice(v.id),
      })),
      ...presets
        .filter((p) => p.isLocalPreset)
        .map((p) => ({
          id: `pv-${p.id}`,
          group: voiceGroup,
          label: isZh ? p.nameZh : p.nameEn,
          hint: `PRESET · ${p.num} · ${p.lang}`,
          keywords: `${p.nameZh} ${p.nameEn} ${p.num} preset`,
          icon: <Mic2 className="w-4 h-4 text-amber-400" />,
          run: () => onSelectVoice(p.id),
        })),
      ...cloudVoices.slice(0, 12).map((cv) => {
        const vid = cv.voice_id || cv.id
        const label = cv.display_name || cv.name || vid
        return {
          id: `cv-${vid}`,
          group: voiceGroup,
          label,
          hint: `GEMINI · ${cv.language_code || cv.language_codes?.[0] || 'multi'}`,
          keywords: `${label} ${vid} gemini cloud`,
          icon: <Mic2 className="w-4 h-4 text-sky-400" />,
          run: () => onSelectVoice(vid),
        }
      }),
    ]

    return [
      {
        id: 'nav-quick',
        group: navGroup,
        label: isZh ? '快速配音台' : 'Quick Studio',
        hint: isZh ? '配音台 · 选声优 / 克隆 / 造音' : 'Studio · Select / Clone / Design',
        keywords: 'studio quick dubbing tts 配音 快速',
        icon: <AudioLines className="w-4 h-4 text-amber-400" />,
        run: () => onNavigate('studio', 'quick'),
      },
      {
        id: 'nav-longform',
        group: navGroup,
        label: isZh ? '长篇剧本工作台' : 'Longform Script Studio',
        hint: isZh ? '多角色剧本 · AI 导演 · 母带润色' : 'Multi-role script · AI Director · Mastering',
        keywords: 'longform script director 剧本 长篇 导演',
        icon: <BookOpenText className="w-4 h-4 text-amber-300" />,
        run: () => onNavigate('studio', 'longform'),
      },
      {
        id: 'nav-sfx',
        group: navGroup,
        label: isZh ? '音效与配乐' : 'SFX & Music',
        hint: isZh ? 'Stable Audio 3 · 拟音 / 配乐 / 乐器 Loop' : 'Stable Audio 3 · SFX / Music / Loop',
        keywords: 'sfx foley music bgm loop sound effects 音效 配乐 工坊',
        icon: <Sparkles className="w-4 h-4 text-emerald-400" />,
        run: () => onNavigate('sfx'),
      },
      {
        id: 'nav-adr',
        group: navGroup,
        label: isZh ? '录音改词 (ADR)' : 'ADR Patching',
        hint: isZh ? 'Whisper 逐句对齐 · 无缝局部补录' : 'Whisper alignment · Seamless patch',
        keywords: 'adr patch whisper 录音 改词 补录',
        icon: <PenLine className="w-4 h-4 text-sky-400" />,
        run: () => onNavigate('adr'),
      },
      {
        id: 'nav-voices',
        group: navGroup,
        label: isZh ? '声优库' : 'Voice Library',
        hint: isZh ? '我的声优 · 内置预设 · Remix 微调' : 'My Voices · Presets · Remix',
        keywords: 'voices library clone remix 声优 音色',
        icon: <Users className="w-4 h-4 text-purple-400" />,
        run: () => onNavigate('voices'),
      },
      {
        id: 'nav-settings',
        group: navGroup,
        label: isZh ? '引擎与设置' : 'Engines & Settings',
        hint: isZh ? '切换 Breeze-TTS-2 / Gemini 3.8 Flash' : 'Switch Breeze-TTS-2 / Gemini 3.8 Flash',
        keywords: 'settings engine breeze gemini 设置 引擎',
        icon: <Settings2 className="w-4 h-4 text-[#a1a7b5]" />,
        run: () => onNavigate('settings'),
      },
      ...recipes.map((r) => ({
        id: `recipe-${r.id}`,
        group: recipeGroup,
        label: isZh ? r.title : r.titleEn,
        hint: isZh ? r.tag : r.tagEn,
        keywords: `${r.title} ${r.titleEn} ${r.tag} recipe 配方`,
        icon: <Wand2 className="w-4 h-4 text-amber-400" />,
        run: () => onApplyRecipe(r),
      })),
      ...voiceEntries,
      {
        id: 'pref-lang',
        group: prefGroup,
        label: isZh ? '切换界面语言 → English' : 'Switch Language → 简体中文',
        hint: isZh ? '双语即时切换' : 'Instant ZH / EN switch',
        keywords: 'language locale zh en 语言 中文 english',
        icon: <Globe className="w-4 h-4 text-sky-400" />,
        run: onToggleLocale,
      },
      {
        id: 'pref-sound',
        group: prefGroup,
        label: isZh
          ? soundEnabled
            ? '关闭界面微音效'
            : '开启界面微音效'
          : soundEnabled
            ? 'Mute UI Micro-Sounds'
            : 'Enable UI Micro-Sounds',
        hint: 'Web Audio API',
        keywords: 'sound audio mute click 音效 声音',
        icon: soundEnabled ? (
          <Volume2 className="w-4 h-4 text-amber-400" />
        ) : (
          <VolumeX className="w-4 h-4 text-[#7c8497]" />
        ),
        run: onToggleSound,
      },
    ]
  }, [
    isZh,
    presets,
    localVoices,
    cloudVoices,
    recipes,
    soundEnabled,
    onNavigate,
    onApplyRecipe,
    onSelectVoice,
    onToggleLocale,
    onToggleSound,
  ])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.hint.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    )
  }, [items, query])

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIndex(0)
      setTimeout(() => inputRef.current?.focus(), 10)
    }
  }, [open])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
      } else if (e.key === 'Enter') {
        e.preventDefault()
        const target = filtered[activeIndex]
        if (target) {
          playUiSound('switch', soundEnabled)
          target.run()
          onClose()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, filtered, activeIndex, onClose, soundEnabled])

  const groups = useMemo(() => {
    const map = new Map<string, { item: PaletteItem; flatIndex: number }[]>()
    filtered.forEach((item, flatIndex) => {
      const arr = map.get(item.group) ?? []
      arr.push({ item, flatIndex })
      map.set(item.group, arr)
    })
    return Array.from(map.entries())
  }, [filtered])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-md flex items-start justify-center pt-[12vh] px-4"
        >
          <motion.div
            initial={{ opacity: 0, y: -14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.97 }}
            transition={BEUI_SPRING_SNAPPY}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[580px] rounded-3xl bg-[#11141c]/98 border border-white/[0.11] shadow-[0_36px_90px_-16px_rgba(0,0,0,0.92),inset_0_1px_0_0_rgba(255,255,255,0.08)] overflow-hidden"
          >
            <div className="flex items-center gap-3 px-5 h-14 border-b border-white/[0.07]">
              <Search className="w-4 h-4 text-amber-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  isZh
                    ? '搜索页面、声优、灵感配方或偏好设置…'
                    : 'Jump to tabs, voices, recipes, or preferences…'
                }
                className="flex-1 bg-transparent text-[14px] text-[#f4f5f8] placeholder:text-[#687082] focus:outline-none"
              />
              <kbd className="font-mono-tabular text-[11px] px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] text-[#8d95a7]">
                ESC
              </kbd>
            </div>

            <div className="max-h-[54vh] overflow-y-auto p-2.5">
              {groups.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-[#757e92]">
                  {isZh ? '未找到匹配命令' : 'No matching commands'}
                </div>
              ) : (
                groups.map(([groupName, entries]) => (
                  <div key={groupName} className="mb-2.5 last:mb-0">
                    <div className="px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#687082]">
                      {groupName}
                    </div>
                    <div className="space-y-0.5">
                      {entries.map(({ item, flatIndex }) => {
                        const active = flatIndex === activeIndex
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onMouseEnter={() => setActiveIndex(flatIndex)}
                            onClick={() => {
                              playUiSound('switch', soundEnabled)
                              item.run()
                              onClose()
                            }}
                            className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-white/[0.08] text-[#f8f9fb]'
                                : 'text-[#bcc2d0] hover:bg-white/[0.04]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-8 h-8 rounded-full bg-[#0b0d12] border border-white/[0.07] flex items-center justify-center shrink-0">
                                {item.icon}
                              </span>
                              <div className="min-w-0">
                                <div className="text-[13px] font-medium truncate">{item.label}</div>
                                <div className="text-[11.5px] text-[#767f92] truncate">{item.hint}</div>
                              </div>
                            </div>
                            {active && <CornerDownLeft className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center justify-between px-5 py-2.5 border-t border-white/[0.06] bg-[#0b0d12]/70 text-[11px] text-[#6d7588]">
              <span>Sonora · beUI Command Palette</span>
              <div className="flex items-center gap-3 font-mono-tabular">
                <span>↑↓ {isZh ? '选择' : 'Navigate'}</span>
                <span>↵ {isZh ? '执行' : 'Run'}</span>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
