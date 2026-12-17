import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  Network,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Unplug,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { encode as encodeQr } from 'uqr'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/motion/select'
import { Switch } from '@/components/motion/switch'
import { apiDelete, apiGet, apiPost } from '../../lib/api'
import { COPY, fmt, txt } from '../../lib/copy'
import type {
  ConfirmOptions,
  Locale,
  RemoteNetworkInterface,
  RemoteRevokeSessionResponse,
  RemoteRevokeSessionsResponse,
  RemoteSessionInfo,
  RemoteStatusResponse,
} from '../../types'
import { ConcentricCard, PillButton, playUiSound } from '../beui'

export interface RemoteControlCardProps {
  locale: Locale
  soundEnabled: boolean
  onNotify: (msg: string, tone?: 'default' | 'success' | 'warning' | 'error') => void
  confirmDialog?: (opts: ConfirmOptions) => Promise<boolean>
  onRemoteEnabledChange?: (enabled: boolean) => void
  /** Override poll interval (ms) for tests; defaults to 5000ms while enabled. */
  pollIntervalMs?: number
}

const PAIRING_CTRL_OR_WS_RE = /[\x00-\x1f\x7f\s]/
const RAW_PAIRING_AUTHORITY_RE = /^http:\/\/([0-9]{1,3}(?:\.[0-9]{1,3}){3}):([0-9]{1,5})\/remote#pair=([A-Za-z0-9_-]{12,128})$/
const PAIRING_HASH_RE = /^#pair=[A-Za-z0-9_-]{12,128}$/
const FORBIDDEN_CREDENTIAL_PARAM_RE = /(?:[?&#](?:token|session|csrf|secret|key|password)=)/i

/**
 * Strictly validate an IPv4 address against the exact private-network policy enforced by
 * `remote_control.py:classify_private_ipv4` (RFC1918 `10.0.0.0/8`, `172.16.0.0/12`,
 * `192.168.0.0/16` plus CGNAT `100.64.0.0/10` for explicit VPN interface switching).
 * Rejects malformed/leading-zero octets, `0.0.0.0`, loopback `127.0.0.0/8`, link-local
 * `169.254.0.0/16`, benchmarking/TUN `198.18.0.0/15`, multicast/reserved, and public IPs.
 */
export function isAllowedPrivateIpv4(rawIp: string): boolean {
  const parts = rawIp.split('.')
  if (parts.length !== 4) return false
  const octets: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false
    if (part.length > 1 && part.startsWith('0')) return false
    const n = Number(part)
    if (!Number.isInteger(n) || n < 0 || n > 255) return false
    octets.push(n)
  }
  const [a, b] = octets
  if (a === 0 || a === 127 || a >= 224) return false
  if (a === 169 && b === 254) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  // RFC1918 private LAN ranges
  if (a === 10) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  // CGNAT (100.64.0.0/10): aligned with remote_control.py:classify_private_ipv4 for explicit VPN NIC binding
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

/**
 * Verify that a QR payload is strictly a one-time `http://<private_ipv4>:<port>/remote#pair=<code...>`
 * LAN URL with valid private IPv4, explicit port `1..65535`, high-entropy URL-safe pairing code,
 * and zero query/credential/userinfo parameters.
 */
export function isValidOneTimePairingUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (typeof rawUrl !== 'string') return false
  if (PAIRING_CTRL_OR_WS_RE.test(rawUrl)) return false
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed !== rawUrl || trimmed.length > 512) return false
  if (trimmed.includes('?') || trimmed.includes('@') || trimmed.includes('\\')) return false
  if (FORBIDDEN_CREDENTIAL_PARAM_RE.test(trimmed)) return false

  const rawMatch = RAW_PAIRING_AUTHORITY_RE.exec(trimmed)
  if (!rawMatch) return false
  const [, rawIp, rawPort] = rawMatch
  if (!rawIp || !rawPort) return false
  if (rawPort.startsWith('0')) return false
  const portNum = Number(rawPort)
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return false
  if (!isAllowedPrivateIpv4(rawIp)) return false

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:') return false
  if (parsed.username !== '' || parsed.password !== '') return false
  if (parsed.hostname !== rawIp) return false
  if (parsed.pathname !== '/remote') return false
  if (parsed.search !== '') return false
  if (!PAIRING_HASH_RE.test(parsed.hash)) return false
  return true
}

/** Encode text into a compact single-path SVG QR model with ISO-standard 4-module quiet zone. */
export function buildQrSvgModel(value: string): { size: number; path: string } {
  const result = encodeQr(value, { ecc: 'M', border: 4 })
  const { size, data } = result
  const cmds: string[] = []
  for (let y = 0; y < size; y += 1) {
    const row = data[y]
    if (!row) continue
    let x = 0
    while (x < size) {
      if (!row[x]) {
        x += 1
        continue
      }
      const startX = x
      while (x < size && row[x]) {
        x += 1
      }
      const runLen = x - startX
      cmds.push(`M${startX} ${y}h${runLen}v1h-${runLen}z`)
    }
  }
  return { size, path: cmds.join('') }
}

export function formatCountdownMmSs(seconds: number): string {
  const clamped = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  const mins = Math.floor(clamped / 60)
  const secs = clamped % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function getInterfaceKindBadge(
  iface: RemoteNetworkInterface,
  isZh: boolean,
): { label: string; kind: 'physical' | 'virtual' | 'vpn' } {
  if (iface.is_vpn || iface.is_cgnat) {
    return { label: txt(COPY.remote.interfaceVpn, isZh), kind: 'vpn' }
  }
  if (iface.is_virtual) {
    return { label: txt(COPY.remote.interfaceVirtual, isZh), kind: 'virtual' }
  }
  return { label: txt(COPY.remote.interfacePhysical, isZh), kind: 'physical' }
}

export function formatInterfaceOptionLabel(iface: RemoteNetworkInterface, isZh: boolean): string {
  const badge = getInterfaceKindBadge(iface, isZh)
  const parts = [`${iface.interface} (${iface.ip})`, badge.label]
  if (iface.recommended) {
    parts.push(txt(COPY.remote.interfaceRecommended, isZh))
  }
  return parts.join(' · ')
}

function formatLastSeen(unixSec: number, isZh: boolean): string {
  if (!Number.isFinite(unixSec) || unixSec <= 0) return '—'
  try {
    const d = new Date(unixSec * 1000)
    return d.toLocaleTimeString(isZh ? 'zh-CN' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  } catch {
    return '—'
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // fall through to textarea fallback
    }
  }
  if (typeof document === 'undefined') return false
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

function formatDesktopRemoteError(err: unknown, isZh: boolean, fallbackEntry = COPY.remote.actionFailed): string {
  const raw = err instanceof Error ? err.message : String(err || '')
  if (
    !raw ||
    /failed to fetch|networkerror|load failed|fetch failed|econnrefused/i.test(raw)
  ) {
    return txt(COPY.remote.loadStatusFailed, isZh)
  }
  if (/^HTTP\s+5\d\d\b/i.test(raw)) {
    return txt(COPY.remote.errServer, isZh)
  }
  if (/^HTTP\s+\d{3}\b/i.test(raw)) {
    return txt(fallbackEntry, isZh)
  }
  return raw
}

function extractPairingCodeFromUrl(pairingUrl: string | null): string | null {
  if (!pairingUrl) return null
  const idx = pairingUrl.indexOf('#pair=')
  if (idx < 0) return null
  const code = pairingUrl.slice(idx + '#pair='.length).trim()
  return code || null
}

export function RemoteControlCard({
  locale,
  soundEnabled,
  onNotify,
  confirmDialog,
  onRemoteEnabledChange,
  pollIntervalMs = 5000,
}: RemoteControlCardProps) {
  const isZh = locale === 'zh'
  const [status, setStatus] = useState<RemoteStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [pollError, setPollError] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<'toggle' | 'switch-nic' | 'refresh' | 'revoke' | null>(null)
  const [selectedIp, setSelectedIp] = useState<string>('')
  const [countdownSec, setCountdownSec] = useState<number>(0)
  const [copied, setCopied] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [tipsExpanded, setTipsExpanded] = useState(false)
  const [securityExpanded, setSecurityExpanded] = useState(false)

  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copyCodeResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const statusReqGenRef = useRef(0)
  const statusRef = useRef<RemoteStatusResponse | null>(status)
  statusRef.current = status
  const onRemoteEnabledChangeRef = useRef(onRemoteEnabledChange)
  onRemoteEnabledChangeRef.current = onRemoteEnabledChange

  const applyStatus = useCallback((next: RemoteStatusResponse) => {
    setStatus(next)
    setLoadError(null)
    setPollError(null)
    setCountdownSec(next.enabled && next.pairing_url ? Math.max(0, Math.floor(next.pairing_expires_in || 0)) : 0)
    setSelectedIp((prev) => {
      const availableIps = new Set((next.interfaces || []).map((i) => i.ip))
      if (next.enabled && next.bind_ip && availableIps.has(next.bind_ip)) {
        return next.bind_ip
      }
      if (prev && availableIps.has(prev)) {
        return prev
      }
      return next.bind_ip || next.preferred_ip || next.interfaces?.[0]?.ip || ''
    })
    onRemoteEnabledChangeRef.current?.(Boolean(next.enabled))
  }, [])

  const fetchStatus = useCallback(
    async (silent = false) => {
      const reqGen = ++statusReqGenRef.current
      if (!silent) {
        setLoading(true)
        setLoadError(null)
      }
      try {
        const res = await apiGet<RemoteStatusResponse & { detail?: string; error?: string }>('/api/remote/status')
        if (reqGen !== statusReqGenRef.current) return
        if (res?.ok) {
          applyStatus(res)
        } else {
          const msg = res?.detail || res?.error || txt(COPY.remote.loadStatusFailed, isZh)
          if (!statusRef.current) {
            setLoadError(msg)
          } else {
            setPollError(txt(COPY.remote.pollStatusFailed, isZh))
          }
          if (!silent) {
            onNotify(msg, 'error')
          }
        }
      } catch (err) {
        if (reqGen !== statusReqGenRef.current) return
        const msg = formatDesktopRemoteError(err, isZh, COPY.remote.loadStatusFailed)
        if (!statusRef.current) {
          setLoadError(msg)
        } else {
          setPollError(txt(COPY.remote.pollStatusFailed, isZh))
        }
        if (!silent) {
          onNotify(msg, 'error')
        }
      } finally {
        if (!silent && reqGen === statusReqGenRef.current) setLoading(false)
      }
    },
    [applyStatus, isZh, onNotify],
  )

  // Initial load
  useEffect(() => {
    void fetchStatus(false)
  }, [fetchStatus])

  // Clear copy feedback timers on unmount
  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current)
      }
      if (copyCodeResetTimerRef.current !== null) {
        clearTimeout(copyCodeResetTimerRef.current)
      }
    }
  }, [])

  // Live 1-second pairing TTL countdown while enabled and pairing code is active
  const isEnabled = Boolean(status?.enabled)
  const pairingUrl = status?.pairing_url ?? null
  const validPairingUrl = isValidOneTimePairingUrl(pairingUrl) ? pairingUrl : null

  useEffect(() => {
    if (!isEnabled || !validPairingUrl || countdownSec <= 0) return
    const timer = globalThis.setInterval(() => {
      setCountdownSec((prev) => (prev > 0 ? prev - 1 : 0))
    }, 1000)
    return () => globalThis.clearInterval(timer)
  }, [isEnabled, validPairingUrl, countdownSec > 0])

  // Lightweight background status refresh while enabled (keeps connected sessions & pairing state fresh)
  useEffect(() => {
    if (!isEnabled || pollIntervalMs <= 0) return
    const timer = globalThis.setInterval(() => {
      void fetchStatus(true)
    }, pollIntervalMs)
    return () => globalThis.clearInterval(timer)
  }, [isEnabled, pollIntervalMs, fetchStatus])

  const handleToggleEnabled = async (nextChecked: boolean) => {
    if (busyAction !== null) return
    const activeSessionsCount = status?.sessions?.length ?? 0
    if (!nextChecked && activeSessionsCount > 0 && confirmDialog) {
      const ok = await confirmDialog({
        title: txt(COPY.remote.confirmDisableTitle, isZh),
        message: fmt(txt(COPY.remote.confirmDisableMsg, isZh), { count: activeSessionsCount }),
        okLabel: txt(COPY.remote.confirmDisableOk, isZh),
        cancelLabel: txt(COPY.actions.cancel, isZh),
        danger: true,
      })
      if (!ok) return
    }
    const actionGen = ++statusReqGenRef.current
    setBusyAction('toggle')
    playUiSound('switch', soundEnabled)
    try {
      if (nextChecked) {
        const body = selectedIp ? { bind_ip: selectedIp } : {}
        const res = await apiPost<RemoteStatusResponse & { detail?: string; error?: string }>('/api/remote/enable', body)
        if (res?.ok) {
          statusReqGenRef.current = Math.max(statusReqGenRef.current, actionGen) + 1
          applyStatus(res)
          playUiSound('success', soundEnabled)
          const addr = res.bind_ip && res.port ? `${res.bind_ip}:${res.port}` : ''
          onNotify(fmt(txt(COPY.remote.enabledToast, isZh), { addr }), 'success')
        } else {
          onNotify(res?.detail || res?.error || txt(COPY.remote.actionFailed, isZh), 'error')
          void fetchStatus(true)
        }
      } else {
        const res = await apiPost<RemoteStatusResponse & { detail?: string; error?: string }>('/api/remote/disable')
        if (res?.ok) {
          statusReqGenRef.current = Math.max(statusReqGenRef.current, actionGen) + 1
          applyStatus(res)
          onNotify(txt(COPY.remote.disabledToast, isZh), 'default')
        } else {
          onNotify(res?.detail || res?.error || txt(COPY.remote.actionFailed, isZh), 'error')
          void fetchStatus(true)
        }
      }
    } catch (err) {
      onNotify(formatDesktopRemoteError(err, isZh), 'error')
      void fetchStatus(true)
    } finally {
      setBusyAction(null)
    }
  }

  const handleInterfaceChange = async (nextIp: string) => {
    if (!nextIp || nextIp === selectedIp) return
    const activeSessionsCount = status?.sessions?.length ?? 0
    if (isEnabled && activeSessionsCount > 0 && confirmDialog) {
      const ok = await confirmDialog({
        title: txt(COPY.remote.confirmSwitchNicTitle, isZh),
        message: fmt(txt(COPY.remote.confirmSwitchNicMsg, isZh), {
          count: activeSessionsCount,
          ip: nextIp,
        }),
        okLabel: txt(COPY.remote.confirmSwitchNicOk, isZh),
        cancelLabel: txt(COPY.actions.cancel, isZh),
        danger: true,
      })
      if (!ok) return
    }
    setSelectedIp(nextIp)
    playUiSound('switch', soundEnabled)
    if (!isEnabled) return

    const actionGen = ++statusReqGenRef.current
    setBusyAction('switch-nic')
    try {
      const res = await apiPost<RemoteStatusResponse & { detail?: string; error?: string }>('/api/remote/enable', {
        bind_ip: nextIp,
      })
      if (res?.ok) {
        statusReqGenRef.current = Math.max(statusReqGenRef.current, actionGen) + 1
        applyStatus(res)
        const addr = res.bind_ip && res.port ? `${res.bind_ip}:${res.port}` : nextIp
        onNotify(fmt(txt(COPY.remote.switchedInterfaceToast, isZh), { addr }), 'warning')
      } else {
        onNotify(res?.detail || res?.error || txt(COPY.remote.actionFailed, isZh), 'error')
        void fetchStatus(true)
      }
    } catch (err) {
      onNotify(formatDesktopRemoteError(err, isZh), 'error')
      void fetchStatus(true)
    } finally {
      setBusyAction(null)
    }
  }

  const handleRefreshPairing = async () => {
    if (!isEnabled || busyAction !== null) return
    const actionGen = ++statusReqGenRef.current
    setBusyAction('refresh')
    playUiSound('tick', soundEnabled)
    try {
      const res = await apiPost<RemoteStatusResponse & { detail?: string; error?: string }>(
        '/api/remote/pairing/refresh',
      )
      if (res?.ok) {
        statusReqGenRef.current = Math.max(statusReqGenRef.current, actionGen) + 1
        applyStatus(res)
        playUiSound('success', soundEnabled)
        onNotify(txt(COPY.remote.refreshedQrToast, isZh), 'success')
      } else {
        onNotify(res?.detail || res?.error || txt(COPY.remote.actionFailed, isZh), 'error')
        void fetchStatus(true)
      }
    } catch (err) {
      onNotify(formatDesktopRemoteError(err, isZh), 'error')
      void fetchStatus(true)
    } finally {
      setBusyAction(null)
    }
  }

  const handleCopyPairUrl = async () => {
    if (!validPairingUrl || countdownSec <= 0) return
    playUiSound('tick', soundEnabled)
    const ok = await copyTextToClipboard(validPairingUrl)
    if (ok) {
      setCopied(true)
      onNotify(txt(COPY.remote.copiedPairLink, isZh), 'success')
      if (copyResetTimerRef.current !== null) clearTimeout(copyResetTimerRef.current)
      copyResetTimerRef.current = globalThis.setTimeout(() => setCopied(false), 2000)
    } else {
      onNotify(txt(COPY.remote.copyFailed, isZh), 'warning')
    }
  }

  const handleCopyPairCode = async (code: string) => {
    if (!code || countdownSec <= 0) return
    playUiSound('tick', soundEnabled)
    const ok = await copyTextToClipboard(code)
    if (ok) {
      setCopiedCode(true)
      onNotify(txt(COPY.remote.copiedPairCode, isZh), 'success')
      if (copyCodeResetTimerRef.current !== null) clearTimeout(copyCodeResetTimerRef.current)
      copyCodeResetTimerRef.current = globalThis.setTimeout(() => setCopiedCode(false), 2000)
    } else {
      onNotify(txt(COPY.remote.copyFailed, isZh), 'warning')
    }
  }

  const handleRevokeSession = async (session: RemoteSessionInfo) => {
    if (busyAction !== null || revokingId !== null) return
    if (confirmDialog) {
      const ok = await confirmDialog({
        title: txt(COPY.remote.confirmKickDeviceTitle, isZh),
        message: fmt(txt(COPY.remote.confirmKickDeviceMsg, isZh), { name: session.device_name }),
        okLabel: txt(COPY.remote.confirmKickDeviceOk, isZh),
        cancelLabel: txt(COPY.actions.cancel, isZh),
        danger: true,
      })
      if (!ok) return
    }
    statusReqGenRef.current += 1
    setRevokingId(session.session_id)
    playUiSound('tick', soundEnabled)
    try {
      const res = await apiDelete<RemoteRevokeSessionResponse & { detail?: string; error?: string }>(
        `/api/remote/sessions/${encodeURIComponent(session.session_id)}`,
      )
      if (res && res.ok === false) {
        onNotify(res.detail || res.error || txt(COPY.remote.actionFailed, isZh), 'error')
      } else {
        onNotify(fmt(txt(COPY.remote.kickedDevice, isZh), { name: session.device_name }), 'default')
      }
      await fetchStatus(true)
    } catch (err) {
      onNotify(formatDesktopRemoteError(err, isZh), 'error')
    } finally {
      setRevokingId(null)
    }
  }

  const handleRevokeAll = async () => {
    if (busyAction !== null || !status?.sessions?.length) return
    if (confirmDialog) {
      const ok = await confirmDialog({
        title: txt(COPY.remote.confirmKickAllTitle, isZh),
        message: fmt(txt(COPY.remote.confirmKickAllMsg, isZh), { count: status.sessions.length }),
        okLabel: txt(COPY.remote.confirmKickAllOk, isZh),
        cancelLabel: txt(COPY.actions.cancel, isZh),
        danger: true,
      })
      if (!ok) return
    }
    statusReqGenRef.current += 1
    setBusyAction('revoke')
    playUiSound('tick', soundEnabled)
    try {
      const res = await apiDelete<RemoteRevokeSessionsResponse & { detail?: string; error?: string }>(
        '/api/remote/sessions',
      )
      if (res && res.ok === false) {
        onNotify(res.detail || res.error || txt(COPY.remote.actionFailed, isZh), 'error')
      } else {
        const count = res?.revoked_count ?? status.sessions.length
        onNotify(fmt(txt(COPY.remote.kickedAll, isZh), { count }), 'default')
      }
      await fetchStatus(true)
    } catch (err) {
      onNotify(formatDesktopRemoteError(err, isZh), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  const interfaces = status?.interfaces ?? []
  const sessions = status?.sessions ?? []
  const activeInterface = interfaces.find((i) => i.ip === (status?.bind_ip || selectedIp)) ?? null
  const recommendedPhysicalNic = useMemo(
    () =>
      interfaces.find((i) => i.recommended && !i.is_vpn && !i.is_cgnat && !i.is_virtual) ??
      interfaces.find((i) => !i.is_vpn && !i.is_cgnat && !i.is_virtual) ??
      null,
    [interfaces],
  )
  const isVpnOrVirtualSelected = Boolean(
    activeInterface && (activeInterface.is_vpn || activeInterface.is_cgnat || activeInterface.is_virtual),
  )
  const boundAddress =
    isEnabled && status?.bind_ip && status?.port ? `${status.bind_ip}:${status.port}` : null
  const qrActive = isEnabled && Boolean(validPairingUrl) && countdownSec > 0
  const activePairingCode = useMemo(() => {
    if (!qrActive) return null
    const explicit = typeof status?.pairing_code === 'string' ? status.pairing_code.trim() : ''
    if (explicit) return explicit
    return extractPairingCodeFromUrl(validPairingUrl)
  }, [qrActive, status?.pairing_code, validPairingUrl])
  const qrModel = useMemo(
    () => (qrActive && validPairingUrl ? buildQrSvgModel(validPairingUrl) : null),
    [qrActive, validPairingUrl],
  )
  const canEnable = Boolean(status) && interfaces.length > 0

  return (
    <section
      aria-labelledby="remote-control-section-heading"
      data-testid="remote-control-card"
      className="space-y-2.5 pt-2"
    >
      <div className="px-0.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2
            id="remote-control-section-heading"
            className="font-display text-[13px] font-semibold text-ink-secondary"
          >
            {txt(COPY.remote.sectionTitle, isZh)}
          </h2>
          <span
            data-testid="remote-status-badge"
            className={`inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap ${
              isEnabled ? 'text-status-emerald-ink' : 'text-ink-muted'
            }`}
          >
            {isEnabled ? (
              <Wifi className="w-3 h-3 shrink-0" aria-hidden="true" />
            ) : (
              <WifiOff className="w-3 h-3 shrink-0" aria-hidden="true" />
            )}
            <span>
              {busyAction === 'toggle' || busyAction === 'switch-nic'
                ? txt(COPY.remote.statusSwitching, isZh)
                : isEnabled
                  ? txt(COPY.remote.statusEnabled, isZh)
                  : txt(COPY.remote.statusDisabled, isZh)}
            </span>
          </span>
        </div>
      </div>

      <ConcentricCard level="outer" padding="none">
        {loading && !status ? (
          <div className="px-5 py-6 flex items-center gap-2 text-[12.5px] text-ink-muted">
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            <span>{txt(COPY.remote.loadingStatus, isZh)}</span>
          </div>
        ) : !status && loadError ? (
          <div
            role="alert"
            data-testid="remote-load-error"
            className="px-5 py-5 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 min-w-0 text-[12.5px] text-status-rose-ink">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{loadError}</span>
            </div>
            <PillButton
              size="xs"
              variant="secondary"
              soundEnabled={soundEnabled}
              data-testid="remote-retry-status-btn"
              onClick={() => void fetchStatus(false)}
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
              <span>{txt(COPY.actions.retry, isZh)}</span>
            </PillButton>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {pollError && (
              <div
                role="status"
                data-testid="remote-poll-error"
                className="px-5 py-2.5 bg-status-amber-bg/45 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-status-amber-ink"
              >
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{pollError}</span>
                </span>
                <PillButton
                  size="xs"
                  variant="ghost"
                  soundEnabled={soundEnabled}
                  data-testid="remote-poll-retry-btn"
                  onClick={() => void fetchStatus(false)}
                  className="shrink-0"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  <span>{txt(COPY.actions.retry, isZh)}</span>
                </PillButton>
              </div>
            )}

            {status?.last_error && (
              <div
                role="alert"
                data-testid="remote-last-error"
                className="px-5 py-2.5 bg-status-rose-bg/45 flex items-start gap-2 text-[11.5px] text-status-rose-ink"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {fmt(txt(COPY.remote.lastErrorPrefix, isZh), { msg: status.last_error })}
                </span>
              </div>
            )}

            {/* Row 1: Master Switch & Bound Address */}
            <div className="px-5 py-3.5 flex items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Smartphone className="w-4 h-4 text-ink-secondary shrink-0" aria-hidden="true" />
                  <span className="text-[13.5px] font-medium text-ink-primary">
                    {txt(COPY.remote.toggleTitle, isZh)}
                  </span>
                  {boundAddress && (
                    <span
                      data-testid="remote-bound-address"
                      className="font-mono-tabular text-[11px] px-2 py-0.5 rounded-full bg-surface-inner border border-border-default text-ink-primary"
                    >
                      {boundAddress}
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-ink-muted leading-relaxed">
                  {txt(COPY.remote.sectionSubtitle, isZh)}
                </p>
                {status && !isEnabled && !canEnable && (
                  <p
                    data-testid="remote-switch-disabled-reason"
                    className="text-[11px] text-status-amber-ink"
                  >
                    {txt(COPY.remote.switchDisabledNoNic, isZh)}
                  </p>
                )}
              </div>
              <Switch
                size="sm"
                checked={isEnabled}
                disabled={busyAction !== null || (!isEnabled && !canEnable)}
                ariaLabel={txt(COPY.a11y.remoteToggle, isZh)}
                onCheckedChange={(next) => void handleToggleEnabled(next)}
              />
            </div>

            {/* Row 2: Multi-NIC Selector */}
            <div className="px-5 py-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Network className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                    <span
                      id="remote-interface-label"
                      className="text-[13px] font-medium text-ink-primary"
                    >
                      {txt(COPY.remote.interfaceLabel, isZh)}
                    </span>
                    {activeInterface && (
                      <span
                        data-testid="remote-interface-kind-badge"
                        className={`text-[10.5px] px-2 py-0.5 rounded-full border ${
                          activeInterface.is_vpn || activeInterface.is_cgnat
                            ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                            : activeInterface.is_virtual
                              ? 'bg-status-sky-bg border-status-sky-border text-status-sky-ink'
                              : 'bg-status-emerald-bg border-status-emerald-border text-status-emerald-ink'
                        }`}
                      >
                        {getInterfaceKindBadge(activeInterface, isZh).label}
                      </span>
                    )}
                  </div>
                  <p className="text-[11.5px] text-ink-muted mt-0.5">
                    {txt(COPY.remote.interfaceDesc, isZh)}
                  </p>
                </div>

                {interfaces.length > 0 ? (
                  <div className="w-full sm:w-[300px] shrink-0">
                    <Select
                      value={selectedIp}
                      disabled={busyAction !== null}
                      onValueChange={(val) => void handleInterfaceChange(val)}
                    >
                      <SelectTrigger
                        aria-label={`${txt(COPY.a11y.remoteInterfaceSelect, isZh)}: ${
                          activeInterface
                            ? formatInterfaceOptionLabel(activeInterface, isZh)
                            : selectedIp
                        }`}
                        title={txt(COPY.a11y.remoteInterfaceSelect, isZh)}
                        data-testid="remote-interface-trigger"
                        className="h-8 px-3.5 text-[12px] bg-surface-inner border-border-default"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {interfaces.map((iface) => (
                          <SelectItem key={iface.ip} value={iface.ip}>
                            {formatInterfaceOptionLabel(iface, isZh)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : status ? (
                  <span
                    role="status"
                    data-testid="remote-no-interfaces"
                    className="text-[11.5px] text-status-amber-ink bg-status-amber-bg border border-status-amber-border px-3 py-1 rounded-full"
                  >
                    {txt(COPY.remote.noInterfaces, isZh)}
                  </span>
                ) : null}
              </div>

              {isVpnOrVirtualSelected && activeInterface && (
                <div
                  role="status"
                  data-testid="remote-vpn-nic-warning"
                  className="rounded-xl bg-status-amber-bg/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-[11.5px] text-status-amber-ink"
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="leading-relaxed">
                      {fmt(txt(COPY.remote.vpnNicWarning, isZh), {
                        iface: `${activeInterface.interface} (${activeInterface.ip})`,
                      })}
                    </span>
                  </div>
                  {recommendedPhysicalNic && recommendedPhysicalNic.ip !== activeInterface.ip && (
                    <PillButton
                      size="xs"
                      variant="secondary"
                      disabled={busyAction !== null}
                      soundEnabled={soundEnabled}
                      data-testid="remote-switch-recommended-nic-btn"
                      onClick={() => void handleInterfaceChange(recommendedPhysicalNic.ip)}
                      className="shrink-0"
                    >
                      <span>
                        {fmt(txt(COPY.remote.switchRecommendedNic, isZh), {
                          iface: recommendedPhysicalNic.interface,
                        })}
                      </span>
                    </PillButton>
                  )}
                </div>
              )}

              {interfaces.length > 1 && (
                <p
                  data-testid="remote-interface-switch-hint"
                  className="text-[11px] text-ink-muted"
                >
                  {txt(COPY.remote.interfaceSwitchHint, isZh)}
                </p>
              )}
            </div>

            {/* Row 3: QR Pairing & TTL Countdown (visible when enabled) */}
            {isEnabled && qrModel && (
              <div className="px-5 py-4 flex flex-col sm:flex-row items-start gap-5">
                {/* High-contrast light QR plate (reliable camera scan in both dark & light themes) */}
                <div className="shrink-0 flex flex-col items-center gap-2">
                  <div className="bg-white p-3 rounded-2xl border border-black/10 shadow-sm w-[184px] h-[184px] flex items-center justify-center">
                    <svg
                      role="img"
                      aria-label={txt(COPY.a11y.remoteQrImage, isZh)}
                      data-testid="remote-pairing-qr-svg"
                      viewBox={`0 0 ${qrModel.size} ${qrModel.size}`}
                      width={160}
                      height={160}
                      shapeRendering="crispEdges"
                      className="w-full h-full block"
                    >
                      <rect width={qrModel.size} height={qrModel.size} fill="#ffffff" />
                      <path d={qrModel.path} fill="#0a0c12" />
                    </svg>
                  </div>
                </div>

                <div className="flex-1 min-w-0 space-y-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13.5px] font-medium text-ink-primary">
                        {txt(COPY.remote.qrTitle, isZh)}
                      </span>
                      <span
                        data-testid="remote-pairing-countdown"
                        className={`font-mono-tabular text-[11px] px-2.5 py-0.5 rounded-full border ${
                          countdownSec <= 30
                            ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                            : 'bg-status-sky-bg border-status-sky-border text-status-sky-ink'
                        }`}
                      >
                        {fmt(txt(COPY.remote.qrCountdown, isZh), {
                          time: formatCountdownMmSs(countdownSec),
                        })}
                      </span>
                    </div>
                    <p className="text-[11.5px] text-ink-muted leading-relaxed">
                      {txt(COPY.remote.qrSubtitle, isZh)}
                    </p>
                  </div>

                  {boundAddress && (
                    <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-ink-secondary">
                      <span>{txt(COPY.remote.bindAddressLabel, isZh)}:</span>
                      <code className="font-mono-tabular px-2 py-0.5 rounded-lg bg-surface-inner border border-border-subtle text-ink-primary select-all">
                        {`http://${boundAddress}/remote`}
                      </code>
                      {status?.desktop_connected && (
                        <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-status-emerald-bg border border-status-emerald-border text-status-emerald-ink">
                          {txt(COPY.remote.desktopBridgeOnline, isZh)}
                        </span>
                      )}
                    </div>
                  )}

                  {activePairingCode && (
                    <div
                      data-testid="remote-pairing-code-box"
                      className="rounded-xl bg-surface-inner/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                          <KeyRound className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{txt(COPY.remote.pairCodeTitle, isZh)}</span>
                        </div>
                        <code
                          data-testid="remote-pairing-code"
                          className="block font-mono-tabular text-[15px] font-semibold tracking-wider text-ink-primary break-all select-all"
                        >
                          {activePairingCode}
                        </code>
                      </div>
                      <PillButton
                        size="xs"
                        variant="secondary"
                        disabled={busyAction !== null}
                        soundEnabled={soundEnabled}
                        aria-label={txt(COPY.a11y.remoteCopyCode, isZh)}
                        data-testid="remote-copy-code-btn"
                        onClick={() => void handleCopyPairCode(activePairingCode)}
                        className="shrink-0"
                      >
                        {copiedCode ? (
                          <Check className="w-3 h-3 text-status-emerald-ink" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>{txt(COPY.remote.copyPairCode, isZh)}</span>
                      </PillButton>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <PillButton
                      size="xs"
                      variant="secondary"
                      disabled={busyAction !== null}
                      soundEnabled={soundEnabled}
                      aria-label={txt(COPY.a11y.remoteRefreshQr, isZh)}
                      onClick={() => void handleRefreshPairing()}
                    >
                      {busyAction === 'refresh' ? (
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="w-3 h-3" aria-hidden="true" />
                      )}
                      <span>{txt(COPY.remote.refreshQr, isZh)}</span>
                    </PillButton>

                    {validPairingUrl && (
                      <PillButton
                        size="xs"
                        variant="ghost"
                        disabled={busyAction !== null}
                        soundEnabled={soundEnabled}
                        aria-label={txt(COPY.a11y.remoteCopyLink, isZh)}
                        onClick={() => void handleCopyPairUrl()}
                        className="border border-border-default"
                      >
                        {copied ? (
                          <Check className="w-3 h-3 text-status-emerald-ink" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>{txt(COPY.remote.copyPairLink, isZh)}</span>
                      </PillButton>
                    )}
                  </div>

                  {sessions.length > 0 ? (
                    <div data-testid="remote-qr-tips" className="pt-0.5 text-[11px] text-ink-muted">
                      <button
                        type="button"
                        aria-expanded={tipsExpanded}
                        onClick={() => setTipsExpanded((v) => !v)}
                        className="inline-flex items-center gap-1.5 text-ink-muted hover:text-ink-secondary transition-colors cursor-pointer"
                      >
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${tipsExpanded ? 'rotate-180' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{txt(COPY.remote.qrTipsTitle, isZh)}</span>
                      </button>
                      {tipsExpanded && (
                        <ul className="list-disc pl-4 space-y-0.5 pt-1 leading-relaxed">
                          <li>{txt(COPY.remote.qrTipCamera, isZh)}</li>
                          <li>{txt(COPY.remote.qrTipWifi, isZh)}</li>
                          <li>{txt(COPY.remote.qrTipVpn, isZh)}</li>
                        </ul>
                      )}
                    </div>
                  ) : (
                    <div
                      data-testid="remote-qr-tips"
                      className="space-y-1 pt-0.5 text-[11px] text-ink-muted leading-relaxed"
                    >
                      <div className="font-medium text-ink-secondary">
                        {txt(COPY.remote.qrTipsTitle, isZh)}
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5">
                        <li>{txt(COPY.remote.qrTipCamera, isZh)}</li>
                        <li>{txt(COPY.remote.qrTipWifi, isZh)}</li>
                        <li>{txt(COPY.remote.qrTipVpn, isZh)}</li>
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Row 3b: Compact state when QR is expired/used or URL invalid (especially post-pairing) */}
            {isEnabled && !qrModel && (
              <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-medium text-ink-primary">
                      {sessions.length > 0 && !(pairingUrl && !validPairingUrl)
                        ? isZh
                          ? '添新设备配对'
                          : 'Pair Another Device'
                        : txt(COPY.remote.qrTitle, isZh)}
                    </span>
                    <span
                      data-testid="remote-pairing-expired-badge"
                      className={`text-[11px] px-2.5 py-0.5 rounded-full border ${
                        pairingUrl && !validPairingUrl
                          ? 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                          : sessions.length > 0
                            ? 'bg-status-emerald-bg border-status-emerald-border text-status-emerald-ink'
                            : 'bg-status-amber-bg border-status-amber-border text-status-amber-ink'
                      }`}
                    >
                      {pairingUrl && !validPairingUrl
                        ? isZh
                          ? '地址无效'
                          : 'Invalid URL'
                        : sessions.length > 0
                          ? isZh
                            ? `已配对 ${sessions.length} 台 · 配对码已失效`
                            : `${sessions.length} paired · Code used`
                          : isZh
                            ? '配对码已过期'
                            : 'Code expired'}
                    </span>
                  </div>

                  <p
                    data-testid="remote-pairing-expired-box"
                    role="status"
                    aria-label={txt(COPY.remote.qrExpiredOverlayHint, isZh)}
                    className="text-[11.5px] text-ink-muted leading-relaxed"
                  >
                    {pairingUrl && !validPairingUrl
                      ? txt(COPY.remote.qrInvalidUrl, isZh)
                      : sessions.length > 0
                        ? isZh
                          ? '当前已有已配对设备，如需新增手机访问请点击右侧生成新二维码。'
                          : 'A device is already paired. Generate a new QR code to add another.'
                        : txt(COPY.remote.qrExpired, isZh)}
                  </p>

                  {boundAddress && (
                    <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-ink-secondary">
                      <span>{txt(COPY.remote.bindAddressLabel, isZh)}:</span>
                      <code className="font-mono-tabular px-2 py-0.5 rounded-lg bg-surface-inner border border-border-subtle text-ink-primary select-all">
                        {`http://${boundAddress}/remote`}
                      </code>
                      {status?.desktop_connected && (
                        <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-status-emerald-bg border border-status-emerald-border text-status-emerald-ink">
                          {txt(COPY.remote.desktopBridgeOnline, isZh)}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="shrink-0 flex items-center">
                  <PillButton
                    size="xs"
                    variant={sessions.length > 0 ? 'secondary' : 'primary'}
                    disabled={busyAction !== null}
                    soundEnabled={soundEnabled}
                    aria-label={txt(COPY.a11y.remoteRefreshQr, isZh)}
                    onClick={() => void handleRefreshPairing()}
                  >
                    {busyAction === 'refresh' ? (
                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="w-3 h-3" aria-hidden="true" />
                    )}
                    <span>
                      {sessions.length > 0 && !(pairingUrl && !validPairingUrl)
                        ? isZh
                          ? '生成新二维码'
                          : 'New QR Code'
                        : txt(COPY.remote.refreshQr, isZh)}
                    </span>
                  </PillButton>
                </div>
              </div>
            )}

            {/* Row 4: Paired / Connected Devices (visible when enabled) */}
            {isEnabled && (
              <div className="px-5 py-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    data-testid="remote-devices-heading"
                    className="text-[13px] font-medium text-ink-primary"
                  >
                    {fmt(txt(COPY.remote.devicesTitle, isZh), { count: sessions.length })}
                  </span>
                  {sessions.length > 1 && (
                    <PillButton
                      size="xs"
                      variant="danger"
                      disabled={busyAction !== null}
                      soundEnabled={soundEnabled}
                      aria-label={txt(COPY.a11y.remoteKickAll, isZh)}
                      onClick={() => void handleRevokeAll()}
                    >
                      {busyAction === 'revoke' ? (
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Unplug className="w-3 h-3" aria-hidden="true" />
                      )}
                      <span>{txt(COPY.remote.kickAllDevices, isZh)}</span>
                    </PillButton>
                  )}
                </div>

                {sessions.length === 0 ? (
                  <p className="text-[11.5px] text-ink-muted">
                    {txt(COPY.remote.devicesEmpty, isZh)}
                  </p>
                ) : (
                  <ul className="space-y-1.5" data-testid="remote-sessions-list">
                    {sessions.map((sess) => (
                      <li
                        key={sess.session_id}
                        className="px-3 py-2 rounded-xl bg-surface-inner/60 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[12.5px] font-medium text-ink-primary truncate">
                              {sess.device_name}
                            </span>
                            <span className="font-mono-tabular text-[11px] text-ink-muted">
                              {sess.client_ip}
                            </span>
                            <span
                              className={`text-[10.5px] px-2 py-0.5 rounded-full border ${
                                sess.ws_connected
                                  ? 'bg-status-emerald-bg border-status-emerald-border text-status-emerald-ink'
                                  : 'bg-surface-card border-border-subtle text-ink-muted'
                              }`}
                            >
                              {sess.ws_connected
                                ? txt(COPY.remote.deviceOnline, isZh)
                                : txt(COPY.remote.devicePaired, isZh)}
                            </span>
                          </div>
                          <div className="text-[11px] text-ink-muted font-mono-tabular">
                            {fmt(txt(COPY.remote.deviceLastSeen, isZh), {
                              time: formatLastSeen(sess.last_seen_at, isZh),
                            })}
                          </div>
                        </div>

                        <PillButton
                          size="xs"
                          variant="ghost"
                          disabled={busyAction !== null || revokingId === sess.session_id}
                          soundEnabled={soundEnabled}
                          aria-label={fmt(txt(COPY.a11y.remoteKickDevice, isZh), {
                            name: sess.device_name,
                          })}
                          onClick={() => void handleRevokeSession(sess)}
                          className="border border-border-default shrink-0"
                        >
                          {revokingId === sess.session_id ? (
                            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <Unplug className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{txt(COPY.remote.kickDevice, isZh)}</span>
                        </PillButton>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Row 5: Security & Firewall Notice (compact expandable once devices are paired) */}
            {sessions.length > 0 ? (
              <div data-testid="remote-security-notice" className="px-5 py-3">
                <button
                  type="button"
                  aria-expanded={securityExpanded}
                  onClick={() => setSecurityExpanded((v) => !v)}
                  className="inline-flex items-center gap-2 text-[11.5px] text-ink-muted hover:text-ink-secondary transition-colors cursor-pointer"
                >
                  <ShieldAlert
                    className="w-3.5 h-3.5 text-status-amber-ink shrink-0"
                    aria-hidden="true"
                  />
                  <span className="font-medium">{txt(COPY.remote.securityTitle, isZh)}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${securityExpanded ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>
                {securityExpanded && (
                  <div className="min-w-0 space-y-1 text-[11.5px] leading-relaxed mt-2 pl-[22px]">
                    <p className="text-ink-secondary">
                      {txt(COPY.remote.securityHttpNotice, isZh)}
                    </p>
                    <p className="text-ink-muted">
                      {txt(COPY.remote.securityFirewallNotice, isZh)}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div
                data-testid="remote-security-notice"
                className="px-5 py-3.5 flex items-start gap-2.5"
              >
                <ShieldAlert
                  className="w-4 h-4 text-status-amber-ink shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="min-w-0 space-y-1 text-[11.5px] leading-relaxed">
                  <div className="font-medium text-ink-primary">
                    {txt(COPY.remote.securityTitle, isZh)}
                  </div>
                  <p className="text-ink-secondary">
                    {txt(COPY.remote.securityHttpNotice, isZh)}
                  </p>
                  <p className="text-ink-muted">
                    {txt(COPY.remote.securityFirewallNotice, isZh)}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </ConcentricCard>
    </section>
  )
}
