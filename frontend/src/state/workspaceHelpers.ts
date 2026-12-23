import { studioApi } from '../api/client'
import type { Clip, ProjectGraph, SchedulerStatus, Take, Track } from '../api/client'
import type { WorkspaceView } from './useStudio'

export type AudioCategory = 'song' | 'voice' | 'sfx' | 'process'

export interface ClipWithMeta {
  clip: Clip
  track: Track
  role: string
  category: AudioCategory
  activeTake: Take | null
  color: string
}

const ENGINE_LABELS: Record<string, string> = {
  studio_dsp: '内置试听/处理引擎',
  ace_music_flash_gguf: 'ACE Music',
  ace_music_flash_mlx: 'ACE Music MLX',
  ace_step_1_5: 'ACE-Step 1.5',
  breeze_tts_2: 'Breeze-TTS-2',
  cosyvoice_3: 'CosyVoice3',
  stable_audio_3: 'Stable Audio 3',
  qwen3_asr: 'Qwen3-ASR',
  bs_roformer: 'BS-RoFormer',
  qwen3_5_4b: 'Qwen3.5-4B',
  cloud_llm: '云端大模型',
  demo_audio: '示范素材',
  upload: '本地导入',
  bundle: '工程导入',
}

export const CATEGORY_LABELS: Record<AudioCategory, string> = {
  song: '歌曲',
  voice: '配音',
  sfx: '音效',
  process: '音频处理',
}

export const CATEGORY_COLORS: Record<AudioCategory, string> = {
  song: '#E59328',
  voice: '#5CA4D6',
  sfx: '#4FB088',
  process: '#C9895B',
}

export function engineDisplayName(engineId?: string | null): string {
  if (!engineId) return '内置处理引擎'
  return ENGINE_LABELS[engineId] ?? engineId
}

export function clipCategory(role: string, clip?: Clip): AudioCategory {
  const firstTake = clip?.takes?.[0]
  if (firstTake?.engine_id === 'upload') return 'process'
  if (role === 'music' || role === 'backing') return 'song'
  if (role === 'vocal' || role === 'voice' || role === 'adr') return 'voice'
  if (role === 'sfx') return 'sfx'
  return 'process'
}

export function collectProjectClips(project: ProjectGraph | null): ClipWithMeta[] {
  if (!project) return []
  const items: ClipWithMeta[] = []
  for (const tr of project.tracks ?? []) {
    for (const cl of tr.clips ?? []) {
      const takes = cl.takes ?? []
      const activeTake = takes.find((t) => t.id === cl.active_take_id) ?? takes[takes.length - 1] ?? null
      const category = clipCategory(tr.role, cl)
      items.push({
        clip: cl,
        track: tr,
        role: tr.role,
        category,
        activeTake,
        color: tr.color || CATEGORY_COLORS[category],
      })
    }
  }
  items.sort((a, b) => b.clip.updated_at - a.clip.updated_at)
  return items
}

export function findStemsForClip(allClips: ClipWithMeta[], sourceClipId: string): {
  vocalClip?: Clip
  backingClip?: Clip
} {
  let vocalClip: Clip | undefined
  let backingClip: Clip | undefined
  for (const item of allClips) {
    const first = item.clip.takes?.[0]
    const p = first?.params as Record<string, unknown> | undefined
    if (p?.source_clip_id === sourceClipId) {
      if (p.stem_kind === 'vocal') vocalClip = item.clip
      if (p.stem_kind === 'backing') backingClip = item.clip
    }
  }
  return { vocalClip, backingClip }
}

export function workspaceEngineSummary(
  view: WorkspaceView,
  scheduler: SchedulerStatus | null,
): { ready: boolean; label: string; hint: string; installedNames: string[] } {
  const engines = scheduler?.engines ?? []
  const byId = new Map(engines.map((e) => [e.engine_id, e]))
  const pickInstalled = (ids: string[]) =>
    ids.filter((id) => Boolean(byId.get(id)?.installed)).map((id) => engineDisplayName(id))

  if (view === 'song') {
    const installed = pickInstalled(['ace_music_flash_gguf', 'ace_step_1_5', 'ace_music_flash_mlx'])
    return installed.length > 0
      ? { ready: true, label: `本地写歌模型已就绪 · ${installed.join(' / ')}`, hint: '当前可直接使用本地神经引擎生成与重绘。', installedNames: installed }
      : { ready: false, label: '未安装写歌模型 · 当前为内置试听模式', hint: '可先体验流程与和声原型，或前往「模型与设置」一键安装 ACE Music / ACE-Step。', installedNames: [] }
  }
  if (view === 'voice') {
    const installed = pickInstalled(['breeze_tts_2', 'cosyvoice_3'])
    return installed.length > 0
      ? { ready: true, label: `本地配音模型已就绪 · ${installed.join(' / ')}`, hint: '支持本地高拟真配音、零样本声音克隆与选段补字。', installedNames: installed }
      : { ready: false, label: '未安装配音模型 · 当前为内置试听模式', hint: '安装 Breeze-TTS-2 或 CosyVoice3 后即可输入中文/英文脚本直接出声。', installedNames: [] }
  }
  if (view === 'sfx') {
    const installed = pickInstalled(['stable_audio_3'])
    return installed.length > 0
      ? { ready: true, label: '本地音效模型已就绪 · Stable Audio 3', hint: '支持生成 44.1kHz 立体声环境音、拟音与短循环配乐。', installedNames: installed }
      : { ready: false, label: '未安装音效模型 · 当前为内置试听模式', hint: '安装 Stable Audio 3 后即可根据文字描述生成真实拟音与氛围音。', installedNames: [] }
  }
  if (view === 'process') {
    const installed = pickInstalled(['bs_roformer', 'cosyvoice_3'])
    return installed.length > 0
      ? { ready: true, label: `本地处理模型已就绪 · ${installed.join(' / ')}`, hint: '已启用棚录级分轨/降噪或换声引擎，同时自带响度母带规整。', installedNames: installed }
      : { ready: false, label: '未安装分轨/换声模型 · 响度母带与基础处理可用', hint: '内置 4x 过采样母带规整与基础中侧分轨立即可用；安装 BS-RoFormer 可获得棚录级分离效果。', installedNames: [] }
  }
  return { ready: true, label: '就绪', hint: '', installedNames: [] }
}

export function installedNonBuiltinCount(scheduler: SchedulerStatus | null): { installed: number; total: number } {
  const local = (scheduler?.engines ?? []).filter((e) => !e.is_builtin && !e.is_cloud)
  return {
    installed: local.filter((e) => Boolean(e.installed)).length,
    total: local.length,
  }
}

export function triggerDownload(assetId: string, filename: string): void {
  const safe = (filename || 'sonora_audio').trim().slice(0, 120)
  const url = studioApi.mediaDownloadUrl(assetId, safe)
  const a = document.createElement('a')
  a.href = url
  a.download = safe.toLowerCase().endsWith('.wav') ? safe : `${safe}.wav`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

export function formatSec(sec: number | null | undefined): string {
  const s = Math.max(0, Number(sec || 0))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${m}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`
}
