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
    sectionTitle: e('局域网手机访问', 'LAN Mobile Access'),
    sectionSubtitle: e(
      '手机本地播放与独立创作（电脑提供 AI 算力，音频在手机播放）',
      'Local phone playback & independent creation (PC runs AI, audio plays on phone)',
    ),
    toggleTitle: e('开启局域网手机访问', 'Enable LAN Mobile Access'),
    toggleDesc: e(
      '默认关闭；开启后仅绑定所选私网网卡，手机扫码即可独立使用 Sonora（音频在手机本地播放），关闭或切换网卡将立即断开全部手机连接',
      'Off by default; binds only to the selected private LAN interface so phones can use Sonora independently with local audio playback, revoking all sessions on disable or switch',
    ),
    statusEnabled: e('局域网可访问', 'LAN Accessible'),
    statusDisabled: e('已关闭', 'Disabled'),
    statusSwitching: e('正在切换…', 'Switching…'),
    bindAddressLabel: e('当前绑定地址', 'Bound Address'),
    interfaceLabel: e('绑定网卡', 'Network Interface'),
    interfaceDesc: e(
      '仅限当前局域网内访问，不会对外网开放',
      'Local private network only — never exposed to the public internet',
    ),
    interfacePhysical: e('物理私网', 'Physical LAN'),
    interfaceVirtual: e('虚拟网卡', 'Virtual'),
    interfaceVpn: e('VPN', 'VPN'),
    interfaceRecommended: e('推荐', 'Recommended'),
    interfaceSwitchHint: e(
      '切换网卡将立即作废旧会话与旧二维码',
      'Switching interfaces revokes all existing sessions & QR codes',
    ),
    switchDisabledNoNic: e(
      '当前无可用私网网卡，请先连接 Wi-Fi 或有线网络',
      'Connect to Wi-Fi or Ethernet first to enable',
    ),
    vpnNicWarning: e(
      '当前选中了 VPN 或虚拟网卡（{iface}），同 Wi-Fi 下的手机可能无法访问电脑，建议切回物理局域网网卡。',
      'Selected VPN or virtual interface ({iface}). Phones on the same Wi-Fi may not reach your PC — consider switching to a physical LAN interface.',
    ),
    switchRecommendedNic: e('切回推荐网卡（{iface}）', 'Switch to Recommended ({iface})'),
    noInterfaces: e(
      '未检测到可用的私有局域网 IPv4 网卡，请确认设备已连接 Wi-Fi 或有线局域网。',
      'No usable private IPv4 interface detected. Connect to Wi-Fi or Ethernet first.',
    ),
    loadStatusFailed: e(
      '无法读取局域网手机访问状态，请确认本地服务正常后重试。',
      'Unable to load LAN mobile access status. Check that Sonora is running and retry.',
    ),
    pollStatusFailed: e(
      '状态自动刷新失败，当前显示可能不是最新信息。',
      'Failed to refresh status automatically; displayed info may be outdated.',
    ),
    lastErrorPrefix: e('最近一次连接异常：{msg}', 'Last connection issue: {msg}'),
    actionFailed: e('操作未能完成，请稍后重试。', 'Action could not be completed. Please try again.'),
    qrTitle: e('手机扫码连接', 'Scan to Connect'),
    qrSubtitle: e(
      '一次性配对码，使用后立即失效，不保存长期密钥',
      'One-time pairing code — expires immediately after use',
    ),
    qrCountdown: e('剩余 {time} 有效', 'Expires in {time}'),
    qrExpired: e(
      '一次性配对码已过期或已使用，请点击刷新生成新二维码',
      'Pairing code expired or used — refresh to generate a new QR code',
    ),
    qrInvalidUrl: e('配对链接格式异常，请刷新重试', 'Invalid pairing URL — please refresh'),
    pairCodeTitle: e('一次性配对码（扫码失败时手动输入）', 'One-time pairing code (for manual entry)'),
    copyPairCode: e('复制配对码', 'Copy Code'),
    copiedPairCode: e('已复制一次性配对码', 'One-time pairing code copied'),
    qrTipsTitle: e('连接前避坑提示', 'Quick Connection Tips'),
    qrTipCamera: e(
      '请使用手机系统相机或浏览器扫码（勿用微信扫一扫，微信会限制音频下载与后台播放）',
      'Use your phone camera or browser (avoid WeChat built-in scanner, which limits downloads and background playback)',
    ),
    qrTipWifi: e(
      '请确认手机与电脑连接同一 Wi-Fi，且未连入「访客网络 / AP 隔离」',
      'Ensure phone and PC share the same Wi-Fi without Guest / AP isolation',
    ),
    qrTipVpn: e(
      '若电脑开启了 VPN 或代理，请优先选择物理局域网网卡（如 Wi-Fi / 以太网）',
      'If using a VPN or proxy on PC, choose your physical Wi-Fi or Ethernet interface',
    ),
    refreshQr: e('刷新二维码', 'Refresh QR'),
    copyPairLink: e('复制配对链接', 'Copy Pairing Link'),
    copiedPairLink: e('已复制一次性配对链接', 'One-time pairing link copied'),
    copyFailed: e('复制失败，请直接用手机扫描二维码', 'Copy failed — scan the QR code directly'),
    confirmDisableTitle: e('关闭局域网手机访问？', 'Disable LAN Mobile Access?'),
    confirmDisableMsg: e(
      '当前有 {count} 台已配对手机。关闭后将立即断开全部连接并中止手机端同步，确定要关闭吗？',
      '{count} phone(s) are currently paired. Disabling will disconnect all devices immediately. Continue?',
    ),
    confirmDisableOk: e('确认关闭', 'Disable'),
    confirmSwitchNicTitle: e('切换绑定网卡？', 'Switch Network Interface?'),
    confirmSwitchNicMsg: e(
      '当前有 {count} 台已配对手机。切换网卡至 {ip} 将断开全部已连接设备并作废当前二维码，确定继续吗？',
      '{count} phone(s) are currently paired. Switching to {ip} will disconnect all devices and invalidate the current QR code. Continue?',
    ),
    confirmSwitchNicOk: e('确认切换', 'Switch'),
    confirmKickAllTitle: e('断开全部已配对设备？', 'Disconnect All Paired Devices?'),
    confirmKickAllMsg: e(
      '将立即断开全部 {count} 台手机的连接，后续需要重新扫码或输入配对码才能访问。',
      'All {count} paired phone(s) will be disconnected immediately and must pair again.',
    ),
    confirmKickAllOk: e('断开全部', 'Disconnect All'),
    devicesTitle: e('已连接 / 已配对设备（{count}）', 'Connected / Paired Devices ({count})'),
    devicesEmpty: e(
      '暂无已配对手机。请使用手机相机扫描上方二维码完成连接。',
      'No paired phones yet. Scan the QR code above with your phone camera.',
    ),
    deviceOnline: e('在线', 'Online'),
    devicePaired: e('已配对', 'Paired'),
    deviceLastSeen: e('最近活跃：{time}', 'Last active: {time}'),
    kickDevice: e('断开', 'Disconnect'),
    kickAllDevices: e('断开全部设备', 'Disconnect All'),
    kickedDevice: e('已断开设备「{name}」', 'Disconnected "{name}"'),
    kickedAll: e('已断开全部 {count} 台设备', 'Disconnected all {count} device(s)'),
    enabledToast: e('局域网手机访问已开启（{addr}）', 'LAN Mobile Access enabled ({addr})'),
    disabledToast: e('局域网手机访问已关闭，所有会话已吊销', 'LAN Mobile Access disabled and all sessions revoked'),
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
    generationSynced: e(
      '手机端生成已完成并同步至历史记录：{title}',
      'Mobile generation synced to history: {title}',
    ),
    loadingStatus: e('正在读取局域网手机访问状态…', 'Loading LAN mobile access status…'),
    desktopBridgeOnline: e('电脑端已在线', 'Desktop app connected'),
    // Mobile /remote page copy (independent local phone playback)
    mobileTitle: e('手机本地播放', 'Mobile Local Player'),
    mobileLoading: e('正在连接局域网 Sonora…', 'Connecting to Sonora on LAN…'),
    pairHeading: e('连接局域网 Sonora', 'Connect to Sonora on LAN'),
    pairSubtitle: e(
      '扫描电脑端「引擎与设置 → 偏好」中的一次性二维码即可独立使用 Sonora：电脑提供 AI 生成算力，所有音频直接在手机本地播放。',
      'Scan the one-time QR code in desktop "Engines & Settings → Preferences" to use Sonora independently: your PC runs AI generation while all audio plays locally on your phone.',
    ),
    pairInProgress: e('正在核验一次性配对码…', 'Verifying one-time pairing code…'),
    pairCodeLabel: e('一次性配对码', 'One-time pairing code'),
    pairCodePlaceholder: e('输入配对码或粘贴链接', 'Enter code or paste link'),
    pairCodeHint: e(
      '支持直接输入电脑端显示的一次性配对码，或粘贴完整的配对链接。',
      'Enter the one-time pairing code shown on your PC, or paste the full pairing link.',
    ),
    pairDeviceNameLabel: e('设备名称（可选）', 'Device name (optional)'),
    pairDeviceNamePlaceholder: e('例如：我的手机', 'e.g. My Phone'),
    pairSubmit: e('配对连接', 'Pair & Connect'),
    pairCodeRequired: e('请输入一次性配对码。', 'Please enter a one-time pairing code.'),
    pairCodeInvalid: e(
      '配对码格式不正确，请粘贴电脑端显示的一次性配对码或完整配对链接。',
      'Invalid pairing code format. Paste the one-time code or full pairing link shown on your computer.',
    ),
    pairScrubFailed: e(
      '无法安全擦除地址栏中的一次性配对码，已中止自动配对。请刷新页面或手动输入配对码。',
      'Unable to safely scrub the one-time pairing code from the URL; automatic pairing was aborted. Reload or enter the code manually.',
    ),
    pairFailedDefault: e('配对失败，请确认配对码未过期后重试。', 'Pairing failed. Check that the code has not expired and try again.'),
    pairRateLimited: e('尝试次数过多，请等待 {seconds} 秒后再试。', 'Too many attempts. Try again in {seconds}s.'),
    offlineTitle: e('暂时无法连接局域网服务', 'Unable to reach LAN service'),
    offlineDesc: e(
      '当前局域网连接中断或电脑端服务暂不可达，已保留本地会话状态，请检查 Wi-Fi 后重试。',
      'LAN connection is temporarily unreachable. Your session was not cleared — check Wi-Fi and retry.',
    ),
    offlineChecklistTitle: e('排查建议', 'Troubleshooting'),
    offlineCheck1: e(
      '确认手机与电脑连接同一 Wi-Fi（未连入访客网络或切换至蜂窝流量）',
      'Confirm phone and PC are on the same Wi-Fi (not Guest Wi-Fi or cellular)',
    ),
    offlineCheck2: e(
      '确认电脑端 Sonora 仍在运行且「局域网手机访问」已开启',
      'Confirm Sonora is running on PC with LAN Mobile Access enabled',
    ),
    offlineCheck3: e(
      '若电脑切换了网络或网卡，请改用电脑端新生成的配对码重连',
      'If your PC switched networks or interfaces, reconnect with a new pairing code',
    ),
    offlineRetry: e('重试连接', 'Retry Connection'),
    offlineUsePairCode: e('改用配对码重连', 'Reconnect with Pairing Code'),
    sessionRevokedTitle: e('连接已失效，请重新扫码配对', 'Session expired — please pair again'),
    sessionRevokedDesc: e(
      '当前会话已被电脑端断开、过期或主动退出。为保障安全，请重新扫描电脑端生成的新二维码或输入新配对码。',
      'This session was disconnected on your computer, expired, or signed out. Scan a fresh QR code or enter a new pairing code to reconnect.',
    ),
    logoutAction: e('退出登录', 'Sign Out'),
    logoutConfirmTitle: e('退出手机端连接？', 'Sign Out of Mobile Session?'),
    logoutConfirmDesc: e(
      '退出后将立即停止当前手机播放并清除登录状态，下次使用需要重新扫码或输入配对码。',
      'Signing out will stop playback on this phone immediately and clear your session. You will need to pair again next time.',
    ),
    logoutConfirmOk: e('确认退出', 'Sign Out'),
    logoutConfirmDone: e('已安全退出登录，本地会话状态已清空。', 'Signed out safely and cleared session state.'),
    desktopOnline: e('已连接电脑算力', 'Connected'),
    desktopOffline: e('桌面未打开', 'Desktop Closed'),
    wsDisconnectedBanner: e(
      '与电脑端实时连接已断开，正在尝试重连…',
      'Disconnected from computer — attempting to reconnect…',
    ),
    reconnectNow: e('立即重连', 'Reconnect'),
    desktopClosedBanner: e(
      '电脑端界面当前未打开（手机仍可播放已有成品，新任务将在电脑端打开后同步）',
      'Desktop window is closed (existing tracks remain playable on phone; new tasks sync when desktop reopens)',
    ),
    refreshStatus: e('刷新状态', 'Refresh'),
    phonePlaybackBadge: e('手机本地播放', 'Phone Audio'),
    wsLive: e('实时同步', 'Live'),
    wsReconnecting: e('重连中…', 'Reconnecting…'),
    wsOffline: e('已断开', 'Disconnected'),
    tabPlayer: e('播放器', 'Player'),
    tabTasks: e('任务', 'Tasks'),
    tabCreate: e('创作', 'Create'),
    tabLibrary: e('成品库', 'Library'),
    playerEmptyTitle: e('选择作品在手机本地播放', 'Pick a track to play on phone'),
    playerEmptyHint: e(
      '电脑提供 AI 生成算力，所有音频直接在手机播放；可从下方队列点选或前往「创作」生成新作品。',
      'Your PC runs AI generation while audio plays locally on your phone. Pick a track below or create one in Create.',
    ),
    mobileAutoplayNotice: e('请轻点播放按钮开始', 'Tap Play to start audio playback'),
    audioExpiredRetrying: e(
      '音频链接已过期，正在自动刷新并重新加载…',
      'Audio link expired; refreshing and reloading automatically…',
    ),
    audioPlaybackFailed: e(
      '手机音频加载失败，请刷新成品库后重试。',
      'Failed to play audio on phone. Refresh the library and try again.',
    ),
    audioRetryBtn: e('刷新并重试', 'Refresh & Retry'),
    playOrderList: e('列表循环', 'List Loop'),
    playOrderSingle: e('单曲循环', 'Repeat One'),
    playOrderShuffle: e('随机播放', 'Shuffle'),
    volumeLabel: e('音量', 'Volume'),
    volumeHardwareHint: e(
      '音量请使用手机侧边物理按键调节',
      'Use your phone side buttons to adjust volume',
    ),
    mutedLabel: e('已静音', 'Muted'),
    unmutedLabel: e('未静音', 'Sound On'),
    playlistTitle: e('播放队列（{count}）', 'Queue ({count})'),
    playlistEmpty: e('当前分类暂无可播放作品，可切换分类或前往「创作」生成。', 'No playable tracks here. Switch scope or create one in Create.'),
    scopeSong: e('歌曲', 'Songs'),
    scopeTake: e('配音', 'Voice'),
    scopeSfx: e('音效', 'SFX'),
    scopeAll: e('全部', 'All'),
    nowPlayingTag: e('正在播放', 'Playing'),
    miniPlayerPlaying: e('手机播放中 · 轻点展开', 'Playing on phone · Tap to open'),
    miniPlayerPaused: e('已暂停 · 轻点展开', 'Paused · Tap to open'),
    tasksHeading: e('生成任务队列', 'Generation Task Queue'),
    tasksRefresh: e('刷新任务', 'Refresh Tasks'),
    tasksLoading: e('正在加载任务列表…', 'Loading task queue…'),
    tasksLoadFailed: e('任务列表加载失败，请检查网络连接后重试。', 'Failed to load tasks. Check your connection and retry.'),
    tasksEmpty: e('本会话暂无生成任务，可在「创作」页快速发起。', 'No tasks in this session yet. Start one from the Create tab.'),
    tasksEngineBusy: e(
      '推理引擎当前正忙（电脑端或其他设备正在生成），新提交的任务将按顺序排队。',
      'Inference engine is currently busy (computer or another device). New tasks will queue sequentially.',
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
    createHeading: e('快捷创作', 'Quick Create'),
    presetsLoading: e('正在读取电脑端可用引擎…', 'Checking available engines on your computer…'),
    presetsLoadFailed: e(
      '暂时无法读取电脑端引擎状态，请检查 Wi-Fi 连接后重试。',
      'Unable to check engines on your computer. Check your Wi-Fi connection and retry.',
    ),
    createModeTts: e('快捷配音', 'Quick TTS'),
    createModeSfx: e('快捷音效', 'Quick SFX'),
    createModeSong: e('快捷写歌', 'Quick Song'),
    createUnavailableTitle: e('该引擎当前不可用', 'Engine unavailable'),
    createTtsUnavailable: e(
      '电脑端尚未就绪可用的语音合成引擎，请在电脑端「引擎与设置 → 引擎与模型」安装或配置。',
      'No TTS engine is ready on the host computer. Install or configure one in "Engines & Settings → Engines & Models".',
    ),
    createSfxUnavailable: e(
      '电脑端尚未安装或就绪本地音效引擎，请在电脑端「引擎与设置 → 引擎与模型」安装。',
      'Local SFX engine is not ready on the host computer. Install it in "Engines & Settings → Engines & Models".',
    ),
    createSongUnavailable: e(
      '电脑端尚未安装或就绪本地歌曲引擎，请在电脑端「引擎与设置 → 引擎与模型」安装。',
      'Local song engine is not ready on the host computer. Install it in "Engines & Settings → Engines & Models".',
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
    libraryLoading: e('正在加载成品库…', 'Loading library…'),
    libraryLoadFailed: e('成品库加载失败，请检查网络连接后重试。', 'Failed to load library. Check your connection and retry.'),
    libraryFilterAll: e('全部', 'All'),
    libraryFilterSong: e('歌曲', 'Songs'),
    libraryFilterTake: e('配音', 'Voice'),
    libraryFilterSfx: e('音效', 'SFX'),
    libraryFilterCover: e('翻唱', 'Covers'),
    libraryEmpty: e('当前分类暂无可播放作品。', 'No playable items in this category yet.'),
    libraryPlay: e('播放', 'Play'),
    libraryPlaying: e('播放中', 'Playing'),
    libraryPause: e('暂停', 'Pause'),
    libraryResume: e('继续播放', 'Resume'),
    libraryDownload: e('下载', 'Download'),
    downloading: e('下载中…', 'Downloading…'),
    libraryHandleInvalid: e('音频链接无效，请刷新列表后重试。', 'Invalid audio link. Please refresh the list and try again.'),
    downloadExpiredNotice: e(
      '下载链接已过期，已自动刷新列表，请再次点击下载。',
      'Download link expired; list refreshed — please tap Download again.',
    ),
    downloadFailedNotice: e('下载失败，请检查局域网连接后重试。', 'Download failed — check LAN connection and retry.'),
    errNetwork: e(
      '无法连接到电脑端，请确认手机与电脑在同一 Wi-Fi 且 Sonora 正在运行。',
      'Cannot reach your computer. Make sure both devices are on the same Wi-Fi and Sonora is running.',
    ),
    errSessionExpired: e(
      '连接已失效，请重新扫码或输入配对码。',
      'Session expired. Please scan a fresh QR code or enter a new pairing code.',
    ),
    errForbidden: e(
      '访问被拒绝，请刷新页面或重新配对后再试。',
      'Access denied. Refresh the page or pair again.',
    ),
    errNotFound: e(
      '内容不存在或已过期，请刷新列表后重试。',
      'Item not found or expired. Refresh the list and try again.',
    ),
    errConflictBusy: e(
      '电脑端当前正在执行其他任务，请稍后再试。',
      'Your computer is busy with another task. Please try again shortly.',
    ),
    errRateLimited: e(
      '操作过于频繁，请稍后再试。',
      'Too many requests. Please wait a moment and try again.',
    ),
    errServer: e(
      '电脑端服务暂时异常，请稍后重试；若反复出现请重启电脑端 Sonora。',
      'Computer service encountered a temporary error. Retry or restart Sonora on your PC.',
    ),
    errGeneric: e('操作未能完成，请稍后重试。', 'Request failed. Please try again.'),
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
    errorBoundaryTitle: e('手机端页面遇到异常', 'Mobile Page Error'),
    errorBoundaryDesc: e('点击下方按钮重新加载页面。', 'Tap below to reload the page.'),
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
    // LAN Mobile Access
    remoteToggle: e('开启或关闭局域网手机访问', 'Toggle LAN mobile access'),
    remoteInterfaceSelect: e('选择局域网绑定网卡', 'Select LAN network interface'),
    remoteQrImage: e('局域网手机访问一次性配对二维码', 'One-time LAN mobile pairing QR code'),
    remoteRefreshQr: e('刷新二维码（生成新的一次性配对码）', 'Refresh QR (generate new one-time code)'),
    remoteCopyCode: e('复制配对码（一次性）', 'Copy Code (one-time)'),
    remoteCopyLink: e('复制配对链接（一次性链接）', 'Copy Pairing Link (one-time URL)'),
    remoteKickDevice: e('断开设备 {name}', 'Disconnect device {name}'),
    remoteKickAll: e('断开全部设备（吊销所有已配对会话）', 'Disconnect All (revoke all paired sessions)'),
    // Mobile /remote a11y labels
    remoteBottomNav: e('手机端主导航', 'Mobile main navigation'),
    remoteMainTabs: e('手机端功能切换', 'Mobile workspace views'),
    remoteCreateTabs: e('快捷创作类型切换', 'Quick creation modes'),
    remoteLibraryFilters: e('成品库分类筛选', 'Library category filters'),
    remotePlaylistScope: e('播放队列范围切换', 'Playlist scope filters'),
    remotePrevTrack: e('上一首', 'Previous track'),
    remoteNextTrack: e('下一首', 'Next track'),
    remoteTogglePlay: e('播放或暂停', 'Play or pause'),
    remoteCycleOrder: e('切换播放模式，当前为 {mode}', 'Switch playback mode, currently {mode}'),
    remoteSeekSlider: e('播放进度条', 'Playback seek slider'),
    remoteVolumeSlider: e('手机播放音量调节', 'Phone playback volume slider'),
    remoteToggleMute: e('静音或取消静音', 'Mute or unmute'),
    remoteSwitchTheme: e('切换深色或浅色外观', 'Toggle dark or light theme'),
    remoteSwitchLang: e('EN · 切换为英文界面', '中 · Switch to Chinese'),
    remoteLogout: e('退出当前手机端登录', 'Sign out of mobile session'),
    remoteDismissAlert: e('关闭提示', 'Dismiss alert'),
    remoteDownloadItem: e('下载 {title}', 'Download {title}'),
    remotePlayItem: e('播放 {title}', 'Play {title}'),
    remotePlayingItem: e('播放中 {title}', 'Playing {title}'),
    remotePauseItem: e('暂停 {title}', 'Pause {title}'),
    remoteResumeItem: e('继续播放 {title}', 'Resume {title}'),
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
