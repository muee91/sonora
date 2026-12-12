import type {
  AppState,
  CastingPreset,
  EngineId,
  FxConfig,
  Project,
  StarterRecipe,
} from '../types'

export const STORAGE_KEY = 'sonora_studio_state_v1'
export const LEGACY_STORAGE_KEYS = ['gvs_v3_state', 'gvs_v2_state', 'gvs_state']

export const ROLE_COLORS = ['#f59e0b', '#38bdf8', '#10b981', '#a855f7', '#fb7185', '#14b8a6']

export const CONSENT_PHRASES: Record<string, string> = {
  'zh-CN': '我是此声音的拥有者并授权谷歌使用此声音创建语音合成模型',
  'en-US':
    'I am the owner of this voice and I consent to Google using this voice to create a synthetic voice model.',
}

export const CASTING_POOL: CastingPreset[] = [
  {
    id: 'breeze_preset_06',
    num: '06',
    lang: 'zh-CN',
    gender: 'male',
    hasRealAudio: true,
    isLocalPreset: true,
    nameZh: '沉静书卷纪实',
    nameEn: 'Scholarly Documentary',
    age: '29',
    dur: 15.3,
    audio: 'demo_audio/casting/v06.wav',
    descZh: '人文温和与克制平衡极佳，无喷麦无刺耳齿音',
    descEn: 'Warm scholarly Mandarin documentary tone.',
    persona: 'Calm, warm, scholarly Chinese male narrator around 29, studio pop-filter mic.',
  },
  {
    id: 'breeze_preset_04',
    num: '04',
    lang: 'zh-CN',
    gender: 'male',
    hasRealAudio: true,
    isLocalPreset: true,
    nameZh: '冷静克制纪实',
    nameEn: 'Poised Documentary',
    age: '32',
    dur: 15.9,
    audio: 'demo_audio/casting/v04.wav',
    descZh: '沉静干脆，情绪藏在字面之下，反差张力足',
    descEn: 'Calm, crisp Mandarin narrator.',
    persona: 'Poised, restrained Chinese male documentary narrator around 32.',
  },
  {
    id: 'breeze_preset_05',
    num: '05',
    lang: 'zh-CN',
    gender: 'male',
    hasRealAudio: true,
    isLocalPreset: true,
    nameZh: '冷峻电影旁白',
    nameEn: 'Cinema Cool',
    age: '30',
    dur: 17.7,
    audio: 'demo_audio/casting/v05.wav',
    descZh: '现代大银幕预告片质感，克制利落',
    descEn: 'Modern cinema trailer narration.',
    persona: 'Cool-headed Chinese male film narrator around 30 with quiet gravitas.',
  },
  {
    id: 'breeze_preset_01',
    num: '01',
    lang: 'zh-CN',
    gender: 'male',
    hasRealAudio: true,
    isLocalPreset: true,
    nameZh: '温暖克制叙事',
    nameEn: 'Warm Narrative',
    age: '30',
    dur: 17.7,
    audio: 'demo_audio/casting/v01.wav',
    descZh: '温润自然、娓娓道来，适合人文纪录与品牌故事',
    descEn: 'Gentle, warm Mandarin storyteller.',
    persona: 'Warm, gentle, composed Chinese male narrator around 30.',
  },
  {
    id: 'breeze_preset_02',
    num: '02',
    lang: 'zh-CN',
    gender: 'male',
    hasRealAudio: true,
    isLocalPreset: true,
    nameZh: '清亮沉静青年',
    nameEn: 'Clear Youth',
    age: '28',
    dur: 16.5,
    audio: 'demo_audio/casting/v02.wav',
    descZh: '年轻干净，贴近第一人称内心独白',
    descEn: 'Clean, youthful Mandarin voice.',
    persona: 'Clean, understated young Chinese male narrator around 28.',
  },
  {
    id: 'breeze_preset_03',
    num: '03',
    lang: 'zh-CN',
    gender: 'male',
    hasRealAudio: true,
    isLocalPreset: true,
    nameZh: '质感醇厚故事',
    nameEn: 'Rich Storyteller',
    age: '34',
    dur: 16.7,
    audio: 'demo_audio/casting/v03.wav',
    descZh: '略带胸腔温暖共鸣与历练感，不显老气',
    descEn: 'Rich chest resonance with warmth.',
    persona: 'Smooth, rich Chinese male storyteller around 34.',
  },
  {
    id: 'breeze_preset_07',
    num: '07',
    lang: 'zh-CN',
    gender: 'male',
    hasRealAudio: true,
    isLocalPreset: true,
    nameZh: '微磁克制叙事',
    nameEn: 'Subtle Velvet',
    age: '33',
    dur: 16.7,
    audio: 'demo_audio/casting/v07.wav',
    descZh: '低调绒感磁性，适合偏厚重的情感叙事',
    descEn: 'Understated velvety baritone.',
    persona: 'Restrained, grounded Chinese male narrator around 33.',
  },
  {
    id: 'breeze_preset_08',
    num: '08',
    lang: 'zh-CN',
    gender: 'male',
    hasRealAudio: true,
    isLocalPreset: true,
    nameZh: '笃定人物专访',
    nameEn: 'Broadcast Doc',
    age: '35',
    dur: 17.1,
    audio: 'demo_audio/casting/v08.wav',
    descZh: '高端纪实频道与人物专题片气质',
    descEn: 'Dignified broadcast documentary clarity.',
    persona: 'Dignified, composed Chinese male documentary narrator around 35.',
  },
  {
    id: 'breeze_preset_09',
    num: '09',
    lang: 'zh-CN',
    gender: 'male',
    hasRealAudio: true,
    isLocalPreset: true,
    nameZh: '清冷克制独白',
    nameEn: 'Cool Monologue',
    age: '27',
    dur: 16.2,
    audio: 'demo_audio/casting/v09.wav',
    descZh: '清冷疏离的旁观视角，适合冷色调情绪推进',
    descEn: 'Detached, quietly poignant young observer voice.',
    persona: 'Cool, clear, composed young Chinese male observer around 27.',
  },
  {
    id: 'recipe_zh_f_warm',
    num: 'R1',
    lang: 'zh-CN',
    gender: 'female',
    hasRealAudio: false,
    nameZh: '治愈系人文女声',
    nameEn: 'Warm Mandarin Female',
    age: '28',
    dur: 0,
    audio: null,
    descZh: '温柔知性、呼吸感自然，适合散文与品牌片',
    descEn: 'Warm, thoughtful Mandarin female voice.',
    persona:
      'Gentle, warm Chinese female narrator around 28, natural conversational breath, soft studio mic.',
  },
  {
    id: 'recipe_zh_f_drama',
    num: 'R2',
    lang: 'zh-CN',
    gender: 'female',
    hasRealAudio: false,
    nameZh: '坚韧女主独白',
    nameEn: 'Resilient Female Lead',
    age: '26',
    dur: 0,
    audio: null,
    descZh: '清亮中带着倔强与克制，适合现代短剧内心独白',
    descEn: 'Clear, quietly resilient young Mandarin female lead.',
    persona: 'Clear, poised young Chinese female lead around 26 with subtle emotional strength.',
  },
  {
    id: 'recipe_zh_m_trailer',
    num: 'R4',
    lang: 'zh-CN',
    gender: 'male',
    hasRealAudio: false,
    nameZh: '电影预告重低音',
    nameEn: 'Trailer Deep Bass',
    age: '40',
    dur: 0,
    audio: null,
    descZh: '厚重低沉、极具压迫感与悬念',
    descEn: 'Deep, resonant Mandarin baritone for trailers.',
    persona: 'Deep resonant Chinese male trailer voice around 40, slow deliberate gravity.',
  },
  {
    id: 'recipe_en_f_brand',
    num: 'R7',
    lang: 'en-US',
    gender: 'female',
    hasRealAudio: false,
    nameZh: '英文品牌女声 Elena',
    nameEn: 'Elena · Brand Launch',
    age: '31',
    dur: 0,
    audio: null,
    descZh: '标准美音品牌宣传片女声，温润现代科技感',
    descEn: 'Warm, poised US English female narrator.',
    persona: 'Warm, poised American English female narrator around 31, clean modern cinema mic.',
  },
  {
    id: 'recipe_en_m_doc',
    num: 'R9',
    lang: 'en-US',
    gender: 'male',
    hasRealAudio: false,
    nameZh: '英文纪实男声 Marcus',
    nameEn: 'Marcus · Documentary',
    age: '36',
    dur: 0,
    audio: null,
    descZh: '沉稳理性美音纪实男声，适合深度专题片',
    descEn: 'Grounded, articulate US English documentary narrator.',
    persona: 'Grounded, articulate American English male documentary narrator around 36.',
  },
]

export const STARTER_RECIPES: StarterRecipe[] = [
  {
    id: 'recipe-trailer',
    title: '电影预告旁白',
    titleEn: 'Cinema Trailer Hook',
    tag: '冷峻 · 悬疑留白',
    tagEn: 'Cinematic · Low Tension',
    mode: 'preset',
    voiceId: 'breeze_preset_05',
    text: '在所有信号中断的第七十二小时，只有这座深海监听站，收到了来自地表的回音。',
    textEn:
      'Seventy-two hours after every signal went dark, <short pause> only the abyssal station caught a reply.',
    style: '语速放慢，低沉克制，句尾留白有压迫感',
    styleEn: 'Slow cadence, deep restrained gravity, lingering pause at the end',
  },
  {
    id: 'recipe-doc',
    title: '人文纪录片旁白',
    titleEn: 'Scholarly Documentary',
    tag: '温润 · 06 号预设',
    tagEn: 'Warm · Preset #06',
    mode: 'preset',
    voiceId: 'breeze_preset_06',
    text: '有些故事，不需要大声宣讲，时间会替它说话。',
    textEn: 'Some stories never need to shout; time speaks for them.',
    style: '语速稍缓，语气平静克制，自然人文纪实',
    styleEn: 'Unhurried warm documentary tone, calm and understated',
  },
  {
    id: 'recipe-clone',
    title: '零样本声音克隆',
    titleEn: 'Zero-Shot Vocal Clone',
    tag: '上传 / 录制 5–30s',
    tagEn: 'Drop / Record 5–30s',
    mode: 'clone',
    voiceId: 'breeze_preset_06',
    text: '欢迎回到今天的频道，这段旁白完全由本地 Breeze-TTS-2 零样本克隆实时生成。',
    textEn: 'Welcome back to the channel — this clip is synthesized locally with zero-shot cloning.',
    style: '自然聊天口吻，节奏干脆利落',
    styleEn: 'Natural conversational cadence, crisp creator rhythm',
  },
]

export const ENGINE_CUES = {
  breeze: [
    { labelZh: '轻笑', labelEn: 'Chuckle', tag: '[轻笑]' },
    { labelZh: '叹气', labelEn: 'Sigh', tag: '[叹气]' },
    { labelZh: '吸气', labelEn: 'Gasp', tag: '[吸气]' },
    { labelZh: '笑', labelEn: 'Laugh', tag: '[笑]' },
    { labelZh: '咳嗽', labelEn: 'Cough', tag: '[咳嗽]' },
  ],
  gemini: [
    { labelZh: '短停顿', labelEn: 'Short Pause', tag: '<short pause>' },
    { labelZh: '长停顿', labelEn: 'Long Pause', tag: '<long pause>' },
    { labelZh: '呼吸', labelEn: 'Breath', tag: '<breath>' },
    { labelZh: '轻叹', labelEn: 'Sigh', tag: '<sigh>' },
    { labelZh: '轻笑', labelEn: 'Chuckle', tag: '<chuckle>' },
    { labelZh: '低语', labelEn: 'Whispers', tag: '<whispers>' },
  ],
}

export const QUICK_MOODS = [
  { zh: '平静克制，自然纪实', en: 'Calm, restrained documentary' },
  { zh: '电影预告张力，句尾放慢', en: 'Cinematic trailer gravity' },
  { zh: '深夜电台气声，温柔治愈', en: 'Intimate midnight airy warmth' },
  { zh: '自然聊天口吻，不播音腔', en: 'Conversational creator tone' },
  { zh: '压低声音，带有悬念感', en: 'Low hushed suspense' },
]

export const MASTERING_PRESETS: Record<
  string,
  { nameZh: string; nameEn: string; fx: FxConfig }
> = {
  clean_video: {
    nameZh: '干净视频旁白（推荐 · -14 LUFS）',
    nameEn: 'Clean Video VO (-14 LUFS)',
    fx: {
      hpfOn: true,
      hpfFreq: 85,
      fadeInMs: 40,
      deessOn: true,
      deessAmt: 25,
      levelOn: true,
      eqOn: false,
      eqLow: 1.5,
      eqHigh: -1.0,
      lufs: '-14',
    },
  },
  podcast_warm: {
    nameZh: '温暖播客与有声书（-16 LUFS）',
    nameEn: 'Warm Podcast / Audiobook (-16 LUFS)',
    fx: {
      hpfOn: true,
      hpfFreq: 75,
      fadeInMs: 35,
      deessOn: true,
      deessAmt: 30,
      levelOn: true,
      eqOn: true,
      eqLow: 2.0,
      eqHigh: -0.5,
      lufs: '-16',
    },
  },
  cinema_trailer: {
    nameZh: '电影预告片低频厚重（-14 LUFS）',
    nameEn: 'Cinema Trailer Deep (-14 LUFS)',
    fx: {
      hpfOn: true,
      hpfFreq: 60,
      fadeInMs: 30,
      deessOn: true,
      deessAmt: 20,
      levelOn: true,
      eqOn: true,
      eqLow: 3.0,
      eqHigh: 0.5,
      lufs: '-14',
    },
  },
  broadcast_ebu: {
    nameZh: '广电纪录片标准（-23 LUFS）',
    nameEn: 'Broadcast EBU R128 (-23 LUFS)',
    fx: {
      hpfOn: true,
      hpfFreq: 90,
      fadeInMs: 40,
      deessOn: true,
      deessAmt: 25,
      levelOn: true,
      eqOn: false,
      eqLow: 0.5,
      eqHigh: -0.5,
      lufs: '-23',
    },
  },
}

export function sanitizeVoiceModel(modelId?: string | null): EngineId {
  if (!modelId || modelId === 'breeze-tts-2') return 'breeze-tts-2'
  return 'gemini-3.8-flash-tts'
}

export function getDefaultProjects(): Project[] {
  return [
    {
      id: 'proj-zh-doc',
      nameZh: '演示 · 许长安纪实旁白 (ZH)',
      nameEn: 'Demo · Documentary Narration (ZH)',
      type: 'narration',
      lang: 'zh-CN',
      cast: [
        {
          roleId: 'narrator',
          roleNameZh: '主旁白 · 6号沉静书卷',
          roleNameEn: 'Lead Narrator · #06',
          voiceId: 'breeze_preset_06',
          color: '#f59e0b',
          lang: 'zh-CN',
          descZh: '29岁原生中文纪实叙事',
          descEn: '29yo Mandarin documentary narrator',
          previewAudio: 'demo_audio/casting/v06.wav',
          refAudio: 'demo_audio/casting/v06.wav',
          refText: '',
        },
      ],
      segments: [
        {
          id: 'seg-1',
          title: '01 · 离开十年',
          roleId: 'narrator',
          style: '平静舒缓，自然纪实',
          text: '许长安离开许家村十年。\n这十年，他从送货员做起，后来创办云舟集团。',
          pauseAfter: 0.35,
          selectedTake: 0,
          takes: [
            {
              label: '版本 1 ★',
              note: 'Demo',
              dur: 26.96,
              audio: 'demo_audio/takes/01_part1.wav',
              seed: 14,
              synthText:
                '许长安离开许家村十年。\n这十年，他从送货员做起，后来创办云舟集团。',
              synthStyle: '平静舒缓，自然纪实',
              synthRoleId: 'narrator',
            },
          ],
        },
        {
          id: 'seg-2',
          title: '02 · 回村之前',
          roleId: 'narrator',
          style: '沉稳克制，纪实旁白',
          text: '许长安回村之前，想过很多场面。\n他想看见最真实的家。',
          pauseAfter: 0.35,
          selectedTake: 0,
          takes: [
            {
              label: '版本 1 ★',
              note: 'Demo',
              dur: 26.97,
              audio: 'demo_audio/takes/02_part2.wav',
              seed: 41,
              synthText: '许长安回村之前，想过很多场面。\n他想看见最真实的家。',
              synthStyle: '沉稳克制，纪实旁白',
              synthRoleId: 'narrator',
            },
          ],
        },
      ],
    },
    {
      id: 'proj-zh-dialogue',
      nameZh: '演示 · 多角色剧场对白 (ZH)',
      nameEn: 'Demo · Multi-Speaker Drama (ZH)',
      type: 'dialogue',
      lang: 'zh-CN',
      cast: [
        {
          roleId: 'narrator',
          roleNameZh: '旁白 · 6号沉静书卷',
          roleNameEn: 'Narrator · #06',
          voiceId: 'breeze_preset_06',
          color: '#f59e0b',
          lang: 'zh-CN',
          descZh: '场景叙述',
          descEn: 'Scene narration',
          previewAudio: 'demo_audio/casting/v06.wav',
          refAudio: 'demo_audio/casting/v06.wav',
          refText: '',
        },
        {
          roleId: 'protagonist',
          roleNameZh: '主角 · 9号清冷独白',
          roleNameEn: 'Protagonist · #09',
          voiceId: 'breeze_preset_09',
          color: '#38bdf8',
          lang: 'zh-CN',
          descZh: '青年男声',
          descEn: 'Young male lead',
          previewAudio: 'demo_audio/casting/v09.wav',
          refAudio: 'demo_audio/casting/v09.wav',
          refText: '',
        },
      ],
      segments: [
        {
          id: 'dlg-1',
          title: '01 · 院门旁白',
          roleId: 'narrator',
          style: '平静克制',
          text: '夜色压低了老屋的瓦檐。',
          pauseAfter: 0.35,
          selectedTake: 0,
          takes: [],
        },
        {
          id: 'dlg-2',
          title: '02 · 主角回应',
          roleId: 'protagonist',
          style: '压低声音，克制隐忍',
          text: '十年没回来，门楣上的灯，还是亮着的。',
          pauseAfter: 0.4,
          selectedTake: 0,
          takes: [],
        },
      ],
    },
  ]
}

export function getDefaultState(): AppState {
  return {
    lang: 'zh',
    activeTab: 'studio',
    studioMode: 'quick',
    activeProjectId: 'proj-zh-doc',
    model: 'breeze-tts-2',
    sampleRate: 48000,
    defaultGapSec: 0.35,
    asrEngine: 'auto',
    adrLanguage: 'zh-CN',
    sidebarCompact: false,
    inspectorOpen: true,
    inspectorTab: 'cast',
    voicesTab: 'builtin',
    voicesCompatOnly: true,
    uiSound: true,
    localBreezeVoices: [],
    quickHistory: [],
    sfxHistory: [],
    sfx: {
      duration: 5.0,
      steps: 8,
      cfgScale: 1.0,
      negativePrompt: '',
      seed: '',
      autoTranslate: true,
    },
    breeze: {
      guidanceScale: null,
      seed: '',
      guidanceAutoMigrated: true,
    },
    llm: {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      base_url: 'http://localhost:11434/v1',
      api_key: '',
    },
    projects: getDefaultProjects(),
    fx: { ...MASTERING_PRESETS.clean_video.fx },
  }
}

export function loadState(): AppState {
  const base = getDefaultState()
  try {
    let raw = localStorage.getItem(STORAGE_KEY)
    let migratedFromLegacy = false
    if (!raw) {
      for (const legacyKey of LEGACY_STORAGE_KEYS) {
        const legacyRaw = localStorage.getItem(legacyKey)
        if (legacyRaw) {
          raw = legacyRaw
          migratedFromLegacy = true
          break
        }
      }
    }
    if (!raw) return base

    const saved = JSON.parse(raw)
    const projects: Project[] =
      Array.isArray(saved.projects) && saved.projects.length ? saved.projects : base.projects

    for (const p of projects) {
      for (const c of p.cast || []) {
        const m = String(c.refAudio || c.previewAudio || '').match(
          /demo_audio\/casting\/v(0[1-9])\.wav$/,
        )
        if (m && String(c.voiceId || '').startsWith('voice_')) {
          c.voiceId = `breeze_preset_${m[1]}`
        }
      }
      for (const s of p.segments || []) {
        for (const tk of s.takes || []) {
          if (tk.audio && tk.synthText == null) {
            tk.synthText = s.text
            tk.synthStyle = s.style || ''
            tk.synthRoleId = s.roleId
          }
        }
      }
    }

    const mergedBreeze = { ...base.breeze, ...(saved.breeze || {}) }
    if (!saved.breeze?.guidanceAutoMigrated && Number(mergedBreeze.guidanceScale) === 1.0) {
      mergedBreeze.guidanceScale = null
    }
    mergedBreeze.guidanceAutoMigrated = true

    const merged: AppState = {
      ...base,
      ...saved,
      lang: saved.lang === 'en' ? 'en' : 'zh',
      model: sanitizeVoiceModel(saved.model || base.model),
      fx: { ...base.fx, ...(saved.fx || {}) },
      breeze: mergedBreeze,
      sfx: { ...base.sfx, ...(saved.sfx || {}) },
      llm: { ...base.llm, ...(saved.llm || {}) },
      localBreezeVoices: Array.isArray(saved.localBreezeVoices) ? saved.localBreezeVoices : [],
      quickHistory: Array.isArray(saved.quickHistory) ? saved.quickHistory : [],
      sfxHistory: Array.isArray(saved.sfxHistory) ? saved.sfxHistory : [],
      uiSound: saved.uiSound !== undefined ? Boolean(saved.uiSound) : true,
      projects,
    }

    if (migratedFromLegacy) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(merged))
      } catch {
        // ignore quota errors
      }
    }
    return merged
  } catch {
    return base
  }
}

export function saveState(state: AppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // ignore storage quota errors
  }
}
