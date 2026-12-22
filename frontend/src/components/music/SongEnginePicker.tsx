import { ChevronDown } from 'lucide-react'
import { PillButton, SlidingTabs } from '../beui'
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
} from '../motion/dropdown-menu'
import { capabilities, type SongEngineId } from '@/lib/songEngines'
import { COPY, txt } from '@/lib/copy'

interface Props {
  options: { value: SongEngineId; label: string; disabled: boolean }[]
  value: SongEngineId
  disabled: boolean
  onChange: (id: SongEngineId) => Promise<boolean>
  isZh: boolean
  soundEnabled: boolean
}

export function SongEnginePicker({
  options: songEngineOptions, value: effectiveSongModel, disabled,
  onChange: handleSwitchSongEngine, isZh, soundEnabled,
}: Props) {
  return songEngineOptions.length <= 3 ? (
    <SlidingTabs<SongEngineId>
      layoutId="song-engine-tabs"
      ariaLabel={txt(COPY.a11y.songEngineTabs, isZh)}
      size="sm"
      soundEnabled={soundEnabled}
      value={effectiveSongModel}
      onChange={(eng) => handleSwitchSongEngine(eng)}
      activeTextClassName="text-[var(--ink-primary)]"
      className="max-w-full flex-wrap font-mono-tabular [&_button]:px-2"
      options={songEngineOptions}
    />
  ) : (
    <DropdownMenu sound={soundEnabled}>
      <DropdownMenuTrigger>
        <PillButton size="sm" variant="secondary" disabled={disabled}
          aria-label={txt(COPY.a11y.songEngineTabs, isZh)}>
          {songEngineOptions.find(o => o.value === effectiveSongModel)?.label}
          <ChevronDown className="size-3" />
        </PillButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {(['ACE-Step', 'ACE Music', 'YuE2'] as const).map(family => {
          const options = songEngineOptions.filter(({value}) => {
            const caps = capabilities(value)
            return family === (caps.step ? 'ACE-Step' : caps.flash ? 'ACE Music' : 'YuE2')
          })
          if (!options.length) return null
          return <div key={family}>
            <div className="px-3 py-1 text-[11px] text-ink-muted">{family}</div>
            {options.map(({value, label, disabled}) => (
              <DropdownMenuItem key={value} disabled={disabled} onSelect={() => void handleSwitchSongEngine(value)}>
                <span className="w-3">{value === effectiveSongModel ? '✓' : ''}</span>
                {label}
                <span className="ml-auto pl-3 text-xs text-ink-muted">{capabilities(value).native ? (isZh ? '原生' : 'Native') : 'GGUF'}</span>
              </DropdownMenuItem>
            ))}
          </div>
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
