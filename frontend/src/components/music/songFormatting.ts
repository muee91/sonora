import type { SongHistoryItem } from '@/types'

export function formatDurationChip(sec: number, isZh: boolean): string {
  if (sec === -1) return isZh ? '自动' : 'Auto'
  if (sec >= 60 && sec % 60 === 0) return `${sec / 60}${isZh ? '分' : 'm'}`
  return `${sec}s`
}

export function formatSongModelBadge(modelId: string | undefined, isZh: boolean): string {
  switch (modelId) {
    case 'yue2_native': return 'YuE2'
    case 'step_native': return 'Step MLX'
    case 'flash_native':
      return 'Flash'
    case 'imported':
      return isZh ? '已导入' : 'Imported'
    case 'heartmula':
      return 'HeartMuLa'
    case 'ace_step_xl_turbo_q8dit':
      return 'ACE-Step XL Turbo'
    case 'ace_step_xl_sft_q8dit':
      return 'ACE-Step XL SFT'
    case 'ace_step_base_q8':
      return 'ACE-Step Base'
    case 'ace_step_q8':
      return 'ACE-Step Q8'
    case 'ace_music':
      return 'ACE Music'
    case 'ace_music_q4':
      return 'ACE Music Q4'
    case 'yue2':
      return 'YuE2 3B'
    case 'mulacover':
      return 'MuLaCover'
    case 'yingmusic_singer_plus':
      return 'YingMusic+'
    default:
      return 'ACE-Step'
  }
}

export function countSungLines(txt: string): number {
  return (txt || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^\[[^\]]+\]$/.test(l)).length
}
export const ACE_DURATION_OPTIONS = [-1, 30, 45, 60, 120, 180, 240, 300, 360, 600]
export const ACE_MUSIC_DURATION_OPTIONS = [-1, 30, 60, 120, 180, 240, 300, 360, 600]

export const TIME_SIG_OPTIONS = [
  { value: '', labelZh: '自动', labelEn: 'Auto' },
  { value: '4', labelZh: '4/4', labelEn: '4/4' },
  { value: '3', labelZh: '3/4', labelEn: '3/4' },
  { value: '6', labelZh: '6/8', labelEn: '6/8' },
  { value: '2', labelZh: '2/4', labelEn: '2/4' },
]

/** Format song generation time with clear day label (今天/昨天/MM-DD + HH:MM) so newest-first order is unmistakable. */
export function formatSongTimestamp(item: SongHistoryItem, isZh: boolean): string {
  const m = /^(?:song[-_]|song_fix_|imp[-_])(\d{12,})$/.exec(item.id || '')
  if (m) {
    const ms = Number(m[1])
    if (Number.isFinite(ms) && ms > 1_000_000_000_000) {
      const d = new Date(ms)
      const now = new Date()
      const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
      const itemDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
      const diffDays = Math.round((todayStart - itemDayStart) / 86_400_000)
      if (diffDays === 0) return isZh ? `今天 ${hm}` : `Today ${hm}`
      if (diffDays === 1) return isZh ? `昨天 ${hm}` : `Yest ${hm}`
      const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      return `${md} ${hm}`
    }
  }
  return item.createdAt || ''
}
