import type React from 'react'
import type { AddonEngine } from './lib/songEngines'

export type Locale = 'zh' | 'en'
export type ThemeMode = 'dark' | 'light' | 'system'
export type WorkspaceTab = 'studio' | 'song' | 'sfx' | 'adr' | 'voices' | 'settings' | 'library' | 'tasks'
export type TabId = WorkspaceTab
export type StudioSubMode = 'quick' | 'longform' | 'vc' | 'adr'
export type StudioMode = StudioSubMode
export type SongSubMode = 'song' | 'cover' | 'lyric_fix'
export type MusicSubMode = 'sfx' | 'song' | 'cover'
export type SettingsTab = 'engines' | 'prefs' | 'about'
export type SettingsFocusTarget =
  | 'engines'
  | 'models'
  | 'breeze'
  | 'cosyvoice3'
  | 'fish_s2_pro'
  | 'indextts25'
  | 'voxcpm2'
  | 'mossformer2_se_48k'
  | 'sheetsage2'
  | 'muscriptor_large'
  | 'beats'
  | 'soulx_singer_svs'
  | 'vevo2'
  | 'seed_vc'
  | 'stable_audio_medium_f16'
  | 'stable_audio_small_music_f16'
  | 'stable_audio_small_sfx_f16'
  | 'magenta_rt2'
  | 'magenta_rt3'
  | 'stable_audio_f16'
  | 'sfx'
  | 'song'
  | 'cover'
  | 'asr'
  | 'llm'
  | 'api'
  | 'remote'
  | 'storage'
  | 'updates'
export type SongModelId = AddonEngine | 'ace_music_f16' | 'yue2' | 'yue2_ftw_v2' | 'mulacover' | 'heartmula'
export type AsrModelId = 'qwen3_asr' | 'qwen3_asr_1_7b'
export type CoverModelId =
  | 'soulx_singer_svc'
  | 'soulx_singer_svc_f16'
  | 'yingmusic_singer_plus'
  | 'yingmusic_singer_plus_f32'
  | 'vevo2'
  | 'seed_vc'
  | 'stable_audio_medium_f16'
  | 'stable_audio_small_music_f16'
  | 'stable_audio_small_sfx_f16'
export type QuickVoiceMode = 'preset' | 'clone' | 'design'
export type EngineId =
  | 'breeze-tts-2'
  | 'cosyvoice3-tts'
  | 'fish-s2-pro'
  | 'indextts-2.5'
  | 'voxcpm2'
  | 'gemini-3.8-flash-tts'
  | 'gemini-3.8-flash-lite-tts'
  | (string & {})
export type AsrEngine = 'auto' | 'qwen3_asr' | 'gemini_transcribe' | 'openai_transcribe'
export type LicenseTier = 'commercial' | 'community_commercial' | 'non_commercial'
export type AddonId =
  | 'cosyvoice3_vc'
  | 'fish_s2_pro'
  | 'fish_s2_pro_bf16'
  | 'indextts25'
  | 'voxcpm2'
  | 'voice_isolator'
  | 'mossformer2_se_48k'
  | 'mossformer2_sr_48k'
  | 'mel_band_roformer'
  | 'bs_roformer_6stem'
  | 'bs_roformer_6stem_f32'
  | 'qwen3_asr'
  | 'qwen3_asr_1_7b'
  | 'ace_step'
  | 'ace_step_q8'
  | 'ace_step_base_q8'
  | 'ace_step_xl_turbo_q8dit'
  | 'ace_step_xl_sft_q8dit'
  | 'ace_music'
  | 'ace_music_f16'
  | 'ace_music_q4'
  | 'yue2'
  | 'yue2_ftw_v2'
  | 'mulacover'
  | 'sheetsage2'
  | 'muscriptor_large'
  | 'muscriptor_medium'
  | 'magenta_rt2'
  | 'magenta_rt3'
  | 'heartmula'
  | 'soulx_singer_svc'
  | 'soulx_singer_svc_f16'
  | 'soulx_singer_svs'
  | 'rosvot'
  | 'yingmusic_singer_plus'
  | 'yingmusic_singer_plus_f32'
  | 'vevo2'
  | 'seed_vc'
  | 'stable_audio_medium_f16'
  | 'stable_audio_small_music_f16'
  | 'stable_audio_small_sfx_f16'

export interface AddonModelInfo {
  id: AddonId
  family: string
  task: string
  label_zh: string
  label_en: string
  desc_zh: string
  desc_en: string
  size_gb: number
  installed: boolean
  size_mb?: number
  partial_mb?: number
  ready: boolean
  loaded?: boolean
  install?: AddonsInstallState | null
  license_tier?: LicenseTier
  license_label_zh?: string
  license_label_en?: string
  license_note?: string
}

export interface AddonsInstallState {
  state: 'idle' | 'queued' | 'running' | 'downloading' | 'cancelled' | 'done' | 'error' | string
  addon_id?: string
  percent?: number
  downloaded_mb?: number
  total_mb?: number
  speed_mbps?: number
  eta_sec?: number | null
  message?: string
  error?: string
}

export interface AddonsStatus {
  binary_ready: boolean
  binary_version?: string
  binary_target_version?: string
  binary_v098_ready?: boolean
  running: boolean
  memory_mb?: number
  loaded_model_id?: string
  installed_addons?: string[]
  asr_model?: AsrModelId
  song_model?: SongModelId
  cover_model?: CoverModelId
  addons: AddonModelInfo[]
  install?: AddonsInstallState
  installs?: Record<string, AddonsInstallState>
  active_downloads?: number
  queued_downloads?: number
  total_speed_mbps?: number
}

export interface BreezeInstallState {
  state: 'idle' | 'running' | 'downloading' | 'done' | 'error' | string
  stage?: string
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
  binary_version?: string
  binary_target_version?: string
  binary_up_to_date?: boolean
  model_ready?: boolean
  running: boolean
  model_loaded?: boolean
  f16_ready?: boolean
  active_precision?: string
  audio_conditioning?: {
    active_precision?: string
    f16_ready?: boolean
    installed_f16_models?: string[]
  }
  audio_conditioning_ready?: boolean
  legacy_mlx_cache_mb?: number
  memory_mb?: number
  external_url?: string
  port?: number
  backend?: string
  device_name?: string
  binary_path?: string
  model_path?: string
  model_size_gb?: number
  model_variant?: 'q8_0' | 'bf16' | string
  available_variants?: string[]
  install?: BreezeInstallState
  license_tier?: LicenseTier
  license_label_zh?: string
  license_label_en?: string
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
  q8_installed?: boolean
  q8_size_gb?: number
  gguf_f16_installed?: boolean
  gguf_f16_size_gb?: number
  installed: boolean
  size_mb?: number
  recommended?: boolean
  capabilities: SfxTrackType[]
  max_duration?: number
  license_tier?: LicenseTier
  license_label_zh?: string
  license_label_en?: string
  license_note?: string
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
  max_duration?: number
  running: boolean
  model_loaded?: boolean
  f16_ready?: boolean
  active_precision?: string
  audio_conditioning?: {
    active_precision?: string
    f16_ready?: boolean
    installed_f16_models?: string[]
  }
  audio_conditioning_ready?: boolean
  legacy_mlx_cache_mb?: number
  memory_mb?: number
  port?: number
  backend?: string
  device_name?: string
  install?: BreezeInstallState
  license_tier?: LicenseTier
  license_label_zh?: string
  license_label_en?: string
  license_note?: string
}

export interface LocalLlmTierInfo {
  id: string
  label_zh: string
  label_en: string
  desc_zh?: string
  desc_en?: string
  filename: string
  size_gb: number
  size_bytes?: number
  min_ram_gb?: number
  recommended?: boolean
  installed?: boolean
  active?: boolean
}

export interface LocalLlmStatus {
  binary_ready: boolean
  binary_version?: string
  installed: boolean
  ready: boolean
  running: boolean
  memory_mb?: number
  model_size_gb?: number
  partial_mb?: number
  model_label_zh?: string
  model_label_en?: string
  active_tier?: string
  tiers?: LocalLlmTierInfo[]
  install?: AddonsInstallState | null
  license_tier?: LicenseTier
  license_label_zh?: string
  license_label_en?: string
  license_note?: string
}

export interface BeatTrackerStatus {
  installed: boolean
  ready: boolean
  running?: boolean
  size_mb?: number
  onnxruntime_ready?: boolean
  install?: AddonsInstallState | null
  license_tier?: LicenseTier
  license_label_zh?: string
  license_label_en?: string
}

export interface BeatGridData {
  beats: number[]
  downbeats: number[]
  bpm: number
  meter: string
}

export interface SystemProfile {
  ok: boolean
  platform: string
  arch: string
  total_ram_gb: number | null
  ram_tier: 'low' | 'mid' | 'high' | 'unknown'
  chip_label: string
  disk_free_gb: number
  disk_total_gb: number
}

export interface StorageBreakdownItem {
  folder: string
  orphan_count: number
  orphan_mb: number
}

export interface StorageStats {
  ok: boolean
  total_audio_mb: number
  referenced_count: number
  referenced_mb: number
  recent_protected_count: number
  recent_protected_mb: number
  orphan_count: number
  orphan_mb: number
  models_gb: number
  disk_free_gb: number
  models_free_gb?: number
  breakdown: StorageBreakdownItem[]
}

export interface StoragePathsInfo {
  ok: boolean
  config_file: string
  models_dir: string
  workspace_dir: string
  export_dir: string
  active_models_dir: string
  active_workspace_dir: string
  default_models_dir: string
  default_workspace_dir: string
  default_export_dir: string
  models_source: 'env' | 'custom' | 'default'
  workspace_source: 'env' | 'custom' | 'default'
  export_source: 'env' | 'custom' | 'default'
  auto_save_to_export_dir: boolean
  models_gb: number
  workspace_mb: number
  models_free_gb: number
  workspace_free_gb: number
  export_free_gb: number
  restart_required: boolean
  is_frozen: boolean
  migrated?: {
    models?: { files: number; gb: number; backup_dir: string }
    workspace?: { files: number; mb: number; backup_dir: string }
  }
}

export interface StorageCleanupResponse {
  ok: boolean
  deleted_count: number
  failed_count: number
  freed_mb: number
  trashed_count?: number
  trash_dir?: string
  trash_retention_days?: number
  stats: StorageStats
}

export interface LocalLlmDiscoverResponse {
  ok: boolean
  ollama: Array<{ name: string; base_url: string }>
  lmstudio: Array<{ name: string; base_url: string }>
}

export interface BackendHealth {
  ok: boolean
  checked: boolean
  version?: string
  github_repo?: string
  has_gemini_key: boolean
  masked_gemini_key?: string
  has_openai_key?: boolean
  openai_api_key_masked?: string
  openai_transcribe_ready?: boolean
  cover_gen_providers?: Array<'gemini' | 'openai'>
  cover_models?: {
    gemini: string[]
    openai: string[]
  }
  openai_llm_models?: string[]
  has_llm_api_key?: boolean
  llm_api_key_masked?: string
  llm_key_hosts?: string[]
  pid?: number
  launcher_pid?: number
  instance_id?: string
  ffmpeg_ready: boolean
  gemini_transcribe_ready?: boolean
  asr_default?: string
  breeze_ready: boolean
  breeze?: BreezeStatus | null
  sfx_ready: boolean
  sfx?: SfxStatus | null
  vc_ready?: boolean
  voice_isolator_ready?: boolean
  qwen3_asr_ready?: boolean
  auto_evict_idle_models?: boolean
  idle_unload_minutes?: number
  download_source?: 'auto' | 'cn' | 'official'
  asr_model?: AsrModelId
  song_ready?: boolean
  stems_6_ready?: boolean
  sheetsage2_ready?: boolean
  yue2_ready?: boolean
  mulacover_ready?: boolean
  cosyvoice3_tts_ready?: boolean
  fish_s2_pro_ready?: boolean
  indextts25_ready?: boolean
  voxcpm2_ready?: boolean
  mossformer2_se_48k_ready?: boolean
  mossformer2_sr_48k_ready?: boolean
  mel_band_roformer_ready?: boolean
  cover_ready?: boolean
  soulx_ready?: boolean
  soulx_svs_ready?: boolean
  rosvot_ready?: boolean
  yingmusic_ready?: boolean
  vevo2_ready?: boolean
  seed_vc_ready?: boolean
  muscriptor_ready?: boolean
  beats_ready?: boolean
  beats?: BeatTrackerStatus | null
  song_model?: SongModelId
  cover_model?: CoverModelId
  addons?: AddonsStatus | null
  ace_step_ready?: boolean
  bs_roformer_ready?: boolean
  default_tts_model?: string
  tts_models?: string[]
  local_llm_ready?: boolean
  local_llm?: LocalLlmStatus | null
}

export interface IncomingSongFixPayload {
  id?: string
  audioUrl: string
  title: string
  lyrics: string
  stylePrompt?: string
  language?: string
  duration?: number
  bpm?: number
  keyscale?: string
  timesignature?: string
  lyricTimings?: LyricTimingLine[]
  lyricTimingMode?: 'asr' | 'estimated'
  initialLineIndex?: number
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
  is_git_repo?: boolean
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

export interface AddonTaskStatus {
  active: boolean
  task_type: string
  model_id: string
  step: number
  total_steps: number
  percent: number
  stage: string
  elapsed_sec: number
  preview_url?: string
  preview_seconds?: number
  error?: string
}

export interface BreezeSettings {
  guidanceScale: number | null
  seed: string
  guidanceAutoMigrated?: boolean
  tightRhythm?: boolean
  polyphoneFixEnabled?: boolean
  polyphoneRules?: Record<string, string>
  loraPath?: string
  loraScale?: number
}

export interface BreezeTuning {
  mode: 'auto' | 'custom'
  cfg: number
  seed: number | null
  tightRhythm?: boolean
  polyphoneFixEnabled?: boolean
  polyphoneRules?: Record<string, string>
  loraPath?: string
  loraScale?: number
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
  loopCrossfade?: boolean
  sfxNativeZhMigrated?: boolean
  sfxAutoTranslateV2Migrated?: boolean
}

export type LlmProvider = 'local_llm' | 'gemini' | 'openai' | 'openai_compat'

export interface LlmConfig {
  provider: LlmProvider
  model: string
  base_url: string
  api_key?: string
  providerModels?: Partial<Record<LlmProvider, string>>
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
  source?: 'clone' | 'design' | 'remix' | 'saved_take' | 'singer'
  group?: string
  moodTag?: string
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
  persona?: string
  gender?: 'male' | 'female' | 'neutral'
  lang?: string
  source?: 'preset' | 'clone' | 'design'
  cosySpeed?: number
  ultimateClone?: boolean
  preferBf16?: boolean
  emotionMode?: 'none' | 'text' | 'audio' | 'vector'
  emotionText?: string
  emotionAudioUrl?: string
  emotionAlpha?: number
  emotionVector?: number[]
}

export interface SfxHistoryItem {
  accompaniment?: { sourceDb?: number; backingDb?: number; sourceUrl: string; name: string; role: string; style: string }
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
  loopCrossfade?: boolean
}

export interface VcHistoryItem {
  id: string
  audioUrl: string
  sourceAudioUrl: string
  targetVoiceId: string
  targetVoiceName: string
  duration: number
  speed: number
  steps?: number
  seed?: number
  preclean?: boolean
  engine?: string
  vcRoute?: string
  sourceName?: string
  elapsedSec?: number
  createdAt: string
  isSaved?: boolean
}

export interface LyricTimingLine {
  index: number
  start: number
  end: number
  matched?: boolean
}

export interface SongAlignResult {
  mode: 'asr' | 'estimated'
  timings: LyricTimingLine[]
  matched_lines?: number
  total_lines?: number
  refined_lines?: number
  fallback_reason?: string
  warning?: string
}

export interface SongSelfCheckResult {
  issues: string[]
  message_zh: string
  message_en: string
}

export interface DefaultSongMetadata {
  artist: string
  album: string
  year: string
  genre: string
  comment: string
  coverUrl?: string
}

export interface SongHistoryItem {
  aceTuning?: import('./data/songPromptLibrary').AceTuning
  id: string
  title?: string
  artist?: string
  album?: string
  year?: string
  genre?: string
  comment?: string
  coverUrl?: string
  audioUrl: string
  stylePrompt: string
  lyrics: string
  lyricTimings?: LyricTimingLine[]
  lyricTimingMode?: 'asr' | 'estimated'
  modelId: string
  stepLm?: string
  stepDit?: string
  stepVae?: string
  yue2Mode?: 'full' | 'melody' | 'off'
  language: string
  duration: number
  route?: 'text2music' | 'cover' | 'repaint' | 'extend' | 'complete'
  instrumental?: boolean
  bpm?: number | null
  keyscale?: string
  timesignature?: string
  negativePrompt?: string
  infiniteMode?: boolean
  temperature?: number
  seed?: number | null
  targetVoiceName?: string
  elapsedSec?: number
  createdAt: string
  vocalsUrl?: string
  instrumentalUrl?: string
  abcScore?: string
  stems?: SongStemItem[]
  rating?: 'like' | 'dislike'
}

export interface SongStemItem {
  id: string
  label_zh: string
  label_en: string
  url: string
}

export interface CoverHistoryItem {
  id: string
  audioUrl: string
  vocalsOnlyUrl?: string
  instrumentalUrl?: string
  sourceAudioUrl: string
  targetVoiceId: string
  targetVoiceName: string
  sourceTitle?: string
  mode?: 'svc' | 'lyric_cover'
  lyrics?: string
  modelId?: string
  vevo2Route?: string
  separated: boolean
  autoPitchShift: boolean
  pitchShift: number
  vocalGainDb: number
  numSteps?: number
  guidanceScale?: number
  seed?: number | null
  duration: number
  elapsedSec?: number
  createdAt: string
}

export interface AdrWord {
  text: string
  start: number
  end: number
}

export interface AdrSegment {
  id: string
  index: number
  start: number
  end: number
  text: string
  orig_text: string
  patched: boolean
  words?: AdrWord[]
}

export interface AdrSession {
  sessionId: string
  sourceName?: string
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
  emotionText?: string
  emotionAlpha?: number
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
  dialogueMaster?: {
    audioUrl: string
    duration: number
    singlePass: boolean
    model?: string
    createdAt?: string
  } | null
}

export interface CustomStylePreset {
  id: string
  name: string
  prompt: string
}

export interface CustomCuePreset {
  id: string
  label: string
  tag: string
}

export interface StylePresetItem {
  id: string
  labelZh: string
  labelEn: string
  promptZh: string
  promptEn: string
  category: 'emotion' | 'scene' | 'dialect'
}

export interface VocalCueItem {
  labelZh: string
  labelEn: string
  tag: string
  category: 'emotion' | 'breath' | 'action' | 'emphasis' | 'english'
}

export interface RecentEntry {
  kind: 'song' | 'project' | 'sfx' | 'quick' | 'cover' | 'vc'
  id: string
  label: string
  coverUrl?: string
  trackType?: string
  usedAt: number
}

export interface AppState {
  lang: Locale
  theme: ThemeMode
  activeTab: WorkspaceTab
  studioMode: StudioSubMode
  songSubMode: SongSubMode
  musicSubMode: MusicSubMode
  activeProjectId: string
  model: EngineId
  sampleRate: 24000 | 44100 | 48000
  defaultGapSec: number
  asrEngine: AsrEngine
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
  vcHistory: VcHistoryItem[]
  sfxHistory: SfxHistoryItem[]
  songHistory: SongHistoryItem[]
  coverHistory: CoverHistoryItem[]
  sfx: SfxSettings
  breeze: BreezeSettings
  llm: LlmConfig
  projects: Project[]
  fx: FxConfig
  adrSession?: AdrSession | null
  customStylePresets?: CustomStylePreset[]
  customCuePresets?: CustomCuePreset[]
  defaultSongMetadata?: DefaultSongMetadata
  recentItems?: RecentEntry[]
  onboardingCompleted?: boolean
  cloneConsentAcked?: boolean
}

export interface AudioTrack {
  id: string
  url: string
  title: string
  subtitle: string
  artist?: string
  album?: string
  year?: string
  genre?: string
  comment?: string
  coverUrl?: string
  duration: number
  source: 'quick' | 'vc' | 'longform' | 'voice' | 'sfx' | 'song' | 'cover' | 'adr'
  meta?: string
  prompt?: string
  lyrics?: string
  abcScore?: string
  language?: string
  lyricTimings?: LyricTimingLine[]
  lyricTimingMode?: 'asr' | 'estimated'
  lyricsOpenNonce?: number
  startTime?: number
  stopAt?: number
  loop?: boolean
  fromQueue?: boolean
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

export interface NotifyAction {
  label: string
  onClick: () => void
}

export interface CoverGenRequest {
  targetType: 'song' | 'default'
  songId?: string
  provider: 'gemini' | 'openai'
  model?: string
  title: string
  stylePrompt?: string
  lyrics?: string
  customPrompt?: string
}

export type SongScoreAction =
  | {
      kind: 'use_score'
      score: string
      songId?: string
      title?: string
      lyrics?: string
      stylePrompt?: string
      instrumental?: boolean
      language?: string
      duration?: number
      nonce: number
    }
  | {
      kind: 'retake_bar'
      songId: string
      title: string
      abcPrefix: string
      bar: number
      lyrics?: string
      stylePrompt?: string
      instrumental?: boolean
      language?: string
      nonce: number
    }

export interface SharedViewProps {
  onTaskResult?: (result: import('./lib/mediaLibrary').TaskResult) => void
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
  onNotify: (
    message: string,
    tone?: 'default' | 'success' | 'warning' | 'error',
    action?: NotifyAction,
  ) => void
  confirmDialog: (opts: ConfirmOptions) => Promise<boolean>
  onOpenSettings: (target?: boolean | SettingsFocusTarget) => void
  onOpenReplicate: () => void
  incomingSong?: { audioUrl: string; title: string; duration?: number } | null
  onClearIncomingSong?: () => void
  onSendToBacking?: (url: string, name: string, duration: number) => void
  onSendSongToCover?: (audioUrl: string, title: string, duration?: number) => void
  incomingSongFix?: IncomingSongFixPayload | null
  onClearIncomingSongFix?: () => void
  onSendSongToLyricFix?: (payload: IncomingSongFixPayload) => void
  onSaveSongAbc?: (songId: string, abc: string) => void
  generatingCoverKeys?: Record<string, boolean>
  onGenerateCover?: (req: CoverGenRequest) => Promise<string | null>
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

export interface SfxViewProps extends SharedViewProps {
  retryInput?: import('./lib/mediaLibrary').SfxRetry | null
  consumeRetry?: (input:null) => void
  backingInput?: { sourceUrl: string; name: string } | null
  onBackingInputChange?: (input: null) => void
  onStatusChange?: (status: { busy: boolean; uploading: boolean; sourceUrl: string; progress: string }) => void
  muted?: boolean
  isActiveView?: boolean
  agentOpen?: boolean
  onAgentOpenChange?: (open: boolean) => void
}

export interface AdrViewProps extends SharedViewProps {
  adrSession: AdrSession | null
  setAdrSession: React.Dispatch<React.SetStateAction<AdrSession | null>>
}

export interface SettingsFocusRequest {
  target: SettingsFocusTarget | null
  nonce: number
}

export interface SettingsViewProps extends SharedViewProps {
  focusKeyNonce: number
  focusRequest?: SettingsFocusRequest | null
  onResetDemoData: () => void
  onOpenOnboarding?: () => void
  activeSubTab?: SettingsTab
  onChangeSubTab?: (tab: SettingsTab) => void
  remoteEnabled?: boolean
  onRemoteEnabledChange?: (enabled: boolean) => void
}

export interface RemoteNetworkInterface {
  ip: string
  interface: string
  label: string
  is_virtual: boolean
  is_vpn: boolean
  is_cgnat: boolean
  is_default_route: boolean
  recommended: boolean
  priority: number
}

export interface RemoteSessionInfo {
  session_id: string
  device_name: string
  client_ip: string
  created_at: number
  last_seen_at: number
  ws_connected: boolean
}

export interface RemoteStatusResponse {
  ok: boolean
  enabled: boolean
  bind_ip: string | null
  port: number | null
  url: string | null
  pairing_url: string | null
  pairing_code: string | null
  pairing_expires_in: number
  desktop_connected: boolean
  active_sessions: number
  sessions: RemoteSessionInfo[]
  interfaces: RemoteNetworkInterface[]
  preferred_ip: string | null
  default_port: number
  last_error: string | null
}

export interface RemoteRevokeSessionsResponse {
  ok: boolean
  revoked_count: number
  active_sessions: number
}

export interface RemoteRevokeSessionResponse {
  ok: boolean
  revoked_session_id: string
  active_sessions: number
}
