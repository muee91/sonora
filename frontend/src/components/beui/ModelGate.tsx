import { Download, KeyRound, Loader2, Wrench } from 'lucide-react'
import type { ReactNode } from 'react'
import type { BackendHealth, BreezeInstallState, SettingsFocusTarget } from '../../types'
import { PillButton } from './PillButton'

export function addonInstall(backend: BackendHealth, id: string) {
  const current = backend.addons?.install
  return backend.addons?.installs?.[id] ?? (current?.addon_id === id ? current : undefined)
}

export function modelGate(zh: boolean, target: SettingsFocusTarget, reason: string,
  install?: BreezeInstallState) {
  const t = (cn: string, en: string) => zh ? cn : en
  if (target === 'api') return { target, reason: t('尚未配置 Gemini 密钥', 'Gemini key required'),
    action: t('配置密钥', 'Configure key'), Icon: KeyRound }
  if (install && ['queued', 'running', 'downloading'].includes(install.state)) {
    const percent = typeof install.percent === 'number' && Number.isFinite(install.percent)
      ? ' · ' + Math.round(install.percent) + '%' : ''
    return { target, reason: (install.state === 'queued' ? t('等待下载', 'Queued') : t('正在下载模型', 'Downloading model')) + percent,
      action: t('查看下载进度', 'View progress'), Icon: Loader2 }
  }
  if (install?.state === 'error') return { target, reason: t('模型安装失败，请在设置中重试', 'Installation failed. Retry in settings.'),
    action: t('检查模型', 'Check model'), Icon: Wrench }
  return { target, reason, action: t('下载模型', 'Download model'), Icon: Download }
}

type Gate = ReturnType<typeof modelGate>

export function ModelNotice({ gate, children, testId }: { gate: Gate; children?: ReactNode; testId?: string }) {
  return <div data-testid={testId} className="shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-amber-border bg-status-amber-bg px-3 py-2 text-[13px] text-status-amber-ink">
    <span role="status">{gate.reason}</span>
    {children}
  </div>
}

export function ModelAction({ gate, open, sound, size = 'md', className, disabled }: {
  gate: Gate; open: (target: SettingsFocusTarget) => void; sound: boolean
  size?: 'sm' | 'md' | 'lg'; className?: string; disabled?: boolean
}) {
  return <PillButton variant="primary" size={size} soundEnabled={sound} className={className}
    disabled={disabled} onClick={() => open(gate.target)}>
    <gate.Icon size={16} aria-hidden="true" />
    <span>{gate.action}</span>
  </PillButton>
}
