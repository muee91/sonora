import { useState } from 'react'
import type { useMediaLibrary } from '../../lib/useMediaLibrary'
import { PillButton } from './PillButton'

interface Props {
  library: ReturnType<typeof useMediaLibrary>
  zh: boolean
  sound: boolean
  ids: string[]
  close: () => void
  selectAll?: () => void
}

export function AssetTools({library, zh, sound, ids, close, selectAll}: Props) {
  const single = !selectAll && library.items.get(ids[0])
  const [title, setTitle] = useState(single ? single.title : '')
  const [tags, setTags] = useState(single ? single.tags?.join('，') || '' : '')
  const t = (cn: string, en: string) => zh ? cn : en
  const values = [...new Set(tags.split(/[,，]/).map(s => s.trim()).filter(Boolean))]
  const small = {size: 'xs' as const, soundEnabled: sound, disabled: library.busy}
  const field = 'rounded-full h-8 min-w-0 flex-1 px-3 text-xs text-ink-primary bg-transparent border border-border-strong'
  const apply = async (patch: Parameters<typeof library.edit>[1]) => {
    if (await library.edit(ids, patch)) close()
  }
  return <div className="mx-5 my-2 rounded-2xl bg-surface-hover p-3 space-y-2">
    <div className="flex flex-wrap gap-2 items-center text-xs">
      {single ? <input className={field} aria-label={t('素材名称','Asset name')} maxLength={160}
        value={title} onChange={e => setTitle(e.target.value)}/> :
        <><span>{t('已选','Selected')} {ids.length}</span>
          <PillButton {...small} onClick={selectAll}>{t('全选筛选结果','Select filtered')}</PillButton></>}
      <input className={field} aria-label={t('标签','Tags')} placeholder={t('标签，用逗号分隔','Comma-separated tags')}
        value={tags} onChange={e => setTags(e.target.value)}/>
    </div>
    <div className="flex items-center flex-wrap gap-1">
      {single ? <PillButton {...small} variant="primary" disabled={library.busy || !title.trim()}
        onClick={() => apply({ title: title.trim(), tags: values })}>{t('保存到素材库','Save to library')}</PillButton> :
        <>
          <PillButton {...small} disabled={library.busy || !ids.length} onClick={() => apply({favorite:true})}>{t('批量收藏','Favorite all')}</PillButton>
          <PillButton {...small} disabled={library.busy || !ids.length} onClick={() => apply({favorite:false})}>{t('取消收藏','Unfavorite')}</PillButton>
          <PillButton {...small} disabled={library.busy || !ids.length || !values.length}
            onClick={() => apply({tags: values, tagMode:'add'})}>{t('添加标签','Add tags')}</PillButton>
          <PillButton {...small} disabled={library.busy || !ids.length || !values.length}
            onClick={() => apply({tags: values, tagMode:'remove'})}>{t('移除标签','Remove tags')}</PillButton>
        </>}
      <PillButton {...small} variant="ghost" onClick={close}>{t('取消','Cancel')}</PillButton>
    </div>
    <p className="text-ink-muted text-[12px]">{t('收藏或编辑会独立保存音频。取消收藏后仍保留存档。','Editing or starring archives the audio. Unstarring keeps the archive.')}</p>
  </div>
}
