import type { SongStudioViewProps } from './useSongStudio'
import type { useFlash } from './useFlash'
import type { AppState, SongAlignResult, SongHistoryItem } from '@/types'
import { HISTORY_LIMITS } from '@/lib/storage'
import { prependVersion, savedVersion } from './songGeneration'

export interface NativeSavedSong {
  item: SongHistoryItem
  alignment?: Promise<SongAlignResult | null>
}

type Dispatch = Pick<SongStudioViewProps,'setState'|'onSongCreated'|'onAlignSongLyrics'|'onPlayTrack'> & {
  flash:ReturnType<typeof useFlash>
  nativeStep:boolean
  resolvedSongTitle:string
  dMeta:AppState['defaultSongMetadata']
  t0:number
  isActiveViewRef:{current:boolean}
  songListRef:{current:HTMLElement|null}
}

export function dispatchNativeSong(
  {flash,nativeStep,resolvedSongTitle,dMeta,t0,isActiveViewRef,songListRef,setState,onSongCreated,onAlignSongLyrics,onPlayTrack}: Dispatch,
  input: Parameters<Dispatch['flash']['run']>[0],
) {
  const saved: NativeSavedSong[] = []
  return flash.run(input, (song, version, position) => {
    const item = savedVersion(song, resolvedSongTitle, version, dMeta, t0)
    let alignment: Promise<SongAlignResult | null> | undefined
    if (item.lyrics) {
      alignment = Promise.resolve(onAlignSongLyrics?.({
        id: item.id, url: item.audioUrl, lyrics: item.lyrics, language: item.language, duration: item.duration,
      }) ?? null)
    }
    saved.push({ item, alignment })
    setState(prev => ({ ...prev, songHistory: prependVersion(prev.songHistory, item, HISTORY_LIMITS.songs) }))
    onSongCreated?.()
    if (isActiveViewRef.current) {
      songListRef.current?.scrollTo({top:0})
      if (position != null && position < item.duration - .1) {
        onPlayTrack({id:item.id, title:item.title || resolvedSongTitle, url:item.audioUrl,
          subtitle:item.stylePrompt, source:'song', duration:item.duration, lyrics:item.lyrics,
          language:item.language, coverUrl:item.coverUrl},position)
      }
    }
  }, false, false, undefined, nativeStep ? flash.recipe : undefined)
    .then((result) => ({ ...result, saved }))
}
