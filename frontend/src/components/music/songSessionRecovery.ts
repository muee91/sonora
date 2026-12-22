import type { SongHistoryItem } from '@/types'
import type { SongStudioViewProps } from './useSongStudio'
import type { FlashEntry } from './FlashLibrary'
import { flashApi, type useFlash } from './useFlash'
import type { useSongGenerationTask } from './useSongGenerationTask'
import { apiGet, apiPost } from '@/lib/api'
import { HISTORY_LIMITS } from '@/lib/storage'
import { prependVersion } from './songGeneration'
import { markSessions } from './songRecovery'

type Context = Pick<SongStudioViewProps,'onTaskResult'|'onNotify'|'onAlignSongLyrics'|'onSongCreated'|'setState'> &
  Pick<ReturnType<typeof useSongGenerationTask>,'begin'|'finish'> & {
    flash: ReturnType<typeof useFlash>
    isZh: boolean
    setTuneOpen: (open:boolean) => void
    openFlashDraft: (abc:string) => void
  }

export function sessionRecovery({begin, finish, isZh, onTaskResult, onNotify, onAlignSongLyrics, onSongCreated, setState, setTuneOpen, flash, openFlashDraft}: Context) {
  return async (entry: FlashEntry) => {
    if (!entry.music) {
      const {abc} = await apiGet<{abc:string}>('/api/music/flash/sessions/'+entry.id+'/original-score')
      if (!abc) throw Error(isZh ? '找不到原谱' : 'Score missing')
      openFlashDraft(abc)
      return
    }
    if (!entry.paused && !entry.attached && entry.samples > 0 && (entry.status === 'complete' || entry.status === 'stopped')) {
      const task = begin()
      if (!task) return
      onTaskResult?.({kind:'song', status:'running'})
      setTuneOpen(false)
      try {
        const song = await apiPost<SongHistoryItem>(flashApi + '/save/' + entry.id, {})
        markSessions([entry.id], false)
        const item = {...song, createdAt:new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}
        setState(prev => prev.songHistory.some(s => s.id === item.id) ? prev :
          {...prev, songHistory:prependVersion(prev.songHistory, item, HISTORY_LIMITS.songs)})
        onSongCreated?.()
        if (item.lyrics) void onAlignSongLyrics?.({id:item.id,url:item.audioUrl,lyrics:item.lyrics,language:item.language,duration:item.duration})
        onNotify(isZh ? '歌曲已恢复到工坊' : 'Restored to studio', 'success')
        onTaskResult?.({ kind: 'song', status: 'done', detail: item.title || entry.title })
      } catch (err) {
        onTaskResult?.({ kind: 'song', status: (err as Error).name === 'AbortError' ? 'cancelled' : 'failed', detail: String(err) })
        if ((err as Error).name !== 'AbortError') onNotify(String(err),'error')
      } finally {
        finish(task.ctrl)
      }
      return
    }
    const task = begin()
    if (!task) return
    onTaskResult?.({kind:'song', status:'running'})
    setTuneOpen(false)
    try {
      const result = await flash.run({caption:entry.title, lyrics:''}, song => {
        const item = {...song, createdAt:new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}
        setState(prev => prev.songHistory.some(s => s.id === item.id) ? prev :
          {...prev, songHistory:prependVersion(prev.songHistory, item, HISTORY_LIMITS.songs)})
        onSongCreated?.()
        if (item.lyrics) void onAlignSongLyrics?.({id:item.id,url:item.audioUrl,lyrics:item.lyrics,language:item.language,duration:item.duration})
        onNotify(isZh ? '歌曲已恢复到工坊' : 'Restored to studio', 'success')
      }, false, false, entry, entry.step)
      onTaskResult?.({ kind: 'song', status: result.stopped ? 'cancelled' : 'done', detail: entry.title })
    } catch (err) {
      onTaskResult?.({ kind: 'song', status: (err as Error).name === 'AbortError' ? 'cancelled' : 'failed', detail: String(err) })
      if ((err as Error).name !== 'AbortError') onNotify(String(err),'error')
    } finally {
      finish(task.ctrl)
    }
  }
}
