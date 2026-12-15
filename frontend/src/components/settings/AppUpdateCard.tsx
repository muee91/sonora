import type { ReactNode } from 'react'
import {
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  UserRound,
} from 'lucide-react'
import type { Locale, UpdateInfo } from '../../types'
import { BrandMark } from '../BrandMark'
import { ConcentricCard } from '../beui'

export interface AppUpdateCardProps {
  locale: Locale
  soundEnabled?: boolean
  currentVersion: string
  ffmpegReady: boolean
  updateInfo: UpdateInfo | null
  checkingUpdate: boolean
  updatingApp: boolean
  releaseUrl: string
  authorProfileUrl: string
  authorHandle: string
  attribution?: ReactNode
  onCheckUpdate: () => void
  onOneClickUpdate: () => void
  onResetDemo: () => void
}

export function AppUpdateCard({
  locale,
  currentVersion,
  ffmpegReady,
  updateInfo,
  checkingUpdate,
  updatingApp,
  releaseUrl,
  authorProfileUrl,
  authorHandle,
  attribution,
  onCheckUpdate,
  onOneClickUpdate,
  onResetDemo,
}: AppUpdateCardProps) {
  const isZh = locale === 'zh'

  return (
    <ConcentricCard level="outer" padding="none" className="overflow-hidden">
      <div className="px-5 py-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <BrandMark variant="tile" decorative className="w-10 h-10 rounded-xl shrink-0" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-display text-[15px] font-semibold text-ink-primary">
                Sonora · 声澜
              </span>
              <span className="font-mono-tabular text-[12px] text-ink-muted">
                v{currentVersion}
              </span>
              {updateInfo?.has_update ? (
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-amber-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                  {isZh
                    ? `新版 v${updateInfo.latest_version}`
                    : `v${updateInfo.latest_version} available`}
                </span>
              ) : updateInfo?.ok ? (
                <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-muted">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/80" />
                  {isZh ? '已是最新' : 'Up to date'}
                </span>
              ) : null}
            </div>
            <p className="font-mono-tabular text-[11.5px] text-ink-muted mt-1">
              {isZh
                ? `${ffmpegReady ? 'FFmpeg 已就绪' : '缺少 FFmpeg'} · 本地 Metal + Gemini 云端`
                : `${ffmpegReady ? 'FFmpeg Ready' : 'FFmpeg Missing'} · Local Metal + Gemini Cloud`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {updateInfo?.has_update && updateInfo.can_one_click_update && (
            <button
              type="button"
              disabled={updatingApp}
              onClick={onOneClickUpdate}
              className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#090b10] text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              {updatingApp ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                {updatingApp ? (isZh ? '更新中…' : 'Updating…') : isZh ? '立即更新' : 'Update Now'}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={checkingUpdate}
            onClick={onCheckUpdate}
            className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-surface-inner hover:bg-surface-hover border border-border-default text-[12px] font-medium text-ink-primary transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
            <span>
              {checkingUpdate
                ? isZh
                  ? '检查中…'
                  : 'Checking…'
                : isZh
                  ? '检查更新'
                  : 'Check Updates'}
            </span>
          </button>

          <a
            href={releaseUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-medium text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>{isZh ? '发布页' : 'Releases'}</span>
          </a>

          <a
            href={authorProfileUrl}
            target="_blank"
            rel="noreferrer"
            title={
              isZh
                ? `访问作者 GitHub 主页 (${authorProfileUrl})`
                : `Visit author profile (${authorProfileUrl})`
            }
            className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-medium text-ink-secondary hover:text-ink-primary hover:bg-surface-hover transition-colors"
          >
            <UserRound className="w-3.5 h-3.5" />
            <span>{authorHandle}</span>
          </a>
        </div>
      </div>

      {updateInfo?.has_update && updateInfo.release_notes && (
        <div className="px-5 pb-4">
          <p className="text-[12px] text-ink-secondary bg-surface-recessed border border-border-subtle rounded-lg px-3.5 py-2.5 line-clamp-3">
            {updateInfo.release_notes}
          </p>
        </div>
      )}

      {attribution && (
        <div className="px-5 py-3 border-t border-border-subtle flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-muted">
          {attribution}
        </div>
      )}

      <div className="px-5 py-3 border-t border-border-subtle flex items-center justify-between gap-2 text-[12px]">
        <span className="text-ink-muted">
          {isZh
            ? '恢复内置演示剧本与默认参数（保留本地音频）'
            : 'Restore demo scripts & defaults (keeps local audio)'}
        </span>
        <button
          type="button"
          onClick={onResetDemo}
          className="inline-flex items-center gap-1.5 text-ink-muted hover:text-rose-400 transition-colors cursor-pointer shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{isZh ? '重置演示数据' : 'Reset Demo Data'}</span>
        </button>
      </div>
    </ConcentricCard>
  )
}
