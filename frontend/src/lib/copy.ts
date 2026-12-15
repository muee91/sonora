/**
 * Sonora 全站文案字典（single source of truth for canonical UI terminology / labels）。
 *
 * 规则：
 * - 每个词条同时提供简体中文与英文（`zh` / `en`），中文字符串使用中文标点。
 * - 菜单路径统一写作「引擎与设置 → 引擎与模型」/「引擎与设置 → 偏好」/「引擎与设置 → 关于」。
 * - 产品/模型名保留原名（Breeze-TTS-2、CosyVoice3、Gemini、ModelScope、Hugging Face），不翻译。
 * - 带 `{placeholder}` 的文案用 `fmt()` 填充；占位符必须完整保留。
 * - 可访问名称（aria-label / sr-only / 屏幕阅读器播报）统一放在 `COPY.a11y`，随中英文切换。
 */
export type CopyEntry = { zh: string; en: string }

const e = (zh: string, en: string): CopyEntry => ({ zh, en })

export const COPY = {
  brand: {
    name: e('Sonora · 声澜', 'Sonora'),
    subtitle: e('声澜音频工作台', 'Audio Workstation'),
  },
  nav: {
    create: e('创作', 'Create'),
    library: e('资产', 'Library'),
    studio: e('配音台', 'Studio'),
    song: e('歌曲工坊', 'Song Studio'),
    sfx: e('音效与配乐', 'SFX & BGM'),
    voices: e('声优库', 'Voices'),
    settings: e('引擎与设置', 'Engines & Settings'),
  },
  pages: {
    studio: e('配音台', 'Studio'),
    song: e('歌曲工坊', 'Song Studio'),
    sfx: e('音效与配乐', 'SFX & BGM'),
    adr: e('配音台 · 录音改词', 'Studio · ADR Patch'),
    voices: e('声优库', 'Voices'),
    settings: e('引擎与设置', 'Engines & Settings'),
  },
  studioModes: {
    quick: e('文字转语音', 'Text to Speech'),
    longform: e('长篇剧本', 'Longform Script'),
    vc: e('原声换声', 'Voice Swap'),
    adr: e('录音改词', 'ADR Patch'),
  },
  songModes: {
    song: e('歌词写歌', 'Song Studio'),
    cover: e('AI 翻唱', 'AI Cover'),
    lyric_fix: e('改词纠音', 'Fix Lyrics'),
  },
  sfxTrackTypes: {
    sfx: e('音效 SFX', 'SFX'),
    music: e('氛围垫乐', 'Scoring'),
    instrument: e('乐器 Loop', 'Loop'),
  },
  voicesTabs: {
    mine: e('我的声优', 'My Voices'),
    builtin: e('内置与官方', 'Built-in & Official'),
  },
  settingsTabs: {
    engines: e('引擎与模型', 'Engines & Models'),
    prefs: e('偏好', 'Preferences'),
    about: e('关于', 'About'),
  },
  paths: {
    enginesModels: e('引擎与设置 → 引擎与模型', 'Engines & Settings → Engines & Models'),
    engines: e('引擎与设置', 'Engines & Settings'),
    prefs: e('引擎与设置 → 偏好', 'Engines & Settings → Preferences'),
    about: e('引擎与设置 → 关于', 'Engines & Settings → About'),
  },
  downloadSources: {
    auto: e('自动选择', 'Automatic'),
    autoDesc: e('根据网络自动切换最快源', 'Pick the fastest reachable mirror'),
    cn: e('魔搭（国内源）', 'ModelScope'),
    cnShort: e('魔搭国内源', 'ModelScope'),
    cnDesc: e('中国大陆直连，下载更稳定', 'Direct CN mirror for faster speeds'),
    official: e('Hugging Face', 'Hugging Face'),
    officialDesc: e('海外网络推荐官方源', 'Original upstream repository'),
  },
  engines: {
    breeze: {
      name: e('Breeze-TTS-2', 'Breeze-TTS-2'),
      licenseShort: e('仅非商研究', 'Non-commercial research only'),
      licenseNotice: e(
        'Breeze-TTS-2 权重仅限非商业研究使用；商用交付请切换 CosyVoice3 或 Gemini。',
        'Breeze-TTS-2 weights are non-commercial only; switch to CosyVoice3 or Gemini for commercial work.',
      ),
    },
    cosyvoice3: {
      name: e('CosyVoice3', 'CosyVoice3'),
      licenseShort: e('Apache-2.0 可商用', 'Apache-2.0 commercial use'),
    },
    gemini: {
      name: e('Gemini 云端', 'Gemini Cloud'),
      cloudLabel: e('Gemini 云端', 'Gemini Cloud'),
    },
  },
  actions: {
    cancel: e('取消', 'Cancel'),
    confirm: e('确定', 'Confirm'),
    close: e('关闭', 'Close'),
    delete: e('删除', 'Delete'),
    retry: e('重试', 'Retry'),
    skip: e('跳过', 'Skip'),
    browse: e('更改', 'Change'),
    open: e('打开', 'Open'),
    save: e('保存', 'Save'),
    downloadMp3: e('下载 MP3', 'Download MP3'),
    downloadWav: e('下载 WAV', 'Download WAV'),
    export: e('导出', 'Export'),
    exportWav: e('WAV（无损 · 文字标签）', 'WAV (lossless · tags)'),
    exportMp3: e('MP3 320k（含封面）', 'MP3 320k (cover)'),
    exportFlac: e('FLAC（无损 · 含封面）', 'FLAC (lossless · cover)'),
    loadingWorkspace: e('正在加载工作台…', 'Loading workspace…'),
  },
  quick: {
    emptyHintSteps: e(
      '① 在左侧输入或粘贴台词  ② 点右下角「生成语音」  ③ 试听后点「下载 MP3」',
      '1) Type or paste your script on the left  2) Click Generate Voice  3) Audition and Download MP3',
    ),
    readyMissingBreeze: e(
      '本机还没有 Breeze-TTS-2 语音模型（约 5.1 GB）。请先到「{path}」下载，或切换到 Gemini 云端。',
      'Breeze-TTS-2 speech model (~5.1 GB) is not installed. Download it in "{path}", or switch to Gemini Cloud.',
    ),
    readyMissingCosy: e(
      '本机还没有 CosyVoice3 声音模型。请先到「{path}」下载，或切换到 Breeze-TTS-2 / Gemini 云端。',
      'CosyVoice3 model is not installed. Download it in "{path}", or switch to Breeze-TTS-2 / Gemini Cloud.',
    ),
    readyMissingGemini: e(
      '尚未配置 Gemini API Key。请到「{path}」填写，或切换到本地 Breeze-TTS-2。',
      'Gemini API Key is not configured. Add it in "{path}", or switch to local Breeze-TTS-2.',
    ),
    engineNotReady: e('语音引擎尚未就绪，请先到设置里安装模型或配置 Key。', 'Speech engine is not ready. Install a model or configure a key in Settings first.'),
    ctaDownloadBreeze: e('还缺 Breeze-TTS-2 语音模型（约 5.1 GB）· 前往「{path}」下载 →', 'Breeze-TTS-2 model missing (~5.1 GB) · Install in {path} →'),
    ctaDownloadCosy: e('还缺 CosyVoice3 模型 · 去「{path}」下载 →', 'CosyVoice3 missing · Install in {path} →'),
    ctaConfigureGemini: e('还未配置 Gemini API Key · 前往「{path}」填写 →', 'Gemini API Key missing · Configure in {path} →'),
    primaryCtaDownloadBreeze: e('先下载配音模型（约 5.1 GB）', 'Get the speech model (5.1 GB)'),
    primaryCtaConfigureGemini: e('去配置 Gemini Key', 'Configure Gemini Key'),
    primaryCtaGenerate: e('生成语音', 'Generate Voice'),
    longScriptWarning: e(
      '台词较长（{count} 字），整段合成可能超时或语气变差。',
      'Long script ({count} chars) may time out or degrade delivery.',
    ),
    longScriptLink: e('去「长篇剧本」自动分段 →', 'Use Longform Studio →'),
    exported: e('已导出 {format} 到：{path}', 'Exported {format} to {path}'),
    exportFailed: e('导出失败：{msg}', 'Export failed: {msg}'),
  },
  onboarding: {
    title: e('欢迎使用 Sonora · 声澜', 'Welcome to Sonora'),
    intro: e(
      '本地离线的 AI 配音、歌曲与音效工作台。做第一条旁白只要三步：① 在左侧输入台词 ② 点「生成语音」 ③ 试听后点「下载 MP3」。',
      'Local-first AI voiceover, music and SFX studio. First voiceover in 3 steps: type your script, click Generate, then Download MP3.',
    ),
    ready: e('语音引擎已就绪，可以直接开始配音。', 'Speech engine is ready — you can start right away.'),
    missing: e(
      '还差一步：本机还没有语音模型。推荐下载 Breeze-TTS-2（约 5.1 GB，一次性，之后可离线使用）；也可以改用 Gemini 云端语音（需填写 API Key）。',
      'One step left: no speech model yet. Download Breeze-TTS-2 (~5.1 GB, one-time, offline afterwards) or configure a Gemini API Key.',
    ),
    getModel: e('去下载配音模型', 'Get the speech model'),
    advancedToggle: e('保存位置与下载线路（可选，默认即可）', 'Save locations & download source (optional)'),
    saveFolders: e('保存目录设置', 'Save folders'),
    downloadSourceTitle: e('模型下载线路', 'Model download source'),
    skip: e('跳过', 'Skip'),
    openModelSettings: e('先看模型设置', 'Open model settings'),
    primaryCta: e('开始做第一条配音', 'Make my first voiceover'),
    pathsUnavailable: e('暂时无法读取目录设置，请稍后在「{path}」里修改', 'Path settings unavailable; change later in {path}'),
    sourceSaved: e('下载线路已保存', 'Download source saved'),
    foldersSaved: e('目录已保存', 'Folders saved'),
    foldersSavedRestart: e('目录已保存，重启 Sonora 后生效', 'Folders saved — restart Sonora to apply'),
    noFolderChanges: e('目录未改动', 'No folder changes'),
  },
  settings: {
    quickBreezeTitle: e('只想做文字转语音？', 'Just need text-to-speech?'),
    quickBreezeBody: e(
      '只需下载 Breeze-TTS-2 语音模型（约 5.1 GB，一次性，之后可离线使用），其它模型都可以跳过。',
      'Download only Breeze-TTS-2 (~5.1 GB, one-time, then offline). Everything else is optional.',
    ),
    quickBreezeCta: e('下载 Breeze-TTS-2（约 5.1 GB）', 'Download Breeze-TTS-2 (5.1 GB)'),
    quickBreezeDownloading: e('下载中 {percent}%', 'Downloading {percent}%'),
    quickBreezeStarted: e(
      '已开始下载 Breeze-TTS-2 语音模型（约 5.1 GB），下方可查看进度',
      'Started downloading Breeze-TTS-2 (~5.1 GB); progress shown below',
    ),
    keyStoredNote: e(
      '第三方 API Key 已保存到本机 .env（仅当前用户可读，不会上传）',
      '3rd-party API Key saved to local .env (owner-readable only, never uploaded)',
    ),
  },
  errors: {
    installVcModel: e('请先在「{path}」下载 CosyVoice3 原声换声模型', 'Install the CosyVoice3 voice-swap model in {path} first'),
  },
  a11y: {
    sidebarNav: e('主导航', 'Main navigation'),
    themeGroup: e('外观主题', 'Appearance theme'),
    commandPalette: e('打开命令面板', 'Open command palette'),
    collapseSidebar: e('收起为仅图标栏', 'Collapse to icons'),
    expandSidebar: e('展开侧边栏', 'Expand sidebar'),
    switchEngine: e('切换全局语音引擎', 'Switch global voice engine'),
    // Tab lists (role=tablist need a name so readers announce what the tabs switch)
    studioModeTabs: e('配音工作模式', 'Studio workspace modes'),
    quickVoiceModeTabs: e('声音来源模式', 'Voice source modes'),
    longformInspectorTabs: e('剧本检查器分区', 'Script inspector sections'),
    songModeTabs: e('歌曲工作模式', 'Song workspace modes'),
    songStageTabs: e('歌曲创作方式', 'Song creation mode'),
    songOpTabs: e('歌曲编辑操作', 'Song edit operation'),
    songEngineTabs: e('歌曲生成引擎', 'Song generation engine'),
    sfxTypeTabs: e('音效类型', 'SFX track types'),
    voicesLibraryTabs: e('声优库分区', 'Voice library sections'),
    settingsTabs: e('设置分区', 'Settings sections'),
    coverModeTabs: e('翻唱素材模式', 'Cover input modes'),
    coverStemTabs: e('翻唱分轨切换', 'Cover stem switcher'),
    providerTabs: e('LLM 服务提供方', 'LLM provider'),
    adrAbTabs: e('录音改词 A/B 对比', 'ADR original / patched comparison'),
    adrLangTabs: e('录音改词识别语种', 'ADR transcript language'),
    // Player / audio dock
    play: e('播放', 'Play'),
    pause: e('暂停', 'Pause'),
    audioScrubber: e('全局播放进度', 'Global playback scrubber'),
    volume: e('音量', 'Volume'),
    // Lists / destructive controls
    deletePreset: e('删除预设', 'Delete preset'),
    deleteTake: e('删除这条作品', 'Delete take'),
    deleteCover: e('删除这条翻唱', 'Delete cover'),
    closeDialog: e('关闭弹窗', 'Close dialog'),
    closeInspector: e('关闭检查器', 'Close inspector'),
    // Form fields
    toneInstruction: e('语气或情绪指令', 'Delivery style or emotion'),
    voiceSearch: e('搜索声优', 'Search voices'),
    voiceAudition: e('试听台词', 'Audition line'),
    cloneName: e('克隆声优名称', 'Cloned voice name'),
    cloneRefTranscript: e('参考音频台词（可手动校对）', 'Reference audio transcript (editable)'),
    batchPaste: e('批量粘贴文稿', 'Batch paste script'),
    segmentStyle: e('第 {index} 句语气', 'Delivery cue for line {index}'),
    segmentText: e('第 {index} 句台词', 'Script line {index}'),
    referenceTranscript: e('参考音台词', 'Reference transcript'),
    referenceTranscriptOptional: e('参考音台词（可选校对）', 'Reference transcript (optional)'),
    storageModels: e('模型目录', 'Models folder'),
    storageWorkspace: e('作品与缓存目录', 'Workspace folder'),
    storageExports: e('默认导出目录', 'Default export folder'),
    songStylePrompt: e('风格与编曲描述', 'Style and arrangement prompt'),
    lyricsInput: e('歌词内容', 'Lyrics'),
    lyricLineEdit: e('编辑第 {index} 句歌词', 'Edit lyric line {index}'),
    sfxPrompt: e('音效描述', 'SFX prompt'),
    bpm: e('每分钟节拍数 (BPM)', 'Tempo (BPM)'),
    bpmField: e('BPM 数值', 'BPM value'),
  },
} as const

export type CopyTree = typeof COPY

/** Resolve an entry for a language (`'zh'`/`'en'`) or a boolean `isZh` flag. */
export function txt(entry: CopyEntry, lang: 'zh' | 'en' | string | boolean | null | undefined): string {
  if (typeof lang === 'boolean') return lang ? entry.zh : entry.en
  return lang === 'en' ? entry.en : entry.zh
}

/** Fill `{name}` placeholders in a copy template. Missing values keep the placeholder visible. */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name]
    return value === undefined ? match : String(value)
  })
}

/** Flatten the dictionary into `{ key, zh, en }` rows (used by tests and docs generation). */
export function flattenCopy(tree: unknown = COPY, prefix = ''): { key: string; zh: string; en: string }[] {
  const out: { key: string; zh: string; en: string }[] = []
  if (tree && typeof tree === 'object') {
    const rec = tree as Record<string, unknown>
    if (typeof rec.zh === 'string' && typeof rec.en === 'string') {
      out.push({ key: prefix, zh: rec.zh, en: rec.en })
      return out
    }
    for (const [k, v] of Object.entries(rec)) {
      out.push(...flattenCopy(v, prefix ? `${prefix}.${k}` : k))
    }
  }
  return out
}
