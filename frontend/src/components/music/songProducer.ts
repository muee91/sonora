export interface ProducerDraft {
  idea: string
  title: string
  stylePrompt: string
  lyrics: string
  bpm?: number | null
  keyscale?: string | null
  timesignature?: string | null
  durationSec?: number | null
  language?: 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto'
  lastInstruction?: string
  note?: string
  engine?: string
  /** null/undefined = engine default (Flash & MLX natives auto-plan BPM/key; ACE-Step uses the draft). */
  applyMeta?: boolean | null
}

export interface SongInspiration {
  story: string
  keywords: string
  mustInclude: string
  avoid: string
  rhyme: string
  referenceLyrics: string
}

export const EMPTY_INSPIRATION: SongInspiration = {
  story: '',
  keywords: '',
  mustInclude: '',
  avoid: '',
  rhyme: '',
  referenceLyrics: '',
}

export function inspirationCount(inspiration: SongInspiration): number {
  return Object.values(inspiration).filter((value) => value.trim() !== '').length
}

export function hasInspiration(inspiration: SongInspiration | null | undefined): boolean {
  return Boolean(inspiration && inspirationCount(inspiration) > 0)
}

export function inspirationPayload(inspiration: SongInspiration) {
  return {
    story: inspiration.story.trim(),
    keywords: inspiration.keywords.trim(),
    must_include: inspiration.mustInclude.trim(),
    avoid: inspiration.avoid.trim(),
    rhyme: inspiration.rhyme.trim(),
    reference_lyrics: inspiration.referenceLyrics.trim(),
  }
}

/**
 * Engines whose native planner picks tempo/key on its own (ACE Music Flash & MLX natives).
 * Draft BPM/key/meter are dropped for them unless the user explicitly turns "apply draft meta" on.
 */
export function resolveApplyMeta(
  plan: Pick<ProducerDraft, 'applyMeta'> | null | undefined,
  engineAutoMeta: boolean,
): boolean {
  if (plan?.applyMeta === true) return true
  if (plan?.applyMeta === false) return false
  return !engineAutoMeta
}

export function draftContextPayload(plan: ProducerDraft) {
  return {
    title: plan.title || '',
    style_prompt: plan.stylePrompt || '',
    lyrics: plan.lyrics || '',
    bpm: plan.bpm ?? null,
    keyscale: plan.keyscale ?? '',
    timesignature: plan.timesignature ?? '',
    duration_sec: plan.durationSec ?? null,
    language: plan.language || '',
    instrumental: Boolean(plan.lyrics && plan.lyrics.trim() === '[Instrumental]'),
  }
}

export function producerHistoryFromMessages(
  messages: readonly { role: string; text: string }[],
): string[] {
  return messages
    .filter((message) => message.role === 'user')
    .map((message) => message.text.trim())
    .filter(Boolean)
    .slice(-6)
}

export function draftMetaForGeneration(
  plan: Pick<ProducerDraft, 'bpm' | 'keyscale' | 'timesignature' | 'applyMeta'> | null | undefined,
  engineAutoMeta: boolean,
  tuning: { bpm: string; keyscale: string; timesignature: string },
) {
  const apply = resolveApplyMeta(plan, engineAutoMeta)
  const pick = (tuned: string, fromDraft: string | number | null | undefined) => {
    if (tuned.trim() !== '') return tuned.trim()
    if (!apply || fromDraft == null) return ''
    return String(fromDraft).trim()
  }
  return {
    applyMeta: apply,
    bpm: pick(tuning.bpm, plan?.bpm ?? null),
    keyscale: pick(tuning.keyscale, plan?.keyscale ?? null),
    timesignature: pick(tuning.timesignature, plan?.timesignature ?? null),
  }
}