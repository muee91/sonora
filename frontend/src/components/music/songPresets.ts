export const STYLE_CHIPS = [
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

export const STRUCTURE_TAGS: { tag: string; zh: string; en: string }[] = [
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

interface SimpleIdeaItem {
  labelZh: string
  labelEn: string
  ideaZh: string
  ideaEn: string
}

export const SIMPLE_VOCAL_IDEAS: SimpleIdeaItem[] = [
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

export const SIMPLE_INSTRUMENTAL_IDEAS: SimpleIdeaItem[] = [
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

export function pickIdeaBatch(pool: SimpleIdeaItem[], batchIndex: number): SimpleIdeaItem[] {
  if (pool.length <= IDEA_BATCH_SIZE) return pool
  const totalBatches = Math.ceil(pool.length / IDEA_BATCH_SIZE)
  const start = ((batchIndex % totalBatches) * IDEA_BATCH_SIZE) % pool.length
  const out: SimpleIdeaItem[] = []
  for (let i = 0; i < IDEA_BATCH_SIZE; i += 1) {
    out.push(pool[(start + i) % pool.length])
  }
  return out
}

export const STYLE_TAG_GROUPS: {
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

export const KEY_OPTIONS = [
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

export const DEFAULT_LYRICS_ZH = `[verse]
晚风吹过旧街口 路灯亮起的时候
把没说完的句子 悄悄折进衣袖

[chorus]
别怕夜色太长 别怕前路微凉
每一束微弱的光 都在替我们歌唱`

export const DEFAULT_LYRICS_EN = `[verse]
Evening wind along the boulevard as the amber lights come on
Every quiet story lingers right before the dawn

[chorus]
Hold on through the midnight air, let the melody carry on
Every spark inside the dark is turning into song`

export const TIMBRE_SWAP_PRESETS = [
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
