import type { SfxTrackType } from '../types'

/**
 * Piecewise non-linear duration slider mapping (0..100 -> seconds).
 * Gives ~10x finer precision in the everyday 1-30s range while still reaching 380s:
 *   - 0..45%  -> 1..30s   (0.5s step)
 *   - 45..75% -> 30..120s (1s step)
 *   - 75..100% -> 120..max (5s step)
 */
export function sliderPosToDuration(pos: number, maxDuration: number): number {
  const maxD = Math.max(1, Number(maxDuration) || 120)
  const p = Math.max(0, Math.min(100, Number(pos) || 0))
  if (maxD <= 30) {
    const raw = 1 + (p / 100) * (maxD - 1)
    return Math.min(maxD, Math.max(1, Math.round(raw * 2) / 2))
  }
  if (maxD <= 120) {
    if (p <= 60) {
      const raw = 1 + (p / 60) * 29
      return Math.round(raw * 2) / 2
    }
    const raw = 30 + ((p - 60) / 40) * (maxD - 30)
    return Math.min(maxD, Math.round(raw))
  }
  if (p <= 45) {
    const raw = 1 + (p / 45) * 29
    return Math.round(raw * 2) / 2
  }
  if (p <= 75) {
    const raw = 30 + ((p - 45) / 30) * 90
    return Math.round(raw)
  }
  const raw = 120 + ((p - 75) / 25) * (maxD - 120)
  return Math.min(maxD, Math.round(raw / 5) * 5)
}

export function durationToSliderPos(duration: number, maxDuration: number): number {
  const maxD = Math.max(1, Number(maxDuration) || 120)
  const d = Math.max(1, Math.min(maxD, Number(duration) || 1))
  if (maxD <= 30) {
    return maxD === 1 ? 0 : ((d - 1) / (maxD - 1)) * 100
  }
  if (maxD <= 120) {
    if (d <= 30) return ((d - 1) / 29) * 60
    return 60 + ((d - 30) / (maxD - 30)) * 40
  }
  if (d <= 30) return ((d - 1) / 29) * 45
  if (d <= 120) return 45 + ((d - 30) / 90) * 30
  return 75 + ((d - 120) / (maxD - 120)) * 25
}

export function getSfxDurationChips(trackType: SfxTrackType, maxDuration: number): number[] {
  const presets =
    trackType === 'music'
      ? [15, 30, 60, 120, 240, 380]
      : trackType === 'instrument'
        ? [4, 8, 15, 30, 60]
        : [2, 5, 8, 15, 30, 60]
  return presets.filter((d) => d <= maxDuration)
}

export function formatSfxDuration(sec: number): string {
  const safe = Math.max(0, Number(sec) || 0)
  if (safe >= 120) {
    const s = Math.round(safe)
    const m = Math.floor(s / 60)
    const r = s % 60
    return r === 0 ? `${m}m` : `${m}m${String(r).padStart(2, '0')}s`
  }
  return safe % 1 === 0 ? `${safe.toFixed(0)}s` : `${safe.toFixed(1)}s`
}

export function parsePromptDurationSec(prompt: string): number | null {
  const text = (prompt || '').trim()
  if (!text) return null
  const minMatch = text.match(/(?<!\d)(\d{1,2}(?:\.\d{1,2})?)\s*(?:分钟|分半?|mins?|minutes?)(?![a-zA-Z])/i)
  if (minMatch) {
    let val = parseFloat(minMatch[1]) * 60
    if (minMatch[0].includes('半')) val += 30
    if (Number.isFinite(val) && val > 0) return val
  }
  const secMatch = text.match(/(?<!\d)(\d{1,3}(?:\.\d{1,2})?)\s*(?:秒钟|秒|secs?|seconds?|s)(?![a-zA-Z])/i)
  if (secMatch) {
    const val = parseFloat(secMatch[1])
    if (Number.isFinite(val) && val > 0) return val
  }
  return null
}

export function estimateClientAutoDuration(
  prompt: string,
  trackType: SfxTrackType,
  maxDuration: number,
): { seconds: number; fromPrompt: boolean } {
  const cap = Math.max(1, Number(maxDuration) || 120)
  const explicit = parsePromptDurationSec(prompt)
  if (explicit !== null) {
    return { seconds: Math.round(Math.max(1, Math.min(cap, explicit)) * 2) / 2, fromPrompt: true }
  }
  const low = (prompt || '').toLowerCase()
  if (trackType === 'instrument') {
    if (/(one-shot|oneshot|pluck|hit|stab|单音|拨弦一下)/.test(low)) {
      return { seconds: Math.min(cap, 4), fromPrompt: false }
    }
    return { seconds: Math.min(cap, 12), fromPrompt: false }
  }
  if (trackType === 'music') {
    if (/(jingle|stinger|intro|logo|片头|开场|转场|短片)/.test(low)) {
      return { seconds: Math.min(cap, 20), fromPrompt: false }
    }
    if (/(documentary|podcast|overture|underscore|纪录片|播客|序曲|铺底|长)/.test(low)) {
      return { seconds: Math.min(cap, 45), fromPrompt: false }
    }
    return { seconds: Math.min(cap, 30), fromPrompt: false }
  }
  if (/(click|beep|ding|doorbell|knock|shutter|snap|button|tap|drop|按键|点击|快门|门铃|敲门|关门|开关|嘀|叮|落针|一声|一下)/.test(low)) {
    return { seconds: Math.min(cap, 3), fromPrompt: false }
  }
  if (/(whoosh|riser|sweep|swoosh|transition|impact|boom|thunder|siren|car pass|转场|掠过|呼啸|雷声|警笛|撞击|爆炸|轰鸣)/.test(low)) {
    return { seconds: Math.min(cap, 5), fromPrompt: false }
  }
  if (/(rain|forest|ocean|sea|wave|wind|ambience|ambient|cafe|crowd|night|fire|crackle|雨|森林|海浪|风声|环境音|咖啡馆|人群|夜晚|篝火|庭院|持续|循环)/.test(low)) {
    return { seconds: Math.min(cap, 15), fromPrompt: false }
  }
  if (/(footstep|steps|typing|engine|train|脚步|打字|引擎|火车|水流|溪流)/.test(low)) {
    return { seconds: Math.min(cap, 8), fromPrompt: false }
  }
  return { seconds: Math.min(cap, 6), fromPrompt: false }
}
