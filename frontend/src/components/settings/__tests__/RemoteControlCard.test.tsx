// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COPY, txt } from '../../../lib/copy'
import type { RemoteNetworkInterface, RemoteStatusResponse } from '../../../types'
import {
  RemoteControlCard,
  buildQrSvgModel,
  formatCountdownMmSs,
  formatInterfaceOptionLabel,
  isAllowedPrivateIpv4,
  isValidOneTimePairingUrl,
} from '../RemoteControlCard'

// Enable React 19 act() support in Vitest happy-dom
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// Disable happy-dom's incomplete WAAPI implementation (its Animation.cancel() emits unhandled AbortError)
if (typeof Element !== 'undefined') {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: undefined,
  })
}

const PHYSICAL_NIC: RemoteNetworkInterface = {
  ip: '192.168.1.24',
  interface: 'en0',
  label: 'en0 (192.168.1.24)',
  is_virtual: false,
  is_vpn: false,
  is_cgnat: false,
  is_default_route: true,
  recommended: true,
  priority: 140,
}

const VPN_NIC: RemoteNetworkInterface = {
  ip: '100.64.0.9',
  interface: 'utun4',
  label: 'utun4 (100.64.0.9)',
  is_virtual: true,
  is_vpn: true,
  is_cgnat: true,
  is_default_route: false,
  recommended: false,
  priority: 0,
}

const VIRTUAL_NIC: RemoteNetworkInterface = {
  ip: '172.17.0.1',
  interface: 'docker0',
  label: 'docker0 (172.17.0.1)',
  is_virtual: true,
  is_vpn: false,
  is_cgnat: false,
  is_default_route: false,
  recommended: false,
  priority: 50,
}

function makeStatus(overrides: Partial<RemoteStatusResponse> = {}): RemoteStatusResponse {
  return {
    ok: true,
    enabled: false,
    bind_ip: null,
    port: null,
    url: null,
    pairing_url: null,
    pairing_code: null,
    pairing_expires_in: 0,
    desktop_connected: false,
    active_sessions: 0,
    sessions: [],
    interfaces: [PHYSICAL_NIC, VIRTUAL_NIC, VPN_NIC],
    preferred_ip: PHYSICAL_NIC.ip,
    default_port: 8799,
    last_error: null,
    ...overrides,
  }
}

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('RemoteControlCard pure helpers', () => {
  it('strictly validates private IPv4, explicit ports, and high-entropy #pair= one-time URLs (P2-2)', () => {
    // Valid RFC1918 & CGNAT (aligned with remote_control.py:classify_private_ipv4)
    expect(isAllowedPrivateIpv4('192.168.1.24')).toBe(true)
    expect(isAllowedPrivateIpv4('10.0.0.5')).toBe(true)
    expect(isAllowedPrivateIpv4('172.16.0.1')).toBe(true)
    expect(isAllowedPrivateIpv4('172.31.255.254')).toBe(true)
    expect(isAllowedPrivateIpv4('100.64.0.9')).toBe(true)
    expect(isAllowedPrivateIpv4('100.127.255.1')).toBe(true)

    expect(isValidOneTimePairingUrl('http://192.168.1.24:8799/remote#pair=AbCdEfGh123456')).toBe(true)
    expect(isValidOneTimePairingUrl('http://10.0.0.5:8799/remote#pair=AbCdEfGh123456')).toBe(true)
    expect(isValidOneTimePairingUrl('http://172.16.10.2:8799/remote#pair=AbCdEfGh123456')).toBe(true)
    expect(isValidOneTimePairingUrl('http://100.64.0.9:8799/remote#pair=AbCdEfGh123456')).toBe(true)

    // Strictly rejected malformed, public, loopback, link-local, proxy-TUN, domain, bad-port, and polluted URLs
    const rejectedUrls = [
      'http://999.999.999.999:99999/remote#pair=AbCdEfGh123456',
      'http://8.8.8.8:8799/remote#pair=AbCdEfGh123456',
      'http://127.0.0.1:8799/remote#pair=AbCdEfGh123456',
      'http://0.0.0.0:8799/remote#pair=AbCdEfGh123456',
      'http://169.254.1.1:8799/remote#pair=AbCdEfGh123456',
      'http://198.18.0.1:8799/remote#pair=AbCdEfGh123456',
      'http://172.32.0.1:8799/remote#pair=AbCdEfGh123456',
      'http://evil.example:8799/remote#pair=abc',
      'http://evil.example:8799/remote#pair=AbCdEfGh123456',
      'http://192.168.01.24:8799/remote#pair=AbCdEfGh123456',
      'http://192.168.1.24:0/remote#pair=AbCdEfGh123456',
      'http://192.168.1.24:65536/remote#pair=AbCdEfGh123456',
      'http://192.168.1.24/remote#pair=AbCdEfGh123456',
      'https://192.168.1.24:8799/remote#pair=AbCdEfGh123456',
      'http://user:pass@192.168.1.24:8799/remote#pair=AbCdEfGh123456',
      'http://192.168.1.24:8799/remote',
      'http://192.168.1.24:8799/remote?token=secret#pair=AbCdEfGh123456',
      'http://192.168.1.24:8799/remote#pair=AbCdEfGh123456&session=xyz',
      'http://192.168.1.24:8799/remote#pair=short',
    ]
    for (const bad of rejectedUrls) {
      expect(isValidOneTimePairingUrl(bad), bad).toBe(false)
    }
  })

  it('builds a valid SVG QR model with ISO 4-module quiet zone', () => {
    const model = buildQrSvgModel('http://192.168.1.24:8799/remote#pair=AbCdEfGh123456')
    expect(model.size).toBeGreaterThanOrEqual(29) // >= version 1 (21) + 2*4 border
    expect(model.path.startsWith('M')).toBe(true)
  })

  it('formats countdown and distinguishes physical / virtual / VPN interfaces', () => {
    expect(formatCountdownMmSs(300)).toBe('05:00')
    expect(formatCountdownMmSs(65)).toBe('01:05')
    expect(formatCountdownMmSs(0)).toBe('00:00')
    expect(formatInterfaceOptionLabel(PHYSICAL_NIC, true)).toContain('物理私网')
    expect(formatInterfaceOptionLabel(PHYSICAL_NIC, true)).toContain('推荐')
    expect(formatInterfaceOptionLabel(VIRTUAL_NIC, true)).toContain('虚拟网卡')
    expect(formatInterfaceOptionLabel(VPN_NIC, true)).toContain('VPN')
  })
})

describe('RemoteControlCard interactive UI & accessibility', () => {
  let container: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    globalThis.fetch = originalFetch
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('renders disabled by default, toggles on/off, renders SVG QR, and exposes security & a11y labels', async () => {
    const enabledState = makeStatus({
      enabled: true,
      bind_ip: PHYSICAL_NIC.ip,
      port: 8799,
      url: 'http://192.168.1.24:8799/remote',
      pairing_url: 'http://192.168.1.24:8799/remote#pair=OneTimeCode987654',
      pairing_code: 'OneTimeCode987654',
      pairing_expires_in: 300,
      desktop_connected: true,
    })

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/status' && method === 'GET') return jsonResp(makeStatus())
      if (url === '/api/remote/enable' && method === 'POST') return jsonResp(enabledState)
      if (url === '/api/remote/disable' && method === 'POST') return jsonResp(makeStatus())
      return jsonResp({ ok: true })
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const onNotify = vi.fn()
    const onEnabledChange = vi.fn()

    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="zh"
          soundEnabled={false}
          onNotify={onNotify}
          onRemoteEnabledChange={onEnabledChange}
          pollIntervalMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // Default off
    const toggle = container.querySelector('[role="switch"]') as HTMLButtonElement | null
    expect(toggle).not.toBeNull()
    expect(toggle?.getAttribute('aria-checked')).toBe('false')
    expect(toggle?.getAttribute('aria-label')).toBe(txt(COPY.a11y.remoteToggle, true))
    expect(container.querySelector('[data-testid="remote-status-badge"]')?.textContent).toContain('已关闭')
    expect(container.querySelector('[data-testid="remote-pairing-qr-svg"]')).toBeNull()

    // Security & firewall notices always visible; copy reflects independent phone local playback
    const notice = container.querySelector('[data-testid="remote-security-notice"]')?.textContent || ''
    expect(notice).toContain('受信任私有网络')
    expect(notice).toContain('不提供端到端加密')
    expect(notice).toContain('仅私有网络')
    expect(container.textContent).toContain('局域网手机访问')
    expect(container.textContent).toContain('手机本地播放')
    expect(container.textContent).not.toContain('遥控')
    expect(container.querySelector('[data-testid="remote-interface-switch-hint"]')?.textContent).toContain(
      '作废旧会话与旧二维码',
    )

    // Toggle ON
    await act(async () => {
      toggle?.click()
    })
    await flushMicrotasks()

    expect(onEnabledChange).toHaveBeenLastCalledWith(true)
    expect(toggle?.getAttribute('aria-checked')).toBe('true')
    expect(container.querySelector('[data-testid="remote-status-badge"]')?.textContent).toContain('已开启')
    expect(container.querySelector('[data-testid="remote-bound-address"]')?.textContent).toBe('192.168.1.24:8799')

    const svg = container.querySelector('[data-testid="remote-pairing-qr-svg"]')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('role')).toBe('img')
    expect(svg?.getAttribute('aria-label')).toBe(txt(COPY.a11y.remoteQrImage, true))
    expect(svg?.querySelector('rect')?.getAttribute('fill')).toBe('#ffffff')
    expect(svg?.querySelector('path')?.getAttribute('d')).toBeTruthy()
    expect(container.querySelector('[data-testid="remote-pairing-countdown"]')?.textContent).toContain('05:00')

    // Toggle OFF
    await act(async () => {
      toggle?.click()
    })
    await flushMicrotasks()

    expect(onEnabledChange).toHaveBeenLastCalledWith(false)
    expect(toggle?.getAttribute('aria-checked')).toBe('false')
    expect(container.querySelector('[data-testid="remote-pairing-qr-svg"]')).toBeNull()
  })

  it('handles TTL countdown expiration, manual QR refresh, NIC switching, and single/all session revocation', async () => {
    vi.useFakeTimers()

    let currentStatus = makeStatus({
      enabled: true,
      bind_ip: PHYSICAL_NIC.ip,
      port: 8799,
      url: 'http://192.168.1.24:8799/remote',
      pairing_url: 'http://192.168.1.24:8799/remote#pair=InitialCode12345',
      pairing_code: 'InitialCode12345',
      pairing_expires_in: 2,
      active_sessions: 2,
      sessions: [
        {
          session_id: 'rem_aaa',
          device_name: 'iPhone',
          client_ip: '192.168.1.50',
          created_at: 1700000000,
          last_seen_at: 1700000100,
          ws_connected: true,
        },
        {
          session_id: 'rem_bbb',
          device_name: 'iPad',
          client_ip: '192.168.1.51',
          created_at: 1700000000,
          last_seen_at: 1700000050,
          ws_connected: false,
        },
      ],
    })

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/status' && method === 'GET') {
        return jsonResp(currentStatus)
      }
      if (url === '/api/remote/pairing/refresh' && method === 'POST') {
        currentStatus = {
          ...currentStatus,
          pairing_url: 'http://192.168.1.24:8799/remote#pair=RefreshedCode67890',
          pairing_code: 'RefreshedCode67890',
          pairing_expires_in: 300,
        }
        return jsonResp(currentStatus)
      }
      if (url === '/api/remote/enable' && method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as { bind_ip?: string }
        const nextIp = body.bind_ip || VPN_NIC.ip
        currentStatus = {
          ...currentStatus,
          bind_ip: nextIp,
          url: `http://${nextIp}:8799/remote`,
          pairing_url: `http://${nextIp}:8799/remote#pair=NewNicCode54321`,
          pairing_code: 'NewNicCode54321',
          pairing_expires_in: 300,
          active_sessions: 0,
          sessions: [],
        }
        return jsonResp(currentStatus)
      }
      if (url.startsWith('/api/remote/sessions/rem_') && method === 'DELETE') {
        const sid = url.split('/').pop() || ''
        currentStatus = {
          ...currentStatus,
          active_sessions: Math.max(0, currentStatus.sessions.length - 1),
          sessions: currentStatus.sessions.filter((s) => s.session_id !== sid),
        }
        return jsonResp({ ok: true, revoked_session_id: sid, active_sessions: currentStatus.sessions.length })
      }
      if (url === '/api/remote/sessions' && method === 'DELETE') {
        currentStatus = {
          ...currentStatus,
          active_sessions: 0,
          sessions: [],
        }
        return jsonResp({ ok: true, revoked_count: 1, active_sessions: 0 })
      }
      return jsonResp({ ok: true })
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const onNotify = vi.fn()

    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="zh"
          soundEnabled={false}
          onNotify={onNotify}
          pollIntervalMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // Initial countdown 00:02 -> advance 2s -> expired
    expect(container.querySelector('[data-testid="remote-pairing-countdown"]')?.textContent).toContain('00:02')
    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(container.querySelector('[data-testid="remote-pairing-qr-svg"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-pairing-expired-badge"]')).not.toBeNull()

    // Click Refresh QR -> restores QR & 05:00 countdown
    const refreshBtn = container.querySelector(
      `button[aria-label="${txt(COPY.a11y.remoteRefreshQr, true)}"]`,
    ) as HTMLButtonElement | null
    expect(refreshBtn).not.toBeNull()
    await act(async () => {
      refreshBtn?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-pairing-qr-svg"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-pairing-countdown"]')?.textContent).toContain('05:00')

    // Revoke single device (iPhone) -> 1 device remains, so "disconnect all" stays hidden
    expect(container.querySelector('[data-testid="remote-devices-heading"]')?.textContent).toContain('2')
    expect(container.querySelector(`button[aria-label="${txt(COPY.a11y.remoteKickAll, true)}"]`)).not.toBeNull()
    const kickIphoneBtn = container.querySelector(
      'button[aria-label="断开设备 iPhone"]',
    ) as HTMLButtonElement | null
    expect(kickIphoneBtn).not.toBeNull()
    await act(async () => {
      kickIphoneBtn?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-devices-heading"]')?.textContent).toContain('1')
    // With a single remaining device, only the inline "断开" button is shown
    expect(container.querySelector(`button[aria-label="${txt(COPY.a11y.remoteKickAll, true)}"]`)).toBeNull()
    const kickLastBtn = container.querySelector('button[aria-label="断开设备 iPad"]') as HTMLButtonElement | null
    expect(kickLastBtn).not.toBeNull()
    await act(async () => {
      kickLastBtn?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-devices-heading"]')?.textContent).toContain('0')

    // Switch network interface via Select -> calls POST /api/remote/enable with new bind_ip
    const selectTrigger = container.querySelector(
      '[data-testid="remote-interface-trigger"]',
    ) as HTMLButtonElement | null
    expect(selectTrigger).not.toBeNull()
    expect(selectTrigger?.getAttribute('title')).toBe(txt(COPY.a11y.remoteInterfaceSelect, true))
    expect(selectTrigger?.getAttribute('aria-label')).toContain(txt(COPY.a11y.remoteInterfaceSelect, true))
    await act(async () => {
      selectTrigger?.click()
    })
    const vpnOption = container.querySelector('[role="option"][data-listbox-id="100.64.0.9"]') as HTMLButtonElement | null
    expect(vpnOption).not.toBeNull()
    expect(vpnOption?.textContent).toContain('VPN')
    await act(async () => {
      vpnOption?.click()
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-testid="remote-bound-address"]')?.textContent).toBe('100.64.0.9:8799')
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('旧会话与二维码已作废'), 'warning')
  })

  it('refuses to render QR SVG for invalid credential-bearing URLs and localizes a11y attributes in English', async () => {
    globalThis.fetch = vi.fn(async () =>
      jsonResp(
        makeStatus({
          enabled: true,
          bind_ip: PHYSICAL_NIC.ip,
          port: 8799,
          url: 'http://192.168.1.24:8799/remote',
          pairing_url: 'http://192.168.1.24:8799/remote?token=leaked_long_lived_secret',
          pairing_expires_in: 300,
        }),
      ),
    ) as unknown as typeof fetch

    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="en"
          soundEnabled={false}
          onNotify={vi.fn()}
          pollIntervalMs={0}
        />,
      )
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-testid="remote-pairing-qr-svg"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-pairing-expired-box"]')?.textContent).toContain(
      txt(COPY.remote.qrInvalidUrl, false),
    )
    expect(container.querySelector('[role="switch"]')?.getAttribute('aria-label')).toBe(
      txt(COPY.a11y.remoteToggle, false),
    )
    const notice = container.querySelector('[data-testid="remote-security-notice"]')?.textContent || ''
    expect(notice).toContain('trusted private networks')
    expect(notice).toContain('Private networks')
  })

  it('refuses to render QR SVG for public IP, loopback, out-of-range IP/port, and external domain URLs (P2-2)', async () => {
    const badPairingUrls = [
      'http://999.999.999.999:99999/remote#pair=AbCdEfGh123456',
      'http://8.8.8.8:8799/remote#pair=AbCdEfGh123456',
      'http://127.0.0.1:8799/remote#pair=AbCdEfGh123456',
      'http://0.0.0.0:8799/remote#pair=AbCdEfGh123456',
      'http://169.254.1.1:8799/remote#pair=AbCdEfGh123456',
      'http://198.18.0.1:8799/remote#pair=AbCdEfGh123456',
      'http://evil.example:8799/remote#pair=abc',
    ]

    for (const badUrl of badPairingUrls) {
      globalThis.fetch = vi.fn(async () =>
        jsonResp(
          makeStatus({
            enabled: true,
            bind_ip: PHYSICAL_NIC.ip,
            port: 8799,
            url: 'http://192.168.1.24:8799/remote',
            pairing_url: badUrl,
            pairing_expires_in: 300,
          }),
        ),
      ) as unknown as typeof fetch

      await act(async () => {
        root.render(
          <RemoteControlCard
            key={badUrl}
            locale="zh"
            soundEnabled={false}
            onNotify={vi.fn()}
            pollIntervalMs={0}
          />,
        )
      })
      await flushMicrotasks()

      expect(container.querySelector('[data-testid="remote-pairing-qr-svg"]'), badUrl).toBeNull()
      expect(container.querySelector('[data-testid="remote-pairing-expired-box"]')?.textContent).toContain(
        txt(COPY.remote.qrInvalidUrl, true),
      )
    }
  })

  it('displays explicit pairing_code with copy button and 3-item connection tips when QR is active (#1, #19)', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    globalThis.fetch = vi.fn(async () =>
      jsonResp(
        makeStatus({
          enabled: true,
          bind_ip: PHYSICAL_NIC.ip,
          port: 8799,
          url: 'http://192.168.1.24:8799/remote',
          pairing_url: 'http://192.168.1.24:8799/remote#pair=ExplicitCode_998877',
          pairing_code: 'ExplicitCode_998877',
          pairing_expires_in: 240,
        }),
      ),
    ) as unknown as typeof fetch

    const onNotify = vi.fn()
    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="zh"
          soundEnabled={false}
          onNotify={onNotify}
          pollIntervalMs={0}
        />,
      )
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-testid="remote-pairing-code"]')?.textContent).toBe(
      'ExplicitCode_998877',
    )
    const copyCodeBtn = container.querySelector('[data-testid="remote-copy-code-btn"]') as HTMLButtonElement | null
    expect(copyCodeBtn).not.toBeNull()
    await act(async () => {
      copyCodeBtn?.click()
    })
    await flushMicrotasks()
    expect(writeText).toHaveBeenCalledWith('ExplicitCode_998877')
    expect(onNotify).toHaveBeenCalledWith(txt(COPY.remote.copiedPairCode, true), 'success')

    const tips = container.querySelector('[data-testid="remote-qr-tips"]')?.textContent || ''
    expect(tips).toContain('微信扫一扫')
    expect(tips).toContain('访客网络')
    expect(tips).toContain('VPN')
  })

  it('shows inline loadError + retry (NOT fake no-interfaces) on fetch failure, surfaces last_error, and warns on VPN NIC with 1-click switch (#7, #19)', async () => {
    let mode: 'fail' | 'vpn' | 'physical' = 'fail'
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/remote/status') {
        if (mode === 'fail') throw new TypeError('Failed to fetch')
        if (mode === 'vpn') {
          return jsonResp(
            makeStatus({
              enabled: true,
              bind_ip: VPN_NIC.ip,
              port: 8799,
              url: `http://${VPN_NIC.ip}:8799/remote`,
              pairing_url: `http://${VPN_NIC.ip}:8799/remote#pair=VpnCode_123456`,
              pairing_code: 'VpnCode_123456',
              pairing_expires_in: 300,
              last_error: '绑定 192.168.1.24:8799 失败',
            }),
          )
        }
        return jsonResp(
          makeStatus({
            enabled: true,
            bind_ip: PHYSICAL_NIC.ip,
            port: 8799,
            url: `http://${PHYSICAL_NIC.ip}:8799/remote`,
            pairing_url: `http://${PHYSICAL_NIC.ip}:8799/remote#pair=PhysCode_123456`,
            pairing_code: 'PhysCode_123456',
            pairing_expires_in: 300,
          }),
        )
      }
      if (url === '/api/remote/enable' && (init?.method || '').toUpperCase() === 'POST') {
        mode = 'physical'
        return jsonResp(
          makeStatus({
            enabled: true,
            bind_ip: PHYSICAL_NIC.ip,
            port: 8799,
            url: `http://${PHYSICAL_NIC.ip}:8799/remote`,
            pairing_url: `http://${PHYSICAL_NIC.ip}:8799/remote#pair=PhysCode_123456`,
            pairing_code: 'PhysCode_123456',
            pairing_expires_in: 300,
          }),
        )
      }
      return jsonResp({ ok: true })
    }) as unknown as typeof fetch

    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="zh"
          soundEnabled={false}
          onNotify={vi.fn()}
          pollIntervalMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // Initial load failure -> error box + retry, NOT fake "no interfaces"
    expect(container.querySelector('[data-testid="remote-load-error"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="remote-no-interfaces"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-load-error"]')?.textContent).not.toContain('Failed to fetch')

    // Retry -> loads VPN status with last_error & VPN warning
    mode = 'vpn'
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-retry-status-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-testid="remote-load-error"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-last-error"]')?.textContent).toContain('绑定 192.168.1.24:8799 失败')
    expect(container.querySelector('[data-testid="remote-vpn-nic-warning"]')).not.toBeNull()

    // 1-click switch back to recommended physical NIC
    await act(async () => {
      ;(container.querySelector('[data-testid="remote-switch-recommended-nic-btn"]') as HTMLButtonElement)?.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-bound-address"]')?.textContent).toBe('192.168.1.24:8799')
    expect(container.querySelector('[data-testid="remote-vpn-nic-warning"]')).toBeNull()
  })

  it('requires confirmDialog before disabling, switching NIC, or disconnecting the single paired device (#20)', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/status') {
        return jsonResp(
          makeStatus({
            enabled: true,
            bind_ip: PHYSICAL_NIC.ip,
            port: 8799,
            url: `http://${PHYSICAL_NIC.ip}:8799/remote`,
            pairing_url: `http://${PHYSICAL_NIC.ip}:8799/remote#pair=ActiveCode_1234`,
            pairing_code: 'ActiveCode_1234',
            pairing_expires_in: 300,
            active_sessions: 1,
            sessions: [
              {
                session_id: 'rem_live',
                device_name: 'iPhone',
                client_ip: '192.168.1.50',
                created_at: 1700000000,
                last_seen_at: 1700000100,
                ws_connected: true,
              },
            ],
          }),
        )
      }
      if (url === '/api/remote/disable' && method === 'POST') return jsonResp(makeStatus())
      if (url === '/api/remote/sessions/rem_live' && method === 'DELETE') {
        return jsonResp({ ok: true, revoked_session_id: 'rem_live', active_sessions: 0 })
      }
      if (url === '/api/remote/sessions' && method === 'DELETE') {
        return jsonResp({ ok: true, revoked_count: 1, active_sessions: 0 })
      }
      return jsonResp({ ok: true })
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    let confirmAnswer = false
    const confirmDialog = vi.fn(async () => confirmAnswer)

    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="zh"
          soundEnabled={false}
          onNotify={vi.fn()}
          confirmDialog={confirmDialog}
          pollIntervalMs={0}
        />,
      )
    })
    await flushMicrotasks()

    const toggle = container.querySelector('[role="switch"]') as HTMLButtonElement
    // Cancel disable -> POST /disable NOT called
    await act(async () => {
      toggle.click()
    })
    await flushMicrotasks()
    expect(confirmDialog).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalledWith('/api/remote/disable', expect.anything())

    // Single paired device: bulk "disconnect all" is hidden; only the inline per-device disconnect remains
    expect(container.querySelector(`button[aria-label="${txt(COPY.a11y.remoteKickAll, true)}"]`)).toBeNull()
    const kickSingleBtn = container.querySelector(
      'button[aria-label="断开设备 iPhone"]',
    ) as HTMLButtonElement | null
    expect(kickSingleBtn).not.toBeNull()

    // Cancel single-device disconnect -> confirmDialog shown, DELETE NOT sent
    await act(async () => {
      kickSingleBtn?.click()
    })
    await flushMicrotasks()
    expect(confirmDialog).toHaveBeenCalledTimes(2)
    expect(fetchMock).not.toHaveBeenCalledWith('/api/remote/sessions/rem_live', expect.anything())
    expect(container.querySelector('button[aria-label="断开设备 iPhone"]')).not.toBeNull()

    // Cancel NIC switch with an active session -> confirmDialog shown, POST /enable NOT sent, bound address unchanged
    const selectTrigger = container.querySelector(
      '[data-testid="remote-interface-trigger"]',
    ) as HTMLButtonElement | null
    expect(selectTrigger).not.toBeNull()
    await act(async () => {
      selectTrigger?.click()
    })
    const vpnOption = container.querySelector('[role="option"][data-listbox-id="100.64.0.9"]') as HTMLButtonElement | null
    expect(vpnOption).not.toBeNull()
    await act(async () => {
      vpnOption?.click()
    })
    await flushMicrotasks()
    expect(confirmDialog).toHaveBeenCalledTimes(3)
    expect(fetchMock).not.toHaveBeenCalledWith('/api/remote/enable', expect.anything())
    expect(container.querySelector('[data-testid="remote-bound-address"]')?.textContent).toBe('192.168.1.24:8799')

    // Confirm disable -> POST /disable IS called
    confirmAnswer = true
    await act(async () => {
      toggle.click()
    })
    await flushMicrotasks()
    expect(confirmDialog).toHaveBeenCalledTimes(4)
    expect(fetchMock).toHaveBeenCalledWith('/api/remote/disable', expect.anything())
  })

  it('requires confirmDialog before disconnecting the single device and sends DELETE only after confirming', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/status') {
        return jsonResp(
          makeStatus({
            enabled: true,
            bind_ip: PHYSICAL_NIC.ip,
            port: 8799,
            url: `http://${PHYSICAL_NIC.ip}:8799/remote`,
            pairing_url: '',
            pairing_code: '',
            pairing_expires_in: 0,
            active_sessions: 1,
            sessions: [
              {
                session_id: 'rem_only',
                device_name: 'iPhone',
                client_ip: '192.168.1.50',
                created_at: 1700000000,
                last_seen_at: 1700000100,
                ws_connected: true,
              },
            ],
          }),
        )
      }
      if (url === '/api/remote/sessions/rem_only' && method === 'DELETE') {
        return jsonResp({ ok: true, revoked_session_id: 'rem_only', active_sessions: 0 })
      }
      return jsonResp({ ok: true })
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    let confirmAnswer = false
    const confirmDialog = vi.fn(async () => confirmAnswer)
    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="zh"
          soundEnabled={false}
          onNotify={vi.fn()}
          confirmDialog={confirmDialog}
          pollIntervalMs={0}
        />,
      )
    })
    await flushMicrotasks()

    const kickBtn = container.querySelector('button[aria-label="断开设备 iPhone"]') as HTMLButtonElement | null
    expect(kickBtn).not.toBeNull()
    await act(async () => {
      kickBtn?.click()
    })
    await flushMicrotasks()
    expect(confirmDialog).toHaveBeenCalledTimes(1)
    expect(confirmDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: txt(COPY.remote.confirmKickDeviceTitle, true),
        message: expect.stringContaining('iPhone'),
        danger: true,
      }),
    )
    expect(fetchMock).not.toHaveBeenCalledWith('/api/remote/sessions/rem_only', expect.anything())

    confirmAnswer = true
    await act(async () => {
      kickBtn?.click()
    })
    await flushMicrotasks()
    expect(confirmDialog).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenCalledWith('/api/remote/sessions/rem_only', expect.anything())
  })

  it('ignores out-of-order stale status GET A that resolves after newer write POST B (Round2 #6)', async () => {
    vi.useFakeTimers()
    let resolveDelayedPoll: ((res: Response) => void) | null = null
    let statusGetCount = 0

    const initialEnabled = makeStatus({
      enabled: true,
      bind_ip: PHYSICAL_NIC.ip,
      port: 8799,
      url: `http://${PHYSICAL_NIC.ip}:8799/remote`,
      pairing_url: `http://${PHYSICAL_NIC.ip}:8799/remote#pair=OldCode_111111`,
      pairing_code: 'OldCode_111111',
      pairing_expires_in: 200,
    })

    const refreshedStatus = makeStatus({
      enabled: true,
      bind_ip: PHYSICAL_NIC.ip,
      port: 8799,
      url: `http://${PHYSICAL_NIC.ip}:8799/remote`,
      pairing_url: `http://${PHYSICAL_NIC.ip}:8799/remote#pair=FreshCode_222222`,
      pairing_code: 'FreshCode_222222',
      pairing_expires_in: 300,
    })

    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/status' && method === 'GET') {
        statusGetCount += 1
        if (statusGetCount === 1) {
          return Promise.resolve(jsonResp(initialEnabled))
        }
        // Poll GET A: deliberately delayed so it resolves AFTER POST B
        return new Promise<Response>((resolve) => {
          resolveDelayedPoll = resolve
        })
      }
      if (url === '/api/remote/pairing/refresh' && method === 'POST') {
        return Promise.resolve(jsonResp(refreshedStatus))
      }
      return Promise.resolve(jsonResp({ ok: true }))
    }) as unknown as typeof fetch

    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="zh"
          soundEnabled={false}
          onNotify={vi.fn()}
          pollIntervalMs={1000}
        />,
      )
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-pairing-code"]')?.textContent).toBe('OldCode_111111')

    // Trigger poll GET A (stays in flight)
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(resolveDelayedPoll).not.toBeNull()

    // While GET A is in flight, user triggers POST B (Refresh QR) -> resolves immediately with FreshCode_222222
    const refreshBtn = container.querySelector(
      `button[aria-label="${txt(COPY.a11y.remoteRefreshQr, true)}"]`,
    ) as HTMLButtonElement
    await act(async () => {
      refreshBtn.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-pairing-code"]')?.textContent).toBe('FreshCode_222222')

    // Now stale GET A finally returns with OldCode_111111 -> MUST be ignored!
    await act(async () => {
      resolveDelayedPoll?.(jsonResp(initialEnabled))
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-pairing-code"]')?.textContent).toBe('FreshCode_222222')
    vi.useRealTimers()
  })

  it('triggers status recovery GET on refresh pairing !res.ok and network catch while still protecting newer generations (Round3 #2)', async () => {
    let refreshMode: 'not_ok' | 'throw' | 'ok' = 'not_ok'
    let statusGetCalls = 0
    let resolveDelayedRecoveryGet: ((res: Response) => void) | null = null

    const baseStatus = makeStatus({
      enabled: true,
      bind_ip: PHYSICAL_NIC.ip,
      port: 8799,
      url: `http://${PHYSICAL_NIC.ip}:8799/remote`,
      pairing_url: `http://${PHYSICAL_NIC.ip}:8799/remote#pair=BaseCode_111111`,
      pairing_code: 'BaseCode_111111',
      pairing_expires_in: 200,
    })
    const recoveredStatus1 = makeStatus({
      ...baseStatus,
      pairing_url: `http://${PHYSICAL_NIC.ip}:8799/remote#pair=Recovered_222222`,
      pairing_code: 'Recovered_222222',
    })
    const newerSuccessStatus = makeStatus({
      ...baseStatus,
      pairing_url: `http://${PHYSICAL_NIC.ip}:8799/remote#pair=NewerWin_333333`,
      pairing_code: 'NewerWin_333333',
    })

    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/status' && method === 'GET') {
        statusGetCalls += 1
        if (statusGetCalls === 1) return Promise.resolve(jsonResp(baseStatus))
        if (statusGetCalls === 2) return Promise.resolve(jsonResp(recoveredStatus1))
        // Third GET (triggered by catch branch): hold open so we verify a newer POST wins over it
        return new Promise<Response>((resolve) => {
          resolveDelayedRecoveryGet = resolve
        })
      }
      if (url === '/api/remote/pairing/refresh' && method === 'POST') {
        if (refreshMode === 'not_ok') return Promise.resolve(jsonResp({ ok: false, detail: '刷新受限' }))
        if (refreshMode === 'throw') return Promise.reject(new TypeError('Failed to fetch'))
        return Promise.resolve(jsonResp(newerSuccessStatus))
      }
      return Promise.resolve(jsonResp({ ok: true }))
    }) as unknown as typeof fetch

    const onNotify = vi.fn()
    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="zh"
          soundEnabled={false}
          onNotify={onNotify}
          pollIntervalMs={0}
        />,
      )
    })
    await flushMicrotasks()
    expect(statusGetCalls).toBe(1)

    const refreshBtn = container.querySelector(
      `button[aria-label="${txt(COPY.a11y.remoteRefreshQr, true)}"]`,
    ) as HTMLButtonElement

    // Branch 1: !res.ok -> shows error AND fetches status to recover server state
    refreshMode = 'not_ok'
    await act(async () => {
      refreshBtn.click()
    })
    await flushMicrotasks()
    expect(onNotify).toHaveBeenCalledWith('刷新受限', 'error')
    expect(statusGetCalls).toBe(2)
    expect(container.querySelector('[data-testid="remote-pairing-code"]')?.textContent).toBe('Recovered_222222')

    // Branch 2: catch network throw -> shows error AND triggers status recovery GET (#3)
    refreshMode = 'throw'
    await act(async () => {
      refreshBtn.click()
    })
    await flushMicrotasks()
    expect(statusGetCalls).toBe(3)
    expect(resolveDelayedRecoveryGet).not.toBeNull()

    // Newer refresh POST succeeds before delayed recovery GET #3 returns -> newer state MUST NOT be overwritten
    refreshMode = 'ok'
    await act(async () => {
      refreshBtn.click()
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-pairing-code"]')?.textContent).toBe('NewerWin_333333')

    await act(async () => {
      resolveDelayedRecoveryGet?.(jsonResp(baseStatus))
    })
    await flushMicrotasks()
    expect(container.querySelector('[data-testid="remote-pairing-code"]')?.textContent).toBe('NewerWin_333333')
  })

  it('renders compact paired-device prompt without giant QR placeholder or tips when already paired and QR is expired', async () => {
    globalThis.fetch = vi.fn(async () =>
      jsonResp(
        makeStatus({
          enabled: true,
          bind_ip: '192.168.1.24',
          port: 8799,
          pairing_url: '',
          pairing_code: '',
          pairing_expires_in: 0,
          sessions: [
            {
              session_id: 's-android',
              device_name: 'Android 手机',
              client_ip: '192.168.101.133',
              created_at: 1700000000,
              last_seen_at: 1700000050,
              ws_connected: false,
            },
          ],
        }),
      ),
    ) as unknown as typeof fetch

    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="zh"
          soundEnabled={false}
          onNotify={vi.fn()}
          pollIntervalMs={0}
        />,
      )
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-testid="remote-pairing-qr-svg"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-qr-tips"]')).toBeNull()
    expect(container.querySelector('[data-testid="remote-pairing-expired-badge"]')?.textContent).toContain('已配对 1 台')
    expect(container.querySelector('[data-testid="remote-pairing-expired-box"]')?.textContent).toContain('当前已有已配对设备')
    expect(
      container.querySelector(`button[aria-label="${txt(COPY.a11y.remoteRefreshQr, true)}"]`),
    ).not.toBeNull()
  })

  it('collapses connection tips and security notice by default once a device is paired, and requires confirmDialog for disconnect-all with 2+ devices', async () => {
    let currentStatus = makeStatus({
      enabled: true,
      bind_ip: PHYSICAL_NIC.ip,
      port: 8799,
      url: `http://${PHYSICAL_NIC.ip}:8799/remote`,
      pairing_url: `http://${PHYSICAL_NIC.ip}:8799/remote#pair=TwoDeviceCode_12345`,
      pairing_code: 'TwoDeviceCode_12345',
      pairing_expires_in: 300,
      active_sessions: 2,
      sessions: [
        {
          session_id: 'rem_1',
          device_name: 'iPhone',
          client_ip: '192.168.1.50',
          created_at: 1700000000,
          last_seen_at: 1700000100,
          ws_connected: true,
        },
        {
          session_id: 'rem_2',
          device_name: 'iPad',
          client_ip: '192.168.1.51',
          created_at: 1700000000,
          last_seen_at: 1700000050,
          ws_connected: false,
        },
      ],
    })
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      if (url === '/api/remote/status' && method === 'GET') return jsonResp(currentStatus)
      if (url === '/api/remote/sessions' && method === 'DELETE') {
        currentStatus = { ...currentStatus, active_sessions: 0, sessions: [] }
        return jsonResp({ ok: true, revoked_count: 2, active_sessions: 0 })
      }
      return jsonResp({ ok: true })
    }) as unknown as typeof fetch

    const confirmDialog = vi.fn(async () => false)
    await act(async () => {
      root.render(
        <RemoteControlCard
          locale="zh"
          soundEnabled={false}
          onNotify={vi.fn()}
          confirmDialog={confirmDialog}
          pollIntervalMs={0}
        />,
      )
    })
    await flushMicrotasks()

    // Tips & security are collapsed to one-line toggles when devices are already paired
    const tips = container.querySelector('[data-testid="remote-qr-tips"]') as HTMLElement
    expect(tips.textContent).toContain(txt(COPY.remote.qrTipsTitle, true))
    expect(tips.textContent).not.toContain('微信扫一扫')
    const tipsToggle = tips.querySelector('button') as HTMLButtonElement
    expect(tipsToggle.getAttribute('aria-expanded')).toBe('false')
    await act(async () => {
      tipsToggle.click()
    })
    expect(tips.textContent).toContain('微信扫一扫')
    expect(tips.textContent).toContain('VPN')

    const notice = container.querySelector('[data-testid="remote-security-notice"]') as HTMLElement
    expect(notice.textContent).toContain(txt(COPY.remote.securityTitle, true))
    expect(notice.textContent).not.toContain('不提供端到端加密')
    const noticeToggle = notice.querySelector('button') as HTMLButtonElement
    expect(noticeToggle.getAttribute('aria-expanded')).toBe('false')
    await act(async () => {
      noticeToggle.click()
    })
    expect(notice.textContent).toContain('不提供端到端加密')
    expect(notice.textContent).toContain('仅私有网络')

    // Disconnect-all with 2 devices: cancel confirm -> DELETE not called
    const kickAllBtn = container.querySelector(
      `button[aria-label="${txt(COPY.a11y.remoteKickAll, true)}"]`,
    ) as HTMLButtonElement | null
    expect(kickAllBtn).not.toBeNull()
    await act(async () => {
      kickAllBtn?.click()
    })
    await flushMicrotasks()
    expect(confirmDialog).toHaveBeenCalledTimes(1)
    expect(globalThis.fetch).not.toHaveBeenCalledWith('/api/remote/sessions', expect.anything())
    expect(container.querySelector('[data-testid="remote-devices-heading"]')?.textContent).toContain('2')
  })
})
