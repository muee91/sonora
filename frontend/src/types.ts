import type React from 'react'

export type Locale = 'zh' | 'en'
export type WorkspaceTab = 'studio' | 'sfx' | 'adr' | 'voices' | 'settings'
export type StudioSubMode = 'quick' | 'longform'
export type QuickVoiceMode = 'preset' | 'clone' | 'design'
export type EngineId = 'breeze-tts-2' | 'gemini-3.8-flash-tts'

export interface BreezeInstallState {
  state: 'idle' | 'running' | 'downloading' | 'done' | 'error' | string
  percent?: number
  downloaded_mb?: number
  total_mb?: number
  speed_mbps?: number
  message?: string
  error?: string
}

export interface BreezeStatus {
  ready: boolean
  binary_ready?: boolean
  model_ready?: boolean
  running: boolean
  model_loaded?: boolean
  memory_mb?: number
  external_url?: string
  port?: number
  backend?: string
  device_name?: string
  binary_path?: string
  model_path?: string
  model_size_gb?: number
  install?: BreezeInstallState
  license_note?: string
}

export type SfxTrackType = 'sfx' | 'music' | 'instrument'

export interface SfxModelInfo {
  id: string
  repo_id: string
  label_zh: string
  label_en: string
  desc_zh?: string
  desc_en?: string
  size_gb: number
  installed: boolean
  size_mb?: number
  recommended?: boolean
  capabilities: SfxTrackType[]
}

export interface SfxStatus {
  supported?: boolean
  ready: boolean
  env_ready?: boolean
  model_ready?: boolean
  model_size_gb?: number
  model_id?: string
  active_model_id?: string
  active_model_ready?: boolean
  any_model_installed?: boolean
  installed_models?: string[]
  models?: SfxModelInfo[]
  running: boolean
  model_loaded?: boolean
  memory_mb?: number
  port?: number
  backend?: string
  device_name?: string
  install?: BreezeInstallState
}

export interface WhisperModelInfo {
  id: string
  repo_id?: string
  label_zh: string
  label_en?: string
  desc_zh: string
  desc_en?: string
  size_gb: number
  downloaded: boolean
  actual_gb?: number
}

export interface WhisperStatus {
  package_ready: boolean
  active_model: string
  active_downloaded: boolean
  recommended_model?: string
  recommendation_reason?: string
  hardware?: {
    chip?: string
    ram_gb?: number
    is_apple_silicon?: boolean
  }
  models: WhisperModelInfo[]
  download?: {
    state: 'idle' | 'running' | 'downloading' | 'done' | 'error' | string
    model_id?: string
    percent?: number
    downloaded_mb?: number
    total_mb?: number
    speed_mbps?: number
    message?: string
    error?: string
  }
}

export interface BackendHealth {
  ok: boolean
  checked: boolean
  version?: string
  github_repo?: string
  has_gemini_key: boolean
  masked_gemini_key?: string
  ffmpeg_ready: boolean
  whisper_ready: boolean
  whisper?: WhisperStatus | null
  gemini_transcribe_ready?: boolean
  asr_default?: string
  breeze_ready: boolean
  breeze?: BreezeStatus | null
  sfx_ready: boolean
  sfx?: SfxStatus | null
}

export interface UpdateInfo {
  ok: boolean
  current_version: string
  latest_version: string
  has_update: boolean
  release_url: string
  release_notes?: string
  published_at?: string
  can_one_click_update: boolean
  source?: string
  error?: string
}

export interface FxConfig {
  hpfOn: boolean
  hpfFreq: number
  fadeInMs: number
  deessOn: boolean
  deessAmt: number
  levelOn: boolean
  eqOn: boolean
  eqLow: number
  eqHigh: number
  lufs: '-14' | '-16' | '-23'
}

export interface BreezeSettings {
  guidanceScale: number | null
  seed: string
  guidanceAutoMigrated?: boolean
}

export interface BreezeTuning {
  mode: 'auto' | 'custom'
  cfg: number
  seed: number | null
}

export interface SfxSettings {
  duration: number
  steps: number
  cfgScale: number
  negativePrompt: string
  seed: string
  autoTranslate: boolean
  trackType: SfxTrackType
  normalize: boolean
  sfxNativeZhMigrated?: boolean
}

export interface LlmConfig {
  provider: 'gemini' | 'openai_compat'
  model: string
  base_url: string
  api_key?: string
}

export interface CastingPreset {
  id: string
  num: string
  lang: string
  gender: 'male' | 'female' | 'neutral'
  hasRealAudio: boolean
  isLocalPreset?: boolean
  nameZh: string
  nameEn: string
  age: string
  dur: number
  audio: string | null
  descZh: string
  descEn: string
  persona: string
}

export interface LocalVoice {
  id: string
  name: string
  lang: string
  gender?: 'male' | 'female' | 'neutral'
  refAudio: string
  origRefAudio?: string
  refText: string
  previewAudio?: string
  dur?: number
  desc?: string
  persona?: string
  denoised?: boolean
  denoiseStrength?: 'standard' | 'strong'
  source?: 'clone' | 'design' | 'remix' | 'saved_take'
  createdAt?: string
}

export interface CloudVoice {
  id: string
  voice_id?: string
  name?: string
  display_name?: string
  type?: 'standard' | 'prompted' | 'replicated' | string
  language_code?: string
  language_codes?: string[]
  gender?: string
  pitch?: string
  description?: string
  expire_time?: string
  preview_url?: string
}

export interface QuickTake {
  id: string
  text: string
  style?: string
  voiceId: string
  voiceName: string
  model: EngineId | string
  audioUrl: string
  duration: number
  createdAt: string
  refAudio?: string
  refText?: string
  guidanceScale?: number | null
  seed?: number | null
  isSaved?: boolean
}

export interface SfxHistoryItem {
  id: string
  prompt: string
  effectivePrompt?: string
  negativePrompt?: string
  audioUrl: string
  duration: number
  sampleRate: number
  steps: number
  cfgScale: number
  seed: number | null
  elapsedSec?: number
  createdAt: string
  trackType?: SfxTrackType
  modelId?: string
  normalized?: boolean
}

export interface AdrSegment {
  id: string
  index: number
  start: number
  end: number
  text: string
  orig_text: string
  patched: boolean
}

export interface AdrSession {
  sessionId: string
  origAudioUrl: string
  workingAudioUrl: string
  patchedAudioUrl: string | null
  duration: number
  language: string
  denoised: boolean
  engineUsed?: string
  segments: AdrSegment[]
}

export interface ProjectRole {
  roleId: string
  roleNameZh: string
  roleNameEn: string
  voiceId: string
  color: string
  lang: string
  descZh?: string
  descEn?: string
  previewAudio?: string
  refAudio?: string
  refText?: string
  persona?: string
}

export interface SegmentTake {
  label: string
  note?: string
  dur: number
  audio: string
  seed?: number | null
  synthText?: string
  synthStyle?: string
  synthRoleId?: string
}

export interface ProjectSegment {
  id: string
  title: string
  roleId: string
  style: string
  text: string
  pauseAfter?: number
  selectedTake: number
  takes: SegmentTake[]
}

export interface Project {
  id: string
  nameZh: string
  nameEn: string
  type: 'narration' | 'dialogue'
  lang: string
  cast: ProjectRole[]
  segments: ProjectSegment[]
}

export interface AppState {
  lang: Locale
  activeTab: WorkspaceTab
  studioMode: StudioSubMode
  activeProjectId: string
  model: EngineId
  sampleRate: 24000 | 44100 | 48000
  defaultGapSec: number
  asrEngine: 'auto' | 'local_whisper' | 'gemini_transcribe'
  adrLanguage: 'zh-CN' | 'en-US' | 'auto'
  sidebarCompact: boolean
  inspectorOpen: boolean
  inspectorTab: 'cast' | 'polish'
  voicesTab: 'mine' | 'builtin'
  voicesCompatOnly: boolean
  uiSound: boolean
  playbackVolume: number
  localBreezeVoices: LocalVoice[]
  quickHistory: QuickTake[]
  sfxHistory: SfxHistoryItem[]
  sfx: SfxSettings
  breeze: BreezeSettings
  llm: LlmConfig
  projects: Project[]
  fx: FxConfig
}

export interface AudioTrack {
  id: string
  url: string
  title: string
  subtitle: string
  duration: number
  source: 'quick' | 'longform' | 'voice' | 'sfx' | 'adr'
  meta?: string
  startTime?: number
  stopAt?: number
  onEnded?: () => void
}

export interface PlayerState {
  track: AudioTrack | null
  isPlaying: boolean
  currentTime: number
  duration: number
  playbackRate: number
  error?: string | null
}

export interface ConfirmOptions {
  title: string
  message: string
  okLabel?: string
  cancelLabel?: string
  danger?: boolean
}

export interface StarterRecipe {
  id: string
  title: string
  titleEn: string
  tag: string
  tagEn: string
  mode: QuickVoiceMode
  voiceId: string
  text: string
  textEn: string
  style: string
  styleEn: string
}

export interface ArenaCandidate {
  slot: string
  angle: string
  voice_id: string
  persona: string
  preview_url: string
  ref_audio?: string
  ref_text?: string
  duration: number
  local?: boolean
}

export interface SharedViewProps {
  locale: Locale
  state: AppState
  setState: React.Dispatch<React.SetStateAction<AppState>>
  backend: BackendHealth
  refreshHealth: () => Promise<BackendHealth | null>
  cloudVoices: CloudVoice[]
  cloudVoicesLoading: boolean
  refreshCloudVoices: (force?: boolean) => Promise<void>
  updateInfo: UpdateInfo | null
  setUpdateInfo: React.Dispatch<React.SetStateAction<UpdateInfo | null>>
  player: PlayerState
  onPlayTrack: (track: AudioTrack, seekTime?: number) => void
  onTogglePlay: () => void
  onSeek: (time: number) => void
  onStopPlayback: () => void
  onNotify: (message: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
  confirmDialog: (opts: ConfirmOptions) => Promise<boolean>
  onOpenSettings: (focusKey?: boolean) => void
  onOpenReplicate: () => void
}

export interface VoicesViewProps extends SharedViewProps {
  onUseInQuickStudio: (voiceId: string) => void
  onAddToLongform: (voice: {
    voiceId: string
    name: string
    lang: string
    refAudio?: string
    refText?: string
    previewAudio?: string
    persona?: string
    desc?: string
  }) => void
}

export interface SfxViewProps extends SharedViewProps {}

export interface AdrViewProps extends SharedViewProps {
  adrSession: AdrSession | null
  setAdrSession: React.Dispatch<React.SetStateAction<AdrSession | null>>
}

export interface SettingsViewProps extends SharedViewProps {
  focusKeyNonce: number
  onResetDemoData: () => void
}
