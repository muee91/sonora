import { shortcuts, ignoredKey, shortcut } from '../../lib/shortcuts'
import type { Media } from '../../lib/mediaLibrary'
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
  showHelp?: boolean
  onWelcome?: () => void
  tracks?: Map<string, Media>
  onPlayAsset?: (id:string) => void
  playback?: {playing:boolean; toggle:()=>void; previous?:()=>void; next?:()=>void}
  onClose: () => void
  locale: Locale
  soundEnabled: boolean
  presets: CastingPreset[]
  localVoices: LocalVoice[]
  cloudVoices: CloudVoice[]
  recipes: StarterRecipe[]
  onOpenLibrary?: (tab: import('../../lib/mediaLibrary').LibraryTab) => void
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
  open, showHelp, tracks, onPlayAsset, playback, onWelcome,
  onClose,
  locale,
  soundEnabled,
  presets,
  localVoices,
  cloudVoices,
  recipes,
  onOpenLibrary,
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
    if (!open) return []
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
        icon: <Mic2 className="w-4 h-4 text-ink-secondary" />,
        run: () => onSelectVoice(v.id),
      })),
      ...presets
        .filter((p) => p.isLocalPreset)
        .map((p) => ({
          id: `pv-${p.id}`,
          group: voiceGroup,
          label: isZh ? p.nameZh : p.nameEn,
          hint: `${isZh ? '预设' : 'Preset'} ${p.num} · ${p.lang}`,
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
          icon: <Mic2 className="w-4 h-4 text-ink-secondary" />,
          run: () => onSelectVoice(vid),
        }
      }),
    ]

    const tools: PaletteItem[] = []
    if (onWelcome) tools.push({
      id:'welcome', group:isZh ? '帮助' : 'Help', label:isZh ? '重新打开首次引导' : 'Open welcome guide',
      hint:isZh ? '选择创作方向、模型和保存位置' : 'Choose a workflow, models and folders',
      keywords:'开始 新手 教程 欢迎 onboarding setup help guide', icon:<BookOpenText size={16}/>, run:onWelcome,
    })
    if (playback) {
      const group = isZh ? '播放器' : 'Player'
      const add = (id:string, label:string, keywords:string, run?:()=>void) => {
        if (run) tools.push({id,group,label,hint:group,keywords,icon:<AudioLines size={16}/>,run})
      }
      add('play',playback.playing ? (isZh?'暂停播放':'Pause') : (isZh?'继续播放':'Resume'),'播放 暂停 play pause resume', playback.toggle)
      add('previous',isZh?'上一首':'Previous track','上一首 previous', playback.previous)
      add('next',isZh?'下一首':'Next track','下一首 next', playback.next)
    }
    return [
      {
        id: 'nav-studio',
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
        label: txt(COPY.studioModes.vc, isZh),
        hint: isZh ? '保留原声语气与节奏，替换为目标音色' : 'Preserve speech cadence & swap voice',
        keywords: 'vc voice swap convert cosyvoice3 口播 换声 原声 换音色 念词',
        icon: <ArrowLeftRight className="w-4 h-4 text-ink-secondary" />,
        run: () => onNavigate('studio', 'vc'),
      },
      {
        id: 'nav-longform',
        group: navGroup,
        label: isZh ? '长篇剧本工作台' : 'Longform Script Studio',
        hint: isZh ? '多角色对白 · 剧本润色 · 批量合成' : 'Multi-role script · Polishing · Batch render',
        keywords: 'longform script director 剧本 长篇 导演',
        icon: <BookOpenText className="w-4 h-4 text-[var(--status-amber-ink)]" />,
        run: () => onNavigate('studio', 'longform'),
      },
      {
        id: 'nav-song',
        group: navGroup,
        label: isZh ? '歌曲工坊 · 歌词写歌' : 'Song Studio · Compose',
        hint: isZh ? '灵感写歌、专业编曲与原曲改编' : 'Inspiration, arrangement & remix',
        keywords: 'song lyrics music compose ace-step ace-music 歌曲 工坊 写歌 歌词 作曲 音乐',
        icon: <Music2 className="w-4 h-4 text-amber-400" />,
        run: () => onNavigate('song', undefined, 'song'),
      },
      {
        id: 'nav-cover',
        group: navGroup,
        label: isZh ? '歌曲工坊 · AI 翻唱' : 'Song Studio · AI Vocal Cover',
        hint: isZh ? '保留原词或改词，用目标嗓音翻唱' : 'Keep or rewrite lyrics with another singer',
        keywords: 'cover svc singing vocal soulx yingmusic roformer 翻唱 唱歌 原词 改词',
        icon: <Mic2 className="w-4 h-4 text-ink-secondary" />,
        run: () => onNavigate('song', undefined, 'cover'),
      },
      {
        id: 'nav-lyric-fix',
        group: navGroup,
        label: isZh ? '歌曲工坊 · 改词纠音' : 'Song Studio · Fix Lyrics',
        hint: isZh ? '逐句修正歌词与发音，保留原伴奏' : 'Line-level lyric fix keeping original backing',
        keywords: 'fix lyrics song repaint 改词 纠音 改错字 歌曲 伴奏',
        icon: <PenLine className="w-4 h-4 text-amber-400" />,
        run: () => onNavigate('song', undefined, 'lyric_fix'),
      },
      {
        id: 'nav-sfx',
        group: navGroup,
        label: isZh ? '音效与配乐' : 'SFX & BGM',
        hint: isZh ? '拟音、氛围垫乐与无缝乐器循环' : 'Foley, ambience & seamless loops',
        keywords: 'sfx foley music bgm loop sound effects stable audio 音效 配乐 工坊',
        icon: <Sparkles className="w-4 h-4 text-ink-secondary" />,
        run: () => onNavigate('sfx'),
      },
      {
        id: 'nav-adr',
        group: navGroup,
        label: isZh ? '配音台 · 录音改词' : 'Studio · Audio Repair',
        hint: isZh ? '自动逐句对齐 · 无缝局部补录' : 'Auto sentence alignment · Seamless punch-in',
        keywords: 'adr patch qwen3 asr 录音 改词 补录',
        icon: <PenLine className="w-4 h-4 text-ink-secondary" />,
        run: () => onNavigate('studio', 'adr'),
      },
      ...(onOpenLibrary ? (['library', 'queue', 'tasks'] as const).map((id, i) => ({
        id: 'nav-' + id,
        group: navGroup,
        label: (isZh ? ['素材库', '播放队列', '任务中心'] : ['Library', 'Play queue', 'Tasks'])[i],
        hint: (isZh ? ['搜索作品 · 收藏', '跨工作台连播', '进度 · 任务记录'] :
          ['Search and favorites', 'Play across workspaces', 'Progress and history'])[i],
        keywords: ['library 素材 收藏', 'queue 播放 队列', 'tasks 任务 进度'][i],
        icon: <FolderOpen className="w-4 h-4 text-amber-400" />,
        run: () => onOpenLibrary(id),
      })) : []),
      {
        id: 'nav-voices',
        group: navGroup,
        label: isZh ? '声优库' : 'Voice Library',
        hint: isZh ? '我的声优 · 内置预设 · Remix 微调' : 'My Voices · Presets · Remix',
        keywords: 'voices library clone remix 声优 音色',
        icon: <Users className="w-4 h-4 text-ink-secondary" />,
        run: () => onNavigate('voices'),
      },
      {
        id: 'nav-settings',
        group: navGroup,
        label: isZh ? '引擎与设置' : 'Engines & Settings',
        hint: isZh ? '管理本地/云端引擎、偏好与存储目录' : 'Engines, preferences & storage folders',
        keywords: 'settings engine breeze cosyvoice3 gemini 设置 引擎',
        icon: <Settings2 className="w-4 h-4 text-ink-secondary" />,
        run: () => onNavigate('settings'),
      },
      ...tools,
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
        hint: isZh ? '引擎与设置 · 云端语音密钥' : 'Settings → Engines & Models · Cloud TTS key',
        keywords: 'api key gemini cloud token 密钥 云端 配置',
        icon: <KeyRound className="w-4 h-4 text-ink-secondary" />,
        run: () => (onOpenSettings ? onOpenSettings('api') : onNavigate('settings')),
      },
      {
        id: 'settings-llm',
        group: settingsGroup,
        label: isZh ? '配置 AI 写词与大模型 (Qwen / DeepSeek / Ollama)' : 'Configure AI Lyrics & LLM (Qwen / DeepSeek / Ollama)',
        hint: isZh ? '引擎与设置 · 离线写词或第三方接口' : 'Settings → Engines & Models · Offline LLM or API',
        keywords: 'llm qwen deepseek ollama openai api key 写词 大模型 导演',
        icon: <Sparkles className="w-4 h-4 text-[var(--status-amber-ink)]" />,
        run: () => (onOpenSettings ? onOpenSettings('llm') : onNavigate('settings')),
      },
      {
        id: 'settings-storage',
        group: settingsGroup,
        label: isZh ? '存储路径与默认导出目录' : 'Storage Paths & Export Folder',
        hint: isZh ? '引擎与设置 → 偏好 · 模型目录 / 导出目录 / 自动保存' : 'Settings → Preferences · Models / Exports folder',
        keywords: 'storage folder path export directory dir 存储 目录 路径 导出 文件夹 模型目录',
        icon: <FolderOpen className="w-4 h-4 text-ink-secondary" />,
        run: () => (onOpenSettings ? onOpenSettings('storage') : onNavigate('settings')),
      },
      {
        id: 'settings-models',
        group: settingsGroup,
        label: isZh ? '模型下载与管理' : 'Download & Manage Models',
        hint: isZh ? '引擎与设置 → 模型库 · 查看进度与管理本地模型' : 'Settings → Model library · Manage local downloads',
        keywords: 'model download install breeze cosyvoice3 ace sfx song 模型 下载 安装 引擎 模型库',
        icon: <Download className="w-4 h-4 text-amber-400" />,
        run: () => (onOpenSettings ? onOpenSettings('models') : onNavigate('settings')),
      },
      {
        id: 'settings-updates',
        group: settingsGroup,
        label: isZh ? '检查 Sonora 更新' : 'Check for Updates',
        hint: isZh ? '引擎与设置 → 关于 · 版本与一键更新' : 'Settings → About · Version & updates',
        keywords: 'update version upgrade about check 更新 版本 关于 升级',
        icon: <RefreshCw className="w-4 h-4 text-ink-secondary" />,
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
        icon: <Globe className="w-4 h-4 text-ink-secondary" />,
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
          <VolumeX className="w-4 h-4 text-[var(--ink-muted)]" />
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
              icon: <Moon className="w-4 h-4 text-ink-secondary" />,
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
              icon: <Monitor className="w-4 h-4 text-ink-secondary" />,
              run: () => onSelectTheme('system'),
            },
          ]
        : []),
    ]
  }, [
    open, onWelcome, playback, isZh,
    presets,
    localVoices,
    cloudVoices,
    recipes,
    soundEnabled,
    onOpenLibrary,
    onNavigate,
    onOpenSettings,
    onApplyRecipe,
    onSelectVoice,
    onToggleLocale,
    onToggleSound,
    onSelectTheme,
  ])

  const guide = ['?','？','快捷键','shortcuts'].includes(query.trim().toLowerCase())
  const matches = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!open || guide || !terms.length) return null
    return (value: string) => {
      const haystack = value.toLowerCase()
      return terms.every(term => haystack.includes(term))
    }
  }, [open, guide, query])

  // Playback callbacks can change on each tick. Only scan the library when the search changes.
  const assets = useMemo(() => {
    if (!tracks || !matches) return []
    const hits = []
    for (const [id, track] of tracks) {
      if (!track.url || !matches([track.title, track.artist, track.subtitle, ...(track.tags || [])].join(' '))) continue
      hits.push({ id, track })
      if (hits.length === 20) break
    }
    return hits
  }, [matches, tracks])

  const filtered = useMemo(() => {
    if (!open) return []
    if (guide) return items.filter(item => shortcuts[item.id]).map(item => {
      if (item.id !== 'nav-studio' && item.id !== 'nav-song') return item
      const tab = item.id === 'nav-studio' ? 'studio' : 'song'
      return { ...item, label: item.label.split(' · ')[0], run: () => onNavigate(tab),
        hint: isZh ? '返回上次使用的页面' : 'Return to the last used view' }
    })
    if (!matches) return items
    const results = items.filter(item => matches([item.label,item.hint,item.keywords,shortcuts[item.id]].join(' ')))
    if (onPlayAsset) {
      for (const { id, track } of assets) {
        results.push({
          id: 'asset-' + encodeURIComponent(id), group: isZh ? '素材试听' : 'Play assets',
          label: track.title, hint: [track.subtitle, ...(track.tags || [])].join(' · ') || (isZh ? '播放素材' : 'Play asset'),
          keywords: '', icon: <Music2 size={16} />, run: () => onPlayAsset(id),
        })
      }
    }
    return results
  }, [items, matches, guide, assets, onPlayAsset, onNavigate, isZh, open])

  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const keyboardNavRef = useRef(false)
  const modKey = shortcuts.palette.slice(0,-1)

  useEffect(() => {
    if (!open) return
    setQuery(showHelp ? '?' : '')
    setActiveIndex(0)
    keyboardNavRef.current = false
    inputRef.current?.focus()
  }, [open, showHelp])

  useEffect(() => {
    setActiveIndex(0)
    if (open && query === '?') inputRef.current?.select()
    if (open) document.getElementById('beui-command-listbox')?.scrollTo?.(0,0)
  }, [query, open, showHelp])
  useEffect(() => {
    if (activeIndex >= filtered.length) setActiveIndex(0)
  }, [activeIndex, filtered.length])

  useEffect(() => {
    if (!open) return
    itemRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (shortcut(e) === 'help') {
        e.preventDefault()
        setQuery('?')
        setActiveIndex(0)
        inputRef.current?.select()
        return
      }
      if (ignoredKey(e) || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        keyboardNavRef.current = true
        setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        keyboardNavRef.current = true
        setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
      } else if (e.key === 'Enter' && !e.repeat && e.target === inputRef.current) {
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
          className="fixed inset-0 z-[75] bg-black/55 backdrop-blur-md flex items-start justify-center pt-[11vh] px-4"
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
            className="w-full max-w-[580px] rounded-2xl bg-popover backdrop-blur-2xl border border-[var(--border-default)] shadow-[0_36px_90px_-16px_rgba(0,0,0,0.52)] overflow-hidden"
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
                    ? '搜索命令、素材、标签或声优，输入 ? 查看快捷键'
                    : 'Search commands, assets, tags or voices. Type ? for shortcuts'
                }
                className="flex-1 bg-transparent text-[14px] text-ink-primary placeholder:text-ink-muted focus:outline-none"
              />
              <kbd className="font-mono-tabular text-[12px] px-2 py-0.5 rounded-full bg-surface-hover border border-border-subtle text-ink-secondary">
                ESC
              </kbd>
            </div>

              {guide && <div className="px-6 py-2 text-xs text-ink-secondary leading-6">
                <p>{shortcuts.palette} · {isZh ? '命令面板' : 'Command palette'}　{shortcuts.help} · {isZh ? '快捷键' : 'Shortcuts'}</p>
                <p>{isZh ? '空格 播放或暂停　← → 跳转 5 秒　Shift + ← → 微调 1 秒' : 'Space Play / pause　← → Seek 5s　Shift + ← → Seek 1s'}</p>
                <p>{modKey}↵ · {isZh ? '在支持的工作台生成　Esc 关闭当前弹窗' : 'Generate in supported studios　Esc Close dialog'}</p>
              </div>}
            <div className="relative">
            <div
              id="beui-command-listbox"
              role="listbox"
              onMouseMove={() => {
                keyboardNavRef.current = false
              }}
              className="max-h-[388px] overflow-y-auto subtle-scroll p-2.5 pb-3"
            >
              {groups.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-ink-muted">
                  {isZh ? '未找到结果，输入 ? 查看快捷键' : 'No results. Type ? for shortcuts'}
                </div>
              ) : (
                groups.map(([groupName, entries]) => (
                  <div key={groupName} className="mb-2.5 last:mb-0">
                    <div className="px-3 py-1.5 text-[12px] font-semibold uppercase tracking-wider text-ink-muted">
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
                            tabIndex={-1}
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
                                <div className="text-[12px] text-ink-muted truncate">{item.hint}</div>
                              </div>
                            </div>
                            {shortcuts[item.id] && (guide || !['nav-studio', 'nav-song'].includes(item.id)) && <kbd className="ml-auto shrink-0 font-mono-tabular text-[12px] text-ink-muted">{shortcuts[item.id]}</kbd>}
                            {active && <CornerDownLeft className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-[var(--surface-card)] to-transparent"
            />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-t border-border-subtle bg-surface-recessed text-[12px] text-ink-muted">
              <span>
                {isZh
                  ? `${modKey}1-5 切主导航 · ${modKey}6 录音改词 · ${shortcuts.help} 快捷键`
                  : `${modKey}1-5 Tabs · ${modKey}6 ADR · ${shortcuts.help} Shortcuts`}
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
