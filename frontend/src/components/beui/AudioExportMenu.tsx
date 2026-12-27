import { useCallback } from 'react'
import { Download, FolderOpen } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu'
import { exportSongWithMetadata, revealExportedPath, safeFileStem } from '../../lib/api'
import { COPY, txt } from '../../lib/copy'
import { formatDesktopError } from '../../lib/errors'
import { revealInFolderLabel } from '../../lib/platform'
import { PillButton } from './PillButton'
import { playUiSound } from './uiSound'

export type AudioExportFormat = 'wav' | 'mp3' | 'flac'

export interface AudioExportRequest {
  audioUrl: string
  format: AudioExportFormat
  title: string
  artist?: string
  fallbackStem?: string
}

export interface AudioExportNotifyAction {
  label: string
  onClick: () => void
}

export type AudioExportNotify = (
  msg: string,
  tone?: 'default' | 'success' | 'warning' | 'error',
  action?: AudioExportNotifyAction,
) => void

export interface UseAudioExportOptions {
  isZh: boolean
  soundEnabled?: boolean
  onNotify: AudioExportNotify
}

export function useAudioExport({ isZh, soundEnabled = false, onNotify }: UseAudioExportOptions) {
  const revealAudio = useCallback(
    (audioUrlOrPath: string) => {
      playUiSound('tap', soundEnabled)
      void revealExportedPath(audioUrlOrPath).catch((err) =>
        onNotify(formatDesktopError(err, isZh), 'error'),
      )
    },
    [isZh, soundEnabled, onNotify],
  )

  const exportAudio = useCallback(
    async (
      req: AudioExportRequest,
      opts?: {
        playTap?: boolean
        playSuccess?: boolean
        errorPrefixZh?: string
        errorPrefixEn?: string
        successMode?: 'filename' | 'path'
      },
    ) => {
      const {
        playTap = true,
        playSuccess = true,
        errorPrefixZh = '导出失败',
        errorPrefixEn = 'Export failed',
        successMode = 'filename',
      } = opts || {}
      try {
        if (playTap) playUiSound('tap', soundEnabled)
        const stem = safeFileStem(req.fallbackStem || req.title, 'sonora_audio')
        const res = await exportSongWithMetadata({
          audioUrl: req.audioUrl,
          format: req.format,
          title: req.title,
          artist: req.artist,
          fallbackStem: stem,
        })
        if (playSuccess) playUiSound('success', soundEnabled)
        const fallbackName = res.filename || `${stem}.${req.format}`
        const message = res.savedPath
          ? successMode === 'path'
            ? isZh
              ? `已导出 ${req.format.toUpperCase()}：${res.savedPath}`
              : `Exported ${req.format.toUpperCase()}: ${res.savedPath}`
            : isZh
              ? `已保存至 ${fallbackName}`
              : `Saved ${fallbackName}`
          : isZh
            ? `已导出 ${req.format.toUpperCase()}`
            : `Exported ${req.format.toUpperCase()}`
        onNotify(
          message,
          'success',
          res.savedPath
            ? {
                label: revealInFolderLabel(isZh),
                onClick: () => {
                  void revealExportedPath(res.savedPath).catch((err) =>
                    onNotify(formatDesktopError(err, isZh), 'error'),
                  )
                },
              }
            : undefined,
        )
        return res
      } catch (err) {
        const msg = formatDesktopError(err, isZh)
        onNotify(isZh ? `${errorPrefixZh}：${msg}` : `${errorPrefixEn}: ${msg}`, 'error')
        return undefined
      }
    },
    [isZh, soundEnabled, onNotify],
  )

  return { exportAudio, revealAudio }
}

export interface AudioExportMenuProps {
  audioUrl: string
  title: string
  artist?: string
  fallbackStem?: string
  isZh: boolean
  soundEnabled?: boolean
  onNotify: AudioExportNotify
  formats?: AudioExportFormat[]
  showReveal?: boolean
  triggerVariant?: 'icon' | 'ghost' | 'secondary'
  triggerLabel?: string
  ariaLabel?: string
  titleTooltip?: string
  triggerClassName?: string
  iconClassName?: string
  stopPropagation?: boolean
  align?: 'start' | 'center' | 'end'
  successMode?: 'filename' | 'path'
}

const DEFAULT_FORMATS: AudioExportFormat[] = ['wav', 'mp3', 'flac']

export function AudioExportMenu({
  audioUrl,
  title,
  artist,
  fallbackStem,
  isZh,
  soundEnabled = false,
  onNotify,
  formats = DEFAULT_FORMATS,
  showReveal = true,
  triggerVariant = 'ghost',
  triggerLabel,
  ariaLabel,
  titleTooltip,
  triggerClassName,
  iconClassName,
  stopPropagation = false,
  align = 'end',
  successMode = 'filename',
}: AudioExportMenuProps) {
  const { exportAudio, revealAudio } = useAudioExport({ isZh, soundEnabled, onNotify })

  const formatLabel = (fmt: AudioExportFormat) => {
    if (fmt === 'wav') return txt(COPY.actions.exportWav, isZh)
    if (fmt === 'mp3') return txt(COPY.actions.exportMp3, isZh)
    return txt(COPY.actions.exportFlac, isZh)
  }

  const resolvedAriaLabel = ariaLabel ?? txt(COPY.actions.export, isZh)
  const resolvedTooltip =
    titleTooltip ?? (isZh ? '导出 WAV / MP3 / FLAC' : 'Export WAV / MP3 / FLAC')

  return (
    <DropdownMenu sound={soundEnabled}>
      <DropdownMenuTrigger>
        {triggerVariant === 'icon' ? (
          <button
            type="button"
            aria-label={resolvedAriaLabel}
            title={resolvedTooltip}
            onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
            className={
              triggerClassName ??
              'w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-[var(--signal-accent)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer'
            }
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        ) : (
          <PillButton
            size="xs"
            variant={triggerVariant}
            soundEnabled={soundEnabled}
            aria-label={resolvedAriaLabel}
            title={resolvedTooltip}
            className={triggerClassName}
          >
            <Download className={`w-3 h-3 shrink-0 ${iconClassName ?? 'text-[var(--signal-accent)]'}`} />
            <span>{triggerLabel ?? txt(COPY.actions.export, isZh)}</span>
          </PillButton>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="w-48 bg-surface-card border border-border-strong"
      >
        {formats.map((fmt) => (
          <DropdownMenuItem
            key={fmt}
            onSelect={() => {
              void exportAudio(
                { audioUrl, format: fmt, title, artist, fallbackStem },
                { successMode },
              )
            }}
          >
            <Download className="w-3.5 h-3.5 mr-2 text-ink-muted" />
            <span>{formatLabel(fmt)}</span>
          </DropdownMenuItem>
        ))}
        {showReveal && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => revealAudio(audioUrl)}>
              <FolderOpen className="w-3.5 h-3.5 mr-2 text-ink-muted" />
              <span>{revealInFolderLabel(isZh)}</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
