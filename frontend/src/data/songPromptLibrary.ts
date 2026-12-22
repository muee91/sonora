export type PromptScope = 'full' | 'style' | 'lyrics'

export function parseFlashExamples(rows: unknown): SongPromptPreset[] {
  if (!Array.isArray(rows)) throw new Error('Invalid Flash catalog')
  return rows.map(row => {
    if (!row || !['id','language','family','style','caption'].every(key =>
      typeof row[key] === 'string' && row[key].trim()) ||
      (row.lyrics != null && typeof row.lyrics !== 'string')) throw new Error('Invalid Flash example')
    const language = row.language.trim().toLowerCase()
    const instrumental = language === 'instrumental' || language === 'zxx' || !row.lyrics?.trim()
    return {
      id: 'flash-' + row.id, title: row.style + ' · ' + row.id,
      family: row.family, style: row.style, stylePrompt: row.caption,
      language: instrumental ? 'zxx' : language, instrumental,
      lyrics: instrumental ? '' : row.lyrics,
    }
  })
}

export function promptChanges(item: SongPromptPreset, scope: PromptScope) {
  const language = (['zh','yue','en','ja','ko'] as const).find(code => code === item.language) ?? ('auto' as const)
  const vocals = scope !== 'style' && (scope === 'full' || (!item.instrumental && !!item.lyrics.trim()))
  return {
    stylePrompt: scope !== 'lyrics' ? item.stylePrompt : undefined,
    lyrics: vocals ? (item.instrumental ? '' : item.lyrics) : undefined,
    instrumental: vocals ? !!item.instrumental : undefined,
    language: vocals && !item.instrumental ? language : undefined,
    metadata: scope === 'full' ? item : undefined,
  }
}

export interface SongPromptPreset {
  id: string
  title: string
  language: string
  style?: string
  family: string
  stylePrompt: string
  lyrics: string
  bpm?: number
  keyscale?: string
  instrumental?: boolean
  savedAt?: string
}

export interface AceTuning {
  enableThinking: boolean
  lmTemperature: number
  lmGuidanceScale: number
  lmTopK: number
  lmTopP: number
  lmRepetitionPenalty: number
  samplerMode: 'euler' | 'heun'
  aceSteps: number
  aceCfgSteps: number
  aceGuidanceScale: number
  aceShift: number
  retakeVariance: number
  retakeSeed: string
}

function parseAceTuning(raw: unknown): AceTuning | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  function bounded(key: string, min: number, max: number, fallback: number) {
    const value = obj[key]
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
  }
  return {
    enableThinking: obj.enableThinking !== false,
    lmTemperature: bounded('lmTemperature', .3, 1.5, .85),
    lmGuidanceScale: bounded('lmGuidanceScale', 1, 4, 2),
    lmTopK: Math.round(bounded('lmTopK', 0, 500, 0)),
    lmTopP: bounded('lmTopP', .1, 1, .9),
    lmRepetitionPenalty: bounded('lmRepetitionPenalty', .8, 1.5, 1),
    samplerMode: obj.samplerMode === 'heun' ? 'heun' : 'euler',
    aceSteps: Math.round(bounded('aceSteps', 4, 8, 8)),
    aceCfgSteps: Math.round(bounded('aceCfgSteps', 8, 60, 32)),
    aceGuidanceScale: bounded('aceGuidanceScale', 1, 15, 7),
    aceShift: bounded('aceShift', 1, 5, 3),
    retakeVariance: bounded('retakeVariance', 0, 1, 0),
    retakeSeed: /^\d{1,10}$/.test(String(obj.retakeSeed)) && Number(obj.retakeSeed) <= 2147483647
      ? String(obj.retakeSeed) : '',
  }
}

export interface PortableSongParams {
  aceTuning?: AceTuning
  version: 1
  title?: string
  stylePrompt: string
  lyrics: string
  language: string
  instrumental?: boolean
  durationSec?: number
  bpm?: number | null
  keyscale?: string
  timesignature?: string
  negativePrompt?: string
  seed?: number | null
  modelId?: string
  loraPath?: string
  loraScale?: number
}

const SAVED_PROMPTS_KEY = 'sonora.savedSongPrompts.v1'

export const CURATED_SONG_PROMPTS: SongPromptPreset[] = [
  {
    id: 'zh-folk-rain',
    title: '雨巷暖灯',
    language: 'zh',
    family: '民谣抒情',
    bpm: 82,
    keyscale: 'G major',
    stylePrompt:
      'Mandopop, warm indie acoustic folk ballad, fingerpicked steel-string guitar, subtle felt piano, soft cello pad, intimate breathy male vocal, gentle brushed snare, soft acoustic outro, gentle fade out ending',
    lyrics: `[verse]
雨滴沿着旧屋檐滑落
路灯把长街染成琥珀色
你递来一杯微烫的茉莉
说今晚的风不需要急着躲
[pre-chorus]
时间放慢了所有脚步声
远处的电车轻轻响了铃
[chorus]
就让这盏灯陪我们坐一会
把走过的路折成纸船放飞
哪怕天亮后各奔向不同方向
此刻的晚风依然温柔不悔
[verse]
窗玻璃慢慢蒙上薄白雾
你的笑声停在最轻的音符
不需要太多华丽的诺言
并肩走过便是最好的归宿
[chorus]
就让这盏灯陪我们坐一会
把走过的路折成纸船放飞
哪怕天亮后各奔向不同方向
此刻的晚风依然温柔不悔
[outro]
雨声渐渐轻下来
灯还亮着等你慢慢走
晚安这整座城市`,
  },
  {
    id: 'zh-guofeng-mist',
    title: '烟雨江南',
    language: 'zh',
    family: '国风古韵',
    bpm: 84,
    keyscale: 'D minor',
    stylePrompt:
      'Chinese guofeng ballad, expressive guzheng arpeggios, airy bamboo dizi flute, warm erhu swells, delicate frame drum, clear ethereal female vocal, lush cinematic reverb, serene instrumental outro, gentle fade out ending',
    lyrics: `[verse]
青石板沾满春雨的凉
乌篷船摇过老桥的窗
谁在岸边吹起一声短笛
把旧年的心事吹成微光
[pre-chorus]
纸伞低垂遮住半城落花
一盏清茶里浮沉着年华
[chorus]
烟雨落江南墨色未干
梦里的人呀是否还在彼岸
等风吹散重重山间的雾
再与你共看这一江春满
[bridge]
岁月如水静静流向天边
相思化作灯火点点绵延
[chorus]
烟雨落江南墨色未干
梦里的人呀是否还在彼岸
等风吹散重重山间的雾
再与你共看这一江春满
[outro]
笛声随风远去
水波轻轻晃动
一叶扁舟归于宁静`,
  },
  {
    id: 'yue-hk-neon',
    title: '弥敦道夜雨',
    language: 'yue',
    family: '港风粤语',
    bpm: 86,
    keyscale: 'A minor',
    stylePrompt:
      'Cantopop, 90s Hong Kong nostalgic pop ballad, lush cinematic strings, warm electric piano, expressive clean electric guitar solo, deep magnetic male vocal, subtle analog reverb, tender string outro, gentle fade out ending',
    lyrics: `[verse]
街灯照过旧日嘅街角
霓虹倒影落喺雨后嘅窗
巴士慢慢驶过长街尽头
我仲企喺原地回望你目光
[pre-chorus]
风吹起你留低嗰件风衣
讲过嘅话依然清晰喺心底
[chorus]
就算岁月带走咗几多以后
我都记得呢晚你嘅温柔
哪怕重逢要等下个季节
呢盏夜灯依然为你留守
[verse]
旧唱片唱到最后嘅旋律
茶餐厅仲亮着熟悉嘅黄灯
城市咁大始终有种牵挂
喺静下来嘅夜晚轻轻呼唤
[chorus]
就算岁月带走咗几多以后
我都记得呢晚你嘅温柔
哪怕重逢要等下个季节
呢盏夜灯依然为你留守
[outro]
雨势慢慢停落嚟
霓虹静静陪我归去
愿你今晚都有好梦`,
  },
  {
    id: 'en-indie-dawn',
    title: 'Paper Lanterns',
    language: 'en',
    family: 'Indie Pop',
    bpm: 96,
    keyscale: 'C major',
    stylePrompt:
      'Indie pop ballad, shimmering chorus electric guitar, warm Rhodes electric piano, punchy soft kick, round bassline, airy sincere female vocal, layered subtle harmonies, dreamy warm outro, gentle fade out ending',
    lyrics: `[verse]
Coffee cooling on the kitchen sill
Morning traffic humming down the hill
We left our jackets draped across the chair
Salt and lavender still in the air
[pre-chorus]
Every promise feels a little light
When the city turns from blue to white
[chorus]
Hold the skyline in your open hands
Let the quiet carry where it lands
We do not need to race the rising sun
Some of the best days barely have begun
[bridge]
Turn the dial low and let the chords breathe
Every little hurry falls beneath our feet
[chorus]
Hold the skyline in your open hands
Let the quiet carry where it lands
We do not need to race the rising sun
Some of the best days barely have begun
[outro]
Paper lanterns fading in the blue
Softly humming all the way back home
All the way back home`,
  },
  {
    id: 'en-acoustic-road',
    title: 'Coastline Drive',
    language: 'en',
    family: 'Folk Rock',
    bpm: 108,
    keyscale: 'E major',
    stylePrompt:
      'Warm acoustic folk rock, bright strummed acoustic guitar, Hammond organ pad, crisp tambourine, melodic bass, relaxed warm male vocal, uplifting highway atmosphere, clean resolving acoustic outro, gentle fade out ending',
    lyrics: `[verse]
Roll the windows down past mile ten
Highway curving round the bay again
Golden dust across the dashboard glass
Every worry shrinking as we pass
[chorus]
Keep driving where the pines meet sea
No map required just you and me
Salt on the breeze and a steady drum
The open road is where we belong
[outro]
Wheels slowing down at twilight
Waves rolling easy on the shore`,
  },
  {
    id: 'ja-citypop-night',
    title: '真夜中の湾岸線',
    language: 'ja',
    family: 'City Pop',
    bpm: 112,
    keyscale: 'F major',
    stylePrompt:
      'Japanese City Pop, 80s retro funk groove, crisp slap bass, bright DX7 electric piano, brass stabs, muted funk guitar, clear sparkling female vocal, glossy analog mix, smooth synth outro, gentle fade out ending',
    lyrics: `[verse]
真夜中の窓にオレンジの灯
ラジオから流れる懐かしい歌
ハンドル越しに揺れるネオン
アクセル踏めば夜がほどける
[pre-chorus]
風をつかまえてこのまま遠くへ
[chorus]
ネオンのハイウェイ走り出せ
光の波間をすべるように
忘れないでこの夜の温度
星が消えるまで踊り続けよう
[outro]
海風がそっと頬をなでる
朝焼けまでもう少しだけ`,
  },
  {
    id: 'ko-rnb-cafe',
    title: '늦은 밤 카페',
    language: 'ko',
    family: 'K-R&B',
    bpm: 88,
    keyscale: 'Eb major',
    stylePrompt:
      'Korean R&B ballad, silky Rhodes chords, finger snap groove, warm muted bass, subtle vinyl crackle, velvety soulful vocal, intimate late-night cafe vibe, delicate piano outro, gentle fade out ending',
    lyrics: `[verse]
창가에 번지는 따뜻한 불빛
식어가는 라떼 위에 고요한 밤
하루의 끝에서 너를 떠올려
조용한 노래가 흘러나올 때
[chorus]
천천히 걸어도 괜찮아 오늘 밤
너와 나 사이에 흐르는 온기
말하지 않아도 전해지는 마음
이 순간이 오래 머물기를
[outro]
불빛이 조금씩 낮아지고
부드러운 피아노만 남아`,
  },
  {
    id: 'inst-lofi-study',
    title: 'Lo-Fi 雨夜书桌',
    language: 'zxx',
    family: 'Lo-Fi 纯音乐',
    bpm: 78,
    keyscale: 'F major',
    instrumental: true,
    stylePrompt:
      'Lo-fi chillhop instrumental, no vocals, dusty vinyl crackle, soft mellow Rhodes chords, gentle boom-bap drum loop, warm deep upright bass, subtle rain ambience, relaxed late-night study mood, smooth gentle fade out ending',
    lyrics: '[Instrumental]',
  },
  {
    id: 'inst-cinematic-piano',
    title: '晨雾钢琴独奏',
    language: 'zxx',
    family: '电影配乐',
    bpm: 72,
    keyscale: 'C major',
    instrumental: true,
    stylePrompt:
      'Minimalist cinematic instrumental, no vocals, intimate felt grand piano, soft legato cello and viola swells, airy ambient hall reverb, tender hopeful dawn atmosphere, peaceful resolving cadence, gentle fade out ending',
    lyrics: '[Instrumental]',
  },
  {
    id: 'inst-jazz-lounge',
    title: '蓝调黑胶酒馆',
    language: 'zxx',
    family: '爵士轻音乐',
    bpm: 94,
    keyscale: 'Bb major',
    instrumental: true,
    stylePrompt:
      'Warm nocturnal jazz trio instrumental, no vocals, smoky brushed snare drums, walking upright bass, silky hollow-body jazz guitar melody, mellow grand piano comping, intimate club acoustics, clean resolving ending, gentle fade out ending',
    lyrics: '[Instrumental]',
  },
]

export function loadSavedSongPrompts(): SongPromptPreset[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(SAVED_PROMPTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is SongPromptPreset =>
        Boolean(item && typeof item.id === 'string' && typeof item.stylePrompt === 'string'),
    )
  } catch {
    return []
  }
}

export function saveUserSongPrompt(entry: Omit<SongPromptPreset, 'id' | 'savedAt'>): SongPromptPreset[] {
  const current = loadSavedSongPrompts()
  const created: SongPromptPreset = {
    ...entry,
    id: `saved_${Date.now()}`,
    savedAt: new Date().toLocaleDateString(),
  }
  const next = [created, ...current].slice(0, 60)
  try {
    window.localStorage.setItem(SAVED_PROMPTS_KEY, JSON.stringify(next))
  } catch {
    // ignore storage quota errors
  }
  return next
}

export function deleteSavedSongPrompt(id: string): SongPromptPreset[] {
  const next = loadSavedSongPrompts().filter((x) => x.id !== id)
  try {
    window.localStorage.setItem(SAVED_PROMPTS_KEY, JSON.stringify(next))
  } catch {
    // ignore
  }
  return next
}

export function buildPortableSongParamsJson(params: Omit<PortableSongParams, 'version'>): string {
  const payload: PortableSongParams = { version: 1, ...params }
  return JSON.stringify(payload, null, 2)
}

export function parsePortableSongParamsJson(raw: string): PortableSongParams {
  const obj = JSON.parse(raw)
  if (!obj || typeof obj !== 'object') throw new Error('参数 JSON 格式无效')
  const stylePrompt = String(obj.stylePrompt ?? obj.style_prompt ?? '').trim()
  const lyrics = String(obj.lyrics ?? '').trim()
  if (!stylePrompt) throw new Error('JSON 缺少曲风描述（stylePrompt）')
  const bpmRaw = obj.bpm
  const bpm =
    bpmRaw != null && bpmRaw !== '' && Number.isFinite(Number(bpmRaw))
      ? Math.max(40, Math.min(240, Math.round(Number(bpmRaw))))
      : null
  const durRaw = obj.durationSec ?? obj.duration_sec
  const durationSec =
    durRaw != null && Number.isFinite(Number(durRaw)) ? Number(durRaw) : undefined
  const seedRaw = obj.seed
  const seed =
    seedRaw != null && seedRaw !== '' && Number.isFinite(Number(seedRaw))
      ? Math.max(0, Math.round(Number(seedRaw)))
      : null
  const loraScaleRaw = obj.loraScale ?? obj.lora_scale
  const loraScale =
    loraScaleRaw != null && Number.isFinite(Number(loraScaleRaw))
      ? Math.max(0.1, Math.min(2.0, Number(loraScaleRaw)))
      : undefined
  return {
    version: 1,
    title: typeof obj.title === 'string' ? obj.title : undefined,
    stylePrompt,
    lyrics,
    language: typeof obj.language === 'string' ? obj.language : 'auto',
    instrumental: Boolean(obj.instrumental),
    durationSec,
    bpm,
    keyscale: typeof obj.keyscale === 'string' ? obj.keyscale : undefined,
    timesignature: typeof obj.timesignature === 'string' ? obj.timesignature : undefined,
    negativePrompt: typeof obj.negativePrompt === 'string' ? obj.negativePrompt : undefined,
    seed,
    aceTuning: parseAceTuning(obj.aceTuning),
    modelId: typeof obj.modelId === 'string' ? obj.modelId : undefined,
    loraPath: typeof obj.loraPath === 'string' ? obj.loraPath : undefined,
    loraScale,
  }
}
