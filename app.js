/* ==========================================================================
   Sonora（声澜） — Unified Local Metal + Cloud Voice Studio
   1 Unified Settings Engine Selector · 1 Shared Contextual Breeze Popover ·
   1 Persistent Global Player (Surgical DOM Updates + Real Web Audio Waveforms)
   ========================================================================== */

const STORAGE_KEY = "sonora_studio_state_v1";
const LEGACY_STORAGE_KEYS = ["gvs_v3_state", "gvs_v2_state", "gvs_state"];

const CASTING_POOL = [
  { id: "breeze_preset_06", num: "06", lang: "zh-CN", gender: "male", hasRealAudio: true, isLocalPreset: true, nameZh: "沉静书卷纪实", nameEn: "Scholarly Documentary", age: "29", dur: 15.3, audio: "demo_audio/casting/v06.wav", descZh: "人文温和与克制平衡极佳，无喷麦无刺耳齿音", descEn: "Warm scholarly Mandarin documentary tone.", persona: "Calm, warm, scholarly Chinese male narrator around 29, studio pop-filter mic." },
  { id: "breeze_preset_04", num: "04", lang: "zh-CN", gender: "male", hasRealAudio: true, isLocalPreset: true, nameZh: "冷静克制纪实", nameEn: "Poised Documentary", age: "32", dur: 15.9, audio: "demo_audio/casting/v04.wav", descZh: "沉静干脆，情绪藏在字面之下，反差张力足", descEn: "Calm, crisp Mandarin narrator.", persona: "Poised, restrained Chinese male documentary narrator around 32." },
  { id: "breeze_preset_05", num: "05", lang: "zh-CN", gender: "male", hasRealAudio: true, isLocalPreset: true, nameZh: "冷峻电影旁白", nameEn: "Cinema Cool", age: "30", dur: 17.7, audio: "demo_audio/casting/v05.wav", descZh: "现代大银幕预告片质感，克制利落", descEn: "Modern cinema trailer narration.", persona: "Cool-headed Chinese male film narrator around 30 with quiet gravitas." },
  { id: "breeze_preset_01", num: "01", lang: "zh-CN", gender: "male", hasRealAudio: true, isLocalPreset: true, nameZh: "温暖克制叙事", nameEn: "Warm Narrative", age: "30", dur: 17.7, audio: "demo_audio/casting/v01.wav", descZh: "温润自然、娓娓道来，适合人文纪录与品牌故事", descEn: "Gentle, warm Mandarin storyteller.", persona: "Warm, gentle, composed Chinese male narrator around 30." },
  { id: "breeze_preset_02", num: "02", lang: "zh-CN", gender: "male", hasRealAudio: true, isLocalPreset: true, nameZh: "清亮沉静青年", nameEn: "Clear Youth", age: "28", dur: 16.5, audio: "demo_audio/casting/v02.wav", descZh: "年轻干净，贴近第一人称内心独白", descEn: "Clean, youthful Mandarin voice.", persona: "Clean, understated young Chinese male narrator around 28." },
  { id: "breeze_preset_03", num: "03", lang: "zh-CN", gender: "male", hasRealAudio: true, isLocalPreset: true, nameZh: "质感醇厚故事", nameEn: "Rich Storyteller", age: "34", dur: 16.7, audio: "demo_audio/casting/v03.wav", descZh: "略带胸腔温暖共鸣与历练感，不显老气", descEn: "Rich chest resonance with warmth.", persona: "Smooth, rich Chinese male storyteller around 34." },
  { id: "breeze_preset_07", num: "07", lang: "zh-CN", gender: "male", hasRealAudio: true, isLocalPreset: true, nameZh: "微磁克制叙事", nameEn: "Subtle Velvet", age: "33", dur: 16.7, audio: "demo_audio/casting/v07.wav", descZh: "低调绒感磁性，适合偏厚重的情感叙事", descEn: "Understated velvety baritone.", persona: "Restrained, grounded Chinese male narrator around 33." },
  { id: "breeze_preset_08", num: "08", lang: "zh-CN", gender: "male", hasRealAudio: true, isLocalPreset: true, nameZh: "笃定人物专访", nameEn: "Broadcast Doc", age: "35", dur: 17.1, audio: "demo_audio/casting/v08.wav", descZh: "高端纪实频道与人物专题片气质", descEn: "Dignified broadcast documentary clarity.", persona: "Dignified, composed Chinese male documentary narrator around 35." },
  { id: "breeze_preset_09", num: "09", lang: "zh-CN", gender: "male", hasRealAudio: true, isLocalPreset: true, nameZh: "清冷克制独白", nameEn: "Cool Monologue", age: "27", dur: 16.2, audio: "demo_audio/casting/v09.wav", descZh: "清冷疏离的旁观视角，适合冷色调情绪推进", descEn: "Detached, quietly poignant young observer voice.", persona: "Cool, clear, composed young Chinese male observer around 27." },
  { id: "recipe_zh_f_warm", num: "R1", lang: "zh-CN", gender: "female", hasRealAudio: false, nameZh: "治愈系人文女声", nameEn: "Warm Mandarin Female", age: "28", dur: 0, audio: null, descZh: "温柔知性、呼吸感自然，适合散文与品牌片", descEn: "Warm, thoughtful Mandarin female voice.", persona: "Gentle, warm Chinese female narrator around 28, natural conversational breath, soft studio mic." },
  { id: "recipe_zh_f_drama", num: "R2", lang: "zh-CN", gender: "female", hasRealAudio: false, nameZh: "坚韧女主独白", nameEn: "Resilient Female Lead", age: "26", dur: 0, audio: null, descZh: "清亮中带着倔强与克制，适合现代短剧内心独白", descEn: "Clear, quietly resilient young Mandarin female lead.", persona: "Clear, poised young Chinese female lead around 26 with subtle emotional strength." },
  { id: "recipe_zh_m_trailer", num: "R4", lang: "zh-CN", gender: "male", hasRealAudio: false, nameZh: "电影预告重低音", nameEn: "Trailer Deep Bass", age: "40", dur: 0, audio: null, descZh: "厚重低沉、极具压迫感与悬念", descEn: "Deep, resonant Mandarin baritone for trailers.", persona: "Deep resonant Chinese male trailer voice around 40, slow deliberate gravity." },
  { id: "recipe_en_f_brand", num: "R7", lang: "en-US", gender: "female", hasRealAudio: false, nameZh: "英文品牌女声 Elena", nameEn: "Elena · Brand Launch", age: "31", dur: 0, audio: null, descZh: "标准美音品牌宣传片女声，温润现代科技感", descEn: "Warm, poised US English female narrator.", persona: "Warm, poised American English female narrator around 31, clean modern cinema mic." },
  { id: "recipe_en_m_doc", num: "R9", lang: "en-US", gender: "male", hasRealAudio: false, nameZh: "英文纪实男声 Marcus", nameEn: "Marcus · Documentary", age: "36", dur: 0, audio: null, descZh: "沉稳理性美音纪实男声，适合深度专题片", descEn: "Grounded, articulate US English documentary narrator.", persona: "Grounded, articulate American English male documentary narrator around 36." }
];

const QUICK_STARTERS = [
  {
    id: "doc",
    titleZh: "人文纪录片开场",
    titleEn: "Documentary Opening",
    badgeZh: "平静克制",
    badgeEn: "Calm Narrative",
    descZh: "沉静书卷旁白，自然呼吸与留白",
    descEn: "Warm, poised documentary narration",
    voiceId: "breeze_preset_06",
    textZh: "有些故事，不需要大声宣讲，时间会替它说话。十年之后再回到这里，院子里的桂花树已经比屋檐还高。",
    textEn: "Some stories never need to be shouted. Time speaks for them, quietly, long after the lights fade.",
    styleZh: "语速稍缓，语气平静克制",
    styleEn: "Speak at a measured, calm, restrained pace."
  },
  {
    id: "brand",
    titleZh: "品牌宣传片女声",
    titleEn: "Brand Film Voiceover",
    badgeZh: "文字造音",
    badgeEn: "Voice Design",
    descZh: "温柔现代质感，适合产品发布与短片",
    descEn: "Warm modern voiceover for product launches",
    mode: "design",
    designLang: "zh-CN|female",
    personaZh: "28岁知性温暖的普通话女声，吐字柔和自然，棚录近讲质感。",
    personaEn: "Warm, poised 30yo American English female narrator, crisp studio microphone.",
    textZh: "当工具退到幕后，真正留下的，只有你想要表达的声音。",
    textEn: "When technology disappears into the background, all that remains is your craft.",
    styleZh: "语气柔和亲切，自然放松地讲述",
    styleEn: "Warm, sincere brand film voiceover, smooth natural pace."
  },
  {
    id: "trailer",
    titleZh: "悬疑预告片压迫感",
    titleEn: "Cinematic Trailer",
    badgeZh: "电影质感",
    badgeEn: "Trailer Gravity",
    descZh: "冷峻克制节奏，停顿充满戏剧张力",
    descEn: "Low, deliberate dramatic tension",
    voiceId: "breeze_preset_05",
    textZh: "如果真相只剩下最后一分钟，[叹气] 你敢按下播放键吗？",
    textEn: "If you only had sixty seconds to hear the truth, (sigh) would you press play?",
    styleZh: "语速放慢，语气严肃认真，停顿更有分量",
    styleEn: "Cinematic trailer gravity, slow deliberate pacing."
  }
];

const SFX_STARTERS = [
  {
    id: "rain",
    titleZh: "深夜雨打车窗 + 远雷",
    titleEn: "Night Rain on Car Window",
    badge: "10s · Stereo",
    descZh: "沉浸环境氛围，适合故事开场铺底",
    descEn: "Immersive ambient rain with soft rolling thunder",
    duration: 10,
    prompt: "Heavy rain tapping on a glass car window at night with soft distant rolling thunder, natural ambient foley"
  },
  {
    id: "whoosh",
    titleZh: "电影低频转场冲击",
    titleEn: "Cinematic Sub Whoosh",
    badge: "3s · Impact",
    descZh: "预告片切镜必备，扎实次低频扫频",
    descEn: "Deep trailer transition swell with sub-bass hit",
    duration: 3,
    prompt: "Deep cinematic low-end whoosh transition swell with clean sub bass impact and airy tail"
  },
  {
    id: "ui",
    titleZh: "玻璃质感科技提示音",
    titleEn: "Glass Sci-Fi Chime",
    badge: "2s · UI Hit",
    descZh: "干净通透的交互确认音效",
    descEn: "Crisp futuristic confirmation ping with soft shimmer",
    duration: 2,
    prompt: "Clean futuristic sci-fi UI confirmation chime, warm glass synth ping with subtle airy shimmer"
  }
];

const SFX_PRESETS = [
  { labelZh: "雨夜雷声", labelEn: "Rain & Thunder", duration: 10, prompt: "Heavy rain tapping on a glass window at night with soft distant rolling thunder, natural ambient foley" },
  { labelZh: "推开铁门", labelEn: "Iron Door Creak", duration: 4, prompt: "Heavy rusty iron door creaking open slowly in an empty stone corridor, crisp foley" },
  { labelZh: "科幻提示音", labelEn: "Sci-Fi Chime", duration: 2, prompt: "Clean futuristic sci-fi UI confirmation chime, glass synth ping with subtle airy tail" },
  { labelZh: "碎石脚步", labelEn: "Gravel Footsteps", duration: 6, prompt: "Steady footsteps walking on dry gravel path outdoors, close realistic foley" },
  { labelZh: "电影转场", labelEn: "Cinema Whoosh", duration: 3, prompt: "Deep cinematic low-end whoosh transition swell with sub bass impact" },
  { labelZh: "篝火噼啪", labelEn: "Campfire Crackle", duration: 10, prompt: "Warm wooden campfire crackling and popping gently outdoors at night" },
  { labelZh: "机械键盘", labelEn: "Mech Keyboard", duration: 5, prompt: "Crisp mechanical keyboard rapid typing clicks in a quiet room, close mic" },
  { labelZh: "林间微风", labelEn: "Forest Breeze", duration: 12, prompt: "Gentle wind blowing through pine forest leaves with distant soft bird chirps" }
];

const CONSENT_PHRASES = {
  "zh-CN": "我是此声音的拥有者并授权谷歌使用此声音创建语音合成模型",
  "en-US": "I am the owner of this voice and I consent to Google using this voice to create a synthetic voice model."
};

const ROLE_COLORS = ["#e59a2b", "#5ca9ff", "#10b981", "#a78bfa", "#ef4444", "#38bdf8"];
const voicePreviewCache = new Map();
const materializedRecipeIds = new Map();
const realWaveformCache = new Map(); // url -> number[] (48 normalized peaks 0..1)
const realWaveformPending = new Map(); // url -> Promise<number[]|null>

const ENGINE_CAPABILITIES = {
  breeze: {
    cuesZh: [
      { label: "笑", labelEn: "Laugh", tag: "[笑]" },
      { label: "轻笑", labelEn: "Chuckle", tag: "[轻笑]" },
      { label: "叹气", labelEn: "Sigh", tag: "[叹气]" },
      { label: "吸气", labelEn: "Gasp", tag: "[吸气]" },
      { label: "咳嗽", labelEn: "Cough", tag: "[咳嗽]" },
      { label: "清嗓子", labelEn: "Clears Throat", tag: "[清嗓子]" }
    ],
    cuesEn: [
      { label: "Laugh", tag: "(laugh)" },
      { label: "Chuckle", tag: "(chuckle)" },
      { label: "Sigh", tag: "(sigh)" },
      { label: "Gasp", tag: "(gasp)" },
      { label: "Cough", tag: "(cough)" },
      { label: "Clears Throat", tag: "(clears throat)" }
    ],
    moodsZh: [
      { label: "自然原味", labelEn: "Natural Clone", value: "", cfg: 1.0 },
      { label: "平静克制", labelEn: "Calm Measured", value: "语速稍缓，语气平静克制", cfg: 2.0 },
      { label: "温和亲切", labelEn: "Warm Friendly", value: "语气柔和亲切，自然放松地讲述", cfg: 2.0 },
      { label: "严肃郑重", labelEn: "Serious Firm", value: "语速放慢，语气严肃认真，停顿更有分量", cfg: 2.0 },
      { label: "轻快开心", labelEn: "Upbeat Happy", value: "语速稍快，语气轻快开心，带着笑意", cfg: 2.0 },
      { label: "低落疲惫", labelEn: "Tired Subdued", value: "语速放慢，语气低落疲惫，略带无力感", cfg: 2.0 },
      { label: "轻声耳语", labelEn: "Soft Whisper", value: "压低音量，轻声悄悄地说", cfg: 2.5 },
      { label: "前稳后激", labelEn: "Building Energy", value: "开头语气平静，后半句逐渐激动加强", cfg: 2.5 }
    ],
    moodsEn: [
      { label: "Natural Clone", value: "", cfg: 1.0 },
      { label: "Calm Measured", value: "Speak at a measured, calm, restrained pace.", cfg: 2.0 },
      { label: "Warm Friendly", value: "Warm, friendly, relaxed conversational delivery.", cfg: 2.0 },
      { label: "Serious Firm", value: "Speak slowly with a serious, firm tone.", cfg: 2.0 },
      { label: "Upbeat Happy", value: "Slightly faster, bright, happy delivery.", cfg: 2.0 },
      { label: "Tired Subdued", value: "Slow, low-energy, slightly exhausted tone.", cfg: 2.0 },
      { label: "Soft Whisper", value: "Lower the volume and whisper softly.", cfg: 2.5 },
      { label: "Building Energy", value: "Start calm, gradually rising in energy.", cfg: 2.5 }
    ]
  },
  gemini: {
    cuesPrimary: [
      { label: "短停顿", labelEn: "Short Pause", tag: "<short pause>" },
      { label: "长停顿", labelEn: "Long Pause", tag: "<long pause>" },
      { label: "换气", labelEn: "Breath", tag: "<breath>" },
      { label: "轻叹", labelEn: "Sigh", tag: "<sigh>" },
      { label: "轻笑", labelEn: "Chuckle", tag: "<chuckle>" },
      { label: "耳语", labelEn: "Whispers", tag: "<whispers>" }
    ],
    cuesMore: [
      { label: "大笑", labelEn: "Laugh", tag: "<laugh>" },
      { label: "倒吸气", labelEn: "Gasp", tag: "<gasp>" },
      { label: "轻咳", labelEn: "Cough", tag: "<cough>" },
      { label: "清嗓", labelEn: "Throat Clear", tag: "<throat-clearing>" },
      { label: "插话 |嗯哼|", labelEn: "Backchannel |mhm|", backchannel: "|嗯哼|" }
    ],
    moods: [
      { label: "自然原味", labelEn: "Natural", value: "" },
      { label: "沉静纪实", labelEn: "Documentary", value: "calm, restrained documentary storytelling" },
      { label: "温暖品牌", labelEn: "Brand Film", value: "warm sincere brand film voiceover, natural pace" },
      { label: "电影预告", labelEn: "Trailer", value: "cinematic trailer gravity, slow deliberate pacing" },
      { label: "紧张耳语", labelEn: "Tense Whisper", value: "whispered, nervous, close-mic tension" },
      { label: "轻快热情", labelEn: "Upbeat", value: "enthusiastic, upbeat and lively conversational delivery" },
      { label: "冷峻克制", labelEn: "Poised Cool", value: "cool poised observer, understated tension" }
    ]
  }
};

const isTextChinese = (text) => /[\u4e00-\u9fff]/.test(String(text || ""));

const ICONS = {
  play: `<svg class="ico ico-xs ico-fill" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>`,
  pause: `<svg class="ico ico-xs ico-fill" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>`,
  stop: `<svg class="ico ico-xs ico-fill" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>`,
  download: `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
  save: `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`,
  send: `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`,
  trash: `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,
  zap: `<svg class="ico ico-xs" viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
  refresh: `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`,
  arrowUp: `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="m18 15-6-6-6 6"/></svg>`,
  arrowDown: `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>`,
  x: `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
  pencil: `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  check: `<svg class="ico ico-xs" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>`,
  trophy: `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`,
  audioLines: `<svg class="ico" viewBox="0 0 24 24"><path d="M2 10v4"/><path d="M6 6v12"/><path d="M10 3v18"/><path d="M14 8v8"/><path d="M18 5v14"/><path d="M22 10v4"/></svg>`
};

/* ==========================================================================
   CORE HELPERS (Rule #5: Fail Loudly + Strict ARIA Disabled + Safe Selectors)
   ========================================================================== */
function setDisabled(el, disabled) {
  if (!el) return;
  if (disabled) el.setAttribute("aria-disabled", "true");
  else el.removeAttribute("aria-disabled");
}

function isDisabled(el) {
  return Boolean(el && el.getAttribute("aria-disabled") === "true");
}

function cssEsc(val) {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(String(val ?? ""));
  return String(val ?? "").replace(/["\\]/g, "\\$&");
}

function syncRangeFill(el) {
  if (!el) return;
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const val = Number(el.value || 0);
  const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
  el.style.setProperty("--progress", `${pct.toFixed(1)}%`);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

let toastTimer = null;
function showToast(msg, durationMs = 3400) {
  const toast = document.getElementById("app-toast");
  if (!toast || !msg) return;
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), durationMs);
}

function surfaceServerWarnings(res) {
  if (!res || typeof res !== "object") return;
  if (res.asr_warning) showToast(`ASR: ${res.asr_warning}`, 4600);
  if (res.translation_note) showToast(res.translation_note, 4600);
  if (Array.isArray(res.warnings) && res.warnings.length) {
    showToast(res.warnings.join(" · "), 4600);
  }
}

async function safeJson(res) {
  return await res.json().catch(() => ({}));
}

async function apiPost(url, body, { signal } = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {})
  });
  const data = await safeJson(res);
  if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
  return data;
}

async function downloadAudioFile(url, filename) {
  if (!url) return showToast(state.lang === "zh" ? "暂无可下载音频" : "No audio available");
  try {
    const res = await fetch(url);
    if (!res.ok) {
      const errData = await safeJson(res);
      throw new Error(errData.detail || `HTTP ${res.status}`);
    }
    const blob = await res.blob();
    saveBlobFile(filename, blob);
    showToast(state.lang === "zh" ? `✓ 已下载 ${filename}` : `✓ Downloaded ${filename}`);
  } catch (err) {
    showToast(state.lang === "zh" ? `下载失败: ${err.message}` : `Download failed: ${err.message}`);
  }
}

function saveBlobFile(filename, blob) {
  if (window.webkit?.messageHandlers?.saveFile) {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
      window.webkit.messageHandlers.saveFile.postMessage({ filename, base64 });
    };
    reader.readAsDataURL(blob);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

/* ==========================================================================
   IN-APP DARK CONFIRMATION DIALOG & BACKDROP DISMISSAL (Safari/WKWebView Safe)
   ========================================================================== */
let confirmResolver = null;
function confirmDialog({ title, message, okLabel, danger = true } = {}) {
  const dlg = document.getElementById("dialog-confirm");
  if (!dlg) return Promise.resolve(false);
  const titleEl = document.getElementById("confirm-title");
  const msgEl = document.getElementById("confirm-message");
  const okBtn = document.getElementById("btn-confirm-ok");
  if (titleEl) titleEl.textContent = title || t("confirmDefaultTitle");
  if (msgEl) msgEl.textContent = message || "";
  if (okBtn) {
    okBtn.textContent = okLabel || t("btnConfirmOk");
    okBtn.classList.toggle("btn-danger", danger);
    okBtn.classList.toggle("btn-primary", !danger);
  }
  if (confirmResolver) {
    confirmResolver(false);
    confirmResolver = null;
  }
  return new Promise((resolve) => {
    confirmResolver = resolve;
    dlg.showModal();
  });
}

document.getElementById("btn-confirm-ok")?.addEventListener("click", () => {
  const r = confirmResolver;
  confirmResolver = null;
  document.getElementById("dialog-confirm")?.close();
  if (r) r(true);
});
document.getElementById("btn-confirm-cancel")?.addEventListener("click", () => {
  const r = confirmResolver;
  confirmResolver = null;
  document.getElementById("dialog-confirm")?.close();
  if (r) r(false);
});
document.getElementById("dialog-confirm")?.addEventListener("close", () => {
  if (confirmResolver) {
    const r = confirmResolver;
    confirmResolver = null;
    r(false);
  }
});

// Enable backdrop-click dismissal for all <dialog> elements (Safari / WKWebView support)
document.querySelectorAll("dialog").forEach((dlg) => {
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close("cancel");
  });
});

/* ==========================================================================
   STATE MANAGEMENT (Single Source of Truth)
   ========================================================================== */
const qsSaveNameDrafts = {};
let qsCloneSaveCtxKey = "";
let editingVoiceId = null;
let onboardDismissed = false;
const retakingSegIds = new Set();
let lastDirectorSnapshot = null;

function getDefaultProjects() {
  return [
    {
      id: "proj-zh-doc",
      nameZh: "演示 · 许长安纪实旁白 (ZH)",
      nameEn: "Demo · Documentary Narration (ZH)",
      type: "narration",
      lang: "zh-CN",
      cast: [
        { roleId: "narrator", roleNameZh: "主旁白 · 6号沉静书卷", roleNameEn: "Lead Narrator · #06", voiceId: "breeze_preset_06", color: "#f5a623", lang: "zh-CN", descZh: "29岁原生中文纪实叙事", descEn: "29yo Mandarin documentary narrator", previewAudio: "demo_audio/casting/v06.wav", refAudio: "demo_audio/casting/v06.wav", refText: "" }
      ],
      segments: [
        {
          id: "seg-1",
          title: "01 · 离开十年",
          roleId: "narrator",
          style: "平静舒缓，自然纪实",
          text: "许长安离开许家村十年。\n这十年，他从送货员做起，后来创办云舟集团。",
          selectedTake: 0,
          takes: [{ label: "版本 1 ★", note: "Demo", dur: 26.96, audio: "demo_audio/takes/01_part1.wav", seed: 14, synthText: "许长安离开许家村十年。\n这十年，他从送货员做起，后来创办云舟集团。", synthStyle: "平静舒缓，自然纪实", synthRoleId: "narrator" }]
        },
        {
          id: "seg-2",
          title: "02 · 回村之前",
          roleId: "narrator",
          style: "沉稳克制，纪实旁白",
          text: "许长安回村之前，想过很多场面。\n他想看见最真实的家。",
          selectedTake: 0,
          takes: [{ label: "版本 1 ★", note: "Demo", dur: 26.97, audio: "demo_audio/takes/02_part2.wav", seed: 41, synthText: "许长安回村之前，想过很多场面。\n他想看见最真实的家。", synthStyle: "沉稳克制，纪实旁白", synthRoleId: "narrator" }]
        }
      ]
    },
    {
      id: "proj-zh-dialogue",
      nameZh: "演示 · 多角色剧场对白 (ZH)",
      nameEn: "Demo · Multi-Speaker Drama (ZH)",
      type: "dialogue",
      lang: "zh-CN",
      cast: [
        { roleId: "narrator", roleNameZh: "旁白 · 6号沉静书卷", roleNameEn: "Narrator · #06", voiceId: "breeze_preset_06", color: "#f5a623", lang: "zh-CN", descZh: "场景叙述", descEn: "Scene narration", previewAudio: "demo_audio/casting/v06.wav", refAudio: "demo_audio/casting/v06.wav", refText: "" },
        { roleId: "protagonist", roleNameZh: "主角 · 9号清冷独白", roleNameEn: "Protagonist · #09", voiceId: "breeze_preset_09", color: "#5ca9ff", lang: "zh-CN", descZh: "青年男声", descEn: "Young male lead", previewAudio: "demo_audio/casting/v09.wav", refAudio: "demo_audio/casting/v09.wav", refText: "" }
      ],
      segments: [
        { id: "dlg-1", title: "01 · 院门旁白", roleId: "narrator", style: "平静克制", text: "夜色压低了老屋的瓦檐。", selectedTake: 0, takes: [{ label: "版本 1 ★", note: "Demo", dur: 2.56, audio: "demo_audio/takes/dlg_01.wav", seed: 71, synthText: "夜色压低了老屋的瓦檐。", synthStyle: "平静克制", synthRoleId: "narrator" }] },
        { id: "dlg-2", title: "02 · 主角回应", roleId: "protagonist", style: "克制冷淡", text: "没事，我就在偏屋凑合一晚，天亮就走。", selectedTake: 0, takes: [{ label: "版本 1 ★", note: "Demo", dur: 3.20, audio: "demo_audio/takes/dlg_02.wav", seed: 95, synthText: "没事，我就在偏屋凑合一晚，天亮就走。", synthStyle: "克制冷淡", synthRoleId: "protagonist" }] }
      ]
    }
  ];
}

function getDefaultState() {
  return {
    lang: "zh",
    activeTab: "studio",
    studioMode: "quick",
    activeProjectId: "proj-zh-doc",
    model: "breeze-tts-2",
    sampleRate: 48000,
    defaultGapSec: 0.35,
    asrEngine: "auto",
    adrLanguage: "zh-CN",
    sidebarCompact: false,
    inspectorOpen: false,
    inspectorWidth: 320,
    inspectorTab: "cast",
    voicesTab: "builtin",
    voicesCompatOnly: true,
    localBreezeVoices: [],
    quickHistory: [],
    sfxHistory: [],
    sfx: { duration: 5.0, steps: 8, cfgScale: 1.0, negativePrompt: "", seed: "", autoTranslate: true },
    breeze: { guidanceScale: null, seed: "", guidanceAutoMigrated: true },
    llm: { provider: "gemini", model: "gemini-4-hydrogen", base_url: "http://localhost:11434/v1" },
    projects: getDefaultProjects(),
    fx: { hpfOn: true, hpfFreq: 85, fadeInMs: 40, deessOn: true, deessAmt: 25, levelOn: true, eqOn: false, eqLow: 1.5, eqHigh: -1.0, lufs: "-14" }
  };
}

function sanitizeVoiceModel(modelId) {
  if (!modelId || modelId === "breeze-tts-2") return "breeze-tts-2";
  return "gemini-3.8-flash-tts";
}

function loadState() {
  const base = getDefaultState();
  try {
    let raw = localStorage.getItem(STORAGE_KEY);
    let migratedFromLegacy = false;
    if (!raw) {
      for (const legacyKey of LEGACY_STORAGE_KEYS) {
        const legacyRaw = localStorage.getItem(legacyKey);
        if (legacyRaw) {
          raw = legacyRaw;
          migratedFromLegacy = true;
          break;
        }
      }
    }
    if (!raw) return base;
    const saved = JSON.parse(raw);
    const projects = Array.isArray(saved.projects) && saved.projects.length ? saved.projects : base.projects;
    for (const p of projects) {
      for (const c of (p.cast || [])) {
        const m = String(c.refAudio || c.previewAudio || "").match(/demo_audio\/casting\/v(0[1-9])\.wav$/);
        if (m && String(c.voiceId || "").startsWith("voice_")) c.voiceId = `breeze_preset_${m[1]}`;
      }
      for (const s of (p.segments || [])) {
        for (const tk of (s.takes || [])) {
          if (tk.audio && tk.synthText == null) {
            tk.synthText = s.text;
            tk.synthStyle = s.style || "";
            tk.synthRoleId = s.roleId;
          }
        }
      }
    }
    const mergedBreeze = { ...base.breeze, ...(saved.breeze || {}) };
    // Migrate legacy untouched default 1.0 -> null (Auto); preserve explicit user overrides like 2.5 / 4.0
    if (!saved.breeze?.guidanceAutoMigrated && Number(mergedBreeze.guidanceScale) === 1.0) {
      mergedBreeze.guidanceScale = null;
    }
    mergedBreeze.guidanceAutoMigrated = true;
    const merged = {
      ...base,
      ...saved,
      model: sanitizeVoiceModel(saved.model || base.model),
      fx: { ...base.fx, ...(saved.fx || {}) },
      breeze: mergedBreeze,
      sfx: { ...base.sfx, ...(saved.sfx || {}) },
      sfxHistory: Array.isArray(saved.sfxHistory) ? saved.sfxHistory : [],
      llm: { ...base.llm, ...(saved.llm || {}) },
      projects
    };
    if (migratedFromLegacy) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(merged)); } catch {}
    }
    return merged;
  } catch {
    return base;
  }
}

let state = loadState();
state.focusedSegId = (state.projects.find(p => p.id === state.activeProjectId) || state.projects[0]).segments[0]?.id || null;
state.playingId = null;
state.masterQueueIdx = -1;
state.backend = { ok: false, checked: false, has_gemini_key: false, ffmpeg_ready: false, whisper_ready: false, gemini_transcribe_ready: false, breeze_ready: false, breeze: null, sfx_ready: false, sfx: null };
state.qaResults = {};
state.cloudVoices = { custom: [], prebuilt: [], loaded: false, loading: false, search: "" };
state.voicesLang = "all";
state.voicesGender = "all";
state.voicesAuditionText = "";
state.quick = {
  mode: "preset", // "preset" | "clone" | "design"
  voiceId: "breeze_preset_06",
  refAudio: "demo_audio/casting/v06.wav",
  refOrigAudio: "demo_audio/casting/v06.wav",
  refCleanStandard: null,
  refCleanStrong: null,
  refDenoised: false,
  refDenoiseStrength: "standard",
  refDenoiseMethod: "",
  refDuration: null,
  refOrigDuration: null,
  refTrimmed: false,
  refText: ""
};
state.adr = { sessionId: "", origUrl: "", currentUrl: "", abMode: "orig", duration: 0, segments: [] };
state.remixTarget = null;
state.remixPreview = null;

function resetQuickRefState(refAudio = null, refText = "") {
  state.quick.refAudio = refAudio;
  state.quick.refOrigAudio = refAudio;
  state.quick.refCleanStandard = null;
  state.quick.refCleanStrong = null;
  state.quick.refDenoised = false;
  state.quick.refDenoiseStrength = "standard";
  state.quick.refDenoiseMethod = "";
  state.quick.refDuration = null;
  state.quick.refOrigDuration = null;
  state.quick.refTrimmed = false;
  state.quick.refText = refText;
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      lang: state.lang,
      activeTab: state.activeTab,
      studioMode: state.studioMode,
      activeProjectId: state.activeProjectId,
      model: state.model,
      sampleRate: state.sampleRate,
      defaultGapSec: state.defaultGapSec,
      asrEngine: state.asrEngine,
      adrLanguage: state.adrLanguage,
      sidebarCompact: state.sidebarCompact,
      inspectorOpen: Boolean(state.inspectorOpen),
      inspectorWidth: state.inspectorWidth,
      inspectorTab: state.inspectorTab,
      voicesTab: state.voicesTab,
      voicesCompatOnly: state.voicesCompatOnly,
      localBreezeVoices: state.localBreezeVoices,
      quickHistory: (state.quickHistory || []).slice(0, 20),
      sfxHistory: (state.sfxHistory || []).slice(0, 30),
      sfx: state.sfx,
      breeze: state.breeze,
      llm: state.llm,
      projects: state.projects,
      fx: state.fx
    }));
  } catch {
    // ignore storage quota errors
  }
}

const t = (key) => (window.I18N?.[state.lang]?.[key]) || (window.I18N?.zh?.[key]) || key;
const getProject = () => state.projects.find(p => p.id === state.activeProjectId) || state.projects[0];
const getRole = (roleId) => getProject().cast.find(c => c.roleId === roleId) || getProject().cast[0];
const roleLabel = (role) => state.lang === "zh" ? role.roleNameZh : role.roleNameEn;
const isBreezeModel = (m = state.model) => m === "breeze-tts-2";

/* ==========================================================================
   REAL WEB AUDIO DECODED WAVEFORMS + CLICK-TO-SEEK
   ========================================================================== */
let sharedAudioCtx = null;
function getAudioContext() {
  if (!sharedAudioCtx) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (Ctor) sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

function decodeWaveformPeaks(url, barCount = 48) {
  if (!url) return Promise.resolve(null);
  if (realWaveformCache.has(url)) return Promise.resolve(realWaveformCache.get(url));
  if (realWaveformPending.has(url)) return realWaveformPending.get(url);

  const p = (async () => {
    try {
      const ctx = getAudioContext();
      if (!ctx) return null;
      const res = await fetch(url);
      if (!res.ok) return null;
      const arrBuf = await res.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(arrBuf.slice(0));
      const ch = audioBuf.getChannelData(0);
      const step = Math.max(1, Math.floor(ch.length / barCount));
      const peaks = [];
      let maxVal = 0.001;
      for (let i = 0; i < barCount; i++) {
        const start = i * step;
        const end = Math.min(ch.length, start + step);
        let sumSq = 0;
        let peak = 0;
        const stride = Math.max(1, Math.floor((end - start) / 64));
        let count = 0;
        for (let j = start; j < end; j += stride) {
          const v = Math.abs(ch[j]);
          if (v > peak) peak = v;
          sumSq += v * v;
          count++;
        }
        const rms = count ? Math.sqrt(sumSq / count) : 0;
        const val = rms * 0.65 + peak * 0.35;
        peaks.push(val);
        if (val > maxVal) maxVal = val;
      }
      const norm = peaks.map(v => Math.max(0.12, Math.min(1, v / maxVal)));
      if (realWaveformCache.size > 80) {
        const firstKey = realWaveformCache.keys().next().value;
        realWaveformCache.delete(firstKey);
      }
      realWaveformCache.set(url, norm);
      return norm;
    } catch {
      return null;
    } finally {
      realWaveformPending.delete(url);
    }
  })();

  realWaveformPending.set(url, p);
  return p;
}

function renderWaveBarsPlaceholder(url, barCount = 48) {
  const cached = realWaveformCache.get(url);
  const bars = [];
  for (let i = 0; i < barCount; i++) {
    const px = cached ? Math.round(4 + cached[i] * 22) : 8;
    bars.push(`<span class="qs-wave-bar" style="height:${px}px"></span>`);
  }
  return bars.join("");
}

function hydrateRealWaveforms(container) {
  if (!container) return;
  container.querySelectorAll(".qs-wave-bars[data-wave-url]").forEach((el) => {
    const url = el.dataset.waveUrl;
    if (!url) return;
    if (realWaveformCache.has(url)) {
      applyPeaksToWaveEl(el, realWaveformCache.get(url));
      return;
    }
    decodeWaveformPeaks(url, 48).then((peaks) => {
      if (peaks && el.isConnected) applyPeaksToWaveEl(el, peaks);
    });
  });
}

function applyPeaksToWaveEl(el, peaks) {
  const bars = el.querySelectorAll(".qs-wave-bar");
  bars.forEach((bar, i) => {
    const p = peaks[i] ?? 0.25;
    bar.style.height = `${Math.round(4 + p * 22)}px`;
  });
}

/* ==========================================================================
   1 UNIFIED PERSISTENT GLOBAL AUDIO PLAYER (SURGICAL DOM UPDATES, ZERO NUKE)
   ========================================================================== */
const globalAudio = document.getElementById("global-audio");
let gpCurrent = null;
let gpOnEnded = null;
let gpStopAt = null;
let masterGapTimer = null;
let pendingMetadataAbort = null;

function clearMasterGapTimer() {
  if (masterGapTimer) {
    clearTimeout(masterGapTimer);
    masterGapTimer = null;
  }
}

function abortPendingMetadata() {
  if (pendingMetadataAbort) {
    pendingMetadataAbort.abort();
    pendingMetadataAbort = null;
  }
}

function isIdPlaying(id) {
  return Boolean(id && state.playingId === id && globalAudio && !globalAudio.paused);
}

function syncGlobalPlayerVisibility() {
  const bar = document.getElementById("global-player");
  if (!bar) return;
  const shouldShow = Boolean(gpCurrent?.url);
  bar.classList.toggle("hidden", !shouldShow);
}

function dismissGlobalAudio() {
  clearMasterGapTimer();
  abortPendingMetadata();
  if (globalAudio) {
    globalAudio.pause();
    globalAudio.currentTime = 0;
  }
  gpCurrent = null;
  state.playingId = null;
  state.masterQueueIdx = -1;
  gpOnEnded = null;
  gpStopAt = null;
  updateGlobalPlayerUI();
  syncGlobalPlayerVisibility();
  syncPlaybackStatesUI();
}

function playGlobalAudio({ url, id, title, meta = "", startTime = null, endTime = null, seekRatio = null, onEnded = null }) {
  clearMasterGapTimer();
  abortPendingMetadata();
  if (!url || !globalAudio) {
    showToast(state.lang === "zh" ? "该条目暂无可播放音频，请先生成" : "No audio available yet");
    return;
  }
  if (state.playingId === id && !globalAudio.paused && seekRatio === null && startTime === null) {
    globalAudio.pause();
    gpStopAt = null;
    updateGlobalPlayerUI();
    syncPlaybackStatesUI();
    return;
  }
  gpCurrent = { url, id, title, meta };
  gpOnEnded = onEnded;
  gpStopAt = (typeof endTime === "number" && Number.isFinite(endTime)) ? endTime : null;
  state.playingId = id;
  syncGlobalPlayerVisibility();

  const startPlayback = () => {
    if (typeof seekRatio === "number" && Number.isFinite(seekRatio) && Number.isFinite(globalAudio.duration) && globalAudio.duration > 0) {
      try { globalAudio.currentTime = Math.max(0, Math.min(globalAudio.duration, seekRatio * globalAudio.duration)); } catch { /* ignore */ }
    } else if (typeof startTime === "number" && Number.isFinite(startTime) && startTime > 0) {
      try { globalAudio.currentTime = startTime; } catch { /* ignore */ }
    }
    globalAudio.playbackRate = Number(document.getElementById("gp-rate")?.value || 1);
    globalAudio.play().then(() => {
      updateGlobalPlayerUI();
      syncPlaybackStatesUI();
    }).catch((err) => {
      state.playingId = null;
      gpStopAt = null;
      updateGlobalPlayerUI();
      syncPlaybackStatesUI();
      showToast(state.lang === "zh" ? `播放失败: ${err.message}` : `Playback failed: ${err.message}`);
    });
  };

  const resolvedUrl = new URL(url, location.href).href;
  const needSeekOnMeta = (typeof startTime === "number" && Number.isFinite(startTime) && startTime > 0) || (typeof seekRatio === "number" && Number.isFinite(seekRatio));
  if (globalAudio.src !== resolvedUrl) {
    globalAudio.src = url;
    if (needSeekOnMeta) {
      pendingMetadataAbort = new AbortController();
      globalAudio.addEventListener("loadedmetadata", () => {
        pendingMetadataAbort = null;
        startPlayback();
      }, { once: true, signal: pendingMetadataAbort.signal });
      globalAudio.load();
      return;
    }
  } else if (startTime === null && seekRatio === null) {
    try { globalAudio.currentTime = 0; } catch { /* ignore */ }
  }
  startPlayback();
}

function stopGlobalAudio() {
  clearMasterGapTimer();
  abortPendingMetadata();
  if (globalAudio) {
    globalAudio.pause();
    globalAudio.currentTime = 0;
  }
  state.playingId = null;
  state.masterQueueIdx = -1;
  gpOnEnded = null;
  gpStopAt = null;
  updateGlobalPlayerUI();
  syncPlaybackStatesUI();
}

function updateGlobalPlayerUI() {
  const playBtn = document.getElementById("gp-play-btn");
  const titleEl = document.getElementById("gp-title");
  const metaEl = document.getElementById("gp-meta");
  const dlBtn = document.getElementById("gp-download");
  const curEl = document.getElementById("gp-time-cur");
  const timeEl = document.getElementById("gp-time");
  const seekEl = document.getElementById("gp-seek");

  const hasAudio = Boolean(gpCurrent?.url);
  const isPlaying = hasAudio && globalAudio && !globalAudio.paused;
  if (playBtn) {
    setDisabled(playBtn, !hasAudio);
    playBtn.innerHTML = isPlaying ? ICONS.pause : ICONS.play;
  }
  if (dlBtn) setDisabled(dlBtn, !hasAudio);
  if (titleEl) titleEl.textContent = gpCurrent?.title || t("gpIdleTitle");
  if (metaEl) metaEl.textContent = gpCurrent?.meta || t("gpIdleMeta");

  if (globalAudio && Number.isFinite(globalAudio.duration) && globalAudio.duration > 0) {
    const cur = globalAudio.currentTime || 0;
    const dur = globalAudio.duration;
    if (curEl) curEl.textContent = formatTime(cur);
    if (timeEl) timeEl.textContent = formatTime(dur);
    if (seekEl) {
      seekEl.value = String(Math.round((cur / dur) * 1000));
      syncRangeFill(seekEl);
    }
    // Update interactive waveform bar fill on active playing card (Quick or SFX)
    document.querySelectorAll(".qs-take-card.is-playing").forEach((activeCard) => {
      const ratio = Math.max(0, Math.min(1, cur / dur));
      const bars = activeCard.querySelectorAll(".qs-wave-bar");
      const playedCount = Math.round(ratio * bars.length);
      bars.forEach((b, i) => b.classList.toggle("is-played", i < playedCount));
      const wt = activeCard.querySelector(".qs-wave-time");
      if (wt) wt.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
    });
  } else if (!hasAudio) {
    if (curEl) curEl.textContent = "00:00";
    if (timeEl) timeEl.textContent = "00:00";
    if (seekEl) {
      seekEl.value = "0";
      syncRangeFill(seekEl);
    }
  }
}

/* Surgical playback state sync — NEVER rebuilds DOM via innerHTML so inputs & IME keep focus! */
function syncPlaybackStatesUI() {
  const playTxt = t("btnAudition");
  const stopTxt = t("btnStop");

  // 1. Quick Studio & SFX cards
  document.querySelectorAll(".qs-take-card[data-take-id]").forEach((card) => {
    const tid = card.dataset.takeId;
    const playing = isIdPlaying(tid);
    const wasPlaying = card.classList.contains("is-playing");
    card.classList.toggle("is-playing", playing);
    if (wasPlaying && !playing) {
      card.querySelectorAll(".qs-wave-bar.is-played").forEach(b => b.classList.remove("is-played"));
      const wt = card.querySelector(".qs-wave-time");
      if (wt && wt.dataset.durText) wt.textContent = wt.dataset.durText;
    }
    const btn = card.querySelector("[data-qs-play], [data-sfx-play]");
    if (btn) {
      btn.classList.toggle("btn-primary", playing);
      btn.innerHTML = `${playing ? ICONS.stop : ICONS.play}<span>${playing ? stopTxt : playTxt}</span>`;
    }
  });

  // 2. Quick Studio active voice audition & ref audio play
  const audVoiceBtn = document.getElementById("btn-qs-audition-voice");
  if (audVoiceBtn && !isDisabled(audVoiceBtn)) {
    const playing = isIdPlaying(`qs:voice:${state.quick.voiceId}`);
    audVoiceBtn.classList.toggle("btn-primary", playing);
    audVoiceBtn.innerHTML = `${playing ? ICONS.stop : ICONS.play}<span>${playing ? stopTxt : playTxt}</span>`;
  }
  const playRefBtn = document.getElementById("btn-qs-play-ref");
  if (playRefBtn) {
    const playing = isIdPlaying("qs:ref");
    playRefBtn.classList.toggle("btn-primary", playing);
    playRefBtn.innerHTML = `${playing ? ICONS.stop : ICONS.play}<span>${playing ? stopTxt : playTxt}</span>`;
  }

  // 3. Longform script cards & master play-all button
  const isMaster = Boolean(state.playingId && String(state.playingId).startsWith("master:") && globalAudio && !globalAudio.paused);
  const playAllBtn = document.querySelector("[data-lf-play-all]");
  if (playAllBtn) {
    playAllBtn.classList.toggle("is-active", isMaster);
    playAllBtn.innerHTML = `${isMaster ? ICONS.stop : ICONS.play}<span>${isMaster ? t("btnStopPlayAll") : t("btnPlayAll")}</span>`;
  }
  document.querySelectorAll(".seg-card[data-seg-id]").forEach((card) => {
    const sid = card.dataset.segId;
    const playing = isIdPlaying(sid) || isIdPlaying(`master:${sid}`);
    card.classList.toggle("is-playing", playing);
    const orb = card.querySelector("[data-play-seg]");
    if (orb) {
      orb.classList.toggle("is-playing", playing);
      orb.innerHTML = playing ? ICONS.stop : ICONS.play;
    }
  });
  document.querySelectorAll("[data-preview-role]").forEach((btn) => {
    if (isDisabled(btn)) return;
    const playing = isIdPlaying(`role:${btn.dataset.previewRole}`);
    btn.innerHTML = playing ? ICONS.stop : ICONS.play;
  });

  // 4. Voices grid cards
  document.querySelectorAll(".casting-card[data-voice-id]").forEach((card) => {
    const vid = card.dataset.voiceId;
    const playing = isIdPlaying(`cast:${vid}`);
    card.classList.toggle("is-playing", playing);
    const btn = card.querySelector("[data-cast-play]");
    if (btn && !isDisabled(btn)) {
      btn.classList.toggle("btn-primary", playing);
      btn.innerHTML = `${playing ? ICONS.stop : ICONS.play}<span>${playing ? stopTxt : playTxt}</span>`;
    }
  });

  // 5. ADR lines & full track play button
  const adrPlayBtn = document.getElementById("btn-adr-play");
  if (adrPlayBtn) {
    const adrFullPlaying = isIdPlaying("adr:orig") || isIdPlaying("adr:patched");
    adrPlayBtn.innerHTML = `${adrFullPlaying ? ICONS.stop : ICONS.play}<span>${adrFullPlaying ? stopTxt : t("adrPlayAllBtn")}</span>`;
  }
  document.querySelectorAll(".adr-line-card[data-adr-card]").forEach((card) => {
    const idx = card.dataset.adrCard;
    const playing = isIdPlaying(`adr:seg:${idx}`);
    card.classList.toggle("is-playing", playing);
    const btn = card.querySelector("[data-adr-play-seg]");
    if (btn) {
      btn.classList.toggle("is-active", playing);
      btn.innerHTML = `${playing ? ICONS.stop : ICONS.play}<span>${playing ? stopTxt : t("btnPlaySeg")}</span>`;
    }
  });
}

if (globalAudio) {
  globalAudio.addEventListener("timeupdate", () => {
    if (gpStopAt !== null && !globalAudio.paused && globalAudio.currentTime >= gpStopAt) {
      globalAudio.pause();
      gpStopAt = null;
      state.playingId = null;
      updateGlobalPlayerUI();
      syncPlaybackStatesUI();
      return;
    }
    updateGlobalPlayerUI();
  });
  globalAudio.addEventListener("loadedmetadata", updateGlobalPlayerUI);
  globalAudio.addEventListener("play", () => { updateGlobalPlayerUI(); syncPlaybackStatesUI(); });
  globalAudio.addEventListener("pause", () => { updateGlobalPlayerUI(); syncPlaybackStatesUI(); });
  globalAudio.addEventListener("ended", () => {
    const cb = gpOnEnded;
    if (cb) cb();
    else {
      state.playingId = null;
      updateGlobalPlayerUI();
      syncPlaybackStatesUI();
    }
  });
}

document.getElementById("gp-play-btn")?.addEventListener("click", () => {
  if (!gpCurrent?.url || !globalAudio || isDisabled(document.getElementById("gp-play-btn"))) return;
  if (globalAudio.paused) {
    state.playingId = gpCurrent.id;
    globalAudio.play().then(() => {
      updateGlobalPlayerUI();
      syncPlaybackStatesUI();
    }).catch((err) => {
      state.playingId = null;
      updateGlobalPlayerUI();
      syncPlaybackStatesUI();
      showToast(state.lang === "zh" ? `播放失败: ${err.message}` : `Playback failed: ${err.message}`);
    });
  } else {
    globalAudio.pause();
    updateGlobalPlayerUI();
    syncPlaybackStatesUI();
  }
});

document.getElementById("gp-seek")?.addEventListener("input", (e) => {
  if (globalAudio && Number.isFinite(globalAudio.duration) && globalAudio.duration > 0) {
    globalAudio.currentTime = (Number(e.target.value) / 1000) * globalAudio.duration;
  }
});

document.getElementById("gp-rate")?.addEventListener("change", (e) => {
  if (globalAudio) globalAudio.playbackRate = Number(e.target.value || 1);
});

document.getElementById("gp-download")?.addEventListener("click", () => {
  if (!gpCurrent?.url || isDisabled(document.getElementById("gp-download"))) return;
  const safeName = `${(gpCurrent.title || "audio").replace(/[^\w\u4e00-\u9fff-]+/g, "_")}.wav`;
  downloadAudioFile(gpCurrent.url, safeName);
});
document.getElementById("gp-close")?.addEventListener("click", dismissGlobalAudio);

function playMasterFrom(idx = 0) {
  clearMasterGapTimer();
  const proj = getProject();
  const segs = proj.segments;
  let nextIdx = idx;
  while (nextIdx < segs.length && !segs[nextIdx]?.takes?.[segs[nextIdx].selectedTake]?.audio) {
    nextIdx += 1;
  }
  if (nextIdx >= segs.length) {
    if (idx === 0) showToast(state.lang === "zh" ? "当前剧本还没有已生成的音频，请先点击「生成全部」" : "No generated audio yet. Click Render All first.");
    else stopGlobalAudio();
    return;
  }
  const seg = segs[nextIdx];
  const tk = seg.takes[seg.selectedTake];
  const gapSec = nextIdx < segs.length - 1 ? getSegPauseAfter(proj, seg) : 0;
  state.masterQueueIdx = nextIdx;
  playGlobalAudio({
    url: tk.audio,
    id: `master:${seg.id}`,
    title: `${seg.title}`,
    meta: state.lang === "zh" ? `长篇连播 (${nextIdx + 1}/${segs.length})` : `Sequence (${nextIdx + 1}/${segs.length})`,
    onEnded: () => {
      if (gapSec > 0 && nextIdx + 1 < segs.length) {
        masterGapTimer = setTimeout(() => {
          masterGapTimer = null;
          playMasterFrom(nextIdx + 1);
        }, Math.round(gapSec * 1000));
      } else {
        playMasterFrom(nextIdx + 1);
      }
    }
  });
}

/* ==========================================================================
   VOICE POOL, COMPATIBILITY & OPTGROUP SELECT BUILDER
   ========================================================================== */
function getAllVoicePool() {
  const cloudCustom = (state.cloudVoices.custom || []).map((v, idx) => ({
    id: v.id,
    num: `C${idx + 1}`,
    lang: v.language_code || "zh-CN",
    gender: v.gender || "neutral",
    hasRealAudio: false,
    isCloud: true,
    cloudType: v.type || "prompted",
    nameZh: v.display_name || v.id,
    nameEn: v.display_name || v.id,
    age: v.pitch || "",
    audio: v.cachedPreviewUrl || null,
    descZh: v.description || v.persona || "Gemini 云端自定义声优",
    descEn: v.description || v.persona || "Gemini Cloud Custom Voice",
    persona: v.description || "",
    baseVoice: v.base_voice || ""
  }));

  const cloudPrebuilt = (state.cloudVoices.prebuilt || []).map((v, idx) => ({
    id: v.id,
    num: `G${idx + 1}`,
    lang: v.language_code || "en-US",
    gender: v.gender || "neutral",
    hasRealAudio: false,
    isCloud: true,
    cloudType: "prebuilt",
    nameZh: `${v.display_name || v.id}${v.accent ? ` · ${v.accent}` : ""}`,
    nameEn: `${v.display_name || v.id}${v.accent ? ` · ${v.accent}` : ""}`,
    age: v.pitch || "",
    audio: null,
    descZh: v.description || "Gemini Official Studio Voice",
    descEn: v.description || "Gemini Official Studio Voice",
    persona: v.description || ""
  }));

  return {
    local: [...(state.localBreezeVoices || []), ...CASTING_POOL],
    cloudCustom,
    cloudPrebuilt
  };
}

function findVoiceItemById(id) {
  const { local, cloudCustom, cloudPrebuilt } = getAllVoicePool();
  return local.find(v => v.id === id) || cloudCustom.find(v => v.id === id) || cloudPrebuilt.find(v => v.id === id) || null;
}

function isVoiceCompatible(v, model = state.model) {
  const isLocalOnly = Boolean(v.isLocalBreeze || v.isLocalPreset || String(v.id || "").startsWith("breeze_"));
  if (isBreezeModel(model)) {
    return Boolean(isLocalOnly || v.hasRealAudio || String(v.id || "").startsWith("recipe_"));
  }
  return !isLocalOnly;
}

function getVoiceScope(itemOrRole, model = state.model) {
  const vid = String(itemOrRole?.voiceId || itemOrRole?.id || "");
  const v = findVoiceItemById(vid);
  const isBreezeOnly = Boolean(itemOrRole?.isLocalBreeze || itemOrRole?.isLocalPreset || v?.isLocalBreeze || v?.isLocalPreset || vid.startsWith("breeze_"));
  const isRecipe = vid.startsWith("recipe_");
  const isDualBuiltin = !isBreezeOnly && Boolean(itemOrRole?.hasRealAudio || v?.hasRealAudio);

  if (isBreezeOnly) {
    return {
      scope: "breeze_only",
      label: t("scopeBreezeOnly"),
      cls: "is-breeze",
      compatible: isBreezeModel(model),
      requiredEngine: "breeze-tts-2",
      requiredLabel: "Breeze"
    };
  }
  if (isRecipe) {
    return {
      scope: "shared",
      label: t("scopeSharedRecipe"),
      cls: "is-shared",
      compatible: true,
      requiredEngine: null,
      requiredLabel: ""
    };
  }
  if (isDualBuiltin) {
    return {
      scope: "shared",
      label: t("scopeSharedDual"),
      cls: "is-shared",
      compatible: true,
      requiredEngine: null,
      requiredLabel: ""
    };
  }
  const isPrebuilt = (itemOrRole?.cloudType || v?.cloudType) === "prebuilt";
  return {
    scope: "gemini_only",
    label: isPrebuilt ? t("scopeGeminiOfficial") : t("scopeGeminiOnly"),
    cls: "is-gemini",
    compatible: !isBreezeModel(model),
    requiredEngine: "gemini-3.8-flash-tts",
    requiredLabel: "Gemini 3.8"
  };
}

function buildGroupedVoiceOptionsHtml(selectedVoiceId, { includeIncompatibleSelected = false } = {}) {
  const { local, cloudCustom, cloudPrebuilt } = getAllVoicePool();
  const localClones = (state.localBreezeVoices || []).filter(v => isVoiceCompatible(v));
  const builtinPresets = CASTING_POOL.filter(v => !v.id.startsWith("recipe_") && isVoiceCompatible(v));
  const sharedRecipes = CASTING_POOL.filter(v => v.id.startsWith("recipe_") && isVoiceCompatible(v));
  const cloudMine = cloudCustom.filter(v => isVoiceCompatible(v));
  const cloudOff = cloudPrebuilt.filter(v => isVoiceCompatible(v));

  const renderOpt = (v, suffix = "") => {
    const label = state.lang === "zh" ? (v.nameZh || v.id) : (v.nameEn || v.id);
    return `<option value="${escapeHtml(v.id)}" ${v.id === selectedVoiceId ? "selected" : ""}>${escapeHtml(label)}${escapeHtml(suffix)}</option>`;
  };
  const renderGroup = (title, items) => items.length
    ? `<optgroup label="${escapeHtml(title)}">${items.map(v => renderOpt(v)).join("")}</optgroup>`
    : "";

  let extraTop = "";
  if (includeIncompatibleSelected && selectedVoiceId) {
    const allCompat = [...localClones, ...builtinPresets, ...sharedRecipes, ...cloudMine, ...cloudOff];
    if (!allCompat.some(v => v.id === selectedVoiceId)) {
      const cur = findVoiceItemById(selectedVoiceId);
      if (cur) {
        const sc = getVoiceScope(cur);
        extraTop = renderOpt(cur, ` (${sc.label})`);
      }
    }
  }

  return extraTop
    + renderGroup(t("grpLocalClones"), localClones)
    + renderGroup(t("grpBuiltinPresets"), builtinPresets)
    + renderGroup(t("grpSharedRecipes"), sharedRecipes)
    + renderGroup(t("grpCloudCustom"), cloudMine)
    + renderGroup(t("grpCloudOfficial"), cloudOff);
}

function updateVoicesCountBadge() {
  const el = document.getElementById("voices-count");
  if (!el) return;
  const { local, cloudCustom, cloudPrebuilt } = getAllVoicePool();
  const all = [...local, ...cloudCustom, ...cloudPrebuilt];
  const count = state.voicesCompatOnly ? all.filter(v => isVoiceCompatible(v)).length : all.length;
  el.textContent = String(count);
}

function formatEngineLabel(engineId) {
  if (!engineId) return "";
  if (engineId === "breeze-tts-2") return "Breeze-TTS-2";
  if (engineId === "gemini-3.8-flash-tts") return "Gemini 3.8 Flash";
  return engineId;
}

function buildVoiceSynthParams(role) {
  const v = findVoiceItemById(role?.voiceId);
  const refAudio = role?.refAudio || v?.ref_audio || role?.previewAudio || v?.audio || null;
  const refText = role?.refText ?? v?.ref_text ?? "";
  const persona = role?.persona || v?.persona || role?.descEn || v?.descEn || "";
  const seedRaw = String(state.breeze?.seed ?? "").trim();
  const parsedSeed = seedRaw !== "" && Number.isFinite(Number(seedRaw)) ? Math.floor(Number(seedRaw)) : null;
  const manualGuidance = state.breeze?.guidanceScale != null && Number.isFinite(Number(state.breeze.guidanceScale))
    ? Number(state.breeze.guidanceScale)
    : null;
  return {
    voice_id: role?.voiceId || "",
    voice_persona: persona,
    ref_audio: refAudio,
    ref_text: refText,
    language: role?.lang || getProject().lang || "zh-CN",
    guidance_scale: manualGuidance,
    ...(parsedSeed !== null ? { seed: parsedSeed } : {})
  };
}

function getCachedVoicePreview(v) {
  if (!v) return null;
  if (v.audio) return { url: v.audio, duration: Number(v.dur || 0) };
  const grp = isBreezeModel() ? "breeze" : "gemini";
  return voicePreviewCache.get(`${grp}:${v.id}`) || voicePreviewCache.get(`any:${v.id}`) || null;
}

async function materializeRecipeForGemini(v, sampleText = "") {
  if (!v || !v.id.startsWith("recipe_")) return { voice_id: v?.id || "", preview_url: null, duration: 0 };
  const existing = materializedRecipeIds.get(v.id);
  if (existing && !sampleText) {
    const cached = voicePreviewCache.get(`gemini:${v.id}`);
    return { voice_id: existing, preview_url: cached?.url || null, duration: cached?.duration || 0 };
  }
  const res = await apiPost("/api/voices/design", {
    display_name: v.nameZh || v.nameEn || v.id,
    language_code: v.lang || "zh-CN",
    gender: v.gender || "female",
    persona: v.persona || v.descEn || v.descZh,
    sample_text: sampleText,
    model: state.model,
    auto_translate_persona: true,
    llm_config: state.llm
  });
  surfaceServerWarnings(res);
  if (res.voice_id) materializedRecipeIds.set(v.id, res.voice_id);
  if (res.preview_url) {
    voicePreviewCache.set(`gemini:${v.id}`, { url: res.preview_url, duration: Number(res.duration || 0), materializedVoiceId: res.voice_id });
  }
  return res;
}

async function ensureMaterializedVoice(role) {
  if (!role || !role.voiceId.startsWith("recipe_") || isBreezeModel()) return role?.voiceId;
  const v = findVoiceItemById(role.voiceId) || {
    id: role.voiceId,
    nameZh: roleLabel(role),
    lang: role.lang || "zh-CN",
    gender: role.gender || "male",
    persona: role.persona || role.descEn || role.descZh
  };
  const res = await materializeRecipeForGemini(v, "");
  role.voiceId = res.voice_id;
  if (res.preview_url) role.previewAudio = res.preview_url;
  saveState();
  return role.voiceId;
}

async function loadCloudVoices(force = false) {
  if (!state.backend.ok || !state.backend.has_gemini_key) return;
  if (state.cloudVoices.loading) {
    if (!force) return;
    // Wait briefly or mark reload needed
    state.cloudVoices.needsReload = true;
    return;
  }
  if (state.cloudVoices.loaded && !force) return;
  state.cloudVoices.loading = true;
  state.cloudVoices.needsReload = false;
  try {
    const [preResp, cusResp] = await Promise.all([
      fetch("/api/voices/cloud?type=prebuilt&page_size=100"),
      fetch("/api/voices/cloud?type=custom&page_size=200")
    ]);
    const preData = await safeJson(preResp);
    const cusData = await safeJson(cusResp);
    if (!preResp.ok && !cusResp.ok) {
      throw new Error(preData.detail || cusData.detail || `HTTP ${preResp.status}`);
    }
    state.cloudVoices.prebuilt = preResp.ok ? (preData.voices || []) : [];
    state.cloudVoices.custom = cusResp.ok ? (cusData.voices || []) : [];
    state.cloudVoices.loaded = true;
    updateVoicesCountBadge();
    renderVoicesPanel();
    renderQuickStudio();
    renderCastPanels();
    renderAdr();
  } catch (err) {
    showToast(state.lang === "zh" ? `云端声库加载失败: ${err.message}` : `Cloud voices failed: ${err.message}`);
  } finally {
    state.cloudVoices.loading = false;
    if (state.cloudVoices.needsReload) {
      state.cloudVoices.needsReload = false;
      loadCloudVoices(true);
    }
  }
}

/* ==========================================================================
   UNIFIED VOICE ENGINE STATE & CONTEXTUAL BREEZE TUNING POPOVER
   ========================================================================== */
function formatGuidanceSemantic(gVal) {
  if (gVal <= 1.5) return state.lang === "zh" ? "原声" : "Natural";
  if (gVal <= 3.0) return state.lang === "zh" ? "平衡" : "Balanced";
  return state.lang === "zh" ? "强戏感" : "Expressive";
}

let activeBreezeTuneTrigger = null;

function positionBreezeTunePopover(triggerBtn) {
  const pop = document.getElementById("breeze-tune-popover");
  if (!pop || !triggerBtn) return;
  const rect = triggerBtn.getBoundingClientRect();
  const popW = pop.offsetWidth || 300;
  const popH = pop.offsetHeight || 220;
  const margin = 12;
  let left = rect.right - popW;
  if (left < margin) left = rect.left;
  left = Math.max(margin, Math.min(window.innerWidth - popW - margin, left));
  let top = rect.bottom + 8;
  if (top + popH > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - popH - 8);
  }
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function closeBreezeTunePopover() {
  const pop = document.getElementById("breeze-tune-popover");
  if (pop) pop.classList.add("hidden");
  document.querySelectorAll(".breeze-tune-trigger").forEach(b => b.setAttribute("aria-expanded", "false"));
  activeBreezeTuneTrigger = null;
}

function toggleBreezeTunePopover(triggerBtn) {
  const pop = document.getElementById("breeze-tune-popover");
  if (!pop || !triggerBtn) return;
  const isOpen = !pop.classList.contains("hidden") && activeBreezeTuneTrigger === triggerBtn;
  if (isOpen) {
    closeBreezeTunePopover();
    return;
  }
  activeBreezeTuneTrigger = triggerBtn;
  syncUnifiedBreezeParamsUI();
  pop.classList.remove("hidden");
  document.querySelectorAll(".breeze-tune-trigger").forEach(b => b.setAttribute("aria-expanded", String(b === triggerBtn)));
  positionBreezeTunePopover(triggerBtn);
}

document.getElementById("btn-qs-breeze-tune")?.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleBreezeTunePopover(e.currentTarget);
});
document.getElementById("btn-lf-breeze-tune")?.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleBreezeTunePopover(e.currentTarget);
});
document.addEventListener("click", (e) => {
  const pop = document.getElementById("breeze-tune-popover");
  if (pop && !pop.classList.contains("hidden") && !pop.contains(e.target) && !e.target.closest(".breeze-tune-trigger")) {
    closeBreezeTunePopover();
  }
});
window.addEventListener("resize", () => {
  const pop = document.getElementById("breeze-tune-popover");
  if (pop && !pop.classList.contains("hidden") && activeBreezeTuneTrigger) {
    positionBreezeTunePopover(activeBreezeTuneTrigger);
  }
});

function syncUnifiedBreezeParamsUI() {
  const isBreeze = isBreezeModel();
  if (!isBreeze) closeBreezeTunePopover();

  const rawG = state.breeze?.guidanceScale;
  const isAuto = rawG === null || rawG === undefined || rawG === "";
  const gVal = isAuto ? null : Number(rawG);
  const seed = String(state.breeze?.seed ?? "").trim();
  const isCustom = !isAuto || Boolean(seed);

  const slider = document.getElementById("breeze-guidance");
  if (slider) {
    slider.value = String(isAuto ? 1.0 : gVal);
    syncRangeFill(slider);
  }
  const gText = document.getElementById("val-breeze-guidance");
  if (gText) {
    gText.textContent = isAuto
      ? (state.lang === "zh" ? "自动" : "Auto")
      : `${gVal.toFixed(1)} · ${formatGuidanceSemantic(gVal)}`;
    gText.classList.toggle("is-custom", !isAuto);
  }
  const sliderReadout = document.getElementById("btp-slider-readout");
  if (sliderReadout) {
    sliderReadout.textContent = isAuto ? (state.lang === "zh" ? "自动" : "Auto") : gVal.toFixed(1);
  }
  const seedIn = document.getElementById("breeze-seed");
  if (seedIn && document.activeElement !== seedIn) seedIn.value = seed;
  document.getElementById("btn-breeze-seed-clear")?.classList.toggle("hidden", !seed);

  document.getElementById("btn-breeze-cfg-auto")?.classList.toggle("is-active", isAuto);
  document.getElementById("btn-breeze-cfg-clone")?.classList.toggle("is-active", !isAuto && Math.abs(gVal - 1.0) < 0.05);
  document.getElementById("btn-breeze-cfg-balanced")?.classList.toggle("is-active", !isAuto && Math.abs(gVal - 2.5) < 0.05);
  document.getElementById("btn-breeze-cfg-direct")?.classList.toggle("is-active", !isAuto && Math.abs(gVal - 4.0) < 0.05);

  const suffixParts = [];
  if (!isAuto) suffixParts.push(gVal.toFixed(1));
  if (seed) suffixParts.push(`#${seed}`);
  const summarySuffix = suffixParts.length ? suffixParts.join(" · ") : (state.lang === "zh" ? "自动" : "Auto");
  const triggerText = state.lang === "zh" ? `Breeze 微调 · ${summarySuffix}` : `Breeze · ${summarySuffix}`;

  const qsBtn = document.getElementById("btn-qs-breeze-tune");
  if (qsBtn) {
    qsBtn.classList.toggle("hidden", !isBreeze);
    qsBtn.classList.toggle("is-custom", isCustom);
  }
  const qsLbl = document.getElementById("qs-breeze-tune-label");
  if (qsLbl) qsLbl.textContent = triggerText;

  const lfBtn = document.getElementById("btn-lf-breeze-tune");
  if (lfBtn) lfBtn.classList.toggle("is-custom", isCustom);
  const lfLbl = document.getElementById("lf-breeze-tune-label");
  if (lfLbl) lfLbl.textContent = triggerText;
}

document.getElementById("breeze-guidance")?.addEventListener("input", (e) => {
  state.breeze.guidanceScale = Number(e.target.value);
  state.breeze.guidanceAutoMigrated = true;
  saveState();
  syncUnifiedBreezeParamsUI();
  renderPayloadInspector();
});
document.getElementById("btn-breeze-cfg-auto")?.addEventListener("click", () => {
  state.breeze.guidanceScale = null; state.breeze.guidanceAutoMigrated = true; saveState(); syncUnifiedBreezeParamsUI(); renderPayloadInspector();
});
document.getElementById("btn-breeze-cfg-clone")?.addEventListener("click", () => {
  state.breeze.guidanceScale = 1.0; state.breeze.guidanceAutoMigrated = true; saveState(); syncUnifiedBreezeParamsUI(); renderPayloadInspector();
});
document.getElementById("btn-breeze-cfg-balanced")?.addEventListener("click", () => {
  state.breeze.guidanceScale = 2.5; state.breeze.guidanceAutoMigrated = true; saveState(); syncUnifiedBreezeParamsUI(); renderPayloadInspector();
});
document.getElementById("btn-breeze-cfg-direct")?.addEventListener("click", () => {
  state.breeze.guidanceScale = 4.0; state.breeze.guidanceAutoMigrated = true; saveState(); syncUnifiedBreezeParamsUI(); renderPayloadInspector();
});
document.getElementById("breeze-seed")?.addEventListener("input", (e) => {
  state.breeze.seed = e.target.value;
  saveState();
  syncUnifiedBreezeParamsUI();
});
document.getElementById("btn-breeze-seed-clear")?.addEventListener("click", () => {
  state.breeze.seed = "";
  const seedIn = document.getElementById("breeze-seed");
  if (seedIn) seedIn.value = "";
  saveState();
  syncUnifiedBreezeParamsUI();
});

function setActiveEngine(modelId) {
  state.model = sanitizeVoiceModel(modelId);
  saveState();
  updateEngineUI();
  syncUnifiedBreezeParamsUI();
  updateVoicesCountBadge();
  renderQuickStudio();
  renderVoicesPanel();
  renderCastPanels();
  renderScript();
  renderAdr();
  renderPayloadInspector();
}

function formatEngineShortTag(modelId = state.model) {
  return isBreezeModel(modelId) ? "Breeze" : "Gemini";
}

function updateEngineUI() {
  const isBreeze = isBreezeModel();
  const breeze = state.backend?.breeze;
  const hasKey = Boolean(state.backend?.has_gemini_key);
  const offline = !state.backend.ok && state.backend.checked;

  // Sidebar compact active engine indicator + health dot
  const navTag = document.getElementById("nav-engine-tag");
  if (navTag) navTag.textContent = formatEngineShortTag(state.model);

  const navDot = document.getElementById("nav-breeze-dot");
  if (navDot) {
    if (offline) {
      navDot.className = "status-dot is-err";
    } else if (isBreeze) {
      const isInst = ["running", "downloading"].includes(breeze?.install?.state);
      navDot.className = `status-dot ${breeze?.ready ? "is-local" : (isInst ? "is-warn" : "is-err")}`;
    } else {
      navDot.className = `status-dot ${hasKey ? "is-cloud" : "is-warn"}`;
    }
  }

  // Unified Active Voice Engine selector card inside Settings (#panel-settings)
  const statusPill = document.getElementById("active-engine-status");
  if (statusPill) {
    if (offline) {
      statusPill.textContent = state.lang === "zh" ? "后端离线" : "Offline";
      statusPill.className = "engine-badge-pill";
    } else if (isBreeze) {
      const isInst = ["running", "downloading"].includes(breeze?.install?.state);
      statusPill.textContent = !breeze?.ready
        ? (isInst ? `${breeze.install.percent || 0}%` : (state.lang === "zh" ? "未安装" : "Missing"))
        : (breeze.model_loaded ? (state.lang === "zh" ? "Metal 已加载" : "Metal Loaded") : (breeze.running ? (state.lang === "zh" ? "运行中" : "Running") : (state.lang === "zh" ? "按需启动" : "Idle")));
      statusPill.className = `engine-badge-pill ${breeze?.ready ? "is-emerald" : ""}`;
    } else {
      statusPill.textContent = hasKey ? (state.lang === "zh" ? "Cloud 就绪" : "Cloud Ready") : (state.lang === "zh" ? "需配置 Key" : "Key Required");
      statusPill.className = `engine-badge-pill ${hasKey ? "is-sapphire" : ""}`;
    }
  }

  document.querySelectorAll("#engine-picker-grid [data-engine-pick]").forEach((btn) => {
    const optId = btn.dataset.enginePick;
    const selected = optId === state.model;
    const isOptCloud = !isBreezeModel(optId);
    btn.classList.toggle("is-active", selected);
    btn.setAttribute("aria-checked", String(selected));
    btn.classList.toggle("needs-key", isOptCloud && !hasKey);
    btn.querySelector("[data-engine-key-warn]")?.classList.toggle("hidden", !isOptCloud || hasKey);
  });

  syncUnifiedBreezeParamsUI();
}

document.getElementById("engine-picker-grid")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-engine-pick]");
  if (!btn) return;
  const targetModel = btn.dataset.enginePick;
  if (!targetModel) return;
  const changed = targetModel !== state.model;
  setActiveEngine(targetModel);
  if (!isBreezeModel(targetModel) && !state.backend?.has_gemini_key) {
    showToast(
      state.lang === "zh"
        ? `已切换至 ${formatEngineLabel(targetModel)}，请在下方填写并保存 GEMINI_API_KEY`
        : `Switched to ${formatEngineLabel(targetModel)} — paste & save your GEMINI_API_KEY below`
    );
    const keyInput = document.getElementById("cfg-gemini-key");
    if (keyInput) {
      keyInput.scrollIntoView({ behavior: "smooth", block: "center" });
      requestAnimationFrame(() => keyInput.focus());
    }
  } else if (isBreezeModel(targetModel) && state.backend?.breeze && !state.backend.breeze.ready) {
    showToast(
      state.lang === "zh"
        ? "已切换至 Breeze-TTS-2，可在下方一键下载安装本地模型"
        : "Switched to Breeze-TTS-2 — install the local model below"
    );
  } else if (changed) {
    showToast(
      state.lang === "zh"
        ? `已切换语音引擎：${formatEngineLabel(targetModel)}`
        : `Voice engine: ${formatEngineLabel(targetModel)}`
    );
  }
});

document.getElementById("engine-picker-grid")?.addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
  const cards = Array.from(document.querySelectorAll("#engine-picker-grid [data-engine-pick]"));
  const idx = cards.indexOf(document.activeElement);
  if (idx < 0 || !cards.length) return;
  e.preventDefault();
  const step = (e.key === "ArrowRight" || e.key === "ArrowDown") ? 1 : -1;
  const next = cards[(idx + step + cards.length) % cards.length];
  next.focus();
  next.click();
});

async function checkBackend({ skipCloudVoices = false } = {}) {
  if (location.protocol === "file:") return;
  try {
    const res = await fetch("/api/health");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await safeJson(res);
    state.backend = { ...data, ok: true, checked: true };
    document.getElementById("offline-banner")?.classList.add("hidden");
    updateEngineUI();
    renderSettingsPanel();
    renderSfxStatusUI();
    renderOnboardingBar();
    if (state.backend.has_gemini_key && !skipCloudVoices) loadCloudVoices();
    renderAdr();
    scheduleBackgroundUpdateCheck();
  } catch {
    state.backend.ok = false;
    state.backend.checked = true;
    document.getElementById("offline-banner")?.classList.remove("hidden");
    updateEngineUI();
    renderAppUpdateUI();
  }
}

document.getElementById("btn-retry-backend")?.addEventListener("click", async () => {
  showToast(state.lang === "zh" ? "正在重新连接后端…" : "Reconnecting to backend…");
  await checkBackend();
  if (state.backend.ok) showToast(state.lang === "zh" ? "✓ 已连接本地后端" : "✓ Backend connected");
});

function renderOnboardingBar() {
  const bar = document.getElementById("onboard-setup-bar");
  if (!bar) return;
  const shouldShow = Boolean(
    state.backend?.ok &&
    !state.backend.breeze_ready &&
    !state.backend.has_gemini_key &&
    !onboardDismissed
  );
  bar.classList.toggle("hidden", !shouldShow);
}

document.getElementById("btn-onboard-dismiss")?.addEventListener("click", () => {
  onboardDismissed = true;
  renderOnboardingBar();
});
document.getElementById("btn-onboard-install-breeze")?.addEventListener("click", () => {
  selectTab(document.getElementById("tab-settings"));
  document.getElementById("btn-breeze-install")?.click();
});
document.getElementById("btn-onboard-open-key")?.addEventListener("click", () => {
  selectTab(document.getElementById("tab-settings"));
  requestAnimationFrame(() => document.getElementById("cfg-gemini-key")?.focus());
});

/* ==========================================================================
   NAVIGATION & TOPBAR CONTEXT SWITCHING (Player Stays Alive Across Tabs!)
   ========================================================================== */
const tabs = Array.from(document.querySelectorAll(".workspace-tab"));
const panels = {
  "tab-studio": document.getElementById("panel-studio"),
  "tab-sfx": document.getElementById("panel-sfx"),
  "tab-voices": document.getElementById("panel-voices"),
  "tab-adr": document.getElementById("panel-adr"),
  "tab-settings": document.getElementById("panel-settings")
};

function autoResizeTextarea(el, maxPx = 168) {
  if (!el || el.tagName !== "TEXTAREA" || !el.isConnected) return;
  if (el.offsetParent === null) return;
  el.style.height = "auto";
  const cs = getComputedStyle(el);
  const minPx = parseFloat(cs.minHeight) || 34;
  const next = Math.max(minPx, Math.min(el.scrollHeight + 2, maxPx));
  el.style.height = `${next}px`;
}

function resizeVisibleAutoTextareas() {
  autoResizeTextarea(document.getElementById("qs-ref-text"), 168);
  autoResizeTextarea(document.getElementById("qs-style"), 96);
  autoResizeTextarea(document.getElementById("qs-text"), 220);
  autoResizeTextarea(document.getElementById("breeze-role-reftext"), 168);
  document.querySelectorAll("textarea.adr-input").forEach(el => autoResizeTextarea(el, 220));
  document.querySelectorAll("textarea[data-seg-text]").forEach(el => autoResizeTextarea(el, 260));
  document.querySelectorAll("textarea[data-seg-style]").forEach(el => autoResizeTextarea(el, 88));
}

function stopAllActiveRecorders() {
  if (qsRecorder && qsRecorder.state !== "inactive") { try { qsRecorder.stop(); } catch { /* ignore */ } }
  if (adrRecorder && adrRecorder.state !== "inactive") { try { adrRecorder.stop(); } catch { /* ignore */ } }
  ["src", "con"].forEach((k) => {
    if (repRecorders[k] && repRecorders[k].state !== "inactive") {
      try { repRecorders[k].stop(); } catch { /* ignore */ }
    }
  });
}

function syncTopbarContext() {
  const tab = state.activeTab || "studio";
  const isLong = tab === "studio" && state.studioMode === "longform";
  const hasAdr = Boolean(state.adr.origUrl && state.adr.segments.length);

  document.getElementById("topbar-studio")?.classList.toggle("hidden", tab !== "studio");
  document.getElementById("topbar-sfx")?.classList.toggle("hidden", tab !== "sfx");
  document.getElementById("topbar-voices")?.classList.toggle("hidden", tab !== "voices");
  document.getElementById("topbar-adr")?.classList.toggle("hidden", tab !== "adr");
  document.getElementById("topbar-settings")?.classList.toggle("hidden", tab !== "settings");

  document.getElementById("longform-project-bar")?.classList.toggle("hidden", !isLong);
  document.getElementById("longform-actions-bar")?.classList.toggle("hidden", !isLong);
  document.getElementById("voices-actions-bar")?.classList.toggle("hidden", tab !== "voices");
  document.getElementById("adr-header-actions")?.classList.toggle("hidden", !(tab === "adr" && hasAdr));
  document.getElementById("settings-actions-bar")?.classList.toggle("hidden", tab !== "settings");
}

function selectTab(tabBtn) {
  if (!tabBtn) return;
  const prevTab = state.activeTab;
  const nextTab = tabBtn.id.replace("tab-", "");
  if (prevTab !== nextTab) stopAllActiveRecorders();
  closeBreezeTunePopover();
  state.activeTab = nextTab;
  tabs.forEach(tb => {
    const selected = tb === tabBtn;
    tb.setAttribute("aria-selected", String(selected));
    const panel = panels[tb.id];
    if (panel) panel.hidden = !selected;
  });
  syncTopbarContext();
  updateEngineUI();
  syncGlobalPlayerVisibility();
  saveState();

  if (tabBtn.id === "tab-studio") setStudioMode(state.studioMode || "quick");
  else if (tabBtn.id === "tab-sfx") renderSfxWorkshop();
  else if (tabBtn.id === "tab-adr") renderAdr();
  else if (tabBtn.id === "tab-voices") renderVoicesPanel();
  else if (tabBtn.id === "tab-settings") {
    renderSettingsPanel();
    refreshBreezeStatus();
    refreshSfxStatus();
    refreshWhisperStatus();
  }
  requestAnimationFrame(resizeVisibleAutoTextareas);
}

tabs.forEach(tb => tb.addEventListener("click", () => selectTab(tb)));

function setStudioMode(mode) {
  const isLong = mode === "longform";
  closeBreezeTunePopover();
  state.studioMode = isLong ? "longform" : "quick";
  document.getElementById("btn-studio-quick")?.setAttribute("aria-pressed", String(!isLong));
  document.getElementById("btn-studio-longform")?.setAttribute("aria-pressed", String(isLong));
  document.getElementById("studio-quick")?.classList.toggle("hidden", isLong);
  document.getElementById("studio-longform")?.classList.toggle("hidden", !isLong);
  syncTopbarContext();
  syncGlobalPlayerVisibility();
  saveState();
  if (isLong) {
    renderProjectSelect();
    renderCastPanels();
    renderScript();
    requestAnimationFrame(() => drawEqCurve());
  } else {
    renderQuickStudio();
  }
  requestAnimationFrame(resizeVisibleAutoTextareas);
}

document.getElementById("btn-studio-quick")?.addEventListener("click", () => setStudioMode("quick"));
document.getElementById("btn-studio-longform")?.addEventListener("click", () => setStudioMode("longform"));

const appShell = document.getElementById("app-shell");
if (appShell && state.sidebarCompact) appShell.classList.add("is-sidebar-compact");
document.querySelectorAll("[data-toggle-sidebar]").forEach(btn => {
  btn.addEventListener("click", () => {
    state.sidebarCompact = !state.sidebarCompact;
    appShell?.classList.toggle("is-sidebar-compact", state.sidebarCompact);
    saveState();
  });
});

/* ==========================================================================
   QUICK STUDIO (3-MODE PROGRESSIVE DISCLOSURE + LIVING STAGE)
   ========================================================================== */
let qsRecorder = null;
let qsGenAbort = null;
let qsAuditionSeq = 0;

function startGenProgress(prefix, labelText) {
  const bar = document.getElementById(`${prefix}-gen-progress`);
  const timerEl = document.getElementById(`${prefix}-gen-timer`);
  const t0 = performance.now();
  if (bar) bar.classList.remove("hidden");
  if (timerEl) timerEl.textContent = `${labelText} · 0.0s`;
  const timerId = setInterval(() => {
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    if (timerEl) timerEl.textContent = `${labelText} · ${sec}s`;
  }, 150);
  return {
    stop() {
      clearInterval(timerId);
      if (bar) bar.classList.add("hidden");
    }
  };
}

function setQuickMode(mode) {
  const normalized = ["preset", "clone", "design"].includes(mode) ? mode : "preset";
  state.quick.mode = normalized;
  const isPreset = normalized === "preset";
  const isClone = normalized === "clone";
  const isDesign = normalized === "design";
  const isBreeze = isBreezeModel();

  document.getElementById("btn-qs-mode-preset")?.setAttribute("aria-pressed", String(isPreset));
  document.getElementById("btn-qs-mode-clone")?.setAttribute("aria-pressed", String(isClone));
  document.getElementById("btn-qs-mode-design")?.setAttribute("aria-pressed", String(isDesign));

  document.getElementById("qs-preset-box")?.classList.toggle("hidden", !isPreset);
  document.getElementById("qs-clone-box")?.classList.toggle("hidden", !isClone);
  document.getElementById("qs-design-box")?.classList.toggle("hidden", !isDesign);
  document.getElementById("btn-qs-arena4")?.classList.toggle("hidden", !isDesign);

  // On Gemini Voice Design, Persona itself controls delivery; hide unused style box & moods
  const hideStyleForCloudDesign = isDesign && !isBreeze;
  document.getElementById("qs-style-field")?.classList.toggle("hidden", hideStyleForCloudDesign);
  document.getElementById("qs-mood-row")?.classList.toggle("hidden", hideStyleForCloudDesign);
  requestAnimationFrame(resizeVisibleAutoTextareas);
}

function renderQuickEngineControls() {
  const isBreeze = isBreezeModel();
  const text = document.getElementById("qs-text")?.value || "";
  const zh = isTextChinese(text);

  const cueRow = document.getElementById("qs-cue-row");
  if (cueRow) {
    const cues = isBreeze
      ? (zh ? ENGINE_CAPABILITIES.breeze.cuesZh : ENGINE_CAPABILITIES.breeze.cuesEn)
      : ENGINE_CAPABILITIES.gemini.cuesPrimary;
    const hint = isBreeze ? (zh ? "Breeze []" : "Breeze ()") : "Gemini <>";
    const hintTitle = isBreeze
      ? (zh ? "Breeze 原生中文事件 []" : "Breeze Native Events ()")
      : "Gemini 3.8 Native Tags <>";
    cueRow.innerHTML = `<span class="qs-cue-prefix">${escapeHtml(t("cueInsertPrefix"))}</span>`
      + cues.map(c => `<button type="button" class="tag-chip-btn" data-qs-cue="${escapeHtml(c.tag)}">${escapeHtml(state.lang === "en" && c.labelEn ? c.labelEn : c.label)}</button>`).join("")
      + `<span class="cue-hint-pill" id="qs-cue-hint" title="${escapeHtml(hintTitle)}">${escapeHtml(hint)}</span>`;
  }

  const styleIn = document.getElementById("qs-style");
  const styleHint = document.getElementById("qs-style-hint");
  if (styleIn) {
    styleIn.placeholder = isBreeze
      ? (state.lang === "zh" ? "例如：语速稍缓，语气平静克制（只写语气/语速，不写角色音色）" : "e.g. Speak slowly with a calm tone (delivery only).")
      : "e.g. calm, restrained documentary storytelling";
  }
  if (styleHint) {
    styleHint.textContent = isBreeze
      ? (state.lang === "zh" ? "只写语气/语速，保音色用 CFG 2.0" : "Delivery only · CFG 2.0 preserves timbre")
      : "speech_metadata.style";
  }

  const moodRow = document.getElementById("qs-mood-row");
  if (moodRow) {
    const moods = isBreeze
      ? (zh ? ENGINE_CAPABILITIES.breeze.moodsZh : ENGINE_CAPABILITIES.breeze.moodsEn)
      : ENGINE_CAPABILITIES.gemini.moods;
    const curStyle = (styleIn?.value || "").trim();
    moodRow.innerHTML = moods.map(m => {
      const lbl = state.lang === "en" && m.labelEn ? m.labelEn : m.label;
      return `<button type="button" class="style-chip ${curStyle === m.value ? "is-active" : ""}" data-qs-mood="${escapeHtml(m.value)}" ${m.cfg ? `data-qs-cfg="${m.cfg}"` : ""}>${escapeHtml(lbl)}</button>`;
    }).join("");
  }
  syncUnifiedBreezeParamsUI();
}

function updateQsCharCount() {
  const el = document.getElementById("qs-char-count");
  const ta = document.getElementById("qs-text");
  if (el && ta) el.textContent = `${ta.value.length} ${t("charsUnit")}`;
}

function updateQsRefMeta() {
  const refTextIn = document.getElementById("qs-ref-text");
  const countEl = document.getElementById("qs-ref-char-count");
  const clearBtn = document.getElementById("btn-qs-ref-clear");
  const retransBtn = document.getElementById("btn-qs-retranscribe");
  const val = refTextIn ? refTextIn.value : "";
  if (countEl) countEl.textContent = `${val.length} ${t("charsUnit")}`;
  if (clearBtn) clearBtn.classList.toggle("hidden", !val.length);
  const hasRef = Boolean(state.quick.refOrigAudio || state.quick.refAudio);
  if (retransBtn) retransBtn.classList.toggle("hidden", !hasRef);
  if (refTextIn) autoResizeTextarea(refTextIn, 168);
}

function renderQuickStudio() {
  setQuickMode(state.quick.mode || "preset");
  const isBreeze = isBreezeModel();

  document.getElementById("qs-cloud-hint")?.classList.toggle("hidden", isBreeze);
  document.getElementById("qs-clone-cloud-notice")?.classList.toggle("hidden", isBreeze);

  const voiceSel = document.getElementById("qs-voice-select");
  if (voiceSel) {
    const { local, cloudCustom, cloudPrebuilt } = getAllVoicePool();
    const compat = [...local, ...cloudCustom, ...cloudPrebuilt].filter(v => isVoiceCompatible(v));
    if (state.quick.voiceId !== "__custom__" && !compat.some(v => v.id === state.quick.voiceId)) {
      if (compat[0]) {
        state.quick.voiceId = compat[0].id;
        resetQuickRefState(compat[0].ref_audio || compat[0].audio || null, compat[0].ref_text || "");
      }
    }
    voiceSel.innerHTML = buildGroupedVoiceOptionsHtml(state.quick.voiceId);
    if (state.quick.voiceId && state.quick.voiceId !== "__custom__") {
      voiceSel.value = state.quick.voiceId;
    }
  }

  // Update Active Voice Card Header in Preset Mode
  const curVoice = findVoiceItemById(state.quick.voiceId);
  const avatarEl = document.getElementById("qs-voice-avatar");
  const nameEl = document.getElementById("qs-voice-name");
  const badgeEl = document.getElementById("qs-voice-badge");
  const descEl = document.getElementById("qs-voice-desc");
  const editRefBtn = document.getElementById("btn-qs-edit-ref");
  const isRecipeSelected = String(state.quick.voiceId || "").startsWith("recipe_");

  if (curVoice) {
    const sc = getVoiceScope(curVoice);
    if (avatarEl) avatarEl.textContent = curVoice.num || "V";
    if (nameEl) nameEl.textContent = state.lang === "zh" ? curVoice.nameZh : curVoice.nameEn;
    if (badgeEl) badgeEl.textContent = sc.label;
    if (descEl) descEl.textContent = state.lang === "zh" ? (curVoice.descZh || curVoice.lang) : (curVoice.descEn || curVoice.lang);
  } else if (state.quick.voiceId === "__custom__") {
    if (avatarEl) avatarEl.textContent = "CL";
    if (nameEl) nameEl.textContent = state.lang === "zh" ? "自定义克隆参考音" : "Custom Cloned Reference";
    if (badgeEl) badgeEl.textContent = "CUSTOM";
    if (descEl) descEl.textContent = state.quick.refAudio ? (state.lang === "zh" ? "已载入参考音频" : "Reference audio ready") : (state.lang === "zh" ? "请切换到「克隆声音」上传参考音" : "Switch to Clone Voice to upload reference");
  }
  if (editRefBtn) {
    const showEditRef = isBreeze && !isRecipeSelected && Boolean(curVoice?.ref_audio || curVoice?.audio || curVoice?.isLocalBreeze);
    editRefBtn.classList.toggle("hidden", !showEditRef);
  }

  // Clone Workbench Status & Controls
  const refStatus = document.getElementById("qs-ref-status");
  const playRefBtn = document.getElementById("btn-qs-play-ref");
  const denoiseBtn = document.getElementById("btn-qs-denoise");
  const denoiseModeBtn = document.getElementById("btn-qs-denoise-mode");
  const refTextIn = document.getElementById("qs-ref-text");
  const hasRef = Boolean(state.quick.refOrigAudio || state.quick.refAudio);

  if (refStatus) {
    const durTag = state.quick.refDuration ? ` · ${Number(state.quick.refDuration).toFixed(1)}s` : "";
    if (!hasRef) refStatus.textContent = state.lang === "zh" ? "拖入或上传 5–30s 清晰参考人声" : "Drop or upload 5–30s clean voice clip";
    else if (state.quick.refDenoised) refStatus.textContent = state.lang === "zh"
      ? `已降噪 · ${state.quick.refDenoiseStrength === "strong" ? "强力" : "标准"}${durTag}`
      : `Denoised · ${state.quick.refDenoiseStrength}${durTag}`;
    else if (state.quick.refCleanStandard || state.quick.refCleanStrong) refStatus.textContent = state.lang === "zh"
      ? `原音（点降噪可切回）${durTag}`
      : `Original (click Denoise to toggle)${durTag}`;
    else if (state.quick.refTrimmed && state.quick.refOrigDuration) refStatus.textContent = state.lang === "zh"
      ? `已截取前 30s（原 ${Number(state.quick.refOrigDuration).toFixed(1)}s）`
      : `Trimmed to 30s (orig ${Number(state.quick.refOrigDuration).toFixed(1)}s)`;
    else refStatus.textContent = state.lang === "zh" ? `参考音已就绪${durTag}` : `Reference ready${durTag}`;
  }
  if (playRefBtn) playRefBtn.classList.toggle("hidden", !state.quick.refAudio);
  if (denoiseBtn) {
    denoiseBtn.classList.toggle("hidden", !hasRef);
    denoiseBtn.classList.toggle("is-active", Boolean(state.quick.refDenoised));
    const lbl = denoiseBtn.querySelector("span");
    if (lbl) lbl.textContent = state.quick.refDenoised ? (state.lang === "zh" ? "已降噪" : "Denoised") : t("btnDenoise");
  }
  if (denoiseModeBtn) {
    denoiseModeBtn.classList.toggle("hidden", !state.quick.refDenoised);
    denoiseModeBtn.classList.toggle("is-active", state.quick.refDenoiseStrength === "strong");
  }
  if (refTextIn && state.quick.refText !== undefined && document.activeElement !== refTextIn) {
    refTextIn.value = state.quick.refText;
  }

  const cloneSaveRow = document.getElementById("qs-clone-save-row");
  const saveNameIn = document.getElementById("qs-clone-save-name");
  const saveCloneLbl = document.getElementById("qs-save-clone-label");
  const showCloneSave = isBreeze && hasRef && (state.quick.voiceId === "__custom__" || Boolean(curVoice?.isLocalBreeze) || Boolean(state.quick.refDenoised));
  if (cloneSaveRow) cloneSaveRow.classList.toggle("hidden", !showCloneSave);
  if (showCloneSave) {
    if (saveCloneLbl) {
      saveCloneLbl.textContent = curVoice?.isLocalBreeze
        ? (state.lang === "zh" ? "更新 / 改名" : "Update Voice")
        : (state.quick.voiceId === "__custom__" ? t("qsSaveCloneBtn") : (state.lang === "zh" ? "另存降噪版" : "Save Denoised"));
    }
    const ctxKey = `${state.quick.voiceId}|${state.quick.refAudio || ""}|${state.quick.refDenoised ? 1 : 0}`;
    if (saveNameIn && ctxKey !== qsCloneSaveCtxKey && document.activeElement !== saveNameIn) {
      qsCloneSaveCtxKey = ctxKey;
      if (curVoice?.isLocalBreeze) saveNameIn.value = curVoice.nameZh || "";
      else if (state.quick.voiceId === "__custom__") saveNameIn.value = "";
      else saveNameIn.value = `${curVoice?.nameZh || "Ref"} · Denoised`;
    }
  }

  updateQsRefMeta();
  updateQsCharCount();
  renderQuickEngineControls();
  autoResizeTextarea(document.getElementById("qs-style"), 96);
  autoResizeTextarea(document.getElementById("qs-text"), 220);
  renderQuickOutputList();
  syncPlaybackStatesUI();
}

function renderQuickOutputList() {
  const box = document.getElementById("qs-output-list");
  const badge = document.getElementById("qs-takes-badge");
  const items = state.quickHistory || [];
  if (badge) badge.textContent = `${items.length} TAKES`;
  document.getElementById("btn-qs-clear-history")?.classList.toggle("hidden", items.length === 0);
  if (!box) return;

  if (!items.length) {
    box.innerHTML = `
      <div class="starter-stage">
        <div class="starter-stage-title">${escapeHtml(t("starterQuickTitle"))}</div>
        <div class="starter-grid">
          ${QUICK_STARTERS.map(st => `
            <button type="button" class="starter-card" data-qs-starter="${escapeHtml(st.id)}">
              <div class="starter-card-head">
                <span class="starter-card-title">${escapeHtml(state.lang === "zh" ? st.titleZh : st.titleEn)}</span>
                <span class="starter-card-badge">${escapeHtml(state.lang === "zh" ? st.badgeZh : st.badgeEn)}</span>
              </div>
              <div class="starter-card-desc">${escapeHtml(state.lang === "zh" ? st.descZh : st.descEn)}</div>
            </button>
          `).join("")}
        </div>
      </div>
    `;
    return;
  }

  box.innerHTML = items.map((item, idx) => {
    const isPlaying = isIdPlaying(item.id);
    const durStr = formatTime(item.duration || 0);
    const isBreezeItem = item.engine === "breeze-tts-2";
    const showInlineSave = isBreezeItem && (item.mode === "design" || String(item.id || "").startsWith("arena_"));
    const isCloudDesigned = !isBreezeItem && item.mode === "design" && String(item.voiceId || "").startsWith("voice_");
    const isArenaPending = Boolean(item.arenaBatchId && Array.isArray(item.arenaVoiceIds) && item.arenaVoiceIds.length > 1 && !item.arenaPicked);

    return `
      <div class="qs-take-card ${idx === 0 ? "is-latest" : ""} ${isPlaying ? "is-playing" : ""}" data-take-id="${escapeHtml(item.id)}">
        <div class="qs-take-head">
          <div class="qs-take-title-wrap">
            <span class="qs-take-title">${escapeHtml(item.voiceName || "Take")}</span>
            ${idx === 0 ? `<span class="badge-latest">${escapeHtml(t("lblLatest"))}</span>` : ""}
          </div>
          <div class="qs-take-head-right">
            <span class="mono-meta">${Number(item.duration || 0).toFixed(2)}s · ${item.elapsed_ms ? `${item.elapsed_ms} ms · ` : ""}${escapeHtml(formatEngineLabel(item.engine))}</span>
            <button type="button" class="icon-btn btn-danger qs-take-del-btn" data-qs-del="${escapeHtml(item.id)}" aria-label="Delete Take">${ICONS.trash}</button>
          </div>
        </div>
        <div class="qs-wave-strip is-seekable" data-wave-seek="${escapeHtml(item.id)}" data-wave-kind="qs" title="点击波形跳转播放进度">
          <div class="qs-wave-bars" data-wave-url="${escapeHtml(item.audio_url || "")}">${renderWaveBarsPlaceholder(item.audio_url || "", 48)}</div>
          <span class="mono-meta qs-wave-time" data-dur-text="${escapeHtml(durStr)}">${durStr}</span>
        </div>
        <div class="qs-take-quote">“${escapeHtml(item.text)}”</div>
        ${item.style || item.guidance ? `<div class="qs-take-style-tag">${item.style ? `${escapeHtml(item.style)}` : (state.lang === "zh" ? "纯克隆" : "Pure Clone")}${item.guidance ? ` · CFG ${Number(item.guidance).toFixed(1)}` : ""}</div>` : ""}
        <div class="qs-card-actions">
          <div class="qs-card-btns">
            <button type="button" class="mini-btn ${isPlaying ? "btn-primary" : ""}" data-qs-play="${escapeHtml(item.id)}">${isPlaying ? ICONS.stop : ICONS.play}<span>${isPlaying ? t("btnStop") : t("btnAudition")}</span></button>
            ${isArenaPending ? `<button type="button" class="mini-btn btn-primary arena-pick-btn" data-qs-arena-pick="${escapeHtml(item.id)}">${ICONS.trophy}<span>${escapeHtml(t("btnArenaPickWinner"))}</span></button>` : ""}
            <button type="button" class="mini-btn" data-qs-use-voice="${escapeHtml(item.id)}">${ICONS.zap}<span>${escapeHtml(t("btnUseThisVoice"))}</span></button>
            <button type="button" class="mini-btn" data-qs-send="${escapeHtml(item.id)}">${ICONS.send}<span>${escapeHtml(t("btnSendToScript"))}</span></button>
            <button type="button" class="mini-btn" data-qs-dl="${escapeHtml(item.id)}">${ICONS.download}<span>WAV</span></button>
          </div>
          ${showInlineSave ? `
          <div class="qs-save-inline">
            <input type="text" data-qs-save-name="${escapeHtml(item.id)}" value="${escapeHtml(qsSaveNameDrafts[item.id] || "")}" placeholder="${escapeHtml(state.lang === "zh" ? "命名存为 Breeze 声优…" : "Name for local voice…")}" />
            <button type="button" class="mini-btn" data-qs-save="${escapeHtml(item.id)}">${ICONS.save}<span>${escapeHtml(t("btnSaveBreezeVoice"))}</span></button>
          </div>
          ` : (isCloudDesigned ? `<span class="badge-scope is-gemini">${state.lang === "zh" ? "已存入 Gemini 云端声优" : "Saved to Cloud Voices"}</span>` : "")}
        </div>
      </div>
    `;
  }).join("");

  hydrateRealWaveforms(box);
}

// Mode tab switches
document.getElementById("btn-qs-mode-preset")?.addEventListener("click", () => {
  if (state.quick.voiceId === "__custom__") {
    const first = CASTING_POOL.find(v => isVoiceCompatible(v));
    if (first) {
      state.quick.voiceId = first.id;
      resetQuickRefState(first.ref_audio || first.audio || null, first.ref_text || "");
    }
  }
  state.quick.mode = "preset";
  renderQuickStudio();
});
document.getElementById("btn-qs-mode-clone")?.addEventListener("click", () => {
  state.quick.mode = "clone";
  const cur = findVoiceItemById(state.quick.voiceId);
  if (!cur?.isLocalBreeze && !state.quick.refAudio) {
    state.quick.voiceId = "__custom__";
  }
  renderQuickStudio();
});
document.getElementById("btn-qs-mode-design")?.addEventListener("click", () => {
  state.quick.mode = "design";
  renderQuickStudio();
});
document.getElementById("btn-qs-edit-ref")?.addEventListener("click", () => {
  state.quick.mode = "clone";
  renderQuickStudio();
});
document.getElementById("btn-qs-open-replicate")?.addEventListener("click", () => {
  openReplicateDialog();
});

document.getElementById("qs-voice-select")?.addEventListener("change", (e) => {
  const vid = e.target.value;
  state.quick.voiceId = vid;
  const v = findVoiceItemById(vid);
  resetQuickRefState(v?.ref_audio || v?.audio || null, v?.ref_text || "");
  renderQuickStudio();
});

// 1-click Audition of Active Voice in Preset Card
document.getElementById("btn-qs-audition-voice")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (isDisabled(btn)) return;
  const v = findVoiceItemById(state.quick.voiceId);
  if (!v) return;
  const playId = `qs:voice:${v.id}`;
  if (isIdPlaying(playId)) {
    stopGlobalAudio();
    return;
  }
  const title = state.lang === "zh" ? v.nameZh : v.nameEn;
  const cached = getCachedVoicePreview(v);
  if (cached?.url) {
    playGlobalAudio({ url: cached.url, id: playId, title, meta: v.lang });
    return;
  }
  const mySeq = ++qsAuditionSeq;
  setDisabled(btn, true);
  const sp = btn.querySelector("span") || btn;
  sp.textContent = state.lang === "zh" ? "加载…" : "Loading…";
  try {
    let previewUrl = "";
    if (v.id.startsWith("recipe_")) {
      const sampleLine = (v.lang || "zh-CN").toLowerCase().startsWith("zh")
        ? "有些故事，不需要大声宣讲，时间会替它说话。"
        : "Every great story begins with a voice that feels unmistakably real.";
      if (isBreezeModel()) {
        const res = await apiPost("/api/voices/design", {
          display_name: title, language_code: v.lang || "zh-CN", gender: v.gender || "female",
          persona: v.persona || v.descEn || v.descZh, sample_text: sampleLine, model: "breeze-tts-2",
          auto_translate_persona: false, llm_config: state.llm
        });
        previewUrl = res.preview_url || "";
        if (previewUrl) voicePreviewCache.set(`breeze:${v.id}`, { url: previewUrl, duration: Number(res.duration || 0) });
      } else {
        const res = await materializeRecipeForGemini(v, sampleLine);
        previewUrl = res.preview_url || "";
      }
    } else if (v.isCloud) {
      const resp = await fetch(`/api/voices/cloud/${encodeURIComponent(v.id)}/preview?lang=${encodeURIComponent(v.lang)}`);
      const data = await safeJson(resp);
      if (!resp.ok || !data.audio_url) throw new Error(data.detail || `HTTP ${resp.status}`);
      previewUrl = data.audio_url;
      voicePreviewCache.set(`any:${v.id}`, { url: previewUrl, duration: Number(data.duration || 0) });
    }
    if (!previewUrl) throw new Error(state.lang === "zh" ? "暂无试听音频" : "No preview audio");
    if (mySeq === qsAuditionSeq) {
      playGlobalAudio({ url: previewUrl, id: playId, title, meta: v.lang });
    }
  } catch (err) {
    showToast(state.lang === "zh" ? `试听失败: ${err.message}` : `Audition failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    sp.textContent = t("btnAudition");
    syncPlaybackStatesUI();
  }
});

// Clone dropzone drag-and-drop
const qsDropzone = document.getElementById("qs-clone-dropzone");
if (qsDropzone) {
  qsDropzone.addEventListener("dragover", (e) => { e.preventDefault(); qsDropzone.classList.add("is-dragover"); });
  qsDropzone.addEventListener("dragleave", () => qsDropzone.classList.remove("is-dragover"));
  qsDropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    qsDropzone.classList.remove("is-dragover");
    const f = e.dataTransfer?.files?.[0];
    if (f) uploadQuickRefFile(f);
  });
}

document.getElementById("qs-ref-text")?.addEventListener("input", (e) => {
  state.quick.refText = e.target.value;
  updateQsRefMeta();
});
document.getElementById("btn-qs-ref-clear")?.addEventListener("click", () => {
  const refTextIn = document.getElementById("qs-ref-text");
  state.quick.refText = "";
  if (refTextIn) { refTextIn.value = ""; refTextIn.focus(); }
  updateQsRefMeta();
});

function saveOrUpdateQuickCloneVoice() {
  const refAudio = state.quick.refAudio;
  if (!refAudio) return showToast(state.lang === "zh" ? "请先上传或录制参考音频" : "Upload or record reference audio first");
  const saveNameIn = document.getElementById("qs-clone-save-name");
  const name = (saveNameIn?.value || "").trim();
  const refText = (document.getElementById("qs-ref-text")?.value || "").trim();
  const curVoice = findVoiceItemById(state.quick.voiceId);
  if (curVoice?.isLocalBreeze) {
    if (!name) { saveNameIn?.focus(); return showToast(state.lang === "zh" ? "请输入声优名称" : "Enter a voice name"); }
    curVoice.nameZh = name;
    curVoice.nameEn = name;
    curVoice.audio = refAudio;
    curVoice.ref_audio = refAudio;
    curVoice.ref_text = refText;
    curVoice.descZh = state.quick.refDenoised ? "本地克隆 · 已降噪参考音" : "本地克隆 · 原参考音";
    curVoice.descEn = state.quick.refDenoised ? "Local Clone · Denoised Ref" : "Local Clone · Original Ref";
    qsCloneSaveCtxKey = "";
    saveState();
    updateVoicesCountBadge();
    renderVoicesPanel();
    renderQuickStudio();
    showToast(state.lang === "zh" ? `✓ 已更新声优「${name}」` : `✓ Updated voice "${name}"`);
    return;
  }
  const finalName = name || (state.lang === "zh" ? `克隆声优 ${(state.localBreezeVoices || []).length + 1}` : `Cloned Voice ${(state.localBreezeVoices || []).length + 1}`);
  const vid = `breeze_saved_${Date.now()}`;
  state.localBreezeVoices.push({
    id: vid,
    num: `L${(state.localBreezeVoices || []).length + 1}`,
    lang: isTextChinese(refText || document.getElementById("qs-text")?.value || "") ? "zh-CN" : "en-US",
    gender: "neutral",
    hasRealAudio: true,
    isLocalBreeze: true,
    nameZh: finalName,
    nameEn: finalName,
    age: "—",
    dur: state.quick.refDuration || 0,
    audio: refAudio,
    ref_audio: refAudio,
    ref_text: refText,
    persona: "",
    descZh: state.quick.refDenoised ? "本地克隆 · 已降噪参考音" : "本地克隆 · 原参考音",
    descEn: state.quick.refDenoised ? "Local Clone · Denoised Ref" : "Local Clone · Original Ref"
  });
  state.quick.voiceId = vid;
  qsCloneSaveCtxKey = "";
  saveState();
  updateVoicesCountBadge();
  renderVoicesPanel();
  renderQuickStudio();
  showToast(state.lang === "zh" ? `✓ 已保存原参考音为声优「${finalName}」` : `✓ Saved "${finalName}" to Voice Library`);
}

document.getElementById("btn-qs-save-clone")?.addEventListener("click", saveOrUpdateQuickCloneVoice);
document.getElementById("qs-clone-save-name")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); saveOrUpdateQuickCloneVoice(); }
});

document.getElementById("btn-qs-retranscribe")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const audioUrl = state.quick.refAudio || state.quick.refOrigAudio;
  if (!audioUrl) return showToast(state.lang === "zh" ? "请先选择或上传参考音频" : "Select reference audio first");
  if (isDisabled(btn)) return;
  setDisabled(btn, true);
  const st = document.getElementById("qs-ref-status");
  if (st) st.textContent = state.lang === "zh" ? "重新识别中…" : "Transcribing…";
  try {
    const lang = isTextChinese(document.getElementById("qs-text")?.value || "") ? "zh-CN" : "en-US";
    const res = await apiPost("/api/audio/transcribe", {
      audio_url: audioUrl,
      language_code: lang,
      asr_engine: state.asrEngine || "auto"
    });
    state.quick.refText = res.ref_text || "";
    renderQuickStudio();
    showToast(res.ref_text ? (state.lang === "zh" ? `已重新识别（${res.asr_engine}）` : `Transcribed (${res.asr_engine})`) : (state.lang === "zh" ? "未识别到有效台词，请手动输入" : "No speech detected"));
  } catch (err) {
    renderQuickStudio();
    showToast(state.lang === "zh" ? `重新识别失败: ${err.message}` : `Transcription failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
  }
});

document.getElementById("btn-qs-play-ref")?.addEventListener("click", () => {
  if (state.quick.refAudio) {
    playGlobalAudio({ url: state.quick.refAudio, id: "qs:ref", title: state.lang === "zh" ? "参考干声试听" : "Reference Audio", meta: "Reference" });
  }
});

document.getElementById("qs-cue-row")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-qs-cue]");
  if (!btn) return;
  const ta = document.getElementById("qs-text");
  if (!ta) return;
  const s = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  ta.value = ta.value.slice(0, s) + btn.dataset.qsCue + ta.value.slice(end);
  ta.focus();
  updateQsCharCount();
});

let _lastQsZh = isTextChinese(document.getElementById("qs-text")?.value || "");
document.getElementById("qs-text")?.addEventListener("input", (e) => {
  updateQsCharCount();
  autoResizeTextarea(e.target, 220);
  const nowZh = isTextChinese(e.target.value || "");
  if (isBreezeModel() && nowZh !== _lastQsZh) {
    _lastQsZh = nowZh;
    renderQuickEngineControls();
  }
});

document.getElementById("qs-style")?.addEventListener("input", (e) => {
  autoResizeTextarea(e.target, 96);
  const curStyle = e.target.value.trim();
  document.querySelectorAll("#qs-mood-row [data-qs-mood]").forEach(b => b.classList.toggle("is-active", b.dataset.qsMood === curStyle));
});
document.getElementById("qs-style")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) e.preventDefault();
});

document.getElementById("qs-mood-row")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-qs-mood]");
  if (!btn) return;
  const st = document.getElementById("qs-style");
  if (st) { st.value = btn.dataset.qsMood; autoResizeTextarea(st, 96); }
  document.querySelectorAll("#qs-mood-row [data-qs-mood]").forEach(b => b.classList.toggle("is-active", b === btn));
  // Only adjust CFG if user explicitly left Auto mode
  if (isBreezeModel() && state.breeze?.guidanceScale != null && btn.dataset.qsCfg) {
    state.breeze.guidanceScale = state.quick.mode === "design" ? 4.0 : Number(btn.dataset.qsCfg);
    saveState();
    syncUnifiedBreezeParamsUI();
  }
});

async function uploadQuickRefFile(file) {
  const statusEl = document.getElementById("qs-ref-status");
  const refTextIn = document.getElementById("qs-ref-text");
  const origPlaceholder = refTextIn ? refTextIn.placeholder : "";
  if (statusEl) statusEl.textContent = state.lang === "zh" ? "识别台词中…" : "Transcribing…";
  if (refTextIn) refTextIn.placeholder = state.lang === "zh" ? "正在识别参考音频台词…" : "Transcribing reference audio…";
  showToast(state.lang === "zh" ? "正在上传并识别参考音频台词…" : "Uploading & transcribing reference audio…");
  try {
    const fd = new FormData();
    fd.append("source_audio", file);
    fd.append("language_code", isTextChinese(document.getElementById("qs-text")?.value || "") ? "zh-CN" : "en-US");
    fd.append("ref_text", "");
    fd.append("asr_engine", state.asrEngine || "auto");
    const res = await fetch("/api/local/breeze/upload-ref", { method: "POST", body: fd });
    const data = await safeJson(res);
    if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
    state.quick.mode = "clone";
    state.quick.voiceId = "__custom__";
    resetQuickRefState(data.ref_audio, data.ref_text || "");
    state.quick.refDuration = data.duration || null;
    state.quick.refOrigDuration = data.original_duration || data.duration || null;
    state.quick.refTrimmed = Boolean(data.trimmed);
    renderQuickStudio();
    if (data.asr_warning) showToast(`参考音已就绪 (${data.duration}s)，ASR: ${data.asr_warning}`, 4600);
    else if (data.trimmed) showToast(state.lang === "zh" ? `原音频 ${data.original_duration}s 超过 30s 上限，已截取前 ${data.duration}s 并完成识别` : `Trimmed to ${data.duration}s & transcribed`);
    else showToast(state.lang === "zh" ? `参考音已就绪 (${data.duration}s)` : `Reference ready (${data.duration}s)`);
  } catch (err) {
    if (statusEl) statusEl.textContent = `✗ ${err.message}`;
    showToast(state.lang === "zh" ? `参考音处理失败: ${err.message}` : `Upload failed: ${err.message}`);
  } finally {
    if (refTextIn) refTextIn.placeholder = origPlaceholder || t("qsRefTextPlaceholder");
  }
}

async function applyQuickDenoise(strength = "standard") {
  const orig = state.quick.refOrigAudio || state.quick.refAudio;
  if (!orig) return showToast(state.lang === "zh" ? "请先上传或选择参考音频" : "Select reference audio first");
  const cacheKey = strength === "strong" ? "refCleanStrong" : "refCleanStandard";
  if (state.quick[cacheKey]) {
    state.quick.refAudio = state.quick[cacheKey];
    state.quick.refDenoised = true;
    state.quick.refDenoiseStrength = strength;
    renderQuickStudio();
    playGlobalAudio({ url: state.quick.refAudio, id: "qs:ref", title: `Reference · ${strength}`, meta: state.quick.refDenoiseMethod || "Denoised" });
    return;
  }
  const btn = document.getElementById("btn-qs-denoise");
  const modeBtn = document.getElementById("btn-qs-denoise-mode");
  if (isDisabled(btn)) return;
  setDisabled(btn, true);
  setDisabled(modeBtn, true);
  const st = document.getElementById("qs-ref-status");
  if (st) st.textContent = state.lang === "zh" ? "正在降噪…" : "Denoising…";
  try {
    const lang = isTextChinese(document.getElementById("qs-text")?.value || "") ? "zh-CN" : "en-US";
    const needTranscribe = !Boolean((document.getElementById("qs-ref-text")?.value || "").trim());
    const res = await apiPost("/api/audio/denoise", { audio_url: orig, strength, language_code: lang, re_transcribe: needTranscribe, asr_engine: state.asrEngine || "auto" });
    surfaceServerWarnings(res);
    state.quick.refOrigAudio = orig;
    state.quick[cacheKey] = res.clean_audio;
    state.quick.refAudio = res.clean_audio;
    state.quick.refDenoised = true;
    state.quick.refDenoiseStrength = strength;
    state.quick.refDenoiseMethod = res.method || "Denoised";
    if (res.duration) state.quick.refDuration = res.duration;
    if (res.ref_text) state.quick.refText = res.ref_text;
    renderQuickStudio();
    playGlobalAudio({ url: res.clean_audio, id: "qs:ref", title: `Ref · ${res.method}`, meta: strength });
    showToast(state.lang === "zh" ? `降噪完成（${res.method}）` : `Denoised (${res.method})`);
  } catch (err) {
    renderQuickStudio();
    showToast(state.lang === "zh" ? `降噪失败: ${err.message}` : `Denoise failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    setDisabled(modeBtn, false);
  }
}

document.getElementById("btn-qs-denoise")?.addEventListener("click", () => {
  if (state.quick.refDenoised && state.quick.refOrigAudio) {
    state.quick.refAudio = state.quick.refOrigAudio;
    state.quick.refDenoised = false;
    renderQuickStudio();
    playGlobalAudio({ url: state.quick.refAudio, id: "qs:ref", title: state.lang === "zh" ? "参考音 · 原音" : "Reference · Original", meta: "Original" });
    showToast(state.lang === "zh" ? "已切回原音" : "Switched to original audio");
  } else {
    applyQuickDenoise(state.quick.refDenoiseStrength || "standard");
  }
});
document.getElementById("btn-qs-denoise-mode")?.addEventListener("click", () => {
  applyQuickDenoise(state.quick.refDenoiseStrength === "strong" ? "standard" : "strong");
});
document.getElementById("btn-qs-up")?.addEventListener("click", () => document.getElementById("qs-src-file")?.click());
document.getElementById("qs-src-file")?.addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (f) uploadQuickRefFile(f);
});

document.getElementById("btn-qs-rec")?.addEventListener("click", async () => {
  const recBtn = document.getElementById("btn-qs-rec");
  const recLabel = recBtn?.querySelector("span");
  if (qsRecorder && qsRecorder.state !== "inactive") {
    qsRecorder.stop();
    if (recLabel) recLabel.textContent = t("btnRecord");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mr = new MediaRecorder(stream);
    const chunks = [];
    qsRecorder = mr;
    recBtn.classList.add("is-recording");
    if (recLabel) recLabel.textContent = t("btnStop");
    mr.ondataavailable = (ev) => { if (ev.data.size > 0) chunks.push(ev.data); };
    mr.onstop = () => {
      stream.getTracks().forEach(tr => tr.stop());
      recBtn.classList.remove("is-recording");
      if (recLabel) recLabel.textContent = t("btnRecord");
      qsRecorder = null;
      if (chunks.length) {
        const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
        uploadQuickRefFile(new File([blob], "quick_mic.webm", { type: blob.type }));
      }
    };
    mr.start();
    showToast(state.lang === "zh" ? "正在录制参考音，说完后再次点击「停止」" : "Recording… click Stop when done");
  } catch (err) {
    showToast(state.lang === "zh" ? `麦克风失败: ${err.message}` : `Mic error: ${err.message}`);
  }
});

document.getElementById("btn-qs-cancel")?.addEventListener("click", () => {
  if (qsGenAbort) {
    qsGenAbort.abort();
    qsGenAbort = null;
  }
});

document.getElementById("btn-qs-generate")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (isDisabled(btn)) return;
  const text = (document.getElementById("qs-text")?.value || "").trim();
  if (!text) return showToast(state.lang === "zh" ? "请输入要合成的台词" : "Enter text to synthesize");

  const mode = state.quick.mode || "preset";
  const style = (document.getElementById("qs-style")?.value || "").trim();
  const manualGuidance = state.breeze?.guidanceScale != null && Number.isFinite(Number(state.breeze.guidanceScale))
    ? Number(state.breeze.guidanceScale)
    : null;
  const seedRaw = String(state.breeze?.seed ?? "").trim();
  const seed = seedRaw !== "" && Number.isFinite(Number(seedRaw)) ? Math.floor(Number(seedRaw)) : null;
  const lang = isTextChinese(text) ? "zh-CN" : "en-US";
  const lockedModel = state.model;
  const lockedIsBreeze = isBreezeModel(lockedModel);

  let refAudio = state.quick.refAudio;
  let refText = (document.getElementById("qs-ref-text")?.value || state.quick.refText || "").trim();
  let persona = "";
  let voiceId = state.quick.voiceId || "breeze_local";
  let voiceName = state.lang === "zh" ? "本地克隆" : "Local Clone";

  if (mode === "preset" || mode === "clone") {
    if (mode === "clone" && !lockedIsBreeze) {
      return showToast(state.lang === "zh" ? "零样本克隆请先在「引擎与设置」切换为本地 Breeze 引擎" : "Switch to local Breeze engine in Engines & Settings for zero-shot cloning");
    }
    if (lockedIsBreeze && !refAudio && !voiceId.startsWith("recipe_")) {
      return showToast(state.lang === "zh" ? "请先选择声优，或在「克隆声音」上传 5–30 秒参考音频" : "Select a voice or upload a 5–30s reference clip");
    }
    const v = findVoiceItemById(voiceId);
    if (v) {
      voiceName = state.lang === "zh" ? v.nameZh : v.nameEn;
      persona = v.persona || v.descEn || "";
      if (mode === "preset") {
        refAudio = v.ref_audio || v.audio || null;
        refText = v.ref_text || "";
      }
    }
  } else {
    persona = (document.getElementById("qs-design-persona")?.value || "").trim();
    if (!persona) return showToast(state.lang === "zh" ? "请输入声音描述 (Persona)" : "Enter a voice persona description");
    voiceName = state.lang === "zh" ? "文字造音" : "Voice Design";
    refAudio = null;
    refText = "";
  }

  setDisabled(btn, true);
  const genLabel = btn.querySelector("span") || btn;
  genLabel.textContent = state.lang === "zh" ? "合成中…" : "Synthesizing…";
  qsGenAbort = new AbortController();
  const prog = startGenProgress("qs", state.lang === "zh" ? "语音合成中" : "Synthesizing");
  const t0 = performance.now();
  try {
    let audioUrl = "";
    let duration = 0;
    if (mode === "design" && !lockedIsBreeze) {
      const [dLang, dGender] = (document.getElementById("qs-design-lang")?.value || "zh-CN|male").split("|");
      const res = await apiPost("/api/voices/design", {
        display_name: "QuickDesign",
        language_code: dLang,
        gender: dGender || "male",
        persona,
        sample_text: text,
        model: lockedModel,
        auto_translate_persona: true,
        llm_config: state.llm
      }, { signal: qsGenAbort.signal });
      surfaceServerWarnings(res);
      audioUrl = res.preview_url;
      duration = Number(res.duration || 4.0);
      voiceId = res.voice_id || voiceId;
      loadCloudVoices(true);
    } else {
      let effectiveVoiceId = voiceId === "__custom__" ? "breeze_local" : voiceId;
      if (!lockedIsBreeze && effectiveVoiceId.startsWith("recipe_")) {
        const rv = findVoiceItemById(effectiveVoiceId);
        const mat = await materializeRecipeForGemini(rv, "");
        effectiveVoiceId = mat.voice_id || effectiveVoiceId;
      }
      const res = await apiPost("/api/tts/synthesize", {
        model: lockedModel,
        voice_id: effectiveVoiceId,
        text,
        style,
        voice_persona: persona,
        ref_audio: refAudio,
        ref_text: refText,
        language: lang,
        guidance_scale: manualGuidance,
        ...(seed !== null ? { seed } : {})
      }, { signal: qsGenAbort.signal });
      surfaceServerWarnings(res);
      audioUrl = res.audio_url;
      duration = Number(res.duration || 0);
    }
    const elapsed_ms = Math.round(performance.now() - t0);
    const takeItem = {
      id: `qs_${Date.now()}`,
      audio_url: audioUrl,
      duration,
      elapsed_ms,
      text,
      style,
      guidance: lockedIsBreeze ? manualGuidance : null,
      engine: lockedModel,
      mode,
      voiceId,
      voiceName,
      refAudio: refAudio || audioUrl,
      refText: refText || text,
      persona
    };
    state.quickHistory = [takeItem, ...(state.quickHistory || [])].slice(0, 20);
    saveState();
    renderQuickOutputList();
    playGlobalAudio({ url: audioUrl, id: takeItem.id, title: voiceName, meta: `${duration.toFixed(2)}s · ${formatEngineLabel(lockedModel)}` });
  } catch (err) {
    if (err.name === "AbortError") showToast(state.lang === "zh" ? "已取消合成" : "Synthesis cancelled");
    else showToast(state.lang === "zh" ? `合成失败: ${err.message}` : `Synthesis failed: ${err.message}`);
  } finally {
    prog.stop();
    qsGenAbort = null;
    setDisabled(btn, false);
    genLabel.textContent = t("qsGenerateBtn");
  }
});

document.getElementById("btn-qs-arena4")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (isDisabled(btn)) return;
  const text = (document.getElementById("qs-text")?.value || "").trim();
  const persona = (document.getElementById("qs-design-persona")?.value || "").trim();
  if (!text) return showToast(state.lang === "zh" ? "请输入要试音的台词" : "Enter audition text");
  if (!persona) return showToast(state.lang === "zh" ? "请输入声音描述 (Persona)" : "Enter persona brief");
  const [dLang, dGender] = (document.getElementById("qs-design-lang")?.value || "zh-CN|male").split("|");
  const lockedModel = state.model;

  setDisabled(btn, true);
  const arenaLabel = btn.querySelector("span") || btn;
  arenaLabel.textContent = state.lang === "zh" ? "生成 4 候选中…" : "Generating 4…";
  qsGenAbort = new AbortController();
  const prog = startGenProgress("qs", state.lang === "zh" ? "4 路盲听生成中" : "Casting 4 candidates");
  try {
    const res = await apiPost("/api/voices/cast-arena", {
      brief: persona,
      language_code: dLang,
      gender: dGender || "male",
      audition_text: text,
      model: lockedModel,
      llm_config: state.llm
    }, { signal: qsGenAbort.signal });
    surfaceServerWarnings(res);
    const batchId = `ab_${Date.now()}`;
    const allIds = (res.candidates || []).map(c => c.voice_id).filter(Boolean);
    const added = (res.candidates || []).map((c, i) => ({
      id: `arena_${c.slot}_${Date.now()}_${i}`,
      arenaBatchId: batchId,
      arenaVoiceIds: allIds,
      arenaPicked: false,
      audio_url: c.preview_url,
      duration: Number(c.duration || 4.0),
      elapsed_ms: 0,
      text,
      style: "",
      engine: lockedModel,
      mode: "design",
      voiceId: c.voice_id,
      voiceName: `#${c.slot} · ${c.angle}`,
      refAudio: c.ref_audio || c.preview_url,
      refText: c.ref_text || text,
      persona: c.persona
    }));
    state.quickHistory = [...added, ...(state.quickHistory || [])].slice(0, 20);
    saveState();
    renderQuickOutputList();
    if (!isBreezeModel(lockedModel)) loadCloudVoices(true);
    if (added[0]) playGlobalAudio({ url: added[0].audio_url, id: added[0].id, title: added[0].voiceName, meta: formatEngineLabel(lockedModel) });
    showToast(state.lang === "zh" ? "按键盘 1–4 盲听对比，点「选为冠军」自动清理其余候选" : "Press 1–4 to audition, then Pick Winner to clean up others", 4500);
  } catch (err) {
    if (err.name === "AbortError") showToast(state.lang === "zh" ? "已取消盲听生成" : "Arena cancelled");
    else showToast(state.lang === "zh" ? `生成候选失败: ${err.message}` : `Arena failed: ${err.message}`);
  } finally {
    prog.stop();
    qsGenAbort = null;
    setDisabled(btn, false);
    arenaLabel.textContent = t("qsArena4Btn");
  }
});

document.getElementById("btn-qs-clear-history")?.addEventListener("click", () => {
  const activeInQuick = (state.quickHistory || []).some(x => x.id === gpCurrent?.id);
  if (activeInQuick) dismissGlobalAudio();
  state.quickHistory = [];
  saveState();
  renderQuickOutputList();
});

document.getElementById("qs-output-list")?.addEventListener("input", (e) => {
  if (e.target.matches("[data-qs-save-name]")) {
    qsSaveNameDrafts[e.target.dataset.qsSaveName] = e.target.value;
  }
});

document.getElementById("qs-output-list")?.addEventListener("click", async (e) => {
  // Starter card 1-click loader
  const starterBtn = e.target.closest("[data-qs-starter]");
  if (starterBtn) {
    const st = QUICK_STARTERS.find(x => x.id === starterBtn.dataset.qsStarter);
    if (!st) return;
    const textEl = document.getElementById("qs-text");
    const styleEl = document.getElementById("qs-style");
    if (st.mode === "design") {
      state.quick.mode = "design";
      const dl = document.getElementById("qs-design-lang");
      const dp = document.getElementById("qs-design-persona");
      if (dl && st.designLang) dl.value = state.lang === "zh" ? st.designLang : "en-US|female";
      if (dp) dp.value = state.lang === "zh" ? st.personaZh : st.personaEn;
    } else {
      state.quick.mode = "preset";
      const v = findVoiceItemById(st.voiceId);
      if (v && isVoiceCompatible(v)) {
        state.quick.voiceId = v.id;
        resetQuickRefState(v.ref_audio || v.audio || null, v.ref_text || "");
      }
    }
    if (textEl) { textEl.value = state.lang === "zh" ? st.textZh : st.textEn; autoResizeTextarea(textEl, 220); }
    if (styleEl) { styleEl.value = state.lang === "zh" ? st.styleZh : st.styleEn; autoResizeTextarea(styleEl, 96); }
    renderQuickStudio();
    textEl?.focus();
    showToast(state.lang === "zh" ? `已载入模板「${st.titleZh}」，按 ⌘+Enter 立即生成` : `Loaded "${st.titleEn}" — press ⌘+Enter to generate`);
    return;
  }

  // Click-to-seek on interactive real waveform
  const waveStrip = e.target.closest("[data-wave-seek]");
  if (waveStrip && waveStrip.dataset.waveKind === "qs") {
    const item = (state.quickHistory || []).find(x => x.id === waveStrip.dataset.waveSeek);
    if (!item?.audio_url) return;
    const barsBox = waveStrip.querySelector(".qs-wave-bars") || waveStrip;
    const rect = barsBox.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
    if (isIdPlaying(item.id) && Number.isFinite(globalAudio.duration) && globalAudio.duration > 0) {
      globalAudio.currentTime = ratio * globalAudio.duration;
      updateGlobalPlayerUI();
    } else {
      playGlobalAudio({ url: item.audio_url, id: item.id, title: item.voiceName, meta: `${Number(item.duration || 0).toFixed(2)}s · ${formatEngineLabel(item.engine)}`, seekRatio: ratio });
    }
    return;
  }

  // Cast Arena Winner Pick (wires POST /api/voices/arena-pick!)
  const arenaPickBtn = e.target.closest("[data-qs-arena-pick]");
  if (arenaPickBtn && !isDisabled(arenaPickBtn)) {
    const item = (state.quickHistory || []).find(x => x.id === arenaPickBtn.dataset.qsArenaPick);
    if (!item) return;
    const rejectIds = (item.arenaVoiceIds || []).filter(id => id && id !== item.voiceId);
    setDisabled(arenaPickBtn, true);
    try {
      const res = await apiPost("/api/voices/arena-pick", { winner_id: item.voiceId, reject_ids: rejectIds });
      surfaceServerWarnings(res);
      item.arenaPicked = true;
      // Remove rejected siblings from quickHistory
      state.quickHistory = (state.quickHistory || []).filter(x => x.id === item.id || x.arenaBatchId !== item.arenaBatchId);
      saveState();
      renderQuickOutputList();
      if (!isBreezeModel(item.engine)) loadCloudVoices(true);
      showToast(state.lang === "zh" ? `✓ 已锁定冠军「${item.voiceName}」，已清理 ${res.deleted || 0} 个候选` : `✓ Locked winner & cleaned ${res.deleted || 0} rejected candidates`);
    } catch (err) {
      setDisabled(arenaPickBtn, false);
      showToast(state.lang === "zh" ? `锁定冠军失败: ${err.message}` : `Pick winner failed: ${err.message}`);
    }
    return;
  }

  const delBtn = e.target.closest("[data-qs-del]");
  if (delBtn) {
    const delId = delBtn.dataset.qsDel;
    if (gpCurrent?.id === delId || state.playingId === delId) dismissGlobalAudio();
    state.quickHistory = (state.quickHistory || []).filter(x => x.id !== delId);
    saveState();
    renderQuickOutputList();
    return;
  }

  const useVoiceBtn = e.target.closest("[data-qs-use-voice]");
  if (useVoiceBtn) {
    const item = (state.quickHistory || []).find(x => x.id === useVoiceBtn.dataset.qsUseVoice);
    if (!item) return;
    if (item.engine === "breeze-tts-2" || (!item.voiceId && item.audio_url)) {
      if (!isBreezeModel()) setActiveEngine("breeze-tts-2");
      state.quick.mode = "clone";
      state.quick.voiceId = "__custom__";
      resetQuickRefState(item.audio_url, (item.text || item.refText || "").trim());
      state.quick.refDuration = item.duration || null;
      state.quick.refOrigDuration = item.duration || null;
      const styleEl = document.getElementById("qs-style");
      if (styleEl) { styleEl.value = item.style || ""; autoResizeTextarea(styleEl, 96); }
      saveState();
      syncUnifiedBreezeParamsUI();
      renderQuickStudio();
      const txtEl = document.getElementById("qs-text");
      if (txtEl) { txtEl.focus(); txtEl.select(); }
      showToast(state.lang === "zh" ? "✓ 已锁定此条音色为参考，直接输入新台词即可生成" : "✓ Voice locked as reference");
    } else {
      if (isBreezeModel()) {
        if (!state.backend.has_gemini_key) return showToast(state.lang === "zh" ? "复用该云端音色需要先配置 GEMINI_API_KEY" : "Set GEMINI_API_KEY first");
        setActiveEngine(item.engine || "gemini-3.8-flash-tts");
      }
      await loadCloudVoices(true);
      state.quick.mode = "preset";
      if (item.voiceId) state.quick.voiceId = item.voiceId;
      const styleEl = document.getElementById("qs-style");
      if (styleEl) { styleEl.value = item.style || ""; autoResizeTextarea(styleEl, 96); }
      saveState();
      renderQuickStudio();
      const txtEl = document.getElementById("qs-text");
      if (txtEl) { txtEl.focus(); txtEl.select(); }
      showToast(state.lang === "zh" ? `✓ 已选用音色「${item.voiceName || item.voiceId}」` : `✓ Selected "${item.voiceName || item.voiceId}"`);
    }
    return;
  }

  const pBtn = e.target.closest("[data-qs-play]");
  if (pBtn) {
    const item = (state.quickHistory || []).find(x => x.id === pBtn.dataset.qsPlay);
    if (item) playGlobalAudio({ url: item.audio_url, id: item.id, title: item.voiceName, meta: `${Number(item.duration || 0).toFixed(2)}s · ${formatEngineLabel(item.engine)}` });
    return;
  }

  const dlBtn = e.target.closest("[data-qs-dl]");
  if (dlBtn) {
    const item = (state.quickHistory || []).find(x => x.id === dlBtn.dataset.qsDl);
    if (item?.audio_url) downloadAudioFile(item.audio_url, `${item.id}.wav`);
    return;
  }

  const saveBtn = e.target.closest("[data-qs-save]");
  if (saveBtn) {
    const item = (state.quickHistory || []).find(x => x.id === saveBtn.dataset.qsSave);
    if (!item) return;
    if (item.engine !== "breeze-tts-2" && String(item.voiceId || "").startsWith("voice_")) {
      loadCloudVoices(true);
      showToast(state.lang === "zh" ? "✓ 该云端定制音色已保存在「声优 → 我的声优」中" : "✓ Saved in Voices → My Voices");
      return;
    }
    const nameIn = document.querySelector(`[data-qs-save-name="${cssEsc(item.id)}"]`);
    const name = (nameIn?.value || "").trim() || item.voiceName || `Voice ${(state.localBreezeVoices || []).length + 1}`;
    const vid = `breeze_saved_${Date.now()}`;
    state.localBreezeVoices.push({
      id: vid,
      num: `L${state.localBreezeVoices.length + 1}`,
      lang: isTextChinese(item.text || "") ? "zh-CN" : "en-US",
      gender: "neutral",
      hasRealAudio: true,
      isLocalBreeze: true,
      nameZh: name,
      nameEn: name,
      age: "—",
      dur: item.duration || 4.0,
      audio: item.audio_url,
      ref_audio: item.refAudio || item.audio_url,
      ref_text: item.refText || item.text || "",
      persona: item.persona || "",
      descZh: "文字造音保存",
      descEn: item.persona || "Saved from Voice Design"
    });
    delete qsSaveNameDrafts[item.id];
    saveState();
    updateVoicesCountBadge();
    renderVoicesPanel();
    renderQuickStudio();
    showToast(state.lang === "zh" ? `✓ 已保存「${name}」到声优库` : `✓ Saved "${name}" to Voice Library`);
    return;
  }

  const sendBtn = e.target.closest("[data-qs-send]");
  if (sendBtn) {
    const item = (state.quickHistory || []).find(x => x.id === sendBtn.dataset.qsSend);
    if (!item) return;
    const proj = getProject();
    let role = proj.cast.find(c => c.voiceId === item.voiceId || (item.refAudio && c.refAudio === item.refAudio));
    if (!role) {
      role = {
        roleId: `role_${Date.now()}`,
        roleNameZh: item.voiceName || "克隆声优",
        roleNameEn: item.voiceName || "Cloned Voice",
        voiceId: item.voiceId || `breeze_role_${Date.now()}`,
        color: ROLE_COLORS[proj.cast.length % ROLE_COLORS.length],
        lang: isTextChinese(item.text || "") ? "zh-CN" : "en-US",
        descZh: "工作台导入声优",
        descEn: "Imported from Quick Studio",
        persona: item.persona || "",
        previewAudio: item.audio_url,
        refAudio: item.refAudio || item.audio_url,
        refText: item.refText || item.text || ""
      };
      proj.cast.push(role);
    }
    const num = String(proj.segments.length + 1).padStart(2, "0");
    const newSeg = {
      id: `seg_${Date.now()}`,
      title: `${num} · ${roleLabel(role)}`,
      roleId: role.roleId,
      style: item.style || "",
      text: item.text,
      selectedTake: 0,
      takes: [{
        label: state.lang === "zh" ? "版本 1" : "Ver. 1",
        note: item.engine,
        dur: item.duration || 4.0,
        audio: item.audio_url,
        seed: 42,
        synthText: item.text,
        synthStyle: item.style || "",
        synthRoleId: role.roleId
      }]
    };
    proj.segments.push(newSeg);
    state.focusedSegId = newSeg.id;
    saveState();
    setStudioMode("longform");
    showToast(state.lang === "zh" ? "✓ 已转入长篇剧本并绑定声优" : "✓ Sent to Longform Script");
  }
});

/* ==========================================================================
   LONGFORM SCRIPT STUDIO (EDITOR-FIRST, ZERO DUPLICATION, CONCURRENCY-SAFE)
   ========================================================================== */
function renderProjectSelect() {
  const sel = document.getElementById("project-select");
  if (!sel) return;
  sel.innerHTML = state.projects.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(state.lang === "zh" ? p.nameZh : p.nameEn)}</option>`).join("");
  sel.value = getProject().id;
  setDisabled(document.getElementById("btn-delete-project"), state.projects.length <= 1);
}

function applyVoiceToCastRole(role, voiceId) {
  const v = findVoiceItemById(voiceId);
  if (!role || !v) return false;
  role.voiceId = v.id;
  role.roleNameZh = v.nameZh || v.id;
  role.roleNameEn = v.nameEn || v.id;
  role.gender = v.gender || role.gender || "male";
  role.lang = v.lang || role.lang || getProject().lang;
  role.descZh = v.descZh || "";
  role.descEn = v.descEn || "";
  role.persona = v.persona || "";
  role.previewAudio = getCachedVoicePreview(v)?.url || v.audio || null;
  role.refAudio = v.ref_audio || v.audio || null;
  role.refText = v.ref_text || "";
  return true;
}

function renderCastPanels() {
  const proj = getProject();
  const el = document.getElementById("cast-list");
  if (el) {
    el.innerHTML = proj.cast.map((role, idx) => {
      const isPlaying = isIdPlaying(`role:${role.roleId}`);
      const sc = getVoiceScope(role);
      const voiceOpts = buildGroupedVoiceOptionsHtml(role.voiceId, { includeIncompatibleSelected: true });
      return `
        <div class="cast-card ${idx === 0 ? "primary-role" : ""} ${sc.compatible ? "" : "is-incompatible"}">
          <div class="cast-card-head">
            <div class="role-ident">
              <span class="role-swatch" style="background:${escapeHtml(role.color)}"></span>
              <span class="role-name">${escapeHtml(roleLabel(role))}</span>
            </div>
            <div class="cast-card-head-actions">
              <button type="button" class="mini-btn" data-preview-role="${escapeHtml(role.roleId)}" title="${escapeHtml(t("btnAudition"))}">${isPlaying ? ICONS.stop : ICONS.play}</button>
              ${proj.cast.length > 1 ? `<button type="button" class="mini-btn btn-danger" data-remove-cast-role="${escapeHtml(role.roleId)}" aria-label="Remove Role">${ICONS.x}</button>` : ""}
            </div>
          </div>
          <select class="studio-select cast-voice-select" data-cast-voice-select="${escapeHtml(role.roleId)}" aria-label="Cast Voice">${voiceOpts}</select>
          <div class="mono-meta">
            <span class="badge-scope ${sc.cls}">${escapeHtml(sc.label)}</span>
            ${role.descZh ? ` · ${escapeHtml(state.lang === "zh" ? role.descZh : (role.descEn || role.descZh))}` : ""}
          </div>
          <div class="cast-footer">
            ${sc.compatible
              ? `<span class="lang-tag">${escapeHtml(role.lang)}</span>`
              : `<button type="button" class="badge-scope-warn" data-switch-engine="${escapeHtml(sc.requiredEngine)}">${state.lang === "zh" ? `切到 ${sc.requiredLabel}` : `Switch to ${sc.requiredLabel}`}</button>`}
            <button type="button" class="mini-btn" data-open-remix="${escapeHtml(role.voiceId)}" data-remix-role="${escapeHtml(role.roleId)}">${escapeHtml(t("btnRemixShort"))}</button>
          </div>
        </div>
      `;
    }).join("");
  }
  renderBreezeParamsPanel();
}

function renderBreezeParamsPanel() {
  const box = document.getElementById("breeze-params-box");
  if (!box) return;
  const isBreeze = isBreezeModel();
  box.classList.toggle("hidden", !isBreeze);
  syncUnifiedBreezeParamsUI();
  if (!isBreeze) return;
  const proj = getProject();
  const seg = proj.segments.find(s => s.id === state.focusedSegId) || proj.segments[0];
  const role = seg ? getRole(seg.roleId) : proj.cast[0];
  const vp = buildVoiceSynthParams(role);
  const refWrap = document.getElementById("breeze-reftext-wrap");
  const refIn = document.getElementById("breeze-role-reftext");
  if (refWrap && refIn) {
    refWrap.classList.toggle("hidden", !vp.ref_audio);
    if (document.activeElement !== refIn) refIn.value = vp.ref_text || "";
    refIn.dataset.roleId = role?.roleId || "";
    autoResizeTextarea(refIn, 168);
  }
}

function isSegStale(seg) {
  const tk = seg?.takes?.[seg.selectedTake];
  if (!tk || !tk.audio) return false;
  const textChanged = tk.synthText != null && String(seg.text || "").trim() !== String(tk.synthText || "").trim();
  const styleChanged = tk.synthStyle != null && String(seg.style || "").trim() !== String(tk.synthStyle || "").trim();
  const roleChanged = tk.synthRoleId != null && seg.roleId !== tk.synthRoleId;
  return textChanged || styleChanged || roleChanged;
}

function commitSegTake(seg, { label, note, dur, audio, seed }) {
  const newTake = {
    label, note, dur, audio, seed,
    synthText: seg.text,
    synthStyle: seg.style || "",
    synthRoleId: seg.roleId
  };
  if (seg.takes.length === 1 && !seg.takes[0].audio) {
    newTake.label = state.lang === "zh" ? "版本 1" : "Ver. 1";
    seg.takes[0] = newTake;
    seg.selectedTake = 0;
  } else {
    seg.takes.push(newTake);
    seg.selectedTake = seg.takes.length - 1;
  }
  delete seg.unsavedDraft;
  delete state.qaResults[seg.id];
}

function applyTakeSnapshot(seg, takeIdx) {
  const idx = Number(takeIdx);
  const tk = seg?.takes?.[idx];
  if (!seg || !tk || idx === seg.selectedTake) return;
  if (isSegStale(seg)) {
    seg.unsavedDraft = { text: seg.text, style: seg.style || "", roleId: seg.roleId };
  }
  const wasPlayingThis = isIdPlaying(seg.id);
  seg.selectedTake = idx;
  if (tk.synthText != null) seg.text = tk.synthText;
  if (tk.synthStyle != null) seg.style = tk.synthStyle;
  if (tk.synthRoleId != null && getProject().cast.some(c => c.roleId === tk.synthRoleId)) seg.roleId = tk.synthRoleId;
  if (seg.unsavedDraft) {
    const same = String(seg.unsavedDraft.text || "").trim() === String(seg.text || "").trim()
      && String(seg.unsavedDraft.style || "").trim() === String(seg.style || "").trim()
      && seg.unsavedDraft.roleId === seg.roleId;
    if (same) delete seg.unsavedDraft;
  }
  delete state.qaResults[seg.id];
  saveState();
  renderScript();
  renderBreezeParamsPanel();
  if (wasPlayingThis && tk.audio) {
    playGlobalAudio({ url: tk.audio, id: seg.id, title: seg.title, meta: tk.label });
  }
}

function getDefaultGapSec() {
  const v = Number(state.defaultGapSec);
  return Number.isFinite(v) && v >= 0 ? Math.min(5, Math.round(v * 100) / 100) : 0.35;
}

function getSegPauseAfter(proj, seg) {
  if (seg && seg.pauseAfter !== undefined && seg.pauseAfter !== null && seg.pauseAfter !== "") {
    const v = Number(seg.pauseAfter);
    if (Number.isFinite(v) && v >= 0) return Math.min(10, Math.round(v * 100) / 100);
  }
  return getDefaultGapSec();
}

function deleteSegTake(seg, takeIdx) {
  const idx = Number(takeIdx);
  if (!seg || !Array.isArray(seg.takes) || seg.takes.length <= 1) {
    return showToast(state.lang === "zh" ? "至少保留 1 个版本" : "Keep at least 1 take");
  }
  if (idx < 0 || idx >= seg.takes.length) return;
  const removed = seg.takes[idx];
  const deletingActive = idx === seg.selectedTake;
  if (deletingActive && isIdPlaying(seg.id)) stopGlobalAudio();
  seg.takes.splice(idx, 1);
  if (deletingActive) {
    const nextIdx = Math.min(idx, seg.takes.length - 1);
    seg.selectedTake = nextIdx;
    const tk = seg.takes[nextIdx];
    if (tk) {
      if (tk.synthText != null) seg.text = tk.synthText;
      if (tk.synthStyle != null) seg.style = tk.synthStyle;
      if (tk.synthRoleId != null && getProject().cast.some(c => c.roleId === tk.synthRoleId)) seg.roleId = tk.synthRoleId;
    }
    delete state.qaResults[seg.id];
  } else if (idx < seg.selectedTake) {
    seg.selectedTake -= 1;
  }
  saveState();
  renderScript();
  renderBreezeParamsPanel();
  showToast(state.lang === "zh" ? `已删除「${removed?.label || "候选版本"}」` : `Deleted "${removed?.label || "take"}"`);
}

function restoreUnsavedDraft(seg) {
  if (!seg?.unsavedDraft) return;
  seg.text = seg.unsavedDraft.text ?? seg.text;
  seg.style = seg.unsavedDraft.style ?? seg.style;
  if (seg.unsavedDraft.roleId && getProject().cast.some(c => c.roleId === seg.unsavedDraft.roleId)) {
    seg.roleId = seg.unsavedDraft.roleId;
  }
  delete seg.unsavedDraft;
  saveState();
  renderScript();
  renderBreezeParamsPanel();
}

function buildCompactCuePopoverHtml(seg) {
  const isBreeze = isBreezeModel();
  const zh = isTextChinese(seg?.text || "");
  if (isBreeze) {
    const cues = zh ? ENGINE_CAPABILITIES.breeze.cuesZh : ENGINE_CAPABILITIES.breeze.cuesEn;
    return `
      <details class="cue-more-menu" data-seg-cue-bar="${escapeHtml(seg.id)}">
        <summary class="mini-btn mini-btn-xs">+ ${state.lang === "zh" ? "事件" : "Cues"}</summary>
        <div class="cue-more-popover">
          ${cues.map(c => `<button type="button" class="tag-chip-btn" data-cue="${escapeHtml(c.tag)}">${escapeHtml(state.lang === "en" && c.labelEn ? c.labelEn : c.label)}</button>`).join("")}
        </div>
      </details>
    `;
  }
  const allGeminiCues = [...ENGINE_CAPABILITIES.gemini.cuesPrimary, ...ENGINE_CAPABILITIES.gemini.cuesMore];
  return `
    <details class="cue-more-menu" data-seg-cue-bar="${escapeHtml(seg.id)}">
      <summary class="mini-btn mini-btn-xs">+ ${state.lang === "zh" ? "事件" : "Cues"}</summary>
      <div class="cue-more-popover">
        ${allGeminiCues.map(c => c.backchannel
          ? `<button type="button" class="tag-chip-btn" data-backchannel="${escapeHtml(c.backchannel)}">${escapeHtml(state.lang === "en" && c.labelEn ? c.labelEn : c.label)}</button>`
          : `<button type="button" class="tag-chip-btn" data-cue="${escapeHtml(c.tag)}">${escapeHtml(state.lang === "en" && c.labelEn ? c.labelEn : c.label)}</button>`
        ).join("")}
      </div>
    </details>
  `;
}

function updateSegDirtyUI(segId) {
  const proj = getProject();
  const seg = proj.segments.find(s => s.id === segId);
  if (!seg) return;
  const stale = isSegStale(seg);
  if (stale && state.qaResults[seg.id]) delete state.qaResults[seg.id];
  const card = document.querySelector(`.seg-card[data-seg-id="${cssEsc(segId)}"]`);
  if (!card) return;
  card.classList.toggle("is-dirty", stale);
  if (!seg.unsavedDraft) card.querySelector("[data-restore-draft]")?.remove();
  const staleBadge = card.querySelector("[data-seg-stale-badge]");
  if (staleBadge) staleBadge.classList.toggle("hidden", !stale);
  const qaBadge = card.querySelector(".qa-badge");
  if (qaBadge && stale) qaBadge.remove();
  const retakeBtn = card.querySelector(`[data-retake="${cssEsc(segId)}"]`);
  const isDraft = !seg.takes[seg.selectedTake]?.audio;
  if (retakeBtn && !retakingSegIds.has(segId)) {
    retakeBtn.classList.toggle("btn-primary", isDraft || stale);
    const sp = retakeBtn.querySelector("span");
    if (sp && !isDraft) sp.textContent = stale ? (state.lang === "zh" ? "重录更新" : "Re-record") : (state.lang === "zh" ? "重录" : "Retake");
  }
  const needsBatch = proj.segments.some(s => !s.takes[s.selectedTake]?.audio || isSegStale(s));
  document.getElementById("btn-render-all")?.classList.toggle("btn-primary", needsBatch);
  document.getElementById("btn-open-export")?.classList.toggle("btn-primary", !needsBatch);
}

function renderScript() {
  const proj = getProject();
  const segs = proj.segments;
  const list = document.getElementById("script-list");
  if (!list) return;
  const defaultGap = getDefaultGapSec();
  const totalDur = segs.reduce((acc, s, i) => {
    const hasAudio = Boolean(s.takes[s.selectedTake]?.audio);
    if (!hasAudio) return acc;
    const gap = i < segs.length - 1 ? getSegPauseAfter(proj, s) : 0;
    return acc + (s.takes[s.selectedTake].dur || 0) + gap;
  }, 0);
  const readyCount = segs.filter(s => Boolean(s.takes[s.selectedTake]?.audio)).length;
  const staleCount = segs.filter(s => isSegStale(s)).length;
  const needsBatch = readyCount < segs.length || staleCount > 0;
  const isBreeze = isBreezeModel();
  const presets = isBreeze
    ? (isTextChinese(segs[0]?.text || "") ? ENGINE_CAPABILITIES.breeze.moodsZh.slice(0, 5) : ENGINE_CAPABILITIES.breeze.moodsEn.slice(0, 5))
    : ENGINE_CAPABILITIES.gemini.moods.slice(0, 5);
  const primaryRole = proj.cast[0];
  const isMasterPlaying = Boolean(state.playingId && String(state.playingId).startsWith("master:") && globalAudio && !globalAudio.paused);

  // Rule #2: Single role-summary pill (no duplicate voice dropdown!) that opens Inspector
  const castPillLabel = proj.cast.length === 1 && primaryRole
    ? (state.lang === "zh" ? `主声 · ${roleLabel(primaryRole)}` : `Voice · ${roleLabel(primaryRole)}`)
    : (state.lang === "zh" ? `${proj.cast.length} 位角色 · 管理声优` : `${proj.cast.length} Roles · Manage Cast`);

  document.getElementById("btn-render-all")?.classList.toggle("btn-primary", needsBatch);
  document.getElementById("btn-open-export")?.classList.toggle("btn-primary", !needsBatch);
  document.getElementById("btn-director-undo")?.classList.toggle("hidden", !lastDirectorSnapshot);

  const summaryMeta = state.lang === "zh"
    ? `已生成 ${readyCount}/${segs.length} 段${staleCount ? ` · ${staleCount} 段待重录` : ""} · ${formatTime(totalDur)}`
    : `${readyCount}/${segs.length} ready${staleCount ? ` · ${staleCount} edited` : ""} · ${formatTime(totalDur)}`;

  list.innerHTML = `
    <div class="lf-summary-bar">
      <div class="lf-summary-left">
        <button type="button" class="lf-voice-pill" data-lf-open-cast>
          <span class="role-swatch" style="background:${escapeHtml(primaryRole?.color || "#e59a2b")}"></span>
          <span>${escapeHtml(castPillLabel)}</span>
        </button>
        <span class="mono-meta">${escapeHtml(summaryMeta)}</span>
      </div>
      <div class="lf-summary-right">
        <button type="button" class="mini-btn" data-lf-paste>${escapeHtml(t("btnPasteNewScript"))}</button>
        <button type="button" class="mini-btn ${isMasterPlaying ? "is-active" : ""}" data-lf-play-all ${readyCount === 0 ? 'aria-disabled="true"' : ""}>${isMasterPlaying ? ICONS.stop : ICONS.play}<span>${isMasterPlaying ? t("btnStopPlayAll") : t("btnPlayAll")}</span></button>
      </div>
    </div>
  `;

  segs.forEach((seg, idx) => {
    const role = getRole(seg.roleId);
    const tk = seg.takes[seg.selectedTake];
    const isPlaying = isIdPlaying(seg.id) || isIdPlaying(`master:${seg.id}`);
    const isFocused = state.focusedSegId === seg.id;
    const isDraft = !tk.audio;
    const isStale = isSegStale(seg);
    const isBusy = retakingSegIds.has(seg.id);
    const qa = isStale ? null : state.qaResults[seg.id];
    const roleScope = getVoiceScope(role);
    const isLastSeg = idx === segs.length - 1;
    const hasCustomGap = seg.pauseAfter !== undefined && seg.pauseAfter !== null && seg.pauseAfter !== "";

    const roleOpts = proj.cast.map(c => `<option value="${escapeHtml(c.roleId)}" ${c.roleId === seg.roleId ? "selected" : ""}>${escapeHtml(roleLabel(c))}</option>`).join("");
    const roleSelectHtml = proj.cast.length > 1 ? `<select class="studio-select" data-seg-role="${escapeHtml(seg.id)}">${roleOpts}</select>` : "";
    const activeSynthText = String(tk.synthText ?? seg.text ?? "").trim();

    const formatTakeLabel = (rawLbl) => {
      const s = String(rawLbl || "");
      if (state.lang === "zh") return s;
      if (s === "待生成") return "Draft";
      return s.replace(/^版本\s*/, "Ver. ");
    };
    const takePills = seg.takes.map((item, tIdx) => {
      const itemText = String(item.synthText ?? "").trim();
      const hasTextDiff = Boolean(itemText && activeSynthText && itemText !== activeSynthText);
      const canDel = seg.takes.length > 1;
      return `
        <span class="take-chip ${tIdx === seg.selectedTake ? "is-selected" : ""}">
          <button type="button" class="take-pill ${tIdx === seg.selectedTake ? "selected" : ""}${hasTextDiff ? " has-text-diff" : ""}" data-select-take="${escapeHtml(seg.id)}:${tIdx}">${escapeHtml(formatTakeLabel(item.label))} · ${Number(item.dur || 0).toFixed(1)}s</button>
          ${canDel ? `<button type="button" class="take-del-btn" data-delete-take="${escapeHtml(seg.id)}:${tIdx}" aria-label="Delete Take">×</button>` : ""}
        </span>
      `;
    }).join("")
      + (seg.unsavedDraft ? `<button type="button" class="take-pill take-pill-draft" data-restore-draft="${escapeHtml(seg.id)}">${state.lang === "zh" ? "未录草稿" : "Restore Draft"}</button>` : "");

    const presetChips = presets.map(p => {
      const lbl = state.lang === "en" && p.labelEn ? p.labelEn : p.label;
      return `<button type="button" class="style-chip ${(seg.style || "").trim() === p.value ? "is-active" : ""}" data-apply-preset="${escapeHtml(seg.id)}" data-preset-val="${escapeHtml(p.value)}">${escapeHtml(lbl)}</button>`;
    }).join("");

    const retakeLabel = isBusy
      ? (state.lang === "zh" ? "合成中…" : "Synthesizing…")
      : (isDraft ? (state.lang === "zh" ? "生成本段" : "Generate") : (isStale ? (state.lang === "zh" ? "重录更新" : "Re-record") : (state.lang === "zh" ? "重录" : "Retake")));

    const card = document.createElement("article");
    card.className = `seg-card${isFocused ? " is-focused" : ""}${isPlaying ? " is-playing" : ""}${isStale ? " is-dirty" : ""}`;
    card.style.setProperty("--role-color", role.color || "#e59a2b");
    card.dataset.segId = seg.id;
    card.innerHTML = `
      <div class="seg-head">
        <div class="seg-head-group">
          <span class="seg-num">#${String(idx + 1).padStart(2, "0")}</span>
          <input type="text" class="seg-title-input" data-seg-title="${escapeHtml(seg.id)}" value="${escapeHtml(seg.title)}" />
          ${roleSelectHtml}
          ${!roleScope.compatible ? `<button type="button" class="badge-scope-warn" data-switch-engine="${escapeHtml(roleScope.requiredEngine)}">${escapeHtml(roleScope.label)}</button>` : ""}
          ${isDraft ? `<span class="badge-draft">${state.lang === "zh" ? "待生成" : "Draft"}</span>` : ""}
          <span class="badge-stale ${isStale ? "" : "hidden"}" data-seg-stale-badge>${state.lang === "zh" ? "已改词 · 需重录" : "Edited"}</span>
          ${qa ? `<span class="qa-badge ${qa.issues.length ? "qa-warn" : "qa-ok"}">${qa.score}%</span>` : ""}
        </div>
        <div class="seg-head-group">
          <div class="seg-secondary-actions">
            ${!isDraft ? `<button type="button" class="mini-btn" data-qa-seg="${escapeHtml(seg.id)}">${state.lang === "zh" ? "质检" : "QA"}</button>` : ""}
            <button type="button" class="mini-btn seg-move-btn" data-move-up="${escapeHtml(seg.id)}" ${idx === 0 ? 'aria-disabled="true"' : ""} aria-label="Move Up">${ICONS.arrowUp}</button>
            <button type="button" class="mini-btn seg-move-btn" data-move-down="${escapeHtml(seg.id)}" ${idx === segs.length - 1 ? 'aria-disabled="true"' : ""} aria-label="Move Down">${ICONS.arrowDown}</button>
            <button type="button" class="mini-btn btn-danger" data-delete-seg="${escapeHtml(seg.id)}" ${segs.length <= 1 ? 'aria-disabled="true"' : ""} aria-label="Delete Block">${ICONS.x}</button>
          </div>
          <button type="button" class="mini-btn ${(isDraft || isStale) ? "btn-primary" : ""}" data-retake="${escapeHtml(seg.id)}" ${isBusy ? 'aria-disabled="true"' : ""}>${isDraft ? ICONS.zap : ICONS.refresh}<span>${escapeHtml(retakeLabel)}</span></button>
        </div>
      </div>
      <textarea class="studio-input" rows="2" data-seg-text="${escapeHtml(seg.id)}" placeholder="${escapeHtml(state.lang === "zh" ? "输入这一段的台词…" : "Enter script block text…")}">${escapeHtml(seg.text)}</textarea>
      ${isFocused ? `
      <div class="seg-toolbar-row">
        ${buildCompactCuePopoverHtml(seg)}
        ${presetChips}
        <textarea class="director-input" rows="1" data-seg-style="${escapeHtml(seg.id)}" placeholder="${escapeHtml(state.lang === "zh" ? "语气指令（可选）…" : "Delivery cue (optional)…")}">${escapeHtml(seg.style)}</textarea>
      </div>
      ` : (seg.style ? `<div class="seg-style-collapsed">${state.lang === "zh" ? "语气：" : "Tone: "}${escapeHtml(seg.style)}</div>` : "")}
      ${!isDraft ? `
      <div class="wave-deck">
        <button type="button" class="play-orb ${isPlaying ? "is-playing" : ""}" data-play-seg="${escapeHtml(seg.id)}" aria-label="Play Segment">${isPlaying ? ICONS.stop : ICONS.play}</button>
        <div class="takes-footer">
          <div class="take-pills">${takePills}</div>
          <div class="takes-meta-actions">
            <span class="mono-meta">${escapeHtml(roleLabel(role))}</span>
            <button type="button" class="mini-btn seg-dl-btn" data-download-seg="${escapeHtml(seg.id)}" aria-label="Download Segment">${ICONS.download}</button>
          </div>
        </div>
      </div>
      ` : ""}
    `;
    list.appendChild(card);

    if (!isLastSeg) {
      const gapDiv = document.createElement("div");
      gapDiv.className = `seg-gap-divider${hasCustomGap ? " is-custom" : ""}`;
      gapDiv.innerHTML = `
        <select class="seg-gap-pill" data-seg-gap="${escapeHtml(seg.id)}" aria-label="Pause Gap">
          <option value="" ${!hasCustomGap ? "selected" : ""}>${state.lang === "zh" ? `停顿 ${defaultGap}s` : `Gap ${defaultGap}s`}</option>
          <option value="0" ${hasCustomGap && Number(seg.pauseAfter) === 0 ? "selected" : ""}>0s</option>
          <option value="0.2" ${hasCustomGap && Number(seg.pauseAfter) === 0.2 ? "selected" : ""}>0.2s</option>
          <option value="0.5" ${hasCustomGap && Number(seg.pauseAfter) === 0.5 ? "selected" : ""}>0.5s</option>
          <option value="0.8" ${hasCustomGap && Number(seg.pauseAfter) === 0.8 ? "selected" : ""}>0.8s</option>
          <option value="1.2" ${hasCustomGap && Number(seg.pauseAfter) === 1.2 ? "selected" : ""}>1.2s</option>
          <option value="2" ${hasCustomGap && Number(seg.pauseAfter) === 2 ? "selected" : ""}>2.0s</option>
        </select>
      `;
      list.appendChild(gapDiv);
    }
  });

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "lf-add-seg-btn";
  addBtn.dataset.lfAddSeg = "1";
  addBtn.innerHTML = `<svg class="ico ico-xs" viewBox="0 0 24 24"><path d="M12 5v14"/><path d="M5 12h14"/></svg><span>${escapeHtml(t("btnAddSegment"))}</span>`;
  list.appendChild(addBtn);

  list.querySelectorAll("textarea[data-seg-text]").forEach(el => autoResizeTextarea(el, 260));
  list.querySelectorAll("textarea[data-seg-style]").forEach(el => autoResizeTextarea(el, 88));
}

document.getElementById("project-select")?.addEventListener("change", (e) => {
  state.activeProjectId = e.target.value;
  state.focusedSegId = getProject().segments[0]?.id || null;
  lastDirectorSnapshot = null;
  saveState();
  renderCastPanels();
  renderScript();
});

function addLongformSegment() {
  const proj = getProject();
  const num = String(proj.segments.length + 1).padStart(2, "0");
  const newSeg = {
    id: `seg-${Date.now()}`,
    title: `${num} · ${state.lang === "zh" ? "新段落" : "New Block"}`,
    roleId: proj.cast[0].roleId,
    style: "",
    text: "",
    selectedTake: 0,
    takes: [{ label: state.lang === "zh" ? "待生成" : "Draft", note: "Draft", dur: 3.0, audio: null, seed: 19 }]
  };
  proj.segments.push(newSeg);
  state.focusedSegId = newSeg.id;
  saveState();
  renderScript();
  document.querySelector(`[data-seg-text="${cssEsc(newSeg.id)}"]`)?.focus();
}

document.getElementById("btn-new-project")?.addEventListener("click", () => {
  const sel = document.getElementById("np-voice");
  if (sel) sel.innerHTML = buildGroupedVoiceOptionsHtml("");
  document.getElementById("dialog-new-project")?.showModal();
});

document.getElementById("btn-delete-project")?.addEventListener("click", async () => {
  if (state.projects.length <= 1) return showToast(state.lang === "zh" ? "至少保留一个项目" : "Keep at least 1 project");
  const cur = getProject();
  const ok = await confirmDialog({
    title: t("btnDeleteProject"),
    message: state.lang === "zh" ? `确定删除项目「${cur.nameZh}」？此操作不可撤销。` : `Delete project "${cur.nameEn}"? This cannot be undone.`
  });
  if (!ok) return;
  state.projects = state.projects.filter(p => p.id !== cur.id);
  state.activeProjectId = state.projects[0].id;
  state.focusedSegId = state.projects[0].segments[0]?.id || null;
  lastDirectorSnapshot = null;
  saveState();
  renderProjectSelect();
  renderCastPanels();
  renderScript();
});

document.getElementById("script-list")?.addEventListener("input", (e) => {
  const proj = getProject();
  if (e.target.matches("[data-seg-text]")) {
    const seg = proj.segments.find(s => s.id === e.target.dataset.segText);
    if (seg) { seg.text = e.target.value; delete seg.unsavedDraft; saveState(); updateSegDirtyUI(seg.id); }
    autoResizeTextarea(e.target, 260);
  } else if (e.target.matches("[data-seg-style]")) {
    const seg = proj.segments.find(s => s.id === e.target.dataset.segStyle);
    if (seg) { seg.style = e.target.value; delete seg.unsavedDraft; saveState(); updateSegDirtyUI(seg.id); }
    autoResizeTextarea(e.target, 88);
  } else if (e.target.matches("[data-seg-title]")) {
    const seg = proj.segments.find(s => s.id === e.target.dataset.segTitle);
    if (seg) { seg.title = e.target.value; saveState(); }
  }
});

document.getElementById("script-list")?.addEventListener("mousedown", (e) => {
  if (e.target.closest(".cue-more-popover .tag-chip-btn[data-cue], .cue-more-popover .tag-chip-btn[data-backchannel]")) {
    e.preventDefault();
  }
});

document.getElementById("script-list")?.addEventListener("keydown", (e) => {
  if (e.target.matches("[data-seg-style]") && e.key === "Enter" && !e.shiftKey) e.preventDefault();
});

document.getElementById("script-list")?.addEventListener("change", (e) => {
  if (e.target.matches("[data-seg-gap]")) {
    const seg = getProject().segments.find(s => s.id === e.target.dataset.segGap);
    if (seg) { seg.pauseAfter = e.target.value === "" ? null : Number(e.target.value); saveState(); renderScript(); }
    return;
  }
  if (e.target.matches("[data-seg-role]")) {
    const seg = getProject().segments.find(s => s.id === e.target.dataset.segRole);
    if (seg) { seg.roleId = e.target.value; delete seg.unsavedDraft; saveState(); renderScript(); renderBreezeParamsPanel(); }
  }
});

async function runSingleSegRetake(segId) {
  if (retakingSegIds.has(segId)) return;
  const proj = getProject();
  const seg = proj.segments.find(s => s.id === segId);
  if (!seg) return;
  const r = getRole(seg.roleId);
  const sc = getVoiceScope(r);
  if (!sc.compatible) {
    return showToast(state.lang === "zh"
      ? `角色「${roleLabel(r)}」为 ${sc.label} 音色，请先切换为 ${sc.requiredLabel} 引擎`
      : `Role "${roleLabel(r)}" requires ${sc.requiredLabel} engine`);
  }
  const lockedModel = state.model;
  retakingSegIds.add(segId);
  const btn = document.querySelector(`[data-retake="${cssEsc(segId)}"]`);
  if (btn) {
    setDisabled(btn, true);
    const sp = btn.querySelector("span") || btn;
    sp.textContent = state.lang === "zh" ? "合成中…" : "Synthesizing…";
  }
  try {
    const vid = await ensureMaterializedVoice(r);
    const vp = buildVoiceSynthParams(r);
    const res = await apiPost("/api/tts/synthesize", { ...vp, model: lockedModel, voice_id: vid, text: seg.text, style: seg.style });
    surfaceServerWarnings(res);
    commitSegTake(seg, {
      label: state.lang === "zh" ? `版本 ${seg.takes.length + 1}` : `Ver. ${seg.takes.length + 1}`,
      note: lockedModel,
      dur: Number(res.duration || 0),
      audio: res.audio_url,
      seed: Math.floor(Math.random() * 900)
    });
    saveState();
    playGlobalAudio({ url: res.audio_url, id: seg.id, title: seg.title, meta: formatEngineLabel(lockedModel) });
  } catch (err) {
    showToast(state.lang === "zh" ? `合成失败: ${err.message}` : `Synthesis failed: ${err.message}`);
  } finally {
    retakingSegIds.delete(segId);
    renderScript();
  }
}

document.getElementById("script-list")?.addEventListener("click", async (e) => {
  if (e.target.closest("[data-lf-add-seg]")) { addLongformSegment(); return; }
  if (e.target.closest("[data-lf-paste]")) {
    document.getElementById("btn-new-project")?.click();
    requestAnimationFrame(() => document.getElementById("np-script")?.focus());
    return;
  }
  if (e.target.closest("[data-lf-open-cast]")) { setInspectorOpen(true, true); setInspectorTab("cast"); return; }
  if (e.target.closest("[data-lf-play-all]")) {
    const btn = e.target.closest("[data-lf-play-all]");
    if (isDisabled(btn)) return;
    const isMaster = state.playingId && String(state.playingId).startsWith("master:") && globalAudio && !globalAudio.paused;
    if (isMaster) stopGlobalAudio();
    else playMasterFrom(0);
    return;
  }

  const card = e.target.closest(".seg-card");
  const isActionClick = Boolean(e.target.closest("button, select, input, summary, details"));
  if (card && card.dataset.segId !== state.focusedSegId) {
    state.focusedSegId = card.dataset.segId;
    if (!isActionClick) {
      const clickedTa = e.target.closest("textarea");
      const selStart = clickedTa ? clickedTa.selectionStart : null;
      renderScript();
      renderBreezeParamsPanel();
      if (clickedTa && selStart !== null) {
        const nextTa = document.querySelector(`[data-seg-text="${cssEsc(state.focusedSegId)}"]`);
        if (nextTa) {
          nextTa.focus();
          try { nextTa.setSelectionRange(selStart, selStart); } catch { /* ignore */ }
        }
      }
      return;
    }
    document.querySelectorAll(".seg-card").forEach(c => c.classList.toggle("is-focused", c.dataset.segId === state.focusedSegId));
    renderBreezeParamsPanel();
  }

  const playBtn = e.target.closest("[data-play-seg]");
  if (playBtn) {
    const seg = getProject().segments.find(s => s.id === playBtn.dataset.playSeg);
    const tk = seg?.takes[seg.selectedTake];
    if (!tk?.audio) { runSingleSegRetake(seg.id); return; }
    playGlobalAudio({ url: tk.audio, id: seg.id, title: seg.title, meta: tk.label });
    return;
  }

  const cueBtn = e.target.closest(".cue-more-popover .tag-chip-btn[data-cue], .cue-more-popover .tag-chip-btn[data-backchannel]");
  if (cueBtn) {
    const insertText = cueBtn.dataset.cue || cueBtn.dataset.backchannel || "";
    const cueBar = cueBtn.closest("[data-seg-cue-bar]");
    const segId = cueBar?.dataset.segCueBar || state.focusedSegId;
    const ta = document.querySelector(`[data-seg-text="${cssEsc(segId)}"]`);
    if (insertText && ta) {
      const s = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? s;
      ta.value = ta.value.slice(0, s) + insertText + ta.value.slice(end);
      const nextPos = s + insertText.length;
      ta.focus();
      try { ta.setSelectionRange(nextPos, nextPos); } catch { /* ignore */ }
      autoResizeTextarea(ta, 260);
      const seg = getProject().segments.find(x => x.id === segId);
      if (seg) {
        seg.text = ta.value;
        delete seg.unsavedDraft;
        saveState();
        updateSegDirtyUI(seg.id);
      }
    }
    cueBtn.closest("details.cue-more-menu")?.removeAttribute("open");
    return;
  }

  const restoreDraftBtn = e.target.closest("[data-restore-draft]");
  if (restoreDraftBtn) {
    const seg = getProject().segments.find(s => s.id === restoreDraftBtn.dataset.restoreDraft);
    if (seg) { restoreUnsavedDraft(seg); showToast(state.lang === "zh" ? "已恢复未录制的改词草稿" : "Draft restored"); }
    return;
  }

  const delTakeBtn = e.target.closest("[data-delete-take]");
  if (delTakeBtn) {
    const [segId, idx] = delTakeBtn.dataset.deleteTake.split(":");
    const seg = getProject().segments.find(s => s.id === segId);
    if (seg) deleteSegTake(seg, Number(idx));
    return;
  }

  const dlSegBtn = e.target.closest("[data-download-seg]");
  if (dlSegBtn) {
    const seg = getProject().segments.find(s => s.id === dlSegBtn.dataset.downloadSeg);
    const tk = seg?.takes?.[seg.selectedTake];
    if (!tk?.audio) return showToast(state.lang === "zh" ? "该段还没有已生成的音频" : "No audio generated yet");
    const safeTitle = (seg.title || seg.id).replace(/[^\w\u4e00-\u9fff-]+/g, "_");
    const safeTake = (tk.label || "take").replace(/[^\w\u4e00-\u9fff-]+/g, "_");
    downloadAudioFile(tk.audio, `${safeTitle}_${safeTake}.wav`);
    return;
  }

  const takeBtn = e.target.closest("[data-select-take]");
  if (takeBtn) {
    const [segId, idx] = takeBtn.dataset.selectTake.split(":");
    const seg = getProject().segments.find(s => s.id === segId);
    if (seg) applyTakeSnapshot(seg, Number(idx));
    return;
  }

  const presetBtn = e.target.closest("[data-apply-preset]");
  if (presetBtn) {
    const seg = getProject().segments.find(s => s.id === presetBtn.dataset.applyPreset);
    if (seg) {
      seg.style = presetBtn.dataset.presetVal;
      saveState();
      renderScript();
    }
    return;
  }

  const qaBtn = e.target.closest("[data-qa-seg]");
  if (qaBtn && !isDisabled(qaBtn)) {
    const seg = getProject().segments.find(s => s.id === qaBtn.dataset.qaSeg);
    const tk = seg?.takes[seg.selectedTake];
    if (!tk?.audio) return showToast(state.lang === "zh" ? "请先生成音频再质检" : "Generate audio first");
    setDisabled(qaBtn, true);
    try {
      const res = await apiPost("/api/qa/audit", { audio_url: tk.audio, expected_text: seg.text, language: getProject().lang, asr_engine: state.asrEngine });
      state.qaResults[seg.id] = res;
      renderScript();
      showToast(state.lang === "zh" ? `质检完成：准确率 ${res.score}%` : `QA Score: ${res.score}%`);
    } catch (err) {
      setDisabled(qaBtn, false);
      showToast(state.lang === "zh" ? `质检失败: ${err.message}` : `QA failed: ${err.message}`);
    }
    return;
  }

  const retakeBtn = e.target.closest("[data-retake]");
  if (retakeBtn && !isDisabled(retakeBtn)) {
    runSingleSegRetake(retakeBtn.dataset.retake);
    return;
  }

  const upBtn = e.target.closest("[data-move-up]");
  if (upBtn && !isDisabled(upBtn)) {
    const segs = getProject().segments;
    const i = segs.findIndex(s => s.id === upBtn.dataset.moveUp);
    if (i > 0) { [segs[i - 1], segs[i]] = [segs[i], segs[i - 1]]; saveState(); renderScript(); }
    return;
  }
  const downBtn = e.target.closest("[data-move-down]");
  if (downBtn && !isDisabled(downBtn)) {
    const segs = getProject().segments;
    const i = segs.findIndex(s => s.id === downBtn.dataset.moveDown);
    if (i >= 0 && i < segs.length - 1) { [segs[i], segs[i + 1]] = [segs[i + 1], segs[i]]; saveState(); renderScript(); }
    return;
  }
  const delBtn = e.target.closest("[data-delete-seg]");
  if (delBtn && !isDisabled(delBtn)) {
    const proj = getProject();
    if (proj.segments.length <= 1) return;
    proj.segments = proj.segments.filter(s => s.id !== delBtn.dataset.deleteSeg);
    saveState();
    renderScript();
  }
});

// Snapshotted Batch Render (immune to mid-batch engine/project switches)
document.getElementById("btn-render-all")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (isDisabled(btn)) return;
  const lockedProj = getProject();
  const lockedModel = state.model;
  const pending = lockedProj.segments.filter(s => !s.takes[s.selectedTake]?.audio || isSegStale(s));
  const targets = pending.length ? pending : lockedProj.segments;
  if (!targets.length) return;
  const incompat = targets.find(s => !getVoiceScope(lockedProj.cast.find(c => c.roleId === s.roleId) || lockedProj.cast[0], lockedModel).compatible);
  if (incompat) {
    const r = lockedProj.cast.find(c => c.roleId === incompat.roleId) || lockedProj.cast[0];
    const sc = getVoiceScope(r, lockedModel);
    return showToast(state.lang === "zh" ? `段落「${incompat.title}」的角色为 ${sc.label}，请先切换引擎` : `Block "${incompat.title}" requires ${sc.requiredLabel}`);
  }
  const labelEl = btn.querySelector("span") || btn;
  setDisabled(btn, true);
  showToast(state.lang === "zh" ? `正在使用 ${formatEngineLabel(lockedModel)} 合成 ${targets.length} 段…` : `Rendering ${targets.length} blocks with ${formatEngineLabel(lockedModel)}…`);
  try {
    if (!isBreezeModel(lockedModel)) {
      for (const r of lockedProj.cast) await ensureMaterializedVoice(r);
    }
    for (let i = 0; i < targets.length; i++) {
      const seg = targets[i];
      labelEl.textContent = `${i + 1}/${targets.length}…`;
      const r = lockedProj.cast.find(c => c.roleId === seg.roleId) || lockedProj.cast[0];
      const vp = buildVoiceSynthParams(r);
      const res = await apiPost("/api/tts/synthesize", { ...vp, model: lockedModel, voice_id: r.voiceId, text: seg.text, style: seg.style });
      commitSegTake(seg, {
        label: state.lang === "zh" ? `版本 ${seg.takes.length + 1}` : `Ver. ${seg.takes.length + 1}`,
        note: lockedModel,
        dur: Number(res.duration || 0),
        audio: res.audio_url,
        seed: Math.floor(Math.random() * 900)
      });
      saveState();
      if (getProject().id === lockedProj.id) renderScript();
    }
    showToast(state.lang === "zh" ? `✓ 已完成 ${targets.length} 段合成` : `✓ Rendered ${targets.length} blocks`);
  } catch (err) {
    showToast(state.lang === "zh" ? `批量合成失败: ${err.message}` : `Batch render failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    labelEl.textContent = t("btnBatchGen");
  }
});

/* AI Director (Applies fx_patch + Validates/Creates Cast Roles + Preserves Unchanged Takes + Undo!) */
document.getElementById("btn-toggle-director")?.addEventListener("click", () => {
  const dock = document.getElementById("director-dock");
  const isHidden = dock?.classList.toggle("hidden");
  document.getElementById("btn-toggle-director")?.setAttribute("aria-pressed", String(!isHidden));
});

document.querySelectorAll("[data-director-quick]").forEach(btn => {
  btn.addEventListener("click", () => {
    const inp = document.getElementById("director-prompt");
    if (inp) inp.value = btn.dataset.directorQuick;
    document.getElementById("btn-run-director")?.click();
  });
});

document.getElementById("btn-director-undo")?.addEventListener("click", () => {
  if (!lastDirectorSnapshot) return;
  const proj = getProject();
  if (proj.id !== lastDirectorSnapshot.projectId) {
    lastDirectorSnapshot = null;
    renderScript();
    return;
  }
  proj.segments = lastDirectorSnapshot.segments;
  proj.cast = lastDirectorSnapshot.cast;
  state.fx = lastDirectorSnapshot.fx;
  state.focusedSegId = proj.segments[0]?.id || null;
  lastDirectorSnapshot = null;
  saveState();
  syncFxUI();
  renderCastPanels();
  renderScript();
  showToast(state.lang === "zh" ? "✓ 已撤销上次 AI 导演编排" : "✓ Reverted last AI Director edit");
});

document.getElementById("btn-run-director")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (isDisabled(btn)) return;
  const prompt = document.getElementById("director-prompt")?.value.trim();
  if (!prompt) return showToast(state.lang === "zh" ? "请输入导演编排指令" : "Enter a director instruction");
  setDisabled(btn, true);
  btn.textContent = state.lang === "zh" ? "编排中…" : "Directing…";
  try {
    const proj = getProject();
    const res = await apiPost("/api/director", { instruction: prompt, project: proj, llm_config: state.llm });
    const plan = res.plan || {};

    // Snapshot for 1-click Undo
    lastDirectorSnapshot = {
      projectId: proj.id,
      segments: JSON.parse(JSON.stringify(proj.segments)),
      cast: JSON.parse(JSON.stringify(proj.cast)),
      fx: JSON.parse(JSON.stringify(state.fx))
    };

    const appliedParts = [];
    // 1. Apply fx_patch (e.g. "柔化齿音+增厚")
    if (plan.fx_patch && typeof plan.fx_patch === "object" && Object.keys(plan.fx_patch).length) {
      const allowedKeys = ["hpfOn", "deessOn", "levelOn", "eqOn", "eqLow", "eqHigh"];
      let fxChanged = false;
      for (const k of allowedKeys) {
        if (plan.fx_patch[k] !== undefined && plan.fx_patch[k] !== null) {
          state.fx[k] = plan.fx_patch[k];
          fxChanged = true;
        }
      }
      if (fxChanged) {
        syncFxUI();
        setInspectorOpen(true, true);
        setInspectorTab("polish");
        appliedParts.push(state.lang === "zh" ? "已更新声音润色 EQ" : "Updated EQ polish");
      }
    }

    // 2. Apply segments while validating/auto-creating roles and preserving unchanged takes!
    if (Array.isArray(plan.segments) && plan.segments.length) {
      const { local, cloudCustom, cloudPrebuilt } = getAllVoicePool();
      const compatPool = [...local, ...cloudCustom, ...cloudPrebuilt].filter(v => isVoiceCompatible(v));
      const oldSegs = proj.segments || [];

      const ensureRoleExists = (rid) => {
        if (!rid) return proj.cast[0].roleId;
        if (proj.cast.some(c => c.roleId === rid)) return rid;
        const usedIds = new Set(proj.cast.map(c => c.voiceId));
        const pick = compatPool.find(v => !usedIds.has(v.id)) || compatPool[0];
        if (!pick) return proj.cast[0].roleId;
        proj.cast.push({
          roleId: rid,
          roleNameZh: rid,
          roleNameEn: rid,
          voiceId: pick.id,
          gender: pick.gender || "male",
          color: ROLE_COLORS[proj.cast.length % ROLE_COLORS.length],
          lang: pick.lang || proj.lang,
          descZh: pick.descZh || "",
          descEn: pick.descEn || "",
          persona: pick.persona || "",
          previewAudio: getCachedVoicePreview(pick)?.url || pick.audio || null,
          refAudio: pick.ref_audio || pick.audio || null,
          refText: pick.ref_text || ""
        });
        return rid;
      };

      proj.segments = plan.segments.map((s, i) => {
        const rid = ensureRoleExists(s.roleId);
        const newText = String(s.text || "");
        const newStyle = String(s.style || "");
        // Preserve existing recorded takes if text/style/role unchanged
        const matchedOld = oldSegs.find(os =>
          String(os.text || "").trim() === newText.trim() &&
          String(os.style || "").trim() === newStyle.trim() &&
          os.roleId === rid &&
          os.takes?.some(tk => tk.audio)
        );
        if (matchedOld) {
          return { ...matchedOld, title: s.title || matchedOld.title };
        }
        return {
          id: `seg_${Date.now()}_${i}`,
          title: s.title || `${String(i + 1).padStart(2, "0")} · ${state.lang === "zh" ? "段落" : "Block"}`,
          roleId: rid,
          style: newStyle,
          text: newText,
          selectedTake: 0,
          takes: [{ label: state.lang === "zh" ? "待生成" : "Draft", note: "AI Director", dur: 6.0, audio: null, seed: i * 17 + 5 }]
        };
      });
      state.focusedSegId = proj.segments[0].id;
      appliedParts.push(state.lang === "zh" ? `已编排 ${proj.segments.length} 段` : `Updated ${proj.segments.length} blocks`);
    }

    saveState();
    renderCastPanels();
    renderScript();
    const summaryMsg = (state.lang === "zh" ? plan.summary_zh : plan.summary_en) || appliedParts.join(" · ") || (state.lang === "zh" ? "AI 导演已更新" : "Director plan applied");
    showToast(summaryMsg, 4500);
  } catch (err) {
    showToast(state.lang === "zh" ? `AI 导演失败: ${err.message}` : `Director failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    btn.textContent = t("directorRunBtn");
  }
});

/* Inspector Drawer, Sound Polish & EQ */
const inspectorDrawer = document.getElementById("inspector-drawer");
function setInspectorOpen(open, persist = false) {
  if (!inspectorDrawer) return;
  inspectorDrawer.classList.toggle("is-open", open);
  inspectorDrawer.style.width = open ? `${state.inspectorWidth || 320}px` : "0px";
  document.getElementById("btn-toggle-inspector")?.setAttribute("aria-pressed", String(open));
  if (persist) {
    state.inspectorOpen = Boolean(open);
    saveState();
  }
}
function setInspectorTab(tab) {
  state.inspectorTab = tab;
  document.getElementById("btn-pane-cast")?.setAttribute("aria-pressed", String(tab === "cast"));
  document.getElementById("btn-pane-polish")?.setAttribute("aria-pressed", String(tab === "polish"));
  document.getElementById("pane-cast-body")?.classList.toggle("hidden", tab !== "cast");
  document.getElementById("pane-polish-body")?.classList.toggle("hidden", tab !== "polish");
  saveState();
  if (tab === "polish") requestAnimationFrame(() => drawEqCurve());
}

document.getElementById("btn-toggle-inspector")?.addEventListener("click", () => setInspectorOpen(!inspectorDrawer?.classList.contains("is-open"), true));
document.getElementById("btn-close-inspector")?.addEventListener("click", () => setInspectorOpen(false, true));
document.getElementById("btn-pane-cast")?.addEventListener("click", () => setInspectorTab("cast"));
document.getElementById("btn-pane-polish")?.addEventListener("click", () => setInspectorTab("polish"));
document.getElementById("btn-go-voices")?.addEventListener("click", () => selectTab(document.getElementById("tab-voices")));

document.getElementById("btn-add-cast-role")?.addEventListener("click", () => {
  const proj = getProject();
  const { local, cloudCustom, cloudPrebuilt } = getAllVoicePool();
  const compat = [...local, ...cloudCustom, ...cloudPrebuilt].filter(v => isVoiceCompatible(v));
  const usedIds = new Set(proj.cast.map(c => c.voiceId));
  const pick = compat.find(v => !usedIds.has(v.id)) || compat[0];
  if (!pick) return showToast(state.lang === "zh" ? "当前引擎暂无可用声优" : "No compatible voices available");
  const newRole = {
    roleId: `role_${Date.now()}`,
    roleNameZh: pick.nameZh || pick.id,
    roleNameEn: pick.nameEn || pick.id,
    voiceId: pick.id,
    gender: pick.gender || "male",
    color: ROLE_COLORS[proj.cast.length % ROLE_COLORS.length],
    lang: pick.lang || proj.lang,
    descZh: pick.descZh || "",
    descEn: pick.descEn || "",
    persona: pick.persona || "",
    previewAudio: getCachedVoicePreview(pick)?.url || pick.audio || null,
    refAudio: pick.ref_audio || pick.audio || null,
    refText: pick.ref_text || ""
  };
  proj.cast.push(newRole);
  saveState();
  renderCastPanels();
  renderScript();
  showToast(state.lang === "zh" ? `✓ 已新增角色「${roleLabel(newRole)}」` : `✓ Added role "${roleLabel(newRole)}"`);
});

document.getElementById("cast-list")?.addEventListener("change", (e) => {
  const sel = e.target.closest("[data-cast-voice-select]");
  if (!sel) return;
  const proj = getProject();
  const role = proj.cast.find(c => c.roleId === sel.dataset.castVoiceSelect);
  if (role && applyVoiceToCastRole(role, sel.value)) {
    saveState();
    renderCastPanels();
    renderScript();
    showToast(state.lang === "zh" ? `角色声优已切换为「${roleLabel(role)}」` : `Role voice changed to "${roleLabel(role)}"`);
  }
});

document.getElementById("cast-list")?.addEventListener("click", (e) => {
  const rmBtn = e.target.closest("[data-remove-cast-role]");
  if (!rmBtn) return;
  const proj = getProject();
  if (proj.cast.length <= 1) return showToast(state.lang === "zh" ? "至少保留 1 个主声优" : "Keep at least 1 role");
  const rid = rmBtn.dataset.removeCastRole;
  const role = proj.cast.find(c => c.roleId === rid);
  proj.cast = proj.cast.filter(c => c.roleId !== rid);
  const fallbackId = proj.cast[0].roleId;
  proj.segments.forEach(s => { if (s.roleId === rid) s.roleId = fallbackId; });
  saveState();
  renderCastPanels();
  renderScript();
  showToast(state.lang === "zh" ? `已移除角色「${role ? roleLabel(role) : rid}」` : `Removed role "${role ? roleLabel(role) : rid}"`);
});

setInspectorOpen(Boolean(state.inspectorOpen), false);
setInspectorTab(state.inspectorTab || "cast");

const inspectorResizer = document.getElementById("inspector-resizer");
if (inspectorResizer && inspectorDrawer) {
  inspectorResizer.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    inspectorResizer.classList.add("is-resizing");
    const startX = e.clientX;
    const startW = inspectorDrawer.getBoundingClientRect().width || 320;
    const onMove = (ev) => {
      state.inspectorWidth = Math.round(Math.max(260, Math.min(520, startW + (startX - ev.clientX))));
      inspectorDrawer.style.width = `${state.inspectorWidth}px`;
    };
    const onUp = () => {
      inspectorResizer.classList.remove("is-resizing");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      saveState();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
}

document.getElementById("breeze-role-reftext")?.addEventListener("input", (e) => {
  const role = getProject().cast.find(c => c.roleId === e.target.dataset.roleId);
  if (role) { role.refText = e.target.value; saveState(); }
  autoResizeTextarea(e.target, 168);
});

function drawEqCurve() {
  const canvas = document.getElementById("eq-curve");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 260;
  const h = 96;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  [0.2, 0.5, 0.8].forEach(p => { ctx.moveTo(w * p, 6); ctx.lineTo(w * p, h - 18); });
  ctx.stroke();

  const pts = [];
  for (let x = 0; x <= w; x += 4) {
    const n = x / w;
    let db = 0;
    if (state.fx.hpfOn && n < 0.2) db -= (0.2 - n) * 28;
    if (state.fx.eqOn) db += state.fx.eqLow * Math.exp(-Math.pow((n - 0.25) * 4, 2)) + state.fx.eqHigh * Math.exp(-Math.pow((n - 0.85) * 4, 2));
    if (state.fx.deessOn) db -= (state.fx.deessAmt / 25) * Math.exp(-Math.pow((n - 0.72) * 8, 2));
    pts.push([x, Math.max(8, Math.min(h - 20, h / 2 - db * 3.6))]);
  }

  const grad = ctx.createLinearGradient(0, 0, 0, h - 16);
  grad.addColorStop(0, "rgba(229, 154, 43, 0.22)");
  grad.addColorStop(1, "rgba(229, 154, 43, 0.0)");
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.lineTo(w, h - 16);
  ctx.lineTo(0, h - 16);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = "#e59a2b";
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();

  ctx.fillStyle = "#646b7a";
  ctx.font = "10px 'JetBrains Mono', monospace";
  [["80Hz", 4], ["500Hz", w * 0.28], ["2kHz", w * 0.56], ["12kHz", w - 34]].forEach(([lbl, x]) => {
    ctx.fillText(lbl, x, h - 4);
  });
}

function updateFfmpegPreview() {
  const parts = [];
  if (state.fx.hpfOn) parts.push(`highpass=f=${state.fx.hpfFreq}`);
  if (state.fx.deessOn) parts.push(`deesser=i=${(state.fx.deessAmt / 100).toFixed(2)}:m=0.5:f=0.5:s=o`);
  if (state.fx.eqOn) {
    parts.push(`equalizer=f=120:t=q:w=1.0:g=${state.fx.eqLow}`);
    parts.push(`equalizer=f=10000:t=q:w=1.2:g=${state.fx.eqHigh}`);
  }
  if (state.fx.levelOn) parts.push(`loudnorm=I=${state.fx.lufs}:TP=-1.5:LRA=11`);
  const el = document.getElementById("ffmpeg-preview");
  if (el) el.textContent = parts.length ? `-af "${parts.join(",")}"` : "(Bypass)";
}

function syncFxUI() {
  const p = document.getElementById("mastering-preset");
  if (p) {
    const prev = p.value || "narrative";
    p.innerHTML = state.lang === "zh"
      ? `<option value="narrative">纪录片旁白</option><option value="trailer">电影预告</option><option value="broadcast">新闻播报</option><option value="raw">关闭润色</option>`
      : `<option value="narrative">Studio Narrative</option><option value="trailer">Cinematic Trailer</option><option value="broadcast">Crisp Broadcast</option><option value="raw">Raw Bypass</option>`;
    p.value = prev;
  }
  const lufs = document.getElementById("fx-lufs");
  if (lufs && !lufs.options.length) {
    lufs.innerHTML = `<option value="-14">-14 LUFS</option><option value="-16">-16 LUFS</option><option value="-23">-23 LUFS</option>`;
  }
  document.getElementById("fx-hpf-on").checked = Boolean(state.fx.hpfOn);
  document.getElementById("fx-deess-on").checked = Boolean(state.fx.deessOn);
  document.getElementById("fx-level-on").checked = Boolean(state.fx.levelOn);
  document.getElementById("fx-eq-on").checked = Boolean(state.fx.eqOn);
  document.getElementById("fx-hpf-freq").value = state.fx.hpfFreq;
  document.getElementById("val-hpf").textContent = `${state.fx.hpfFreq} Hz`;
  document.getElementById("fx-fadein").value = state.fx.fadeInMs;
  document.getElementById("val-fadein").textContent = `${state.fx.fadeInMs} ms`;
  document.getElementById("fx-deess-amt").value = state.fx.deessAmt;
  document.getElementById("val-deess").textContent = `${state.fx.deessAmt}%`;
  document.getElementById("fx-eq-low").value = state.fx.eqLow;
  document.getElementById("val-low").textContent = `${state.fx.eqLow >= 0 ? "+" : ""}${state.fx.eqLow} dB`;
  document.getElementById("fx-eq-high").value = state.fx.eqHigh;
  document.getElementById("val-high").textContent = `${state.fx.eqHigh >= 0 ? "+" : ""}${state.fx.eqHigh} dB`;
  ["fx-hpf-freq", "fx-fadein", "fx-deess-amt", "fx-eq-low", "fx-eq-high"].forEach(id => syncRangeFill(document.getElementById(id)));
  if (lufs) lufs.value = state.fx.lufs;
  drawEqCurve();
  updateFfmpegPreview();
}

["fx-hpf-on", "fx-deess-on", "fx-level-on", "fx-eq-on"].forEach(id => {
  document.getElementById(id)?.addEventListener("change", (e) => {
    const map = { "fx-hpf-on": "hpfOn", "fx-deess-on": "deessOn", "fx-level-on": "levelOn", "fx-eq-on": "eqOn" };
    state.fx[map[id]] = e.target.checked;
    saveState(); syncFxUI();
  });
});
["fx-hpf-freq", "fx-fadein", "fx-deess-amt", "fx-eq-low", "fx-eq-high"].forEach(id => {
  document.getElementById(id)?.addEventListener("input", (e) => {
    const map = { "fx-hpf-freq": "hpfFreq", "fx-fadein": "fadeInMs", "fx-deess-amt": "deessAmt", "fx-eq-low": "eqLow", "fx-eq-high": "eqHigh" };
    state.fx[map[id]] = Number(e.target.value);
    saveState(); syncFxUI();
  });
});
document.getElementById("mastering-preset")?.addEventListener("change", (e) => {
  const presets = {
    narrative: { hpfOn: true, hpfFreq: 85, fadeInMs: 40, deessOn: true, deessAmt: 25, levelOn: true, eqOn: false, eqLow: 1.5, eqHigh: -1.0, lufs: "-16" },
    trailer: { hpfOn: true, hpfFreq: 65, fadeInMs: 25, deessOn: true, deessAmt: 20, levelOn: true, eqOn: true, eqLow: 3.5, eqHigh: 1.0, lufs: "-14" },
    broadcast: { hpfOn: true, hpfFreq: 100, fadeInMs: 30, deessOn: true, deessAmt: 35, levelOn: true, eqOn: true, eqLow: 0.5, eqHigh: 1.5, lufs: "-16" },
    raw: { hpfOn: false, hpfFreq: 85, fadeInMs: 0, deessOn: false, deessAmt: 0, levelOn: false, eqOn: false, eqLow: 0, eqHigh: 0, lufs: "-14" }
  };
  const next = presets[e.target.value];
  if (next) {
    state.fx = { ...state.fx, ...next };
    saveState(); syncFxUI();
    showToast(state.lang === "zh" ? `已应用母带预设：${e.target.options[e.target.selectedIndex]?.text}` : `Preset applied: ${e.target.options[e.target.selectedIndex]?.text}`);
  }
});
document.getElementById("fx-lufs")?.addEventListener("change", (e) => { state.fx.lufs = e.target.value; saveState(); syncFxUI(); });
document.getElementById("btn-copy-ffmpeg")?.addEventListener("click", () => {
  navigator.clipboard?.writeText(document.getElementById("ffmpeg-preview").textContent);
  showToast(state.lang === "zh" ? "已复制 FFmpeg 命令" : "Copied FFmpeg filter chain");
});

/* ==========================================================================
   PAGE 3: VOICES (#panel-voices)
   ========================================================================== */
let voiceAuditionReqSeq = 0;

function cleanupDeletedVoiceReferences(vid) {
  let changed = false;
  if (state.quick.voiceId === vid) {
    const first = CASTING_POOL.find(v => isVoiceCompatible(v));
    state.quick.voiceId = first ? first.id : "__custom__";
    resetQuickRefState(first?.ref_audio || first?.audio || null, first?.ref_text || "");
    qsCloneSaveCtxKey = "";
    changed = true;
  }
  const fallback = CASTING_POOL[0];
  for (const p of (state.projects || [])) {
    for (const role of (p.cast || [])) {
      if (role.voiceId === vid && fallback) {
        applyVoiceToCastRole(role, fallback.id);
        changed = true;
      }
    }
  }
  return changed;
}

function renderVoicesPanel() {
  updateVoicesCountBadge();
  const grid = document.getElementById("voices-grid");
  if (!grid) return;
  const { local, cloudCustom, cloudPrebuilt } = getAllVoicePool();
  const mine = [...(state.localBreezeVoices || []), ...cloudCustom];
  const builtin = [...CASTING_POOL, ...cloudPrebuilt];
  const tab = state.voicesTab || "builtin";
  const compatOnly = Boolean(state.voicesCompatOnly);
  const q = (state.cloudVoices.search || "").trim().toLowerCase();
  const onBreeze = isBreezeModel();

  document.querySelectorAll("[data-voices-tab]").forEach(b => {
    b.setAttribute("aria-pressed", String(b.dataset.voicesTab === tab));
  });
  const compatCb = document.getElementById("voices-compat-only");
  if (compatCb) compatCb.checked = compatOnly;
  const audIn = document.getElementById("voices-audition-text");
  const hasCustomAud = Boolean((state.voicesAuditionText || "").trim());
  if (audIn && audIn.value !== (state.voicesAuditionText || "") && document.activeElement !== audIn) {
    audIn.value = state.voicesAuditionText || "";
  }
  document.getElementById("btn-voices-audition-clear")?.classList.toggle("hidden", !hasCustomAud);
  document.getElementById("voices-audition-active-badge")?.classList.toggle("hidden", !hasCustomAud);
  document.getElementById("voices-audition-bar")?.classList.toggle("is-custom", hasCustomAud);
  document.getElementById("btn-open-replicate")?.classList.toggle("hidden", onBreeze);
  document.getElementById("btn-refresh-cloud-voices")?.classList.toggle("hidden", onBreeze);

  const source = tab === "mine" ? mine : builtin;
  const list = source.filter(v => {
    if (compatOnly && !isVoiceCompatible(v)) return false;
    if (state.voicesLang !== "all" && v.lang !== state.voicesLang) return false;
    if (state.voicesGender !== "all" && v.gender !== state.voicesGender) return false;
    if (q && !`${v.id} ${v.nameZh} ${v.nameEn} ${v.descZh} ${v.descEn}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const resCount = document.getElementById("voices-result-count");
  if (resCount) resCount.textContent = `${list.length} / ${source.length}`;

  if (list.length === 0) {
    const emptyMsg = (tab === "mine" && !q && state.voicesLang === "all" && state.voicesGender === "all")
      ? (state.lang === "zh" ? "还没有自定义声优，可在「配音台」克隆或造音后保存为我的声优。" : "No custom voices yet — clone or design a voice in Voice Studio and save it here.")
      : (state.lang === "zh" ? "没有符合当前筛选条件的声优（可清空搜索词或取消勾选「仅当前引擎可用」）。" : "No voices match current filters.");
    grid.innerHTML = `<div class="info-strip" style="grid-column:1/-1;">${escapeHtml(emptyMsg)}</div>`;
    return;
  }

  grid.innerHTML = list.map(v => {
    const isPlaying = isIdPlaying(`cast:${v.id}`);
    const name = state.lang === "zh" ? v.nameZh : v.nameEn;
    const isRecipe = v.id.startsWith("recipe_");
    const sc = getVoiceScope(v);
    const tagCls = sc.scope === "shared" ? "is-shared" : (sc.scope === "breeze_only" ? "is-local" : "is-cloud");
    const genderLabel = v.gender === "female"
      ? (state.lang === "zh" ? "女声" : "Female")
      : (v.gender === "male" ? (state.lang === "zh" ? "男声" : "Male") : (state.lang === "zh" ? "中性" : "Neutral"));
    const cachedPrev = getCachedVoicePreview(v);
    const durVal = cachedPrev?.duration || Number(v.dur || 0);
    const durStr = durVal > 0 ? ` · ${durVal.toFixed(1)}s` : (isRecipe ? (state.lang === "zh" ? " · 按需生成试听" : " · On-demand preview") : "");
    const canDelete = (v.isCloud && v.id.startsWith("voice_")) || Boolean(v.isLocalBreeze);
    const canRename = Boolean(v.isLocalBreeze);
    const isEditing = editingVoiceId === v.id;
    return `
      <div class="casting-card ${isPlaying ? "is-playing" : ""}" data-voice-id="${escapeHtml(v.id)}">
        <div class="casting-card-top">
          <div class="casting-ident">
            <div class="voice-monogram">${escapeHtml(v.num || "V")}</div>
            <div style="min-width:0;flex:1;">
              ${isEditing ? `
                <div class="voice-rename-row">
                  <input type="text" class="voice-rename-input" data-cast-rename-input="${escapeHtml(v.id)}" value="${escapeHtml(name)}" />
                  <button type="button" class="mini-btn mini-btn-xs" data-cast-rename-save="${escapeHtml(v.id)}" aria-label="Save">${ICONS.check}</button>
                  <button type="button" class="mini-btn mini-btn-xs" data-cast-rename-cancel aria-label="Cancel">${ICONS.x}</button>
                </div>
              ` : `<div class="voice-name">${escapeHtml(name)}</div>`}
              <div class="voice-engine-tag ${tagCls}">${escapeHtml(sc.label)}</div>
            </div>
          </div>
          <div class="mini-wave" aria-hidden="true">
            <span style="height:6px"></span><span style="height:12px"></span><span style="height:16px"></span><span style="height:9px"></span><span style="height:14px"></span><span style="height:7px"></span>
          </div>
        </div>
        <p class="cast-desc">${escapeHtml(state.lang === "zh" ? v.descZh : v.descEn)}</p>
        <div class="mono-meta">${escapeHtml(v.lang)} · ${escapeHtml(genderLabel)}${escapeHtml(durStr)}</div>
        <div class="casting-actions">
          <button type="button" class="btn ${isPlaying ? "btn-primary" : ""}" data-cast-play="${escapeHtml(v.id)}">${isPlaying ? ICONS.stop : ICONS.play}<span>${isPlaying ? t("btnStop") : t("btnAudition")}</span></button>
          <div class="casting-actions-right">
            <button type="button" class="mini-btn" data-cast-use="${escapeHtml(v.id)}">${escapeHtml(t("btnUseInQuick"))}</button>
            <button type="button" class="mini-btn" data-cast-add-project="${escapeHtml(v.id)}">${escapeHtml(t("btnAddToProject"))}</button>
            ${canRename ? `<button type="button" class="mini-btn" data-cast-rename="${escapeHtml(v.id)}" aria-label="Rename">${ICONS.pencil}</button>` : ""}
            <button type="button" class="mini-btn" data-open-remix="${escapeHtml(v.id)}">${escapeHtml(t("btnRemixShort"))}</button>
            ${canDelete ? `<button type="button" class="mini-btn btn-danger" data-cast-delete="${escapeHtml(v.id)}" aria-label="Delete">${ICONS.trash}</button>` : ""}
          </div>
        </div>
      </div>
    `;
  }).join("");
}

document.querySelectorAll("[data-voices-tab]").forEach(btn => {
  btn.addEventListener("click", () => {
    state.voicesTab = btn.dataset.voicesTab;
    saveState();
    renderVoicesPanel();
  });
});
document.getElementById("voices-compat-only")?.addEventListener("change", (e) => { state.voicesCompatOnly = e.target.checked; saveState(); renderVoicesPanel(); });
document.getElementById("voices-search")?.addEventListener("input", (e) => { state.cloudVoices.search = e.target.value; renderVoicesPanel(); });
document.getElementById("voices-lang-filter")?.addEventListener("change", (e) => { state.voicesLang = e.target.value; renderVoicesPanel(); });
document.getElementById("voices-gender-filter")?.addEventListener("change", (e) => { state.voicesGender = e.target.value; renderVoicesPanel(); });
document.getElementById("voices-audition-text")?.addEventListener("input", (e) => {
  state.voicesAuditionText = e.target.value;
  const has = Boolean(e.target.value.trim());
  document.getElementById("btn-voices-audition-clear")?.classList.toggle("hidden", !has);
  document.getElementById("voices-audition-active-badge")?.classList.toggle("hidden", !has);
  document.getElementById("voices-audition-bar")?.classList.toggle("is-custom", has);
});
document.getElementById("btn-voices-audition-clear")?.addEventListener("click", () => {
  state.voicesAuditionText = "";
  const inp = document.getElementById("voices-audition-text");
  if (inp) { inp.value = ""; inp.focus(); }
  document.getElementById("btn-voices-audition-clear")?.classList.add("hidden");
  document.getElementById("voices-audition-active-badge")?.classList.add("hidden");
  document.getElementById("voices-audition-bar")?.classList.remove("is-custom");
});
document.getElementById("btn-refresh-cloud-voices")?.addEventListener("click", () => loadCloudVoices(true));
document.getElementById("btn-open-replicate")?.addEventListener("click", () => openReplicateDialog());

function commitVoiceRename(vid, rawName) {
  const next = String(rawName || "").trim();
  if (!next) return showToast(state.lang === "zh" ? "请输入声优名称" : "Enter a voice name");
  const v = (state.localBreezeVoices || []).find(x => x.id === vid);
  if (!v) return;
  v.nameZh = next;
  v.nameEn = next;
  editingVoiceId = null;
  qsCloneSaveCtxKey = "";
  saveState();
  renderVoicesPanel();
  renderQuickStudio();
  showToast(state.lang === "zh" ? `✓ 已重命名为「${next}」` : `✓ Renamed to "${next}"`);
}

document.getElementById("voices-grid")?.addEventListener("keydown", (e) => {
  if (!e.target.matches("[data-cast-rename-input]")) return;
  if (e.key === "Enter") { e.preventDefault(); commitVoiceRename(e.target.dataset.castRenameInput, e.target.value); }
  else if (e.key === "Escape") { editingVoiceId = null; renderVoicesPanel(); }
});

document.getElementById("voices-grid")?.addEventListener("click", async (e) => {
  const renameBtn = e.target.closest("[data-cast-rename]");
  if (renameBtn) {
    editingVoiceId = renameBtn.dataset.castRename;
    renderVoicesPanel();
    const inp = document.querySelector(`[data-cast-rename-input="${cssEsc(editingVoiceId)}"]`);
    if (inp) { inp.focus(); inp.select(); }
    return;
  }
  const renameSaveBtn = e.target.closest("[data-cast-rename-save]");
  if (renameSaveBtn) {
    const vid = renameSaveBtn.dataset.castRenameSave;
    const inp = document.querySelector(`[data-cast-rename-input="${cssEsc(vid)}"]`);
    commitVoiceRename(vid, inp?.value || "");
    return;
  }
  if (e.target.closest("[data-cast-rename-cancel]")) {
    editingVoiceId = null;
    renderVoicesPanel();
    return;
  }

  const playBtn = e.target.closest("[data-cast-play]");
  if (playBtn && !isDisabled(playBtn)) {
    const v = findVoiceItemById(playBtn.dataset.castPlay);
    if (!v) return;
    const playId = `cast:${v.id}`;
    if (isIdPlaying(playId)) { stopGlobalAudio(); return; }
    const title = state.lang === "zh" ? v.nameZh : v.nameEn;
    const customText = (document.getElementById("voices-audition-text")?.value || state.voicesAuditionText || "").trim();

    if (customText) {
      const sc = getVoiceScope(v);
      if (!sc.compatible) {
        return showToast(state.lang === "zh"
          ? `「${title}」为 ${sc.label} 音色，请先切换为 ${sc.requiredLabel} 引擎`
          : `"${title}" requires ${sc.requiredLabel} engine`);
      }
      const grp = isBreezeModel() ? "breeze" : "gemini";
      const customKey = `${grp}:${v.id}:txt:${customText}`;
      const hit = voicePreviewCache.get(customKey);
      if (hit?.url) {
        playGlobalAudio({ url: hit.url, id: playId, title: `${title}`, meta: `${hit.duration.toFixed(1)}s · ${formatEngineLabel(state.model)}` });
        return;
      }
      const mySeq = ++voiceAuditionReqSeq;
      const sp = playBtn.querySelector("span") || playBtn;
      setDisabled(playBtn, true);
      sp.textContent = state.lang === "zh" ? "合成试听…" : "Synthesizing…";
      try {
        let outUrl = "";
        let outDur = 0;
        if (isBreezeModel()) {
          const refAudio = v.ref_audio || v.audio || null;
          const res = await apiPost("/api/tts/synthesize", {
            model: "breeze-tts-2", voice_id: v.id, text: customText, style: "",
            voice_persona: v.persona || v.descEn || v.descZh || "", ref_audio: refAudio,
            ref_text: v.ref_text || "", language: isTextChinese(customText) ? "zh-CN" : "en-US",
            guidance_scale: refAudio ? 1.0 : 4.0
          });
          outUrl = res.audio_url;
          outDur = Number(res.duration || 0);
        } else {
          if (!state.backend.has_gemini_key) throw new Error(state.lang === "zh" ? "未设置 GEMINI_API_KEY" : "GEMINI_API_KEY not set");
          if (v.id.startsWith("recipe_")) {
            const res = await materializeRecipeForGemini(v, customText);
            outUrl = res.preview_url || "";
            outDur = Number(res.duration || 0);
          } else {
            const qLang = isTextChinese(customText) ? "zh-CN" : (v.lang || "en-US");
            const resp = await fetch(`/api/voices/cloud/${encodeURIComponent(v.id)}/preview?lang=${encodeURIComponent(qLang)}&text=${encodeURIComponent(customText)}`);
            const data = await safeJson(resp);
            if (!resp.ok || !data.audio_url) throw new Error(data.detail || `HTTP ${resp.status}`);
            outUrl = data.audio_url;
            outDur = Number(data.duration || 0);
          }
        }
        if (!outUrl) throw new Error(state.lang === "zh" ? "未返回试听音频" : "No audio returned");
        voicePreviewCache.set(customKey, { url: outUrl, duration: outDur });
        if (mySeq === voiceAuditionReqSeq) {
          playGlobalAudio({ url: outUrl, id: playId, title, meta: `${outDur.toFixed(1)}s · ${formatEngineLabel(state.model)}` });
        }
      } catch (err) {
        showToast(state.lang === "zh" ? `试听失败: ${err.message}` : `Audition failed: ${err.message}`);
      } finally {
        setDisabled(playBtn, false);
        sp.textContent = t("btnAudition");
        syncPlaybackStatesUI();
      }
      return;
    }

    const cachedPrev = getCachedVoicePreview(v);
    if (cachedPrev?.url) {
      playGlobalAudio({ url: cachedPrev.url, id: playId, title, meta: v.lang });
      return;
    }

    const mySeq = ++voiceAuditionReqSeq;
    const sp = playBtn.querySelector("span") || playBtn;
    setDisabled(playBtn, true);
    sp.textContent = state.lang === "zh" ? "加载试听…" : "Loading…";
    try {
      let outUrl = "";
      let outDur = 0;
      if (v.id.startsWith("recipe_")) {
        const sampleLine = (v.lang || "zh-CN").toLowerCase().startsWith("zh")
          ? "有些故事，不需要大声宣讲，时间会替它说话。"
          : "Every great story begins with a voice that feels unmistakably real.";
        if (isBreezeModel()) {
          const res = await apiPost("/api/voices/design", {
            display_name: v.nameZh || v.id, language_code: v.lang || "zh-CN", gender: v.gender || "female",
            persona: v.persona || v.descEn || v.descZh, sample_text: sampleLine, model: "breeze-tts-2",
            auto_translate_persona: false, llm_config: state.llm
          });
          outUrl = res.preview_url || "";
          outDur = Number(res.duration || 0);
          if (outUrl) voicePreviewCache.set(`breeze:${v.id}`, { url: outUrl, duration: outDur });
        } else {
          if (!state.backend.has_gemini_key) throw new Error(state.lang === "zh" ? "未设置 GEMINI_API_KEY" : "GEMINI_API_KEY not set");
          const res = await materializeRecipeForGemini(v, sampleLine);
          outUrl = res.preview_url || "";
          outDur = Number(res.duration || 0);
        }
      } else if (v.isCloud) {
        if (!state.backend.has_gemini_key) throw new Error(state.lang === "zh" ? "未设置 GEMINI_API_KEY" : "GEMINI_API_KEY not set");
        const resp = await fetch(`/api/voices/cloud/${encodeURIComponent(v.id)}/preview?lang=${encodeURIComponent(v.lang)}`);
        const data = await safeJson(resp);
        if (!resp.ok || !data.audio_url) throw new Error(data.detail || `HTTP ${resp.status}`);
        outUrl = data.audio_url;
        outDur = Number(data.duration || 0);
        voicePreviewCache.set(`any:${v.id}`, { url: outUrl, duration: outDur });
      } else {
        throw new Error(state.lang === "zh" ? "该声优暂无可用试听音源" : "No preview audio available");
      }
      if (!outUrl) throw new Error(state.lang === "zh" ? "未返回试听音频" : "No preview returned");
      if (mySeq === voiceAuditionReqSeq) {
        playGlobalAudio({ url: outUrl, id: playId, title, meta: `${outDur ? `${outDur.toFixed(1)}s · ` : ""}${v.lang}` });
      }
    } catch (err) {
      showToast(state.lang === "zh" ? `试听失败: ${err.message}` : `Audition failed: ${err.message}`);
    } finally {
      setDisabled(playBtn, false);
      sp.textContent = t("btnAudition");
      syncPlaybackStatesUI();
    }
    return;
  }

  const addProjBtn = e.target.closest("[data-cast-add-project]");
  if (addProjBtn) {
    const v = findVoiceItemById(addProjBtn.dataset.castAddProject);
    if (!v) return;
    if ((v.isLocalBreeze || v.isLocalPreset) && !isBreezeModel()) {
      setActiveEngine("breeze-tts-2");
    } else if (v.isCloud && isBreezeModel()) {
      if (!state.backend.has_gemini_key) return showToast(state.lang === "zh" ? "该云端声优需要配置 GEMINI_API_KEY" : "Set GEMINI_API_KEY first");
      setActiveEngine("gemini-3.8-flash-tts");
    }
    const proj = getProject();
    let role = proj.cast.find(c => c.voiceId === v.id);
    if (!role) {
      role = {
        roleId: `role_${Date.now()}`, roleNameZh: v.nameZh || v.id, roleNameEn: v.nameEn || v.id,
        voiceId: v.id, gender: v.gender || "male", color: ROLE_COLORS[proj.cast.length % ROLE_COLORS.length],
        lang: v.lang || proj.lang, descZh: v.descZh || "", descEn: v.descEn || "", persona: v.persona || "",
        previewAudio: getCachedVoicePreview(v)?.url || null, refAudio: v.ref_audio || v.audio || null, refText: v.ref_text || ""
      };
      proj.cast.push(role);
    }
    saveState();
    selectTab(document.getElementById("tab-studio"));
    setStudioMode("longform");
    showToast(state.lang === "zh" ? `✓ 已将「${v.nameZh}」加入当前剧本` : `✓ Added "${v.nameEn}" to script cast`);
    return;
  }

  const useBtn = e.target.closest("[data-cast-use]");
  if (useBtn) {
    const v = findVoiceItemById(useBtn.dataset.castUse);
    if (!v) return;
    if ((v.isLocalBreeze || v.isLocalPreset) && !isBreezeModel()) {
      setActiveEngine("breeze-tts-2");
    } else if (v.isCloud && isBreezeModel()) {
      if (!state.backend.has_gemini_key) return showToast(state.lang === "zh" ? "该云端声优需要配置 GEMINI_API_KEY" : "Set GEMINI_API_KEY first");
      setActiveEngine("gemini-3.8-flash-tts");
    }
    state.quick.mode = "preset";
    state.quick.voiceId = v.id;
    resetQuickRefState(v.ref_audio || v.audio || null, v.ref_text || "");
    selectTab(document.getElementById("tab-studio"));
    setStudioMode("quick");
    showToast(state.lang === "zh" ? `✓ 已选用「${v.nameZh}」` : `✓ Selected "${v.nameEn}"`);
    return;
  }

  const delBtn = e.target.closest("[data-cast-delete]");
  if (delBtn && !isDisabled(delBtn)) {
    const vid = delBtn.dataset.castDelete;
    const target = findVoiceItemById(vid);
    const label = target ? (state.lang === "zh" ? target.nameZh : target.nameEn) : vid;
    const ok = await confirmDialog({
      title: state.lang === "zh" ? "删除声优" : "Delete Voice",
      message: state.lang === "zh" ? `确定删除声优「${label}」？` : `Delete voice "${label}"?`
    });
    if (!ok) return;
    if ((state.localBreezeVoices || []).some(x => x.id === vid)) {
      state.localBreezeVoices = state.localBreezeVoices.filter(x => x.id !== vid);
      cleanupDeletedVoiceReferences(vid);
      saveState();
      renderVoicesPanel();
      renderQuickStudio();
      renderCastPanels();
      showToast(state.lang === "zh" ? "✓ 已删除本地声优" : "✓ Deleted local voice");
    } else {
      setDisabled(delBtn, true);
      try {
        const res = await fetch(`/api/voices/cloud/${encodeURIComponent(vid)}`, { method: "DELETE" });
        const data = await safeJson(res);
        if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
        state.cloudVoices.custom = state.cloudVoices.custom.filter(x => x.id !== vid);
        cleanupDeletedVoiceReferences(vid);
        saveState();
        renderVoicesPanel();
        renderQuickStudio();
        renderCastPanels();
        renderAdr();
        showToast(state.lang === "zh" ? "✓ 已删除云端声优" : "✓ Deleted cloud voice");
      } catch (err) {
        setDisabled(delBtn, false);
        showToast(state.lang === "zh" ? `删除失败: ${err.message}` : `Delete failed: ${err.message}`);
      }
    }
  }
});

/* ==========================================================================
   PAGE 4: SPEECH PATCH / ADR (#panel-adr)
   ========================================================================== */
let adrRecorder = null;
let adrImporting = false;

function isAdrSegDirty(seg) {
  const cur = String(seg?.text || "").trim();
  const base = String(seg?.patched_text ?? seg?.orig_text ?? "").trim();
  return Boolean(cur && cur !== base);
}

function getAdrActiveAudioUrl() {
  const hasPatched = Boolean(state.adr.currentUrl && state.adr.currentUrl !== state.adr.origUrl);
  return (state.adr.abMode === "patched" && hasPatched) ? state.adr.currentUrl : state.adr.origUrl;
}

function updateAdrCardState(idx) {
  const card = document.querySelector(`.adr-line-card[data-adr-card="${idx}"]`);
  const seg = state.adr.segments[idx];
  if (!card || !seg) return;
  const dirty = isAdrSegDirty(seg);
  card.classList.toggle("is-dirty", dirty);
  card.classList.toggle("is-patched", Boolean(seg.patched) && !dirty);
  const badge = card.querySelector("[data-adr-badge]");
  if (badge) {
    if (dirty) {
      badge.className = "adr-line-badge is-dirty";
      badge.textContent = state.lang === "zh" ? "已改字 · 待补录" : "Edited";
      badge.classList.remove("hidden");
    } else if (seg.patched) {
      badge.className = "adr-line-badge is-patched";
      badge.textContent = state.lang === "zh" ? "已补录" : "Patched";
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }
  const patchBtn = card.querySelector(`[data-adr-patch="${idx}"]`);
  if (patchBtn && !isDisabled(patchBtn)) patchBtn.classList.toggle("btn-primary", dirty);
  card.querySelector(`[data-adr-revert="${idx}"]`)?.classList.toggle("hidden", !dirty);
  card.querySelector(`[data-adr-diff="${idx}"]`)?.classList.toggle("hidden", !dirty);
}

function renderAdr() {
  const hasAudio = Boolean(state.adr.origUrl && state.adr.segments.length);
  const hasPatched = Boolean(state.adr.currentUrl && state.adr.currentUrl !== state.adr.origUrl);
  const patchedCount = (state.adr.segments || []).filter(s => s.patched).length;
  const usingBreeze = isBreezeModel();

  const langSel = document.getElementById("adr-lang-select");
  if (langSel && state.adrLanguage) langSel.value = state.adrLanguage;

  document.getElementById("adr-empty-stage")?.classList.toggle("hidden", hasAudio);
  document.getElementById("adr-editor-stage")?.classList.toggle("hidden", !hasAudio);
  syncTopbarContext();

  const headerMeta = document.getElementById("adr-header-meta");
  if (headerMeta) {
    headerMeta.classList.toggle("hidden", !hasAudio);
    headerMeta.textContent = hasAudio
      ? (state.lang === "zh" ? `${state.adr.segments.length} 句 · ${formatTime(state.adr.duration)}` : `${state.adr.segments.length} lines · ${formatTime(state.adr.duration)}`)
      : "";
  }

  const readout = document.getElementById("adr-engine-readout");
  if (readout) {
    readout.textContent = usingBreeze
      ? (state.lang === "zh" ? "补录引擎：本地 Breeze-TTS-2（免声优 · 自动从本录音提取原声）" : "Patch Engine: Local Breeze-TTS-2 (Auto zero-shot clone)")
      : (state.lang === "zh" ? `补录引擎：云端 ${formatEngineLabel(state.model)}（请选用下方 Gemini 声优）` : `Patch Engine: ${formatEngineLabel(state.model)} (Select Gemini voice below)`);
  }
  const optDrawer = document.getElementById("adr-options-drawer");
  if (optDrawer && !usingBreeze && hasAudio) optDrawer.setAttribute("open", "");
  document.getElementById("adr-voice-wrap")?.classList.toggle("hidden", usingBreeze);

  const voiceSel = document.getElementById("adr-voice-select");
  if (voiceSel) {
    const prev = voiceSel.value;
    const { local, cloudCustom, cloudPrebuilt } = getAllVoicePool();
    const geminiVoices = [...local, ...cloudCustom, ...cloudPrebuilt].filter(v => !v.isLocalBreeze && !v.isLocalPreset && !v.id.startsWith("recipe_"));
    voiceSel.innerHTML = geminiVoices.length
      ? geminiVoices.map(v => `<option value="${escapeHtml(v.id)}">${escapeHtml(state.lang === "zh" ? v.nameZh : v.nameEn)}</option>`).join("")
      : `<option value="">${escapeHtml(state.lang === "zh" ? "暂无可用云端声优（请先配置 Gemini Key）" : "No Gemini voices loaded")}</option>`;
    if (prev && Array.from(voiceSel.options).some(o => o.value === prev)) voiceSel.value = prev;
  }

  setDisabled(document.getElementById("btn-adr-play"), !hasAudio);
  setDisabled(document.getElementById("btn-adr-denoise"), !hasAudio);
  setDisabled(document.getElementById("btn-adr-download"), !hasAudio);

  const abOrig = document.getElementById("btn-adr-ab-orig");
  const abPatched = document.getElementById("btn-adr-ab-patched");
  if (abOrig) abOrig.setAttribute("aria-pressed", String(state.adr.abMode !== "patched" || !hasPatched));
  if (abPatched) {
    abPatched.setAttribute("aria-pressed", String(state.adr.abMode === "patched" && hasPatched));
    setDisabled(abPatched, !hasPatched);
  }

  const durLabel = document.getElementById("adr-dur-label");
  if (durLabel) {
    durLabel.textContent = hasAudio
      ? (state.lang === "zh" ? `共 ${state.adr.segments.length} 句 · 已修补 ${patchedCount} 句 · ${formatTime(state.adr.duration)}` : `${state.adr.segments.length} lines · ${patchedCount} patched · ${formatTime(state.adr.duration)}`)
      : "00:00";
  }

  const box = document.getElementById("adr-lines");
  if (!box) return;
  if (!hasAudio) { box.innerHTML = ""; return; }
  box.innerHTML = state.adr.segments.map((seg, idx) => {
    const dirty = isAdrSegDirty(seg);
    const segPlayId = `adr:seg:${idx}`;
    const isPlayingSeg = isIdPlaying(segPlayId);
    const baseText = seg.patched_text ?? seg.orig_text ?? "";
    return `
      <div class="adr-line-card ${dirty ? "is-dirty" : (seg.patched ? "is-patched" : "")} ${isPlayingSeg ? "is-playing" : ""}" data-adr-card="${idx}">
        <div class="seg-head">
          <div class="seg-head-group">
            <span class="seg-num">#${String(idx + 1).padStart(2, "0")}</span>
            <span class="mono-meta">${formatTime(seg.start)} → ${formatTime(seg.end)}</span>
            <span class="adr-line-badge ${dirty ? "is-dirty" : (seg.patched ? "is-patched" : "hidden")}" data-adr-badge>${dirty ? (state.lang === "zh" ? "已改字 · 待补录" : "Edited") : (seg.patched ? (state.lang === "zh" ? "已补录" : "Patched") : "")}</span>
          </div>
          <div class="seg-head-group">
            <button type="button" class="mini-btn ${isPlayingSeg ? "is-active" : ""}" data-adr-play-seg="${idx}">${isPlayingSeg ? ICONS.stop : ICONS.play}<span>${isPlayingSeg ? t("btnStop") : t("btnPlaySeg")}</span></button>
            <button type="button" class="mini-btn ${dirty ? "" : "hidden"}" data-adr-revert="${idx}">${escapeHtml(t("btnRevert"))}</button>
            <button type="button" class="mini-btn ${dirty ? "btn-primary" : ""}" data-adr-patch="${idx}">${ICONS.zap}<span>${escapeHtml(t("btnPatchSeg"))}</span></button>
          </div>
        </div>
        <textarea class="adr-input textarea-compact" data-adr-idx="${idx}" rows="2">${escapeHtml(seg.text)}</textarea>
        <div class="adr-orig-diff ${dirty ? "" : "hidden"}" data-adr-diff="${idx}">${state.lang === "zh" ? "原话：" : "Original: "}${escapeHtml(baseText)}</div>
      </div>
    `;
  }).join("");
  box.querySelectorAll("textarea.adr-input").forEach(el => autoResizeTextarea(el, 220));
}

document.getElementById("adr-lang-select")?.addEventListener("change", (e) => {
  state.adrLanguage = e.target.value;
  saveState();
});

async function importAdrAudio(fd) {
  if (adrImporting) return;
  adrImporting = true;
  ["btn-adr-import", "btn-adr-rec", "btn-adr-demo", "btn-adr-reimport"].forEach(id => setDisabled(document.getElementById(id), true));
  showToast(state.lang === "zh" ? "正在识别并按句切分录音…" : "Transcribing & segmenting audio…");
  try {
    const res = await fetch("/api/adr/import", { method: "POST", body: fd });
    const data = await safeJson(res);
    if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
    if (!data.segments || !data.segments.length) {
      throw new Error(state.lang === "zh" ? "未识别到清晰人声，请换一段包含说话声的录音" : "No speech detected in audio");
    }
    state.adr = {
      sessionId: data.session_id,
      origUrl: data.audio_url,
      currentUrl: data.audio_url,
      abMode: "orig",
      duration: data.duration,
      segments: data.segments
    };
    renderAdr();
    showToast(state.lang === "zh" ? `✓ 已切分为 ${state.adr.segments.length} 句` : `✓ Split into ${state.adr.segments.length} lines`);
  } catch (err) {
    showToast(state.lang === "zh" ? `导入失败: ${err.message}` : `Import failed: ${err.message}`);
  } finally {
    adrImporting = false;
    ["btn-adr-import", "btn-adr-rec", "btn-adr-demo", "btn-adr-reimport"].forEach(id => setDisabled(document.getElementById(id), false));
  }
}

function submitAdrFile(file) {
  if (!file || adrImporting) return;
  const lang = document.getElementById("adr-lang-select")?.value || state.adrLanguage || "zh-CN";
  const fd = new FormData();
  fd.append("file", file);
  fd.append("language", lang === "auto" ? "" : lang);
  fd.append("asr_engine", state.asrEngine);
  importAdrAudio(fd);
}

document.getElementById("btn-adr-import")?.addEventListener("click", () => { if (!adrImporting) document.getElementById("adr-file-input")?.click(); });
document.getElementById("btn-adr-reimport")?.addEventListener("click", () => { if (!adrImporting) document.getElementById("adr-file-input")?.click(); });
document.getElementById("adr-file-input")?.addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  submitAdrFile(f);
});

const adrDropCard = document.getElementById("adr-empty-stage");
if (adrDropCard) {
  adrDropCard.addEventListener("dragover", (e) => { e.preventDefault(); adrDropCard.classList.add("is-dragover"); });
  adrDropCard.addEventListener("dragleave", () => adrDropCard.classList.remove("is-dragover"));
  adrDropCard.addEventListener("drop", (e) => {
    e.preventDefault();
    adrDropCard.classList.remove("is-dragover");
    const f = e.dataTransfer?.files?.[0];
    if (f) submitAdrFile(f);
  });
}

document.getElementById("btn-adr-rec")?.addEventListener("click", async () => {
  const recBtn = document.getElementById("btn-adr-rec");
  if (isDisabled(recBtn)) return;
  const label = recBtn?.querySelector("span");
  if (adrRecorder && adrRecorder.state === "recording") {
    adrRecorder.stop();
    if (label) label.textContent = t("adrRecBtn");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mr = new MediaRecorder(stream);
    const chunks = [];
    adrRecorder = mr;
    recBtn?.classList.add("is-recording");
    if (label) label.textContent = state.lang === "zh" ? "停止并切句" : "Stop & Split";
    mr.ondataavailable = (ev) => { if (ev.data.size > 0) chunks.push(ev.data); };
    mr.onstop = () => {
      stream.getTracks().forEach(tr => tr.stop());
      recBtn?.classList.remove("is-recording");
      adrRecorder = null;
      if (label) label.textContent = t("adrRecBtn");
      if (chunks.length) {
        const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
        submitAdrFile(new File([blob], "adr_mic.webm", { type: blob.type }));
      }
    };
    mr.start();
    showToast(state.lang === "zh" ? "正在录音，说完后再次点击按钮自动切句…" : "Recording… click again to finish");
  } catch (err) {
    showToast(state.lang === "zh" ? `麦克风启动失败: ${err.message}` : `Mic error: ${err.message}`);
  }
});

document.getElementById("btn-adr-demo")?.addEventListener("click", () => {
  if (adrImporting) return;
  const fd = new FormData();
  fd.append("demo_path", "/demo_audio/takes/01_part1.wav");
  fd.append("language", "zh-CN");
  fd.append("asr_engine", state.asrEngine);
  importAdrAudio(fd);
});

document.getElementById("btn-adr-ab-orig")?.addEventListener("click", () => {
  if (!state.adr.origUrl) return;
  state.adr.abMode = "orig";
  renderAdr();
  playGlobalAudio({ url: state.adr.origUrl, id: "adr:orig", title: state.lang === "zh" ? "录音改词 · 原音" : "Speech Patch · Original", meta: formatTime(state.adr.duration) });
});

document.getElementById("btn-adr-ab-patched")?.addEventListener("click", () => {
  if (!state.adr.currentUrl || state.adr.currentUrl === state.adr.origUrl) return;
  state.adr.abMode = "patched";
  renderAdr();
  playGlobalAudio({ url: state.adr.currentUrl, id: "adr:patched", title: state.lang === "zh" ? "录音改词 · 修补成品" : "Speech Patch · Patched", meta: formatTime(state.adr.duration) });
});

document.getElementById("btn-adr-play")?.addEventListener("click", () => {
  const url = getAdrActiveAudioUrl();
  const isPatched = state.adr.abMode === "patched" && state.adr.currentUrl !== state.adr.origUrl;
  if (url) {
    playGlobalAudio({
      url,
      id: isPatched ? "adr:patched" : "adr:orig",
      title: isPatched ? (state.lang === "zh" ? "录音改词 · 修补成品" : "Speech Patch · Patched") : (state.lang === "zh" ? "录音改词 · 原音" : "Speech Patch · Original"),
      meta: formatTime(state.adr.duration)
    });
  }
});

document.getElementById("btn-adr-denoise")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (!state.adr.origUrl || isDisabled(btn)) return;
  const hasPatched = (state.adr.segments || []).some(s => s.patched);
  if (hasPatched) {
    const ok = await confirmDialog({
      title: t("adrDenoiseBtn"),
      message: state.lang === "zh" ? "对原录音降噪会重置已补录的音频（需要重新补录修改过的句子），是否继续？" : "Denoising the source audio will clear existing patched audio. Continue?"
    });
    if (!ok) return;
  }
  const sp = btn.querySelector("span");
  setDisabled(btn, true);
  if (sp) sp.textContent = state.lang === "zh" ? "降噪中…" : "Denoising…";
  try {
    const res = await apiPost("/api/audio/denoise", { audio_url: state.adr.origUrl, strength: "strong", re_transcribe: false });
    state.adr.origUrl = res.clean_audio;
    state.adr.currentUrl = res.clean_audio;
    state.adr.abMode = "orig";
    state.adr.segments.forEach(s => { s.patched = false; delete s.patched_text; });
    renderAdr();
    playGlobalAudio({ url: res.clean_audio, id: "adr:orig", title: state.lang === "zh" ? "录音改词 · 已降噪" : "Speech Patch · Denoised", meta: res.method });
    showToast(state.lang === "zh" ? `✓ 录音降噪完成（${res.method}）` : `✓ Denoised (${res.method})`);
  } catch (err) {
    showToast(state.lang === "zh" ? `降噪失败: ${err.message}` : `Denoise failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    if (sp) sp.textContent = t("adrDenoiseBtn");
  }
});

document.getElementById("btn-adr-download")?.addEventListener("click", () => {
  const url = state.adr.currentUrl || state.adr.origUrl;
  if (!url || isDisabled(document.getElementById("btn-adr-download"))) return;
  downloadAudioFile(url, "patched_recording.wav");
});

document.getElementById("adr-lines")?.addEventListener("input", (e) => {
  if (e.target.matches("[data-adr-idx]")) {
    const idx = Number(e.target.dataset.adrIdx);
    if (state.adr.segments[idx]) {
      state.adr.segments[idx].text = e.target.value;
      autoResizeTextarea(e.target, 220);
      updateAdrCardState(idx);
    }
  }
});

document.getElementById("adr-lines")?.addEventListener("click", async (e) => {
  const playBtn = e.target.closest("[data-adr-play-seg]");
  if (playBtn) {
    const idx = Number(playBtn.dataset.adrPlaySeg);
    const seg = state.adr.segments[idx];
    const url = getAdrActiveAudioUrl();
    if (seg && url) {
      playGlobalAudio({
        url, id: `adr:seg:${idx}`,
        title: `#${idx + 1} · ${seg.text.slice(0, 18)}`,
        meta: `${formatTime(seg.start)} → ${formatTime(seg.end)}`,
        startTime: Number(seg.start || 0),
        endTime: Number(seg.end || state.adr.duration)
      });
    }
    return;
  }

  const revBtn = e.target.closest("[data-adr-revert]");
  if (revBtn) {
    const idx = Number(revBtn.dataset.adrRevert);
    const seg = state.adr.segments[idx];
    if (seg) { seg.text = seg.patched_text ?? seg.orig_text ?? seg.text; renderAdr(); }
    return;
  }

  const btn = e.target.closest("[data-adr-patch]");
  if (!btn || isDisabled(btn)) return;
  const idx = Number(btn.dataset.adrPatch);
  const seg = state.adr.segments[idx];
  if (!seg) return;
  const engine = isBreezeModel() ? "breeze_local" : "gemini_api";
  const sp = btn.querySelector("span") || btn;
  setDisabled(btn, true);
  sp.textContent = state.lang === "zh" ? "补录拼接中…" : "Patching…";
  try {
    // Respect blank style (do NOT inject "calm, natural"!)
    const userStyle = (document.getElementById("adr-style")?.value || "").trim();
    const res = await apiPost("/api/adr/patch", {
      session_id: state.adr.sessionId,
      audio_url: state.adr.currentUrl || state.adr.origUrl,
      segments: state.adr.segments,
      target_index: idx,
      new_text: seg.text,
      engine,
      voice_id: document.getElementById("adr-voice-select")?.value || "",
      style: userStyle,
      model: state.model
    });
    surfaceServerWarnings(res);
    state.adr.currentUrl = res.stitched_url;
    state.adr.duration = res.duration;
    // Merge server timestamps while preserving concurrent edits on OTHER segments!
    const liveSegs = state.adr.segments;
    state.adr.segments = (res.segments || []).map((s, sIdx) => ({
      ...s,
      text: sIdx === idx ? s.text : (liveSegs[sIdx]?.text ?? s.text),
      patched_text: sIdx === idx ? s.text : (liveSegs[sIdx]?.patched_text ?? (s.patched ? s.text : undefined))
    }));
    state.adr.abMode = "patched";
    renderAdr();
    playGlobalAudio({
      url: res.stitched_url, id: "adr:patched",
      title: state.lang === "zh" ? `修补成品 · 已改第 ${idx + 1} 句` : `Patched · Line #${idx + 1}`,
      meta: formatTime(res.duration)
    });
    showToast(state.lang === "zh" ? `✓ 第 ${idx + 1} 句已补录并无缝拼接` : `✓ Patched line #${idx + 1}`);
  } catch (err) {
    showToast(state.lang === "zh" ? `补录失败: ${err.message}` : `Patch failed: ${err.message}`);
    setDisabled(btn, false);
    sp.textContent = t("btnPatchSeg");
  }
});

/* ==========================================================================
   PAGE 5: ENGINES & SETTINGS (#panel-settings)
   ========================================================================== */
let breezeInstallPollTimer = null;
let whisperPollTimer = null;
let sfxInstallPollTimer = null;

function isInstallActive(instState) {
  return instState === "running" || instState === "downloading";
}

async function refreshBreezeStatus() {
  if (!state.backend.ok) return;
  try {
    const res = await fetch("/api/local/breeze/status");
    if (res.ok) {
      state.backend.breeze = await safeJson(res);
      state.backend.breeze_ready = Boolean(state.backend.breeze.ready);
      updateEngineUI();
      renderSettingsPanel();
      renderOnboardingBar();
    }
  } catch { /* offline handled by checkBackend */ }
}

function startBreezeInstallPolling() {
  if (breezeInstallPollTimer) return;
  breezeInstallPollTimer = setInterval(async () => {
    await refreshBreezeStatus();
    const inst = state.backend?.breeze?.install;
    if (!inst || !isInstallActive(inst.state)) {
      clearInterval(breezeInstallPollTimer);
      breezeInstallPollTimer = null;
      if (inst?.state === "done" || state.backend?.breeze?.ready) {
        showToast(state.lang === "zh" ? "✓ Breeze-TTS-2 安装完成！" : "✓ Breeze-TTS-2 installed!");
      } else if (inst?.state === "error") {
        showToast(state.lang === "zh" ? `Breeze 安装失败: ${inst.message || "未知错误"}` : `Breeze install failed: ${inst.message || "Unknown error"}`, 5000);
      }
    }
  }, 1800);
}

function renderSettingsPanel() {
  const b = state.backend?.breeze;
  if (b) {
    const hwEl = document.getElementById("breeze-hw-badge");
    if (hwEl) hwEl.textContent = b.backend === "metal" ? "Apple Metal" : "CPU";
    const inst = b.install || {};
    const isInst = isInstallActive(inst.state);
    const runBadge = document.getElementById("breeze-run-badge");
    if (runBadge) {
      if (!b.ready) {
        runBadge.textContent = isInst ? `${inst.percent || 0}%` : (state.lang === "zh" ? "未安装" : "Not Installed");
        runBadge.className = "engine-badge-pill";
      } else if (!b.running) {
        runBadge.textContent = state.lang === "zh" ? "未加载 · 按需自动启动" : "Idle · On-Demand";
        runBadge.className = "engine-badge-pill";
      } else if (b.model_loaded) {
        const mem = b.memory_mb ? (b.memory_mb >= 1024 ? `${(b.memory_mb / 1024).toFixed(1)} GB` : `${b.memory_mb} MB`) : "Metal";
        runBadge.textContent = state.lang === "zh" ? `已加载 · ${mem}` : `Loaded · ${mem}`;
        runBadge.className = "engine-badge-pill is-emerald";
      } else {
        runBadge.textContent = state.lang === "zh" ? "待命（未载入权重）" : "Ready (Weights Unloaded)";
        runBadge.className = "engine-badge-pill is-sapphire";
      }
    }
    const startBtn = document.getElementById("btn-breeze-start");
    const unloadBtn = document.getElementById("btn-breeze-unload");
    const instBtn = document.getElementById("btn-breeze-install");
    if (startBtn) {
      setDisabled(startBtn, !b.ready || Boolean(b.running));
      const sp = startBtn.querySelector("span");
      if (sp) sp.textContent = b.running ? (state.lang === "zh" ? "服务运行中" : "Running") : t("btnBreezeStart");
    }
    if (unloadBtn) setDisabled(unloadBtn, !b.running);
    if (instBtn) {
      instBtn.classList.toggle("hidden", Boolean(b.ready));
      setDisabled(instBtn, isInst);
    }
    const binEl = document.getElementById("breeze-bin-status");
    const modEl = document.getElementById("breeze-model-status");
    if (binEl) { binEl.textContent = b.binary_ready ? (state.lang === "zh" ? "已就绪" : "Ready") : (state.lang === "zh" ? "未安装" : "Missing"); binEl.className = `meta-v ${b.binary_ready ? "is-ok" : "is-err"}`; }
    if (modEl) { modEl.textContent = b.model_ready ? `${state.lang === "zh" ? "已就绪" : "Ready"} (${b.model_size_gb} GB)` : (state.lang === "zh" ? "未下载" : "Missing"); modEl.className = `meta-v ${b.model_ready ? "is-ok" : "is-err"}`; }
    const devEl = document.getElementById("breeze-device-status");
    if (devEl) { devEl.textContent = b.device_name || "—"; devEl.title = devEl.textContent; }
    const portEl = document.getElementById("breeze-port-status");
    if (portEl) portEl.textContent = String(b.port || 17868);

    const progWrap = document.getElementById("breeze-install-progress");
    const progFill = document.getElementById("breeze-progress-fill");
    const progTxt = document.getElementById("breeze-progress-text");
    if (progWrap) progWrap.classList.toggle("hidden", !isInst);
    if (progFill) progFill.style.width = `${inst.percent || 0}%`;
    if (progTxt) progTxt.textContent = `${inst.percent || 0}% · ${inst.message || ""}`;
    if (isInst) startBreezeInstallPolling();
  }

  const keyBadge = document.getElementById("gemini-key-badge");
  if (keyBadge) keyBadge.textContent = state.backend.has_gemini_key ? "Cloud API · Ready" : (state.lang === "zh" ? "未设置 GEMINI_API_KEY" : "API Key Not Set");
  const keyHint = document.getElementById("cfg-gemini-key-hint");
  if (keyHint) keyHint.textContent = state.backend.has_gemini_key ? `${state.lang === "zh" ? "已生效" : "Active"} · ${state.backend.masked_gemini_key || "****"}` : (state.lang === "zh" ? "未设置" : "Not Set");
  const keyIn = document.getElementById("cfg-gemini-key");
  if (keyIn) keyIn.placeholder = state.backend.has_gemini_key ? `${state.lang === "zh" ? "已配置" : "Configured"} (${state.backend.masked_gemini_key || "****"})` : t("apiKeyPlaceholder");
  document.getElementById("btn-clear-gemini-key")?.classList.toggle("hidden", !state.backend.has_gemini_key);

  const srEl = document.getElementById("cfg-sr");
  if (srEl) srEl.value = String(state.sampleRate || 48000);
  const gapEl = document.getElementById("cfg-default-gap");
  if (gapEl) gapEl.value = String(getDefaultGapSec());
  const asrEl = document.getElementById("cfg-asr-engine");
  if (asrEl) asrEl.value = state.asrEngine || "auto";
  const llmP = document.getElementById("cfg-llm-provider");
  if (llmP) llmP.value = state.llm?.provider || "gemini";
  const llmM = document.getElementById("cfg-llm-model");
  if (llmM) llmM.value = state.llm?.model || "gemini-4-hydrogen";
  const llmU = document.getElementById("cfg-llm-url");
  if (llmU) llmU.value = state.llm?.base_url || "http://localhost:11434/v1";
  document.getElementById("cfg-ollama-wrap")?.classList.toggle("hidden", state.llm?.provider !== "openai_compat");

  renderWhisperModelUI();
  renderSfxStatusUI();
  renderPayloadInspector();
  renderAppUpdateUI();
}

function renderWhisperModelUI() {
  const w = state.backend?.whisper;
  const sel = document.getElementById("cfg-whisper-model");
  const recBadge = document.getElementById("cfg-whisper-rec-badge");
  const dlBtn = document.getElementById("btn-whisper-download");
  const delBtn = document.getElementById("btn-whisper-delete");
  const hint = document.getElementById("cfg-whisper-hint");
  const progWrap = document.getElementById("whisper-dl-progress");
  const progFill = document.getElementById("whisper-dl-fill");
  const progTxt = document.getElementById("whisper-dl-text");
  if (!sel || !w || !Array.isArray(w.models)) return;

  const dl = w.download || {};
  const isDownloading = dl.state === "running";
  const selectedId = w.active_model || w.recommended_model || "small";

  const whisperEnLabels = {
    small: "Whisper Small · Fast & Lightweight",
    medium: "Whisper Medium · Balanced",
    "large-v3-turbo": "Whisper Large-v3-Turbo · High Speed & Accuracy",
    "large-v3": "Whisper Large-v3 · Studio Accuracy"
  };
  const whisperLabel = (m) => state.lang === "zh" ? (m.label_zh || m.id) : (whisperEnLabels[m.id] || `Whisper ${m.id}`);

  sel.innerHTML = w.models.map(m => {
    const star = m.recommended ? "★ " : "";
    const statusTag = m.downloaded ? (state.lang === "zh" ? "已下载" : "Installed") : (state.lang === "zh" ? "未下载" : "Not Downloaded");
    return `<option value="${escapeHtml(m.id)}" ${m.id === selectedId ? "selected" : ""}>${star}${escapeHtml(whisperLabel(m))} (~${m.size_gb} GB · ${statusTag})</option>`;
  }).join("");
  sel.value = selectedId;

  const activeEntry = w.models.find(m => m.id === selectedId) || w.models[0];
  if (recBadge) {
    const recSpec = w.models.find(m => m.id === w.recommended_model);
    recBadge.textContent = recSpec ? `${state.lang === "zh" ? "推荐" : "Rec."} ${recSpec.id}` : "Offline";
  }
  if (dlBtn) {
    dlBtn.classList.toggle("hidden", Boolean(activeEntry?.downloaded));
    setDisabled(dlBtn, isDownloading);
    dlBtn.textContent = isDownloading && dl.model_id === selectedId
      ? `${dl.percent || 0}%`
      : `${t("btnWhisperDownload")} (~${activeEntry?.est_size_gb || activeEntry?.size_gb || 1.6} GB)`;
  }
  if (delBtn) delBtn.classList.toggle("hidden", !activeEntry?.downloaded || isDownloading);
  if (hint) {
    const hwChip = w.hardware?.chip || "Host";
    const hwRam = w.hardware?.ram_gb ? `${w.hardware.ram_gb} GB RAM` : "";
    const reasonText = state.lang === "zh"
      ? (w.recommendation_reason || "")
      : `Detected ${hwChip}${hwRam ? ` (${hwRam})` : ""} — recommended: ${w.recommended_model || "small"}.`;
    hint.textContent = activeEntry && !activeEntry.downloaded
      ? reasonText
      : `${reasonText}${activeEntry ? ` · ${whisperLabel(activeEntry)}` : ""}`;
  }
  if (progWrap) progWrap.classList.toggle("hidden", !isDownloading);
  if (progFill) progFill.style.width = `${dl.percent || 0}%`;
  if (progTxt) progTxt.textContent = `${dl.percent || 0}% · ${dl.message || ""}`;

  if (isDownloading && !whisperPollTimer) {
    whisperPollTimer = setInterval(refreshWhisperStatus, 1800);
  }
}

async function refreshWhisperStatus() {
  if (!state.backend.ok) return;
  try {
    const res = await fetch("/api/local/whisper/status");
    if (!res.ok) return;
    const data = await safeJson(res);
    state.backend.whisper = data;
    renderWhisperModelUI();
    if (data.download?.state === "running") {
      if (!whisperPollTimer) whisperPollTimer = setInterval(refreshWhisperStatus, 1800);
    } else if (whisperPollTimer) {
      clearInterval(whisperPollTimer);
      whisperPollTimer = null;
      if (data.download?.state === "done" && data.download?.message) showToast(`✓ ${data.download.message}`);
      else if (data.download?.state === "error" && data.download?.error) showToast(`Whisper: ${data.download.error}`, 5000);
    }
  } catch { /* ignore */ }
}

function renderPayloadInspector() {
  const pre = document.getElementById("payload-preview");
  if (!pre) return;
  const text = document.getElementById("qs-text")?.value || getProject().segments[0]?.text || "";
  const style = document.getElementById("qs-style")?.value || "";
  if (isBreezeModel()) {
    pre.textContent = JSON.stringify({
      endpoint: "POST /v1/audio/speech (local audio.cpp)",
      model: "breeze-tts-2-local",
      input: text,
      instructions: style || "(optional)",
      guidance_scale: state.breeze?.guidanceScale != null ? Number(state.breeze.guidanceScale) : "auto"
    }, null, 2);
  } else {
    pre.textContent = JSON.stringify({
      endpoint: "POST /v1beta/interactions (Gemini Cloud)",
      model: state.model,
      input: [{ type: "user_input", content: [{ type: "text", text, annotations: [{ type: "speech_metadata", ...(style ? { style } : {}) }] }] }]
    }, null, 2);
  }
}

async function handleBreezeStart(btn) {
  if (isDisabled(btn)) return;
  const sp = btn?.querySelector("span") || btn;
  setDisabled(btn, true);
  if (sp) sp.textContent = state.lang === "zh" ? "启动中…" : "Starting…";
  try {
    const res = await apiPost("/api/local/breeze/start", {});
    state.backend.breeze = res;
    updateEngineUI();
    renderSettingsPanel();
    showToast(state.lang === "zh" ? "✓ Breeze 服务已启动" : "✓ Breeze server started");
  } catch (err) {
    showToast(state.lang === "zh" ? `启动失败: ${err.message}` : `Start failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    if (sp) sp.textContent = t("btnBreezeStart");
    updateEngineUI();
    renderSettingsPanel();
  }
}

async function handleBreezeUnload(btn) {
  if (isDisabled(btn)) return;
  const sp = btn?.querySelector("span") || btn;
  setDisabled(btn, true);
  if (sp) sp.textContent = state.lang === "zh" ? "卸载中…" : "Unloading…";
  try {
    const res = await apiPost("/api/local/breeze/unload", {});
    state.backend.breeze = res;
    showToast(state.lang === "zh" ? "✓ 已卸载 Breeze 模型并释放内存" : "✓ Breeze unloaded");
  } catch (err) {
    showToast(state.lang === "zh" ? `卸载失败: ${err.message}` : `Unload failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    if (sp) sp.textContent = t("btnBreezeUnload");
    updateEngineUI();
    renderSettingsPanel();
  }
}

document.getElementById("btn-refresh-engines")?.addEventListener("click", () => { checkBackend(); refreshWhisperStatus(); });
document.getElementById("btn-breeze-start")?.addEventListener("click", (e) => handleBreezeStart(e.currentTarget));
document.getElementById("btn-breeze-unload")?.addEventListener("click", (e) => handleBreezeUnload(e.currentTarget));

document.getElementById("btn-breeze-install")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (isDisabled(btn)) return;
  setDisabled(btn, true);
  try {
    const res = await apiPost("/api/local/breeze/install", {});
    state.backend.breeze = res;
    renderSettingsPanel();
    updateEngineUI();
    startBreezeInstallPolling();
    showToast(state.lang === "zh" ? "正在后台下载安装 Breeze-TTS-2 (~5.1 GB)…" : "Downloading Breeze-TTS-2 (~5.1 GB)…");
  } catch (err) {
    setDisabled(btn, false);
    showToast(state.lang === "zh" ? `启动安装失败: ${err.message}` : `Install failed: ${err.message}`);
  }
});

async function saveGeminiKeyFromUI() {
  const inp = document.getElementById("cfg-gemini-key");
  const btn = document.getElementById("btn-save-gemini-key");
  const val = (inp?.value || "").trim();
  if (!val) { inp?.focus(); return showToast(state.lang === "zh" ? "请先粘贴有效的 GEMINI_API_KEY" : "Paste a valid GEMINI_API_KEY"); }
  setDisabled(btn, true);
  try {
    const res = await apiPost("/api/settings/gemini-key", { api_key: val });
    if (inp) inp.value = "";
    await checkBackend({ skipCloudVoices: true });
    if (res.has_gemini_key) await loadCloudVoices(true);
    showToast(state.lang === "zh" ? `✓ GEMINI_API_KEY 已保存并生效 (${res.masked_gemini_key})` : `✓ API key saved (${res.masked_gemini_key})`);
  } catch (err) {
    showToast(state.lang === "zh" ? `保存失败: ${err.message}` : `Save failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
  }
}

document.getElementById("btn-save-gemini-key")?.addEventListener("click", saveGeminiKeyFromUI);
document.getElementById("cfg-gemini-key")?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveGeminiKeyFromUI(); } });
document.getElementById("btn-clear-gemini-key")?.addEventListener("click", async () => {
  const ok = await confirmDialog({
    title: state.lang === "zh" ? "清除 API Key" : "Clear API Key",
    message: state.lang === "zh" ? "确定清除本地 .env 中保存的 GEMINI_API_KEY？" : "Remove saved GEMINI_API_KEY from local .env?"
  });
  if (!ok) return;
  try {
    await apiPost("/api/settings/gemini-key", { api_key: "" });
    state.cloudVoices = { custom: [], prebuilt: [], loaded: false, loading: false, search: "" };
    await checkBackend({ skipCloudVoices: true });
    updateVoicesCountBadge();
    renderVoicesPanel();
    renderQuickStudio();
    renderCastPanels();
    renderAdr();
    showToast(state.lang === "zh" ? "已清除 GEMINI_API_KEY" : "API key cleared");
  } catch (err) {
    showToast(state.lang === "zh" ? `清除失败: ${err.message}` : `Clear failed: ${err.message}`);
  }
});

document.getElementById("cfg-sr")?.addEventListener("change", (e) => { state.sampleRate = Number(e.target.value); saveState(); });
document.getElementById("cfg-default-gap")?.addEventListener("change", (e) => {
  const v = Number(e.target.value);
  state.defaultGapSec = Number.isFinite(v) && v >= 0 ? v : 0.35;
  saveState();
  renderScript();
});
document.getElementById("cfg-asr-engine")?.addEventListener("change", (e) => { state.asrEngine = e.target.value; saveState(); });
document.getElementById("cfg-whisper-model")?.addEventListener("change", async (e) => {
  const modelId = e.target.value;
  try {
    const res = await apiPost("/api/local/whisper/select", { model_id: modelId });
    state.backend.whisper = res;
    renderWhisperModelUI();
    showToast(state.lang === "zh" ? `已选定 Whisper ${modelId}` : `Selected Whisper ${modelId}`);
  } catch (err) {
    showToast(state.lang === "zh" ? `切换失败: ${err.message}` : `Switch failed: ${err.message}`);
  }
});
document.getElementById("btn-whisper-download")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const modelId = document.getElementById("cfg-whisper-model")?.value;
  if (!modelId || isDisabled(btn)) return;
  setDisabled(btn, true);
  try {
    const res = await apiPost("/api/local/whisper/download", { model_id: modelId });
    state.backend.whisper = res;
    renderWhisperModelUI();
    if (!whisperPollTimer) whisperPollTimer = setInterval(refreshWhisperStatus, 1800);
    showToast(state.lang === "zh" ? `开始下载 Whisper ${modelId}…` : `Downloading Whisper ${modelId}…`);
  } catch (err) {
    setDisabled(btn, false);
    showToast(state.lang === "zh" ? `下载启动失败: ${err.message}` : `Download failed: ${err.message}`);
  }
});
document.getElementById("btn-whisper-delete")?.addEventListener("click", async () => {
  const modelId = document.getElementById("cfg-whisper-model")?.value;
  if (!modelId) return;
  const ok = await confirmDialog({
    title: t("btnWhisperDelete"),
    message: state.lang === "zh" ? `确定删除本地 Whisper 模型「${modelId}」缓存以释放磁盘空间？` : `Delete local Whisper "${modelId}" cache?`
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/local/whisper/model/${encodeURIComponent(modelId)}`, { method: "DELETE" });
    const data = await safeJson(res);
    if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
    state.backend.whisper = data;
    renderWhisperModelUI();
    showToast(state.lang === "zh" ? `✓ 已删除 Whisper ${modelId} 缓存` : `✓ Deleted Whisper ${modelId} cache`);
  } catch (err) {
    showToast(state.lang === "zh" ? `删除失败: ${err.message}` : `Delete failed: ${err.message}`);
  }
});
document.getElementById("cfg-llm-provider")?.addEventListener("change", (e) => { state.llm.provider = e.target.value; saveState(); renderSettingsPanel(); });
document.getElementById("cfg-llm-model")?.addEventListener("input", (e) => { state.llm.model = e.target.value; saveState(); });
document.getElementById("cfg-llm-url")?.addEventListener("input", (e) => { state.llm.base_url = e.target.value; saveState(); });
document.getElementById("btn-copy-payload")?.addEventListener("click", () => {
  navigator.clipboard?.writeText(document.getElementById("payload-preview").textContent);
  showToast(state.lang === "zh" ? "已复制" : "Copied");
});
document.getElementById("btn-reset-demo")?.addEventListener("click", async () => {
  const ok = await confirmDialog({
    title: t("btnResetDemo"),
    message: state.lang === "zh" ? "这会重置所有演示剧本并清空本地保存的克隆声优与历史记录，确定继续吗？" : "Reset all projects, local cloned voices, and history?"
  });
  if (!ok) return;
  localStorage.removeItem(STORAGE_KEY);
  for (const legacyKey of LEGACY_STORAGE_KEYS) localStorage.removeItem(legacyKey);
  location.reload();
});

/* ==========================================================================
   APP VERSION & 1-CLICK GITHUB UPDATER (SETTINGS FOOTER CARD)
   ========================================================================== */
const appUpdateState = {
  checking: false,
  updating: false,
  bgScheduled: false,
  showReleaseFallback: false,
  info: null,
  appliedVersion: null
};

function renderAppUpdateUI() {
  const info = appUpdateState.info;
  const curVer = String(appUpdateState.appliedVersion || info?.current_version || state.backend?.version || "1.0.0").replace(/^v/i, "");
  const hasUpdate = Boolean(info?.has_update && !appUpdateState.appliedVersion);
  const canOneClick = Boolean(info?.can_one_click_update);
  const repo = state.backend?.github_repo || "muee91/sonora";
  const releaseUrl = info?.release_url || `https://github.com/${repo}/releases`;

  const pill = document.getElementById("app-version-pill");
  if (pill) pill.textContent = `v${curVer}`;

  const navUpdateDot = document.getElementById("nav-update-dot");
  if (navUpdateDot) navUpdateDot.classList.toggle("hidden", !hasUpdate);

  const tabSettings = document.getElementById("tab-settings");
  if (tabSettings) {
    tabSettings.title = hasUpdate
      ? (state.lang === "zh"
          ? `${t("tabSettings")} · 有新版本 v${String(info.latest_version || "").replace(/^v/i, "")}`
          : `${t("tabSettings")} · Update v${String(info.latest_version || "").replace(/^v/i, "")}`)
      : t("tabSettings");
  }

  const statusEl = document.getElementById("app-update-status");
  if (statusEl) {
    let txt = "";
    let cls = "update-status-text";
    if (appUpdateState.updating) {
      txt = state.lang === "zh" ? "正在拉取更新并准备重启…" : "Updating…";
    } else if (appUpdateState.checking) {
      txt = state.lang === "zh" ? "正在检查更新…" : "Checking for updates…";
    } else if (appUpdateState.appliedVersion) {
      const av = String(appUpdateState.appliedVersion).replace(/^v/i, "");
      txt = state.lang === "zh" ? `已更新至 v${av}，请重启 Sonora 生效` : `Updated to v${av} — restart Sonora to apply`;
      cls = "update-status-text is-updated";
    } else if (hasUpdate) {
      const lv = String(info.latest_version || "").replace(/^v/i, "");
      txt = state.lang === "zh" ? `发现新版本 v${lv}` : `Update available: v${lv}`;
      cls = "update-status-text has-update";
    } else if (info && info.ok === true) {
      txt = state.lang === "zh" ? "已是最新版本" : "Up to date";
    } else if (info && info.ok === false && info.error) {
      txt = state.lang === "zh" ? `检查失败：${info.error}` : `Check failed: ${info.error}`;
    }
    statusEl.textContent = txt;
    statusEl.className = cls;
  }

  const checkBtn = document.getElementById("btn-check-update");
  if (checkBtn) {
    setDisabled(checkBtn, appUpdateState.checking || appUpdateState.updating || !state.backend.ok);
    checkBtn.textContent = appUpdateState.checking
      ? (state.lang === "zh" ? "检查中…" : "Checking…")
      : t("btnCheckUpdate");
  }

  const applyBtn = document.getElementById("btn-apply-update");
  if (applyBtn) {
    applyBtn.classList.toggle("hidden", !(hasUpdate && canOneClick));
    setDisabled(applyBtn, appUpdateState.updating || appUpdateState.checking);
    applyBtn.textContent = appUpdateState.updating
      ? (state.lang === "zh" ? "更新中…" : "Updating…")
      : t("btnApplyUpdate");
  }

  const linkEl = document.getElementById("link-release-page");
  if (linkEl) {
    linkEl.href = releaseUrl;
    linkEl.classList.toggle("hidden", !(hasUpdate || appUpdateState.showReleaseFallback));
  }

  const notesEl = document.getElementById("app-release-notes");
  if (notesEl) {
    const notesText = String(info?.release_notes || "").trim();
    const showNotes = Boolean(hasUpdate && notesText);
    notesEl.classList.toggle("hidden", !showNotes);
    notesEl.textContent = showNotes ? notesText : "";
  }
}

async function checkAppUpdate(force = false) {
  if (appUpdateState.checking || appUpdateState.updating || !state.backend.ok) return;
  appUpdateState.checking = true;
  if (force) appUpdateState.showReleaseFallback = false;
  renderAppUpdateUI();
  try {
    const res = await fetch(`/api/app/check-update?force=${force ? "true" : "false"}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await safeJson(res);
    if (!force && !data.ok) {
      // Silent background check: stay quiet on offline/rate-limit errors
      return;
    }
    appUpdateState.info = data;
    if (force) {
      if (!data.ok) {
        appUpdateState.showReleaseFallback = true;
        showToast(state.lang === "zh" ? `检查更新失败：${data.error || "网络不可达"}` : `Update check failed: ${data.error || "Network error"}`, 4500);
      } else if (data.has_update) {
        const lv = String(data.latest_version || "").replace(/^v/i, "");
        showToast(state.lang === "zh" ? `发现新版本 v${lv}` : `Update available: v${lv}`);
      } else {
        const cv = String(data.current_version || state.backend?.version || "1.0.0").replace(/^v/i, "");
        showToast(state.lang === "zh" ? `当前已是最新版本 (v${cv})` : `Already up to date (v${cv})`);
      }
    }
  } catch (err) {
    if (force) {
      appUpdateState.info = { ok: false, has_update: false, error: err.message };
      appUpdateState.showReleaseFallback = true;
      showToast(state.lang === "zh" ? `检查更新失败：${err.message}` : `Update check failed: ${err.message}`, 4500);
    }
  } finally {
    appUpdateState.checking = false;
    renderAppUpdateUI();
  }
}

function scheduleBackgroundUpdateCheck() {
  if (appUpdateState.bgScheduled || location.protocol === "file:") return;
  appUpdateState.bgScheduled = true;
  setTimeout(() => {
    if (state.backend.ok) checkAppUpdate(false);
  }, 3000);
}

async function applyAppUpdate() {
  if (appUpdateState.updating || appUpdateState.checking) return;
  const targetVer = String(appUpdateState.info?.latest_version || "").replace(/^v/i, "");
  const ok = await confirmDialog({
    title: t("btnApplyUpdate"),
    message: state.lang === "zh"
      ? `确定拉取更新至${targetVer ? ` v${targetVer}` : "最新版本"}？如有依赖或桌面端变更会自动同步，完成后需重启 Sonora 生效。`
      : `Pull update${targetVer ? ` to v${targetVer}` : ""}? Dependencies and Sonora.app will sync automatically if needed; restart Sonora afterward to apply.`
  });
  if (!ok) return;

  appUpdateState.updating = true;
  renderAppUpdateUI();
  try {
    const res = await apiPost("/api/app/update", {});
    const newVer = String(res.new_version || targetVer || state.backend?.version || "1.0.0").replace(/^v/i, "");
    if (res.updated || res.restart_required) {
      appUpdateState.appliedVersion = newVer;
      if (appUpdateState.info) appUpdateState.info = { ...appUpdateState.info, has_update: false, current_version: newVer };
      const extras = [];
      if (res.deps_updated) extras.push(state.lang === "zh" ? "已同步依赖" : "deps synced");
      if (res.app_rebuilt) extras.push(state.lang === "zh" ? "已重编 Sonora.app" : "Sonora.app rebuilt");
      const extraStr = extras.length ? ` (${extras.join(" · ")})` : "";
      showToast(
        state.lang === "zh"
          ? `✓ 已更新至 v${newVer}${extraStr}，请重启 Sonora 生效`
          : `✓ Updated to v${newVer}${extraStr} — restart Sonora to apply`,
        6000
      );
    } else {
      if (appUpdateState.info) appUpdateState.info = { ...appUpdateState.info, has_update: false, current_version: newVer };
      showToast(state.lang === "zh" ? `当前已是最新版本 (v${newVer})` : `Already up to date (v${newVer})`);
    }
  } catch (err) {
    appUpdateState.showReleaseFallback = true;
    showToast(state.lang === "zh" ? `更新失败：${err.message}` : `Update failed: ${err.message}`, 6000);
  } finally {
    appUpdateState.updating = false;
    renderAppUpdateUI();
  }
}

document.getElementById("btn-check-update")?.addEventListener("click", () => checkAppUpdate(true));
document.getElementById("btn-apply-update")?.addEventListener("click", () => applyAppUpdate());

/* ==========================================================================
   MODALS: NEW PROJECT, EXPORT, AUDITION-FIRST REMIX, REPLICATE
   ========================================================================== */
function parseSmartScript(raw) {
  const cleaned = String(raw || "").trim();
  if (!cleaned) return { mode: "narration", speakers: [], entries: [{ speaker: null, text: state.lang === "zh" ? "输入你的第一段配音台词。" : "Enter your first script block." }] };
  const lines = cleaned.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const speakerLineRe = /^(?:\[([^\[\]]{1,12})\]|([^\s:：\[\]<>]{1,12}))\s*[:：]\s*(.+)$/;
  const isValidSpeaker = (name) => Boolean(name && !/^(https?|ftp|mailto|file)$/i.test(name) && !/^\d+$/.test(name));

  let matchedCount = 0;
  const parsedLines = lines.map((line) => {
    const m = line.match(speakerLineRe);
    if (m) {
      const sp = (m[1] || m[2] || "").trim();
      const body = (m[3] || "").trim();
      if (isValidSpeaker(sp) && body) { matchedCount += 1; return { speaker: sp, text: body }; }
    }
    return { speaker: null, text: line };
  });

  if (matchedCount >= 1 && (matchedCount / lines.length >= 0.4 || matchedCount >= 2)) {
    const entries = [];
    const speakers = [];
    parsedLines.forEach((item) => {
      if (item.speaker) {
        if (!speakers.includes(item.speaker)) speakers.push(item.speaker);
        entries.push({ speaker: item.speaker, text: item.text });
      } else if (entries.length > 0) {
        entries[entries.length - 1].text += `\n${item.text}`;
      } else {
        const fb = state.lang === "zh" ? "旁白" : "Narrator";
        if (!speakers.includes(fb)) speakers.push(fb);
        entries.push({ speaker: fb, text: item.text });
      }
    });
    return { mode: speakers.length > 1 ? "dialogue" : "narration", speakers, entries };
  }
  const blocks = cleaned.split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  return { mode: "narration", speakers: [], entries: blocks.map(text => ({ speaker: null, text })) };
}

function updateNewProjectParseHint() {
  const hint = document.getElementById("np-script-parse-hint");
  const ta = document.getElementById("np-script");
  if (!hint || !ta) return;
  const raw = ta.value.trim();
  if (!raw) { hint.textContent = t("npScriptParseHint"); return; }
  const parsed = parseSmartScript(raw);
  if (parsed.speakers.length > 0) {
    hint.textContent = state.lang === "zh"
      ? `已识别 ${parsed.entries.length} 段 · ${parsed.speakers.length} 位角色（${parsed.speakers.slice(0, 4).join("、")}）`
      : `Detected ${parsed.entries.length} blocks · ${parsed.speakers.length} speakers`;
    const typeSel = document.getElementById("np-type");
    if (typeSel && parsed.speakers.length > 1) typeSel.value = "dialogue";
  } else {
    hint.textContent = state.lang === "zh" ? `按空行拆分为 ${parsed.entries.length} 段` : `Split into ${parsed.entries.length} blocks`;
  }
}
document.getElementById("np-script")?.addEventListener("input", updateNewProjectParseHint);

document.getElementById("dialog-new-project")?.addEventListener("close", (e) => {
  const d = e.currentTarget;
  const val = d.returnValue; d.returnValue = "";
  if (val !== "create") return;
  const name = document.getElementById("np-name").value.trim() || "Untitled";
  let type = document.getElementById("np-type").value;
  const lang = document.getElementById("np-lang").value;
  const voiceId = document.getElementById("np-voice").value || "breeze_preset_06";
  const primaryV = findVoiceItemById(voiceId);
  const raw = document.getElementById("np-script").value.trim();
  const parsed = parseSmartScript(raw);
  const { local, cloudCustom, cloudPrebuilt } = getAllVoicePool();
  const compatPool = [...local, ...cloudCustom, ...cloudPrebuilt].filter(v => isVoiceCompatible(v));

  const pickVoiceForSpeaker = (spIdx) => {
    if (spIdx === 0 && primaryV) return primaryV;
    const candidates = compatPool.filter(v => v.id !== primaryV?.id);
    return candidates.length ? candidates[(spIdx - 1) % candidates.length] : (primaryV || compatPool[0] || null);
  };

  let cast = [];
  const speakerToRoleId = new Map();
  if (parsed.speakers.length > 0) {
    if (parsed.speakers.length > 1) type = "dialogue";
    cast = parsed.speakers.map((spName, spIdx) => {
      const v = pickVoiceForSpeaker(spIdx);
      const roleId = spIdx === 0 ? "narrator" : `role_${Date.now()}_${spIdx}`;
      speakerToRoleId.set(spName, roleId);
      return {
        roleId, roleNameZh: spName, roleNameEn: spName, voiceId: v?.id || voiceId,
        gender: v?.gender || "male", color: ROLE_COLORS[spIdx % ROLE_COLORS.length], lang: v?.lang || lang,
        descZh: v?.descZh || "", descEn: v?.descEn || "", persona: v?.persona || "",
        previewAudio: (v && getCachedVoicePreview(v)?.url) || v?.audio || null,
        refAudio: v?.ref_audio || v?.audio || null, refText: v?.ref_text || ""
      };
    });
  } else {
    cast = [{
      roleId: "narrator", roleNameZh: primaryV ? primaryV.nameZh : voiceId, roleNameEn: primaryV ? primaryV.nameEn : voiceId,
      voiceId, gender: primaryV?.gender || "male", color: ROLE_COLORS[0], lang,
      descZh: primaryV?.descZh || "", descEn: primaryV?.descEn || "", persona: primaryV?.persona || "",
      previewAudio: (primaryV && getCachedVoicePreview(primaryV)?.url) || primaryV?.audio || null,
      refAudio: primaryV?.ref_audio || primaryV?.audio || null, refText: primaryV?.ref_text || ""
    }];
  }

  const pid = `proj_${Date.now()}`;
  const nowTs = Date.now();
  state.projects.push({
    id: pid, nameZh: name, nameEn: name, type, lang, cast,
    segments: parsed.entries.map((entry, i) => ({
      id: `seg_${nowTs}_${i}`,
      title: entry.speaker ? `${String(i + 1).padStart(2, "0")} · ${entry.speaker}` : `${String(i + 1).padStart(2, "0")} · ${state.lang === "zh" ? "段落" : "Block"}`,
      roleId: entry.speaker ? (speakerToRoleId.get(entry.speaker) || cast[0].roleId) : cast[0].roleId,
      style: "", text: entry.text.trim(), selectedTake: 0,
      takes: [{ label: state.lang === "zh" ? "待生成" : "Draft", note: "Draft", dur: 4.0, audio: null, seed: 23 + i }]
    }))
  });
  state.activeProjectId = pid;
  state.focusedSegId = state.projects[state.projects.length - 1].segments[0].id;
  document.getElementById("np-script").value = "";
  updateNewProjectParseHint();
  saveState();
  renderProjectSelect(); renderCastPanels(); renderScript();
});

function buildExportItems(proj) {
  const segs = proj.segments || [];
  return segs.map((s, i) => {
    const role = getRole(s.roleId);
    return {
      title: s.title, text: s.text,
      audio_url: s.takes[s.selectedTake]?.audio,
      duration: s.takes[s.selectedTake]?.dur,
      pause_after: i < segs.length - 1 ? getSegPauseAfter(proj, s) : 0,
      role_id: s.roleId, role_name: roleLabel(role)
    };
  });
}

function buildQuickSrtFromProject(proj) {
  let offset = 0;
  const fmt = (sec) => {
    const ms = Math.round(Math.max(0, sec) * 1000);
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
  };
  const segs = proj.segments || [];
  return segs.map((seg, i) => {
    const dur = Math.max(0.5, Number(seg.takes[seg.selectedTake]?.dur || 3.0));
    const start = offset;
    const end = start + dur;
    offset = end + (i < segs.length - 1 ? getSegPauseAfter(proj, seg) : 0);
    const cleanTxt = String(seg.text || "").replace(/\[[^\]]+\]|<[^>]+>/g, "").trim();
    return `${i + 1}\n${fmt(start)} --> ${fmt(end)}\n${cleanTxt}`;
  }).join("\n\n");
}

document.getElementById("btn-open-export")?.addEventListener("click", () => {
  const proj = getProject();
  const segs = proj.segments || [];
  const missingCount = segs.filter(s => !s.takes[s.selectedTake]?.audio).length;
  const staleCount = segs.filter(s => isSegStale(s)).length;
  const warnEl = document.getElementById("exp-stale-warn");
  if (warnEl) {
    const msgs = [];
    if (missingCount) msgs.push(state.lang === "zh" ? `还有 ${missingCount} 段尚未生成音频` : `${missingCount} ungenerated blocks`);
    if (staleCount) msgs.push(state.lang === "zh" ? `有 ${staleCount} 段改词后尚未重录` : `${staleCount} edited blocks need re-recording`);
    warnEl.textContent = msgs.length ? `⚠ ${msgs.join(" · ")}` : "";
    warnEl.classList.toggle("hidden", msgs.length === 0);
  }
  const estTotal = segs.reduce((acc, s, i) => acc + Number(s.takes[s.selectedTake]?.dur || 0) + (i < segs.length - 1 ? getSegPauseAfter(proj, s) : 0), 0);
  const metaEl = document.getElementById("exp-summary-meta");
  if (metaEl) {
    metaEl.textContent = state.lang === "zh"
      ? `共 ${segs.length} 段 · ${proj.cast.length} 位角色 · 默认间距 ${getDefaultGapSec()}s · 预计 ${formatTime(estTotal)}`
      : `${segs.length} blocks · ${proj.cast.length} roles · Gap ${getDefaultGapSec()}s · Est. ${formatTime(estTotal)}`;
  }
  const roleStemsCk = document.getElementById("exp-role-stems");
  const multiRole = proj.cast.length > 1;
  if (roleStemsCk) { roleStemsCk.disabled = !multiRole; roleStemsCk.checked = multiRole; }
  const box = document.getElementById("srt-preview-box");
  if (box) box.textContent = buildQuickSrtFromProject(proj);
  document.getElementById("dialog-export")?.showModal();
});

document.getElementById("btn-align-srt")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (isDisabled(btn)) return;
  const proj = getProject();
  if (proj.segments.some(s => !s.takes[s.selectedTake]?.audio)) return showToast(state.lang === "zh" ? "请先生成全部段落音频" : "Generate all blocks first");
  setDisabled(btn, true);
  btn.textContent = state.lang === "zh" ? "对齐中…" : "Aligning…";
  try {
    const res = await apiPost("/api/export/srt", { items: buildExportItems(proj), language: proj.lang, asr_engine: state.asrEngine });
    document.getElementById("srt-preview-box").textContent = res.srt || "";
    showToast(state.lang === "zh" ? `✓ 字幕对齐完成（${res.engine_used || "ASR"}）` : `✓ SRT aligned (${res.engine_used || "ASR"})`);
  } catch (err) {
    showToast(state.lang === "zh" ? `字幕对齐失败: ${err.message}` : `SRT align failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    btn.textContent = t("btnAlignSrt");
  }
});

document.getElementById("btn-dl-srt")?.addEventListener("click", () => {
  const box = document.getElementById("srt-preview-box");
  const srt = (box?.textContent || "").trim() || buildQuickSrtFromProject(getProject());
  saveBlobFile(`${getProject().id}.srt`, new Blob([srt], { type: "text/plain;charset=utf-8" }));
});

async function doExport(format, fname, extra = {}) {
  const proj = getProject();
  const missing = proj.segments.filter(s => !s.takes[s.selectedTake]?.audio);
  if (missing.length) return showToast(state.lang === "zh" ? `还有 ${missing.length} 段尚未生成音频` : `${missing.length} blocks have no audio`);
  showToast(state.lang === "zh" ? "正在母带处理并打包导出…" : "Mastering & exporting…");
  try {
    const res = await fetch("/api/export/master", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: buildExportItems(proj), fx: state.fx, format,
        include_role_stems: Boolean(extra.include_role_stems),
        sample_rate: state.sampleRate, language: proj.lang, asr_engine: state.asrEngine
      })
    });
    if (!res.ok) {
      const err = await safeJson(res);
      return showToast(state.lang === "zh" ? `导出失败: ${err.detail || `HTTP ${res.status}`}` : `Export failed: ${err.detail || `HTTP ${res.status}`}`);
    }
    saveBlobFile(fname, await res.blob());
    showToast(state.lang === "zh" ? `✓ 已导出 ${fname}` : `✓ Exported ${fname}`);
  } catch (err) {
    showToast(state.lang === "zh" ? `导出失败: ${err.message}` : `Export failed: ${err.message}`);
  }
}

document.getElementById("btn-dl-master")?.addEventListener("click", () => {
  const fmt = document.getElementById("exp-master-format")?.value || "wav_voice";
  doExport(fmt, `${getProject().id}_master.${fmt === "mp3_voice" ? "mp3" : "wav"}`);
});
document.getElementById("btn-dl-zip")?.addEventListener("click", () => {
  doExport("zip_stems", `${getProject().id}_pack.zip`, { include_role_stems: Boolean(document.getElementById("exp-role-stems")?.checked) });
});

/* Global Delegated Actions: Switch Engine, Audition-First Remix Open, Cast Role Preview */
document.addEventListener("click", (e) => {
  const swBtn = e.target.closest("[data-switch-engine]");
  if (swBtn) {
    const targetEng = swBtn.dataset.switchEngine;
    if (targetEng) {
      if (targetEng !== "breeze-tts-2" && !state.backend.has_gemini_key) {
        return showToast(state.lang === "zh" ? "切换到云端引擎需要先配置 GEMINI_API_KEY" : "Set GEMINI_API_KEY first");
      }
      setActiveEngine(targetEng);
      showToast(state.lang === "zh" ? `已切换为 ${formatEngineLabel(targetEng)}` : `Switched to ${formatEngineLabel(targetEng)}`);
    }
    return;
  }

  const rBtn = e.target.closest("[data-open-remix]");
  if (rBtn) {
    const vid = rBtn.dataset.openRemix;
    const roleId = rBtn.dataset.remixRole || null;
    const role = roleId ? getProject().cast.find(c => c.roleId === roleId) : null;
    const v = findVoiceItemById(vid);
    state.remixTarget = {
      voiceId: vid,
      roleId,
      name: role ? roleLabel(role) : (v ? (state.lang === "zh" ? v.nameZh : v.nameEn) : vid),
      desc: role?.persona || v?.persona || "",
      lang: role?.lang || v?.lang || "zh-CN",
      refAudio: role?.refAudio || v?.ref_audio || v?.audio || null,
      refText: role?.refText ?? v?.ref_text ?? "",
      origAudio: role?.previewAudio || role?.refAudio || getCachedVoicePreview(v)?.url || v?.audio || null
    };
    state.remixPreview = null;
    document.getElementById("remix-base-name").value = state.remixTarget.name;
    document.getElementById("remix-age").value = "same";
    document.getElementById("remix-warmth").value = "balanced";
    document.getElementById("remix-pitch").value = "same";
    document.getElementById("remix-pace").value = "same";
    document.getElementById("remix-prompt").value = "";
    document.getElementById("remix-as-new").checked = !roleId;
    document.getElementById("remix-ab-group")?.classList.add("hidden");
    const metaEl = document.getElementById("remix-preview-meta");
    if (metaEl) metaEl.textContent = t("remixPreviewHint");
    document.getElementById("dialog-remix")?.showModal();
    return;
  }

  const pRole = e.target.closest("[data-preview-role]");
  if (pRole && !isDisabled(pRole)) {
    const r = getRole(pRole.dataset.previewRole);
    const playId = `role:${r.roleId}`;
    if (isIdPlaying(playId)) { stopGlobalAudio(); return; }
    const existingUrl = r.previewAudio || r.refAudio;
    if (existingUrl) { playGlobalAudio({ url: existingUrl, id: playId, title: roleLabel(r), meta: r.lang }); return; }
    const v = findVoiceItemById(r.voiceId) || { id: r.voiceId, nameZh: roleLabel(r), nameEn: roleLabel(r), lang: r.lang || "zh-CN", gender: r.gender || "female", persona: r.persona || r.descEn || r.descZh, isCloud: !r.voiceId.startsWith("recipe_") && !r.voiceId.startsWith("breeze_") };
    const cached = getCachedVoicePreview(v);
    if (cached?.url) { r.previewAudio = cached.url; saveState(); playGlobalAudio({ url: cached.url, id: playId, title: roleLabel(r), meta: r.lang }); return; }
    setDisabled(pRole, true);
    showToast(state.lang === "zh" ? `正在为「${roleLabel(r)}」生成试听…` : `Generating preview for "${roleLabel(r)}"…`);
    (async () => {
      try {
        let previewUrl = "";
        const sampleLine = (v.lang || "zh-CN").toLowerCase().startsWith("zh")
          ? "有些故事，不需要大声宣讲，时间会替它说话。"
          : "Every great story begins with a voice that feels unmistakably real.";
        if (v.id.startsWith("recipe_") || v.id.startsWith("breeze_")) {
          if (isBreezeModel() || v.id.startsWith("breeze_")) {
            const res = await apiPost("/api/voices/design", { display_name: roleLabel(r), language_code: v.lang, gender: v.gender || "female", persona: v.persona || roleLabel(r), sample_text: sampleLine, model: "breeze-tts-2", auto_translate_persona: false, llm_config: state.llm });
            previewUrl = res.preview_url || "";
            if (previewUrl) voicePreviewCache.set(`breeze:${v.id}`, { url: previewUrl, duration: Number(res.duration || 0) });
          } else {
            const res = await materializeRecipeForGemini(v, sampleLine);
            previewUrl = res.preview_url || "";
            if (res.voice_id) r.voiceId = res.voice_id;
          }
        } else {
          const resp = await fetch(`/api/voices/cloud/${encodeURIComponent(v.id)}/preview?lang=${encodeURIComponent(v.lang)}`);
          const data = await safeJson(resp);
          if (!resp.ok || !data.audio_url) throw new Error(data.detail || `HTTP ${resp.status}`);
          previewUrl = data.audio_url;
          voicePreviewCache.set(`any:${v.id}`, { url: previewUrl, duration: Number(data.duration || 0) });
        }
        if (!previewUrl) throw new Error(state.lang === "zh" ? "未返回试听音频" : "No preview audio");
        r.previewAudio = previewUrl;
        saveState();
        playGlobalAudio({ url: previewUrl, id: playId, title: roleLabel(r), meta: r.lang });
      } catch (err) {
        showToast(state.lang === "zh" ? `试听失败: ${err.message}` : `Preview failed: ${err.message}`);
      } finally {
        setDisabled(pRole, false);
        syncPlaybackStatesUI();
      }
    })();
  }
});

/* AUDITION-FIRST REMIX MODAL (Rule #3: Audition + A/B Compare BEFORE Saving!) */
async function buildRemixPayload(previewOnly) {
  const target = state.remixTarget;
  const useBreeze = isBreezeModel() || target.voiceId.startsWith("breeze_");
  let baseVoiceId = target.voiceId;
  if (!useBreeze && baseVoiceId.startsWith("recipe_")) {
    const v = findVoiceItemById(baseVoiceId);
    const mat = await materializeRecipeForGemini(v || { id: baseVoiceId, nameZh: target.name, lang: target.lang, persona: target.desc }, "");
    baseVoiceId = mat.voice_id || baseVoiceId;
  }
  return {
    base_voice: baseVoiceId,
    base_persona: target.desc,
    display_name: `${target.name}_Remix`,
    age_shift: document.getElementById("remix-age").value,
    warmth: document.getElementById("remix-warmth").value,
    pitch_shift: document.getElementById("remix-pitch").value,
    pace_shift: document.getElementById("remix-pace").value,
    note: document.getElementById("remix-prompt").value.trim(),
    model: useBreeze ? "breeze-tts-2" : state.model,
    ref_audio: target.refAudio,
    ref_text: target.refText,
    language_code: target.lang,
    llm_config: state.llm,
    preview_only: previewOnly
  };
}

document.getElementById("btn-remix-preview")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (!state.remixTarget || isDisabled(btn)) return;
  const sp = btn.querySelector("span") || btn;
  setDisabled(btn, true);
  sp.textContent = state.lang === "zh" ? "生成试听中…" : "Auditioning…";
  try {
    const payload = await buildRemixPayload(true);
    const res = await apiPost("/api/voices/remix", payload);
    surfaceServerWarnings(res);
    const prevUrl = res.audio || res.preview_url;
    if (!prevUrl) throw new Error(state.lang === "zh" ? "未返回试听音频" : "No preview returned");
    state.remixPreview = { url: prevUrl, duration: Number(res.duration || 0), direction: res.direction || "" };
    document.getElementById("remix-ab-group")?.classList.remove("hidden");
    const origBtn = document.getElementById("btn-remix-play-orig");
    if (origBtn) setDisabled(origBtn, !state.remixTarget.origAudio);
    const metaEl = document.getElementById("remix-preview-meta");
    if (metaEl) metaEl.textContent = `${state.remixPreview.duration.toFixed(1)}s${res.direction ? ` · ${res.direction}` : ""}`;
    playGlobalAudio({ url: prevUrl, id: "remix:preview", title: `${state.remixTarget.name} · Preview`, meta: "Remix A/B" });
  } catch (err) {
    showToast(state.lang === "zh" ? `试听失败: ${err.message}` : `Preview failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    sp.textContent = t("remixPreviewBtn");
  }
});

document.getElementById("btn-remix-play-orig")?.addEventListener("click", () => {
  if (!state.remixTarget?.origAudio) return;
  document.getElementById("btn-remix-play-orig")?.setAttribute("aria-pressed", "true");
  document.getElementById("btn-remix-play-new")?.setAttribute("aria-pressed", "false");
  playGlobalAudio({ url: state.remixTarget.origAudio, id: "remix:orig", title: `${state.remixTarget.name} · Original`, meta: "Original" });
});

document.getElementById("btn-remix-play-new")?.addEventListener("click", () => {
  if (!state.remixPreview?.url) return;
  document.getElementById("btn-remix-play-orig")?.setAttribute("aria-pressed", "false");
  document.getElementById("btn-remix-play-new")?.setAttribute("aria-pressed", "true");
  playGlobalAudio({ url: state.remixPreview.url, id: "remix:preview", title: `${state.remixTarget.name} · Remix`, meta: "Remix Preview" });
});

document.getElementById("btn-remix-save")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (!state.remixTarget || isDisabled(btn)) return;
  const target = state.remixTarget;
  setDisabled(btn, true);
  btn.textContent = state.lang === "zh" ? "保存中…" : "Saving…";
  try {
    const payload = await buildRemixPayload(false);
    const res = await apiPost("/api/voices/remix", payload);
    surfaceServerWarnings(res);
    const asNew = Boolean(document.getElementById("remix-as-new")?.checked);
    const proj = getProject();
    const targetRole = target.roleId ? proj.cast.find(c => c.roleId === target.roleId) : null;
    if (res.local) {
      if (targetRole && !asNew) {
        targetRole.voiceId = res.voice_id;
        targetRole.previewAudio = res.preview_url;
        targetRole.refAudio = res.ref_audio;
        targetRole.refText = res.ref_text || targetRole.refText || "";
        targetRole.persona = res.persona || targetRole.persona || "";
        if (!targetRole.roleNameZh.includes("微调")) targetRole.roleNameZh = `${targetRole.roleNameZh} (微调)`;
      } else {
        state.localBreezeVoices.push({
          id: res.voice_id, num: `L${state.localBreezeVoices.length + 1}`, lang: target.lang, gender: "neutral",
          hasRealAudio: true, isLocalBreeze: true, nameZh: `${target.name} (微调)`, nameEn: `${target.name} (Remix)`,
          dur: Number(res.duration || 0),
          audio: res.preview_url, ref_audio: res.ref_audio, ref_text: res.ref_text, persona: res.persona, descZh: "本地微调", descEn: res.persona
        });
      }
      if (res.preview_url) playGlobalAudio({ url: res.preview_url, id: `rmx:${res.voice_id}`, title: `${target.name} (Remix)`, meta: "Breeze Remix" });
    } else if (res.voice_id) {
      if (targetRole && !asNew) {
        targetRole.voiceId = res.voice_id;
        if (res.preview_url) targetRole.previewAudio = res.preview_url;
      }
      loadCloudVoices(true);
      if (res.preview_url) playGlobalAudio({ url: res.preview_url, id: `rmx:${res.voice_id}`, title: `${target.name} (Remix)`, meta: "Cloud Remix" });
    }
    saveState();
    updateVoicesCountBadge();
    renderVoicesPanel(); renderQuickStudio(); renderCastPanels(); renderScript();
    document.getElementById("dialog-remix")?.close();
    showToast(targetRole && !asNew ? (state.lang === "zh" ? "✓ 已应用微调音色到当前角色" : "✓ Applied tuned voice to role") : (state.lang === "zh" ? "✓ 已保存为新声优" : "✓ Saved as new voice"));
  } catch (err) {
    showToast(state.lang === "zh" ? `保存微调失败: ${err.message}` : `Save failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    btn.textContent = t("btnSaveRemix");
  }
});

/* REPLICATE DIALOG (Dynamic zh/en Consent Phrase + Submit Lock + Mic Track Cleanup) */
let repFiles = { src: null, con: null };
const repRecorders = { src: null, con: null };

function syncReplicateConsentPhrase() {
  const lang = document.getElementById("rep-lang")?.value || "zh-CN";
  const el = document.getElementById("rep-consent-phrase");
  if (el) el.textContent = CONSENT_PHRASES[lang] || CONSENT_PHRASES["en-US"];
}

function openReplicateDialog() {
  syncReplicateConsentPhrase();
  document.getElementById("dialog-replicate")?.showModal();
}

document.getElementById("rep-lang")?.addEventListener("change", syncReplicateConsentPhrase);

document.getElementById("dialog-replicate")?.addEventListener("close", () => {
  ["src", "con"].forEach((k) => {
    if (repRecorders[k] && repRecorders[k].state !== "inactive") {
      try { repRecorders[k].stop(); } catch { /* ignore */ }
    }
  });
});

["src", "con"].forEach(k => {
  document.getElementById(`btn-up-${k}`)?.addEventListener("click", () => document.getElementById(`rep-${k}-file`)?.click());
  document.getElementById(`rep-${k}-file`)?.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) { repFiles[k] = f; document.getElementById(`rep-${k}-status`).textContent = f.name; }
  });
  document.getElementById(`btn-rec-${k}`)?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (repRecorders[k] && repRecorders[k].state === "recording") { repRecorders[k].stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks = [];
      repRecorders[k] = mr;
      btn.classList.add("is-recording");
      btn.textContent = t("btnStop");
      mr.ondataavailable = (ev) => { if (ev.data.size > 0) chunks.push(ev.data); };
      mr.onstop = () => {
        stream.getTracks().forEach(tr => tr.stop());
        repRecorders[k] = null;
        btn.classList.remove("is-recording");
        btn.textContent = t("btnRecord");
        if (chunks.length) {
          const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
          repFiles[k] = new File([blob], `rep_${k}.webm`, { type: blob.type });
          document.getElementById(`rep-${k}-status`).textContent = `${(blob.size / 1024).toFixed(0)} KB`;
        }
      };
      mr.start();
    } catch (err) {
      showToast(state.lang === "zh" ? `麦克风失败: ${err.message}` : `Mic error: ${err.message}`);
    }
  });
});

document.getElementById("btn-copy-consent")?.addEventListener("click", () => {
  navigator.clipboard?.writeText(document.getElementById("rep-consent-phrase").textContent);
  showToast(state.lang === "zh" ? "已复制授权声明" : "Copied consent phrase");
});

document.getElementById("btn-rep-submit")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (isDisabled(btn)) return;
  if (!repFiles.src || !repFiles.con) return showToast(state.lang === "zh" ? "请先上传参考干声与授权声明录音" : "Provide both reference speech and consent recording");
  const fd = new FormData();
  fd.append("display_name", document.getElementById("rep-name").value.trim() || "Cloud Clone");
  fd.append("language_code", document.getElementById("rep-lang").value);
  fd.append("store", "true");
  fd.append("model", "gemini-3.8-flash-tts");
  fd.append("denoise", String(Boolean(document.getElementById("rep-denoise")?.checked)));
  fd.append("source_audio", repFiles.src);
  fd.append("consent_audio", repFiles.con);

  setDisabled(btn, true);
  btn.textContent = state.lang === "zh" ? "克隆提交中…" : "Replicating…";
  try {
    const res = await fetch("/api/voices/replicate", { method: "POST", body: fd });
    const data = await safeJson(res);
    if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
    repFiles = { src: null, con: null };
    document.getElementById("rep-src-status").textContent = "—";
    document.getElementById("rep-con-status").textContent = "—";
    loadCloudVoices(true);
    document.getElementById("dialog-replicate")?.close();
    showToast(state.lang === "zh" ? `✓ 克隆成功: ${data.voice_id}` : `✓ Replicated: ${data.voice_id}`);
  } catch (err) {
    showToast(state.lang === "zh" ? `克隆失败: ${err.message}` : `Replication failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    btn.textContent = t("repSubmitBtn");
  }
});

/* ==========================================================================
   SFX WORKSHOP (LOCAL STABLE AUDIO 3 SMALL SFX · MLX)
   ========================================================================== */
let sfxGenAbort = null;

function updateSfxAdvSummary() {
  const sum = document.getElementById("sfx-adv-summary");
  if (!sum) return;
  const steps = Number(document.getElementById("sfx-steps")?.value || state.sfx?.steps || 8);
  const cfg = Number(document.getElementById("sfx-cfg")?.value || state.sfx?.cfgScale || 1.0);
  const seedRaw = (document.getElementById("sfx-seed")?.value || "").trim();
  sum.textContent = state.lang === "zh"
    ? `生成参数 · ${steps} 步 · CFG ${cfg.toFixed(1)} · Seed ${seedRaw || "随机"}`
    : `Params · ${steps} steps · CFG ${cfg.toFixed(1)} · Seed ${seedRaw || "Random"}`;
}

function setSfxDurationUI(val) {
  const dur = Math.max(1, Math.min(30, Number(val) || 5));
  state.sfx.duration = dur;
  const slider = document.getElementById("sfx-duration");
  if (slider) { slider.value = String(dur); syncRangeFill(slider); }
  const label = document.getElementById("val-sfx-duration");
  if (label) label.textContent = `${dur.toFixed(1)} s`;
  document.querySelectorAll("[data-sfx-dur]").forEach(btn => {
    btn.classList.toggle("is-active", Math.abs(Number(btn.dataset.sfxDur) - dur) < 0.01);
  });
}

function renderSfxPresetChips() {
  const row = document.getElementById("sfx-preset-row");
  if (!row) return;
  row.innerHTML = `<span class="qs-cue-prefix">${escapeHtml(t("sfxPresetsPrefix"))}</span>` + SFX_PRESETS.map((p, idx) =>
    `<button type="button" class="mini-btn" data-sfx-preset="${idx}">${escapeHtml(state.lang === "zh" ? p.labelZh : p.labelEn)} (${p.duration}s)</button>`
  ).join("");
}

function renderSfxStatusUI() {
  const s = state.backend?.sfx;
  if (!s) return;
  const inst = s.install || {};
  const isInstalling = isInstallActive(inst.state);

  const banner = document.getElementById("sfx-not-ready-banner");
  const bannerTxt = document.getElementById("sfx-not-ready-text");
  const quickInstallBtn = document.getElementById("btn-sfx-quick-install");
  const quickProgWrap = document.getElementById("sfx-quick-progress-wrap");
  const quickProgFill = document.getElementById("sfx-quick-progress-fill");
  const quickProgTxt = document.getElementById("sfx-quick-progress-text");

  if (banner) banner.classList.toggle("hidden", Boolean(s.ready));
  if (bannerTxt && !s.ready) {
    bannerTxt.textContent = isInstalling ? (inst.message || "Installing…") : (inst.state === "error" ? (inst.message || "Install failed") : t("sfxNotReadyDefault"));
  }
  setDisabled(quickInstallBtn, isInstalling);
  if (quickProgWrap) quickProgWrap.classList.toggle("hidden", !isInstalling);
  if (quickProgFill) quickProgFill.style.width = `${inst.percent || 0}%`;
  if (quickProgTxt) quickProgTxt.textContent = `${inst.percent || 0}% · ${inst.message || ""}`;

  const hwBadge = document.getElementById("sfx-hw-badge");
  const runBadge = document.getElementById("sfx-run-badge");
  const envEl = document.getElementById("sfx-env-status");
  const modEl = document.getElementById("sfx-model-status");
  const devEl = document.getElementById("sfx-device-status");
  const portEl = document.getElementById("sfx-port-status");
  const startBtn = document.getElementById("btn-sfx-start");
  const unloadBtn = document.getElementById("btn-sfx-unload");
  const installBtn = document.getElementById("btn-sfx-install");
  const progWrap = document.getElementById("sfx-install-progress");
  const progFill = document.getElementById("sfx-progress-fill");
  const progTxt = document.getElementById("sfx-progress-text");

  if (hwBadge) hwBadge.textContent = s.backend === "mlx-metal" ? "Apple MLX" : "Unsupported";
  if (runBadge) {
    if (!s.ready) { runBadge.textContent = isInstalling ? `${inst.percent || 0}%` : (state.lang === "zh" ? "未安装" : "Missing"); runBadge.className = "engine-badge-pill"; }
    else if (!s.running) { runBadge.textContent = state.lang === "zh" ? "未加载 · 按需启动" : "Idle · On-Demand"; runBadge.className = "engine-badge-pill"; }
    else if (s.model_loaded) {
      const mem = s.memory_mb ? (s.memory_mb >= 1024 ? `${(s.memory_mb / 1024).toFixed(1)} GB` : `${s.memory_mb} MB`) : "MLX";
      runBadge.textContent = state.lang === "zh" ? `已加载 · ${mem}` : `Loaded · ${mem}`;
      runBadge.className = "engine-badge-pill is-emerald";
    } else { runBadge.textContent = state.lang === "zh" ? "待命" : "Ready"; runBadge.className = "engine-badge-pill is-sapphire"; }
  }
  if (envEl) { envEl.textContent = s.env_ready ? (state.lang === "zh" ? "已就绪" : "Ready") : (state.lang === "zh" ? "未安装" : "Missing"); envEl.className = `meta-v ${s.env_ready ? "is-ok" : "is-err"}`; }
  if (modEl) { modEl.textContent = s.model_ready ? `${state.lang === "zh" ? "已就绪" : "Ready"} (${s.model_size_gb} GB)` : (state.lang === "zh" ? "未下载" : "Missing"); modEl.className = `meta-v ${s.model_ready ? "is-ok" : "is-err"}`; }
  if (devEl) {
    const rawDev = s.device_name || "";
    const devText = rawDev.startsWith("Apple Silicon MLX") ? (state.backend?.breeze?.device_name || "Apple Silicon") : (rawDev || "—");
    devEl.textContent = devText; devEl.title = devText;
  }
  if (portEl) portEl.textContent = String(s.port || 17869);

  if (startBtn) {
    setDisabled(startBtn, !s.ready || Boolean(s.model_loaded));
    const sp = startBtn.querySelector("span");
    if (sp) sp.textContent = s.model_loaded ? (state.lang === "zh" ? "模型已预热" : "Warmed Up") : t("btnBreezeStart");
  }
  setDisabled(unloadBtn, !s.running);
  if (installBtn) { installBtn.classList.toggle("hidden", Boolean(s.ready)); setDisabled(installBtn, isInstalling); }
  if (progWrap) progWrap.classList.toggle("hidden", !isInstalling);
  if (progFill) progFill.style.width = `${inst.percent || 0}%`;
  if (progTxt) progTxt.textContent = `${inst.percent || 0}% · ${inst.message || ""}`;

  updateEngineUI();

  if (isInstalling && !sfxInstallPollTimer) {
    sfxInstallPollTimer = setInterval(async () => {
      await refreshSfxStatus();
      const st = state.backend?.sfx?.install;
      if (!st || !isInstallActive(st.state)) {
        clearInterval(sfxInstallPollTimer);
        sfxInstallPollTimer = null;
        if (state.backend?.sfx?.ready) showToast(state.lang === "zh" ? "✓ Stable Audio 3 Small SFX 安装完成！" : "✓ Stable Audio 3 installed!");
        else if (st?.state === "error") showToast(`SFX Install Error: ${st.message || ""}`, 5000);
      }
    }, 1800);
  }
}

async function refreshSfxStatus() {
  if (!state.backend.ok) return;
  try {
    const res = await fetch("/api/local/sfx/status");
    if (res.ok) {
      state.backend.sfx = await safeJson(res);
      state.backend.sfx_ready = Boolean(state.backend.sfx.ready);
      renderSfxStatusUI();
    }
  } catch { /* ignore */ }
}

function renderSfxOutputList() {
  const box = document.getElementById("sfx-output-list");
  const badge = document.getElementById("sfx-takes-badge");
  const items = state.sfxHistory || [];
  if (badge) badge.textContent = `${items.length} CLIPS`;
  document.getElementById("btn-sfx-clear-history")?.classList.toggle("hidden", items.length === 0);
  if (!box) return;
  if (!items.length) {
    box.innerHTML = `
      <div class="starter-stage">
        <div class="starter-stage-title">${escapeHtml(t("starterSfxTitle"))}</div>
        <div class="starter-grid">
          ${SFX_STARTERS.map(st => `
            <button type="button" class="starter-card" data-sfx-starter="${escapeHtml(st.id)}">
              <div class="starter-card-head">
                <span class="starter-card-title">${escapeHtml(state.lang === "zh" ? st.titleZh : st.titleEn)}</span>
                <span class="starter-card-badge">${escapeHtml(st.badge)}</span>
              </div>
              <div class="starter-card-desc">${escapeHtml(state.lang === "zh" ? st.descZh : st.descEn)}</div>
            </button>
          `).join("")}
        </div>
      </div>
    `;
    return;
  }
  box.innerHTML = items.map((item, idx) => {
    const isPlaying = isIdPlaying(item.id);
    const durStr = formatTime(item.duration || 0);
    const hasSeed = item.seed !== null && item.seed !== undefined && item.seed !== "";
    const metaParts = [
      `${Number(item.duration || 0).toFixed(2)}s`,
      item.elapsed_sec ? `${Number(item.elapsed_sec).toFixed(1)}s` : "",
      hasSeed ? `Seed ${item.seed}` : "",
      item.steps ? `${item.steps} steps` : ""
    ].filter(Boolean).join(" · ");
    return `
      <div class="qs-take-card ${idx === 0 ? "is-latest" : ""} ${isPlaying ? "is-playing" : ""}" data-take-id="${escapeHtml(item.id)}">
        <div class="qs-take-head">
          <div class="qs-take-title-wrap">
            <span class="qs-take-title">SFX · ${Number(item.duration || 0).toFixed(1)}s</span>
            ${idx === 0 ? `<span class="badge-latest">${escapeHtml(t("lblLatest"))}</span>` : ""}
          </div>
          <div class="qs-take-head-right">
            <span class="mono-meta">${escapeHtml(metaParts)}</span>
            <button type="button" class="icon-btn btn-danger qs-take-del-btn" data-sfx-del="${escapeHtml(item.id)}" aria-label="Delete SFX">${ICONS.trash}</button>
          </div>
        </div>
        <div class="qs-wave-strip is-seekable" data-wave-seek="${escapeHtml(item.id)}" data-wave-kind="sfx" title="点击波形跳转播放进度">
          <div class="qs-wave-bars" data-wave-url="${escapeHtml(item.audio_url || "")}">${renderWaveBarsPlaceholder(item.audio_url || "", 48)}</div>
          <span class="mono-meta qs-wave-time" data-dur-text="${escapeHtml(durStr)}">${durStr}</span>
        </div>
        <div class="qs-take-quote">${escapeHtml(item.prompt)}</div>
        ${item.translated && item.effective_prompt ? `<div class="sfx-en-sub">EN: ${escapeHtml(item.effective_prompt)}</div>` : ""}
        ${item.negative_prompt ? `<div class="qs-take-style-tag">Neg: ${escapeHtml(item.negative_prompt)} · CFG ${Number(item.cfg_scale || 1).toFixed(1)}</div>` : ""}
        <div class="qs-card-actions">
          <div class="qs-card-btns">
            <button type="button" class="mini-btn ${isPlaying ? "btn-primary" : ""}" data-sfx-play="${escapeHtml(item.id)}">${isPlaying ? ICONS.stop : ICONS.play}<span>${isPlaying ? t("btnStop") : t("btnAudition")}</span></button>
            <button type="button" class="mini-btn" data-sfx-reuse="${escapeHtml(item.id)}"><span>${escapeHtml(t("btnReuseParams"))}</span></button>
            <button type="button" class="mini-btn" data-sfx-dl="${escapeHtml(item.id)}">${ICONS.download}<span>WAV</span></button>
          </div>
        </div>
      </div>
    `;
  }).join("");
  hydrateRealWaveforms(box);
}

function renderSfxWorkshop() {
  renderSfxPresetChips();
  setSfxDurationUI(state.sfx?.duration ?? 5.0);
  const stepsEl = document.getElementById("sfx-steps");
  if (stepsEl) {
    stepsEl.value = String(state.sfx?.steps ?? 8);
    syncRangeFill(stepsEl);
    const vs = document.getElementById("val-sfx-steps");
    if (vs) vs.textContent = stepsEl.value;
  }
  const cfgEl = document.getElementById("sfx-cfg");
  if (cfgEl) {
    cfgEl.value = String(state.sfx?.cfgScale ?? 1.0);
    syncRangeFill(cfgEl);
    const vc = document.getElementById("val-sfx-cfg");
    if (vc) vc.textContent = Number(cfgEl.value).toFixed(1);
  }
  const negEl = document.getElementById("sfx-neg-prompt");
  if (negEl && document.activeElement !== negEl) negEl.value = state.sfx?.negativePrompt || "";
  const seedEl = document.getElementById("sfx-seed");
  if (seedEl && document.activeElement !== seedEl) seedEl.value = state.sfx?.seed ?? "";
  const trEl = document.getElementById("sfx-auto-translate");
  if (trEl) trEl.checked = state.sfx?.autoTranslate !== false;
  updateSfxAdvSummary();
  renderSfxStatusUI();
  renderSfxOutputList();
  refreshSfxStatus();
}

document.getElementById("sfx-preset-row")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-sfx-preset]");
  if (!btn) return;
  const preset = SFX_PRESETS[Number(btn.dataset.sfxPreset)];
  if (!preset) return;
  const ta = document.getElementById("sfx-prompt");
  if (ta) { ta.value = preset.prompt; ta.focus(); }
  setSfxDurationUI(preset.duration);
  saveState();
});
document.getElementById("sfx-duration")?.addEventListener("input", (e) => { setSfxDurationUI(e.target.value); saveState(); });
document.getElementById("sfx-dur-presets")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-sfx-dur]");
  if (btn) { setSfxDurationUI(btn.dataset.sfxDur); saveState(); }
});
document.getElementById("sfx-steps")?.addEventListener("input", (e) => {
  state.sfx.steps = Number(e.target.value);
  syncRangeFill(e.target);
  const v = document.getElementById("val-sfx-steps");
  if (v) v.textContent = String(state.sfx.steps);
  updateSfxAdvSummary(); saveState();
});
document.getElementById("sfx-cfg")?.addEventListener("input", (e) => {
  state.sfx.cfgScale = Number(e.target.value);
  syncRangeFill(e.target);
  const v = document.getElementById("val-sfx-cfg");
  if (v) v.textContent = state.sfx.cfgScale.toFixed(1);
  updateSfxAdvSummary(); saveState();
});
document.getElementById("sfx-neg-prompt")?.addEventListener("input", (e) => { state.sfx.negativePrompt = e.target.value; saveState(); });
document.getElementById("sfx-seed")?.addEventListener("input", (e) => { state.sfx.seed = e.target.value; updateSfxAdvSummary(); saveState(); });
document.getElementById("sfx-auto-translate")?.addEventListener("change", (e) => { state.sfx.autoTranslate = Boolean(e.target.checked); saveState(); });

async function triggerSfxInstall(btn) {
  if (isDisabled(btn)) return;
  setDisabled(btn, true);
  try {
    const res = await apiPost("/api/local/sfx/install", {});
    state.backend.sfx = res;
    renderSfxStatusUI();
    showToast(state.lang === "zh" ? "正在后台下载安装 Stable Audio 3 Small SFX (~3.5 GB)…" : "Downloading Stable Audio 3 (~3.5 GB)…");
  } catch (err) {
    setDisabled(btn, false);
    showToast(state.lang === "zh" ? `启动安装失败: ${err.message}` : `Install failed: ${err.message}`);
  }
}

async function handleSfxStart(btn) {
  if (isDisabled(btn)) return;
  const sp = btn?.querySelector("span") || btn;
  setDisabled(btn, true);
  if (sp) sp.textContent = state.lang === "zh" ? "加载模型中…" : "Warming up…";
  try {
    const res = await apiPost("/api/local/sfx/start", {});
    state.backend.sfx = res;
    showToast(state.lang === "zh" ? "✓ Stable Audio 3 已预热至 Metal 内存" : "✓ Stable Audio 3 warmed up");
  } catch (err) {
    showToast(state.lang === "zh" ? `启动失败: ${err.message}` : `Start failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    if (sp) sp.textContent = t("btnBreezeStart");
    renderSfxStatusUI();
  }
}

async function handleSfxUnload(btn) {
  if (isDisabled(btn)) return;
  const sp = btn?.querySelector("span") || btn;
  setDisabled(btn, true);
  if (sp) sp.textContent = state.lang === "zh" ? "卸载中…" : "Unloading…";
  try {
    const res = await apiPost("/api/local/sfx/unload", {});
    state.backend.sfx = res;
    showToast(state.lang === "zh" ? "✓ 已卸载 SFX 模型并释放内存" : "✓ SFX model unloaded");
  } catch (err) {
    showToast(state.lang === "zh" ? `卸载失败: ${err.message}` : `Unload failed: ${err.message}`);
  } finally {
    setDisabled(btn, false);
    if (sp) sp.textContent = t("btnBreezeUnload");
    renderSfxStatusUI();
  }
}

document.getElementById("btn-sfx-quick-install")?.addEventListener("click", (e) => triggerSfxInstall(e.currentTarget));
document.getElementById("btn-sfx-install")?.addEventListener("click", (e) => triggerSfxInstall(e.currentTarget));
document.getElementById("btn-sfx-start")?.addEventListener("click", (e) => handleSfxStart(e.currentTarget));
document.getElementById("btn-sfx-unload")?.addEventListener("click", (e) => handleSfxUnload(e.currentTarget));

document.getElementById("btn-sfx-cancel")?.addEventListener("click", () => {
  if (sfxGenAbort) { sfxGenAbort.abort(); sfxGenAbort = null; }
});

document.getElementById("btn-sfx-generate")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (isDisabled(btn)) return;
  const prompt = (document.getElementById("sfx-prompt")?.value || "").trim();
  if (!prompt) return showToast(state.lang === "zh" ? "请输入音效场景描述" : "Enter a sound description");

  const duration = Number(document.getElementById("sfx-duration")?.value || state.sfx?.duration || 5.0);
  const steps = Number(document.getElementById("sfx-steps")?.value || state.sfx?.steps || 8);
  const cfg_scale = Number(document.getElementById("sfx-cfg")?.value || state.sfx?.cfgScale || 1.0);
  const negative_prompt = (document.getElementById("sfx-neg-prompt")?.value || "").trim();
  const seedRaw = (document.getElementById("sfx-seed")?.value || "").trim();
  const seed = seedRaw !== "" && Number.isFinite(Number(seedRaw)) ? Math.floor(Number(seedRaw)) : null;
  const auto_translate = Boolean(document.getElementById("sfx-auto-translate")?.checked);

  setDisabled(btn, true);
  const genLabel = btn.querySelector("span") || btn;
  genLabel.textContent = state.lang === "zh" ? "生成中…" : "Generating…";
  sfxGenAbort = new AbortController();
  const prog = startGenProgress("sfx", state.lang === "zh" ? "生成音效中" : "Generating SFX");
  try {
    const res = await apiPost("/api/sfx/generate", {
      prompt, negative_prompt: negative_prompt || null, duration, steps, cfg_scale,
      ...(seed !== null ? { seed } : {}), auto_translate, llm: state.llm
    }, { signal: sfxGenAbort.signal });
    surfaceServerWarnings(res);
    const item = {
      id: res.id || `sfx_${Date.now()}`, audio_url: res.audio_url, duration: res.duration,
      elapsed_sec: res.elapsed_sec, seed: res.seed, steps: res.steps, cfg_scale: res.cfg_scale,
      prompt: res.prompt, effective_prompt: res.effective_prompt, negative_prompt: res.negative_prompt,
      translated: Boolean(res.translated), model: res.model || "stable-audio-3-small-sfx"
    };
    state.sfxHistory = [item, ...(state.sfxHistory || [])].slice(0, 30);
    saveState();
    renderSfxOutputList();
    playGlobalAudio({ url: item.audio_url, id: item.id, title: `SFX · ${item.prompt.slice(0, 26)}`, meta: `${Number(item.duration || 0).toFixed(2)}s · Stable Audio 3 MLX` });
    refreshSfxStatus();
  } catch (err) {
    if (err.name === "AbortError") showToast(state.lang === "zh" ? "已取消音效生成" : "SFX generation cancelled");
    else showToast(state.lang === "zh" ? `音效生成失败: ${err.message}` : `SFX failed: ${err.message}`);
  } finally {
    prog.stop();
    sfxGenAbort = null;
    setDisabled(btn, false);
    genLabel.textContent = t("sfxGenerateBtn");
  }
});

document.getElementById("btn-sfx-clear-history")?.addEventListener("click", () => {
  if ((state.sfxHistory || []).some(x => x.id === gpCurrent?.id)) dismissGlobalAudio();
  state.sfxHistory = [];
  saveState();
  renderSfxOutputList();
});

document.getElementById("sfx-output-list")?.addEventListener("click", (e) => {
  const starterBtn = e.target.closest("[data-sfx-starter]");
  if (starterBtn) {
    const st = SFX_STARTERS.find(x => x.id === starterBtn.dataset.sfxStarter);
    if (!st) return;
    const ta = document.getElementById("sfx-prompt");
    if (ta) { ta.value = st.prompt; ta.focus(); }
    setSfxDurationUI(st.duration);
    saveState();
    showToast(state.lang === "zh" ? `已载入场景「${st.titleZh}」，按 ⌘+Enter 立即生成` : `Loaded "${st.titleEn}" — press ⌘+Enter to generate`);
    return;
  }

  const waveStrip = e.target.closest("[data-wave-seek]");
  if (waveStrip && waveStrip.dataset.waveKind === "sfx") {
    const item = (state.sfxHistory || []).find(x => x.id === waveStrip.dataset.waveSeek);
    if (!item?.audio_url) return;
    const barsBox = waveStrip.querySelector(".qs-wave-bars") || waveStrip;
    const rect = barsBox.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
    if (isIdPlaying(item.id) && Number.isFinite(globalAudio.duration) && globalAudio.duration > 0) {
      globalAudio.currentTime = ratio * globalAudio.duration;
      updateGlobalPlayerUI();
    } else {
      playGlobalAudio({ url: item.audio_url, id: item.id, title: `SFX · ${item.prompt.slice(0, 26)}`, meta: `${Number(item.duration || 0).toFixed(2)}s · Stable Audio 3 MLX`, seekRatio: ratio });
    }
    return;
  }

  const delBtn = e.target.closest("[data-sfx-del]");
  if (delBtn) {
    const delId = delBtn.dataset.sfxDel;
    if (gpCurrent?.id === delId || state.playingId === delId) dismissGlobalAudio();
    state.sfxHistory = (state.sfxHistory || []).filter(x => x.id !== delId);
    saveState(); renderSfxOutputList(); return;
  }

  const pBtn = e.target.closest("[data-sfx-play]");
  if (pBtn) {
    const item = (state.sfxHistory || []).find(x => x.id === pBtn.dataset.sfxPlay);
    if (item) playGlobalAudio({ url: item.audio_url, id: item.id, title: `SFX · ${item.prompt.slice(0, 26)}`, meta: `${Number(item.duration || 0).toFixed(2)}s · Stable Audio 3 MLX` });
    return;
  }

  const reuseBtn = e.target.closest("[data-sfx-reuse]");
  if (reuseBtn) {
    const item = (state.sfxHistory || []).find(x => x.id === reuseBtn.dataset.sfxReuse);
    if (item) {
      const pEl = document.getElementById("sfx-prompt");
      if (pEl) pEl.value = item.prompt || "";
      setSfxDurationUI(item.duration || 5);
      state.sfx.steps = Number(item.steps || 8);
      state.sfx.cfgScale = Number(item.cfg_scale || 1.0);
      state.sfx.negativePrompt = item.negative_prompt || "";
      state.sfx.seed = (item.seed !== null && item.seed !== undefined && item.seed !== "") ? String(item.seed) : "";
      saveState();
      renderSfxWorkshop();
      showToast(state.lang === "zh" ? "✓ 已回填全部参数（步数 / CFG / Seed）" : "✓ Restored all parameters");
    }
    return;
  }

  const dlBtn = e.target.closest("[data-sfx-dl]");
  if (dlBtn) {
    const item = (state.sfxHistory || []).find(x => x.id === dlBtn.dataset.sfxDl);
    if (item?.audio_url) downloadAudioFile(item.audio_url, `${item.id}.wav`);
  }
});

/* ==========================================================================
   GLOBAL KEYBOARD SHORTCUTS (⌘/Ctrl+Enter, Space, 1-4 Arena, Escape)
   ========================================================================== */
function isEditableTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    const bPop = document.getElementById("breeze-tune-popover");
    if (bPop && !bPop.classList.contains("hidden")) {
      closeBreezeTunePopover();
      return;
    }
  }

  // Skip shortcuts if a modal dialog is open
  if (document.querySelector("dialog[open]")) return;

  // ⌘/Ctrl + Enter: Primary Generate in current view
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
    e.preventDefault();
    if (state.activeTab === "studio") {
      if (state.studioMode === "longform") {
        if (state.focusedSegId) runSingleSegRetake(state.focusedSegId);
      } else {
        document.getElementById("btn-qs-generate")?.click();
      }
    } else if (state.activeTab === "sfx") {
      document.getElementById("btn-sfx-generate")?.click();
    }
    return;
  }

  if (isEditableTarget(e.target)) return;

  // Space: Toggle Play / Pause on unified global audio player
  if (e.code === "Space" && gpCurrent?.url && e.target.tagName !== "BUTTON") {
    e.preventDefault();
    document.getElementById("gp-play-btn")?.click();
    return;
  }

  // 1–4: Quick blind audition of top 4 Cast Arena candidates in Quick Studio
  if (["1", "2", "3", "4"].includes(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey && state.activeTab === "studio" && state.studioMode === "quick") {
    const arenaItems = (state.quickHistory || []).filter(x => x.arenaBatchId && !x.arenaPicked);
    const target = arenaItems[Number(e.key) - 1];
    if (target?.audio_url) {
      e.preventDefault();
      playGlobalAudio({ url: target.audio_url, id: target.id, title: target.voiceName, meta: `Arena #${e.key} · ${formatEngineLabel(target.engine)}` });
    }
  }
});

/* ==========================================================================
   FULL BILINGUAL i18n (textContent + placeholder + title + full re-render)
   ========================================================================== */
function applyStaticI18n() {
  document.documentElement.lang = state.lang === "en" ? "en" : "zh-CN";
  document.title = state.lang === "en" ? "Sonora" : "Sonora · 声澜";
  document.querySelectorAll("[data-i18n]").forEach(el => {
    const k = el.getAttribute("data-i18n");
    const val = window.I18N?.[state.lang]?.[k];
    if (val) el.textContent = val;
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(el => {
    const k = el.getAttribute("data-i18n-placeholder");
    const val = window.I18N?.[state.lang]?.[k];
    if (val) el.setAttribute("placeholder", val);
  });
  document.querySelectorAll("[data-i18n-title]").forEach(el => {
    const k = el.getAttribute("data-i18n-title");
    const val = window.I18N?.[state.lang]?.[k];
    if (val) el.setAttribute("title", val);
  });
  document.getElementById("lang-zh")?.setAttribute("aria-pressed", String(state.lang === "zh"));
  document.getElementById("lang-en")?.setAttribute("aria-pressed", String(state.lang === "en"));
}

function setLanguage(lang) {
  state.lang = lang === "en" ? "en" : "zh";
  saveState();
  applyStaticI18n();
  updateEngineUI();
  syncUnifiedBreezeParamsUI();
  syncFxUI();
  renderQuickStudio();
  renderProjectSelect();
  renderCastPanels();
  renderScript();
  renderVoicesPanel();
  renderAdr();
  renderSettingsPanel();
  renderSfxWorkshop();
  updateGlobalPlayerUI();
  syncPlaybackStatesUI();
}

document.getElementById("lang-zh")?.addEventListener("click", () => setLanguage("zh"));
document.getElementById("lang-en")?.addEventListener("click", () => setLanguage("en"));

/* ==========================================================================
   DESKTOP WINDOW DRAG & DOUBLE-CLICK ZOOM (macOS WKWebView + Tauri 2)
   ========================================================================== */
function initDesktopWindowDrag() {
  const INTERACTIVE_SEL = "button, input, select, textarea, a, label, summary, [role='button'], [role='tab'], .breeze-tune-popover, .no-drag";
  const isDragTarget = (el) => Boolean(el && el.closest("[data-drag-region]") && !el.closest(INTERACTIVE_SEL));

  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || !isDragTarget(e.target)) return;
    const tauriWin = window.__TAURI__?.window?.getCurrentWindow;
    if (typeof tauriWin === "function") {
      // Tauri's built-in handler only catches direct hits on [data-tauri-drag-region];
      // handle nested non-interactive children here without double-firing on direct hits.
      if (e.detail === 1 && !e.target.hasAttribute("data-tauri-drag-region")) {
        e.preventDefault();
        tauriWin().startDragging().catch(() => {});
      }
      return;
    }
    const handler = window.webkit?.messageHandlers?.windowAction;
    if (!handler) return;
    e.preventDefault();
    handler.postMessage({ action: "startDrag" });
  });

  document.addEventListener("dblclick", (e) => {
    if (!isDragTarget(e.target)) return;
    const tauriWin = window.__TAURI__?.window?.getCurrentWindow;
    if (typeof tauriWin === "function") {
      if (!e.target.hasAttribute("data-tauri-drag-region")) {
        e.preventDefault();
        tauriWin().toggleMaximize().catch(() => {});
      }
      return;
    }
    const handler = window.webkit?.messageHandlers?.windowAction;
    if (!handler) return;
    e.preventDefault();
    handler.postMessage({ action: "toggleZoom" });
  });
}

/* ==========================================================================
   BOOT SEQUENCE
   ========================================================================== */
if (location.search.includes("desktop=1") || Boolean(window.webkit?.messageHandlers?.saveFile) || Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__)) {
  document.body.classList.add("is-desktop-app");
  const plat = String(navigator.platform || navigator.userAgent || "");
  if (/Mac|Darwin/i.test(plat)) document.body.classList.add("is-macos");
  else if (/Win/i.test(plat)) document.body.classList.add("is-windows");
}
initDesktopWindowDrag();
if (state.studioMode === "sfx") {
  state.activeTab = "sfx";
  state.studioMode = "quick";
}
applyStaticI18n();
syncFxUI();
updateVoicesCountBadge();
updateEngineUI();
syncUnifiedBreezeParamsUI();
renderAdr();
selectTab(document.getElementById(`tab-${state.activeTab || "studio"}`) || document.getElementById("tab-studio"));
checkBackend();
