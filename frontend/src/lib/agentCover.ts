import { CASTING_POOL } from './storage'
import { normalizeAudioUrl } from './audio'
import type { CloudVoice, CoverHistoryItem, LocalVoice, SongHistoryItem } from '../types'

/**
 * Resolve a human display name for an Agent-chosen target voice id (Rule 13: never surface
 * raw internal ids such as `breeze_preset_06` in history / sidebar / media library).
 */
export function resolveAgentVoiceName(
  voiceId: string,
  opts: { isZh: boolean; localVoices?: readonly LocalVoice[]; cloudVoices?: readonly CloudVoice[] },
): string {
  const id = (voiceId || '').trim()
  const fallback = opts.isZh ? '目标音色' : 'Target Voice'
  if (!id) return fallback
  const local = opts.localVoices?.find((v) => v.id === id)
  if (local?.name?.trim()) return local.name.trim()
  const preset = CASTING_POOL.find((v) => v.id === id)
  if (preset) return (opts.isZh ? preset.nameZh : preset.nameEn) || preset.nameZh || preset.nameEn || fallback
  const cloud = opts.cloudVoices?.find((v) => v.id === id || v.voice_id === id)
  const cloudName = cloud?.display_name || cloud?.name
  if (cloudName && cloudName.trim()) return cloudName.trim()
  return fallback
}

/** Build the CoverHistoryItem for an Agent `ai_cover` result (`res.last_generation`). */
export function buildAgentCoverItem(
  lg: Record<string, unknown>,
  opts: {
    runId?: string
    isZh: boolean
    localVoices?: readonly LocalVoice[]
    cloudVoices?: readonly CloudVoice[]
    songHistory?: readonly SongHistoryItem[]
    now?: Date
  },
): CoverHistoryItem {
  const { isZh } = opts
  const sourceAudioUrl = String(lg.source_audio_url || '')
  const normSource = sourceAudioUrl ? normalizeAudioUrl(sourceAudioUrl) : ''
  const sourceSong = normSource
    ? opts.songHistory?.find((s) => normalizeAudioUrl(s.audioUrl) === normSource)
    : undefined
  const sourceTitle = String(
    lg.source_title || lg.title || sourceSong?.title || (isZh ? 'Agent 翻唱' : 'Agent Cover'),
  ).trim()
  const voiceId = String(lg.voice_id || '')
  const rawMode = String(lg.mode || lg.cover_mode || '').trim()
  const mode: CoverHistoryItem['mode'] = rawMode === 'lyric_cover' ? 'lyric_cover' : 'svc'
  return {
    id: `agent-cov-${opts.runId || Date.now().toString(36)}`,
    sourceTitle,
    sourceAudioUrl,
    targetVoiceId: voiceId,
    targetVoiceName: String(lg.voice_name || '').trim()
      || resolveAgentVoiceName(voiceId, { isZh, localVoices: opts.localVoices, cloudVoices: opts.cloudVoices }),
    mode,
    lyrics: String(lg.lyrics || ''),
    audioUrl: normalizeAudioUrl(String(lg.audio_url || '')),
    duration: Number(lg.duration || 0),
    separated: false,
    autoPitchShift: true,
    pitchShift: 0,
    vocalGainDb: 2.5,
    createdAt: (opts.now || new Date()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  }
}
