export type Media = {file:string; name:string; duration:number}
export function localMedia(url:string, name:string, duration:number): Media | undefined {
  const match = /^(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)?\/workspace_audio\/songs\/([\w.-]+\.wav)(?:\?.*)?$/.exec(url)
  if (match) return {file:match[1],name,duration}
}
export function validMedia(value:unknown) {
  if (!value || typeof value !== 'object') return false
  return Object.entries(value).every(([key,v]) =>
    ['source','attached'].includes(key) && v && typeof v === 'object' && Object.keys(v).length === 3 &&
    typeof v.file === 'string' && /^[\w.-]+\.wav$/.test(v.file) && typeof v.name === 'string' &&
    typeof v.duration === 'number' && v.duration >= 0 && v.duration <= 86400)
}

const options = {
  composerMode: ['simple','custom'], language: ['zh','yue','en','ja','ko','auto'],
  route: ['text2music','cover','repaint','extend'], repaintMode: ['balanced','conservative','aggressive'],
  extendGoal: ['auto','section','full','outro'], editFade: ['auto','20','80','200']
} as const
const ranges = {
  durationSec: [-1,600], repaintStart:[0,86400], repaintEnd:[0,86400],
  repaintStrength:[0,1], coverStrength:[0,1], extendManualOffset:[-600,600]
}
const strings = ['simpleIdea','stylePrompt','lyrics','bpm','keyscale','timesignature','negativePrompt','seed','sourceSongId','sourceOrigLyrics'] as const
type Project = {score:string, abc:boolean, yueScore:string, yueMode:'full'|'melody'|'off',
  attachedId:string, roll:string, rollEngine:'flash'|'yue'}
function validProject(x:unknown): x is Project {
  if (!x || typeof x !== 'object') return false
  const p = x as Project
  return Object.keys(x).length === 7 && typeof p.abc === 'boolean' &&
    [p.score,p.yueScore,p.roll,p.attachedId].every(v => typeof v === 'string' && v.length <= 200000) &&
    ['full','melody','off'].includes(p.yueMode) && ['flash','yue'].includes(p.rollEngine)
}
export type ProducerPlan = {
  idea: string
  title: string
  stylePrompt: string
  lyrics: string
  bpm?: number | null
  keyscale?: string | null
  timesignature?: string | null
  durationSec?: number | null
  language?: 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'auto' | string
  lastInstruction?: string
  note?: string
  engine?: string
  applyMeta?: boolean | null
}
export type ProducerMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  plan?: ProducerPlan
  instructionLabel?: string
}
export type ProducerInspiration = {
  story: string
  keywords: string
  mustInclude: string
  avoid: string
  rhyme: string
  referenceLyrics: string
}
export type ProducerState = {
  messages: ProducerMessage[]
  active?: ProducerPlan | null
  history?: ProducerPlan[]
  inspiration?: Partial<ProducerInspiration>
}

const producerPlanStringLimits: Record<string, number> = {
  idea: 8000, title: 300, stylePrompt: 4000, lyrics: 20000, keyscale: 64,
  timesignature: 16, language: 16, lastInstruction: 4000, note: 1000, engine: 200,
}
const producerInspirationLimits: Record<string, number> = {
  story: 2000, keywords: 1500, mustInclude: 1500, avoid: 1500, rhyme: 300, referenceLyrics: 6000,
}
const producerPlanKeys = new Set([...Object.keys(producerPlanStringLimits), 'bpm', 'durationSec', 'applyMeta'])
const producerMessageKeys = new Set(['id', 'role', 'text', 'plan', 'instructionLabel'])

function validProducerPlan(value: unknown): value is ProducerPlan {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const plan = value as Record<string, unknown>
  if (Object.keys(plan).some((key) => !producerPlanKeys.has(key))) return false
  for (const [key, limit] of Object.entries(producerPlanStringLimits)) {
    if (key in plan && (typeof plan[key] !== 'string' || (plan[key] as string).length > limit)) return false
  }
  if ('bpm' in plan && plan.bpm != null && (
    typeof plan.bpm !== 'number' || !Number.isFinite(plan.bpm) || plan.bpm < 30 || plan.bpm > 300
  )) return false
  if ('durationSec' in plan && plan.durationSec != null && (
    typeof plan.durationSec !== 'number' || !Number.isFinite(plan.durationSec)
    || plan.durationSec < -1 || plan.durationSec > 900
  )) return false
  if ('applyMeta' in plan && plan.applyMeta != null && typeof plan.applyMeta !== 'boolean') return false
  return true
}

function validProducer(value: unknown): value is ProducerState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const state = value as Record<string, unknown>
  if (Object.keys(state).some((key) => !['messages', 'active', 'history', 'inspiration'].includes(key))) return false
  const messages = state.messages ?? []
  if (!Array.isArray(messages) || messages.length > 60) return false
  for (const message of messages) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return false
    const m = message as Record<string, unknown>
    if (Object.keys(m).some((key) => !producerMessageKeys.has(key))) return false
    if (m.role !== 'user' && m.role !== 'assistant') return false
    if ('id' in m && (typeof m.id !== 'string' || m.id.length > 80)) return false
    if ('text' in m && (typeof m.text !== 'string' || m.text.length > 60000)) return false
    if ('instructionLabel' in m && (typeof m.instructionLabel !== 'string' || m.instructionLabel.length > 200)) return false
    if ('plan' in m && m.plan != null && !validProducerPlan(m.plan)) return false
  }
  if ('active' in state && state.active != null && !validProducerPlan(state.active)) return false
  const history = state.history ?? []
  if (!Array.isArray(history) || history.length > 12 || history.some((plan) => !validProducerPlan(plan))) return false
  if ('inspiration' in state && state.inspiration != null) {
    const inspiration = state.inspiration
    if (!inspiration || typeof inspiration !== 'object' || Array.isArray(inspiration)) return false
    const insp = inspiration as Record<string, unknown>
    for (const [key, limit] of Object.entries(producerInspirationLimits)) {
      if (key in insp && (typeof insp[key] !== 'string' || (insp[key] as string).length > limit)) return false
    }
    if (Object.keys(insp).some((key) => !(key in producerInspirationLimits))) return false
  }
  return true
}

export type Draft = {media?:{source?:Media,attached?:Media}, producer?:ProducerState} & { [K in keyof typeof options]: typeof options[K][number] } &
  Record<keyof typeof ranges,number> & Record<typeof strings[number],string> &
  {instrumental:boolean, extendDraftPending:boolean, project?: Project}
export type Version = {time:number, data:Draft, name?:string}
export function validDraft(value: unknown): value is Draft {
  if (!value || typeof value !== 'object') return false
  const d = value as Record<string,unknown>
  return typeof d.instrumental === 'boolean' && typeof d.extendDraftPending === 'boolean' &&
    strings.every(k => typeof d[k] === 'string' && d[k].length <= 100000) &&
    Object.entries(options).every(([k,list]) => (list as readonly unknown[]).includes(d[k])) &&
    Object.entries(ranges).every(([k,[min,max]]) => {
      const n = d[k]
      return typeof n === 'number' && n >= min && n <= max
    }) && (!('media' in d) || validMedia(d.media)) && (!('project' in d) || validProject(d.project)) &&
    (!('producer' in d) || validProducer(d.producer)) &&
    Object.keys(d).length === strings.length + Object.keys(options).length + Object.keys(ranges).length + 2 + Number('project' in d) + Number('media' in d) + Number('producer' in d)
}

