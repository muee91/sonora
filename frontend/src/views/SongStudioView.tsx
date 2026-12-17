import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  Dices,
  Disc3,
  Download,
  FileMusic,
  FolderOpen,
  Loader2,
  Maximize2,
  Mic2,
  Minimize2,
  MoreHorizontal,
  Music2,
  Paintbrush,
  Pause,
  PenLine,
  Play,
  Plus,
  RefreshCw,
  Repeat2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tags,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react'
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
import { Drawer } from '@/components/motion/drawer'
import {
  MorphPopover,
  MorphPopoverContent,
  MorphPopoverTrigger,
} from '@/components/motion/popover-morph'
import { InlineSlider } from '@/components/motion/range-slider-inline'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import { StatusIcon } from '@/components/motion/status-icon'
import { Switch } from '@/components/motion/switch'
import { TextShimmer } from '@/components/motion/text-shimmer'
import {
  BEUI_SPRING_SHEET,
  BEUI_SPRING_SNAPPY,
  BEUI_SPRING_TACTILE,
  ConcentricCard,
  PillButton,
  SaveSingerVoiceModal,
  SlidingTabs,
  SongCardLyricTicker,
  SongMetaEditorDrawer,
  WaveformPlayer,
  WaveformRangeSelector,
  playUiSound,
  type SongMetaPatch,
} from '../components/beui'
import { PromptLibraryDrawer } from '../components/music/PromptLibraryDrawer'
import {
  buildPortableSongParamsJson,
  parsePortableSongParamsJson,
  type SongPromptPreset,
} from '../data/songPromptLibrary'
import { apiPost, apiPostForm, exportSongWithMetadata, revealExportedPath, safeFileStem } from '../lib/api'
import { COPY, txt } from '../lib/copy'
import { formatDesktopError } from '../lib/errors'
import { isStoredLlmKeyHostUnbound } from '../lib/llm'
import {
  deriveSongTitle,
  formatTimecode,
  normalizeAudioUrl,
  stripLyricPronunciationHints,
} from '../lib/audio'
import { CASTING_POOL, HISTORY_LIMITS, SONG_BPM_DEFAULT, SONG_BPM_MAX, SONG_BPM_MIN } from '../lib/storage'
import { useAddonTaskProgress } from '../lib/useAddonTaskProgress'
import { analyzeMissedLyrics, analyzeSongVocalGaps, pickVocalRefWindow, trimLyricsToSeam } from '../lib/song-extend'
import { modEnterShortcutLabel, revealInFolderLabel } from '../lib/platform'
import type { SharedViewProps, SongHistoryItem } from '../types'

interface MusicAgentPlan {
  ok: boolean
  action:
    | 'generate_song'
    | 'revoice_instrumental'
    | 'extract_stems'
    | 'transcribe_score'
    | 'repaint_section'
    | 'extend_song'
    | 'fix_lyric'
    | 'ai_cover'
    | 'clarify'
  target_song_id: string | null
  target_song_title: string
  params: Record<string, unknown>
  ready: boolean
  missing_model: string
  recommended_engine: string
  needs_song_upload: boolean
  summary_zh: string
  summary_en: string
  planner: 'llm' | 'rule'
}

const HEAVY_AGENT_ACTIONS = new Set(['generate_song', 'revoice_instrumental'])

const STYLE_CHIPS = [
  {
    labelZh: '流行民谣',
    labelEn: 'Acoustic Folk',
    promptZh: '温暖治愈的中文流行民谣，清澈女声，木吉他指弹与柔和弦乐铺底，人声靠前',
    promptEn: 'Warm acoustic folk ballad, clear female vocal, fingerpicked guitar and gentle strings',
  },
  {
    labelZh: '电影抒情',
    labelEn: 'Cinematic Ballad',
    promptZh: '大气深情的电影抒情曲，钢琴开场渐入宏大弦乐与鼓点，富有情感张力的男中音',
    promptEn: 'Cinematic emotional ballad, intimate piano building into lush orchestral strings and drums',
  },
  {
    labelZh: 'City Pop',
    labelEn: 'City Pop',
    promptZh: '复古都市霓虹 City Pop，轻快律动电贝斯与合成器铜管，微醺清亮女声，90年代东京夜景感',
    promptEn: 'Retro neon City Pop, groovy electric bass, shimmering synth brass, bright breezy vocals',
  },
  {
    labelZh: '国风古韵',
    labelEn: 'Guofeng',
    promptZh: '细腻典雅的中国风流行，竹笛与古筝点缀现代抒情编曲，温润婉转的中文演唱',
    promptEn: 'Poetic Chinese folk-pop, bamboo flute and guzheng over modern ballad arrangement, tender vocals',
  },
  {
    labelZh: '独立摇滚',
    labelEn: 'Indie Rock',
    promptZh: '明亮热血的独立摇滚，失真电吉他律动与干净利落的鼓组，年轻充满张力的嗓音',
    promptEn: 'Bright energetic indie rock, driving electric guitars, punchy live drums, youthful expressive vocals',
  },
]

const STRUCTURE_TAGS: { tag: string; zh: string; en: string }[] = [
  { tag: '[intro]', zh: '前奏', en: 'Intro' },
  { tag: '[verse]', zh: '主歌', en: 'Verse' },
  { tag: '[pre-chorus]', zh: '预副歌', en: 'Pre-Chorus' },
  { tag: '[chorus]', zh: '副歌', en: 'Chorus' },
  { tag: '[bridge]', zh: '桥段', en: 'Bridge' },
  { tag: '[guitar solo]', zh: '吉他独奏', en: 'Guitar Solo' },
  { tag: '[instrumental]', zh: '间奏', en: 'Instrumental' },
  { tag: '[outro]', zh: '尾声', en: 'Outro' },
  { tag: '[fade out]', zh: '渐弱', en: 'Fade Out' },
]

type SongRoute = 'text2music' | 'cover' | 'repaint' | 'extend'
type ExtendGoal = 'auto' | 'section' | 'full' | 'outro'

function formatDurationChip(sec: number, isZh: boolean): string {
  if (sec === -1) return isZh ? '自动' : 'Auto'
  if (sec >= 60 && sec % 60 === 0) return `${sec / 60}${isZh ? '分' : 'm'}`
  return `${sec}s`
}

function formatSongModelBadge(modelId: string | undefined, isZh: boolean): string {
  switch (modelId) {
    case 'imported':
      return isZh ? '已导入' : 'Imported'
    case 'heartmula':
      return 'HeartMuLa'
    case 'ace_step_xl_turbo_q8dit':
      return 'ACE-Step XL Turbo'
    case 'ace_step_xl_sft_q8dit':
      return 'ACE-Step XL SFT'
    case 'ace_step_base_q8':
      return 'ACE-Step Base'
    case 'ace_step_q8':
      return 'ACE-Step Q8'
    case 'ace_music':
      return 'ACE Music'
    case 'ace_music_q4':
      return 'ACE Music Q4'
    case 'yue2':
      return 'YuE2 3B'
    case 'mulacover':
      return 'MuLaCover'
    case 'yingmusic_singer_plus':
      return 'YingMusic+'
    default:
      return 'ACE-Step'
  }
}

function countSungLines(txt: string): number {
  return (txt || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^\[[^\]]+\]$/.test(l)).length
}
type RepaintMode = 'balanced' | 'conservative' | 'aggressive'
type ComposerMode = 'simple' | 'custom'

interface SimpleIdeaItem {
  labelZh: string
  labelEn: string
  ideaZh: string
  ideaEn: string
}

const SIMPLE_VOCAL_IDEAS: SimpleIdeaItem[] = [
  {
    labelZh: '深夜听雨民谣',
    labelEn: 'Rainy Night Folk',
    ideaZh: '深夜加班回家路上听着细雨的温柔治愈中文民谣，木吉他与轻柔女声',
    ideaEn: 'Gentle healing acoustic folk ballad walking home in midnight rain, warm female vocal',
  },
  {
    labelZh: '海边日落 City Pop',
    labelEn: 'Sunset City Pop',
    ideaZh: '夏夜海风与霓虹公路的复古日系 City Pop，轻快律动贝斯与明亮清澈唱腔',
    ideaEn: 'Retro coastal sunset City Pop with groovy electric bass and breezy shimmering vocals',
  },
  {
    labelZh: '江南烟雨国风',
    labelEn: 'Poetic Guofeng',
    ideaZh: '细雨石桥与竹笛古筝交织的唯美国风抒情曲，温润婉转的人声叙事',
    ideaEn: 'Poetic Chinese folk-pop with bamboo flute and guzheng over tender modern strings',
  },
  {
    labelZh: '热血青春摇滚',
    labelEn: 'Youth Indie Rock',
    ideaZh: '奔赴远方与突破迷雾的热血独立摇滚，失真电吉他与充满张力的副歌爆发',
    ideaEn: 'Uplifting energetic indie rock anthem with soaring electric guitars and punchy drums',
  },
  {
    labelZh: '微醺复古 R&B',
    labelEn: 'Late-Night R&B',
    ideaZh: '凌晨两点卧室台灯下的丝滑 Neo-Soul R&B，电钢琴和弦、慵懒律动与气声转音',
    ideaEn: 'Silky midnight Neo-Soul R&B with warm Rhodes chords, laid-back pocket and airy vocal runs',
  },
  {
    labelZh: '港风粤语情歌',
    labelEn: '90s Cantopop',
    ideaZh: '90 年代香港街头霓虹下的怀旧粤语抒情金曲，宽阔弦乐铺底与深情磁性男声',
    ideaEn: 'Nostalgic 90s Hong Kong Cantopop ballad with lush strings and soulful warm male vocal',
  },
  {
    labelZh: '都会爵士微醺',
    labelEn: 'Velvet Jazz Vocal',
    ideaZh: '雨夜地下爵士酒吧里的低音提琴与萨克斯，优雅松弛的女声浅吟低唱',
    ideaEn: 'Smoky basement jazz ballad with upright bass, brushed snare, sax and velvety female vocal',
  },
  {
    labelZh: '夏日汽水流行',
    labelEn: 'Fizzy Summer Pop',
    ideaZh: '阳光海滩与冰汽水气泡感的明快流行曲，清脆合成器与朗朗上口的元气合唱',
    ideaEn: 'Bright sparkling summer pop with crisp synths, bouncy claps and catchy uplifting chorus',
  },
  {
    labelZh: '公路自由民摇',
    labelEn: 'Open-Road Rock',
    ideaZh: '摇下车窗驰骋在西部旷野上的公路摇滚，原声扫弦与沙哑真诚的男声合唱',
    ideaEn: 'Driving open-road heartland rock with jangly guitars, steady kick and gritty anthemic vocal',
  },
  {
    labelZh: '情绪暗夜说唱',
    labelEn: 'Moody Melodic Rap',
    ideaZh: '都市地铁夜景里的旋律说唱，低沉 808 鼓点、稀疏钢琴采样与克制自白',
    ideaEn: 'Introspective melodic hip-hop with deep 808s, sparse piano loop and candid vocal delivery',
  },
  {
    labelZh: '咖啡馆 Bossa',
    labelEn: 'Cafe Bossa Nova',
    ideaZh: '午后转角咖啡馆的慵懒 Bossa Nova，尼龙弦吉他切分节奏与甜美轻声吟唱',
    ideaEn: 'Sunny afternoon cafe Bossa Nova with nylon-string guitar and soft smiling vocal',
  },
  {
    labelZh: '冬日壁炉情歌',
    labelEn: 'Fireside Ballad',
    ideaZh: '窗外飘雪的冬夜慢情歌，极简毛毡钢琴与大提琴轻衬，贴耳温暖的叙事唱腔',
    ideaEn: 'Intimate snowy-night ballad with soft felt piano, subtle cello and close-mic vocal',
  },
  {
    labelZh: '赛博霓虹电音',
    labelEn: 'Synthwave Pop',
    ideaZh: '霓虹高架桥夜飙的复古 Synthwave 流行，脉冲模拟贝斯、清亮女声与宽广混响',
    ideaEn: 'Driving neon Synthwave pop with pulsing analog bass, crisp arps and soaring reverb vocal',
  },
  {
    labelZh: '日系透明青春',
    labelEn: 'J-Pop Coming-of-Age',
    ideaZh: '傍晚天台风吹校服裙摆的日系清新乐队曲，明亮双吉他交织与清澈坚定女声',
    ideaEn: 'Fresh coming-of-age J-Rock pop with shimmering twin guitars and earnest bright vocal',
  },
  {
    labelZh: '山野民歌新唱',
    labelEn: 'Nu-Folk Storytelling',
    ideaZh: '融汇西南山歌旋律与现代原声编曲的新民谣，手鼓、马头琴点缀与辽阔人声',
    ideaEn: 'Modern earthy folk-pop blending mountain melodies, frame drum and wide evocative vocal',
  },
  {
    labelZh: '心碎慢板钢琴',
    labelEn: 'Heartbreak Piano',
    ideaZh: '散场后的空房间里自弹自唱的失恋钢琴曲，从低声克制慢慢推向副歌哽咽爆发',
    ideaEn: 'Raw heartbreak piano ballad building from whispered verses into an aching soaring chorus',
  },
  {
    labelZh: '复古迪斯科放克',
    labelEn: 'Nu-Disco Funk',
    ideaZh: '闪耀舞池里的现代 Nu-Disco 放克舞曲，弹性切分吉他、明亮铜管与抓耳律动男声',
    ideaEn: 'Groovy Nu-Disco funk track with slap bass, crisp wah guitar, brass stabs and joyful vocal',
  },
  {
    labelZh: '温柔梦核卧室',
    labelEn: 'Dream Pop Haze',
    ideaZh: '黄昏半梦半醒间的雾感 Dream Pop，混响吉他音墙、轻柔合成器与呢喃女声',
    ideaEn: 'Hazy twilight Dream Pop with drenched chorus guitars, warm pads and floating soft vocal',
  },
  {
    labelZh: '江湖豪气古风',
    labelEn: 'Wuxia Anthem',
    ideaZh: '快意恩仇大漠孤烟的燃系古风，厚重大鼓、琵琶轮指与苍凉豪迈的侠气歌声',
    ideaEn: 'Heroic cinematic Wuxia anthem with booming taiko, rapid pipa and commanding bold vocal',
  },
  {
    labelZh: '清晨起床轻流行',
    labelEn: 'Morning Indie Pop',
    ideaZh: '拉开窗帘迎接阳光的轻快清晨流行，尤克里里与木贝斯轻弹、温柔轻松男声',
    ideaEn: 'Warm breezy morning indie pop with ukulele, upright bass, finger snaps and easygoing vocal',
  },
]

const SIMPLE_INSTRUMENTAL_IDEAS: SimpleIdeaItem[] = [
  {
    labelZh: '雨夜独奏钢琴',
    labelEn: 'Rainy Solo Piano',
    ideaZh: '安静绵长的大钢琴独奏纯音乐，温柔克制的触键与温暖音乐厅混响',
    ideaEn: 'Quiet expressive solo grand piano instrumental with warm concert hall decay, no vocals',
  },
  {
    labelZh: '深夜 Lo-Fi 节拍',
    labelEn: 'Midnight Lo-Fi Beat',
    ideaZh: '适合学习与深夜放空的复古磁带 Lo-Fi 纯音乐，爵士电钢和弦与慵懒碎拍',
    ideaEn: 'Warm dusty Lo-Fi hip-hop instrumental with mellow Rhodes chords and vinyl crackle, no vocals',
  },
  {
    labelZh: '竹笛古筝山水',
    labelEn: 'Bamboo Flute & Guzheng',
    ideaZh: '空灵悠远的国风器乐合奏，竹笛领奏、古筝轻拨与远山般宽广的弦乐铺底',
    ideaEn: 'Serene Chinese instrumental featuring expressive bamboo flute, guzheng and airy strings, no vocals',
  },
  {
    labelZh: '电影感史诗弦乐',
    labelEn: 'Cinematic Strings',
    ideaZh: '宏大克制逐步推进的电影原声纯音乐，大提琴低音起势、圆号与全编制弦乐爆发',
    ideaEn: 'Expansive cinematic orchestral instrumental rising from solo cello into soaring strings and brass',
  },
  {
    labelZh: '午后木吉他指弹',
    labelEn: 'Acoustic Fingerstyle',
    ideaZh: '阳光洒进窗台的清澈木吉他指弹独奏，自然呼吸感与细腻泛音细节',
    ideaEn: 'Intimate acoustic fingerstyle guitar solo with crisp natural harmonics and warm room air',
  },
  {
    labelZh: '爵士三重奏夜曲',
    labelEn: 'Jazz Trio Nocturne',
    ideaZh: '微醺安静的爵士三重奏纯音乐，钢琴即兴、低音提琴行走与柔和刷鼓',
    ideaEn: 'Elegant late-night jazz trio instrumental with lyrical piano, walking upright bass and brushed drums',
  },
  {
    labelZh: '复古合成器夜航',
    labelEn: 'Analog Synthwave',
    ideaZh: '霓虹都市夜驾的复古模拟合成器纯音乐，厚实琶音律动与宽银幕氛围铺底',
    ideaEn: 'Retro analog synthwave instrumental with pulsing arpeggios, lush Juno pads and punchy drums',
  },
  {
    labelZh: '北欧极简室内乐',
    labelEn: 'Nordic Chamber',
    ideaZh: '凛冽清澈的北欧极简室内乐，毛毡钢琴循环乐句与孤寂悠长的小提琴泛音',
    ideaEn: 'Minimalist Nordic chamber instrumental with delicate felt piano ostinato and soaring solo violin',
  },
  {
    labelZh: '海边 Bossa 吉他',
    labelEn: 'Sunset Bossa Guitar',
    ideaZh: '微风拂面的日落海边 Bossa Nova 纯器乐，尼龙弦吉他与轻柔萨克斯点缀',
    ideaEn: 'Breezy coastal Bossa Nova instrumental with warm nylon guitar and subtle mellow saxophone',
  },
  {
    labelZh: '放克贝斯律动',
    labelEn: 'Funky Groove Jam',
    ideaZh: '活力十足的复古放克即兴器乐，弹性贝斯律动、切分电吉他与明亮电风琴',
    ideaEn: 'Upbeat vintage funk instrumental jam with tight slap bass, wah guitar and bright Hammond organ',
  },
  {
    labelZh: '太空漂浮氛围音',
    labelEn: 'Deep Ambient Drift',
    ideaZh: '适合深度专注的空灵环境氛围纯音乐，缓慢呼吸的合成器长音与水晶泛音',
    ideaEn: 'Spacious ambient instrumental with slowly evolving analog drones and crystalline shimmer textures',
  },
  {
    labelZh: '凯尔特竖琴晨曲',
    labelEn: 'Celtic Harp Dawn',
    ideaZh: '晨雾草原上的清新凯尔特纯器乐，竖琴分解和弦、木笛旋律与轻柔手鼓',
    ideaEn: 'Pastoral Celtic instrumental with flowing harp arpeggios, tin whistle melody and soft bodhran',
  },
]

const IDEA_BATCH_SIZE = 4

function pickIdeaBatch(pool: SimpleIdeaItem[], batchIndex: number): SimpleIdeaItem[] {
  if (pool.length <= IDEA_BATCH_SIZE) return pool
  const totalBatches = Math.ceil(pool.length / IDEA_BATCH_SIZE)
  const start = ((batchIndex % totalBatches) * IDEA_BATCH_SIZE) % pool.length
  const out: SimpleIdeaItem[] = []
  for (let i = 0; i < IDEA_BATCH_SIZE; i += 1) {
    out.push(pool[(start + i) % pool.length])
  }
  return out
}

const STYLE_TAG_GROUPS: {
  id: string
  labelZh: string
  labelEn: string
  tags: { zh: string; en: string }[]
}[] = [
  {
    id: 'genre',
    labelZh: '曲风 Genre',
    labelEn: 'Genre',
    tags: [
      { zh: '流行 Pop', en: 'Pop' },
      { zh: '民谣 Folk', en: 'Acoustic Folk' },
      { zh: 'City Pop', en: 'City Pop' },
      { zh: '国风', en: 'Chinese Guofeng' },
      { zh: '独立摇滚', en: 'Indie Rock' },
      { zh: 'R&B', en: 'R&B' },
      { zh: '爵士 Jazz', en: 'Jazz' },
      { zh: '说唱 Hip-Hop', en: 'Hip-Hop Trap' },
      { zh: '电子 EDM', en: 'EDM House' },
      { zh: 'Lo-Fi', en: 'Lo-Fi Chill' },
      { zh: 'Funk 放克', en: 'Funk Groove' },
      { zh: 'Bossa Nova', en: 'Bossa Nova' },
      { zh: 'ACG 动漫燃曲', en: 'Anime J-Rock' },
      { zh: 'Synthwave', en: 'Synthwave' },
      { zh: '电影配乐', en: 'Cinematic Score' },
    ],
  },
  {
    id: 'mood',
    labelZh: '情绪 Mood',
    labelEn: 'Mood',
    tags: [
      { zh: '温暖治愈', en: 'warm healing' },
      { zh: '深情克制', en: 'restrained emotional' },
      { zh: '热血燃感', en: 'uplifting energetic' },
      { zh: '微醺复古', en: 'nostalgic retro' },
      { zh: '史诗宏大', en: 'epic grand' },
      { zh: '深夜独白', en: 'intimate late-night' },
      { zh: '轻快浪漫', en: 'bright romantic' },
      { zh: '迷幻空灵', en: 'dreamy ethereal' },
      { zh: '忧郁雨夜', en: 'melancholic rainy' },
      { zh: '青春怀旧', en: 'youthful nostalgic' },
    ],
  },
  {
    id: 'inst',
    labelZh: '乐器 Instruments',
    labelEn: 'Instruments',
    tags: [
      { zh: '木吉他指弹', en: 'fingerpicked guitar' },
      { zh: '毛毡钢琴', en: 'felt piano' },
      { zh: '温暖电钢 Rhodes', en: 'warm Rhodes electric piano' },
      { zh: '柔和弦乐', en: 'lush strings' },
      { zh: '大提琴独奏', en: 'solo cello' },
      { zh: '电贝斯律动', en: 'groovy electric bass' },
      { zh: '竹笛古筝', en: 'bamboo flute & guzheng' },
      { zh: '琵琶二胡', en: 'pipa & erhu' },
      { zh: '失真电吉他', en: 'electric guitar' },
      { zh: '模拟合成器', en: 'analog synth' },
      { zh: '萨克斯风', en: 'smooth saxophone' },
      { zh: '808 鼓组', en: 'punchy 808 drums' },
    ],
  },
  {
    id: 'vocal',
    labelZh: '人声声线 Vocal',
    labelEn: 'Vocal',
    tags: [
      { zh: '清澈女声', en: 'clear female vocal' },
      { zh: '温润男中音', en: 'warm male baritone' },
      { zh: '温柔气声', en: 'airy breathy vocal' },
      { zh: '少年感清亮', en: 'youthful bright vocal' },
      { zh: '磁性烟嗓', en: 'raspy soulful vocal' },
      { zh: '男女对唱', en: 'male and female duet' },
      { zh: '国风戏腔', en: 'Chinese opera vocal inflection' },
      { zh: '和声合唱', en: 'layered harmonies' },
      { zh: '说唱人声', en: 'rhythmic rap vocal' },
      { zh: '灵魂乐转音', en: 'soulful melisma vocal' },
    ],
  },
  {
    id: 'production',
    labelZh: '制作质感 Production',
    labelEn: 'Production',
    tags: [
      { zh: '棚录高清干爽', en: 'crisp studio master' },
      { zh: '黑胶模拟味', en: 'warm vinyl analog' },
      { zh: 'Live 现场感', en: 'live concert ambience' },
      { zh: '极简不插电', en: 'minimalist unplugged' },
      { zh: '宽广混响空间', en: 'spacious lush reverb' },
      { zh: '复古 80s 质感', en: 'retro 80s production' },
      { zh: '磁带微颗粒', en: 'warm lo-fi tape texture' },
      { zh: '电影宽银幕动态', en: 'cinematic wide dynamics' },
    ],
  },
]

const ACE_DURATION_OPTIONS = [-1, 30, 45, 60, 120, 180, 240, 300, 360]
const ACE_MUSIC_DURATION_OPTIONS = [-1, 30, 60, 120, 180, 240, 300, 360, 600]

const TIME_SIG_OPTIONS = [
  { value: '', labelZh: '自动', labelEn: 'Auto' },
  { value: '4', labelZh: '4/4', labelEn: '4/4' },
  { value: '3', labelZh: '3/4', labelEn: '3/4' },
  { value: '6', labelZh: '6/8', labelEn: '6/8' },
  { value: '2', labelZh: '2/4', labelEn: '2/4' },
]

function formatTimeSig(ts?: string): string {
  if (!ts) return ''
  if (ts === '6') return '6/8'
  if (ts === '4' || ts === '3' || ts === '2') return `${ts}/4`
  return ts
}

/** Format song generation time with clear day label (今天/昨天/MM-DD + HH:MM) so newest-first order is unmistakable. */
function formatSongTimestamp(item: SongHistoryItem, isZh: boolean): string {
  const m = /^(?:song[-_]|song_fix_|imp[-_])(\d{12,})$/.exec(item.id || '')
  if (m) {
    const ms = Number(m[1])
    if (Number.isFinite(ms) && ms > 1_000_000_000_000) {
      const d = new Date(ms)
      const now = new Date()
      const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
      const itemDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
      const diffDays = Math.round((todayStart - itemDayStart) / 86_400_000)
      if (diffDays === 0) return isZh ? `今天 ${hm}` : `Today ${hm}`
      if (diffDays === 1) return isZh ? `昨天 ${hm}` : `Yest ${hm}`
      const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      return `${md} ${hm}`
    }
  }
  return item.createdAt || ''
}

const KEY_OPTIONS = [
  '',
  'C major',
  'A minor',
  'G major',
  'E minor',
  'D major',
  'F major',
  'D minor',
  'Bb major',
]

const DEFAULT_LYRICS_ZH = `[verse]
晚风吹过旧街口 路灯亮起的时候
把没说完的句子 悄悄折进衣袖

[chorus]
别怕夜色太长 别怕前路微凉
每一束微弱的光 都在替我们歌唱`

const DEFAULT_LYRICS_EN = `[verse]
Evening wind along the boulevard as the amber lights come on
Every quiet story lingers right before the dawn

[chorus]
Hold on through the midnight air, let the melody carry on
Every spark inside the dark is turning into song`

const TIMBRE_SWAP_PRESETS = [
  {
    id: 'piano',
    zh: '钢琴独奏',
    en: 'Solo Piano',
    prompt: 'solo grand piano, expressive acoustic piano arrangement, warm concert hall reverb, instrumental, no vocals',
    mulaTags: 'genre:[classical]; instrument:[piano]; mood:[warm]; instrumental',
  },
  {
    id: 'violin',
    zh: '小提琴',
    en: 'Violin',
    prompt: 'solo violin with soft acoustic strings, lyrical melody, warm chamber reverb, instrumental, no vocals',
    mulaTags: 'genre:[classical]; instrument:[violin]; mood:[lyrical]; instrumental',
  },
  {
    id: 'cello',
    zh: '大提琴',
    en: 'Cello',
    prompt: 'solo cello, deep expressive legato tone, gentle piano accompaniment, warm acoustic studio, instrumental, no vocals',
    mulaTags: 'genre:[classical]; instrument:[cello]; mood:[warm]; instrumental',
  },
  {
    id: 'guzheng',
    zh: '古筝竹笛',
    en: 'Guzheng & Flute',
    prompt: 'traditional Chinese guzheng and bamboo flute, serene pentatonic melody, airy acoustic texture, instrumental, no vocals',
    mulaTags: 'genre:[chinese traditional]; instrument:[guzheng]; mood:[peaceful]; instrumental',
  },
  {
    id: 'jazz',
    zh: '爵士三重奏',
    en: 'Jazz Trio',
    prompt: 'intimate acoustic jazz trio, warm grand piano, upright bass, brushed drums, relaxed swing, instrumental, no vocals',
    mulaTags: 'genre:[jazz]; instrument:[piano]; mood:[relaxed]; instrumental',
  },
  {
    id: 'chiptune',
    zh: '8-bit 合成器',
    en: '8-bit Synth',
    prompt: 'retro 8-bit chiptune synthesizer, crisp square wave melody, nostalgic arcade arrangement, instrumental, no vocals',
    mulaTags: 'genre:[electronic]; instrument:[synthesizer]; mood:[nostalgic]; instrumental',
  },
] as const

type SongEngineId =
  | 'ace_step'
  | 'ace_step_q8'
  | 'ace_step_base_q8'
  | 'ace_step_xl_turbo_q8dit'
  | 'ace_step_xl_sft_q8dit'
  | 'ace_music'
  | 'ace_music_q4'

const ACE_STEP_ENGINE_IDS: readonly SongEngineId[] = [
  'ace_step',
  'ace_step_q8',
  'ace_step_base_q8',
  'ace_step_xl_turbo_q8dit',
  'ace_step_xl_sft_q8dit',
]
const ACE_STEP_NON_TURBO_ENGINE_IDS: readonly SongEngineId[] = [
  'ace_step_base_q8',
  'ace_step_xl_sft_q8dit',
]
const ALL_SONG_ENGINE_IDS: readonly SongEngineId[] = [
  'ace_step',
  'ace_step_q8',
  'ace_step_base_q8',
  'ace_step_xl_turbo_q8dit',
  'ace_step_xl_sft_q8dit',
  'ace_music',
  'ace_music_q4',
]
const SONG_ENGINE_FULL_LABELS: Record<SongEngineId, string> = {
  ace_step: 'ACE-Step 1.5 Turbo',
  ace_step_q8: 'ACE-Step 1.5 · Q8',
  ace_step_base_q8: 'ACE-Step 1.5 · Base Q8',
  ace_step_xl_turbo_q8dit: 'ACE-Step 1.5 · XL Turbo',
  ace_step_xl_sft_q8dit: 'ACE-Step 1.5 · XL SFT',
  ace_music: 'ACE Music V1 Flash · Q8',
  ace_music_q4: 'ACE Music V1 Flash · Q4',
}
const SONG_ENGINE_TAB_LABELS: Record<SongEngineId, string> = {
  ace_step: 'ACE-Step 1.5',
  ace_step_q8: 'ACE-Step Q8',
  ace_step_base_q8: 'Base Q8',
  ace_step_xl_turbo_q8dit: 'XL Turbo',
  ace_step_xl_sft_q8dit: 'XL SFT',
  ace_music: 'ACE Music Q8',
  ace_music_q4: 'ACE Music Q4',
}
const SONG_ENGINE_COMPACT_LABELS: Record<SongEngineId, string> = {
  ace_step: 'Turbo',
  ace_step_q8: 'Turbo Q8',
  ace_step_base_q8: 'Base Q8',
  ace_step_xl_turbo_q8dit: 'XL Turbo',
  ace_step_xl_sft_q8dit: 'XL SFT',
  ace_music: 'Music Q8',
  ace_music_q4: 'Music Q4',
}

export interface SongStudioViewProps extends SharedViewProps {
  onAlignSongLyrics?: (
    opts: {
      id: string
      url: string
      lyrics: string
      language?: string
      duration?: number
    },
    force?: boolean,
  ) => Promise<void>
  onOpenScore?: (target: {
    songId?: string
    title: string
    audioUrl?: string
    initialAbc?: string
  }) => void
  onUpdateSongMeta?: (songId: string, patch: SongMetaPatch) => void
  /** False when kept mounted via hidden while user browses another tab. */
  isActiveView?: boolean
  onGeneratingChange?: (busy: boolean) => void
  onSongCreated?: () => void
}

export function SongStudioView({
  locale,
  state,
  setState,
  backend,
  player,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onNotify,
  confirmDialog,
  onOpenSettings,
  onSendSongToCover,
  onSendSongToLyricFix,
  onOpenScore,
  onUpdateSongMeta,
  refreshHealth,
  onAlignSongLyrics,
  isActiveView = true,
  onGeneratingChange,
  onSongCreated,
  generatingCoverKeys,
  onGenerateCover,
}: SongStudioViewProps) {
  const isActiveViewRef = useRef(isActiveView)
  isActiveViewRef.current = isActiveView
  const isZh = locale === 'zh'
  const soundEnabled = state.uiSound
  const lyricsRef = useRef<HTMLTextAreaElement>(null)
  const sourceFileInputRef = useRef<HTMLInputElement>(null)
  const libraryImportInputRef = useRef<HTMLInputElement>(null)
  const [singerModalTarget, setSingerModalTarget] = useState<{
    name: string
    vocalsUrl: string
    lang?: string
    duration?: number
  } | null>(null)
  const [metaTarget, setMetaTarget] = useState<SongHistoryItem | null>(null)
  const pendingImportActionRef = useRef<'none' | 'attach' | 'revoice' | 'instrumental' | 'instrumental6' | 'score'>('none')
  const pendingRevoiceItemRef = useRef<{
    item: SongHistoryItem
    stylePrompt?: string
    targetEngine: SongEngineId
  } | null>(null)
  const pendingRouteLoadRef = useRef<{
    item: SongHistoryItem
    route: SongRoute
    targetEngine: SongEngineId
  } | null>(null)
  const pendingRevoiceAutoRunRef = useRef<{
    stylePrompt: string
    targetEngine: SongEngineId
    route: SongRoute
    instrumental: boolean
  } | null>(null)
  const loadSongForRouteRef = useRef<((item: SongHistoryItem, targetRoute: SongRoute) => void) | null>(null)
  const handleGenerateSongRef = useRef<
    ((override?: {
      title?: string
      stylePrompt?: string
      lyrics?: string
      bpm?: string
      keyscale?: string
      timesignature?: string
      durationSec?: number
      route?: SongRoute
      instrumental?: boolean
    }) => Promise<void>) | null
  >(null)
  const songListRef = useRef<HTMLDivElement>(null)
  const [expandedSongId, setExpandedSongId] = useState<string | null>(null)
  const newestSongId = state.songHistory[0]?.id ?? null
  const activeHistorySongId = useMemo(
    () =>
      player.track?.id && state.songHistory.some((s) => s.id === player.track?.id)
        ? player.track.id
        : null,
    [player.track?.id, state.songHistory],
  )
  const effectiveExpandedSongId = useMemo(() => {
    if (expandedSongId && state.songHistory.some((s) => s.id === expandedSongId)) {
      return expandedSongId
    }
    return activeHistorySongId ?? newestSongId
  }, [expandedSongId, state.songHistory, activeHistorySongId, newestSongId])

  useEffect(() => {
    setExpandedSongId(null)
  }, [newestSongId])

  // Follow sequential playback: keep only the active song card expanded and smoothly scroll it into view.
  const prevActiveHistorySongIdRef = useRef<string | null>(null)
  useEffect(() => {
    if (!activeHistorySongId) {
      prevActiveHistorySongIdRef.current = null
      return
    }
    if (prevActiveHistorySongIdRef.current === activeHistorySongId) return
    prevActiveHistorySongIdRef.current = activeHistorySongId
    setExpandedSongId(activeHistorySongId)
    if (!isActiveViewRef.current) return
    const timer = window.setTimeout(() => {
      const container = songListRef.current
      if (!container || !isActiveViewRef.current) return
      const card = Array.from(container.querySelectorAll<HTMLElement>('[data-song-card-id]')).find(
        (el) => el.dataset.songCardId === activeHistorySongId,
      )
      if (!card) return
      const cRect = container.getBoundingClientRect()
      const kRect = card.getBoundingClientRect()
      const pad = 12
      if (kRect.top < cRect.top + pad) {
        container.scrollTo({
          top: Math.max(0, container.scrollTop - (cRect.top + pad - kRect.top)),
          behavior: 'smooth',
        })
      } else if (kRect.bottom > cRect.bottom - pad) {
        const overflowBottom = kRect.bottom - (cRect.bottom - pad)
        const maxTopShift = Math.max(0, kRect.top - (cRect.top + pad))
        container.scrollTo({
          top: container.scrollTop + Math.min(overflowBottom, maxTopShift),
          behavior: 'smooth',
        })
      }
    }, 220)
    return () => window.clearTimeout(timer)
  }, [activeHistorySongId])
  const [importingSong, setImportingSong] = useState(false)
  const [attachedSongId, setAttachedSongId] = useState<string | null>(null)
  const [draggingComposer, setDraggingComposer] = useState(false)
  const [agentPlanning, setAgentPlanning] = useState(false)
  const [agentPlan, setAgentPlan] = useState<MusicAgentPlan | null>(null)

  const hasLlm = (() => {
    const provider = state.llm?.provider || 'gemini'
    if (provider === 'local_llm') return Boolean(backend.local_llm_ready)
    if (provider === 'openai') return Boolean(backend.has_openai_key)
    if (provider === 'gemini') {
      return Boolean(backend.has_gemini_key || backend.local_llm_ready)
    }
    const baseUrl = (state.llm?.base_url || '').trim()
    if (!baseUrl) return false
    const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(baseUrl)
    if (isLoopback) {
      const m = (state.llm?.model || '').trim()
      return Boolean(m && m !== 'gemini-4-hydrogen')
    }
    if (state.llm?.api_key?.trim()) return true
    return Boolean(
      backend.has_llm_api_key && !isStoredLlmKeyHostUnbound(baseUrl, backend.llm_key_hosts),
    )
  })()
  const userPickedModeRef = useRef(false)
  const [composerMode, setComposerMode] = useState<ComposerMode>('simple')
  const [simpleIdea, setSimpleIdea] = useState<string>('')
  const [instrumental, setInstrumental] = useState<boolean>(false)
  const [ideaBatchIdx, setIdeaBatchIdx] = useState<number>(0)
  const [aiComposing, setAiComposing] = useState<boolean>(false)
  const [exportingKeys, setExportingKeys] = useState<Record<string, boolean>>({})

  const [stylePrompt, setStylePrompt] = useState(() =>
    isZh ? STYLE_CHIPS[0].promptZh : STYLE_CHIPS[0].promptEn,
  )
  const [lyrics, setLyrics] = useState(isZh ? DEFAULT_LYRICS_ZH : DEFAULT_LYRICS_EN)

  // P2 #12: Swap untouched starter defaults cleanly when toggling ZH <-> EN
  useEffect(() => {
    setStylePrompt((cur) => {
      if (isZh && cur === STYLE_CHIPS[0].promptEn) return STYLE_CHIPS[0].promptZh
      if (!isZh && cur === STYLE_CHIPS[0].promptZh) return STYLE_CHIPS[0].promptEn
      return cur
    })
    setLyrics((cur) => {
      if (isZh && cur === DEFAULT_LYRICS_EN) return DEFAULT_LYRICS_ZH
      if (!isZh && cur === DEFAULT_LYRICS_ZH) return DEFAULT_LYRICS_EN
      return cur
    })
  }, [isZh])
  const [language, setLanguage] = useState<'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto'>('zh')
  const [durationSec, setDurationSec] = useState<number>(-1)
  const [durationDraft, setDurationDraft] = useState<string>('')
  const durationEditingRef = useRef(false)
  useEffect(() => {
    if (!durationEditingRef.current) {
      setDurationDraft(durationSec > 0 ? String(durationSec) : '')
    }
  }, [durationSec])

  // Portal Style Tag Picker state
  const [tagPickerOpen, setTagPickerOpen] = useState(false)

  // ACE-Step 1.5 routes: text2music | cover | repaint
  const [route, setRoute] = useState<SongRoute>('text2music')
  const [sourceSongId, setSourceSongId] = useState<string>('')
  const [sourceSongUrl, setSourceSongUrl] = useState<string>('')
  const [sourceSongName, setSourceSongName] = useState<string>('')
  const [sourceSongDuration, setSourceSongDuration] = useState<number>(0)
  const [uploadingSource, setUploadingSource] = useState<boolean>(false)
  const [draggingSource, setDraggingSource] = useState<boolean>(false)
  const [coverStrength, setCoverStrength] = useState<number>(0.85)
  const [repaintStart, setRepaintStart] = useState<number>(0)
  const [repaintEnd, setRepaintEnd] = useState<number>(20)
  const [repaintMode, setRepaintMode] = useState<RepaintMode>('aggressive')
  const [repaintStrength, setRepaintStrength] = useState<number>(0.85)
  const [repaintManualRange, setRepaintManualRange] = useState(false)
  const [extendGoal, setExtendGoal] = useState<ExtendGoal>('section')
  const [extendManualOffset, setExtendManualOffset] = useState<number>(0)
  const [extendTuneOpen, setExtendTuneOpen] = useState<boolean>(false)
  const [sourceOrigLyrics, setSourceOrigLyrics] = useState<string>('')
  const [extendingLyrics, setExtendingLyrics] = useState<boolean>(false)
  const [extendDraftPending, setExtendDraftPending] = useState<boolean>(false)
  const [separatingIds, setSeparatingIds] = useState<Record<string, boolean>>({})
  const [generateScore, setGenerateScore] = useState(false)
  const [loopDepth, setLoopDepth] = useState<1 | 2 | 3>(2)
  const [aceMusicSampler, setAceMusicSampler] = useState<'ab3' | 'euler'>('ab3')
  const [aceMusicSteps, setAceMusicSteps] = useState(15)

  const handleSeparateSong = async (item: SongHistoryItem, mode: '2stem' | '6stem' | 'auto' = '2stem') => {
    if (separatingIds[item.id]) return
    setSeparatingIds((prev) => ({ ...prev, [item.id]: true }))
    playUiSound('spark', soundEnabled)
    try {
      const res = await apiPost<{
        ok: boolean
        vocals_url: string
        instrumental_url: string
        mode?: string
        stems?: { id: string; label_zh: string; label_en: string; url: string }[]
        elapsed_sec?: number
      }>('/api/music/song/separate', { audio_url: item.audioUrl, mode })
      setState((prev) => ({
        ...prev,
        songHistory: prev.songHistory.map((s) =>
          s.id === item.id
            ? {
                ...s,
                vocalsUrl: res.vocals_url,
                instrumentalUrl: res.instrumental_url,
                stems: res.stems,
              }
            : s,
        ),
      }))
      playUiSound('success', soundEnabled)
      const stemCount = res.stems?.length || 2
      onNotify(
        isZh
          ? mode === '2stem'
            ? `已提取纯伴奏与人声（${res.elapsed_sec ?? '—'}s）`
            : `分轨完成（${res.elapsed_sec ?? '—'}s）：已拆出 ${stemCount} 条独立音轨`
          : mode === '2stem'
            ? `Extracted pure instrumental & vocals (${res.elapsed_sec ?? '—'}s)`
            : `Stems separated (${res.elapsed_sec ?? '—'}s): ${stemCount} stems`,
        'success',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSeparatingIds((prev) => ({ ...prev, [item.id]: false }))
    }
  }

  // Arrangement tuning inside Portal Popover (ACE-Step & ACE Music gated)
  const [bpm, setBpm] = useState<string>('')

  const extendTargetSec = useMemo(() => {
    const seam = Math.max(0, repaintStart)
    const origDur = sourceSongDuration || 120
    const parsedBpm = bpm.trim() ? Number(bpm) : NaN
    const bpmNum = Number.isFinite(parsedBpm)
      ? Math.max(SONG_BPM_MIN, Math.min(SONG_BPM_MAX, parsedBpm))
      : null
    // Neutral 1.0 scale when BPM is Auto (avoid shrinking estimates by 100/120 = 0.833!)
    const tempoScale = bpmNum != null ? Math.max(0.65, Math.min(1.45, 100 / bpmNum)) : 1.0
    const srcForExtend = sourceSongId ? state.songHistory.find((s) => s.id === sourceSongId) : undefined
    const keptOrig = trimLyricsToSeam(sourceOrigLyrics, srcForExtend?.lyricTimings, seam).trimmed
    const addedLines = Math.max(0, countSungLines(lyrics) - countSungLines(keptOrig))
    let base = seam + 48
    if (extendGoal === 'outro') {
      base = seam + (addedLines > 0 ? Math.round(addedLines * 3.6 * tempoScale + 8) : 32)
    } else if (extendGoal === 'section') {
      base = seam + (addedLines > 0 ? Math.round(addedLines * 3.6 * tempoScale + 8) : 48)
    } else if (extendGoal === 'full') {
      // Natural full-song continuation (no hardcoded 04:00.0 ceiling):
      // add ~96s scaled gently by BPM when drafting, or match drafted line count directly.
      const naturalAdd = Math.max(72, Math.min(116, Math.round(96 * tempoScale)))
      base = seam + (addedLines > 0 ? Math.round(addedLines * 3.6 * tempoScale + 10) : naturalAdd)
    } else {
      if (addedLines > 0) {
        base = seam + Math.round(addedLines * 3.6 * tempoScale + 8)
      } else {
        base = seam + (origDur < 150 ? 64 : 48)
      }
    }
    const minTarget = Math.min(360, Math.round(seam + 20))
    return Math.max(minTarget, Math.min(360, Math.round(base + extendManualOffset)))
  }, [extendGoal, extendManualOffset, repaintStart, sourceSongDuration, sourceSongId, state.songHistory, lyrics, sourceOrigLyrics, bpm])

  // Goal-driven target duration for AI lyric drafting (never shrunk by a short prior draft)
  const extendDraftTargetSec = useMemo(() => {
    const seam = Math.max(0, repaintStart)
    const parsedBpm = bpm.trim() ? Number(bpm) : NaN
    const bpmNum = Number.isFinite(parsedBpm)
      ? Math.max(SONG_BPM_MIN, Math.min(SONG_BPM_MAX, parsedBpm))
      : null
    const tempoScale = bpmNum != null ? Math.max(0.65, Math.min(1.45, 100 / bpmNum)) : 1.0
    const goalAdd =
      extendGoal === 'outro'
        ? Math.round(32 * tempoScale)
        : extendGoal === 'full'
          ? Math.max(72, Math.min(116, Math.round(96 * tempoScale)))
          : Math.round(48 * tempoScale)
    const minTarget = Math.min(360, Math.round(seam + 24))
    return Math.max(minTarget, Math.min(360, Math.round(seam + goalAdd + extendManualOffset)))
  }, [extendGoal, extendManualOffset, repaintStart, bpm])
  const [keyscale, setKeyscale] = useState<string>('')
  const [timesignature, setTimesignature] = useState<string>('')
  const [negativePrompt, setNegativePrompt] = useState<string>('')
  const [refVoiceId, setRefVoiceId] = useState<string>('')
  // ACE-Step 1.5 native 5Hz LM planner & DiT controls (verified against audio.cpp ace_step.json)
  const [enableThinking, setEnableThinking] = useState<boolean>(true)
  const [lmTemperature, setLmTemperature] = useState<number>(0.85)
  const [lmGuidanceScale, setLmGuidanceScale] = useState<number>(2.0)
  const [lmTopP, setLmTopP] = useState<number>(0.9)
  const [lmRepetitionPenalty, setLmRepetitionPenalty] = useState<number>(1.0)
  const [samplerMode, setSamplerMode] = useState<'euler' | 'heun'>('euler')
  const [aceSteps, setAceSteps] = useState<number>(8)
  const [aceCfgSteps, setAceCfgSteps] = useState<number>(32)
  const [aceGuidanceScale, setAceGuidanceScale] = useState<number>(7.0)
  const [aceShift, setAceShift] = useState<number>(3.0)
  const [retakeVariance, setRetakeVariance] = useState<number>(0.0)
  const [coverNoiseStrength, setCoverNoiseStrength] = useState<number>(0.0)
  const [loraPath, setLoraPath] = useState<string>('')
  const [loraScale, setLoraScale] = useState<number>(1.0)
  const [loraOpen, setLoraOpen] = useState<boolean>(false)
  const [loraStatus, setLoraStatus] = useState<{ ok: boolean; msg: string } | null>(null)
  const [loraPicking, setLoraPicking] = useState(false)
  const [songListFilter, setSongListFilter] = useState<'all' | 'like'>('all')
  const [promptLibOpen, setPromptLibOpen] = useState<boolean>(false)
  const paramsImportRef = useRef<HTMLInputElement>(null)
  const [seed, setSeed] = useState<string>('')
  const [tuneOpen, setTuneOpen] = useState(false)
  const tuneBtnRef = useRef<HTMLButtonElement>(null)

  // Generation state
  const [generating, setGenerating] = useState(false)
  useEffect(() => {
    onGeneratingChange?.(generating)
  }, [generating, onGeneratingChange])
  const [lyricsExpanded, setLyricsExpanded] = useState(false)
  const [styleExpanded, setStyleExpanded] = useState(false)

  useEffect(() => {
    if ((!lyricsExpanded && !styleExpanded) || !isActiveView) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
        setLyricsExpanded(false)
        setStyleExpanded(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lyricsExpanded, styleExpanded, isActiveView])
  const [switchingEngine, setSwitchingEngine] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [aiDraftTitle, setAiDraftTitle] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<number | null>(null)
  const songTask = useAddonTaskProgress(generating, 'song')

  const preferredSongModel = backend.song_model || backend.addons?.song_model || 'ace_step'
  const aceReady = Boolean(
    backend.addons?.addons?.find((a) => a.id === 'ace_step')?.ready,
  )
  const aceQ8Ready = Boolean(
    backend.addons?.addons?.find((a) => a.id === 'ace_step_q8')?.ready,
  )
  const aceBaseQ8Ready = Boolean(
    backend.addons?.addons?.find((a) => a.id === 'ace_step_base_q8')?.ready,
  )
  const aceXlTurboReady = Boolean(
    backend.addons?.addons?.find((a) => a.id === 'ace_step_xl_turbo_q8dit')?.ready,
  )
  const aceXlSftReady = Boolean(
    backend.addons?.addons?.find((a) => a.id === 'ace_step_xl_sft_q8dit')?.ready,
  )
  const aceMusicReady = Boolean(
    backend.addons?.addons?.find((a) => a.id === 'ace_music')?.ready,
  )
  const aceMusicQ4Ready = Boolean(
    backend.addons?.addons?.find((a) => a.id === 'ace_music_q4')?.ready,
  )
  const songModelReadyMap: Record<SongEngineId, boolean> = useMemo(
    () => ({
      ace_step: aceReady,
      ace_step_q8: aceQ8Ready,
      ace_step_base_q8: aceBaseQ8Ready,
      ace_step_xl_turbo_q8dit: aceXlTurboReady,
      ace_step_xl_sft_q8dit: aceXlSftReady,
      ace_music: aceMusicReady,
      ace_music_q4: aceMusicQ4Ready,
    }),
    [
      aceReady,
      aceQ8Ready,
      aceBaseQ8Ready,
      aceXlTurboReady,
      aceXlSftReady,
      aceMusicReady,
      aceMusicQ4Ready,
    ],
  )
  const effectiveSongModel: SongEngineId =
    songModelReadyMap[preferredSongModel as SongEngineId]
      ? (preferredSongModel as SongEngineId)
      : ALL_SONG_ENGINE_IDS.find((id) => songModelReadyMap[id]) || 'ace_step'
  const isAceStep = ACE_STEP_ENGINE_IDS.includes(effectiveSongModel)
  const isAceStepNonTurbo = ACE_STEP_NON_TURBO_ENGINE_IDS.includes(effectiveSongModel)
  const isAceMusic = effectiveSongModel === 'ace_music' || effectiveSongModel === 'ace_music_q4'
  const supportsInstrumental = isAceStep || isAceMusic
  const visibleSimpleIdeas = useMemo(() => {
    const pool =
      instrumental && supportsInstrumental
        ? SIMPLE_INSTRUMENTAL_IDEAS
        : SIMPLE_VOCAL_IDEAS
    return pickIdeaBatch(pool, ideaBatchIdx)
  }, [instrumental, supportsInstrumental, ideaBatchIdx])
  const readySongEngineIds = useMemo(
    () => ALL_SONG_ENGINE_IDS.filter((id) => songModelReadyMap[id]),
    [songModelReadyMap],
  )
  const bothSongEnginesReady = readySongEngineIds.length >= 2
  const songEngineOptions = useMemo(() => {
    const labels = readySongEngineIds.length >= 3 ? SONG_ENGINE_COMPACT_LABELS : SONG_ENGINE_TAB_LABELS
    return readySongEngineIds.map((id) => ({
      value: id,
      label: labels[id],
      disabled: switchingEngine || generating,
    }))
  }, [readySongEngineIds, switchingEngine, generating])
  const preferredAceStepFallback: SongEngineId | null = aceReady
    ? 'ace_step'
    : aceQ8Ready
      ? 'ace_step_q8'
      : aceBaseQ8Ready
        ? 'ace_step_base_q8'
        : aceXlTurboReady
          ? 'ace_step_xl_turbo_q8dit'
          : aceXlSftReady
            ? 'ace_step_xl_sft_q8dit'
            : null
  const handleSwitchSongEngine = useCallback(
    async (target: SongEngineId): Promise<boolean> => {
      if (target === effectiveSongModel) return true
      if (switchingEngine || generating) return false
      setSwitchingEngine(true)
      playUiSound('switch', soundEnabled)
      try {
        await apiPost('/api/local/addons/select-song-model', { model_id: target })
        await refreshHealth()
        const label = SONG_ENGINE_FULL_LABELS[target]
        onNotify(
          isZh ? `已切换写歌引擎为 ${label}` : `Switched song engine to ${label}`,
          'success',
        )
        return true
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
        return false
      } finally {
        setSwitchingEngine(false)
      }
    },
    [switchingEngine, generating, effectiveSongModel, soundEnabled, refreshHealth, isZh, onNotify],
  )
  const effectiveRoute: SongRoute = isAceStep ? route : 'text2music'
  const songReady = readySongEngineIds.length > 0
  const maxDurationSec = isAceMusic ? 600 : 360
  const durationOptions = isAceStep ? ACE_DURATION_OPTIONS : ACE_MUSIC_DURATION_OPTIONS

  // Apply queued FlowMusic-style re-voice action once target ACE-Step engine becomes active
  useEffect(() => {
    const pending = pendingRevoiceItemRef.current
    if (!pending) return
    if (!isAceStep || effectiveSongModel !== pending.targetEngine) return
    pendingRevoiceItemRef.current = null
    const { item, stylePrompt: customStyle } = pending
    const title = (item.title || '').trim() || deriveSongTitle(item.lyrics, item.stylePrompt, isZh)
    const nextStyle = (customStyle || '').trim() || TIMBRE_SWAP_PRESETS[0].prompt
    userPickedModeRef.current = true
    setComposerMode('custom')
    setLyricsExpanded(false)
    setSourceSongId(item.id)
    setSourceSongUrl(normalizeAudioUrl(item.audioUrl))
    setSourceSongName(title)
    setSourceSongDuration(item.duration || 0)
    setSourceOrigLyrics('')
    setBpm('')
    setKeyscale('')
    setTimesignature('')
    setNegativePrompt('')
    setRefVoiceId('')
    setAiDraftTitle('')
    setInstrumental(true)
    setRoute('cover')
    setStylePrompt(nextStyle)
    onNotify(
      isZh
        ? `已载入《${title}》进入换音色模式`
        : `Loaded "${title}" in Re-voice mode`,
      'success',
    )
  }, [isAceStep, effectiveSongModel, isZh, onNotify])

  const handleStartRevoice = useCallback(
    async (item: SongHistoryItem, customStyle?: string) => {
      const targetEngine: SongEngineId | null = isAceStep
        ? effectiveSongModel
        : preferredAceStepFallback
      if (!targetEngine) {
        onNotify(
          isZh
            ? '换音色重奏需要 ACE-Step 1.5，请先在「引擎与设置」下载'
            : 'Re-voicing requires ACE-Step 1.5 — download in Settings first',
          'warning',
        )
        return
      }
      playUiSound('switch', soundEnabled)
      if (targetEngine !== effectiveSongModel) {
        pendingRevoiceItemRef.current = { item, stylePrompt: customStyle, targetEngine }
        const ok = await handleSwitchSongEngine(targetEngine)
        if (!ok) {
          pendingRevoiceItemRef.current = null
        }
      } else {
        const title =
          (item.title || '').trim() ||
          deriveSongTitle(item.lyrics, item.stylePrompt, isZh)
        const nextStyle = (customStyle || '').trim() || TIMBRE_SWAP_PRESETS[0].prompt
        userPickedModeRef.current = true
        setComposerMode('custom')
        setLyricsExpanded(false)
        setStyleExpanded(false)
        setSourceSongId(item.id)
        setSourceSongUrl(normalizeAudioUrl(item.audioUrl))
        setSourceSongName(title)
        setSourceSongDuration(item.duration || 0)
        setSourceOrigLyrics('')
        setBpm('')
        setKeyscale('')
        setTimesignature('')
        setNegativePrompt('')
        setRefVoiceId('')
        setAiDraftTitle('')
        setInstrumental(true)
        setRoute('cover')
        setStylePrompt(nextStyle)
        onNotify(
          isZh
            ? `已载入《${title}》进入换音色模式，选一个乐器预设直接生成`
            : `Loaded "${title}" in Re-voice mode — pick an instrument preset & generate`,
          'success',
        )
      }
    },
    [
      isAceStep,
      effectiveSongModel,
      preferredAceStepFallback,
      soundEnabled,
      isZh,
      onNotify,
      handleSwitchSongEngine,
    ],
  )

  const handleImportLibrarySong = useCallback(
    async (file: File, action: 'none' | 'attach' | 'revoice' | 'instrumental' | 'instrumental6' | 'score' = 'none') => {
      if (importingSong) return
      setImportingSong(true)
      playUiSound('pop', soundEnabled)
      try {
        const fd = new FormData()
        fd.append('audio', file, file.name)
        const res = await apiPostForm<{
          ok: boolean
          audio_url: string
          duration?: number
          title?: string
        }>('/api/music/song/upload', fd)
        const url = normalizeAudioUrl(res.audio_url)
        const dur = Number(res.duration ?? 0) || 0
        const title = (res.title || file.name.replace(/\.[^.]+$/, '')).trim() || (isZh ? '导入歌曲' : 'Imported Track')
        const item: SongHistoryItem = {
          id: `imp-${Date.now()}`,
          title,
          audioUrl: url,
          stylePrompt: '',
          lyrics: '',
          modelId: 'imported',
          language: 'auto',
          duration: dur,
          route: 'text2music',
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        }
        setState((prev) => ({
          ...prev,
          songHistory: [item, ...prev.songHistory].slice(0, HISTORY_LIMITS.songs),
        }))
        requestAnimationFrame(() => {
          songListRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
        })
        playUiSound('success', soundEnabled)
        if (action === 'attach') {
          setAttachedSongId(item.id)
          setAgentPlan(null)
          onNotify(
            isZh
              ? `已附加《${title}》，直接输入想怎么改它（如：改成大提琴独奏 / 提取纯伴奏 / 扒谱）`
              : `Attached "${title}" — describe how to transform it`,
            'success',
          )
        } else if (action === 'revoice') {
          await handleStartRevoice(item)
        } else if (action === 'instrumental' || action === 'instrumental6') {
          const stemMode = action === 'instrumental6' ? '6stem' : '2stem'
          onNotify(
            isZh
              ? stemMode === '6stem'
                ? `已导入《${title}》，正在拆 6 轨分轨…`
                : `已导入《${title}》，正在提取纯伴奏…`
              : `Imported "${title}", separating stems…`,
          )
          void handleSeparateSong(item, stemMode)
        } else if (action === 'score') {
          onOpenScore?.({
            songId: item.id,
            title,
            audioUrl: url,
            initialAbc: '',
          })
        } else {
          if (composerMode === 'simple') {
            setAttachedSongId(item.id)
            setAgentPlan(null)
          }
          onNotify(
            isZh
              ? composerMode === 'simple'
                ? `已导入并附加《${title}》，直接输入想怎么改它`
                : `已导入《${title}》，可直接点「纯伴奏 / 换音色 / 乐谱」`
              : `Imported "${title}"`,
            'success',
          )
        }
      } catch (err) {
        onNotify(
          isZh
            ? `导入音频失败：${err instanceof Error ? err.message : String(err)}`
            : `Import failed: ${err instanceof Error ? err.message : String(err)}`,
          'error',
        )
      } finally {
        setImportingSong(false)
      }
    },
    [importingSong, soundEnabled, isZh, composerMode, setState, onNotify, handleStartRevoice, handleSeparateSong, onOpenScore],
  )

  const triggerLibraryImport = useCallback((action: 'none' | 'attach' | 'revoice' | 'instrumental' | 'instrumental6' | 'score') => {
    pendingImportActionRef.current = action
    libraryImportInputRef.current?.click()
  }, [])

  const attachedSong = useMemo(() => {
    if (!attachedSongId) return null
    return state.songHistory.find((s) => s.id === attachedSongId) || null
  }, [attachedSongId, state.songHistory])

  const attachedSongTitle = attachedSong
    ? (attachedSong.title || '').trim() ||
      deriveSongTitle(attachedSong.lyrics, attachedSong.stylePrompt, isZh)
    : ''

  const handlePlanUnifiedCommand = useCallback(
    async (overrideCmd?: string) => {
      const clean = (overrideCmd ?? simpleIdea).trim()
      if (!clean || agentPlanning) return
      setAgentPlanning(true)
      playUiSound('spark', soundEnabled)
      try {
        const res = await apiPost<MusicAgentPlan>('/api/music/agent/plan', {
          command: clean,
          active_song_id: attachedSong?.id || null,
          songs: state.songHistory.slice(0, HISTORY_LIMITS.agentSongs).map((s) => ({
            id: s.id,
            title: (s.title || '').trim() || deriveSongTitle(s.lyrics, s.stylePrompt, isZh),
            duration: s.duration || 0,
            instrumental: Boolean(s.instrumental),
            has_abc: Boolean(s.abcScore?.trim()),
          })),
          llm_provider: state.llm.provider,
          llm_model: state.llm.model,
          llm_base_url: state.llm.base_url,
          llm_api_key: state.llm.api_key || '',
          llm: state.llm,
        })
        setAgentPlan(res)
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      } finally {
        setAgentPlanning(false)
      }
    },
    [simpleIdea, agentPlanning, soundEnabled, attachedSong, state.songHistory, state.llm, isZh, onNotify],
  )

  const handleExecuteAgentPlan = useCallback(
    async (plan: MusicAgentPlan, mode: 'run' | 'load') => {
      const target =
        (plan.target_song_id
          ? state.songHistory.find((s) => s.id === plan.target_song_id)
          : undefined) ||
        state.songHistory[0] ||
        null

      if (plan.action === 'extract_stems') {
        const stemMode = plan.params.mode === '6stem' ? '6stem' : '2stem'
        if (!target) {
          triggerLibraryImport(stemMode === '6stem' ? 'instrumental6' : 'instrumental')
          return
        }
        void handleSeparateSong(target, stemMode)
        return
      }
      if (plan.action === 'transcribe_score') {
        if (!target) {
          triggerLibraryImport('score')
          return
        }
        const t = (target.title || '').trim() || deriveSongTitle(target.lyrics, target.stylePrompt, isZh)
        onOpenScore?.({
          songId: target.id,
          title: t,
          audioUrl: target.audioUrl,
          initialAbc: target.abcScore || '',
        })
        return
      }
      if (plan.action === 'fix_lyric') {
        if (!target || !onSendSongToLyricFix) {
          onNotify(isZh ? '请先在右侧选中或导入一首歌曲' : 'Select or import a song first', 'warning')
          return
        }
        const rawLine = plan.params.line_index
        onSendSongToLyricFix({
          id: target.id,
          audioUrl: target.audioUrl,
          title: deriveSongTitle(target.lyrics, target.stylePrompt, isZh, target.title),
          lyrics: target.lyrics,
          stylePrompt: target.stylePrompt,
          language: target.language,
          duration: target.duration,
          bpm: target.bpm ?? undefined,
          keyscale: target.keyscale,
          timesignature: target.timesignature,
          lyricTimings: target.lyricTimings,
          lyricTimingMode: target.lyricTimingMode,
          initialLineIndex: typeof rawLine === 'number' && rawLine >= 0 ? rawLine : undefined,
        })
        return
      }
      if (plan.action === 'ai_cover') {
        if (!target || !onSendSongToCover) {
          onNotify(isZh ? '请先在右侧选中或导入一首歌曲' : 'Select or import a song first', 'warning')
          return
        }
        onSendSongToCover(
          target.audioUrl,
          deriveSongTitle(target.lyrics, target.stylePrompt, isZh, target.title),
          target.duration,
        )
        return
      }
      if ((plan.action === 'repaint_section' || plan.action === 'extend_song') && target) {
        const nextRoute: SongRoute = plan.action === 'repaint_section' ? 'repaint' : 'extend'
        const targetEngine: SongEngineId | null = isAceStep
          ? effectiveSongModel
          : preferredAceStepFallback
        if (!targetEngine) {
          onNotify(
            isZh
              ? '局部重绘 / 续写加长需要 ACE-Step 1.5，请先在「引擎与设置」下载'
              : 'Repaint/Extend requires ACE-Step 1.5 — download in Settings first',
            'warning',
          )
          return
        }
        if (targetEngine !== effectiveSongModel) {
          pendingRouteLoadRef.current = { item: target, route: nextRoute, targetEngine }
          const ok = await handleSwitchSongEngine(targetEngine)
          if (!ok) pendingRouteLoadRef.current = null
        } else {
          loadSongForRouteRef.current?.(target, nextRoute)
        }
        return
      }
      if (plan.action === 'revoice_instrumental') {
        if (!target) {
          triggerLibraryImport('revoice')
          return
        }
        const nextStyle = String(plan.params.style_prompt || TIMBRE_SWAP_PRESETS[0].prompt).trim()
        const targetEngine = (
          plan.recommended_engine &&
          ACE_STEP_ENGINE_IDS.includes(plan.recommended_engine as SongEngineId)
            ? plan.recommended_engine
            : isAceStep
              ? effectiveSongModel
              : preferredAceStepFallback || effectiveSongModel
        ) as SongEngineId
        if (targetEngine !== effectiveSongModel) {
          pendingRevoiceItemRef.current = { item: target, stylePrompt: nextStyle, targetEngine }
          if (mode === 'run') {
            pendingRevoiceAutoRunRef.current = {
              stylePrompt: nextStyle,
              targetEngine,
              route: 'cover',
              instrumental: true,
            }
          }
          const ok = await handleSwitchSongEngine(targetEngine)
          if (!ok) {
            pendingRevoiceItemRef.current = null
            pendingRevoiceAutoRunRef.current = null
          }
          return
        }
        userPickedModeRef.current = true
        setComposerMode('custom')
        setLyricsExpanded(false)
        setStyleExpanded(false)
        setSourceSongId(target.id)
        setSourceSongUrl(normalizeAudioUrl(target.audioUrl))
        setSourceSongName(
          (target.title || '').trim() || deriveSongTitle(target.lyrics, target.stylePrompt, isZh),
        )
        setSourceSongDuration(target.duration || 0)
        setSourceOrigLyrics('')
        setBpm('')
        setKeyscale('')
        setTimesignature('')
        setNegativePrompt('')
        setRefVoiceId('')
        setAiDraftTitle('')
        setInstrumental(true)
        setRoute('cover')
        setStylePrompt(nextStyle)
        if (mode === 'run') {
          pendingRevoiceAutoRunRef.current = {
            stylePrompt: nextStyle,
            targetEngine,
            route: 'cover',
            instrumental: true,
          }
        }
        return
      }
      if (plan.action === 'generate_song') {
        const nextStyle = String(plan.params.style_prompt || '').trim()
        const nextInst = Boolean(plan.params.instrumental)
        const rawDur = Number(plan.params.duration_sec)
        const nextDur =
          Number.isFinite(rawDur) && rawDur >= 10
            ? Math.round(Math.max(10, Math.min(maxDurationSec, rawDur)) * 10) / 10
            : undefined
        const nextLyrics =
          typeof plan.params.lyrics === 'string' && plan.params.lyrics.trim()
            ? plan.params.lyrics.trim()
            : undefined
        if (nextStyle) setStylePrompt(nextStyle)
        setInstrumental(nextInst)
        if (nextDur !== undefined) setDurationSec(nextDur)
        if (nextLyrics) {
          userPickedModeRef.current = true
          setComposerMode('custom')
          setLyrics(nextLyrics)
        }
        if (mode === 'run' && nextStyle) {
          void handleGenerateSongRef.current?.({
            stylePrompt: nextStyle,
            lyrics: nextInst ? '' : nextLyrics,
            instrumental: nextInst,
            durationSec: nextDur,
            route: 'text2music',
          })
        }
      }
    },
    [
      state.songHistory,
      isZh,
      isAceStep,
      preferredAceStepFallback,
      maxDurationSec,
      onOpenScore,
      onSendSongToLyricFix,
      onSendSongToCover,
      onNotify,
      triggerLibraryImport,
      handleSeparateSong,
      effectiveSongModel,
      handleSwitchSongEngine,
    ],
  )

  // Rule #8: Reset unsupported route/instrumental & clamp duration on model switch
  useEffect(() => {
    if (!isAceStep) {
      setRoute('text2music')
    }
    if (!supportsInstrumental) {
      setInstrumental(false)
    } else if (durationSec > maxDurationSec) {
      setDurationSec(maxDurationSec)
    }
  }, [isAceStep, supportsInstrumental, maxDurationSec, durationSec])

  const localRefVoices = useMemo(() => {
    const mine = state.localBreezeVoices
      .filter((v) => Boolean(v.refAudio || v.previewAudio))
      .map((v) => ({
        id: v.id,
        name: v.name,
        refAudio: v.refAudio || v.previewAudio || '',
      }))
    const presets = CASTING_POOL.filter((p) => p.isLocalPreset && p.audio).map((p) => ({
      id: p.id,
      name: isZh ? `${p.nameZh} (${p.num})` : `${p.nameEn} (${p.num})`,
      refAudio: p.audio || '',
    }))
    return [...mine, ...presets]
  }, [state.localBreezeVoices, isZh])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      if (timerRef.current) window.clearInterval(timerRef.current)
    }
  }, [])

  const toggleStyleTag = (tagLabel: string) => {
    playUiSound('tick', soundEnabled)
    setStylePrompt((prev) => {
      const sep = isZh ? '，' : ', '
      const parts = prev
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
      const exists = parts.some((p) => p.toLowerCase() === tagLabel.toLowerCase())
      const next = exists
        ? parts.filter((p) => p.toLowerCase() !== tagLabel.toLowerCase())
        : [...parts, tagLabel]
      return next.join(sep)
    })
  }

  const insertStructureTag = (tag: string) => {
    playUiSound('tick', soundEnabled)
    const el = lyricsRef.current
    if (!el) {
      setLyrics((prev) => `${prev.trimEnd()}\n\n${tag}\n`)
      return
    }
    const start = el.selectionStart ?? lyrics.length
    const end = el.selectionEnd ?? lyrics.length
    const prefix = start > 0 && lyrics[start - 1] !== '\n' ? '\n' : ''
    const insert = `${prefix}${tag}\n`
    const next = `${lyrics.slice(0, start)}${insert}${lyrics.slice(end)}`
    setLyrics(next)
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + insert.length
      el.setSelectionRange(pos, pos)
    })
  }

  const handleUploadSourceSong = useCallback(
    async (file: File) => {
      if (uploadingSource) return
      setUploadingSource(true)
      playUiSound('pop', soundEnabled)
      try {
        const fd = new FormData()
        fd.append('source_audio', file, file.name)
        const res = await apiPostForm<{
          ok: boolean
          audio_url: string
          duration?: number
        }>('/api/music/song/upload-source', fd)
        const url = normalizeAudioUrl(res.audio_url)
        const dur = Number(res.duration ?? 0) || 0
        setSourceSongId('')
        setSourceSongUrl(url)
        setSourceSongName(file.name)
        setSourceSongDuration(dur)
        setSourceOrigLyrics('')
        setRepaintManualRange(false)
        if (dur > 0) {
          setRepaintStart(0)
          setRepaintEnd(Math.max(5, Math.min(20, Math.round(dur))))
        }
        playUiSound('success', soundEnabled)
        onNotify(
          isZh
            ? `已载入原曲：${file.name}${dur > 0 ? ` (${dur.toFixed(0)}s)` : ''}`
            : `Loaded source track: ${file.name}`,
          'success',
        )
      } catch (err) {
        onNotify(
          isZh
            ? `上传原曲失败：${err instanceof Error ? err.message : String(err)}`
            : `Upload failed: ${err instanceof Error ? err.message : String(err)}`,
          'error',
        )
      } finally {
        setUploadingSource(false)
      }
    },
    [uploadingSource, soundEnabled, isZh, onNotify],
  )

  const handleAiCompose = useCallback(
    async (ideaInput: string, switchToCustom = true, allowLanguageInfer = true) => {
      const cleanIdea = ideaInput.trim()
      if (!cleanIdea) {
        onNotify(
          isZh ? '请先输入一句话歌曲灵感或风格描述' : 'Enter a one-sentence song idea first',
          'warning',
        )
        return null
      }
      if (!hasLlm) {
        onNotify(
          isZh
            ? '可在「引擎与设置」一键下载内置离线 Qwen3.5-4B（2.6 GB 免 Key），或接入本机 Ollama / DeepSeek / Gemini'
            : 'Download built-in offline Qwen3.5-4B (2.6 GB, no key) in Settings, or connect local Ollama / DeepSeek / Gemini',
          'warning',
        )
        return null
      }
      if (aiComposing) return null
      setAiComposing(true)
      playUiSound('spark', soundEnabled)
      try {
        const res = await apiPost<{
          ok: boolean
          title?: string
          style_prompt: string
          lyrics: string
          bpm?: number | null
          keyscale?: string | null
          timesignature?: string | null
          duration_sec?: number | null
          language?: string | null
        }>('/api/music/song/ai-compose', {
          idea: cleanIdea,
          language: isAceStep || isAceMusic ? (language === 'auto' ? (isZh ? 'zh' : 'en') : language) : isZh ? 'zh' : 'en',
          allow_language_infer: allowLanguageInfer,
          instrumental: (isAceStep || isAceMusic) && instrumental,
          model_id: effectiveSongModel,
          llm_provider: state.llm.provider,
          llm_model: state.llm.model,
          llm_base_url: state.llm.base_url,
          llm_api_key: state.llm.api_key || '',
        })
        const prevDraft = {
          composerMode,
          route,
          stylePrompt,
          lyrics,
          language,
          instrumental,
          durationSec,
          bpm,
          keyscale,
          timesignature,
          negativePrompt,
          seed,
          aiDraftTitle,
        }
        const restorePrevDraft = () => {
          setComposerMode(prevDraft.composerMode)
          setRoute(prevDraft.route)
          setStylePrompt(prevDraft.stylePrompt)
          setLyrics(prevDraft.lyrics)
          setLanguage(prevDraft.language)
          setInstrumental(prevDraft.instrumental)
          setDurationSec(prevDraft.durationSec)
          setBpm(prevDraft.bpm)
          setKeyscale(prevDraft.keyscale)
          setTimesignature(prevDraft.timesignature)
          setNegativePrompt(prevDraft.negativePrompt)
          setSeed(prevDraft.seed)
          setAiDraftTitle(prevDraft.aiDraftTitle)
        }
        const validLang = (
          res.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(res.language)
            ? res.language
            : undefined
        ) as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto' | undefined
        if (allowLanguageInfer && validLang && validLang !== language) {
          setLanguage(validLang)
        }
        setAiDraftTitle((res.title || '').trim())
        if (res.style_prompt) setStylePrompt(res.style_prompt)
        if (res.lyrics !== undefined) setLyrics(res.lyrics)
        if (isAceStep) {
          if (res.bpm != null && Number.isFinite(Number(res.bpm))) setBpm(String(res.bpm))
          if (res.keyscale) setKeyscale(String(res.keyscale))
          if (res.timesignature) setTimesignature(String(res.timesignature))
        }
        if (switchToCustom) {
          userPickedModeRef.current = true
          setComposerMode('custom')
        }
        playUiSound('success', soundEnabled)
        onNotify(
          isZh ? 'AI 已生成歌词与编曲参数，可直接生成或微调' : 'AI drafted lyrics & arrangement',
          'success',
          { label: isZh ? '撤销' : 'Undo', onClick: restorePrevDraft },
        )
        return res
      } catch (err) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
        return null
      } finally {
        setAiComposing(false)
      }
    },
    [
      aiComposing,
      hasLlm,
      isAceStep,
      isAceMusic,
      maxDurationSec,
      composerMode,
      route,
      stylePrompt,
      lyrics,
      durationSec,
      bpm,
      keyscale,
      timesignature,
      negativePrompt,
      seed,
      aiDraftTitle,
      language,
      instrumental,
      effectiveSongModel,
      state.llm,
      soundEnabled,
      isZh,
      onNotify,
    ],
  )

  const handleGenerateSong = useCallback(
    async (override?: {
      title?: string
      stylePrompt?: string
      lyrics?: string
      bpm?: string
      keyscale?: string
      timesignature?: string
      durationSec?: number
      route?: SongRoute
      instrumental?: boolean
      language?: 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto'
    }) => {
      if (generating) {
        onNotify(
          isZh ? '歌曲正在生成中，请稍候或先点击取消' : 'A song is already generating — please wait or cancel first',
          'warning',
        )
        return
      }
      if (!songReady) {
        onNotify(
          isZh
            ? '请先在「引擎与模型」下载 AI 写歌引擎（ACE Music V1 Flash 或 ACE-Step 1.5）'
            : 'Install ACE Music V1 Flash or ACE-Step 1.5 in Settings first',
          'warning',
        )
        return
      }
      const useStyle = (override?.stylePrompt ?? stylePrompt).trim()
      const useLyrics = (override?.lyrics ?? lyrics).trim()
      const useInstrumental = supportsInstrumental && (override?.instrumental ?? instrumental)
      const useDur = override?.durationSec ?? durationSec
      const useBpmStr = override?.bpm ?? bpm
      const useKey = override?.keyscale ?? keyscale
      const useTimeSig = override?.timesignature ?? timesignature
      const useLanguage = override?.language ?? language
      const runRoute: SongRoute = isAceStep ? (override?.route ?? effectiveRoute) : 'text2music'

      if (!useStyle) {
        onNotify(isZh ? '请输入歌曲风格与编曲描述' : 'Please enter a song style prompt', 'warning')
        return
      }
      if (!useInstrumental && !useLyrics) {
        onNotify(isZh ? '请输入歌词内容' : 'Please enter song lyrics', 'warning')
        return
      }
      if (
        isAceStep &&
        (runRoute === 'cover' || runRoute === 'repaint' || runRoute === 'extend') &&
        !sourceSongUrl
      ) {
        onNotify(
          isZh
            ? `请先选择或拖入一段原曲，或点击右侧歌曲卡片的「换音色重奏 / 风格重编」`
            : 'Please upload a source track first',
          'warning',
        )
        return
      }
      if (isAceStep && runRoute === 'repaint' && repaintEnd <= repaintStart) {
        onNotify(
          isZh ? '局部重绘的终点时间必须大于起点时间' : 'Repaint end time must be greater than start time',
          'warning',
        )
        return
      }
      if (extendingLyrics) return

      // Confirm-first extend flow: when no new lyrics have been added yet and an LLM is ready,
      // draft the continuation lyrics into the editor and pause for review before burning GPU time.
      const srcForTrim = sourceSongId
        ? state.songHistory.find((s) => s.id === sourceSongId)
        : undefined
      const { trimmed: seamBaseLyrics, removedLines } = trimLyricsToSeam(
        useLyrics,
        srcForTrim?.lyricTimings,
        repaintStart,
      )
      const keptOrigLyrics = trimLyricsToSeam(
        sourceOrigLyrics,
        srcForTrim?.lyricTimings,
        repaintStart,
      ).trimmed
      const preOrigLineCount = countSungLines(keptOrigLyrics)
      const preCurLineCount = countSungLines(useLyrics)
      if (
        isAceStep &&
        runRoute === 'extend' &&
        !useInstrumental &&
        !override?.lyrics &&
        sourceOrigLyrics.trim() &&
        preCurLineCount <= preOrigLineCount
      ) {
        if (hasLlm) {
          setExtendingLyrics(true)
          playUiSound('tap', soundEnabled)
          try {
            const extRes = await apiPost<{ ok: boolean; extended_lyrics: string }>(
              '/api/music/song/extend-lyrics',
              {
                lyrics: seamBaseLyrics || useLyrics,
                style_prompt: useStyle,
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
            if (extRes.extended_lyrics?.trim()) {
              setLyrics(extRes.extended_lyrics.trim())
              setExtendDraftPending(true)
              setExtendTuneOpen(false)
              playUiSound('success', soundEnabled)
              onNotify(
                isZh
                  ? removedLines > 0
                    ? `已裁掉衔接点 ${formatTimecode(repaintStart)} 之后的 ${removedLines} 句旧词并草拟新词，请确认后点「确认续写加长」`
                    : '已草拟后段歌词，请确认或微调后再点一次「确认续写加长」'
                  : removedLines > 0
                    ? `Trimmed ${removedLines} post-seam lines and drafted continuation — review & confirm`
                    : 'Extended lyrics drafted — review and click Confirm Extend',
                'success',
              )
              window.setTimeout(() => {
                lyricsRef.current?.focus()
                lyricsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              }, 40)
              return
            }
            onNotify(
              isZh
                ? 'AI 续词未返回有效歌词，已暂停生成；你可以重试或手动补充歌词。'
                : 'AI lyric extension returned empty text — paused before rendering.',
              'warning',
            )
            return
          } catch (extErr) {
            onNotify(
              isZh
                ? `AI 续词失败，已暂停生成：${extErr instanceof Error ? extErr.message : String(extErr)}`
                : `AI lyric extension failed — paused before rendering: ${extErr instanceof Error ? extErr.message : String(extErr)}`,
              'error',
            )
            return
          } finally {
            setExtendingLyrics(false)
          }
        }
        onNotify(
          isZh
            ? '未新增歌词且未配置 AI 续词模型，续写后段将主要为器乐或自由吟唱。'
            : 'No new lyrics added and no LLM configured — the extended tail will be mostly instrumental.',
          'warning',
        )
      }

      setExtendDraftPending(false)
      const ctrl = new AbortController()
      abortRef.current = ctrl
      setGenerating(true)
      const t0 = performance.now()
      setElapsed(0)
      timerRef.current = window.setInterval(() => {
        setElapsed((performance.now() - t0) / 1000)
      }, 100)
      playUiSound('spark', soundEnabled)

      const pickedRef = isAceStep ? localRefVoices.find((v) => v.id === refVoiceId) : undefined
      const rawBpm = isAceStep && useBpmStr.trim() !== '' ? Number(useBpmStr.trim()) : null
      const parsedBpm =
        rawBpm != null && Number.isFinite(rawBpm)
          ? Math.max(40, Math.min(240, Math.round(rawBpm)))
          : null
      const rawSeed = seed.trim() === '' ? null : Number(seed.trim())
      const validSeed =
        rawSeed != null && Number.isFinite(rawSeed) && rawSeed >= 0
          ? Math.min(2147483647, Math.floor(rawSeed))
          : null

      try {
        const effectiveLyrics = useLyrics
        const srcSong =
          (runRoute === 'extend' || runRoute === 'repaint') && sourceSongId
            ? state.songHistory.find((s) => s.id === sourceSongId)
            : undefined
        const dMeta = state.defaultSongMetadata
        const draftTitle = (override?.title || aiDraftTitle || '').trim()
        const srcBaseTitle =
          runRoute === 'extend' && srcSong
            ? deriveSongTitle(srcSong.lyrics, srcSong.stylePrompt, isZh, srcSong.title).replace(
                /（续写）$|\s*\(Extended\)$/i,
                '',
              )
            : ''
        const resolvedSongTitle =
          draftTitle ||
          (srcBaseTitle
            ? isZh
              ? `${srcBaseTitle}（续写）`
              : `${srcBaseTitle} (Extended)`
            : deriveSongTitle(useInstrumental ? '[Instrumental]' : effectiveLyrics, useStyle, isZh))
        const payload: Record<string, unknown> = {
          lyrics: useInstrumental ? '' : effectiveLyrics,
          style_prompt: useStyle,
          model_id: effectiveSongModel,
          duration_sec: runRoute === 'extend' ? extendTargetSec : useDur,
          seed: validSeed,
          title: resolvedSongTitle,
          meta_artist: dMeta?.artist?.trim() || '',
          meta_album: dMeta?.album?.trim() || '',
          meta_year: dMeta?.year?.trim() || '',
          meta_genre: dMeta?.genre?.trim() || '',
          meta_comment: dMeta?.comment?.trim() || '',
        }
        if (isAceStep) {
          payload.language = useLanguage !== 'auto' ? useLanguage : ''
          payload.bpm = parsedBpm != null && Number.isFinite(parsedBpm) ? parsedBpm : null
          payload.keyscale = useKey || null
          payload.timesignature = useTimeSig || null
          payload.negative_prompt = negativePrompt.trim() || ''
          payload.reference_voice_audio_url = pickedRef?.refAudio || null
          payload.route = runRoute
          payload.instrumental = useInstrumental
          payload.num_inference_steps = isAceStepNonTurbo ? aceCfgSteps : aceSteps
          if (isAceStepNonTurbo) {
            payload.guidance_scale = aceGuidanceScale
          }
          payload.sampler_mode = samplerMode
          payload.shift = aceShift
          payload.enable_thinking = enableThinking
          payload.lm_temperature = lmTemperature
          payload.lm_guidance_scale = lmGuidanceScale
          payload.lm_top_p = lmTopP
          payload.lm_repetition_penalty = lmRepetitionPenalty
          if (retakeVariance > 0.001) {
            payload.retake_variance = retakeVariance
          }
          if (loraPath.trim()) {
            payload.lora_path = loraPath.trim()
            payload.lora_scale = loraScale
          }
          if (
            (runRoute === 'cover' || runRoute === 'repaint' || runRoute === 'extend') &&
            sourceSongUrl
          ) {
            payload.source_song_url = sourceSongUrl
          }
          if (runRoute === 'cover') {
            payload.audio_cover_strength = coverStrength
            payload.cover_noise_strength = coverNoiseStrength
          }
          if (runRoute === 'repaint' || runRoute === 'extend') {
            payload.repainting_start = repaintStart
            if (runRoute === 'repaint') {
              payload.repainting_end = repaintEnd
            }
            payload.repaint_mode = repaintMode
            payload.repaint_strength = repaintStrength
            if (srcSong?.lyricTimings?.length) {
              payload.source_lyric_timings = srcSong.lyricTimings
            }
          }
        } else if (isAceMusic) {
          payload.language = useLanguage !== 'auto' ? useLanguage : 'auto'
          payload.instrumental = useInstrumental
          payload.generate_score = generateScore
          payload.loop_depth = loopDepth
          payload.sampler_mode = aceMusicSampler
          payload.num_inference_steps = aceMusicSteps
        }

        const res = await apiPost<{
          ok: boolean
          audio_url: string
          abc_score?: string
          model_id: string
          duration: number
          sample_rate?: number
          elapsed_sec?: number
          seed?: number
          tail_truncated?: boolean
          tail_rms_db?: number
        }>('/api/music/song', payload, { signal: ctrl.signal })

        const usedModelId = res.model_id || effectiveSongModel
        const usedAce = ACE_STEP_ENGINE_IDS.includes(usedModelId as SongEngineId)
        const usedAceMusic = usedModelId === 'ace_music' || usedModelId === 'ace_music_q4'
        const finalLyrics = useInstrumental ? '[Instrumental]' : effectiveLyrics
        const resolvedTitle = resolvedSongTitle
        const item: SongHistoryItem = {
          id: `song-${Date.now()}`,
          title: resolvedTitle,
          artist: dMeta?.artist?.trim() || undefined,
          album: dMeta?.album?.trim() || undefined,
          year: dMeta?.year?.trim() || undefined,
          genre: dMeta?.genre?.trim() || undefined,
          comment: dMeta?.comment?.trim() || undefined,
          coverUrl: dMeta?.coverUrl || undefined,
          audioUrl: res.audio_url,
          stylePrompt: useStyle,
          lyrics: finalLyrics,
          abcScore: res.abc_score || undefined,
          modelId: usedModelId,
          language: usedAce || usedAceMusic ? useLanguage : 'auto',
          duration: res.duration || (useDur > 0 ? useDur : 60),
          route: usedAce ? runRoute : 'text2music',
          instrumental: usedAce || usedAceMusic ? useInstrumental : undefined,
          bpm: usedAce && parsedBpm != null && Number.isFinite(parsedBpm) ? parsedBpm : null,
          keyscale: usedAce ? useKey || undefined : undefined,
          timesignature: usedAce ? useTimeSig || undefined : undefined,
          negativePrompt: usedAce ? negativePrompt.trim() || undefined : undefined,
          seed: typeof res.seed === 'number' ? res.seed : validSeed,
          targetVoiceName: usedAce ? pickedRef?.name : undefined,
          elapsedSec: res.elapsed_sec,
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        }

        setState((prev) => ({
          ...prev,
          songHistory: [item, ...prev.songHistory].slice(0, HISTORY_LIMITS.songs),
        }))
        requestAnimationFrame(() => {
          if (isActiveViewRef.current) {
            songListRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
          }
        })
        playUiSound('success', soundEnabled)
        onSongCreated?.()
        if (isActiveViewRef.current) {
          onPlayTrack({
            id: item.id,
            url: item.audioUrl,
            title: item.title || deriveSongTitle(item.lyrics, item.stylePrompt, isZh),
            subtitle: [item.artist, item.album].filter(Boolean).join(' · ') || item.stylePrompt,
            artist: item.artist,
            album: item.album,
            year: item.year,
            genre: item.genre,
            comment: item.comment,
            coverUrl: item.coverUrl,
            prompt: item.stylePrompt,
            duration: item.duration,
            source: 'song',
            lyrics: item.lyrics,
            language: item.language,
            lyricTimings: item.lyricTimings,
            lyricTimingMode: item.lyricTimingMode,
          })
        }
        if (!useInstrumental && finalLyrics && finalLyrics !== '[Instrumental]') {
          void onAlignSongLyrics?.({
            id: item.id,
            url: item.audioUrl,
            lyrics: finalLyrics,
            language: item.language,
            duration: item.duration,
          })
        }
        setAiDraftTitle('')
        if (res.tail_truncated) {
          onNotify(
            isZh
              ? '检测到歌曲末尾能量较高，已自动施加 0.8s 平滑淡出（建议在曲风中加入 gentle fade out ending 或使用自动时长 / 续写补完尾奏）'
              : 'High ending energy detected — applied a smooth 0.8s fade-out automatically.',
            'warning',
          )
        } else {
          onNotify(
            isZh
              ? `${
                  runRoute === 'cover'
                    ? '换风翻唱'
                    : runRoute === 'extend'
                      ? '续写加长'
                      : runRoute === 'repaint'
                        ? '局部重绘'
                        : useInstrumental
                        ? '纯音乐'
                        : '完整歌曲'
                }生成完成（${(res.elapsed_sec ?? (performance.now() - t0) / 1000).toFixed(1)}s）`
              : 'Song generated successfully',
            'success',
          )
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          onNotify(isZh ? '已取消歌曲生成' : 'Song generation cancelled')
        } else {
          onNotify(err instanceof Error ? err.message : String(err), 'error')
        }
      } finally {
        if (timerRef.current) {
          window.clearInterval(timerRef.current)
          timerRef.current = null
        }
        abortRef.current = null
        setGenerating(false)
      }
    },
    [
      generating,
      extendingLyrics,
      songReady,
      aiDraftTitle,
      stylePrompt,
      lyrics,
      instrumental,
      language,
      durationSec,
      effectiveRoute,
      sourceSongUrl,
      coverStrength,
      repaintStart,
      repaintEnd,
      repaintMode,
      repaintStrength,
      bpm,
      keyscale,
      timesignature,
      negativePrompt,
      enableThinking,
      lmTemperature,
      lmGuidanceScale,
      lmTopP,
      lmRepetitionPenalty,
      samplerMode,
      aceSteps,
      aceCfgSteps,
      aceGuidanceScale,
      aceShift,
      retakeVariance,
      coverNoiseStrength,
      loraPath,
      loraScale,
      seed,
      refVoiceId,
      localRefVoices,
      sourceSongId,
      sourceOrigLyrics,
      sourceSongDuration,
      extendGoal,
      extendTargetSec,
      extendDraftTargetSec,
      hasLlm,
      state.llm,
      state.songHistory,
      state.defaultSongMetadata,
      effectiveSongModel,
      isAceStep,
      isAceStepNonTurbo,
      soundEnabled,
      isZh,
      setState,
      onPlayTrack,
      onAlignSongLyrics,
      onNotify,
    ],
  )

  // Fire deferred Agent generation only AFTER React commits the switched engine & source state
  handleGenerateSongRef.current = handleGenerateSong
  useEffect(() => {
    const job = pendingRevoiceAutoRunRef.current
    if (!job) return
    if (pendingRevoiceItemRef.current) return
    if (effectiveSongModel !== job.targetEngine) return
    if (job.route === 'cover' && (effectiveRoute !== 'cover' || !sourceSongUrl)) return
    pendingRevoiceAutoRunRef.current = null
    void handleGenerateSong({
      stylePrompt: job.stylePrompt,
      route: job.route,
      instrumental: job.instrumental,
      lyrics: job.instrumental ? '' : undefined,
    })
  }, [effectiveSongModel, sourceSongUrl, effectiveRoute, handleGenerateSong])

  const handleSimpleDirectGenerate = useCallback(async () => {
    const idea = simpleIdea.trim()
    if (backend.checked && !songReady) {
      onNotify(
        isZh
          ? '请先在「引擎与设置 → 引擎与模型」下载 AI 写歌模型'
          : 'Download an AI Song model in Settings first',
        'warning',
        {
          label: isZh ? '去下载写歌模型' : 'Download Model',
          onClick: () => onOpenSettings('song'),
        },
      )
      return
    }
    if (!idea) {
      onNotify(isZh ? '请先输入一句话歌曲灵感' : 'Please describe your song idea first', 'warning')
      return
    }
    if (supportsInstrumental && instrumental) {
      setStylePrompt(idea)
      await handleGenerateSong({ stylePrompt: idea, lyrics: '', route: 'text2music' })
      return
    }
    if (!hasLlm) {
      onNotify(
        isZh
          ? '尚未配置写词模型：可先在设置中下载离线 Qwen3.5-4B，或点「手动写词」直接进入专业模式填词。'
          : 'No lyric LLM configured yet. Download offline Qwen3.5-4B in Settings, or switch to Custom mode to write lyrics.',
        'warning',
        {
          label: isZh ? '去配置写词引擎' : 'Configure LLM',
          onClick: () => onOpenSettings('llm'),
        },
      )
      return
    }
    const drafted = await handleAiCompose(idea, false)
    if (drafted) {
      const draftedLang = (
        drafted.language && ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(drafted.language)
          ? drafted.language
          : undefined
      ) as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto' | undefined
      await handleGenerateSong({
        title: drafted.title || '',
        stylePrompt: drafted.style_prompt || idea,
        lyrics: drafted.lyrics || '',
        bpm: drafted.bpm != null ? String(drafted.bpm) : '',
        keyscale: drafted.keyscale || '',
        timesignature: drafted.timesignature || '',
        language: draftedLang,
        route: 'text2music',
        durationSec:
          durationSec > 0
            ? durationSec
            : !isAceStep &&
                !isAceMusic &&
                drafted.duration_sec != null &&
                Number.isFinite(Number(drafted.duration_sec)) &&
                Number(drafted.duration_sec) > 0
              ? Number(drafted.duration_sec)
              : -1,
      })
    }
  }, [
    simpleIdea,
    backend.checked,
    songReady,
    hasLlm,
    isAceStep,
    isAceMusic,
    supportsInstrumental,
    instrumental,
    handleAiCompose,
    handleGenerateSong,
    durationSec,
    isZh,
    onNotify,
    onOpenSettings,
  ])

  const commitDurationDraft = useCallback(
    (raw: string) => {
      const v = raw.trim()
      if (!v) {
        if (isAceStep || isAceMusic) {
          setDurationSec(-1)
          setDurationDraft('')
        } else {
          setDurationDraft(durationSec > 0 ? String(durationSec) : '')
        }
        return
      }
      const n = Number(v)
      if (Number.isFinite(n)) {
        const clamped = Math.round(Math.max(10, Math.min(maxDurationSec, n)) * 10) / 10
        setDurationSec(clamped)
        setDurationDraft(String(clamped))
      } else {
        setDurationDraft(durationSec > 0 ? String(durationSec) : '')
      }
    },
    [durationSec, isAceMusic, isAceStep, maxDurationSec],
  )

  // Global ⌘↵ / Ctrl+↵ trigger when on Song Studio view (guarded against hidden keep-alive & open modals)
  useEffect(() => {
    if (!isActiveView) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
        e.preventDefault()
        if (composerMode === 'simple') {
          if (attachedSong) {
            void handlePlanUnifiedCommand()
          } else {
            void handleSimpleDirectGenerate()
          }
        } else {
          handleGenerateSong()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    isActiveView,
    composerMode,
    attachedSong,
    handlePlanUnifiedCommand,
    handleSimpleDirectGenerate,
    handleGenerateSong,
  ])

  const handleClearHistory = async () => {
    const ok = await confirmDialog({
      title: isZh ? '清空歌曲试听记录？' : 'Clear generated songs?',
      message: isZh
        ? '仅清空本页列表记录，已导出的音频文件不受影响。'
        : 'Clears the song list; exported files remain untouched.',
      okLabel: isZh ? '清空记录' : 'Clear',
      danger: true,
    })
    if (!ok) return
    setState((prev) => ({ ...prev, songHistory: [] }))
    setAttachedSongId(null)
    setAgentPlan(null)
    setSourceSongId('')
    setSourceSongUrl('')
    setSourceSongName('')
    setSourceSongDuration(0)
    setSourceOrigLyrics('')
    onNotify(isZh ? '已清空歌曲记录' : 'Cleared song history')
  }

  const hasCustomTuning = isAceStep
    ? Boolean(
        bpm.trim() ||
          keyscale ||
          timesignature ||
          negativePrompt.trim() ||
          refVoiceId ||
          seed.trim() ||
          !enableThinking ||
          Math.abs(lmTemperature - 0.85) > 0.01 ||
          Math.abs(lmGuidanceScale - 2.0) > 0.01 ||
          Math.abs(lmTopP - 0.9) > 0.01 ||
          Math.abs(lmRepetitionPenalty - 1.0) > 0.01 ||
          samplerMode !== 'euler' ||
          (isAceStepNonTurbo
            ? aceCfgSteps !== 32 || Math.abs(aceGuidanceScale - 7.0) > 0.05
            : aceSteps !== 8) ||
          Math.abs(aceShift - 3.0) > 0.05 ||
          retakeVariance > 0.001 ||
          coverNoiseStrength > 0.001 ||
          Boolean(loraPath.trim()),
      )
    : Boolean(
        generateScore ||
          loopDepth !== 2 ||
          aceMusicSampler !== 'ab3' ||
          aceMusicSteps !== 15 ||
          seed.trim(),
      )

  const tuningPopover = (
    <Drawer
      open={tuneOpen}
      onOpenChange={setTuneOpen}
      side="right"
      ariaLabel={isZh ? '编曲微调' : 'Arrangement Tuning'}
      className="w-[400px] max-w-[92vw] bg-surface-card border-l border-border-strong p-5 flex flex-col gap-3 overflow-hidden"
    >
      <div className="space-y-2.5 flex-1 min-h-0 overflow-y-auto pr-1 subtle-scroll">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[13px] font-semibold text-[#f4f5f8]">
                {isZh ? '编曲与生成微调' : 'Arrangement Tuning'}
              </div>
              <div className="text-[11px] text-[#7f8798]">
                {isAceStep
                  ? isZh
                    ? 'BPM、调性、拍号、负向词、音色参考与种子'
                    : 'BPM, key, time sig, negative prompt, ref & seed'
                  : isZh
                    ? 'ABC 先谱曲、思考循环深度、采样器与步数'
                    : 'ABC score, loop depth, sampler & steps'}
              </div>
            </div>
            {hasCustomTuning && (
              <button
                type="button"
                onClick={() => {
                  playUiSound('tap', soundEnabled)
                  if (isAceStep) {
                    setBpm('')
                    setKeyscale('')
                    setTimesignature('')
                    setNegativePrompt('')
                    setRefVoiceId('')
                    setEnableThinking(true)
                    setLmTemperature(0.85)
                    setLmGuidanceScale(2.0)
                    setLmTopP(0.9)
                    setLmRepetitionPenalty(1.0)
                    setSamplerMode('euler')
                    setAceSteps(8)
                    setAceCfgSteps(32)
                    setAceGuidanceScale(7.0)
                    setAceShift(3.0)
                    setRetakeVariance(0.0)
                    setCoverNoiseStrength(0.0)
                  } else {
                    setGenerateScore(false)
                    setLoopDepth(2)
                    setAceMusicSampler('ab3')
                    setAceMusicSteps(15)
                  }
                  setSeed('')
                }}
                className="text-[11px] text-[#8d95a7] hover:text-white cursor-pointer"
              >
                {isZh ? '重置' : 'Reset'}
              </button>
            )}
          </div>

          {isAceStep ? (
            <>
              <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-medium text-[#cfd5e2]">BPM</div>
                  <div className="text-[10.5px] text-[#7f8798]">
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
                      className="h-7 px-2.5 rounded-full text-[10.5px] text-[#8d95a7] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                    >
                      {isZh ? '自动' : 'Auto'}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2">
                  <label className="block text-[10.5px] text-[#8d95a7] mb-1">
                    {isZh ? '调性 Key' : 'Key'}
                  </label>
                  <Select value={keyscale} onValueChange={setKeyscale}>
                    <SelectTrigger className="h-8 px-2.5 bg-[#141720] border-white/[0.08] text-[11.5px]">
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

                <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2">
                  <label className="block text-[10.5px] text-[#8d95a7] mb-1">
                    {isZh ? '拍号' : 'Time Sig'}
                  </label>
                  <Select value={timesignature} onValueChange={setTimesignature}>
                    <SelectTrigger
                      aria-label={isZh ? '拍号' : 'Time Signature'}
                      className="h-8 px-2.5 bg-[#141720] border-white/[0.08] font-mono-tabular text-[11.5px]"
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

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2">
                  <label className="block text-[10.5px] text-[#8d95a7] mb-1">
                    {isZh ? '负向提示词' : 'Negative Prompt'}
                  </label>
                  <input
                    type="text"
                    value={negativePrompt}
                    onChange={(e) => setNegativePrompt(e.target.value)}
                    placeholder={isZh ? 'noisy, distorted' : 'e.g. noisy, off-key'}
                    className="w-full h-8 px-3.5 rounded-full bg-[#141720] border border-white/[0.08] text-[11.5px] text-[#f4f5f8] placeholder:text-[#5b6273] focus:outline-none focus:border-amber-400/45"
                  />
                </div>

                <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2">
                  <label className="block text-[10.5px] text-[#8d95a7] mb-1">
                    {isZh ? '参考音色声优' : 'Timbre Reference'}
                  </label>
                  <Select value={refVoiceId} onValueChange={setRefVoiceId}>
                    <SelectTrigger className="h-8 px-2.5 bg-[#141720] border-white/[0.08] text-[11.5px]">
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
              <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#cfd5e2]">
                    {isZh ? '5Hz LM 编曲规划器' : '5Hz LM Planner'}
                  </span>
                  <div className="inline-flex items-center gap-2">
                    <span className="text-[11px] text-[#9ea5b6]">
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
              <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#cfd5e2]">
                    {isZh ? 'DiT 采样器' : 'DiT Sampler'}
                  </span>
                  <SlidingTabs<'euler' | 'heun'>
                    layoutId="song-dit-sampler"
                    size="xs"
                    soundEnabled={soundEnabled}
                    value={samplerMode}
                    onChange={setSamplerMode}
                    activeTextClassName="text-amber-300"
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
                            className={`h-6 px-2.5 rounded-full text-[11px] font-mono-tabular border transition-colors cursor-pointer ${
                              aceCfgSteps === preset
                                ? 'bg-amber-400/18 text-amber-200 border-amber-400/40'
                                : 'bg-white/[0.03] text-[#8d95a7] border-white/[0.08] hover:text-white'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                        <span className="text-[10.5px] text-[#7f8798] ml-1">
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
                {/* Collapsed optional LoRA adapter mounting (ACE-Step 1.5) */}
                <div className="pt-2 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => setLoraOpen((v) => !v)}
                    className="w-full flex items-center justify-between text-[11px] font-medium text-[#b5bcc9] hover:text-[#f4f5f8] transition-colors"
                  >
                    <span>{isZh ? 'LoRA 风格适配器（高级）' : 'LoRA Adapter (Advanced)'}</span>
                    <span className="text-[10.5px] text-[#7f8798]">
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
                          className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-[#14171f] border border-white/[0.08] text-[11.5px] text-[#f4f5f8] placeholder:text-[#5c6475] focus:outline-none focus:border-amber-400/50"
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
                          className="h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] font-medium text-[#e6e9f0] shrink-0 transition-colors"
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
                            className="inline-flex items-center gap-1 h-6.5 px-2.5 rounded-full bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[10.5px] text-[#c5cbd8] hover:text-white transition-colors cursor-pointer disabled:opacity-40"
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
          ) : (
            <div className="space-y-3 rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[#f4f5f8]">
                    {isZh ? '内部 ABC 乐谱规划（可选）' : 'Internal ABC Score Planning'}
                  </div>
                  <div className="text-[10.5px] text-[#7f8798] leading-snug">
                    {isZh
                      ? '生成前先内部规划曲式与和弦（当前 audio.cpp 暂不回传谱面文本，查看五线谱请用「乐谱 → 一键扒谱」）'
                      : 'Plans chords internally before synthesis (audio.cpp does not return ABC text yet; use SheetSage2 to inspect notation)'}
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
                <div className="text-[11px] text-[#8d95a7]">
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
                <div className="text-[11px] text-[#8d95a7]">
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

          <div className="rounded-2xl bg-[#0b0d12] border border-white/[0.06] p-2.5">
            <label className="block text-[11px] text-[#8d95a7] mb-1">
              {isZh ? '随机种子 (Seed)' : 'Random Seed'}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                placeholder={isZh ? '留空为每次随机' : 'Random each run'}
                className="flex-1 h-8 px-3.5 rounded-full bg-[#141720] border border-white/[0.08] font-mono-tabular text-[12px] text-[#f4f5f8] placeholder:text-[#7c8599] focus:outline-none focus:border-amber-400/45"
              />
              <button
                type="button"
                title={isZh ? '随机锁定一个种子' : 'Lock random seed'}
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  setSeed(String(Math.floor(10000 + Math.random() * 89999)))
                }}
                className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-full bg-[#1b1f2b] border border-white/[0.09] text-[#b4bac8] hover:text-amber-300 hover:border-amber-400/35 cursor-pointer"
              >
                <Dices className="w-3.5 h-3.5" />
              </button>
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
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[11px] text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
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
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[11px] text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
          >
            <Download className="w-3 h-3" />
            <span>{isZh ? '导出 JSON' : 'Export JSON'}</span>
          </button>
        </div>
        <PillButton variant="primary" size="sm" soundEnabled={soundEnabled} onClick={() => setTuneOpen(false)}>
          {isZh ? '完成' : 'Done'}
        </PillButton>
      </div>
    </Drawer>
  )

  const loadSongForRoute = (item: SongHistoryItem, targetRoute: SongRoute) => {
    playUiSound('switch', soundEnabled)
    userPickedModeRef.current = true
    setComposerMode('custom')
    setLyricsExpanded(false)
    setSourceSongId(item.id)
    setSourceSongUrl(normalizeAudioUrl(item.audioUrl))
    setSourceSongName(deriveSongTitle(item.lyrics, item.stylePrompt, isZh, item.title))
    setSourceSongDuration(item.duration || 0)
    setSourceOrigLyrics('')
    setBpm('')
    setKeyscale('')
    setTimesignature('')
    setNegativePrompt('')
    setRefVoiceId('')
    setAiDraftTitle('')
    setInstrumental(Boolean(item.instrumental))
    setStylePrompt(item.stylePrompt)
    setLyrics(item.lyrics && item.lyrics !== '[Instrumental]' ? item.lyrics : '')
    setExtendDraftPending(false)
    setRoute(targetRoute)
    if (targetRoute === 'repaint') {
      setSourceOrigLyrics(item.lyrics && item.lyrics !== '[Instrumental]' ? item.lyrics : '')
      setBpm(item.bpm != null ? String(item.bpm) : '')
      setKeyscale(item.keyscale || '')
      setTimesignature(item.timesignature || '')
      setRepaintMode('aggressive')
      setRepaintManualRange(false)
      setRepaintStart(0)
      setRepaintEnd(Math.max(5, Math.min(20, Math.round(item.duration || 20))))
      if (
        item.lyrics &&
        item.lyrics !== '[Instrumental]' &&
        (item.lyricTimingMode !== 'asr' || !item.lyricTimings?.some((t) => typeof t.matched === 'boolean'))
      ) {
        void onAlignSongLyrics?.({
          id: item.id,
          url: item.audioUrl,
          lyrics: item.lyrics,
          language: item.language,
          duration: item.duration,
        })
      }
    }
    if (targetRoute === 'extend') {
      const orig = Math.round(item.duration || 120)
      setSourceOrigLyrics(item.lyrics && item.lyrics !== '[Instrumental]' ? item.lyrics : '')
      setRepaintMode('balanced')
      setRepaintStrength(0.65)
      setExtendGoal('section')
      setExtendManualOffset(0)
      setExtendTuneOpen(false)
      const matchedTimings = (item.lyricTimings || []).filter(
        (t) => t.matched !== false && Number.isFinite(t.end),
      )
      if (matchedTimings.length > 0) {
        const lastEnd = matchedTimings[matchedTimings.length - 1].end
        const clamped = Math.max(orig * 0.5, Math.min(lastEnd, Math.max(0, orig - 2)))
        setRepaintStart(Number(clamped.toFixed(1)))
      } else {
        setRepaintStart(Math.max(0, Number((orig - 6).toFixed(1))))
      }
      if (
        item.lyrics &&
        item.lyrics !== '[Instrumental]' &&
        (item.lyricTimingMode !== 'asr' || !item.lyricTimings?.some((t) => typeof t.matched === 'boolean'))
      ) {
        void onAlignSongLyrics?.({
          id: item.id,
          url: item.audioUrl,
          lyrics: item.lyrics,
          language: item.language,
          duration: item.duration,
        })
      }
    }
    const labelMap: Record<SongRoute, { zh: string; en: string }> = {
      text2music: { zh: '写歌', en: 'Compose' },
      cover: { zh: '风格重编 / 改词重唱', en: 'Style Cover / Re-sing' },
      repaint: { zh: '局部重绘', en: 'Repaint' },
      extend: { zh: '续写加长', en: 'Extend Song' },
    }
    onNotify(
      isZh
        ? `已载入原曲并切换至「${labelMap[targetRoute].zh}」`
        : `Loaded track into ${labelMap[targetRoute].en} mode`,
      'success',
    )
  }
  loadSongForRouteRef.current = loadSongForRoute

  const openSongForRoute = (item: SongHistoryItem, targetRoute: SongRoute) => {
    if (isAceStep) {
      loadSongForRoute(item, targetRoute)
      return
    }
    if (!preferredAceStepFallback) return
    playUiSound('switch', soundEnabled)
    pendingRouteLoadRef.current = {
      item,
      route: targetRoute,
      targetEngine: preferredAceStepFallback,
    }
    void handleSwitchSongEngine(preferredAceStepFallback).then((ok) => {
      if (!ok) pendingRouteLoadRef.current = null
    })
  }

  // Apply queued repaint/extend load once ACE-Step switch commits
  useEffect(() => {
    const pending = pendingRouteLoadRef.current
    if (!pending) return
    if (!isAceStep || effectiveSongModel !== pending.targetEngine) return
    pendingRouteLoadRef.current = null
    loadSongForRoute(pending.item, pending.route)
  }, [isAceStep, effectiveSongModel])

  const sourceSongItem = useMemo(
    () => state.songHistory.find((s) => s.id === sourceSongId) ?? null,
    [state.songHistory, sourceSongId],
  )
  const sourceVocalGaps = useMemo(
    () => analyzeSongVocalGaps(sourceSongItem?.lyricTimings, sourceSongDuration || sourceSongItem?.duration || 0),
    [sourceSongItem, sourceSongDuration],
  )

  const changedLyricSpan = useMemo(() => {
    if (route !== 'repaint' || !sourceSongItem?.lyricTimings?.length || !sourceOrigLyrics.trim()) {
      return null
    }
    const stripTags = (txt: string) =>
      txt
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !/^\[[^\]]+\]$/.test(l))
    const origLines = stripTags(sourceOrigLyrics)
    const currLines = stripTags(lyrics)
    const timings = sourceSongItem.lyricTimings
    const changedIndices: number[] = []
    const maxLen = Math.max(origLines.length, currLines.length)
    for (let i = 0; i < maxLen; i += 1) {
      if ((origLines[i] || '') !== (currLines[i] || '')) {
        changedIndices.push(i)
      }
    }
    if (changedIndices.length === 0) return null
    const matched = changedIndices
      .map((idx) => ({ idx, timing: timings[idx] }))
      .filter((x) => x.timing && Number.isFinite(x.timing.start) && Number.isFinite(x.timing.end))
    if (matched.length === 0) return null
    const totalDur = Math.max(sourceSongItem.duration || sourceSongDuration || 0, 1)
    const minStart = Math.min(...matched.map((m) => m.timing.start))
    const maxEnd = Math.max(...matched.map((m) => m.timing.end))
    return {
      firstLine: matched[0].idx + 1,
      lastLine: matched[matched.length - 1].idx + 1,
      start: Math.max(0, Number((minStart - 1.2).toFixed(1))),
      end: Math.min(totalDur, Number((maxEnd + 1.2).toFixed(1))),
    }
  }, [route, sourceSongItem, sourceOrigLyrics, lyrics, sourceSongDuration])

  useEffect(() => {
    if (route !== 'repaint' || !changedLyricSpan || repaintManualRange) return
    setRepaintStart(changedLyricSpan.start)
    setRepaintEnd(changedLyricSpan.end)
  }, [route, changedLyricSpan, repaintManualRange])

  const repaintSections = useMemo(() => {
    if (!sourceSongItem || sourceSongItem.lyricTimingMode !== 'asr' || !sourceSongItem.lyricTimings?.length) {
      return [] as Array<{ id: string; label: string; start: number; end: number }>
    }
    const timings = sourceSongItem.lyricTimings
    const hasPartial = timings.some((t) => t.matched === true) && timings.some((t) => t.matched === false)
    const totalDur = Math.max(sourceSongItem.duration || sourceSongDuration || 0, 1)
    const tagMapZh: Record<string, string> = {
      INTRO: '前奏',
      VERSE: '主歌',
      'PRE-CHORUS': '预副歌',
      CHORUS: '副歌',
      BRIDGE: '桥段',
      'GUITAR SOLO': '吉他独奏',
      INSTRUMENTAL: '间奏',
      OUTRO: '尾声',
      'FADE OUT': '渐弱',
    }
    const rawGroups: Array<{ baseLabel: string; isOutro: boolean; start: number; end: number }> = []
    let curLabel = isZh ? '主歌' : 'Verse'
    let curIsOutro = false
    let lineIdx = 0
    for (const rawLine of (sourceSongItem.lyrics || '').split('\n')) {
      const ln = rawLine.trim()
      if (!ln) continue
      if (/^\[[^\]]+\]$/.test(ln)) {
        const upper = ln.slice(1, -1).trim().toUpperCase()
        curLabel = isZh ? tagMapZh[upper] || upper : upper
        curIsOutro = upper === 'OUTRO' || upper === 'FADE OUT'
        continue
      }
      const t = timings[lineIdx]
      lineIdx += 1
      if (!t || (hasPartial && t.matched === false)) continue
      const last = rawGroups[rawGroups.length - 1]
      if (last && last.baseLabel === curLabel) {
        last.end = Math.max(last.end, t.end)
      } else {
        rawGroups.push({ baseLabel: curLabel, isOutro: curIsOutro, start: t.start, end: t.end })
      }
    }
    if (!rawGroups.length) return []

    const counts: Record<string, number> = {}
    for (const g of rawGroups) counts[g.baseLabel] = (counts[g.baseLabel] || 0) + 1
    const seen: Record<string, number> = {}
    const out: Array<{ id: string; label: string; start: number; end: number }> = []

    if (rawGroups[0].start >= 3.0) {
      out.push({
        id: 'sec-intro',
        label: isZh ? '前奏' : 'Intro',
        start: 0,
        end: Math.max(1.5, Number((rawGroups[0].start - 0.3).toFixed(1))),
      })
    }
    for (let i = 0; i < rawGroups.length; i += 1) {
      const g = rawGroups[i]
      seen[g.baseLabel] = (seen[g.baseLabel] || 0) + 1
      const label = counts[g.baseLabel] > 1 ? `${g.baseLabel} ${seen[g.baseLabel]}` : g.baseLabel
      const s = Math.max(0, Number((g.start - 0.4).toFixed(1)))
      const rawEnd = g.isOutro && i === rawGroups.length - 1 && totalDur - g.end >= 2.0 ? totalDur : g.end + 0.4
      const e = Math.min(totalDur, Number(rawEnd.toFixed(1)))
      if (e > s + 0.5) {
        out.push({ id: `sec-${i}`, label, start: s, end: e })
      }
    }
    const lastGrp = rawGroups[rawGroups.length - 1]
    if (!lastGrp.isOutro && totalDur - lastGrp.end >= 4.0) {
      out.push({
        id: 'sec-outro',
        label: isZh ? '尾声' : 'Outro',
        start: Math.max(0, Number((lastGrp.end + 0.2).toFixed(1))),
        end: Number(totalDur.toFixed(1)),
      })
    }
    return out
  }, [sourceSongItem, sourceSongDuration, isZh])

  const isRepaintSourceActive = Boolean(sourceSongUrl && player.track?.id === 'song-repaint-preview')

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden px-5 sm:px-7 pt-5 pb-dock">
      <div className="max-w-[1360px] mx-auto flex flex-col gap-4 lg:h-full lg:min-h-0">
        {backend.checked && !songReady && (
          <div className="shrink-0 flex items-center justify-between gap-3 px-1 text-xs text-ink-muted">
            <span>
              {isZh
                ? '需要安装 AI 写歌模型（ACE Music V1 Flash 或 ACE-Step 1.5）'
                : 'AI Song engine required (ACE Music V1 Flash or ACE-Step 1.5)'}
            </span>
            <button
              type="button"
              onClick={() => onOpenSettings('song')}
              className="shrink-0 text-[12px] font-medium text-amber-600 dark:text-amber-300 hover:text-amber-500 dark:hover:text-amber-200 underline underline-offset-2 cursor-pointer transition-colors"
            >
              {isZh ? '前往引擎与设置下载' : 'Download in Settings'}
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start lg:items-stretch lg:flex-1 lg:min-h-0">
          {/* ==================== LEFT COLUMN: FLUSH FULL-HEIGHT SONG COMPOSER ==================== */}
          <div className="lg:col-span-7 flex flex-col lg:h-full lg:min-h-0 lg:overflow-y-auto subtle-scroll pr-0.5">
            {composerMode === 'simple' ? (
              /* SIMPLE MODE: 灵感写歌 (1-sentence Suno-like flow, flush full-height) */
              <div
                key="song-mode-simple"
                className="flex flex-col lg:flex-1 lg:min-h-0"
              >
              <ConcentricCard
                level="outer"
                padding="none"
                className="lg:flex-1 lg:min-h-0 flex flex-col p-4 sm:p-5 gap-3.5"
              >
                <div className="shrink-0 flex items-center justify-between gap-1.5 flex-wrap xl:flex-nowrap">
                  <SlidingTabs<'simple' | 'custom'>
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
                    activeTextClassName="text-amber-200"
                    className="shrink-0"
                    options={[
                      { value: 'simple', label: isZh ? '灵感写歌' : 'Simple' },
                      { value: 'custom', label: isZh ? '专业模式' : 'Custom' },
                    ]}
                  />

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!attachedSong && supportsInstrumental && (
                      <div
                        title={
                          isZh
                            ? '完整曲式纯器乐 · 支持原曲换音色；如需视频垫乐/循环素材请去「音效与配乐」'
                            : 'Full-structure instrumental · supports re-voicing; use SFX & Scoring for beds/loops'
                        }
                        className="shrink-0"
                      >
                        <SlidingTabs<'vocal' | 'instrumental'>
                          layoutId="song-track-type"
                          ariaLabel={txt(COPY.a11y.songStageTabs, isZh)}
                                size="xs"
                          soundEnabled={soundEnabled}
                          value={instrumental ? 'instrumental' : 'vocal'}
                          onChange={(v) => setInstrumental(v === 'instrumental')}
                          activeTextClassName="text-amber-200"
                          options={[
                            { value: 'vocal', label: isZh ? '人声' : 'Vocal' },
                            { value: 'instrumental', label: isZh ? '纯音乐' : 'Inst.' },
                          ]}
                        />
                      </div>
                    )}
                  </div>
                </div>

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
                  className={`lg:flex-1 lg:min-h-[160px] flex flex-col rounded-2xl border transition-colors p-4 ${
                    draggingComposer
                      ? 'bg-amber-500/10 border-amber-400/55 border-dashed'
                      : 'bg-[#0b0d12] border-white/[0.08] focus-within:border-amber-400/45'
                  }`}
                >
                  {attachedSong && (
                    <div className="shrink-0 flex flex-wrap items-center gap-2 mb-2.5">
                      <span className="inline-flex items-center gap-1.5 h-7 pl-2.5 pr-1 rounded-full bg-amber-500/15 border border-amber-400/35 text-[11.5px] font-medium text-amber-200 max-w-[280px]">
                        <Music2 className="w-3 h-3 text-amber-400 shrink-0" />
                        <span className="truncate">{attachedSongTitle}</span>
                        {attachedSong.duration > 0 && (
                          <span className="font-mono-tabular text-[10.5px] opacity-75 shrink-0">
                            {Math.round(attachedSong.duration)}s
                          </span>
                        )}
                        <button
                          type="button"
                          aria-label={isZh ? '移除附加歌曲' : 'Detach song'}
                          onClick={() => {
                            playUiSound('tap', soundEnabled)
                            setAttachedSongId(null)
                            setAgentPlan(null)
                          }}
                          className="w-4.5 h-4.5 rounded-full inline-flex items-center justify-center text-amber-200/70 hover:text-amber-100 hover:bg-amber-400/20 cursor-pointer shrink-0"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                      <span className="text-[11px] text-[#7c8497] hidden sm:inline">
                        {isZh ? '直接说想怎么改这首歌' : 'Tell me how to transform it'}
                      </span>
                    </div>
                  )}

                  <textarea
                    rows={5}
                    value={simpleIdea}
                    onChange={(e) => {
                      setSimpleIdea(e.target.value)
                      if (agentPlan) setAgentPlan(null)
                    }}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault()
                        if (attachedSong) void handlePlanUnifiedCommand()
                        else void handleSimpleDirectGenerate()
                      }
                    }}
                    placeholder={
                      attachedSong
                        ? isZh
                          ? '说想怎么改这首歌，如：改成大提琴独奏纯音乐 / 提取纯伴奏 / 扒谱 / 把第 3 句改成晴天…'
                          : 'How should we transform this track? e.g. solo cello instrumental, extract backing track, transcribe score…'
                        : isZh
                          ? '一句话描述你想写的歌，如：深夜加班回家路上听雨的温柔民谣…（也可拖入已有歌曲改编）'
                          : 'Describe the song in one sentence, e.g. a gentle late-night folk ballad in the rain… (or drop a track to remix)'
                    }
                    className="w-full lg:flex-1 bg-transparent text-[15px] leading-relaxed text-[#f4f5f8] placeholder:text-[#7c8599] focus:outline-none resize-none"
                  />

                  <div className="shrink-0 flex flex-wrap items-center gap-1.5 pb-2.5 pt-2">
                    {attachedSong ? (
                      (
                        [
                          { cmd: '改成钢琴独奏纯音乐', zh: '钢琴独奏', en: 'Solo Piano' },
                          { cmd: '改成大提琴独奏纯音乐', zh: '大提琴', en: 'Solo Cello' },
                          { cmd: '提取纯伴奏', zh: '提取纯伴奏', en: 'Instrumental' },
                          { cmd: '扒谱', zh: '扒成五线谱', en: 'Transcribe Score' },
                          { cmd: '改词', zh: '改词纠音', en: 'Fix Lyrics' },
                        ] as const
                      ).map((chip) => (
                        <button
                          key={chip.cmd}
                          type="button"
                          onClick={() => {
                            playUiSound('tick', soundEnabled)
                            setSimpleIdea(chip.cmd)
                            void handlePlanUnifiedCommand(chip.cmd)
                          }}
                          className="h-6.5 px-2.5 rounded-full text-[11px] bg-white/[0.04] hover:bg-amber-400/14 border border-white/[0.07] hover:border-amber-400/35 text-[#9ea5b6] hover:text-amber-200 transition-colors cursor-pointer"
                        >
                          {isZh ? chip.zh : chip.en}
                        </button>
                      ))
                    ) : (
                      <>
                        {visibleSimpleIdeas.map((st) => (
                          <button
                            key={st.labelEn}
                            type="button"
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              setSimpleIdea(isZh ? st.ideaZh : st.ideaEn)
                            }}
                            className="h-6.5 px-3 rounded-full text-[11px] bg-white/[0.04] hover:bg-amber-400/14 border border-white/[0.07] hover:border-amber-400/35 text-[#9ea5b6] hover:text-amber-200 transition-colors cursor-pointer"
                          >
                            {isZh ? st.labelZh : st.labelEn}
                          </button>
                        ))}
                        <button
                          type="button"
                          title={
                            isZh
                              ? `换一批灵感（${instrumental && supportsInstrumental ? SIMPLE_INSTRUMENTAL_IDEAS.length : SIMPLE_VOCAL_IDEAS.length} 条精选）`
                              : `Shuffle ideas (${instrumental && supportsInstrumental ? SIMPLE_INSTRUMENTAL_IDEAS.length : SIMPLE_VOCAL_IDEAS.length} presets)`
                          }
                          onClick={() => {
                            playUiSound('switch', soundEnabled)
                            setIdeaBatchIdx((n) => n + 1)
                          }}
                          className="inline-flex items-center gap-1 h-6.5 px-2 rounded-full text-[11px] bg-transparent hover:bg-white/[0.06] text-ink-muted hover:text-amber-200 transition-colors cursor-pointer shrink-0"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>{isZh ? '换一批' : 'More'}</span>
                        </button>
                      </>
                    )}
                  </div>

                  {/* Composer bottom toolbar: Attach Song + Prompt Library (left) + Tuning / AI 润色 (right) */}
                  <div className="shrink-0 flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06]">
                    <div className="flex items-center gap-2">
                    <DropdownMenu sound={soundEnabled}>
                      <DropdownMenuTrigger>
                        <button
                          type="button"
                          disabled={importingSong}
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] hover:border-amber-400/35 text-[12px] font-medium text-[#d7dce8] hover:text-amber-200 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          {importingSong ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                          ) : (
                            <Plus className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          <span>{attachedSong ? (isZh ? '换一首' : 'Swap Track') : isZh ? '附加歌曲' : 'Attach Song'}</span>
                          <ChevronDown className="w-3 h-3 opacity-70" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="start"
                        className="w-64 max-h-72 overflow-y-auto subtle-scroll bg-popover border border-border-strong shadow-2xl"
                      >
                        <DropdownMenuItem onSelect={() => triggerLibraryImport('attach')}>
                          <Upload className="w-3.5 h-3.5 mr-2 text-amber-400 shrink-0" />
                          <span>{isZh ? '从电脑上传音频…' : 'Upload local audio…'}</span>
                        </DropdownMenuItem>
                        {state.songHistory.length > 0 && (
                          <>
                            <DropdownMenuSeparator />
                            {state.songHistory.map((s) => {
                              const st =
                                (s.title || '').trim() ||
                                deriveSongTitle(s.lyrics, s.stylePrompt, isZh)
                              const isSel = attachedSongId === s.id
                              return (
                                <DropdownMenuItem
                                  key={s.id}
                                  onSelect={() => {
                                    playUiSound('switch', soundEnabled)
                                    setAttachedSongId(s.id)
                                    setAgentPlan(null)
                                  }}
                                >
                                  <Music2
                                    className={`w-3.5 h-3.5 mr-2 shrink-0 ${
                                      isSel ? 'text-amber-400' : 'text-ink-muted'
                                    }`}
                                  />
                                  <span className={`truncate flex-1 ${isSel ? 'text-status-amber-ink font-medium' : ''}`}>
                                    {st}
                                  </span>
                                  {s.duration > 0 && (
                                    <span className="ml-2 font-mono-tabular text-[10.5px] text-ink-muted shrink-0">
                                      {Math.round(s.duration)}s
                                    </span>
                                  )}
                                </DropdownMenuItem>
                              )
                            })}
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        setPromptLibOpen(true)
                      }}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/25 text-[12px] font-medium text-amber-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>{isZh ? '灵感库' : 'Library'}</span>
                    </button>
                    </div>

                    {!attachedSong && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          ref={composerMode === 'simple' ? tuneBtnRef : undefined}
                          type="button"
                          aria-haspopup="dialog"
                          aria-expanded={tuneOpen}
                          onClick={() => {
                            playUiSound('tap', soundEnabled)
                            setTuneOpen((v) => !v)
                          }}
                          className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[12px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                            tuneOpen || hasCustomTuning
                              ? 'bg-amber-500/12 text-amber-200 border-amber-400/35'
                              : 'bg-white/[0.04] text-[#d7dce8] border-white/[0.08] hover:bg-white/[0.08] hover:text-white hover:border-white/[0.15]'
                          }`}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400/90" />
                          <span>{isZh ? '编曲微调' : 'Arrangement'}</span>
                        </button>
                        <PillButton
                          variant="secondary"
                          size="sm"
                          disabled={aiComposing || generating}
                          soundEnabled={soundEnabled}
                          onClick={() => handleAiCompose(simpleIdea, true)}
                          className="h-8 px-3.5 text-[12px]"
                        >
                          {aiComposing ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                          ) : (
                            <Wand2 className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          <span>{isZh ? 'AI 润色' : 'AI Polish'}</span>
                        </PillButton>
                      </div>
                    )}
                  </div>
                </div>

                {/* In-place confirmation card when a track is attached & routed */}
                <AnimatePresence initial={false}>
                  {agentPlan && (
                    <motion.div
                      key="unified-agent-plan-card"
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={BEUI_SPRING_SNAPPY}
                      className={`shrink-0 px-3.5 py-2.5 rounded-2xl border flex flex-wrap items-center justify-between gap-2.5 text-[12px] ${
                        agentPlan.action === 'clarify' || !agentPlan.ready
                          ? 'bg-status-amber-bg border-status-amber-border'
                          : 'bg-surface-inner border-amber-400/35'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="text-ink-primary">
                          {isZh ? agentPlan.summary_zh : agentPlan.summary_en}
                          {!agentPlan.ready && agentPlan.missing_model && (
                            <span className="text-status-amber-ink ml-1">
                              （{isZh ? `缺少 ${agentPlan.missing_model}` : `Missing ${agentPlan.missing_model}`}）
                            </span>
                          )}
                        </span>
                        <span className="text-[10.5px] font-mono-tabular text-ink-muted shrink-0 px-1.5 py-0.5 rounded-md bg-surface-inner border border-border-subtle">
                          {agentPlan.planner === 'llm' ? 'AI' : isZh ? '规则' : 'Rule'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                        {!agentPlan.ready ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAgentPlan(null)
                              onOpenSettings('song')
                            }}
                            className="h-7 px-3 rounded-full bg-amber-500 hover:bg-amber-400 text-[#090b10] text-[11.5px] font-semibold cursor-pointer transition-colors"
                          >
                            {isZh ? '去安装模型' : 'Install'}
                          </button>
                        ) : agentPlan.action !== 'clarify' ? (
                          <>
                            {HEAVY_AGENT_ACTIONS.has(agentPlan.action) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const p = agentPlan
                                  setAgentPlan(null)
                                  setSimpleIdea('')
                                  void handleExecuteAgentPlan(p, 'load')
                                }}
                                className="h-7 px-2.5 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[11.5px] font-medium text-ink-primary cursor-pointer transition-colors"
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
                              className="h-7 px-3 rounded-full bg-amber-500 hover:bg-amber-400 text-[#090b10] text-[11.5px] font-semibold cursor-pointer transition-colors"
                            >
                              {HEAVY_AGENT_ACTIONS.has(agentPlan.action)
                                ? isZh ? '直接生成' : 'Generate'
                                : isZh ? '立即执行' : 'Run'}
                            </button>
                          </>
                        ) : null}
                        <button
                          type="button"
                          aria-label={isZh ? '关闭指令预览' : 'Dismiss'}
                          onClick={() => setAgentPlan(null)}
                          className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover cursor-pointer transition-colors"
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
                        ? '还没有配置写词模型，一句话自动写词前需先准备离线 Qwen3.5-4B 或云端密钥。'
                        : 'No lyric LLM configured yet. Set up offline Qwen3.5-4B or an API key for one-sentence songs.'}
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
                        className="text-[12px] font-medium text-amber-600 dark:text-amber-300 hover:text-amber-500 dark:hover:text-amber-200 underline underline-offset-2 cursor-pointer transition-colors"
                      >
                        {isZh ? '去配置 / 下载' : 'Configure'}
                      </button>
                    </div>
                  </div>
                )}

                {!attachedSong && (
                <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
                  {(isAceStep || isAceMusic) && (
                    <Select
                      value={language}
                      onValueChange={(v) =>
                        setLanguage(v as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
                      }
                      className="w-[90px] shrink-0"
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
                        className="h-8 px-3 gap-1 bg-[#0b0d12] border-white/[0.08] text-[11.5px] text-[#e7eaf2]"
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
                            ? isZh
                              ? '自动 (30 语种)'
                              : 'Auto (30 langs)'
                            : isZh
                              ? '自动语种'
                              : 'Auto'}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  )}

                  <div
                    title={
                      isAceMusic
                        ? isZh
                          ? '「自动」由模型写完 [outro] 自然收尾，不再按固定秒数硬截断；指定时长适合需要严格卡点的场景'
                          : 'Auto lets the model generate until its natural ending token without hard cutoff'
                        : isZh
                          ? '带歌词人声建议选择 ≥45s（前 20–30s 常包含吉他/钢琴前奏）；过短片段容易只哼唱不唱词'
                          : 'Vocal songs work best at ≥45s (allows intro + chorus); shorter lengths often hum without clear lyrics'
                    }
                    className="inline-flex items-center h-8 rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.07]"
                  >
                    {durationOptions.map((sec) => {
                      const selected = durationSec === sec
                      return (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => {
                            playUiSound('switch', soundEnabled)
                            setDurationSec(sec)
                          }}
                          className={`relative h-full px-2 rounded-full font-mono-tabular text-[11px] transition-colors cursor-pointer ${
                            selected
                              ? 'text-amber-200'
                              : 'text-[#848c9f] hover:text-white'
                          }`}
                        >
                          {selected && (
                            <motion.span
                              layoutId="song-simple-duration-active"
                              transition={BEUI_SPRING_SNAPPY}
                              className="absolute inset-0 rounded-full bg-[#1e222e] border border-white/[0.1] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]"
                            />
                          )}
                          <span className="relative z-10">{formatDurationChip(sec, isZh)}</span>
                        </button>
                      )
                    })}
                    <span aria-hidden="true" className="w-px h-3.5 bg-white/[0.12] mx-1 shrink-0" />
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={isZh ? '自定义时长秒数' : 'Custom duration seconds'}
                      value={durationDraft}
                      onFocus={() => {
                        durationEditingRef.current = true
                      }}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^\d.]/g, '')
                        setDurationDraft(raw)
                        if (!raw.trim() && (isAceStep || isAceMusic)) {
                          setDurationSec(-1)
                        }
                      }}
                      onBlur={(e) => {
                        durationEditingRef.current = false
                        commitDurationDraft(e.target.value)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur()
                        }
                      }}
                      placeholder={isZh ? '秒' : 'sec'}
                      title={isZh ? `输入 10–${maxDurationSec} 任意秒数（支持小数）` : `Enter any duration 10–${maxDurationSec}s`}
                      className="w-12 h-full pr-2 rounded-r-full border-0 bg-transparent text-center font-mono-tabular text-[11px] text-[#e7eaf2] placeholder:text-[#7c8497] focus:outline-none"
                    />
                  </div>
                </div>
                )}

                <div className="shrink-0 pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    {bothSongEnginesReady ? (
                      <SlidingTabs<SongEngineId>
                        layoutId="song-engine-tabs"
                        ariaLabel={txt(COPY.a11y.songEngineTabs, isZh)}
                        size="sm"
                        soundEnabled={soundEnabled}
                        value={effectiveSongModel}
                        onChange={(eng) => handleSwitchSongEngine(eng)}
                        activeTextClassName="text-amber-200"
                        className="font-mono-tabular [&_button]:px-2"
                        options={songEngineOptions}
                      />
                    ) : attachedSong ? (
                      <span className="text-[11.5px] text-[#7c8497]">
                        {isZh
                          ? '移除附加歌曲即可切回「写新歌」'
                          : 'Detach song to write a brand-new track'}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2 ml-auto shrink-0">
                  {generating ? (
                    <div className="flex items-center gap-2.5 h-10 pl-3 pr-2 rounded-full bg-status-amber-bg border border-status-amber-border min-w-0 max-w-full">
                      <StatusIcon status="syncing" size={16} decorative className="text-status-amber-ink shrink-0" />
                      <div className="flex flex-col min-w-[128px] max-w-[220px] flex-1 pr-1">
                        <div className="flex items-center justify-between gap-2 font-mono-tabular text-[11px] font-medium text-status-amber-ink leading-tight min-w-0">
                          <span
                            className="min-w-0 flex-1"
                            title={songTask.stage || (isZh ? '谱曲与演唱中' : 'Composing')}
                          >
                            <TextShimmer className="block max-w-full truncate text-[11px] leading-tight">
                              {songTask.stage || (isZh ? '谱曲与演唱中' : 'Composing')}
                            </TextShimmer>
                          </span>
                          <span className="shrink-0">{elapsed.toFixed(1)}s</span>
                        </div>
                        <div className="w-full h-1 mt-1 rounded-full bg-black/10 dark:bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-amber-400 transition-all duration-300"
                            style={{
                              width: `${Math.max(8, Math.min(100, songTask.percent || 12))}%`,
                            }}
                          />
                        </div>
                      </div>
                      <PillButton
                        size="xs"
                        variant="danger"
                        soundEnabled={soundEnabled}
                        onClick={() => {
                          abortRef.current?.abort()
                          void apiPost('/api/local/addons/task-cancel', {}).catch((err) => {
                            onNotify(
                              isZh
                                ? `停止后台任务失败：${err instanceof Error ? err.message : String(err)}`
                                : `Cancel failed: ${err instanceof Error ? err.message : String(err)}`,
                              'warning',
                            )
                          })
                        }}
                      >
                        {isZh ? '取消' : 'Cancel'}
                      </PillButton>
                    </div>
                  ) : attachedSong ? (
                    <PillButton
                      variant="primary"
                      size="md"
                      disabled={agentPlanning || !simpleIdea.trim()}
                      sound="spark"
                      soundEnabled={soundEnabled}
                      onClick={() => void handlePlanUnifiedCommand()}
                      className="h-9 px-4 text-[12.5px]"
                    >
                      {agentPlanning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{isZh ? '解析指令' : 'Run Command'}</span>
                      <kbd className="font-mono-tabular text-[10.5px] px-1.5 py-0.5 rounded-md bg-current/12 text-current opacity-80">
                        {modEnterShortcutLabel()}
                      </kbd>
                    </PillButton>
                  ) : backend.checked && !songReady ? (
                    <PillButton
                      variant="primary"
                      size="md"
                      sound="spark"
                      soundEnabled={soundEnabled}
                      onClick={() => onOpenSettings('song')}
                      className="h-9 px-4 text-[12.5px]"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isZh ? '先下载写歌模型' : 'Download Song Model'}</span>
                    </PillButton>
                  ) : (
                    <PillButton
                      variant="primary"
                      size="md"
                      disabled={aiComposing}
                      sound="spark"
                      soundEnabled={soundEnabled}
                      onClick={handleSimpleDirectGenerate}
                      title={
                        isZh
                          ? '首次加载与生成整首歌曲约需 1–3 分钟，可在后台运行'
                          : 'First load & generation typically takes 1–3 min and runs in background'
                      }
                      className="h-9 px-4 text-[12.5px]"
                    >
                      <Music2 className="w-3.5 h-3.5" />
                      <span>
                        {aiComposing
                          ? isZh
                            ? '编排中…'
                            : 'Drafting…'
                          : isZh
                            ? '生成歌曲'
                            : 'Generate Song'}
                      </span>
                      <kbd className="font-mono-tabular text-[10.5px] px-1.5 py-0.5 rounded-md bg-current/12 text-current opacity-80">
                        {modEnterShortcutLabel()}
                      </kbd>
                    </PillButton>
                  )}
                  </div>
                </div>
              </ConcentricCard>
              </div>
            ) : (
              <div
                key="song-mode-custom"
                className="flex flex-col lg:flex-1 lg:min-h-0"
              >
            {/* CARD 1: STYLE & ARRANGEMENT (Custom Mode, smoothly collapses when Lyrics is expanded) */}
            <AnimatePresence initial={false}>
            {!lyricsExpanded && (
            <motion.div
              key="song-style-card"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={BEUI_SPRING_SHEET}
              className={`overflow-hidden ${styleExpanded ? 'lg:flex-1 lg:min-h-0 flex flex-col' : 'shrink-0'}`}
            >
            <div className={`pb-2.5 xl:pb-3 ${styleExpanded ? 'lg:flex-1 lg:min-h-0 flex flex-col' : ''}`}>
            <ConcentricCard
              level="outer"
              padding="none"
              className={`p-3.5 xl:p-4 space-y-2 ${styleExpanded ? 'lg:flex-1 lg:min-h-0 flex flex-col' : 'shrink-0'}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SlidingTabs<'simple' | 'custom'>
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
                    activeTextClassName="text-amber-200"
                    className="shrink-0"
                    options={[
                      { value: 'simple', label: isZh ? '灵感写歌' : 'Simple' },
                      { value: 'custom', label: isZh ? '专业模式' : 'Custom' },
                    ]}
                  />
                </div>

                {isAceStep ? (
                  <SlidingTabs<SongRoute>
                    layoutId="song-route-tabs"
                    ariaLabel={txt(COPY.a11y.songOpTabs, isZh)}
                    size="xs"
                    soundEnabled={soundEnabled}
                    value={effectiveRoute}
                    onChange={(nextRoute) => {
                      if (nextRoute === 'repaint') {
                        setRepaintMode('aggressive')
                        setRepaintStrength(0.85)
                        if (repaintStart >= repaintEnd) {
                          const maxDur = Math.max(5, Math.round(sourceSongDuration || 20))
                          setRepaintStart(0)
                          setRepaintEnd(Math.min(20, maxDur))
                        }
                      } else if (nextRoute === 'extend') {
                        // Official ACE-Step 1.5 sweet spot for seamless outpainting/extend
                        setRepaintMode('balanced')
                        setRepaintStrength(0.65)
                      }
                      setExtendDraftPending(false)
                      setExtendTuneOpen(false)
                      setRoute(nextRoute)
                    }}
                    activeTextClassName="text-amber-200"
                    options={[
                      { value: 'text2music', label: isZh ? '写歌' : 'Write' },
                      { value: 'cover', label: isZh ? '换风' : 'Cover' },
                      { value: 'repaint', label: isZh ? '重绘' : 'Repaint' },
                      { value: 'extend', label: isZh ? '续写' : 'Extend' },
                    ]}
                  />
                ) : (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {STYLE_CHIPS.slice(0, 4).map((chip) => {
                      const p = isZh ? chip.promptZh : chip.promptEn
                      const active = stylePrompt === p
                      return (
                        <button
                          key={chip.labelEn}
                          type="button"
                          onClick={() => {
                            playUiSound('tick', soundEnabled)
                            setAiDraftTitle('')
                            setStylePrompt(p)
                          }}
                          className={`h-6 px-2.5 rounded-full text-[11px] border transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-400/15 text-amber-200 border-amber-400/40'
                              : 'bg-white/[0.03] text-[#8c93a4] border-white/[0.07] hover:text-[#e7eaf2] hover:border-white/[0.14]'
                          }`}
                        >
                          {isZh ? chip.labelZh : chip.labelEn}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className={`flex flex-col gap-1.5 ${styleExpanded ? 'lg:flex-1 lg:min-h-0' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium text-[#9aa1b2]">
                    {isZh ? '风格与编曲描述' : 'Style & Arrangement'}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        setPromptLibOpen(true)
                      }}
                      className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-medium border bg-amber-500/10 text-amber-300 border-amber-400/25 hover:bg-amber-500/20 transition-colors cursor-pointer"
                    >
                      <BookOpen className="w-3 h-3" />
                      <span>{isZh ? '灵感库' : 'Library'}</span>
                    </button>
                    <MorphPopover open={tagPickerOpen} onOpenChange={setTagPickerOpen}>
                      <MorphPopoverTrigger>
                        <button
                          type="button"
                          onClick={() => playUiSound('tap', soundEnabled)}
                          className={`shrink-0 inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                            tagPickerOpen
                              ? 'bg-amber-500/15 text-amber-200 border-amber-400/40'
                              : 'bg-white/[0.04] text-[#b4bac8] border-white/[0.08] hover:bg-white/[0.08] hover:text-white'
                          }`}
                        >
                          <Tags className="w-3 h-3 text-amber-400/90" />
                          <span>{isZh ? '分类风格标签' : 'Style Tags'}</span>
                        </button>
                      </MorphPopoverTrigger>
                      <MorphPopoverContent
                        side="bottom"
                        align="end"
                        sideOffset={8}
                        radius={20}
                        clampToMain
                        className="w-[432px] max-w-[calc(100vw-264px)] subtle-scroll bg-[#13161f]/98 backdrop-blur-2xl border-white/[0.11] p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="text-[13px] font-semibold text-[#f4f5f8]">
                              {isZh ? '分类风格标签' : 'Categorized Style Tags'}
                            </div>
                            <div className="text-[11px] text-[#7f8798]">
                              {isZh ? '点击即拼入风格提示词，再点移除' : 'Click to toggle tags in your style prompt'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setTagPickerOpen(false)}
                            className="w-7 h-7 rounded-full flex items-center justify-center text-[#8d95a7] hover:text-white hover:bg-white/[0.08] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {STYLE_TAG_GROUPS.map((grp) => (
                          <div key={grp.id} className="space-y-1.5">
                            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6f778a]">
                              {isZh ? grp.labelZh : grp.labelEn}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {grp.tags.map((t) => {
                                const lbl = isZh ? t.zh : t.en
                                const active = stylePrompt.toLowerCase().includes(lbl.toLowerCase())
                                return (
                                  <button
                                    key={t.en}
                                    type="button"
                                    onClick={() => toggleStyleTag(lbl)}
                                    className={`h-6.5 px-2.5 rounded-full text-[11px] border transition-colors cursor-pointer ${
                                      active
                                        ? 'bg-amber-500/18 border-amber-400/45 text-amber-200'
                                        : 'bg-[#0b0d12] border-white/[0.08] text-[#9ea5b6] hover:text-white hover:border-white/[0.16]'
                                    }`}
                                  >
                                    {lbl}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        ))}
                      </MorphPopoverContent>
                    </MorphPopover>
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
                      className={`inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                        styleExpanded
                          ? 'bg-amber-500/15 text-amber-200 border-amber-400/40'
                          : 'bg-white/[0.04] text-[#9ea5b6] border-white/[0.08] hover:bg-white/[0.08] hover:text-white'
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
                  </div>
                </div>
                <motion.div
                  initial={false}
                  animate={{ height: styleExpanded ? 'auto' : isAceStep && effectiveRoute !== 'text2music' ? 48 : 56 }}
                  transition={BEUI_SPRING_SHEET}
                  className={`overflow-hidden rounded-2xl bg-[#0b0d12] border border-white/[0.09] focus-within:border-amber-400/45 transition-colors ${
                    styleExpanded ? 'flex-1 min-h-[140px]' : ''
                  }`}
                >
                  <textarea
                    aria-label={txt(COPY.a11y.songStylePrompt, isZh)}
                    value={stylePrompt}
                    onChange={(e) => {
                      setAiDraftTitle('')
                      setStylePrompt(e.target.value)
                    }}
                    placeholder={
                      isZh
                        ? '风格与编曲描述：如温暖治愈的中文流行民谣，清澈女声，木吉他与柔和弦乐…'
                        : 'Style & arrangement: e.g. Warm acoustic pop ballad, clear female vocal, guitar…'
                    }
                    className="w-full h-full px-3.5 py-2 bg-transparent text-[12.5px] leading-relaxed text-[#f4f5f8] placeholder:text-[#5b6273] focus:outline-none resize-none subtle-scroll"
                  />
                </motion.div>
              </div>

              {/* Compact Source Song Bar + Interactive Draggable Waveform Selector (ACE-Step cover/repaint/extend) */}
              <AnimatePresence initial={false}>
              {isAceStep && effectiveRoute !== 'text2music' && (
                <motion.div
                  key="song-source-panel"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={BEUI_SPRING_SHEET}
                  className="overflow-hidden"
                >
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
                  className={`px-3.5 py-2 rounded-2xl border transition-colors space-y-1.5 ${
                    draggingSource
                      ? 'bg-amber-500/10 border-amber-400/50 border-dashed'
                      : 'bg-[#0b0d12] border-white/[0.08]'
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
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-amber-300">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>{isZh ? '正在载入原曲…' : 'Uploading track…'}</span>
                        </span>
                      ) : sourceSongUrl ? (
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                          <span
                            title={sourceSongName}
                            className="text-[12px] font-medium text-[#e7eaf2] truncate max-w-[165px]"
                          >
                            {sourceSongName || (isZh ? '已载入原曲' : 'Source Track')}
                          </span>
                          {sourceSongDuration > 0 && (
                            <span className="font-mono-tabular text-[10.5px] text-[#7c8497] shrink-0">
                              {formatTimecode(sourceSongDuration)}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => sourceFileInputRef.current?.click()}
                            className="text-[11px] text-amber-300/90 hover:text-amber-200 underline cursor-pointer shrink-0 ml-0.5"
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
                            }}
                            className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[#7c8497] hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => sourceFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.09] text-[11.5px] font-medium text-[#d7dce8] cursor-pointer transition-colors"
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
                            className={`h-6 px-2.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                              extendGoal === g.id || (extendGoal === 'auto' && g.id === 'section')
                                ? 'bg-status-amber-bg text-status-amber-ink shadow-xs'
                                : 'text-ink-secondary hover:text-ink-primary'
                            }`}
                          >
                            {isZh ? g.zh : g.en}
                          </button>
                        ))}
                      </div>
                    ) : effectiveRoute === 'cover' ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] text-ink-muted">{isZh ? '保真' : 'Fidelity'}</span>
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
                        <span className="text-[11px] text-[#8d95a7]">{isZh ? '起点' : 'Start'}</span>
                        <AdaptiveStepper
                          size="sm"
                          min={0}
                          max={360}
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
                        <span className="text-[11px] text-[#8d95a7]">{isZh ? '终点' : 'End'}</span>
                        <AdaptiveStepper
                          size="sm"
                          min={1}
                          max={360}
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
                        <Select
                         
                          value={repaintMode}
                          onValueChange={(v) => setRepaintMode(v as RepaintMode)}
                          className="w-[92px]"
                        >
                          <SelectTrigger
                            aria-label={isZh ? '重绘模式' : 'Repaint Mode'}
                            className="h-8 px-2.5 bg-[#141720] border-white/[0.08] text-[11px] text-[#e7eaf2]"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="min-w-[110px]">
                            <SelectItem value="balanced">{isZh ? '平衡' : 'Balanced'}</SelectItem>
                            <SelectItem value="conservative">{isZh ? '保守' : 'Conservative'}</SelectItem>
                            <SelectItem value="aggressive">{isZh ? '激进' : 'Aggressive'}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>

                  {/* Quick Instrumental Timbre-Swap Presets (Cover) */}
                  {effectiveRoute === 'cover' && (
                    <div className="pt-1.5 border-t border-white/[0.06] flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] text-[#7c8497] shrink-0 mr-0.5">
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
                            className={`h-6 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                              active
                                ? 'bg-amber-500/18 border-amber-400/45 text-amber-200'
                                : 'bg-white/[0.04] border-white/[0.08] text-[#9ea5b6] hover:text-white hover:border-white/[0.16]'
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
                          <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                            {formatTimecode(repaintStart)}
                          </span>
                          {isZh ? ' 续写 → 预计 ' : ' → '}
                          <span className="font-semibold text-ink-primary">
                            {formatTimecode(extendTargetSec)}
                          </span>
                          {extendManualOffset !== 0 && (
                            <span
                              className={`ml-1.5 text-[10.5px] ${
                                Math.abs(extendManualOffset) >= 30
                                  ? 'text-amber-600 dark:text-amber-300 font-medium'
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
                            className="inline-flex items-center gap-1 h-6.5 px-2.5 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default text-[11px] font-medium text-ink-primary transition-colors cursor-pointer"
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
                            className={`inline-flex items-center gap-1 h-6.5 px-2.5 rounded-full border text-[11px] font-medium transition-colors cursor-pointer ${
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
                        accent="emerald"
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
                        <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-ink-muted px-0.5">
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
                            className="font-medium text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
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
                                  <span className="text-[11px] text-ink-muted shrink-0 mr-0.5">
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
                                      className={`h-6 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                                        Math.abs(repaintStart - sourceVocalGaps.lastMatchedEnd) <= 0.4
                                          ? 'bg-emerald-500/18 border-emerald-500/40 text-emerald-700 dark:text-emerald-200'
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
                                      className={`h-6 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                                        Math.abs(repaintStart - (sourceSongDuration - 2)) <= 0.4
                                          ? 'bg-emerald-500/18 border-emerald-500/40 text-emerald-700 dark:text-emerald-200'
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
                                          className={`h-6 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                                            active
                                              ? 'bg-emerald-500/18 border-emerald-500/40 text-emerald-700 dark:text-emerald-200'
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
                                  <span className="text-[11px] text-ink-muted mr-0.5">
                                    {isZh ? '总长微调' : 'Length'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      playUiSound('tick', soundEnabled)
                                      setExtendManualOffset((v) => v - 15)
                                    }}
                                    className="h-6 px-2 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default font-mono-tabular text-[11px] text-ink-secondary hover:text-ink-primary cursor-pointer"
                                  >
                                    -15s
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      playUiSound('tick', soundEnabled)
                                      setExtendManualOffset((v) => v + 15)
                                    }}
                                    className="h-6 px-2 rounded-full bg-surface-inner hover:bg-surface-hover border border-border-default font-mono-tabular text-[11px] text-ink-secondary hover:text-ink-primary cursor-pointer"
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
                                      className="text-[11px] text-ink-muted hover:text-ink-primary underline cursor-pointer ml-1"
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
                                        onNotify(err instanceof Error ? err.message : String(err), 'error')
                                      } finally {
                                        setExtendingLyrics(false)
                                      }
                                    }}
                                    className="text-[11px] font-medium text-status-amber-ink hover:underline cursor-pointer disabled:opacity-45"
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
                                  sourceSongItem?.modelId === 'ace_music_q4'
                                    ? isZh
                                      ? '原曲来自 ACE Music，续写由 ACE-Step 1.5 完成'
                                      : 'Source: ACE Music, extended with ACE-Step 1.5'
                                    : '',
                                ].filter(Boolean)
                                if (!notes.length) return null
                                return (
                                  <p className="text-[11px] text-ink-muted leading-relaxed">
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
                        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-status-amber-bg border border-status-amber-border text-[11.5px] text-status-amber-ink">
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
                          <span className="text-[11px] text-[#8d95a7] shrink-0">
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
                                className={`h-6 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-purple-500/20 border-purple-400/50 text-purple-200'
                                    : 'bg-white/[0.04] border-white/[0.08] text-[#9ea5b6] hover:text-white hover:border-purple-400/35'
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
                      <p className="text-[11px] text-[#7c8497] leading-snug">
                        {isZh
                          ? '选区外原样保留 · 改词保留整首歌词 · 多音字写「柏{百}」'
                          : 'Outside stays intact · Keep full lyrics when editing · Polyphone: 柏{百}'}
                      </p>
                    </>
                  )}
                </div>
                </motion.div>
              )}
              </AnimatePresence>

              {/* Compact controls: Language + Duration on left; Instrumental + Arrangement grouped right (wraps cleanly, zero overlap) */}
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  {(isAceStep || isAceMusic) && (
                    <Select
                     
                      value={language}
                      onValueChange={(v) =>
                        setLanguage(v as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
                      }
                      className="w-[88px] shrink-0"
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
                        className="h-8 px-3 gap-1 bg-[#0b0d12] border-white/[0.08] text-[11.5px] text-[#e7eaf2]"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="min-w-[120px]">
                        <SelectItem value="zh">{isZh ? '普通话' : 'Mandarin'}</SelectItem>
                        <SelectItem value="yue">{isZh ? '粤语' : 'Cantonese'}</SelectItem>
                        <SelectItem value="en">English</SelectItem>
                        <SelectItem value="ja">日本語</SelectItem>
                        <SelectItem value="ko">{isZh ? '韩语' : 'Korean'}</SelectItem>
                        <SelectItem value="auto">{isZh ? '自动语种' : 'Auto'}</SelectItem>
                      </SelectContent>
                    </Select>
                  )}

                  {(!isAceStep || effectiveRoute === 'text2music') && (
                    <div
                      title={
                        isAceMusic
                          ? isZh
                            ? '「自动」由模型写完 [outro] 自然收尾，不再按固定秒数硬截断；指定时长适合需要严格卡点的场景'
                            : 'Auto lets the model generate until its natural ending token without hard cutoff'
                          : isZh
                            ? '带歌词人声建议 ≥45s（留出前奏与主副歌展开空间）；过短容易只哼唱'
                            : 'Vocal songs work best at ≥45s so intro & chorus unfold cleanly'
                      }
                      className="inline-flex items-center h-8 rounded-full bg-[#0b0d12] p-0.5 border border-white/[0.07] shrink-0"
                    >
                      {durationOptions.map((sec) => {
                        const selected = durationSec === sec
                        return (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => {
                              playUiSound('switch', soundEnabled)
                              setDurationSec(sec)
                            }}
                            className={`relative h-full px-1.5 rounded-full font-mono-tabular text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                              selected
                                ? 'text-amber-200'
                                : 'text-[#848c9f] hover:text-white'
                            }`}
                          >
                            {selected && (
                              <motion.span
                                layoutId="song-custom-duration-active"
                                transition={BEUI_SPRING_SNAPPY}
                                className="absolute inset-0 rounded-full bg-[#1e222e] border border-white/[0.1] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]"
                              />
                            )}
                            <span className="relative z-10">{formatDurationChip(sec, isZh)}</span>
                          </button>
                        )
                      })}
                      <span aria-hidden="true" className="w-px h-3.5 bg-white/[0.12] mx-1 shrink-0" />
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={isZh ? '自定义时长秒数' : 'Custom duration seconds'}
                        value={durationDraft}
                        onFocus={() => {
                          durationEditingRef.current = true
                        }}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^\d.]/g, '')
                          setDurationDraft(raw)
                          if (!raw.trim() && (isAceStep || isAceMusic)) {
                            setDurationSec(-1)
                          }
                        }}
                        onBlur={(e) => {
                          durationEditingRef.current = false
                          commitDurationDraft(e.target.value)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur()
                          }
                        }}
                        placeholder={isZh ? '秒' : 'sec'}
                        title={isZh ? `输入 10–${maxDurationSec} 任意秒数（支持小数）` : `Enter any duration 10–${maxDurationSec}s`}
                        className="w-12 h-full pr-1.5 rounded-r-full border-0 bg-transparent text-center font-mono-tabular text-[11px] text-[#e7eaf2] placeholder:text-[#7c8497] focus:outline-none"
                      />
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                  {supportsInstrumental && (
                    <button
                      type="button"
                      aria-pressed={instrumental}
                      onClick={() => {
                        playUiSound('switch', soundEnabled)
                        setInstrumental((v) => !v)
                      }}
                      title={
                        isZh
                          ? '完整曲式纯器乐 · 支持原曲换音色；如需视频垫乐/循环素材请去「音效与配乐」'
                          : 'Full-structure instrumental · supports re-voicing; use SFX & Scoring for beds/loops'
                      }
                      className={`inline-flex items-center gap-1 h-8 px-3 rounded-full text-[11px] font-medium border transition-colors cursor-pointer select-none whitespace-nowrap shrink-0 ${
                        instrumental
                          ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                          : 'bg-[#0b0d12] border-white/[0.08] text-[#9aa1b2] hover:text-white hover:border-white/[0.16]'
                      }`}
                    >
                      <Music2 className="w-3 h-3 shrink-0" />
                      <span>{isZh ? '纯音乐' : 'Inst.'}</span>
                    </button>
                  )}

                  <button
                    ref={composerMode === 'custom' ? tuneBtnRef : undefined}
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={tuneOpen}
                    onClick={() => {
                      playUiSound('tap', soundEnabled)
                      setTuneOpen((v) => !v)
                    }}
                    className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      tuneOpen || hasCustomTuning
                        ? 'bg-amber-500/12 text-amber-200 border-amber-400/35'
                        : 'bg-white/[0.04] text-[#b4bac8] border-white/[0.08] hover:bg-white/[0.07] hover:text-white'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400/90" />
                    <span>{isZh ? '编曲微调' : 'Arrangement'}</span>
                    {isAceStep && bpm.trim() && (
                      <span className="font-mono-tabular text-[10.5px] text-amber-300">
                        {bpm}BPM
                      </span>
                    )}
                  </button>
                </div>
              </div>
            </ConcentricCard>
            </div>
            </motion.div>
            )}
            </AnimatePresence>

            {/* CARD 2: LYRICS COMPOSER (stays visible during extend fine-tune so lyrics never vanish!) */}
            {(() => {
              const lyricsBodyCollapsed = styleExpanded
              return (
            <ConcentricCard
              level="outer"
              padding="none"
              className={`flex flex-col p-3.5 xl:p-4 ${
                lyricsBodyCollapsed
                  ? 'shrink-0 py-2.5 xl:py-3'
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
                  <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                    {isZh ? '歌词编排' : 'Lyrics'}
                  </h2>
                  <PillButton
                    variant="secondary"
                    size="xs"
                    disabled={aiComposing || generating}
                    soundEnabled={soundEnabled}
                    onClick={() => handleAiCompose(stylePrompt || simpleIdea, false, false)}
                  >
                    {aiComposing ? (
                      <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                    ) : (
                      <Wand2 className="w-3 h-3 text-amber-400" />
                    )}
                    <span>{isZh ? 'AI 写词' : 'AI Lyrics'}</span>
                  </PillButton>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    title={
                      isZh
                        ? '实际演唱歌词字数（不含 [verse] 等结构标记）'
                        : 'Singable lyrics count (excluding section tags)'
                    }
                    className="font-mono-tabular text-[11.5px] text-[#757e92]"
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
                    className={`inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                      lyricsExpanded
                        ? 'bg-amber-500/15 text-amber-200 border-amber-400/40'
                        : 'bg-white/[0.04] text-[#9ea5b6] border-white/[0.08] hover:bg-white/[0.08] hover:text-white'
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
                    className="h-6 px-2.5 rounded-full bg-white/[0.04] hover:bg-amber-400/14 hover:text-amber-200 border border-white/[0.07] hover:border-amber-400/30 text-[11px] text-[#9ea5b6] transition-colors cursor-pointer disabled:opacity-40"
                  >
                    {isZh ? item.zh : item.en}
                  </motion.button>
                ))}
              </div>

              {effectiveRoute === 'extend' && extendDraftPending && (
                <div className="shrink-0 mb-2.5 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-status-amber-bg border border-status-amber-border text-[11.5px] text-status-amber-ink">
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

              <div className="lg:flex-1 lg:min-h-[84px] xl:min-h-[104px] 2xl:min-h-[156px] flex flex-col rounded-2xl bg-[#0b0d12] border border-white/[0.08] focus-within:border-amber-400/45 transition-colors p-3 mb-2">
                {supportsInstrumental && instrumental ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center py-6 text-[#7c8497] space-y-1.5">
                    <Music2 className="w-6 h-6 text-amber-400/60" />
                    <div className="text-[13px] font-medium text-[#cfd5e2]">
                      {isZh ? '纯音乐模式（无歌词人声）' : 'Instrumental Mode (No Vocals)'}
                    </div>
                    <p className="text-[11.5px] text-[#6d7588]">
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
                    onChange={(e) => {
                      setAiDraftTitle('')
                      setLyrics(e.target.value)
                    }}
                    placeholder={isZh ? DEFAULT_LYRICS_ZH : DEFAULT_LYRICS_EN}
                    className="w-full lg:flex-1 lg:min-h-[68px] xl:min-h-[84px] 2xl:min-h-[132px] bg-transparent text-[14px] xl:text-[14.5px] leading-relaxed text-[#f4f5f8] placeholder:text-[#7c8599] focus:outline-none resize-none"
                  />
                )}
              </div>
              </motion.div>
              )}
              </AnimatePresence>

              <div className={`shrink-0 flex flex-wrap items-center justify-between gap-3 ${styleExpanded || (effectiveRoute === 'extend' && extendTuneOpen && !lyricsExpanded) ? 'pt-0 border-t-0' : 'pt-2.5 border-t border-white/[0.06]'}`}>
                <div className="flex items-center gap-2 flex-wrap">
                  {bothSongEnginesReady ? (
                    <SlidingTabs<SongEngineId>
                      layoutId="song-engine-tabs"
                      ariaLabel={txt(COPY.a11y.songEngineTabs, isZh)}
                      size="sm"
                      soundEnabled={soundEnabled}
                      value={effectiveSongModel}
                      onChange={(eng) => handleSwitchSongEngine(eng)}
                      activeTextClassName="text-amber-200"
                      className="font-mono-tabular [&_button]:px-2"
                      options={songEngineOptions}
                    />
                  ) : (
                    <span className="text-[11.5px] text-[#7c8497]">
                      {!(supportsInstrumental && instrumental) && (isZh ? '带唱建议 ≥45s' : 'Vocals ≥45s')}
                      {isAceMusic && (
                        <>
                          {!(supportsInstrumental && instrumental) ? ' · ' : ''}
                          <a
                            href="https://acemusic.ai"
                            target="_blank"
                            rel="noreferrer"
                            className="text-amber-400 hover:underline"
                          >
                            ACE Music
                          </a>
                        </>
                      )}
                    </span>
                  )}
                </div>

                {generating ? (
                  <div className="flex items-center gap-2.5 h-10 pl-3 pr-2 rounded-full bg-status-amber-bg border border-status-amber-border min-w-0 max-w-full">
                    <StatusIcon status="syncing" size={16} decorative className="text-status-amber-ink shrink-0" />
                    <div className="flex flex-col min-w-[128px] max-w-[220px] flex-1 pr-1">
                      <div className="flex items-center justify-between gap-2 font-mono-tabular text-[11px] font-medium text-status-amber-ink leading-tight min-w-0">
                        <span
                          className="min-w-0 flex-1"
                          title={songTask.stage || (isZh ? '谱曲与演唱中' : 'Composing')}
                        >
                          <TextShimmer className="block max-w-full truncate text-[11px] leading-tight">
                            {songTask.stage || (isZh ? '谱曲与演唱中' : 'Composing')}
                          </TextShimmer>
                        </span>
                        <span className="shrink-0">{elapsed.toFixed(1)}s</span>
                      </div>
                      <div className="w-full h-1 mt-1 rounded-full bg-black/10 dark:bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-400 transition-all duration-300"
                          style={{
                            width: `${Math.max(8, Math.min(100, songTask.percent || 12))}%`,
                          }}
                        />
                      </div>
                    </div>
                    <PillButton
                      size="xs"
                      variant="danger"
                      soundEnabled={soundEnabled}
                      onClick={() => {
                        abortRef.current?.abort()
                        void apiPost('/api/local/addons/task-cancel', {}).catch((err) => {
                          onNotify(
                            isZh
                              ? `停止后台任务失败：${err instanceof Error ? err.message : String(err)}`
                              : `Cancel failed: ${err instanceof Error ? err.message : String(err)}`,
                            'warning',
                          )
                        })
                      }}
                    >
                      {isZh ? '取消' : 'Cancel'}
                    </PillButton>
                  </div>
                ) : backend.checked && !songReady ? (
                  <PillButton
                    variant="primary"
                    size="md"
                    sound="spark"
                    soundEnabled={soundEnabled}
                    onClick={() => onOpenSettings('song')}
                    className="h-9 px-4 text-[12.5px]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isZh ? '先下载写歌模型' : 'Download Song Model'}</span>
                  </PillButton>
                ) : (
                  <PillButton
                    variant="primary"
                    size="md"
                    sound="spark"
                    disabled={extendingLyrics}
                    soundEnabled={soundEnabled}
                    onClick={() => handleGenerateSong()}
                    className="h-9 px-4 text-[12.5px]"
                  >
                    {extendingLyrics ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Music2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {effectiveRoute === 'cover'
                        ? supportsInstrumental && instrumental
                          ? isZh
                            ? '换音色纯音乐重奏'
                            : 'Re-voice Instrumental'
                          : isZh
                            ? '生成换风翻唱'
                            : 'Generate Cover'
                        : effectiveRoute === 'extend'
                          ? extendingLyrics
                            ? isZh
                              ? 'AI 续词中…'
                              : 'Drafting…'
                            : extendDraftPending
                              ? isZh
                                ? '确认续写加长'
                                : 'Confirm Extend'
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
                                ? isZh
                                  ? 'AI 续词并预览'
                                  : 'Draft Lyrics First'
                                : isZh
                                  ? '执行续写加长'
                                  : 'Extend Song'
                          : effectiveRoute === 'repaint'
                            ? isZh
                              ? '执行局部重绘'
                              : 'Run Repaint'
                            : supportsInstrumental && instrumental
                              ? isZh
                                ? '生成纯音乐'
                                : 'Generate Instrumental'
                                : isZh
                                  ? '生成完整歌曲'
                                  : 'Generate Song'}
                    </span>
                    <kbd className="font-mono-tabular text-[10.5px] px-1.5 py-0.5 rounded-md bg-current/12 text-current opacity-80">
                      {modEnterShortcutLabel()}
                    </kbd>
                  </PillButton>
                )}
              </div>
            </ConcentricCard>
              )
            })()}
              </div>
            )}
          </div>

          {/* ==================== RIGHT COLUMN: FULL-HEIGHT SONG OUTPUT CARD ==================== */}
          <div className="lg:col-span-5 lg:h-full lg:min-h-0 flex flex-col">
            <ConcentricCard
              level="outer"
              padding="none"
              className="lg:h-full lg:min-h-0 flex flex-col overflow-hidden"
            >
              <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-white/[0.06]">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-display text-[15px] font-semibold text-[#f4f5f8]">
                    {isZh ? '歌曲试听' : 'Generated Songs'}
                  </h2>
                  {state.songHistory.length > 0 && (
                    <span className="font-mono-tabular text-[11.5px] text-ink-muted">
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
                      className={`inline-flex items-center gap-1 h-6 px-2 rounded-full text-[10.5px] border transition-colors cursor-pointer ${
                        songListFilter === 'like'
                          ? 'bg-amber-500/15 border-amber-400/40 text-amber-300 font-medium'
                          : 'bg-white/[0.04] border-white/[0.07] text-ink-muted hover:text-ink-primary'
                      }`}
                    >
                      <ThumbsUp className="w-2.5 h-2.5" />
                      <span>{isZh ? '喜欢' : 'Liked'}</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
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
                  <PillButton
                    variant="secondary"
                    size="xs"
                    disabled={importingSong}
                    soundEnabled={soundEnabled}
                    onClick={() => triggerLibraryImport('none')}
                  >
                    {importingSong ? (
                      <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                    ) : (
                      <Upload className="w-3 h-3 text-amber-400" />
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
                      <Trash2 className="w-3 h-3" />
                      <span>{isZh ? '清空' : 'Clear'}</span>
                    </PillButton>
                  )}
                </div>
              </div>

              <div
                ref={songListRef}
                className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3 subtle-scroll"
              >
                {state.songHistory.length === 0 ? (
                  <div className="py-12 px-5 rounded-2xl bg-[#0b0d12] border border-dashed border-white/[0.09] text-center">
                    <Music2 className="w-7 h-7 text-amber-400/60 mx-auto mb-2.5" />
                    <div className="text-[13.5px] font-medium text-[#d5dae6]">
                      {isZh ? '还没有生成的歌曲' : 'No songs generated yet'}
                    </div>
                    <p className="text-[12px] text-[#767f92] mt-1.5 leading-relaxed">
                      {composerMode === 'simple'
                        ? isZh
                          ? `在左侧写下一句话灵感或曲风描述，按 ${modEnterShortcutLabel()} 即可生成完整歌曲；想自己写歌词可切到「专业模式」。`
                          : `Describe a one-line idea or style on the left and press ${modEnterShortcutLabel()} to compose; switch to Custom mode to write lyrics yourself.`
                        : isZh
                          ? `挑选曲风预设、写下 [verse] 与 [chorus] 歌词，按 ${modEnterShortcutLabel()} 即可本地生成完整带人声立体声歌曲。`
                          : `Pick a style chip, write [verse] and [chorus] lyrics, and press ${modEnterShortcutLabel()} to compose a full vocal track.`}
                    </p>
                  </div>
                ) : (
                  <AnimatePresence initial={false}>
                    {state.songHistory
                      .filter((s) => (songListFilter === 'like' ? s.rating === 'like' : true))
                      .map((item) => {
                      const isThisActive = player.track?.id === item.id
                      const isThisPlaying = isThisActive && player.isPlaying
                      const isExpanded = item.id === effectiveExpandedSongId
                      const displayTitle =
                        (item.title || '').trim() ||
                        deriveSongTitle(item.lyrics, item.stylePrompt, isZh)
                      const coverThumb = item.coverUrl || state.defaultSongMetadata?.coverUrl
                      const previewLyrics = stripLyricPronunciationHints(item.lyrics)
                        .replace(/\[[^\]]+\]/g, ' ')
                        .replace(/\s+/g, ' ')
                        .trim()
                      if (!isExpanded) {
                        const modelShort = formatSongModelBadge(item.modelId, isZh)
                        const metaLine = [
                          modelShort,
                          item.bpm != null ? `${item.bpm} BPM` : '',
                          `${item.duration.toFixed(0)}s`,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                        return (
                          <motion.div
                            key={item.id}
                            data-song-card-id={item.id}
                            layout="position"
                            initial={{ opacity: 0, y: -8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.98 }}
                            transition={BEUI_SPRING_SNAPPY}
                            draggable
                            onDragStart={(e) => {
                              const dt = (e as unknown as React.DragEvent).dataTransfer
                              dt?.setData('application/x-sonora-song-id', item.id)
                              if (dt) dt.effectAllowed = 'copy'
                            }}
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              playUiSound('tick', soundEnabled)
                              setExpandedSongId(item.id)
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                setExpandedSongId(item.id)
                              }
                            }}
                            className={`group flex items-center gap-3 px-2.5 py-2 rounded-xl border transition-colors cursor-pointer ${
                              isThisActive
                                ? 'bg-amber-500/[0.08] border-amber-400/35 hover:bg-amber-500/[0.12]'
                                : 'bg-white/[0.025] hover:bg-white/[0.05] border-transparent hover:border-white/[0.08]'
                            }`}
                          >
                            {coverThumb ? (
                              <img
                                src={coverThumb}
                                alt=""
                                className="w-10 h-10 rounded-lg object-cover shrink-0 border border-white/[0.08]"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-lg bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-ink-muted shrink-0">
                                <Music2 className="w-4 h-4" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div
                                className={`flex items-center gap-1.5 text-[13px] font-medium truncate ${
                                  isThisActive ? 'text-amber-600 dark:text-amber-300' : 'text-ink-primary'
                                }`}
                              >
                                <span className="truncate">{displayTitle}</span>
                                {item.rating === 'like' && (
                                  <ThumbsUp className="w-3 h-3 text-amber-400 shrink-0" />
                                )}
                              </div>
                              <div className="font-mono-tabular text-[11px] text-ink-muted truncate mt-0.5">
                                {metaLine}
                              </div>
                            </div>
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
                            >
                              <DropdownMenu sound={soundEnabled}>
                                <DropdownMenuTrigger>
                                  <button
                                    type="button"
                                    disabled={Boolean(exportingKeys[`song:${item.id}`])}
                                    aria-label={isZh ? `导出 ${displayTitle}` : `Export ${displayTitle}`}
                                    title={isZh ? '快捷导出 WAV / MP3 / FLAC' : 'Quick Export WAV / MP3 / FLAC'}
                                    onClick={(e) => e.stopPropagation()}
                                    className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-amber-300 hover:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    {exportingKeys[`song:${item.id}`] ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Download className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-48 bg-surface-card border border-border-strong">
                                  {(
                                    [
                                      { fmt: 'wav' as const, zh: 'WAV（无损 · 文字标签）', en: 'WAV (lossless · tags)' },
                                      { fmt: 'mp3' as const, zh: 'MP3 320k（含封面）', en: 'MP3 320k (cover)' },
                                      { fmt: 'flac' as const, zh: 'FLAC（无损 · 含封面）', en: 'FLAC (lossless · cover)' },
                                    ]
                                  ).map((opt) => (
                                    <DropdownMenuItem
                                      key={opt.fmt}
                                      disabled={Boolean(exportingKeys[`song:${item.id}`])}
                                      onSelect={() => {
                                        const expKey = `song:${item.id}`
                                        if (exportingKeys[expKey]) return
                                        setExportingKeys((p) => ({ ...p, [expKey]: true }))
                                        playUiSound('tap', soundEnabled)
                                        exportSongWithMetadata({
                                          audioUrl: item.audioUrl,
                                          format: opt.fmt,
                                          title: displayTitle,
                                          artist: item.artist,
                                          album: item.album,
                                          year: item.year,
                                          genre: item.genre,
                                          comment: item.comment,
                                          coverUrl: coverThumb,
                                          fallbackStem: `sonora_song_${item.id}`,
                                        })
                                          .then((res) =>
                                            onNotify(
                                              res.savedPath
                                                ? isZh
                                                  ? `已保存至 ${res.filename || res.savedPath}`
                                                  : `Saved ${res.filename || res.savedPath}`
                                                : isZh
                                                  ? `已导出 ${opt.fmt.toUpperCase()}`
                                                  : `Exported ${opt.fmt.toUpperCase()}`,
                                              'success',
                                              res.savedPath
                                                ? {
                                                    label: revealInFolderLabel(isZh),
                                                    onClick: () => {
                                                      revealExportedPath(res.savedPath).catch((err) =>
                                                        onNotify(formatDesktopError(err, isZh), 'error'),
                                                      )
                                                    },
                                                  }
                                                : undefined,
                                            ),
                                          )
                                          .catch((err) =>
                                            onNotify(formatDesktopError(err, isZh), 'error'),
                                          )
                                          .finally(() =>
                                            setExportingKeys((p) => {
                                              const next = { ...p }
                                              delete next[expKey]
                                              return next
                                            }),
                                          )
                                      }}
                                    >
                                      <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                                      <span>{isZh ? opt.zh : opt.en}</span>
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                            <button
                              type="button"
                              aria-label={isThisPlaying ? (isZh ? '暂停' : 'Pause') : isZh ? '播放' : 'Play'}
                              onClick={(e) => {
                                e.stopPropagation()
                                if (isThisActive) {
                                  onTogglePlay()
                                  return
                                }
                                onPlayTrack({
                                  id: item.id,
                                  url: item.audioUrl,
                                  title: displayTitle,
                                  subtitle: item.stylePrompt,
                                  coverUrl: coverThumb,
                                  prompt: item.stylePrompt,
                                  duration: item.duration,
                                  source: 'song',
                                  lyrics: item.lyrics,
                                  language: item.language,
                                  lyricTimings: item.lyricTimings,
                                  lyricTimingMode: item.lyricTimingMode,
                                })
                              }}
                              className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                                isThisActive
                                  ? 'bg-amber-500 text-[#090b10]'
                                  : 'bg-white/[0.06] hover:bg-amber-500 text-ink-secondary hover:text-[#090b10]'
                              }`}
                            >
                              {isThisPlaying ? (
                                <Pause className="w-3.5 h-3.5 fill-current" />
                              ) : (
                                <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
                              )}
                            </button>
                          </motion.div>
                        )
                      }
                      return (
                        <motion.div
                          key={item.id}
                          data-song-card-id={item.id}
                          layout="position"
                          initial={{ opacity: 0, y: -12, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.96 }}
                          transition={BEUI_SPRING_SNAPPY}
                          className={`rounded-2xl border transition-colors ${
                            isThisActive
                              ? 'bg-[#171b26] border-amber-400/35 ring-1 ring-amber-400/15'
                              : 'bg-[#141720] border-white/[0.07] hover:border-white/[0.12]'
                          }`}
                        >
                          <div
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('application/x-sonora-song-id', item.id)
                              e.dataTransfer.effectAllowed = 'copy'
                            }}
                            className="p-4"
                          >
                          <div className="flex items-start justify-between gap-2.5 mb-2.5">
                            {onUpdateSongMeta ? (
                              <button
                                type="button"
                                title={isZh ? '编辑歌曲信息 / 更换封面' : 'Edit song info / cover'}
                                aria-label={isZh ? '编辑歌曲信息' : 'Edit song info'}
                                onClick={() => {
                                  playUiSound('switch', soundEnabled)
                                  setMetaTarget(item)
                                }}
                                className="relative w-10 h-10 rounded-lg overflow-hidden shrink-0 border border-white/[0.08] mt-0.5 bg-surface-inner flex items-center justify-center text-ink-muted hover:text-amber-400 hover:border-amber-400/60 hover:ring-1 hover:ring-amber-400/25 transition-all cursor-pointer group/cover"
                              >
                                {coverThumb ? (
                                  <img
                                    src={coverThumb}
                                    alt=""
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Disc3 className="w-4.5 h-4.5" />
                                )}
                              </button>
                            ) : coverThumb ? (
                              <img
                                src={coverThumb}
                                alt=""
                                className="w-10 h-10 rounded-lg object-cover shrink-0 border border-white/[0.08] mt-0.5"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-lg shrink-0 border border-white/[0.08] mt-0.5 bg-surface-inner flex items-center justify-center text-ink-muted">
                                <Disc3 className="w-4.5 h-4.5" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[13.5px] font-semibold text-ink-primary truncate">
                                  {displayTitle}
                                </span>
                                {item.instrumental && (
                                  <span className="text-[10.5px] px-1.5 py-0.5 rounded-lg bg-surface-inner text-ink-secondary border border-border-subtle shrink-0">
                                    {isZh ? '纯音乐' : 'Instrumental'}
                                  </span>
                                )}
                                {item.route === 'repaint' && (
                                  <span className="text-[10.5px] px-1.5 py-0.5 rounded-lg bg-status-amber-bg text-status-amber-ink border border-status-amber-border shrink-0">
                                    {isZh ? '重绘' : 'Repaint'}
                                  </span>
                                )}
                                {item.route === 'extend' && (
                                  <span className="text-[10.5px] px-1.5 py-0.5 rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 shrink-0">
                                    {isZh ? '续写' : 'Extended'}
                                  </span>
                                )}
                                {(() => {
                                  const missed = analyzeMissedLyrics(item)
                                  if (!missed) return null
                                  const label =
                                    missed.tailUnmatchedCount >= 2
                                      ? isZh
                                        ? `尾段疑似漏词 ${missed.tailUnmatchedCount} 句`
                                        : `${missed.tailUnmatchedCount} tail lines missed`
                                      : isZh
                                        ? `疑似漏唱 ${missed.unmatchedCount} 句`
                                        : `${missed.unmatchedCount} lines unmatched`
                                  return (
                                    <span
                                      title={
                                        isZh
                                          ? `Qwen3-ASR 未在对应位置检测到 ${missed.unmatchedCount} 句歌词（其中尾段连续 ${missed.tailUnmatchedCount} 句），可能是模型漏唱、唱偏或时间被压缩，建议试听确认。`
                                          : `ASR did not match ${missed.unmatchedCount} lines (${missed.tailUnmatchedCount} at the tail); consider auditioning to confirm.`
                                      }
                                      className="inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded-lg bg-status-amber-bg text-status-amber-ink border border-status-amber-border shrink-0 whitespace-nowrap"
                                    >
                                      <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                      <span>{label}</span>
                                    </span>
                                  )
                                })()}
                              </div>
                              <div className="flex items-center gap-x-1.5 gap-y-0.5 flex-wrap mt-1 font-mono-tabular text-[11px] text-ink-muted">
                                {[
                                  formatSongModelBadge(item.modelId, isZh),
                                  `${item.duration.toFixed(0)}s`,
                                  item.bpm != null ? `${item.bpm} BPM` : '',
                                  item.keyscale || '',
                                ]
                                  .filter(Boolean)
                                  .map((seg, idx, arr) => (
                                    <span key={`${seg}-${idx}`} className="whitespace-nowrap">
                                      {seg}
                                      {idx < arr.length - 1 ? ' ·' : ''}
                                    </span>
                                  ))}
                              </div>
                              {item.stylePrompt && (
                                <p
                                  title={item.stylePrompt}
                                  className="text-[11px] text-[#7c8497] mt-1 line-clamp-1"
                                >
                                  {isZh ? '提示词：' : 'Prompt: '}
                                  {item.stylePrompt}
                                </p>
                              )}
                              {isThisActive &&
                              !item.instrumental &&
                              Boolean(previewLyrics) &&
                              (player.isPlaying || player.currentTime > 0.5) ? (
                                <SongCardLyricTicker
                                  lyrics={item.lyrics}
                                  timings={item.lyricTimings}
                                  timingMode={item.lyricTimingMode}
                                  duration={item.duration}
                                  currentTime={player.currentTime}
                                  isPlaying={player.isPlaying}
                                  isZh={isZh}
                                  onSeek={(t) => onSeek(t)}
                                />
                              ) : (
                                <p className="mt-1.5 text-[12px] text-[#9ea5b6] line-clamp-2 leading-relaxed">
                                  {previewLyrics ||
                                    (item.modelId === 'imported'
                                      ? isZh
                                        ? '已导入音频（可点下方「换音色 / 纯伴奏 / 乐谱」）'
                                        : 'Imported audio (ready for Re-voice / Inst. / Score)'
                                      : isZh
                                        ? '纯音乐作品'
                                        : 'Instrumental track')}
                                </p>
                              )}
                            </div>
                            {formatSongTimestamp(item, isZh) && (
                              <span
                                title={isZh ? '歌曲生成时间（最新排在最顶）' : 'Generated time (newest first)'}
                                className="font-mono-tabular text-[11px] text-[#7c8497] shrink-0 whitespace-nowrap"
                              >
                                {formatSongTimestamp(item, isZh)}
                              </span>
                            )}
                          </div>

                          <WaveformPlayer
                            audioUrl={item.audioUrl}
                            duration={item.duration}
                            isActive={isThisActive}
                            isPlaying={isThisActive && player.isPlaying}
                            currentTime={isThisActive ? player.currentTime : 0}
                            soundEnabled={soundEnabled}
                            onPlayPause={() =>
                              isThisActive
                                ? onTogglePlay()
                                : onPlayTrack({
                                    id: item.id,
                                    url: item.audioUrl,
                                    title: displayTitle,
                                    subtitle: item.stylePrompt,
                                    coverUrl: coverThumb,
                                    prompt: item.stylePrompt,
                                    duration: item.duration,
                                    source: 'song',
                                    lyrics: item.lyrics,
                                    language: item.language,
                                    lyricTimings: item.lyricTimings,
                                    lyricTimingMode: item.lyricTimingMode,
                                  })
                            }
                            onSeek={(t) =>
                              isThisActive
                                ? onSeek(t)
                                : onPlayTrack(
                                    {
                                      id: item.id,
                                      url: item.audioUrl,
                                      title: displayTitle,
                                      subtitle: item.stylePrompt,
                                      coverUrl: coverThumb,
                                      prompt: item.stylePrompt,
                                      duration: item.duration,
                                      source: 'song',
                                      lyrics: item.lyrics,
                                      language: item.language,
                                      lyricTimings: item.lyricTimings,
                                      lyricTimingMode: item.lyricTimingMode,
                                    },
                                    t,
                                  )
                            }
                          />

                          <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-1.5 mt-3 pt-2.5 border-t border-border-subtle">
                            <div className="flex items-center justify-between xl:justify-start gap-0 min-w-0">
                              <button
                                type="button"
                                onClick={() => {
                                  playUiSound('switch', soundEnabled)
                                  if (attachedSongId === item.id) {
                                    setAttachedSongId(null)
                                    setAgentPlan(null)
                                  } else {
                                    userPickedModeRef.current = true
                                    setLyricsExpanded(false)
        setStyleExpanded(false)
                                    setComposerMode('simple')
                                    setAttachedSongId(item.id)
                                    setAgentPlan(null)
                                  }
                                }}
                                title={
                                  attachedSongId === item.id
                                    ? isZh
                                      ? '点击取消附加'
                                      : 'Click to detach'
                                    : isZh
                                      ? '附加到左侧灵感框，用自然语言改编'
                                      : 'Attach to composer box'
                                }
                                className={`inline-flex items-center justify-center gap-0.5 xl:gap-1 h-7 rounded-full px-0.5 xl:px-2 text-[10.5px] xl:text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer border ${
                                  attachedSongId === item.id
                                    ? 'bg-status-amber-bg text-status-amber-ink border-status-amber-border'
                                    : 'bg-transparent border-transparent text-ink-secondary hover:text-ink-primary hover:bg-surface-hover'
                                }`}
                              >
                                {attachedSongId === item.id ? (
                                  <Check className="w-3 h-3 shrink-0" />
                                ) : (
                                  <Plus className="w-3 h-3 text-amber-400 shrink-0" />
                                )}
                                <span>
                                  {attachedSongId === item.id
                                    ? isZh
                                      ? '已附加'
                                      : 'Attached'
                                    : isZh
                                      ? '附加'
                                      : 'Attach'}
                                </span>
                              </button>
                              {!item.instrumental && (
                                <PillButton
                                  size="xs"
                                  variant="ghost"
                                  disabled={Boolean(separatingIds[item.id])}
                                  soundEnabled={soundEnabled}
                                  onClick={() => handleSeparateSong(item, '2stem')}
                                  title={isZh ? '提取纯伴奏与人声 (BS-RoFormer 2 轨)' : 'Extract pure backing track (2-stem)'}
                                  className="px-1.5 xl:px-2 text-[11px] whitespace-nowrap gap-1"
                                >
                                  {separatingIds[item.id] ? (
                                    <Loader2 className="w-3 h-3 animate-spin text-emerald-400 shrink-0" />
                                  ) : (
                                    <Disc3 className="w-3 h-3 text-emerald-400 shrink-0" />
                                  )}
                                  <span>{isZh ? '纯伴奏' : 'Inst.'}</span>
                                </PillButton>
                              )}
                              {onOpenScore && (
                                <PillButton
                                  size="xs"
                                  variant="ghost"
                                  soundEnabled={soundEnabled}
                                  onClick={() =>
                                    onOpenScore({
                                      songId: item.id,
                                      title: displayTitle,
                                      audioUrl: item.audioUrl,
                                      initialAbc: item.abcScore || '',
                                    })
                                  }
                                  title={isZh ? '查看 / 扒谱 (ABC 五线谱)' : 'View / transcribe ABC score'}
                                  className="px-1.5 xl:px-2 text-[11px] whitespace-nowrap gap-1"
                                >
                                  <FileMusic className="w-3 h-3 text-sky-400 shrink-0" />
                                  <span>{isZh ? '乐谱' : 'Score'}</span>
                                </PillButton>
                              )}
                            </div>

                            <div className="flex items-center justify-end gap-1 xl:ml-auto shrink-0 pl-2">
                              <button
                                type="button"
                                aria-label={isZh ? '喜欢' : 'Like'}
                                title={isZh ? '标记喜欢' : 'Like track'}
                                onClick={() => {
                                  playUiSound('tap', soundEnabled)
                                  setState((prev) => ({
                                    ...prev,
                                    songHistory: prev.songHistory.map((s) =>
                                      s.id === item.id
                                        ? { ...s, rating: s.rating === 'like' ? undefined : 'like' }
                                        : s,
                                    ),
                                  }))
                                }}
                                className={`w-6.5 h-6.5 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
                                  item.rating === 'like'
                                    ? 'bg-amber-500/18 text-amber-300'
                                    : 'text-ink-muted hover:text-amber-300 hover:bg-white/[0.07]'
                                }`}
                              >
                                <ThumbsUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                aria-label={isZh ? '不喜欢' : 'Dislike'}
                                title={isZh ? '标记不喜欢' : 'Dislike track'}
                                onClick={() => {
                                  playUiSound('tap', soundEnabled)
                                  setState((prev) => ({
                                    ...prev,
                                    songHistory: prev.songHistory.map((s) =>
                                      s.id === item.id
                                        ? { ...s, rating: s.rating === 'dislike' ? undefined : 'dislike' }
                                        : s,
                                    ),
                                  }))
                                }}
                                className={`w-6.5 h-6.5 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
                                  item.rating === 'dislike'
                                    ? 'bg-rose-500/18 text-rose-300'
                                    : 'text-ink-muted hover:text-rose-300 hover:bg-white/[0.07]'
                                }`}
                              >
                                <ThumbsDown className="w-3 h-3" />
                              </button>
                              <div className="flex items-center gap-1.5 shrink-0">
                              <DropdownMenu sound={soundEnabled}>
                                <DropdownMenuTrigger>
                                  <PillButton
                                    size="xs"
                                    variant="ghost"
                                    disabled={Boolean(exportingKeys[`song:${item.id}`])}
                                    soundEnabled={soundEnabled}
                                    aria-label={isZh ? '导出音频' : 'Export audio'}
                                    title={isZh ? '导出 WAV / MP3 / FLAC' : 'Export WAV / MP3 / FLAC'}
                                    className="px-2 text-[11px] gap-1 whitespace-nowrap shrink-0"
                                  >
                                    {exportingKeys[`song:${item.id}`] ? (
                                      <Loader2 className="w-3 h-3 shrink-0 animate-spin" />
                                    ) : (
                                      <Download className="w-3 h-3 shrink-0" />
                                    )}
                                    <span>
                                      {exportingKeys[`song:${item.id}`]
                                        ? isZh
                                          ? '导出中…'
                                          : 'Exporting…'
                                        : isZh
                                          ? '导出'
                                          : 'Export'}
                                    </span>
                                  </PillButton>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-48 bg-surface-card border border-border-strong">
                                  {(
                                    [
                                      { fmt: 'wav' as const, zh: 'WAV（无损 · 文字标签）', en: 'WAV (lossless · tags)' },
                                      { fmt: 'mp3' as const, zh: 'MP3 320k（含封面）', en: 'MP3 320k (cover)' },
                                      { fmt: 'flac' as const, zh: 'FLAC（无损 · 含封面）', en: 'FLAC (lossless · cover)' },
                                    ]
                                  ).map((opt) => (
                                    <DropdownMenuItem
                                      key={opt.fmt}
                                      disabled={Boolean(exportingKeys[`song:${item.id}`])}
                                      onSelect={() => {
                                        const expKey = `song:${item.id}`
                                        if (exportingKeys[expKey]) return
                                        setExportingKeys((p) => ({ ...p, [expKey]: true }))
                                        playUiSound('tap', soundEnabled)
                                        exportSongWithMetadata({
                                          audioUrl: item.audioUrl,
                                          format: opt.fmt,
                                          title: displayTitle,
                                          artist: item.artist,
                                          album: item.album,
                                          year: item.year,
                                          genre: item.genre,
                                          comment: item.comment,
                                          coverUrl: coverThumb,
                                          fallbackStem: `sonora_song_${item.id}`,
                                        })
                                          .then((res) =>
                                            onNotify(
                                              res.savedPath
                                                ? isZh
                                                  ? `已保存至 ${res.filename || res.savedPath}`
                                                  : `Saved ${res.filename || res.savedPath}`
                                                : isZh
                                                  ? `已导出 ${opt.fmt.toUpperCase()}`
                                                  : `Exported ${opt.fmt.toUpperCase()}`,
                                              'success',
                                              res.savedPath
                                                ? {
                                                    label: revealInFolderLabel(isZh),
                                                    onClick: () => {
                                                      revealExportedPath(res.savedPath).catch((err) =>
                                                        onNotify(formatDesktopError(err, isZh), 'error'),
                                                      )
                                                    },
                                                  }
                                                : undefined,
                                            ),
                                          )
                                          .catch((err) =>
                                            onNotify(formatDesktopError(err, isZh), 'error'),
                                          )
                                          .finally(() =>
                                            setExportingKeys((p) => {
                                              const next = { ...p }
                                              delete next[expKey]
                                              return next
                                            }),
                                          )
                                      }}
                                    >
                                      <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                                      <span>{isZh ? opt.zh : opt.en}</span>
                                    </DropdownMenuItem>
                                  ))}
                                  {(() => {
                                    if (item.instrumental) return null
                                    const gaps = analyzeSongVocalGaps(item.lyricTimings, item.duration)
                                    if (
                                      gaps.lastMatchedEnd == null ||
                                      gaps.tailGapSec == null ||
                                      gaps.tailGapSec < 8
                                    ) {
                                      return null
                                    }
                                    const trimEnd = Math.min(item.duration, gaps.lastMatchedEnd + 3.0)
                                    const expKey = `song:${item.id}`
                                    return (
                                      <>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                          disabled={Boolean(exportingKeys[expKey])}
                                          onSelect={() => {
                                            if (exportingKeys[expKey]) return
                                            setExportingKeys((p) => ({ ...p, [expKey]: true }))
                                            playUiSound('tap', soundEnabled)
                                            exportSongWithMetadata({
                                              audioUrl: item.audioUrl,
                                              format: 'mp3',
                                              title: `${displayTitle}${isZh ? ' (精剪)' : ' (Trim)'}`,
                                              artist: item.artist,
                                              album: item.album,
                                              year: item.year,
                                              genre: item.genre,
                                              comment: item.comment,
                                              coverUrl: coverThumb,
                                              fallbackStem: `sonora_song_${item.id}_trim`,
                                              trimEndSec: trimEnd,
                                              fadeOutSec: 2.5,
                                            })
                                              .then((res) =>
                                                onNotify(
                                                  res.savedPath
                                                    ? isZh
                                                      ? `已裁剪导出 ${res.filename || res.savedPath}`
                                                      : `Saved trimmed ${res.filename || res.savedPath}`
                                                    : isZh
                                                      ? `已裁剪尾奏至 ${formatTimecode(trimEnd)}`
                                                      : `Trimmed tail to ${formatTimecode(trimEnd)}`,
                                                  'success',
                                                  res.savedPath
                                                    ? {
                                                        label: revealInFolderLabel(isZh),
                                                        onClick: () => {
                                                          revealExportedPath(res.savedPath).catch((err) =>
                                                            onNotify(
                                                              err instanceof Error ? err.message : String(err),
                                                              'error',
                                                            ),
                                                          )
                                                        },
                                                      }
                                                    : undefined,
                                                ),
                                              )
                                              .catch((err) =>
                                                onNotify(
                                                  err instanceof Error ? err.message : String(err),
                                                  'error',
                                                ),
                                              )
                                              .finally(() =>
                                                setExportingKeys((p) => {
                                                  const next = { ...p }
                                                  delete next[expKey]
                                                  return next
                                                }),
                                              )
                                          }}
                                        >
                                          <Download className="w-3.5 h-3.5 mr-2 text-amber-400" />
                                          <span>
                                            {isZh
                                              ? `裁剪尾奏导出 MP3（留 ${formatTimecode(trimEnd)}）`
                                              : `Trim Tail MP3 (${formatTimecode(trimEnd)})`}
                                          </span>
                                        </DropdownMenuItem>
                                      </>
                                    )
                                  })()}
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    onSelect={() => {
                                      playUiSound('tap', soundEnabled)
                                      revealExportedPath().catch((err) =>
                                        onNotify(
                                          err instanceof Error ? err.message : String(err),
                                          'error',
                                        ),
                                      )
                                    }}
                                  >
                                    <FolderOpen className="w-3.5 h-3.5 mr-2 text-ink-muted" />
                                    <span>{isZh ? '打开导出文件夹' : 'Open Export Folder'}</span>
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                              <DropdownMenu sound={soundEnabled}>
                                <DropdownMenuTrigger>
                                  <button
                                    type="button"
                                    aria-label={isZh ? '更多歌曲操作' : 'More song actions'}
                                    className="w-7 h-7 rounded-full flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover cursor-pointer transition-colors"
                                  >
                                    <MoreHorizontal className="w-4 h-4" />
                                  </button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-52 bg-surface-card border border-border-strong">
                                  {onUpdateSongMeta && (
                                    <>
                                      <DropdownMenuItem
                                        onSelect={() => {
                                          playUiSound('switch', soundEnabled)
                                          setMetaTarget(item)
                                        }}
                                      >
                                        <SlidersHorizontal className="w-3.5 h-3.5 mr-2 text-amber-400" />
                                        {isZh ? '编辑歌曲信息' : 'Edit Song Info'}
                                      </DropdownMenuItem>
                                      <DropdownMenuSeparator />
                                    </>
                                  )}
                                  <DropdownMenuItem
                                    onSelect={() => {
                                      playUiSound('switch', soundEnabled)
                                      void handleStartRevoice(item)
                                    }}
                                  >
                                    <Music2 className="w-3.5 h-3.5 mr-2 text-amber-400" />
                                    {isZh ? '换音色重奏' : 'Re-voice Instrument'}
                                  </DropdownMenuItem>
                                  {onSendSongToCover && (
                                    <DropdownMenuItem
                                      onSelect={() => {
                                        playUiSound('switch', soundEnabled)
                                        onSendSongToCover(
                                          item.audioUrl,
                                          displayTitle,
                                          item.duration,
                                        )
                                      }}
                                    >
                                      <Mic2 className="w-3.5 h-3.5 mr-2 text-amber-400" />
                                      {isZh ? 'AI 声音翻唱' : 'AI Vocal Cover'}
                                    </DropdownMenuItem>
                                  )}
                                  {!item.instrumental && onSendSongToLyricFix && (
                                    <DropdownMenuItem
                                      onSelect={() =>
                                        onSendSongToLyricFix({
                                          id: item.id,
                                          audioUrl: item.audioUrl,
                                          title: deriveSongTitle(item.lyrics, item.stylePrompt, isZh, item.title),
                                          lyrics: item.lyrics,
                                          stylePrompt: item.stylePrompt,
                                          language: item.language,
                                          duration: item.duration,
                                          bpm: item.bpm ?? undefined,
                                          keyscale: item.keyscale,
                                          timesignature: item.timesignature,
                                          lyricTimings: item.lyricTimings,
                                          lyricTimingMode: item.lyricTimingMode,
                                        })
                                      }
                                    >
                                      <PenLine className="w-3.5 h-3.5 mr-2 text-amber-400" />
                                      {isZh ? '改词 / 纠音' : 'Fix Lyrics'}
                                    </DropdownMenuItem>
                                  )}
                                  {(isAceStep || preferredAceStepFallback) ? (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem onSelect={() => openSongForRoute(item, 'repaint')}>
                                        <Paintbrush className="w-3.5 h-3.5 mr-2 text-purple-400" />
                                        {isZh ? '局部重绘 (编曲)' : 'Repaint Section'}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem onSelect={() => openSongForRoute(item, 'extend')}>
                                        <Sparkles className="w-3.5 h-3.5 mr-2 text-emerald-400" />
                                        {isZh ? '续写延长' : 'Extend Song'}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem onSelect={() => openSongForRoute(item, 'cover')}>
                                        <Repeat2 className="w-3.5 h-3.5 mr-2 text-sky-400" />
                                        {isZh ? '风格重编 / 改词重唱' : 'Style Remix / Re-sing'}
                                      </DropdownMenuItem>
                                    </>
                                  ) : (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem disabled>
                                        <Paintbrush className="w-3.5 h-3.5 mr-2 opacity-50" />
                                        <span>
                                          {isZh ? '重绘 / 续写（需 ACE-Step 1.5）' : 'Edit / Extend (needs ACE-Step 1.5)'}
                                        </span>
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                  {!item.instrumental && (
                                    backend.stems_6_ready ? (
                                      <DropdownMenuItem
                                        disabled={Boolean(separatingIds[item.id])}
                                        onSelect={() => handleSeparateSong(item, '6stem')}
                                      >
                                        <Sparkles className="w-3.5 h-3.5 mr-2 text-emerald-400" />
                                        {isZh ? '拆 6 轨分轨' : 'Split 6 Stems'}
                                      </DropdownMenuItem>
                                    ) : (
                                      <DropdownMenuItem disabled>
                                        <Sparkles className="w-3.5 h-3.5 mr-2 opacity-50" />
                                        <span>
                                          {isZh ? '拆 6 轨分轨（需 BS-RoFormer 6 轨）' : '6 Stems (needs BS-RoFormer SW)'}
                                        </span>
                                      </DropdownMenuItem>
                                    )
                                  )}
                                  <DropdownMenuSeparator />
                                  {(() => {
                                    const vocUrl =
                                      item.vocalsUrl ||
                                      item.stems?.find((s) => s.id === 'vocals')?.url ||
                                      ''
                                    if (!vocUrl) return null
                                    return (
                                      <DropdownMenuItem
                                        onSelect={() => {
                                          playUiSound('pop', soundEnabled)
                                          setSingerModalTarget({
                                            name: isZh ? `${displayTitle} · 主唱` : `${displayTitle} · Vocal`,
                                            vocalsUrl: vocUrl,
                                            lang: item.language,
                                            duration: item.duration,
                                          })
                                        }}
                                      >
                                        <Mic2 className="w-3.5 h-3.5 mr-2 text-rose-400" />
                                        {isZh ? '提取为声优歌手' : 'Save as Singer Voice'}
                                      </DropdownMenuItem>
                                    )
                                  })()}
                                  <DropdownMenuItem
                                    onSelect={() => {
                                      const prevDraft = {
                                        composerMode,
                                        route,
                                        stylePrompt,
                                        lyrics,
                                        language,
                                        instrumental,
                                        durationSec,
                                        bpm,
                                        keyscale,
                                        timesignature,
                                        negativePrompt,
                                        seed,
                                        aiDraftTitle,
                                      }
                                      userPickedModeRef.current = true
                                      setComposerMode('custom')
                                      setRoute('text2music')
                                      setAiDraftTitle('')
                                      setStylePrompt(item.stylePrompt)
                                      setLyrics(item.lyrics === '[Instrumental]' ? '' : item.lyrics)
                                      if (
                                        item.language &&
                                        ['zh', 'yue', 'en', 'ja', 'ko', 'auto'].includes(item.language)
                                      ) {
                                        setLanguage(item.language as 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto')
                                      }
                                      if (isAceStep) {
                                        setInstrumental(Boolean(item.instrumental))
                                      }
                                      if (item.duration && item.duration > 0) {
                                        setDurationSec(Math.round(Math.max(10, Math.min(maxDurationSec, item.duration)) * 10) / 10)
                                      }
                                      setBpm(item.bpm != null ? String(item.bpm) : '')
                                      setKeyscale(item.keyscale || '')
                                      setTimesignature(item.timesignature || '')
                                      setNegativePrompt(item.negativePrompt || '')
                                      setSeed(item.seed != null ? String(item.seed) : '')
                                      onNotify(
                                        isZh ? '已复用本首歌曲的风格与歌词' : 'Reused style & lyrics',
                                        'success',
                                        {
                                          label: isZh ? '撤销' : 'Undo',
                                          onClick: () => {
                                            setComposerMode(prevDraft.composerMode)
                                            setRoute(prevDraft.route)
                                            setStylePrompt(prevDraft.stylePrompt)
                                            setLyrics(prevDraft.lyrics)
                                            setLanguage(prevDraft.language)
                                            setInstrumental(prevDraft.instrumental)
                                            setDurationSec(prevDraft.durationSec)
                                            setBpm(prevDraft.bpm)
                                            setKeyscale(prevDraft.keyscale)
                                            setTimesignature(prevDraft.timesignature)
                                            setNegativePrompt(prevDraft.negativePrompt)
                                            setSeed(prevDraft.seed)
                                            setAiDraftTitle(prevDraft.aiDraftTitle)
                                          },
                                        },
                                      )
                                    }}
                                  >
                                    <RefreshCw className="w-3.5 h-3.5 mr-2" />
                                    {isZh ? '复用参数' : 'Reuse Params'}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    tone="destructive"
                                    onSelect={() => {
                                      void (async () => {
                                        const ok = await confirmDialog({
                                          title: isZh ? `删除「${displayTitle}」？` : `Delete "${displayTitle}"?`,
                                          message: isZh
                                            ? '将从本页歌曲列表移除该记录，已导出的音频文件不受影响。'
                                            : 'Removes this entry from the list. Exported audio files remain untouched.',
                                          okLabel: isZh ? '删除' : 'Delete',
                                          danger: true,
                                        })
                                        if (!ok) return
                                        setState((prev) => ({
                                          ...prev,
                                          songHistory: prev.songHistory.filter((it) => it.id !== item.id),
                                        }))
                                        if (attachedSongId === item.id) {
                                          setAttachedSongId(null)
                                          setAgentPlan(null)
                                        } else if (agentPlan?.target_song_id === item.id) {
                                          setAgentPlan(null)
                                        }
                                        if (sourceSongId === item.id) {
                                          setSourceSongId('')
                                          setSourceSongUrl('')
                                          setSourceSongName('')
                                          setSourceSongDuration(0)
                                          setSourceOrigLyrics('')
                                        }
                                      })()
                                    }}
                                  >
                                    <Trash2 className="w-3.5 h-3.5 mr-2" />
                                    {isZh ? '删除歌曲' : 'Delete Song'}
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                              </div>
                            </div>
                          </div>

                          {((item.stems && item.stems.length > 0) || (item.vocalsUrl && item.instrumentalUrl)) && (() => {
                            const stemList =
                              item.stems && item.stems.length > 0
                                ? item.stems.map((st) => ({
                                    key: st.id,
                                    label: isZh ? st.label_zh : st.label_en,
                                    url: st.url,
                                  }))
                                : [
                                    {
                                      key: 'vocals',
                                      label: isZh ? '人声干声' : 'Vocals',
                                      url: item.vocalsUrl || '',
                                    },
                                    {
                                      key: 'inst',
                                      label: isZh ? '纯伴奏' : 'Instrumental',
                                      url: item.instrumentalUrl || '',
                                    },
                                  ]
                            const safeTitle = safeFileStem(displayTitle, item.id)
                            return (
                              <div className="mt-2.5 pt-2.5 border-t border-border-subtle space-y-2 text-[11px]">
                                <div className="flex items-center justify-between">
                                  <span className="text-ink-muted font-medium">
                                    {isZh ? `分轨 · ${stemList.length} 轨` : `Stems · ${stemList.length}`}
                                  </span>
                                </div>
                                <div
                                  className={`grid gap-1.5 ${
                                    stemList.length <= 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'
                                  }`}
                                >
                                  {stemList.map((st) => {
                                    const stId = `song-stem-${item.id}-${st.key}`
                                    const stPlaying = player.track?.id === stId && player.isPlaying
                                    const stActive = player.track?.id === stId
                                    const stemTitle = `${displayTitle} - ${st.label}`
                                    return (
                                      <div
                                        key={st.key}
                                        className={`h-8 flex items-center justify-between gap-1 pl-2.5 pr-1.5 rounded-lg transition-colors ${
                                          stActive
                                            ? 'bg-amber-400/14 text-ink-primary'
                                            : 'bg-black/[0.035] dark:bg-white/[0.04] hover:bg-black/[0.06] dark:hover:bg-white/[0.07]'
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (player.track?.id === stId) {
                                              onTogglePlay()
                                            } else {
                                              onPlayTrack({
                                                id: stId,
                                                url: st.url,
                                                title: `${displayTitle} · ${st.label}`,
                                                subtitle: st.label,
                                                duration: item.duration,
                                                source: 'song',
                                              })
                                            }
                                          }}
                                          className="min-w-0 flex-1 inline-flex items-center gap-1.5 text-ink-primary hover:text-amber-300 cursor-pointer"
                                        >
                                          {stPlaying ? (
                                            <Pause className="w-3 h-3 shrink-0 fill-current text-amber-400" />
                                          ) : (
                                            <Play className="w-3 h-3 shrink-0 fill-current text-amber-400" />
                                          )}
                                          <span className="truncate">{st.label}</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={Boolean(exportingKeys[`stem:${item.id}:${st.key}`])}
                                          aria-label={isZh ? `导出 ${stemTitle} WAV` : `Export ${stemTitle} WAV`}
                                          onClick={() => {
                                            const expKey = `stem:${item.id}:${st.key}`
                                            if (exportingKeys[expKey]) return
                                            setExportingKeys((p) => ({ ...p, [expKey]: true }))
                                            playUiSound('tap', soundEnabled)
                                            exportSongWithMetadata({
                                              audioUrl: st.url,
                                              format: 'wav',
                                              title: stemTitle,
                                              artist: item.artist,
                                              album: item.album,
                                              year: item.year,
                                              genre: item.genre,
                                              comment: item.comment,
                                              fallbackStem: `${safeTitle} - ${st.label}`,
                                            })
                                              .then((res) =>
                                                onNotify(
                                                  res.savedPath
                                                    ? isZh
                                                      ? `已保存分轨 ${res.filename || `${safeTitle} - ${st.label}.wav`}`
                                                      : `Saved stem ${res.filename || `${safeTitle} - ${st.label}.wav`}`
                                                    : isZh
                                                      ? `已导出 ${res.filename || `${safeTitle} - ${st.label}.wav`}`
                                                      : `Exported ${res.filename || `${safeTitle} - ${st.label}.wav`}`,
                                                  'success',
                                                  res.savedPath
                                                    ? {
                                                        label: revealInFolderLabel(isZh),
                                                        onClick: () => {
                                                          revealExportedPath(res.savedPath).catch((err) =>
                                                            onNotify(
                                                              err instanceof Error ? err.message : String(err),
                                                              'error',
                                                            ),
                                                          )
                                                        },
                                                      }
                                                    : undefined,
                                                ),
                                              )
                                              .catch((err) =>
                                                onNotify(
                                                  err instanceof Error ? err.message : String(err),
                                                  'error',
                                                ),
                                              )
                                              .finally(() =>
                                                setExportingKeys((p) => {
                                                  const next = { ...p }
                                                  delete next[expKey]
                                                  return next
                                                }),
                                              )
                                          }}
                                          title={isZh ? `导出 ${stemTitle}.wav` : `Export ${stemTitle}.wav`}
                                          className="w-6 h-6 shrink-0 rounded-md inline-flex items-center justify-center text-ink-muted hover:text-ink-primary hover:bg-surface-hover cursor-pointer transition-colors disabled:opacity-50"
                                        >
                                          {exportingKeys[`stem:${item.id}:${st.key}`] ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : (
                                            <Download className="w-3 h-3" />
                                          )}
                                        </button>
                                      </div>
                                    )
                                  })}
                                </div>
                              </div>
                            )
                          })()}
                          </div>
                        </motion.div>
                      )
                    })}
                  </AnimatePresence>
                )}
              </div>
            </ConcentricCard>
          </div>
        </div>
      </div>

      {tuningPopover}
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
      <PromptLibraryDrawer
        open={promptLibOpen}
        onOpenChange={setPromptLibOpen}
        locale={locale}
        soundEnabled={soundEnabled}
        currentStylePrompt={stylePrompt}
        currentLyrics={lyrics}
        currentLanguage={language}
        currentInstrumental={instrumental}
        onNotify={onNotify}
        onApplyPreset={(preset: SongPromptPreset) => {
          userPickedModeRef.current = true
          setComposerMode('custom')
          setStylePrompt(preset.stylePrompt)
          setInstrumental(Boolean(preset.instrumental))
          setLyrics(preset.instrumental ? '' : preset.lyrics)
          if (preset.language !== 'zxx') {
            setLanguage(preset.language)
          }
          if (preset.bpm != null) setBpm(String(preset.bpm))
          if (preset.keyscale) setKeyscale(preset.keyscale)
          if (preset.title) setAiDraftTitle(preset.title)
          onNotify(
            isZh ? `已套用灵感范例「${preset.title}」` : `Applied preset "${preset.title}"`,
            'success',
          )
        }}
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
    </div>
  )
}
