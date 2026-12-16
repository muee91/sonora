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
  remote: {
    sectionTitle: e('局域网手机控制', 'LAN Mobile Remote'),
    sectionSubtitle: e('手机扫码遥控播放与快捷生成', 'Scan QR on phone for remote playback & quick generate'),
    toggleTitle: e('开启局域网手机控制', 'Enable LAN Mobile Remote'),
    toggleDesc: e(
      '默认关闭；开启后仅绑定所选私网网卡，关闭或切换网卡将立即断开全部手机连接',
      'Off by default; binds only to the selected private LAN interface and revokes all sessions on disable or switch',
    ),
    statusEnabled: e('局域网可访问', 'LAN Accessible'),
    statusDisabled: e('已关闭', 'Disabled'),
    statusSwitching: e('正在切换…', 'Switching…'),
    bindAddressLabel: e('当前绑定地址', 'Bound Address'),
    interfaceLabel: e('绑定网卡', 'Network Interface'),
    interfaceDesc: e(
      '仅列出本机私网 IPv4 接口，禁止绑定 0.0.0.0',
      'Lists local private IPv4 interfaces only; never binds 0.0.0.0',
    ),
    interfacePhysical: e('物理私网', 'Physical LAN'),
    interfaceVirtual: e('虚拟网卡', 'Virtual'),
    interfaceVpn: e('VPN', 'VPN'),
    interfaceRecommended: e('推荐', 'Recommended'),
    interfaceSwitchHint: e(
      '切换网卡将立即作废旧会话与旧二维码',
      'Switching interfaces revokes all existing sessions & QR codes',
    ),
    noInterfaces: e(
      '未检测到可用的私有局域网 IPv4 网卡，请确认设备已连接 Wi-Fi 或有线局域网。',
      'No usable private IPv4 interface detected. Connect to Wi-Fi or Ethernet first.',
    ),
    qrTitle: e('手机扫码配对', 'Scan to Pair'),
    qrSubtitle: e(
      '一次性配对码，扫码核销即焚，不含长效凭据',
      'One-time pairing code burned on use; never embeds long-lived tokens',
    ),
    qrCountdown: e('剩余 {time} 有效', 'Expires in {time}'),
    qrExpired: e(
      '一次性配对码已过期或已核销，请点击刷新生成新二维码',
      'Pairing code expired or used — refresh to generate a new QR code',
    ),
    qrInvalidUrl: e('配对链接格式异常，请刷新重试', 'Invalid pairing URL — please refresh'),
    refreshQr: e('刷新二维码', 'Refresh QR'),
    copyPairLink: e('复制配对链接', 'Copy Pairing Link'),
    copiedPairLink: e('已复制一次性配对链接', 'One-time pairing link copied'),
    copyFailed: e('复制失败，请直接用手机扫描二维码', 'Copy failed — scan the QR code directly'),
    devicesTitle: e('已连接 / 已配对设备（{count}）', 'Connected / Paired Devices ({count})'),
    devicesEmpty: e(
      '暂无已配对手机。请使用手机相机扫描上方二维码完成配对。',
      'No paired phones yet. Scan the QR code above with your phone camera.',
    ),
    deviceOnline: e('在线', 'Online'),
    devicePaired: e('已配对', 'Paired'),
    deviceLastSeen: e('最近活跃：{time}', 'Last active: {time}'),
    kickDevice: e('断开', 'Disconnect'),
    kickAllDevices: e('断开全部设备', 'Disconnect All'),
    kickedDevice: e('已断开设备「{name}」', 'Disconnected "{name}"'),
    kickedAll: e('已断开全部 {count} 台设备', 'Disconnected all {count} device(s)'),
    enabledToast: e('局域网手机控制已开启（{addr}）', 'LAN Mobile Remote enabled ({addr})'),
    disabledToast: e('局域网手机控制已关闭，所有会话已吊销', 'LAN Mobile Remote disabled and all sessions revoked'),
    switchedInterfaceToast: e(
      '已切换绑定网卡至 {addr}，旧会话与二维码已作废',
      'Switched interface to {addr}; previous sessions & QR revoked',
    ),
    refreshedQrToast: e('已生成新的一次性配对二维码', 'Generated a new one-time pairing QR code'),
    securityTitle: e('局域网安全与防火墙提示', 'LAN Security & Firewall Notice'),
    securityHttpNotice: e(
      '局域网 HTTP 仅限受信任私有网络使用，不提供端到端加密，不用时建议关闭。',
      'LAN HTTP is for trusted private networks only and does not provide end-to-end encryption. Turn it off when not in use.',
    ),
    securityFirewallNotice: e(
      '首次开启若弹出系统防火墙提示，请选择「仅私有网络」放行。',
      'If a system firewall prompt appears on first enable, allow access on "Private networks" only.',
    ),
    gestureRequired: e(
      '请先在桌面端点击一次界面以解锁音频播放（浏览器自动播放策略限制）。',
      'Click anywhere in the desktop app once to unlock audio playback (browser autoplay policy).',
    ),
    generationSynced: e(
      '手机端生成已完成并同步至历史记录：{title}',
      'Mobile generation synced to history: {title}',
    ),
    loadingStatus: e('正在读取局域网遥控状态…', 'Loading LAN remote status…'),
    desktopBridgeOnline: e('桌面桥接已就绪', 'Desktop bridge ready'),
    // Mobile /remote page copy
    mobileTitle: e('手机遥控', 'Mobile Remote'),
    mobileLoading: e('正在连接 Sonora 局域网遥控…', 'Connecting to Sonora LAN Remote…'),
    pairHeading: e('配对到桌面端 Sonora', 'Pair with Desktop Sonora'),
    pairSubtitle: e(
      '请使用手机相机扫描桌面端「引擎与设置 → 偏好」中的一次性二维码，或手动输入配对码。',
      'Scan the one-time QR code in desktop "Engines & Settings → Preferences", or enter the pairing code below.',
    ),
    pairInProgress: e('正在核验一次性配对码…', 'Verifying one-time pairing code…'),
    pairCodeLabel: e('一次性配对码', 'One-time pairing code'),
    pairCodePlaceholder: e('粘贴或输入桌面端显示的一次性配对码', 'Paste or enter the one-time pairing code'),
    pairDeviceNameLabel: e('设备名称（可选）', 'Device name (optional)'),
    pairDeviceNamePlaceholder: e('例如：我的手机', 'e.g. My Phone'),
    pairSubmit: e('配对连接', 'Pair & Connect'),
    pairCodeRequired: e('请输入一次性配对码。', 'Please enter a one-time pairing code.'),
    pairScrubFailed: e(
      '无法安全擦除地址栏中的一次性配对码，已中止自动配对。请刷新页面或手动输入配对码。',
      'Unable to safely scrub the one-time pairing code from the URL; automatic pairing was aborted. Reload or enter the code manually.',
    ),
    pairFailedDefault: e('配对失败，请确认配对码未过期后重试。', 'Pairing failed. Check that the code has not expired and try again.'),
    pairRateLimited: e('尝试次数过多，请等待 {seconds} 秒后再试。', 'Too many attempts. Try again in {seconds}s.'),
    offlineTitle: e('暂时无法连接桌面端', 'Unable to reach desktop'),
    offlineDesc: e(
      '当前局域网连接中断或桌面服务暂不可达，已保留本地会话状态，请检查 Wi-Fi 后重试。',
      'LAN connection is temporarily unreachable. Your session was not cleared — check Wi-Fi and retry.',
    ),
    offlineRetry: e('重试连接', 'Retry Connection'),
    sessionRevokedTitle: e('连接已失效，请重新扫码配对', 'Session expired — please pair again'),
    sessionRevokedDesc: e(
      '当前会话已被桌面端断开、过期或主动退出。为保障安全，请重新扫描桌面端生成的新二维码。',
      'This session was disconnected on desktop, expired, or signed out. Scan a fresh QR code on desktop to reconnect.',
    ),
    logoutAction: e('退出登录', 'Sign Out'),
    logoutConfirmDone: e('已安全退出登录，本地会话状态已清空。', 'Signed out safely and cleared session state.'),
    desktopOnline: e('桌面端在线', 'Desktop Online'),
    desktopOffline: e('桌面端离线', 'Desktop Offline'),
    wsLive: e('实时同步', 'Live'),
    wsReconnecting: e('重连中…', 'Reconnecting…'),
    wsOffline: e('已断开', 'Disconnected'),
    tabPlayer: e('播控', 'Player'),
    tabTasks: e('队列', 'Queue'),
    tabCreate: e('生成', 'Create'),
    tabLibrary: e('成品库', 'Library'),
    playerEmptyTitle: e('桌面端当前未播放作品', 'Nothing playing on desktop'),
    playerEmptyHint: e('可从下方歌单点播，或在桌面端开始播放。', 'Pick a track from the playlist below or start playback on desktop.'),
    playOrderList: e('列表循环', 'List Loop'),
    playOrderSingle: e('单曲循环', 'Repeat One'),
    playOrderShuffle: e('随机播放', 'Shuffle'),
    volumeLabel: e('音量', 'Volume'),
    mutedLabel: e('已静音', 'Muted'),
    unmutedLabel: e('未静音', 'Sound On'),
    playlistTitle: e('精简歌单（{count}）', 'Playlist ({count})'),
    playlistEmpty: e('暂无歌曲，可前往「生成」创作或等待桌面端同步。', 'No songs yet. Create one in Create or wait for desktop sync.'),
    nowPlayingTag: e('正在播放', 'Playing'),
    mixerSectionTitle: e('分轨调音台', 'Stem Mixer'),
    mixerModeBadge: e('分轨混音模式', 'Stem Mixer Mode'),
    mixerModeHint: e(
      '主播放区当前直接控制分轨混音播放与进度；如需切回单曲播放，请在桌面端退出分轨混音。',
      'Primary controls currently drive stem mixer playback and seek; exit stem mixer on desktop to return to track playback.',
    ),
    mixerMuteShort: e('静音', 'Mute'),
    mixerSoloShort: e('独奏', 'Solo'),
    commandFailed: e('播控指令未成功执行：{msg}', 'Playback command failed: {msg}'),
    desktopOfflineHint: e('桌面端当前离线，请保持桌面端 Sonora 窗口开启。', 'Desktop is offline. Keep the desktop Sonora window open.'),
    tasksHeading: e('远程任务队列', 'Remote Task Queue'),
    tasksRefresh: e('刷新队列', 'Refresh Queue'),
    tasksEmpty: e('本会话暂无生成任务，可在「生成」页快速发起。', 'No tasks in this session yet. Start one from the Create tab.'),
    tasksEngineBusy: e(
      '推理引擎当前正忙（桌面端或其他设备正在生成），新提交的任务将按顺序排队。',
      'Inference engine is currently busy (desktop or another session). New tasks will queue sequentially.',
    ),
    tasksAddonTitle: e('当前模型推理进度', 'Active Model Progress'),
    tasksStepCount: e('第 {step} / {total} 步', 'Step {step} / {total}'),
    tasksStatusQueued: e('排队中', 'Queued'),
    tasksStatusRunning: e('生成中', 'Running'),
    tasksStatusCompleted: e('已完成', 'Completed'),
    tasksStatusFailed: e('失败', 'Failed'),
    tasksStatusCancelled: e('已取消', 'Cancelled'),
    tasksCancel: e('取消任务', 'Cancel Task'),
    tasksCancelling: e('正在取消…', 'Cancelling…'),
    tasksCancelledNotice: e('已取消任务：{title}', 'Cancelled task: {title}'),
    tasksSubmittedNotice: e('已提交至队列：{title}', 'Submitted to queue: {title}'),
    createHeading: e('快捷生成', 'Quick Generate'),
    createModeTts: e('快捷配音', 'Quick TTS'),
    createModeSfx: e('快捷音效', 'Quick SFX'),
    createModeSong: e('快捷写歌', 'Quick Song'),
    createUnavailableTitle: e('该引擎当前不可用', 'Engine unavailable'),
    createTtsUnavailable: e(
      '桌面端尚未就绪可用的语音合成引擎，请在桌面端「引擎与设置 → 引擎与模型」安装或配置。',
      'No TTS engine is ready on desktop. Install or configure one in desktop "Engines & Settings → Engines & Models".',
    ),
    createSfxUnavailable: e(
      '桌面端尚未安装或就绪本地音效引擎，请在桌面端「引擎与设置 → 引擎与模型」安装。',
      'Local SFX engine is not ready on desktop. Install it in desktop "Engines & Settings → Engines & Models".',
    ),
    createSongUnavailable: e(
      '桌面端尚未安装或就绪本地歌曲引擎，请在桌面端「引擎与设置 → 引擎与模型」安装。',
      'Local song engine is not ready on desktop. Install it in desktop "Engines & Settings → Engines & Models".',
    ),
    ttsTextLabel: e('配音台词', 'Script Text'),
    ttsTextPlaceholder: e('输入要合成的旁白或对话台词（最多 900 字）', 'Enter narration or dialogue script (max 900 chars)'),
    ttsVoiceLabel: e('选择音色', 'Voice'),
    ttsStyleLabel: e('语气风格（可选）', 'Style / Emotion (optional)'),
    ttsStylePlaceholder: e('例如：沉稳克制、温暖轻快', 'e.g. calm, warm, upbeat'),
    ttsSubmit: e('提交配音任务', 'Queue Voiceover'),
    sfxPromptLabel: e('音效描述', 'SFX Description'),
    sfxPromptPlaceholder: e('例如：雨滴敲打玻璃窗，远处隐约雷声', 'e.g. Raindrops tapping on glass window with distant thunder'),
    sfxTypeLabel: e('素材类型', 'Track Type'),
    sfxDurationLabel: e('时长（{sec} 秒）', 'Duration ({sec}s)'),
    sfxSubmit: e('提交音效任务', 'Queue SFX'),
    songTitleLabel: e('歌曲标题（可选）', 'Song Title (optional)'),
    songTitlePlaceholder: e('例如：晚风电台', 'e.g. Midnight Breeze'),
    songStyleLabel: e('曲风与编曲描述', 'Style & Arrangement Prompt'),
    songStylePlaceholder: e('例如：温暖治愈民谣，清澈人声，木吉他与轻鼓点', 'e.g. Warm acoustic folk ballad, clear vocal, guitar and soft drums'),
    songInstrumentalLabel: e('纯音乐模式（无歌词）', 'Instrumental Only (No Lyrics)'),
    songLyricsLabel: e('歌词内容', 'Lyrics'),
    songLyricsPlaceholder: e('[主歌]\n微风吹过今晚的街角…', '[Verse]\nEvening breeze across the quiet street…'),
    songLyricsRequired: e('非纯音乐模式下请填写歌词。', 'Please enter lyrics or enable instrumental mode.'),
    songDurationLabel: e('目标时长', 'Target Duration'),
    songLanguageLabel: e('演唱语种', 'Vocal Language'),
    songSubmit: e('提交写歌任务', 'Queue Song'),
    submitting: e('提交中…', 'Submitting…'),
    libraryHeading: e('成品库', 'Library'),
    libraryRefresh: e('刷新列表', 'Refresh'),
    libraryFilterAll: e('全部', 'All'),
    libraryFilterSong: e('歌曲', 'Songs'),
    libraryFilterTake: e('配音', 'Voice'),
    libraryFilterSfx: e('音效', 'SFX'),
    libraryFilterCover: e('翻唱', 'Covers'),
    libraryEmpty: e('当前分类暂无可试听作品。', 'No playable items in this category yet.'),
    libraryAudition: e('手机试听', 'Listen Here'),
    libraryAuditionPlaying: e('当前试听', 'Listening'),
    libraryPlayOnDesktop: e('桌面播放', 'Play on Desktop'),
    libraryDownload: e('下载', 'Download'),
    libraryAuditionBarTitle: e('手机试听', 'Phone Audition'),
    libraryHandleInvalid: e('资源句柄无效，已拦截加载。', 'Blocked invalid media resource handle.'),
    auditionExpiredNotice: e(
      '试听链接已过期或失效，正在自动刷新成品列表。',
      'Audition link expired or failed; refreshing library automatically.',
    ),
    downloadExpiredNotice: e(
      '下载链接已过期，已自动刷新列表，请再次点击下载。',
      'Download link expired; list refreshed — please tap Download again.',
    ),
    downloadFailedNotice: e('下载失败，请检查局域网连接后重试。', 'Download failed — check LAN connection and retry.'),
    kindSong: e('歌曲', 'Song'),
    kindSfx: e('音效', 'SFX'),
    kindTake: e('配音', 'Voice'),
    kindCover: e('翻唱', 'Cover'),
    langZh: e('中文', 'Chinese'),
    langEn: e('英文', 'English'),
    langJa: e('日语', 'Japanese'),
    langKo: e('韩语', 'Korean'),
    langAuto: e('自动', 'Auto'),
    themeLight: e('浅色主题', 'Light Theme'),
    themeDark: e('深色主题', 'Dark Theme'),
    switchLang: e('切换中英文', 'Switch Language'),
    errorBoundaryTitle: e('手机遥控页遇到异常', 'Mobile Remote Error'),
    errorBoundaryDesc: e('点击下方按钮重新加载页面。', 'Tap below to reload the remote page.'),
    errorBoundaryReload: e('重新加载', 'Reload'),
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
    // LAN Mobile Remote
    remoteToggle: e('开启或关闭局域网手机控制', 'Toggle LAN mobile remote control'),
    remoteInterfaceSelect: e('选择局域网绑定网卡', 'Select LAN network interface'),
    remoteQrImage: e('局域网手机控制一次性配对二维码', 'One-time LAN remote pairing QR code'),
    remoteRefreshQr: e('刷新二维码（生成新的一次性配对码）', 'Refresh QR (generate new one-time code)'),
    remoteCopyLink: e('复制配对链接（一次性链接）', 'Copy Pairing Link (one-time URL)'),
    remoteKickDevice: e('断开设备 {name}', 'Disconnect device {name}'),
    remoteKickAll: e('断开全部设备（吊销所有已配对会话）', 'Disconnect All (revoke all paired sessions)'),
    // Mobile /remote a11y labels
    remoteBottomNav: e('手机遥控主导航', 'Mobile remote navigation'),
    remoteMainTabs: e('手机遥控功能切换', 'Mobile remote views'),
    remoteCreateTabs: e('快捷生成类型切换', 'Quick generation modes'),
    remoteLibraryFilters: e('成品库分类筛选', 'Library category filters'),
    remotePrevTrack: e('上一首', 'Previous track'),
    remoteNextTrack: e('下一首', 'Next track'),
    remoteTogglePlay: e('播放或暂停', 'Play or pause'),
    remoteCycleOrder: e('切换播放模式，当前为 {mode}', 'Switch playback mode, currently {mode}'),
    remoteSeekSlider: e('播放进度条', 'Playback seek slider'),
    remoteVolumeSlider: e('桌面音量调节', 'Desktop volume slider'),
    remoteToggleMute: e('静音或取消静音', 'Mute or unmute'),
    remoteSwitchTheme: e('切换深色或浅色外观', 'Toggle dark or light theme'),
    remoteSwitchLang: e('EN · 切换为英文界面', '中 · Switch to Chinese'),
    remoteLogout: e('退出当前手机遥控登录', 'Sign out of mobile remote'),
    remoteDismissAlert: e('关闭提示', 'Dismiss alert'),
    remoteAuditionAudio: e('手机试听播放器：{title}', 'Phone audition player: {title}'),
    remoteCloseAudition: e('关闭手机试听条', 'Close phone audition player'),
    remoteDownloadItem: e('下载 {title}', 'Download {title}'),
    remoteAuditionItem: e('手机试听 {title}', 'Listen Here: {title}'),
    remoteAuditionPlayingItem: e('当前试听 {title}', 'Listening: {title}'),
    remotePlayDesktopItem: e('桌面播放 {title}', 'Play on Desktop: {title}'),
    remoteCancelTask: e('取消任务 {title}', 'Cancel Task: {title}'),
    remoteSongInstrumentalToggle: e('开启或关闭纯音乐模式', 'Toggle instrumental mode'),
    remoteSfxTrackTypes: e('选择音效素材类型', 'Select SFX track type'),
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
