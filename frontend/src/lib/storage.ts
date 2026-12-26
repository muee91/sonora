import type {
  AppState,
  CastingPreset,
  CustomCuePreset,
  CustomStylePreset,
  EngineId,
  FxConfig,
  Project,
  SegmentTake,
  StarterRecipe,
  StylePresetItem,
  VocalCueItem,
} from '../types'
import { sanitizeProviderModels } from './llm'

export const STORAGE_KEY = 'sonora_studio_state_v1'
export const THEME_STORAGE_KEY = 'sonora_theme'
export const LEGACY_STORAGE_KEYS = ['gvs_v3_state', 'gvs_v2_state', 'gvs_state']

export const HISTORY_LIMITS = {
  songs: 120,
  quick: 100,
  sfx: 100,
  vc: 100,
  cover: 100,
  voices: 120,
  agentSongs: 60,
  recent: 8,
} as const

export const SONG_BPM_MIN = 40
export const SONG_BPM_MAX = 240
export const SONG_BPM_DEFAULT = 120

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
    tag: '温润 · 预设 06',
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

export const ENGINE_CUES: Record<
  'breeze' | 'cosyvoice3' | 'fish-s2-pro' | 'indextts-2.5' | 'voxcpm2' | 'gemini',
  VocalCueItem[]
> = {
  breeze: [
    { labelZh: '轻笑', labelEn: 'Chuckle', tag: '[轻笑]', category: 'emotion' },
    { labelZh: '笑声', labelEn: 'Laugh', tag: '[笑]', category: 'emotion' },
    { labelZh: '叹气', labelEn: 'Sigh', tag: '[叹气]', category: 'breath' },
    { labelZh: '吸气', labelEn: 'Gasp', tag: '[吸气]', category: 'breath' },
    { labelZh: '短停顿', labelEn: 'Short Pause', tag: '，', category: 'breath' },
    { labelZh: '长留白', labelEn: 'Long Pause', tag: '……', category: 'breath' },
    { labelZh: '咳嗽', labelEn: 'Cough', tag: '[咳嗽]', category: 'action' },
    { labelZh: '清嗓子', labelEn: 'Clear Throat', tag: '[清嗓子]', category: 'action' },
    // Verified English parenthetical tags from breeze_engine.py:adapt_text_for_breeze
    { labelZh: 'Chuckle', labelEn: 'Chuckle', tag: '(chuckle)', category: 'english' },
    { labelZh: 'Laugh', labelEn: 'Laugh', tag: '(laugh)', category: 'english' },
    { labelZh: 'Sigh', labelEn: 'Sigh', tag: '(sigh)', category: 'english' },
    { labelZh: 'Gasp', labelEn: 'Gasp', tag: '(gasp)', category: 'english' },
    { labelZh: 'Cough', labelEn: 'Cough', tag: '(cough)', category: 'english' },
    { labelZh: 'Clear Throat', labelEn: 'Clear Throat', tag: '(clears throat)', category: 'english' },
  ],
  cosyvoice3: [
    { labelZh: '笑声', labelEn: 'Laugh', tag: '[laughter]', category: 'emotion' },
    { labelZh: '边笑边说', labelEn: 'Laughing Span', tag: '<laughing>笑着说</laughing>', category: 'emphasis' },
    { labelZh: '重音强调', labelEn: 'Strong', tag: '<strong>强调词</strong>', category: 'emphasis' },
    { labelZh: '呼吸', labelEn: 'Breath', tag: '<breath>', category: 'breath' },
    { labelZh: '急促吸气', labelEn: 'Quick Breath', tag: '<quick_breath>', category: 'breath' },
    { labelZh: '叹气', labelEn: 'Sigh', tag: '<sigh>', category: 'breath' },
    { labelZh: '惊喘', labelEn: 'Gasp', tag: '<gasp>', category: 'breath' },
    { labelZh: '咳嗽', labelEn: 'Cough', tag: '<cough>', category: 'action' },
    { labelZh: '咂嘴', labelEn: 'Lipsmack', tag: '<lipsmack>', category: 'action' },
    { labelZh: '啧声', labelEn: 'Clucking', tag: '<clucking>', category: 'action' },
    { labelZh: '嘘声', labelEn: 'Hissing', tag: '<hissing>', category: 'action' },
    { labelZh: '嗯哼', labelEn: 'Mn', tag: '<mn>', category: 'action' },
    { labelZh: '气声杂音', labelEn: 'Vocalized Noise', tag: '<vocalized-noise>', category: 'action' },
  ],
  'fish-s2-pro': [
    { labelZh: '低语', labelEn: 'Whisper', tag: '[whisper]', category: 'emotion' },
    { labelZh: '哽咽破音', labelEn: 'Voice Breaking', tag: '[voice breaking]', category: 'emotion' },
    { labelZh: '叹气', labelEn: 'Sigh', tag: '[sigh]', category: 'breath' },
    { labelZh: '紧张发笑', labelEn: 'Laughing Nervously', tag: '[laughing nervously]', category: 'emotion' },
    { labelZh: '兴奋', labelEn: 'Excited', tag: '[excited]', category: 'emotion' },
    { labelZh: '轻笑', labelEn: 'Chuckle', tag: '[chuckle]', category: 'emotion' },
    { labelZh: '倒吸气', labelEn: 'Gasp', tag: '[gasp]', category: 'breath' },
    { labelZh: '咳嗽', labelEn: 'Cough', tag: '[cough]', category: 'action' },
  ],
  'indextts-2.5': [
    { labelZh: '多音字标注', labelEn: 'Pronunciation Override', tag: '<重|chong2>', category: 'emphasis' },
    { labelZh: '行业读音', labelEn: 'Pinyin Override', tag: '<行|hang2>', category: 'emphasis' },
    { labelZh: '短停顿', labelEn: 'Short Pause', tag: '，', category: 'breath' },
    { labelZh: '长留白', labelEn: 'Long Pause', tag: '……', category: 'breath' },
  ],
  voxcpm2: [
    { labelZh: '短停顿', labelEn: 'Short Pause', tag: '，', category: 'breath' },
    { labelZh: '长留白', labelEn: 'Long Pause', tag: '……', category: 'breath' },
  ],
  gemini: [
    { labelZh: '轻笑', labelEn: 'Chuckle', tag: '<chuckle>', category: 'emotion' },
    { labelZh: '大笑', labelEn: 'Laugh', tag: '<laugh>', category: 'emotion' },
    { labelZh: '低语', labelEn: 'Whispers', tag: '<whispers>', category: 'emotion' },
    { labelZh: '短停顿', labelEn: 'Short Pause', tag: '<short pause>', category: 'breath' },
    { labelZh: '长停顿', labelEn: 'Long Pause', tag: '<long pause>', category: 'breath' },
    { labelZh: '呼吸', labelEn: 'Breath', tag: '<breath>', category: 'breath' },
    { labelZh: '轻叹', labelEn: 'Sigh', tag: '<sigh>', category: 'breath' },
    { labelZh: '惊喘', labelEn: 'Gasp', tag: '<gasp>', category: 'breath' },
    { labelZh: '咳嗽', labelEn: 'Cough', tag: '<cough>', category: 'action' },
    { labelZh: '清嗓子', labelEn: 'Throat Clear', tag: '<throat-clearing>', category: 'action' },
  ],
}

export function getEngineCues(model?: string | null): VocalCueItem[] {
  const raw = (model || '').trim()
  if (raw === 'cosyvoice3-tts') return ENGINE_CUES.cosyvoice3
  if (raw === 'fish-s2-pro') return ENGINE_CUES['fish-s2-pro']
  if (raw === 'indextts-2.5') return ENGINE_CUES['indextts-2.5']
  if (raw === 'voxcpm2') return ENGINE_CUES.voxcpm2
  if (raw === 'breeze-tts-2') return ENGINE_CUES.breeze
  return ENGINE_CUES.gemini
}

export const STYLE_PRESETS: StylePresetItem[] = [
  // Emotion (12)
  { id: 'emo_calm', labelZh: '平静克制', labelEn: 'Calm & Restrained', promptZh: '平静克制，自然纪实，语速稍缓', promptEn: 'Calm, restrained documentary cadence', category: 'emotion' },
  { id: 'emo_suspense', labelZh: '悬念低语', labelEn: 'Hushed Suspense', promptZh: '压低声音，带有悬念感，略带气声', promptEn: 'Low hushed suspenseful tone, slight breathiness', category: 'emotion' },
  { id: 'emo_warm', labelZh: '温暖治愈', labelEn: 'Warm & Gentle', promptZh: '温柔治愈，嘴角带笑，语调柔和舒缓', promptEn: 'Warm, gentle, comforting tone with a soft smile', category: 'emotion' },
  { id: 'emo_excited', labelZh: '热情激动', labelEn: 'Energetic', promptZh: '热情洋溢，语速偏快，情绪饱满上扬', promptEn: 'Energetic, enthusiastic, upbeat delivery', category: 'emotion' },
  { id: 'emo_lazy', labelZh: '慵懒吐槽', labelEn: 'Dry & Laid-back', promptZh: '慵懒随性，带一点调侃和吐槽口吻', promptEn: 'Laid-back, dry, slightly sarcastic conversational tone', category: 'emotion' },
  { id: 'emo_weary', labelZh: '疲惫沙哑', labelEn: 'Weary & Raspy', promptZh: '疲惫低沉，略带沙哑与叹息感', promptEn: 'Weary, low, slightly raspy and exhausted delivery', category: 'emotion' },
  { id: 'emo_grieved', labelZh: '委屈哽咽', labelEn: 'Choked Up', promptZh: '委屈哽咽，声音微颤，节奏停顿明显', promptEn: 'Choked up, trembling voice with emotional pauses', category: 'emotion' },
  { id: 'emo_solemn', labelZh: '严肃庄重', labelEn: 'Solemn', promptZh: '沉稳庄重，吐字清晰有力，节奏稳健', promptEn: 'Solemn, authoritative, crisp articulation', category: 'emotion' },
  { id: 'emo_playful', labelZh: '轻快俏皮', labelEn: 'Playful & Light', promptZh: '轻快灵动，语调上扬带笑意，像好友分享趣事', promptEn: 'Playful, bright, smiling conversational tone', category: 'emotion' },
  { id: 'emo_ironic', labelZh: '冷峻嘲讽', labelEn: 'Cold & Ironic', promptZh: '冷静克制，尾音略微下压，带着不动声色的讽刺感', promptEn: 'Cool, deadpan, subtly ironic delivery with flat endings', category: 'emotion' },
  { id: 'emo_urgent', labelZh: '慌张急促', labelEn: 'Urgent & Tense', promptZh: '语速偏快，呼吸紧凑，带着紧迫感和不安', promptEn: 'Fast-paced, tense, urgent delivery with quick breaths', category: 'emotion' },
  { id: 'emo_tender', labelZh: '深情低诉', labelEn: 'Tender & Intimate', promptZh: '轻柔深情，贴近麦克风，句间留白自然真挚', promptEn: 'Soft, tender, close-mic intimate storytelling', category: 'emotion' },
  // Scene (12)
  { id: 'scn_trailer', labelZh: '电影预告', labelEn: 'Movie Trailer', promptZh: '电影预告片张力，句尾放慢，重音有力', promptEn: 'Cinematic trailer gravity, slow endings, punchy emphasis', category: 'scene' },
  { id: 'scn_radio', labelZh: '深夜电台', labelEn: 'Midnight Radio', promptZh: '深夜电台贴耳气声，温柔细腻，像在耳边聊天', promptEn: 'Intimate midnight radio airy warmth, close-mic feel', category: 'scene' },
  { id: 'scn_vlog', labelZh: '短视频口播', labelEn: 'Creator Vlog', promptZh: '自然聊天口吻，干脆利落，不播音腔', promptEn: 'Natural conversational creator rhythm, crisp and unscripted', category: 'scene' },
  { id: 'scn_audiobook', labelZh: '有声书旁白', labelEn: 'Audiobook', promptZh: '有声小说叙事感，画面感强，抑扬顿挫自然', promptEn: 'Engaging audiobook narration with natural storytelling cadence', category: 'scene' },
  { id: 'scn_npc', labelZh: '游戏角色演绎', labelEn: 'Game Character', promptZh: '戏剧化角色台词，情绪起伏鲜明，带入感强', promptEn: 'Dramatic game character performance with vivid inflection', category: 'scene' },
  { id: 'scn_sleep', labelZh: '温柔哄睡', labelEn: 'Sleep Story', promptZh: '极轻极慢，气声柔和，令人放松助眠', promptEn: 'Ultra-soft, slow, soothing bedtime whisper', category: 'scene' },
  { id: 'scn_explainer', labelZh: '科技科普讲解', labelEn: 'Tech Explainer', promptZh: '逻辑清晰，语气友好笃定，关键概念略微放慢强调', promptEn: 'Clear, friendly, confident explainer pacing with crisp emphasis', category: 'scene' },
  { id: 'scn_brand_ad', labelZh: '品牌广告旁白', labelEn: 'Brand Commercial', promptZh: '干净高级，质感温润克制，句尾收束干脆不浮夸', promptEn: 'Polished, understated luxury commercial voiceover', category: 'scene' },
  { id: 'scn_news', labelZh: '新闻快讯播报', labelEn: 'News Anchor', promptZh: '吐字准确干练，客观冷静，节奏紧凑匀称', promptEn: 'Crisp, objective, steady broadcast news delivery', category: 'scene' },
  { id: 'scn_podcast', labelZh: '播客轻松对谈', labelEn: 'Podcast Host', promptZh: '像老朋友喝咖啡聊天，有真实停顿和轻微笑意', promptEn: 'Relaxed podcast host feel with natural pauses and warmth', category: 'scene' },
  { id: 'scn_mystery', labelZh: '悬疑案件解说', labelEn: 'Mystery Recap', promptZh: '低沉克制，节奏层层推进，转折处刻意停顿', promptEn: 'Low, gripping true-crime narration with deliberate pauses', category: 'scene' },
  { id: 'scn_kids', labelZh: '童话绘本故事', labelEn: 'Children Story', promptZh: '亲切明亮，语气生动有画面感，像给孩子讲故事', promptEn: 'Warm, expressive, gentle storytelling for children', category: 'scene' },
  // Dialect (CosyVoice3)
  { id: 'dia_sichuan', labelZh: '四川话', labelEn: 'Sichuanese', promptZh: '用四川话自然地说话，带一点川渝口音的俏皮感', promptEn: 'Speak naturally in Sichuanese dialect', category: 'dialect' },
  { id: 'dia_cantonese', labelZh: '粤语', labelEn: 'Cantonese', promptZh: '用地道粤语口吻自然表达', promptEn: 'Speak naturally in Cantonese', category: 'dialect' },
  { id: 'dia_dongbei', labelZh: '东北话', labelEn: 'Dongbei', promptZh: '用东北话热情爽朗地唠嗑', promptEn: 'Speak in cheerful Dongbei dialect', category: 'dialect' },
  { id: 'dia_shanghai', labelZh: '上海话', labelEn: 'Shanghainese', promptZh: '用上海话吴侬软语自然讲述', promptEn: 'Speak gently in Shanghainese dialect', category: 'dialect' },
  { id: 'dia_taiwan', labelZh: '台湾腔', labelEn: 'Taiwanese Mandarin', promptZh: '用温柔自然的台湾腔口吻说话', promptEn: 'Speak in soft Taiwanese Mandarin accent', category: 'dialect' },
  { id: 'dia_shaanxi', labelZh: '陕西话', labelEn: 'Shaanxi', promptZh: '用关中陕西话厚道爽快地说话', promptEn: 'Speak in Shaanxi dialect', category: 'dialect' },
  { id: 'dia_tianjin', labelZh: '天津话', labelEn: 'Tianjin', promptZh: '用天津话逗趣轻快地说话', promptEn: 'Speak in lively Tianjin dialect', category: 'dialect' },
]

export const MAX_SEGMENT_TAKES = 8

export function appendSegmentTake(
  existingTakes: SegmentTake[],
  newTakeBase: Omit<SegmentTake, 'label'> & { label?: string },
  isZh: boolean,
  currentSelected = 0,
): { takes: SegmentTake[]; selectedTake: number } {
  const maxNum = existingTakes.reduce((acc, t) => {
    const m = t.label.match(/(\d+)/)
    return m ? Math.max(acc, Number(m[1])) : acc
  }, 0)
  const nextNum = Math.max(existingTakes.length, maxNum) + 1
  const label = newTakeBase.label
    ? newTakeBase.label
    : isZh
      ? `版本 ${nextNum} ★`
      : `Take ${nextNum} ★`
  const nextTakes: SegmentTake[] = [
    ...existingTakes.map((t) => ({ ...t, label: t.label.replace(/\s*★$/, '') })),
    { ...newTakeBase, label },
  ]
  let sel = nextTakes.length - 1
  if (nextTakes.length > MAX_SEGMENT_TAKES) {
    const keep = [...nextTakes]
    while (keep.length > MAX_SEGMENT_TAKES) {
      const dropIdx = keep.findIndex((_, idx) => idx !== currentSelected && idx !== keep.length - 1)
      const rmIdx = dropIdx >= 0 ? dropIdx : 0
      keep.splice(rmIdx, 1)
      if (rmIdx < sel) sel -= 1
    }
    return { takes: keep, selectedTake: Math.max(0, Math.min(sel, keep.length - 1)) }
  }
  return { takes: nextTakes, selectedTake: sel }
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
  const raw = (modelId || '').trim()
  if (!raw || raw === 'breeze-tts-2') return 'breeze-tts-2'
  if (
    raw === 'cosyvoice3-tts' ||
    raw === 'fish-s2-pro' ||
    raw === 'indextts-2.5' ||
    raw === 'voxcpm2'
  ) {
    return raw
  }
  if (raw.toLowerCase().startsWith('gemini-')) return raw
  return 'breeze-tts-2'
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

export const DEFAULT_POLYPHONE_RULES: Record<string, string> = {
  干声: '甘声',
  重录: '崇录',
  重配: '崇配',
  重播: '崇播',
  调音台: '条音台',
}

export function getEffectivePolyphoneMap(
  breeze?: AppState['breeze'],
): Record<string, string> | undefined {
  if (breeze?.polyphoneFixEnabled === false) return undefined
  const rules = breeze?.polyphoneRules
  if (rules && typeof rules === 'object' && Object.keys(rules).length > 0) {
    return rules
  }
  return DEFAULT_POLYPHONE_RULES
}

export function getDefaultState(): AppState {
  return {
    lang: 'zh',
    theme: 'dark',
    activeTab: 'studio',
    studioMode: 'quick',
    songSubMode: 'song',
    musicSubMode: 'sfx',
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
    playbackVolume: 1.0,
    localBreezeVoices: [],
    quickHistory: [],
    vcHistory: [],
    sfxHistory: [],
    songHistory: [],
    coverHistory: [],
    sfx: {
      duration: 8.0,
      steps: 12,
      cfgScale: 2.5,
      negativePrompt: '',
      seed: '',
      autoTranslate: true,
      trackType: 'sfx',
      normalize: true,
      loopCrossfade: false,
      sfxNativeZhMigrated: true,
      sfxAutoTranslateV2Migrated: true,
    },
    breeze: {
      guidanceScale: null,
      seed: '',
      guidanceAutoMigrated: true,
      tightRhythm: false,
      polyphoneFixEnabled: true,
      polyphoneRules: { ...DEFAULT_POLYPHONE_RULES },
    },
    llm: {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      base_url: 'http://localhost:11434/v1',
      api_key: '',
    },
    projects: getDefaultProjects(),
    fx: { ...MASTERING_PRESETS.clean_video.fx },
    adrSession: null,
    customStylePresets: [],
    customCuePresets: [],
  }
}

function normalizeLocalVoice(raw: Record<string, unknown>, idx: number): AppState['localBreezeVoices'][number] {
  const id = String(raw.id || `breeze_saved_${Date.now()}_${idx}`)
  const name = String(raw.name || raw.nameZh || raw.nameEn || raw.display_name || `声优 ${idx + 1}`).trim()
  const refAudio = String(raw.refAudio || raw.ref_audio || raw.audio || raw.previewAudio || '')
  const previewAudio = String(raw.previewAudio || raw.audio || raw.preview_url || refAudio)
  const refText = String(raw.refText ?? raw.ref_text ?? '')
  const desc = String(raw.desc || raw.descZh || raw.descEn || refText.slice(0, 44) || '')
  const genderRaw = String(raw.gender || 'neutral')
  const gender: 'male' | 'female' | 'neutral' =
    genderRaw === 'male' || genderRaw === 'female' ? genderRaw : 'neutral'
  const durNum = Number(raw.dur ?? raw.duration ?? 0)
  return {
    id,
    name,
    lang: String(raw.lang || raw.language_code || 'zh-CN'),
    gender,
    refAudio,
    origRefAudio: String(raw.origRefAudio || raw.orig_ref_audio || refAudio),
    refText,
    previewAudio,
    dur: Number.isFinite(durNum) ? durNum : 0,
    desc,
    persona: String(raw.persona || ''),
    denoised: Boolean(raw.denoised),
    denoiseStrength: raw.denoiseStrength === 'strong' ? 'strong' : 'standard',
    source:
      raw.source === 'design' ||
      raw.source === 'remix' ||
      raw.source === 'saved_take' ||
      raw.source === 'singer'
        ? raw.source
        : 'clone',
    createdAt: raw.createdAt ? String(raw.createdAt) : undefined,
  }
}

function normalizeQuickTake(raw: Record<string, unknown>, idx: number): AppState['quickHistory'][number] {
  const audioUrl = String(raw.audioUrl || raw.audio_url || raw.audio || '')
  const guidanceRaw = raw.guidanceScale !== undefined ? raw.guidanceScale : raw.guidance
  const guidanceNum = guidanceRaw === null || guidanceRaw === undefined || guidanceRaw === '' ? null : Number(guidanceRaw)
  const seedRaw = raw.seed
  const seedNum = seedRaw === null || seedRaw === undefined || seedRaw === '' ? null : Number(seedRaw)
  return {
    id: String(raw.id || `qs_migrated_${idx}`),
    text: String(raw.text || ''),
    style: raw.style ? String(raw.style) : undefined,
    voiceId: String(raw.voiceId || raw.voice_id || 'breeze_preset_06'),
    voiceName: String(raw.voiceName || raw.voice_name || 'Sonora Voice'),
    model: sanitizeVoiceModel(String(raw.model || raw.engine || 'breeze-tts-2')),
    audioUrl,
    duration: Number(raw.duration ?? raw.dur ?? 0) || 0,
    createdAt: raw.createdAt && String(raw.createdAt) !== '历史' ? String(raw.createdAt) : '',
    refAudio: raw.refAudio ? String(raw.refAudio) : raw.ref_audio ? String(raw.ref_audio) : undefined,
    refText: raw.refText != null ? String(raw.refText) : raw.ref_text != null ? String(raw.ref_text) : undefined,
    guidanceScale: guidanceNum != null && Number.isFinite(guidanceNum) ? guidanceNum : null,
    seed: seedNum != null && Number.isFinite(seedNum) ? seedNum : null,
    isSaved: Boolean(raw.isSaved),
  }
}

function parseAccompaniment(value: unknown) {
  if (!value || typeof value !== 'object') return
  const gain = (v:unknown) => typeof v === 'number' && v >= -48 && v <= 6 ? v : undefined
  const { sourceUrl, name, role, style, sourceDb, backingDb } = value as Record<string, unknown>
  if (typeof sourceUrl === 'string' && typeof name === 'string' &&
      typeof role === 'string' && typeof style === 'string') return { sourceUrl, name, role, style, sourceDb:gain(sourceDb), backingDb:gain(backingDb) }
}

function normalizeSfxItem(raw: Record<string, unknown>, idx: number): AppState['sfxHistory'][number] {
  const seedRaw = raw.seed
  const seedNum = seedRaw === null || seedRaw === undefined || seedRaw === '' ? null : Number(seedRaw)
  return {
    accompaniment: parseAccompaniment(raw.accompaniment),
    id: String(raw.id || `sfx_migrated_${idx}`),
    prompt: String(raw.prompt || ''),
    effectivePrompt: raw.effectivePrompt
      ? String(raw.effectivePrompt)
      : raw.effective_prompt
        ? String(raw.effective_prompt)
        : undefined,
    negativePrompt: raw.negativePrompt
      ? String(raw.negativePrompt)
      : raw.negative_prompt
        ? String(raw.negative_prompt)
        : undefined,
    audioUrl: String(raw.audioUrl || raw.audio_url || raw.audio || ''),
    duration: Number(raw.duration ?? 5) || 5,
    sampleRate: Number(raw.sampleRate ?? raw.sample_rate ?? 44100) || 44100,
    steps: Number(raw.steps ?? 8) || 8,
    cfgScale: Number(raw.cfgScale ?? raw.cfg_scale ?? 1.0) || 1.0,
    seed: seedNum != null && Number.isFinite(seedNum) ? seedNum : null,
    elapsedSec:
      raw.elapsedSec != null
        ? Number(raw.elapsedSec)
        : raw.elapsed_sec != null
          ? Number(raw.elapsed_sec)
          : undefined,
    createdAt: raw.createdAt && String(raw.createdAt) !== '历史' ? String(raw.createdAt) : '',
    trackType:
      raw.trackType === 'music' || raw.trackType === 'instrument'
        ? raw.trackType
        : raw.track_type === 'music' || raw.track_type === 'instrument'
          ? raw.track_type
          : 'sfx',
    modelId: raw.modelId
      ? String(raw.modelId)
      : raw.model_id
        ? String(raw.model_id)
        : raw.model
          ? String(raw.model)
          : undefined,
    normalized: raw.normalized !== undefined ? Boolean(raw.normalized) : undefined,
    loopCrossfade:
      raw.loopCrossfade !== undefined
        ? Boolean(raw.loopCrossfade)
        : raw.loop_crossfade !== undefined
          ? Boolean(raw.loop_crossfade)
          : undefined,
  }
}

function normalizeVcItem(raw: Record<string, unknown>, idx: number): AppState['vcHistory'][number] {
  const stepsRaw = raw.steps ?? raw.num_inference_steps
  const stepsNum = stepsRaw === null || stepsRaw === undefined || stepsRaw === '' ? undefined : Number(stepsRaw)
  const seedRaw = raw.seed
  const seedNum = seedRaw === null || seedRaw === undefined || seedRaw === '' ? undefined : Number(seedRaw)
  return {
    id: String(raw.id || `vc_${idx}`),
    audioUrl: String(raw.audioUrl || raw.audio_url || raw.audio || ''),
    sourceAudioUrl: String(raw.sourceAudioUrl || raw.source_audio || ''),
    targetVoiceId: String(raw.targetVoiceId || raw.target_voice_id || ''),
    targetVoiceName: String(raw.targetVoiceName || raw.target_voice || 'Target Voice'),
    duration: Number(raw.duration ?? raw.dur ?? 0) || 0,
    speed: Number(raw.speed ?? 1.0) || 1.0,
    steps: stepsNum != null && Number.isFinite(stepsNum) ? stepsNum : undefined,
    seed: seedNum != null && Number.isFinite(seedNum) ? seedNum : undefined,
    preclean: raw.preclean !== undefined ? Boolean(raw.preclean) : undefined,
    elapsedSec:
      raw.elapsedSec != null
        ? Number(raw.elapsedSec)
        : raw.elapsed_sec != null
          ? Number(raw.elapsed_sec)
          : undefined,
    createdAt: raw.createdAt && String(raw.createdAt) !== '历史' ? String(raw.createdAt) : '',
    isSaved: Boolean(raw.isSaved),
    sourceName: raw.sourceName ? String(raw.sourceName) : undefined,
  }
}

function normalizeSongItem(raw: Record<string, unknown>, idx: number): AppState['songHistory'][number] {
  const bpmRaw = raw.bpm
  const bpmNum = bpmRaw === null || bpmRaw === undefined || bpmRaw === '' ? null : Number(bpmRaw)
  const routeRaw = String(raw.route || '')
  const route: 'text2music' | 'cover' | 'repaint' | 'extend' | 'complete' | undefined =
    routeRaw === 'text2music' ||
    routeRaw === 'cover' ||
    routeRaw === 'repaint' ||
    routeRaw === 'extend' ||
    routeRaw === 'complete'
      ? routeRaw
      : undefined
  const tempRaw = raw.temperature
  const tempNum = tempRaw === null || tempRaw === undefined || tempRaw === '' ? undefined : Number(tempRaw)
  const seedRaw = raw.seed
  const seedNum = seedRaw === null || seedRaw === undefined || seedRaw === '' ? null : Number(seedRaw)
  return {
    id: String(raw.id || `song_${idx}`),
    title: raw.title ? String(raw.title) : undefined,
    artist: raw.artist ? String(raw.artist) : undefined,
    album: raw.album ? String(raw.album) : undefined,
    year: raw.year ? String(raw.year) : undefined,
    genre: raw.genre ? String(raw.genre) : undefined,
    comment: raw.comment ? String(raw.comment) : undefined,
    coverUrl: raw.coverUrl ? String(raw.coverUrl) : undefined,
    audioUrl: String(raw.audioUrl || raw.audio_url || raw.audio || ''),
    stylePrompt: String(raw.stylePrompt || raw.style_prompt || ''),
    lyrics: String(raw.lyrics || ''),
    lyricTimings: Array.isArray(raw.lyricTimings)
      ? raw.lyricTimings
          .filter(
            (t): t is { index: number; start: number; end: number } =>
              Boolean(t) &&
              typeof t === 'object' &&
              Number.isFinite(Number((t as Record<string, unknown>).start)),
          )
          .map((t, i) => ({
            index: Number.isFinite(Number(t.index)) ? Number(t.index) : i,
            start: Number(t.start),
            end: Number.isFinite(Number(t.end)) ? Number(t.end) : Number(t.start) + 2,
            ...(typeof (t as Record<string, unknown>).matched === 'boolean'
              ? { matched: Boolean((t as Record<string, unknown>).matched) }
              : {}),
          }))
      : undefined,
    lyricTimingMode:
      raw.lyricTimingMode === 'asr' || raw.lyricTimingMode === 'estimated'
        ? raw.lyricTimingMode
        : undefined,
    modelId: String(raw.modelId || raw.model_id || 'ace_step'),
    language: String(raw.language || 'zh'),
    duration: Number(raw.duration ?? raw.dur ?? 60) || 60,
    route,
    instrumental: raw.instrumental !== undefined ? Boolean(raw.instrumental) : undefined,
    bpm: bpmNum != null && Number.isFinite(bpmNum) ? bpmNum : null,
    keyscale: raw.keyscale ? String(raw.keyscale) : undefined,
    timesignature: raw.timesignature ? String(raw.timesignature) : undefined,
    negativePrompt: raw.negativePrompt
      ? String(raw.negativePrompt)
      : raw.negative_prompt
        ? String(raw.negative_prompt)
        : undefined,
    infiniteMode:
      raw.infiniteMode !== undefined
        ? Boolean(raw.infiniteMode)
        : raw.infinite_mode !== undefined
          ? Boolean(raw.infinite_mode)
          : undefined,
    temperature: tempNum != null && Number.isFinite(tempNum) ? tempNum : undefined,
    seed: seedNum != null && Number.isFinite(seedNum) ? seedNum : null,
    targetVoiceName: raw.targetVoiceName ? String(raw.targetVoiceName) : undefined,
    elapsedSec:
      raw.elapsedSec != null
        ? Number(raw.elapsedSec)
        : raw.elapsed_sec != null
          ? Number(raw.elapsed_sec)
          : undefined,
    createdAt: raw.createdAt && String(raw.createdAt) !== '历史' ? String(raw.createdAt) : '',
    vocalsUrl: raw.vocalsUrl
      ? String(raw.vocalsUrl)
      : raw.vocals_url
        ? String(raw.vocals_url)
        : undefined,
    instrumentalUrl: raw.instrumentalUrl
      ? String(raw.instrumentalUrl)
      : raw.instrumental_url
        ? String(raw.instrumental_url)
        : undefined,
    abcScore: raw.abcScore ? String(raw.abcScore) : undefined,
    stems: Array.isArray(raw.stems)
      ? raw.stems
          .filter(
            (st): st is Record<string, unknown> =>
              Boolean(st && typeof st === 'object' && (st as Record<string, unknown>).url),
          )
          .map((st, sIdx) => ({
            id: String(st.id || `stem_${sIdx}`),
            label_zh: String(st.label_zh || st.id || `轨 ${sIdx + 1}`),
            label_en: String(st.label_en || st.id || `Stem ${sIdx + 1}`),
            url: String(st.url),
          }))
      : undefined,
  }
}

function normalizeCoverItem(raw: Record<string, unknown>, idx: number): AppState['coverHistory'][number] {
  const modeRaw = String(raw.mode || '')
  const mode: 'svc' | 'lyric_cover' | undefined =
    modeRaw === 'svc' || modeRaw === 'lyric_cover' ? modeRaw : undefined
  const stepsRaw = raw.numSteps ?? raw.num_steps
  const stepsNum = stepsRaw === null || stepsRaw === undefined || stepsRaw === '' ? undefined : Number(stepsRaw)
  const guidanceRaw = raw.guidanceScale ?? raw.guidance_scale
  const guidanceNum =
    guidanceRaw === null || guidanceRaw === undefined || guidanceRaw === '' ? undefined : Number(guidanceRaw)
  const seedRaw = raw.seed
  const seedNum = seedRaw === null || seedRaw === undefined || seedRaw === '' ? null : Number(seedRaw)
  return {
    id: String(raw.id || `cover_${idx}`),
    audioUrl: String(raw.audioUrl || raw.audio_url || raw.audio || ''),
    vocalsOnlyUrl: raw.vocalsOnlyUrl
      ? String(raw.vocalsOnlyUrl)
      : raw.vocals_only_url
        ? String(raw.vocals_only_url)
        : undefined,
    instrumentalUrl: raw.instrumentalUrl
      ? String(raw.instrumentalUrl)
      : raw.instrumental_url
        ? String(raw.instrumental_url)
        : undefined,
    sourceAudioUrl: String(raw.sourceAudioUrl || raw.source_audio_url || raw.source_audio || ''),
    targetVoiceId: String(raw.targetVoiceId || raw.target_voice_id || ''),
    targetVoiceName: String(raw.targetVoiceName || raw.target_voice_name || 'Target Voice'),
    sourceTitle: raw.sourceTitle ? String(raw.sourceTitle) : undefined,
    mode,
    lyrics: raw.lyrics ? String(raw.lyrics) : undefined,
    modelId: raw.modelId ? String(raw.modelId) : raw.model_id ? String(raw.model_id) : undefined,
    separated: raw.separated !== undefined ? Boolean(raw.separated) : true,
    autoPitchShift: raw.autoPitchShift !== undefined ? Boolean(raw.autoPitchShift) : true,
    pitchShift: Number(raw.pitchShift ?? raw.pitch_shift ?? 0) || 0,
    vocalGainDb: Number(raw.vocalGainDb ?? raw.vocal_gain_db ?? 0) || 0,
    numSteps: stepsNum != null && Number.isFinite(stepsNum) ? stepsNum : undefined,
    guidanceScale: guidanceNum != null && Number.isFinite(guidanceNum) ? guidanceNum : undefined,
    seed: seedNum != null && Number.isFinite(seedNum) ? seedNum : null,
    duration: Number(raw.duration ?? raw.dur ?? 0) || 0,
    elapsedSec:
      raw.elapsedSec != null
        ? Number(raw.elapsedSec)
        : raw.elapsed_sec != null
          ? Number(raw.elapsed_sec)
          : undefined,
    createdAt: raw.createdAt && String(raw.createdAt) !== '历史' ? String(raw.createdAt) : '',
  }
}

export function normalizeAppState(savedInput: unknown): AppState {
  const base = getDefaultState()
  if (!savedInput || typeof savedInput !== 'object') return base
  const saved = savedInput as Record<string, unknown>

  const rawProjects = Array.isArray(saved.projects) && saved.projects.length ? (saved.projects as Project[]) : base.projects
  const projects: Project[] = rawProjects.map((p) => ({
    ...p,
    cast: Array.isArray(p.cast)
      ? p.cast.map((c) => {
          const m = String(c.refAudio || c.previewAudio || '').match(
            /demo_audio\/casting\/v(0[1-9])\.wav$/,
          )
          const fixedVoiceId =
            m && String(c.voiceId || '').startsWith('voice_') ? `breeze_preset_${m[1]}` : c.voiceId
          return { ...c, voiceId: fixedVoiceId }
        })
      : [],
    segments: Array.isArray(p.segments)
      ? p.segments.map((s) => ({
          ...s,
          takes: Array.isArray(s.takes)
            ? s.takes.map((tk) =>
                tk.audio && tk.synthText == null
                  ? { ...tk, synthText: s.text, synthStyle: s.style || '', synthRoleId: s.roleId }
                  : tk,
              )
            : [],
        }))
      : [],
  }))

  const savedBreeze = (saved.breeze && typeof saved.breeze === 'object' ? saved.breeze : {}) as Record<string, unknown>
  const mergedBreeze: AppState['breeze'] = { ...base.breeze, ...(savedBreeze as Partial<AppState['breeze']>) }
  if (!savedBreeze.guidanceAutoMigrated && Number(mergedBreeze.guidanceScale) === 1.0) {
    mergedBreeze.guidanceScale = null
  }
  mergedBreeze.guidanceAutoMigrated = true
  if (mergedBreeze.tightRhythm === undefined) {
    mergedBreeze.tightRhythm = false
  }
  if (mergedBreeze.polyphoneFixEnabled === undefined) {
    mergedBreeze.polyphoneFixEnabled = true
  }
  if (!mergedBreeze.polyphoneRules || typeof mergedBreeze.polyphoneRules !== 'object') {
    mergedBreeze.polyphoneRules = { ...DEFAULT_POLYPHONE_RULES }
  }

  const localBreezeVoices = Array.isArray(saved.localBreezeVoices)
    ? saved.localBreezeVoices
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => normalizeLocalVoice(item, idx))
    : []

  const quickHistory = Array.isArray(saved.quickHistory)
    ? saved.quickHistory
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => normalizeQuickTake(item, idx))
        .filter((t) => Boolean(t.audioUrl))
    : []

  const vcHistory = Array.isArray(saved.vcHistory)
    ? saved.vcHistory
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => normalizeVcItem(item, idx))
        .filter((t) => Boolean(t.audioUrl))
    : []

  const sfxHistory = Array.isArray(saved.sfxHistory)
    ? saved.sfxHistory
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => normalizeSfxItem(item, idx))
        .filter((t) => Boolean(t.audioUrl))
        .slice(0, HISTORY_LIMITS.sfx)
    : []

  const songHistory = Array.isArray(saved.songHistory)
    ? saved.songHistory
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => normalizeSongItem(item, idx))
        .filter((t) => Boolean(t.audioUrl))
        .slice(0, HISTORY_LIMITS.songs)
    : []

  const coverHistory = Array.isArray(saved.coverHistory)
    ? saved.coverHistory
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => normalizeCoverItem(item, idx))
        .filter((t) => Boolean(t.audioUrl))
        .slice(0, HISTORY_LIMITS.cover)
    : []

  const validActiveProj = projects.some((p) => p.id === saved.activeProjectId)
    ? String(saved.activeProjectId)
    : projects[0].id

  const validTabs = new Set(['studio', 'song', 'sfx', 'adr', 'voices', 'settings', 'library', 'tasks'])
  let activeTab = validTabs.has(String(saved.activeTab))
    ? (String(saved.activeTab) as AppState['activeTab'])
    : base.activeTab

  const savedSfx = (saved.sfx && typeof saved.sfx === 'object' ? saved.sfx : {}) as Record<string, unknown>
  const mergedSfx: AppState['sfx'] = { ...base.sfx, ...(savedSfx as Partial<AppState['sfx']>) }
  if (!savedSfx.sfxAutoTranslateV2Migrated) {
    mergedSfx.autoTranslate = true
    mergedSfx.sfxNativeZhMigrated = true
    mergedSfx.sfxAutoTranslateV2Migrated = true
  }
  if (mergedSfx.trackType !== 'sfx' && mergedSfx.trackType !== 'music' && mergedSfx.trackType !== 'instrument') {
    mergedSfx.trackType = 'sfx'
  }
  if (mergedSfx.normalize === undefined) {
    mergedSfx.normalize = true
  }

  const validStudioModes = new Set(['quick', 'vc', 'longform', 'adr'])
  let studioMode = validStudioModes.has(String(saved.studioMode))
    ? (String(saved.studioMode) as AppState['studioMode'])
    : 'quick'
  if (activeTab === 'adr') {
    activeTab = 'studio'
    studioMode = 'adr'
  }
  const validMusicModes = new Set(['sfx', 'song', 'cover'])
  const musicSubMode = validMusicModes.has(String(saved.musicSubMode))
    ? (String(saved.musicSubMode) as AppState['musicSubMode'])
    : 'sfx'
  let songSubMode: AppState['songSubMode'] =
    saved.songSubMode === 'cover'
      ? 'cover'
      : saved.songSubMode === 'lyric_fix'
        ? 'lyric_fix'
        : saved.songSubMode === 'song'
          ? 'song'
          : musicSubMode === 'cover'
            ? 'cover'
            : 'song'
  // Auto-migrate legacy saved state that was sitting on Music -> Song or Cover
  if (saved.activeTab === 'sfx' && !saved.songSubMode && (musicSubMode === 'song' || musicSubMode === 'cover')) {
    activeTab = 'song'
    songSubMode = musicSubMode
  }
  const validAsr = new Set(['auto', 'qwen3_asr', 'gemini_transcribe', 'openai_transcribe'])
  const rawAsr = String(saved.asrEngine || 'auto')
  const asrEngine: AppState['asrEngine'] =
    rawAsr === 'local_whisper'
      ? 'auto'
      : validAsr.has(rawAsr)
        ? (rawAsr as AppState['asrEngine'])
        : 'auto'

  return {
    ...base,
    ...(saved as Partial<AppState>),
    activeTab,
    studioMode,
    songSubMode,
    musicSubMode,
    asrEngine,
    activeProjectId: validActiveProj,
    lang: saved.lang === 'en' ? 'en' : 'zh',
    theme:
      saved.theme === 'light' || saved.theme === 'system' || saved.theme === 'dark'
        ? saved.theme
        : 'dark',
    model: sanitizeVoiceModel(String(saved.model || base.model)),
    fx: { ...base.fx, ...((saved.fx as Partial<FxConfig>) || {}) },
    breeze: mergedBreeze,
    sfx: mergedSfx,
    llm: (() => {
      const mergedLlm = { ...base.llm, ...((saved.llm as Partial<AppState['llm']>) || {}) }
      const p = String(mergedLlm.provider || 'gemini')
      mergedLlm.provider =
        p === 'local_llm' || p === 'openai' || p === 'openai_compat' || p === 'gemini' ? p : 'gemini'
      mergedLlm.providerModels = sanitizeProviderModels(mergedLlm.providerModels)
      // P0 #3: Never keep plaintext 3rd-party API keys in normalized client state
      mergedLlm.api_key = ''
      return mergedLlm
    })(),
    adrSession:
      saved.adrSession && typeof saved.adrSession === 'object'
        ? (saved.adrSession as AppState['adrSession'])
        : null,
    localBreezeVoices,
    quickHistory,
    vcHistory,
    sfxHistory,
    songHistory,
    coverHistory,
    uiSound: saved.uiSound !== undefined ? Boolean(saved.uiSound) : true,
    playbackVolume: (() => {
      // Clamp to unity (0–1) on load/migration so legacy 0–3 boost values cannot drive GainNode above 100%
      const n = Number(saved.playbackVolume)
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1.0
    })(),
    projects,
    customStylePresets: Array.isArray(saved.customStylePresets)
      ? (saved.customStylePresets as CustomStylePreset[])
          .filter((p) => p && typeof p.name === 'string' && typeof p.prompt === 'string')
          .slice(0, 40)
      : [],
    customCuePresets: Array.isArray(saved.customCuePresets)
      ? (saved.customCuePresets as CustomCuePreset[])
          .filter((c) => c && typeof c.label === 'string' && typeof c.tag === 'string')
          .slice(0, 40)
      : [],
    recentItems: Array.isArray(saved.recentItems)
      ? (saved.recentItems as AppState['recentItems'] & Array<Record<string, unknown>>)
          .filter(
            (r): r is NonNullable<AppState['recentItems']>[number] =>
              Boolean(
                r &&
                  typeof r === 'object' &&
                  typeof r.id === 'string' &&
                  typeof r.label === 'string' &&
                  ['song', 'project', 'sfx', 'quick', 'cover', 'vc'].includes(String(r.kind)),
              ),
          )
          .slice(0, HISTORY_LIMITS.recent)
      : undefined,
    cloneConsentAcked: Boolean(saved.cloneConsentAcked),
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

    const merged = normalizeAppState(JSON.parse(raw))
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

export function sanitizeStateForPersist(state: AppState): AppState {
  if (!state.llm?.api_key) return state
  return {
    ...state,
    llm: {
      ...state.llm,
      api_key: '',
    },
  }
}

export function saveState(state: AppState): void {
  try {
    const clean = sanitizeStateForPersist(state)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean))
    localStorage.setItem(THEME_STORAGE_KEY, clean.theme || 'dark')
  } catch {
    // ignore storage quota errors
  }
}
