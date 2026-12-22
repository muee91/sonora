import { trimLyricsToSeam } from '@/lib/song-extend'
import { countSungLines } from './songFormatting'

export function continuationBase(lyrics:string, original:string, timings:Parameters<typeof trimLyricsToSeam>[1], seam:number) {
  const kept = trimLyricsToSeam(original, timings, seam).trimmed
  return {
    ...trimLyricsToSeam(lyrics, timings, seam),
    needsLyrics: !!original.trim() && countSungLines(lyrics) <= countSungLines(kept),
  }
}
