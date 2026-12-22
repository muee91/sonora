export type WaitPhaseKind = 'speech' | 'sfx' | 'accompaniment' | 'cover' | 'vc'

export function formatWaitPhase(
  kind: WaitPhaseKind,
  elapsedSec: number,
  isZh: boolean,
): string {
  const t = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0
  switch (kind) {
    case 'speech':
      if (t < 2.5) return isZh ? '正在准备声音…' : 'Preparing voice…'
      if (t < 10) return isZh ? '正在朗读合成…' : 'Synthesizing speech…'
      return isZh ? '首次加载语音模型稍慢，正在精修…' : 'Loading speech model, finishing up…'
    case 'sfx':
      if (t < 3) return isZh ? '正在准备音效引擎…' : 'Preparing audio engine…'
      if (t < 14) return isZh ? '正在编织声音细节…' : 'Crafting sound details…'
      return isZh ? '首次加载模型会多花几秒，请稍候…' : 'First load takes a few extra seconds…'
    case 'accompaniment':
      if (t < 3) return isZh ? '正在分析录音节奏…' : 'Analyzing recording tempo…'
      if (t < 14) return isZh ? '正在实时编配伴奏…' : 'Arranging accompaniment…'
      return isZh ? '正在收尾混音…' : 'Polishing accompaniment mix…'
    case 'cover':
      if (t < 4) return isZh ? '正在分离原曲人声…' : 'Separating lead vocals…'
      if (t < 18) return isZh ? '正在迁移音色并演唱…' : 'Rendering target vocal…'
      return isZh ? '正在混音与响度平衡…' : 'Mixing & balancing loudness…'
    case 'vc':
      if (t < 3) return isZh ? '正在准备目标音色…' : 'Preparing target timbre…'
      if (t < 12) return isZh ? '正在转换声线…' : 'Converting voice timbre…'
      return isZh ? '首次加载变声模型稍慢，正在收尾…' : 'First load takes a moment, finishing…'
  }
}
