import type { LocalVoice } from '../types'

const SHARE_PREFIX = 'SONORA-V1'
const MAX_SHARE_CODE_LEN = 4096

export interface VoiceSharePayload {
  v: 1
  name: string
  lang: string
  gender?: 'male' | 'female' | 'neutral'
  desc?: string
  persona?: string
  group?: string
  moodTag?: string
  refText?: string
  source?: 'clone' | 'design' | 'remix' | 'saved_take' | 'singer'
}

function fnv1aHex(str: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

function utf8ToBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToUtf8(b64url: string): string {
  const padLen = (4 - (b64url.length % 4)) % 4
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen)
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

/**
 * Encodes text-only voice design/metadata into a compact copy-paste share code with checksum.
 * Note: cloned reference WAV audio cannot fit into a short text code — use .sonora-voice packs for audio.
 */
export function encodeVoiceShareCode(voice: Partial<LocalVoice> & { name: string }): string {
  const cleanName = voice.name.trim().slice(0, 80)
  if (!cleanName) {
    throw new Error('Voice name is required')
  }
  const payload: VoiceSharePayload = {
    v: 1,
    name: cleanName,
    lang: (voice.lang || 'zh-CN').slice(0, 24),
    gender:
      voice.gender === 'male' || voice.gender === 'female' || voice.gender === 'neutral'
        ? voice.gender
        : 'neutral',
    ...(voice.desc?.trim() ? { desc: voice.desc.trim().slice(0, 300) } : {}),
    ...(voice.persona?.trim() ? { persona: voice.persona.trim().slice(0, 400) } : {}),
    ...(voice.group?.trim() ? { group: voice.group.trim().slice(0, 40) } : {}),
    ...(voice.moodTag?.trim() ? { moodTag: voice.moodTag.trim().slice(0, 40) } : {}),
    ...(voice.refText?.trim() ? { refText: voice.refText.trim().slice(0, 400) } : {}),
    ...(voice.source ? { source: voice.source } : {}),
  }
  const body = utf8ToBase64Url(JSON.stringify(payload))
  const chk = fnv1aHex(body)
  return `${SHARE_PREFIX}.${body}.${chk}`
}

export function decodeVoiceShareCode(rawCode: string): VoiceSharePayload {
  const cleaned = rawCode.trim().replace(/\s+/g, '')
  if (!cleaned) {
    throw new Error('请先粘贴分享码')
  }
  if (cleaned.length > MAX_SHARE_CODE_LEN) {
    throw new Error('分享码过长，请确认内容完整')
  }
  const parts = cleaned.split('.')
  if (parts.length !== 3 || parts[0] !== SHARE_PREFIX) {
    throw new Error('分享码格式不正确（应以 SONORA-V1. 开头）')
  }
  const [, body, chk] = parts
  if (!body || !chk || fnv1aHex(body) !== chk.toLowerCase()) {
    throw new Error('分享码校验失败，请检查是否复制完整')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(base64UrlToUtf8(body))
  } catch {
    throw new Error('分享码内容损坏，无法解析')
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('分享码数据无效')
  }
  const obj = parsed as Record<string, unknown>
  if (obj.v !== 1 || typeof obj.name !== 'string' || !obj.name.trim()) {
    throw new Error('不支持的分享码版本或缺少音色名称')
  }
  const gender =
    obj.gender === 'male' || obj.gender === 'female' || obj.gender === 'neutral'
      ? obj.gender
      : 'neutral'
  const source =
    obj.source === 'clone' ||
    obj.source === 'design' ||
    obj.source === 'remix' ||
    obj.source === 'saved_take' ||
    obj.source === 'singer'
      ? obj.source
      : 'design'
  return {
    v: 1,
    name: obj.name.trim().slice(0, 80),
    lang: typeof obj.lang === 'string' && obj.lang.trim() ? obj.lang.trim().slice(0, 24) : 'zh-CN',
    gender,
    desc: typeof obj.desc === 'string' ? obj.desc.slice(0, 300) : undefined,
    persona: typeof obj.persona === 'string' ? obj.persona.slice(0, 400) : undefined,
    group: typeof obj.group === 'string' ? obj.group.slice(0, 40) : undefined,
    moodTag: typeof obj.moodTag === 'string' ? obj.moodTag.slice(0, 40) : undefined,
    refText: typeof obj.refText === 'string' ? obj.refText.slice(0, 400) : undefined,
    source,
  }
}
