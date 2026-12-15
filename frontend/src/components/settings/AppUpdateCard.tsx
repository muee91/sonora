import type { ReactNode } from 'react'
import {
  ArrowRight,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  UserRound,
} from 'lucide-react'
import type { Locale, UpdateInfo } from '../../types'
import { BrandMark } from '../BrandMark'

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
  onOpenOnboarding?: () => void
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
  onOpenOnboarding,
}: AppUpdateCardProps) {
  const isZh = locale === 'zh'
  const hasOneClickUpdate = Boolean(updateInfo?.has_update && updateInfo.can_one_click_update)

  return (
    <div className="relative py-12 sm:py-16 px-4 flex flex-col items-center text-center">
      {/* Delicate centered ambient amber glow behind the brand hero icon */}
      <div className="relative mb-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-8 rounded-full bg-amber-500/[0.12] blur-3xl"
        />
        <BrandMark
          variant="tile"
          decorative
          className="relative w-20 h-20 rounded-[22px] shadow-[0_14px_38px_-10px_rgba(245,158,11,0.38),0_6px_18px_rgba(0,0,0,0.45)]"
        />
      </div>

      {/* Centered Identity Stack */}
      <h2 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink-primary">
        Sonora · 声澜
      </h2>
      <p className="text-[13.5px] text-ink-secondary mt-1.5">
        {isZh ? '本地音频创作工作台' : 'Local-first AI Audio Studio'}
      </p>

      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 font-mono-tabular text-[12px] text-ink-muted">
        <span>v{currentVersion}</span>
        <span className="text-border-strong">·</span>
        <span>{ffmpegReady ? (isZh ? 'FFmpeg 已就绪' : 'FFmpeg Ready') : isZh ? '缺少 FFmpeg' : 'FFmpeg Missing'}</span>
        {updateInfo?.has_update ? (
          <>
            <span className="text-border-strong">·</span>
            <span className="inline-flex items-center gap-1.5 font-medium text-amber-400">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              {isZh
                ? `新版 v${updateInfo.latest_version}`
                : `v${updateInfo.latest_version} available`}
            </span>
          </>
        ) : updateInfo?.ok ? (
          <>
            <span className="text-border-strong">·</span>
            <span className="inline-flex items-center gap-1.5 text-ink-muted">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/80" />
              {isZh ? '已是最新' : 'Up to date'}
            </span>
          </>
        ) : null}
      </div>

      {/* Primary Action Pair */}
      <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
        {hasOneClickUpdate && (
          <button
            type="button"
            disabled={updatingApp}
            onClick={onOneClickUpdate}
            className="inline-flex items-center justify-center gap-2 h-9.5 px-4.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#090b10] text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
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
          className="inline-flex items-center justify-center gap-2 h-9.5 px-4.5 rounded-xl bg-surface-card hover:bg-surface-hover border border-border-default text-[13px] font-medium text-ink-primary transition-colors cursor-pointer disabled:opacity-50"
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

        {onOpenOnboarding && (
          <button
            type="button"
            onClick={onOpenOnboarding}
            className={`inline-flex items-center justify-center gap-2 h-9.5 px-4.5 rounded-xl text-[13px] transition-colors cursor-pointer ${
              hasOneClickUpdate
                ? 'bg-surface-card hover:bg-surface-hover border border-border-default font-medium text-ink-primary'
                : 'bg-amber-500 hover:bg-amber-400 text-[#090b10] font-semibold'
            }`}
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>{isZh ? '欢迎引导' : 'Welcome Guide'}</span>
          </button>
        )}
      </div>

      {updateInfo?.has_update && updateInfo.release_notes && (
        <div className="mt-6 w-full max-w-lg">
          <p className="text-[12px] text-left text-ink-secondary bg-surface-card border border-border-subtle rounded-xl px-4 py-3 line-clamp-4">
            {updateInfo.release_notes}
          </p>
        </div>
      )}

      {/* Quiet Footer Links & Attribution */}
      <div className="mt-10 pt-6 border-t border-border-subtle w-full max-w-md space-y-3 text-[12px] text-ink-muted">
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
          <a
            href={releaseUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 hover:text-ink-primary transition-colors"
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
            className="inline-flex items-center gap-1.5 hover:text-ink-primary transition-colors"
          >
            <UserRound className="w-3.5 h-3.5" />
            <span>{authorHandle}</span>
          </a>

          <button
            type="button"
            onClick={onResetDemo}
            className="inline-flex items-center gap-1.5 hover:text-rose-400 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isZh ? '重置演示数据' : 'Reset Demo Data'}</span>
          </button>
        </div>

        {attribution && (
          <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-[11.5px] text-ink-muted/90">
            {attribution}
          </div>
        )}
      </div>
    </div>
  )
}
