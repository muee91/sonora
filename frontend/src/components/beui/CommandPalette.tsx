import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeftRight,
  AudioLines,
  BookOpenText,
  CornerDownLeft,
  Download,
  FolderOpen,
  Globe,
  KeyRound,
  Mic2,
  Monitor,
  Moon,
  Music2,
  PenLine,
  RefreshCw,
  Search,
  Settings2,
  Smartphone,
  Sparkles,
  Sun,
  Users,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react'
import { COPY, txt } from '../../lib/copy'
import { useFocusTrap } from '../../lib/hooks/use-focus-trap'
import type {
  CastingPreset,
  CloudVoice,
  LocalVoice,
  Locale,
  SettingsFocusTarget,
  SongSubMode,
  StarterRecipe,
  StudioSubMode,
  ThemeMode,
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
  onNavigate: (tab: WorkspaceTab, studioMode?: StudioSubMode, songSubMode?: SongSubMode) => void
  onOpenSettings?: (target?: SettingsFocusTarget) => void
  onSelectVoice: (voiceId: string) => void
  onApplyRecipe: (recipe: StarterRecipe) => void
  onToggleLocale: () => void
  onToggleSound: () => void
  onSelectTheme?: (theme: ThemeMode) => void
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
  onOpenSettings,
  onSelectVoice,
  onApplyRecipe,
  onToggleLocale,
  onToggleSound,
  onSelectTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const isZh = locale === 'zh'
  useFocusTrap(open, panelRef, { onEscape: onClose })

  const items = useMemo<PaletteItem[]>(() => {
    const navGroup = isZh ? '工作区切换' : 'Navigation'
    const settingsGroup = isZh ? '设置与快捷直达' : 'Settings & Shortcuts'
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
      ...cloudVoices.map((cv) => {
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
        label: isZh ? '配音台 · 文字转语音' : 'Studio · Text to Speech',
        hint: isZh ? '配音台 · 选声优 / 克隆 / 造音' : 'Studio · Select / Clone / Design',
        keywords: 'studio quick dubbing tts 配音 快速 文字转语音',
        icon: <AudioLines className="w-4 h-4 text-amber-400" />,
        run: () => onNavigate('studio', 'quick'),
      },
      {
        id: 'nav-vc',
        group: navGroup,
        label: isZh ? `${txt(COPY.studioModes.vc, true)} (${txt(COPY.studioModes.vc, false)})` : txt(COPY.studioModes.vc, false),
        hint: isZh ? 'CosyVoice3 · 保留口播语气与节奏换音色' : 'CosyVoice3 · Preserve speech cadence & swap voice',
        keywords: 'vc voice swap convert cosyvoice3 口播 换声 原声 换音色 念词',
        icon: <ArrowLeftRight className="w-4 h-4 text-emerald-400" />,
        run: () => onNavigate('studio', 'vc'),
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
        id: 'nav-song',
        group: navGroup,
        label: isZh ? '歌曲工坊 · 歌词写歌' : 'Song Studio · Compose',
        hint: isZh ? 'ACE Music / ACE-Step 1.5 · 灵感写歌与改编' : 'ACE Music / ACE-Step 1.5 · Songs & remix',
        keywords: 'song lyrics music compose ace-step ace-music 歌曲 工坊 写歌 歌词 作曲 音乐',
        icon: <Music2 className="w-4 h-4 text-amber-400" />,
        run: () => onNavigate('song', undefined, 'song'),
      },
      {
        id: 'nav-cover',
        group: navGroup,
        label: isZh ? '歌曲工坊 · AI 翻唱' : 'Song Studio · AI Vocal Cover',
        hint: isZh ? 'SoulX-Singer / YingMusic-Singer+ · 保留原词翻唱与改词翻唱' : 'SoulX-Singer / YingMusic-Singer+ · Singing cover',
        keywords: 'cover svc singing vocal soulx yingmusic roformer 翻唱 唱歌 原词 改词',
        icon: <Mic2 className="w-4 h-4 text-purple-400" />,
        run: () => onNavigate('song', undefined, 'cover'),
      },
      {
        id: 'nav-lyric-fix',
        group: navGroup,
        label: isZh ? '歌曲工坊 · 改词纠音' : 'Song Studio · Fix Lyrics',
        hint: isZh ? '逐句改词 · 快速重唱或锁定原伴奏修人声' : 'Line-level lyric fix · Fast repaint or locked backing',
        keywords: 'fix lyrics song repaint 改词 纠音 改错字 歌曲 伴奏',
        icon: <PenLine className="w-4 h-4 text-amber-400" />,
        run: () => onNavigate('song', undefined, 'lyric_fix'),
      },
      {
        id: 'nav-sfx',
        group: navGroup,
        label: isZh ? '音效与配乐' : 'SFX & BGM',
        hint: isZh ? 'Stable Audio 3 · 拟音 / 配乐 / 无缝乐器 Loop' : 'Stable Audio 3 · SFX / BGM / Seamless Loop',
        keywords: 'sfx foley music bgm loop sound effects 音效 配乐 工坊',
        icon: <Sparkles className="w-4 h-4 text-emerald-400" />,
        run: () => onNavigate('sfx'),
      },
      {
        id: 'nav-adr',
        group: navGroup,
        label: isZh ? '配音台 · 录音改词 (ADR)' : 'Studio · ADR Patching',
        hint: isZh ? '自动逐句对齐 · 无缝局部补录' : 'Auto sentence alignment · Seamless punch-in',
        keywords: 'adr patch qwen3 asr 录音 改词 补录',
        icon: <PenLine className="w-4 h-4 text-sky-400" />,
        run: () => onNavigate('studio', 'adr'),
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
        hint: isZh ? '切换 Breeze-TTS-2 / CosyVoice3 / Gemini 3.8 Flash' : 'Switch Breeze-TTS-2 / CosyVoice3 / Gemini 3.8 Flash',
        keywords: 'settings engine breeze cosyvoice3 gemini 设置 引擎',
        icon: <Settings2 className="w-4 h-4 text-[#a1a7b5]" />,
        run: () => onNavigate('settings'),
      },
      {
        id: 'settings-remote',
        group: settingsGroup,
        label: isZh ? '局域网手机访问 · 扫码配对' : 'LAN Mobile Access · QR Pairing',
        hint: isZh ? '引擎与设置 → 偏好 · 手机扫码播歌与快捷创作' : 'Settings → Preferences · Phone QR pairing',
        keywords: 'remote mobile phone qr lan wifi scan pairing 手机 扫码 局域网 配对 手机访问 远程',
        icon: <Smartphone className="w-4 h-4 text-amber-400" />,
        run: () => (onOpenSettings ? onOpenSettings('remote') : onNavigate('settings')),
      },
      {
        id: 'settings-api',
        group: settingsGroup,
        label: isZh ? '配置 Gemini API Key' : 'Configure Gemini API Key',
        hint: isZh ? '引擎与设置 → 引擎与模型 · 云端语音密钥' : 'Settings → Engines & Models · Cloud TTS key',
        keywords: 'api key gemini cloud token 密钥 云端 配置',
        icon: <KeyRound className="w-4 h-4 text-sky-400" />,
        run: () => (onOpenSettings ? onOpenSettings('api') : onNavigate('settings')),
      },
      {
        id: 'settings-llm',
        group: settingsGroup,
        label: isZh ? '配置 AI 写词与大模型 (Qwen / DeepSeek / Ollama)' : 'Configure AI Lyrics & LLM (Qwen / DeepSeek / Ollama)',
        hint: isZh ? '引擎与设置 → 引擎与模型 · 离线写词或第三方接口' : 'Settings → Engines & Models · Offline LLM or API',
        keywords: 'llm qwen deepseek ollama openai api key 写词 大模型 导演',
        icon: <Sparkles className="w-4 h-4 text-amber-300" />,
        run: () => (onOpenSettings ? onOpenSettings('llm') : onNavigate('settings')),
      },
      {
        id: 'settings-storage',
        group: settingsGroup,
        label: isZh ? '存储路径与默认导出目录' : 'Storage Paths & Export Folder',
        hint: isZh ? '引擎与设置 → 偏好 · 模型目录 / 导出目录 / 自动保存' : 'Settings → Preferences · Models / Exports folder',
        keywords: 'storage folder path export directory dir 存储 目录 路径 导出 文件夹 模型目录',
        icon: <FolderOpen className="w-4 h-4 text-emerald-400" />,
        run: () => (onOpenSettings ? onOpenSettings('storage') : onNavigate('settings')),
      },
      {
        id: 'settings-models',
        group: settingsGroup,
        label: isZh ? '模型下载与管理' : 'Download & Manage Models',
        hint: isZh ? '引擎与设置 → 引擎与模型 · Breeze / CosyVoice3 / 写歌 / 音效' : 'Settings → Engines & Models · Local model downloads',
        keywords: 'model download install breeze cosyvoice3 ace sfx song 模型 下载 安装 引擎',
        icon: <Download className="w-4 h-4 text-amber-400" />,
        run: () => (onOpenSettings ? onOpenSettings('engines') : onNavigate('settings')),
      },
      {
        id: 'settings-updates',
        group: settingsGroup,
        label: isZh ? '检查 Sonora 更新' : 'Check for Updates',
        hint: isZh ? '引擎与设置 → 关于 · 版本与一键更新' : 'Settings → About · Version & updates',
        keywords: 'update version upgrade about check 更新 版本 关于 升级',
        icon: <RefreshCw className="w-4 h-4 text-sky-400" />,
        run: () => (onOpenSettings ? onOpenSettings('updates') : onNavigate('settings')),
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
      ...(onSelectTheme
        ? [
            {
              id: 'pref-theme-dark',
              group: prefGroup,
              label: isZh ? '切换深色主题' : 'Switch to Dark Theme',
              hint: isZh ? 'Obsidian 暗色录音室外观' : 'Obsidian dark studio surface',
              keywords: 'theme dark night 深色 暗色 主题',
              icon: <Moon className="w-4 h-4 text-sky-400" />,
              run: () => onSelectTheme('dark'),
            },
            {
              id: 'pref-theme-light',
              group: prefGroup,
              label: isZh ? '切换浅色主题' : 'Switch to Light Theme',
              hint: isZh ? 'Warm Alabaster 浅色工作室外观' : 'Warm alabaster light studio surface',
              keywords: 'theme light day 浅色 亮色 白色 主题',
              icon: <Sun className="w-4 h-4 text-amber-400" />,
              run: () => onSelectTheme('light'),
            },
            {
              id: 'pref-theme-system',
              group: prefGroup,
              label: isZh ? '主题跟随系统' : 'Use System Theme',
              hint: isZh ? '自动随 macOS / Windows 浅深色切换' : 'Follow OS appearance automatically',
              keywords: 'theme system auto 跟随系统 自动 主题',
              icon: <Monitor className="w-4 h-4 text-emerald-400" />,
              run: () => onSelectTheme('system'),
            },
          ]
        : []),
    ]
  }, [
    isZh,
    presets,
    localVoices,
    cloudVoices,
    recipes,
    soundEnabled,
    onNavigate,
    onOpenSettings,
    onApplyRecipe,
    onSelectVoice,
    onToggleLocale,
    onToggleSound,
    onSelectTheme,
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

  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const keyboardNavRef = useRef(false)
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '')
  const modKey = isMac ? '⌘' : 'Ctrl+'

  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement as HTMLElement | null
      setQuery('')
      setActiveIndex(0)
      const t = window.setTimeout(() => inputRef.current?.focus(), 10)
      return () => window.clearTimeout(t)
    } else if (previousFocusRef.current) {
      previousFocusRef.current.focus?.()
      previousFocusRef.current = null
    }
  }, [open])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (!open) return
    itemRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'Escape') {
        // Handled by useFocusTrap's layer-aware Escape handler; prevent default only
        return
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        keyboardNavRef.current = true
        setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        keyboardNavRef.current = true
        setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
      } else if (e.key === 'Enter' && !e.isComposing) {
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
          className="fixed inset-0 z-[75] bg-black/65 backdrop-blur-md flex items-start justify-center pt-[12vh] px-4"
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={isZh ? '快速跳转命令面板' : 'Command Palette'}
            initial={{ opacity: 0, y: -14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.97 }}
            transition={BEUI_SPRING_SNAPPY}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[580px] rounded-3xl bg-[#11141c]/98 border border-white/[0.11] shadow-[0_36px_90px_-16px_rgba(0,0,0,0.92),inset_0_1px_0_0_rgba(255,255,255,0.08)] overflow-hidden"
          >
            <div className="flex items-center gap-3 px-5 h-14 border-b border-border-subtle">
              <Search className="w-4 h-4 text-amber-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded={open}
                aria-controls="beui-command-listbox"
                aria-activedescendant={filtered[activeIndex] ? `cmd-opt-${filtered[activeIndex].id}` : undefined}
                aria-label={isZh ? '命令面板搜索' : 'Command palette search'}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  isZh
                    ? '搜索页面、声优、灵感配方或偏好设置…'
                    : 'Jump to tabs, voices, recipes, or preferences…'
                }
                className="flex-1 bg-transparent text-[14px] text-ink-primary placeholder:text-ink-muted focus:outline-none"
              />
              <kbd className="font-mono-tabular text-[11px] px-2 py-0.5 rounded-full bg-surface-hover border border-border-subtle text-ink-secondary">
                ESC
              </kbd>
            </div>

            <div
              id="beui-command-listbox"
              role="listbox"
              onMouseMove={() => {
                keyboardNavRef.current = false
              }}
              className="max-h-[54vh] overflow-y-auto subtle-scroll p-2.5"
            >
              {groups.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-ink-muted">
                  {isZh ? '未找到匹配命令' : 'No matching commands'}
                </div>
              ) : (
                groups.map(([groupName, entries]) => (
                  <div key={groupName} className="mb-2.5 last:mb-0">
                    <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                      {groupName}
                    </div>
                    <div className="space-y-0.5">
                      {entries.map(({ item, flatIndex }) => {
                        const active = flatIndex === activeIndex
                        return (
                          <button
                            key={item.id}
                            id={`cmd-opt-${item.id}`}
                            ref={(el) => {
                              itemRefs.current[flatIndex] = el
                            }}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onMouseEnter={() => {
                              if (!keyboardNavRef.current) setActiveIndex(flatIndex)
                            }}
                            onClick={() => {
                              playUiSound('switch', soundEnabled)
                              item.run()
                              onClose()
                            }}
                            className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
                              active
                                ? 'bg-surface-hover text-ink-primary'
                                : 'text-ink-secondary hover:bg-surface-hover/60'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-8 h-8 rounded-full bg-surface-recessed border border-border-subtle flex items-center justify-center shrink-0">
                                {item.icon}
                              </span>
                              <div className="min-w-0">
                                <div className="text-[13px] font-medium truncate">{item.label}</div>
                                <div className="text-[11.5px] text-ink-muted truncate">{item.hint}</div>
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

            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-t border-border-subtle bg-surface-recessed/70 text-[11px] text-ink-muted">
              <span>
                {isZh
                  ? `${modKey}1-5 切主导航 · ${modKey}6 录音改词 · Space 播放 · ←/→ 快退进`
                  : `${modKey}1-5 Tabs · ${modKey}6 ADR · Space Play · ←/→ Seek`}
              </span>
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
