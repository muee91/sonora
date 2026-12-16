import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MobileRemoteWsClient,
  REMOTE_WS_OPEN,
  RemoteApiClient,
  RemoteApiError,
  buildMobileWsUrl,
  buildSafeRemoteDownloadUrl,
  buildSafeRemoteMediaUrl,
  extractAndScrubPairingCode,
  formatRemoteError,
  isSameOriginMobileWsUrl,
  isValidOpaqueHandle,
  parseManualPairingCode,
  type RemoteWebSocketLike,
} from '../remote-client'

function jsonResp(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  })
}

class FakeWebSocket implements RemoteWebSocketLike {
  readonly url: string
  readyState = 0
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null
  sent: string[] = []
  closedWith: { code?: number; reason?: string } | null = null

  constructor(url: string) {
    this.url = url
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3
    this.closedWith = { code, reason }
  }

  emitOpen(): void {
    this.readyState = REMOTE_WS_OPEN
    this.onopen?.({})
  }

  emitMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) })
  }

  emitClose(code: number, reason = ''): void {
    this.readyState = 3
    this.onclose?.({ code, reason })
  }
}

describe('remote-client security validators', () => {
  it('extracts #pair= code and IMMEDIATELY scrubs URL via history.replaceState, failing closed on scrub errors (P1-1)', () => {
    const calls: Array<{ data: unknown; unused: string; url?: string | URL | null }> = []
    const locOk = { hash: '#pair=OneTimeCode_AbCd1234', pathname: '/remote', search: '' }
    const histOk = {
      replaceState(data: unknown, unused: string, url?: string | URL | null) {
        calls.push({ data, unused, url })
        locOk.hash = ''
      },
    }

    const resOk = extractAndScrubPairingCode(locOk, histOk)
    expect(resOk).toEqual({ status: 'ok', code: 'OneTimeCode_AbCd1234' })
    expect(calls).toEqual([{ data: null, unused: '', url: '/remote' }])

    // Malformed pair hash is still scrubbed and returns invalid
    const locBad = { hash: '#pair=../../evil', pathname: '/remote', search: '' }
    const histBad = {
      replaceState() {
        locBad.hash = ''
      },
    }
    expect(extractAndScrubPairingCode(locBad, histBad)).toEqual({ status: 'invalid' })
    expect(locBad.hash).toBe('')

    // Fail-closed 1: replaceState throws -> scrub_failed
    const locThrow = { hash: '#pair=OneTimeCode_AbCd1234', pathname: '/remote', search: '' }
    const histThrow = {
      replaceState() {
        throw new Error('SecurityError: History API blocked')
      },
    }
    expect(extractAndScrubPairingCode(locThrow, histThrow)).toEqual({ status: 'scrub_failed' })

    // Fail-closed 2: replaceState returns but location.hash is still non-empty -> scrub_failed
    const locSticky = { hash: '#pair=OneTimeCode_AbCd1234', pathname: '/remote', search: '' }
    const histNoop = {
      replaceState() {
        // does not clear locSticky.hash
      },
    }
    expect(extractAndScrubPairingCode(locSticky, histNoop)).toEqual({ status: 'scrub_failed' })

    // Fail-closed 3: missing History API -> scrub_failed
    expect(
      extractAndScrubPairingCode(
        { hash: '#pair=OneTimeCode_AbCd1234', pathname: '/remote', search: '' },
        null,
      ),
    ).toEqual({ status: 'scrub_failed' })

    // Empty hash does not call replaceState
    calls.length = 0
    expect(extractAndScrubPairingCode({ hash: '', pathname: '/remote', search: '' }, histOk)).toEqual({
      status: 'none',
    })
    expect(calls).toHaveLength(0)
  })

  it('strictly validates opaque handles and blocks path traversal / injection / external URLs', () => {
    expect(isValidOpaqueHandle('AbCdEfGh_1234-5678')).toBe(true)
    expect(buildSafeRemoteMediaUrl('AbCdEfGh_1234-5678')).toBe('/api/remote/media/AbCdEfGh_1234-5678')
    expect(buildSafeRemoteDownloadUrl('AbCdEfGh_1234-5678')).toBe('/api/remote/download/AbCdEfGh_1234-5678')

    const malicious: unknown[] = [
      null,
      undefined,
      12345678,
      '',
      'short7',
      'a'.repeat(161),
      '../etc/passwd',
      'abc..defgh12',
      'abc/defgh1234',
      'abc\\defgh1234',
      'abc?token=12345',
      'abc#fragment123',
      'http://evil.example/a.wav',
      'javascript:alert(1)',
      'data:audio/wav;base64,AAAA',
      'abc%2fdefgh1234',
      'abc defgh1234',
      'abcdefgh\n1234',
    ]

    for (const bad of malicious) {
      expect(isValidOpaqueHandle(bad), String(bad)).toBe(false)
      expect(buildSafeRemoteMediaUrl(bad), String(bad)).toBeNull()
      expect(buildSafeRemoteDownloadUrl(bad), String(bad)).toBeNull()
    }
  })

  it('constructs and validates strictly same-origin mobile WebSocket URLs', () => {
    expect(buildMobileWsUrl({ protocol: 'http:', host: '192.168.1.24:8799' })).toBe(
      'ws://192.168.1.24:8799/api/remote/ws',
    )
    expect(buildMobileWsUrl({ protocol: 'https:', host: '192.168.1.24:8799' })).toBe(
      'wss://192.168.1.24:8799/api/remote/ws',
    )

    expect(
      isSameOriginMobileWsUrl('ws://192.168.1.24:8799/api/remote/ws', {
        protocol: 'http:',
        host: '192.168.1.24:8799',
      }),
    ).toBe(true)

    // Reject cross-origin, wrong path, bad protocol, userinfo, malformed port
    expect(
      isSameOriginMobileWsUrl('ws://192.168.1.99:8799/api/remote/ws', {
        protocol: 'http:',
        host: '192.168.1.24:8799',
      }),
    ).toBe(false)
    expect(
      isSameOriginMobileWsUrl('ws://evil.example/api/remote/ws', {
        protocol: 'http:',
        host: '192.168.1.24:8799',
      }),
    ).toBe(false)
    expect(buildMobileWsUrl({ protocol: 'javascript:', host: '192.168.1.24:8799' })).toBeNull()
    expect(buildMobileWsUrl({ protocol: 'http:', host: 'user:pass@192.168.1.24:8799' })).toBeNull()
    expect(buildMobileWsUrl({ protocol: 'http:', host: '192.168.1.24:99999' })).toBeNull()
    expect(buildMobileWsUrl({ protocol: 'http:', host: '192.168.1.24:8799/evil' })).toBeNull()
  })

  it('strictly parses bare pairing codes, exact single #pair= fragments, and full same-origin or private-LAN http /remote URLs (Round3 #1)', () => {
    const lanLoc = { protocol: 'http:', host: '192.168.1.24:8799' }
    const httpsLoc = { protocol: 'https:', host: 'sonora.example:8799' }

    // Valid (a) bare pairing code
    expect(parseManualPairingCode('  AbCdEf123456  ', lanLoc)).toEqual({ ok: true, code: 'AbCdEf123456' })
    // Valid (b) exact single #pair=... fragment
    expect(parseManualPairingCode('  #pair=AbCdEf123456  ', lanLoc)).toEqual({
      ok: true,
      code: 'AbCdEf123456',
    })
    // Valid (c) full http:// private LAN /remote (or /remote/) URL or exact same-origin URL
    expect(parseManualPairingCode('http://192.168.1.24:8799/remote#pair=AbCdEf123456', lanLoc)).toEqual({
      ok: true,
      code: 'AbCdEf123456',
    })
    expect(parseManualPairingCode('http://10.0.0.5:8799/remote/#pair=AbCdEf123456', lanLoc)).toEqual({
      ok: true,
      code: 'AbCdEf123456',
    })
    expect(
      parseManualPairingCode('http://127.0.0.1:8799/remote#pair=AbCdEf123456', {
        protocol: 'http:',
        host: '127.0.0.1:8799',
      }),
    ).toEqual({
      ok: true,
      code: 'AbCdEf123456',
    })
    expect(
      parseManualPairingCode('https://sonora.example:8799/remote#pair=AbCdEf123456', httpsLoc),
    ).toEqual({
      ok: true,
      code: 'AbCdEf123456',
    })

    // Protocol mismatch on same host MUST be rejected when current origin is https://sonora.example:8799
    expect(
      parseManualPairingCode('http://sonora.example:8799/remote#pair=AbCdEf123456', httpsLoc),
    ).toEqual({ ok: false, reason: 'invalid' })

    // Rejected: empty, extra fragment params, duplicate pair=, external domain, protocol mismatch,
    // userinfo, invalid/leading-zero/out-of-range port, wrong path, public IP, query params, bare key=value
    expect(parseManualPairingCode('   ', lanLoc)).toEqual({ ok: false, reason: 'empty' })
    const rejected = [
      '#pair=AbCdEf123456&foo=bar',
      '#pair=AbCdEf123456&pair=OtherCode123',
      '#foo=bar&pair=AbCdEf123456',
      'http://192.168.1.24:8799/remote#pair=AbCdEf123456&extra=1',
      'https://evil.example/#pair=AbCdEf123456',
      'https://192.168.1.24:8799/remote#pair=AbCdEf123456',
      'http://evil.example/remote#pair=AbCdEf123456',
      'http://user:pass@192.168.1.24:8799/remote#pair=AbCdEf123456',
      'http://192.168.1.24:0/remote#pair=AbCdEf123456',
      'http://192.168.1.24:08799/remote#pair=AbCdEf123456',
      'http://192.168.1.24:65536/remote#pair=AbCdEf123456',
      'http://8.8.8.8:8799/remote#pair=AbCdEf123456',
      'http://192.168.1.24:8799/admin#pair=AbCdEf123456',
      'http://192.168.1.24:8799/remote',
      'http://192.168.1.24:8799/remote?x=1#pair=AbCdEf123456',
      'http://192.168.1.24:8799/remote#pair=bad',
      'javascript:alert(1)#pair=AbCdEf123456',
      'pair=AbCdEf123456',
      '../etc/passwd',
    ]
    for (const bad of rejected) {
      expect(parseManualPairingCode(bad, lanLoc), bad).toEqual({ ok: false, reason: 'invalid' })
    }
  })

  it('formats network, HTTP, and unknown runtime errors strictly via allowlisted localized copy without leaking internals (#8, Round2 #7)', () => {
    const netZh = formatRemoteError(new TypeError('Failed to fetch'), true)
    expect(netZh).toContain('Wi-Fi')
    expect(netZh).not.toContain('Failed to fetch')

    const netEn = formatRemoteError(new TypeError('Failed to fetch'), false)
    expect(netEn).toContain('Wi-Fi')
    expect(netEn).not.toContain('Failed to fetch')

    // Network socket errors like ECONNRESET map cleanly to network error in both ZH and EN
    const resetEn = formatRemoteError(new Error('read ECONNRESET'), false)
    expect(resetEn).toContain('Wi-Fi')
    expect(resetEn).not.toContain('ECONNRESET')
    const resetZh = formatRemoteError(new Error('read ECONNRESET'), true)
    expect(resetZh).toContain('Wi-Fi')
    expect(resetZh).not.toContain('ECONNRESET')

    // Unknown English developer exceptions (e.g., RuntimeError: boom) NEVER pass through in EN or ZH
    const boomEn = formatRemoteError(new Error('RuntimeError: boom'), false)
    expect(boomEn).toBe('Request failed. Please try again.')
    expect(boomEn).not.toContain('RuntimeError')
    expect(boomEn).not.toContain('boom')
    const boomZh = formatRemoteError(new Error('RuntimeError: boom'), true)
    expect(boomZh).toBe('操作未能完成，请稍后重试。')
    const api400En = formatRemoteError(new RemoteApiError(400, 'RuntimeError: boom'), false)
    expect(api400En).toBe('Request failed. Please try again.')
    expect(api400En).not.toContain('RuntimeError')

    expect(formatRemoteError(new RemoteApiError(401, 'Missing CSRF token'), true)).not.toContain('CSRF')
    expect(formatRemoteError(new RemoteApiError(403, 'Forbidden'), true)).toContain('访问被拒绝')
    expect(formatRemoteError(new RemoteApiError(404, 'Not Found'), true, 'download')).toContain('下载链接已过期')
    expect(formatRemoteError(new RemoteApiError(409, 'Busy'), true)).toContain('其他任务')
    expect(formatRemoteError(new RemoteApiError(429, 'Too many', 12), true)).toContain('12')
    expect(formatRemoteError(new RemoteApiError(500, 'Internal Server Error'), true)).not.toContain('Internal Server Error')
    expect(formatRemoteError(new RemoteApiError(400, 'INVALID_PAIRING_CODE'), false)).toContain('Invalid pairing code')
  })
})

describe('RemoteApiClient', () => {
  it('stores csrf_token strictly in memory, attaches credentials & X-Sonora-CSRF, and clears on 401', async () => {
    const seenInits: Array<{ url: string; init?: RequestInit }> = []
    let revokedDetail = ''
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      seenInits.push({ url, init })
      if (url === '/api/remote/pair') {
        return jsonResp({
          ok: true,
          session: { session_id: 'rem_1', device_name: 'Phone', created_at: 1700000000 },
          csrf_token: 'mem_csrf_secret_xyz',
        })
      }
      if (url === '/api/remote/tasks/rtask_1/cancel') {
        return jsonResp({ ok: true, task: { task_id: 'rtask_1', status: 'cancelled' } })
      }
      if (url === '/api/remote/tasks') {
        return jsonResp({ detail: '未登录或会话已失效' }, 401)
      }
      return jsonResp({ ok: true })
    })

    const client = new RemoteApiClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      onUnauthorized: (detail) => {
        revokedDetail = detail
      },
    })

    await client.pair('PairCode_123456')
    expect(client.getCsrfToken()).toBe('mem_csrf_secret_xyz')

    await client.cancelTask('rtask_1')
    const cancelReq = seenInits.find((r) => r.url === '/api/remote/tasks/rtask_1/cancel')
    expect(cancelReq?.init?.credentials).toBe('same-origin')
    expect((cancelReq?.init?.headers as Record<string, string>)['X-Sonora-CSRF']).toBe(
      'mem_csrf_secret_xyz',
    )

    // 401 clears in-memory CSRF token and fires onUnauthorized
    await expect(client.getTasks()).rejects.toBeInstanceOf(RemoteApiError)
    expect(client.getCsrfToken()).toBeNull()
    expect(revokedDetail).toContain('未登录')
  })

  it('Scenario A: delayed checkSession() from Session A across logout + pair B never overwrites CSRF B (Round4)', async () => {
    const delayed: {
      resolve: ((res: Response) => void) | null
      signal: AbortSignal | null | undefined
    } = { resolve: null, signal: null }
    const logoutCsrfHeaders: string[] = []
    const cancelCsrfHeaders: string[] = []
    let pairSeq = 0

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      const headers = (init?.headers || {}) as Record<string, string>
      if (url === '/api/remote/pair') {
        pairSeq += 1
        const label = pairSeq === 1 ? 'A' : 'B'
        return Promise.resolve(
          jsonResp({
            ok: true,
            session: { session_id: `rem_${label}`, device_name: `Phone ${label}`, created_at: 1700000000 },
            csrf_token: `csrf_${label}`,
          }),
        )
      }
      if (url === '/api/remote/session') {
        delayed.signal = init?.signal
        return new Promise<Response>((resolve) => {
          delayed.resolve = resolve
        })
      }
      if (url === '/api/remote/logout') {
        logoutCsrfHeaders.push(headers['X-Sonora-CSRF'] || '')
        return Promise.resolve(jsonResp({ ok: true }))
      }
      if (url.endsWith('/cancel')) {
        cancelCsrfHeaders.push(headers['X-Sonora-CSRF'] || '')
        return Promise.resolve(jsonResp({ ok: true, task: { task_id: 'rtask_b', status: 'cancelled' } }))
      }
      return Promise.resolve(jsonResp({ ok: true }))
    })

    const client = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })

    // 1. Pair as Session A -> CSRF A
    await client.pair('PairCode_SessionA_111')
    expect(client.getCsrfToken()).toBe('csrf_A')

    // 2. Start delayed GET /session while in Session A
    const staleSessionPromise = client.checkSession()
    expect(delayed.signal?.aborted).toBe(false)

    // 3. Logout synchronously captures CSRF A, dispatches POST /logout, and invalidates auth + aborts checkSession
    const logoutPromise = client.logout()
    expect(logoutCsrfHeaders).toEqual(['csrf_A'])
    expect(client.getCsrfToken()).toBeNull()
    expect(delayed.signal?.aborted).toBe(true)
    await logoutPromise

    // 4. Pair as Session B -> CSRF B
    await client.pair('PairCode_SessionB_222')
    expect(client.getCsrfToken()).toBe('csrf_B')

    // 5. Release delayed Session A GET /session (worst-case transport ignoring abort signal)
    delayed.resolve?.(
      jsonResp({
        ok: true,
        authenticated: true,
        desktop_connected: true,
        session: { session_id: 'rem_A', device_name: 'Phone A', created_at: 1700000000 },
        csrf_token: 'csrf_A',
      }),
    )
    await expect(staleSessionPromise).rejects.toMatchObject({ name: 'AbortError' })

    // 6. Memory CSRF and next write header MUST remain CSRF B
    expect(client.getCsrfToken()).toBe('csrf_B')
    await client.cancelTask('rtask_b')
    expect(cancelCsrfHeaders).toEqual(['csrf_B'])
  })

  it('Scenario B: delayed pair() A across invalidateAuth() + pair() B aborts A and never overwrites CSRF B (Round4)', async () => {
    const pairA: {
      resolve: ((res: Response) => void) | null
      signal: AbortSignal | null | undefined
    } = { resolve: null, signal: null }
    const writeCsrfHeaders: string[] = []
    let pairCallCount = 0

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      const headers = (init?.headers || {}) as Record<string, string>
      if (url === '/api/remote/pair') {
        pairCallCount += 1
        if (pairCallCount === 1) {
          pairA.signal = init?.signal
          return new Promise<Response>((resolve) => {
            pairA.resolve = resolve
          })
        }
        return Promise.resolve(
          jsonResp({
            ok: true,
            session: { session_id: 'rem_B', device_name: 'Phone B', created_at: 1700000100 },
            csrf_token: 'csrf_B',
          }),
        )
      }
      if (url === '/api/remote/generate/tts') {
        writeCsrfHeaders.push(headers['X-Sonora-CSRF'] || '')
        return Promise.resolve(jsonResp({ ok: true, task_id: 'rtask_b', task: { task_id: 'rtask_b' } }))
      }
      return Promise.resolve(jsonResp({ ok: true }))
    })

    const client = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })

    // 1. Start pending pair() A
    const pairAPromise = client.pair('PairCode_A_111')
    expect(pairA.signal?.aborted).toBe(false)

    // 2. Trigger invalidateAuth() (logout / clearSensitiveState path) -> aborts pair() A immediately
    client.invalidateAuth()
    expect(pairA.signal?.aborted).toBe(true)
    expect(client.getCsrfToken()).toBeNull()

    // 3. Complete pair() B -> CSRF B
    await client.pair('PairCode_B_222')
    expect(client.getCsrfToken()).toBe('csrf_B')

    // 4. Resolve stale pair() A with CSRF A (simulating underlying fetch ignoring abort signal)
    pairA.resolve?.(
      jsonResp({
        ok: true,
        session: { session_id: 'rem_A', device_name: 'Phone A', created_at: 1700000000 },
        csrf_token: 'csrf_A',
      }),
    )
    await expect(pairAPromise).rejects.toMatchObject({ name: 'AbortError' })

    // 5. Client CSRF and subsequent write X-Sonora-CSRF MUST remain CSRF B
    expect(client.getCsrfToken()).toBe('csrf_B')
    await client.generateTts({ text: 'hello', voice_id: 'voice_1' })
    expect(writeCsrfHeaders).toEqual(['csrf_B'])
  })

  it('Scenario C: consecutive pair() A -> pair() B without logout aborts A and late A resolve never overwrites CSRF B (Round4)', async () => {
    const state: {
      resolveA: ((res: Response) => void) | null
      signalA: AbortSignal | null | undefined
      signalB: AbortSignal | null | undefined
    } = { resolveA: null, signalA: null, signalB: null }
    const cancelCsrfHeaders: string[] = []
    let pairCallCount = 0

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      const headers = (init?.headers || {}) as Record<string, string>
      if (url === '/api/remote/pair') {
        pairCallCount += 1
        if (pairCallCount === 1) {
          state.signalA = init?.signal
          return new Promise<Response>((resolve) => {
            state.resolveA = resolve
          })
        }
        state.signalB = init?.signal
        return Promise.resolve(
          jsonResp({
            ok: true,
            session: { session_id: 'rem_B', device_name: 'Phone B', created_at: 1700000200 },
            csrf_token: 'csrf_B',
          }),
        )
      }
      if (url.endsWith('/cancel')) {
        cancelCsrfHeaders.push(headers['X-Sonora-CSRF'] || '')
        return Promise.resolve(jsonResp({ ok: true, task: { task_id: 'rtask_c', status: 'cancelled' } }))
      }
      return Promise.resolve(jsonResp({ ok: true }))
    })

    const client = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })

    // 1. Start pending pair() A
    const pairAPromise = client.pair('PairCode_A_111')
    expect(state.signalA?.aborted).toBe(false)

    // 2. Immediately invoke pair() B without logout -> pair() A signal is aborted right away
    const pairBRes = await client.pair('PairCode_B_222')
    expect(state.signalA?.aborted).toBe(true)
    expect(state.signalB?.aborted).toBe(false)
    expect(pairBRes.csrf_token).toBe('csrf_B')
    expect(client.getCsrfToken()).toBe('csrf_B')

    // 3. Late resolve of pair() A (ignoring abort) MUST reject and never overwrite CSRF B
    state.resolveA?.(
      jsonResp({
        ok: true,
        session: { session_id: 'rem_A', device_name: 'Phone A', created_at: 1700000000 },
        csrf_token: 'csrf_A',
      }),
    )
    await expect(pairAPromise).rejects.toMatchObject({ name: 'AbortError' })
    expect(client.getCsrfToken()).toBe('csrf_B')

    await client.cancelTask('rtask_c')
    expect(cancelCsrfHeaders).toEqual(['csrf_B'])
  })

  it('binds session_id in memory, attaches X-Sonora-Session-Id on reads/writes/logout, and fails closed on session_mismatch (Round5)', async () => {
    const seenHeaders: Array<{ url: string; method: string; headers: Record<string, string> }> = []
    let nextSessionResp: { session_id: string; csrf_token: string } = {
      session_id: 'rem_boot_1',
      csrf_token: 'csrf_boot_1',
    }

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method || 'GET').toUpperCase()
      const headers = { ...((init?.headers || {}) as Record<string, string>) }
      seenHeaders.push({ url, method, headers })

      if (url === '/api/remote/session') {
        return jsonResp({
          ok: true,
          authenticated: true,
          desktop_connected: true,
          session: { session_id: nextSessionResp.session_id, device_name: 'Phone', created_at: 1700000000 },
          csrf_token: nextSessionResp.csrf_token,
        })
      }
      if (url === '/api/remote/pair') {
        return jsonResp({
          ok: true,
          session: { session_id: 'rem_pair_B', device_name: 'Phone B', created_at: 1700000100 },
          csrf_token: 'csrf_pair_B',
        })
      }
      if (url === '/api/remote/logout') {
        return jsonResp({ ok: true })
      }
      if (url.startsWith('/api/remote/download/')) {
        return new Response(new Blob(['RIFF'], { type: 'audio/wav' }), {
          status: 200,
          headers: { 'content-disposition': 'attachment; filename="a.wav"' },
        })
      }
      return jsonResp({ ok: true, tasks: [], items: [], total: 0 })
    })

    const client = new RemoteApiClient({ fetchImpl: fetchMock as unknown as typeof fetch })

    // 1. Initial boot checkSession() omits X-Sonora-Session-Id (backward compatible) and binds rem_boot_1
    await client.checkSession()
    expect(seenHeaders[0]?.headers['X-Sonora-Session-Id']).toBeUndefined()
    expect(client.getBoundSessionId()).toBe('rem_boot_1')
    expect(client.getCsrfToken()).toBe('csrf_boot_1')

    // 2. Subsequent authenticated reads, writes & downloads all carry X-Sonora-Session-Id
    await client.getTasks()
    await client.getLibrary('all', 20)
    await client.getPresets()
    await client.cancelTask('rtask_1')
    await client.fetchDownloadBlob('/api/remote/download/dl_handle_123456')
    for (const req of seenHeaders.slice(1)) {
      expect(req.headers['X-Sonora-Session-Id'], req.url).toBe('rem_boot_1')
    }

    // 3. logout() synchronously sends BOTH X-Sonora-CSRF and X-Sonora-Session-Id before clearing both
    const logoutPromise = client.logout()
    expect(client.getCsrfToken()).toBeNull()
    expect(client.getBoundSessionId()).toBeNull()
    await logoutPromise
    const logoutReq = seenHeaders.find((r) => r.url === '/api/remote/logout')
    expect(logoutReq?.headers['X-Sonora-CSRF']).toBe('csrf_boot_1')
    expect(logoutReq?.headers['X-Sonora-Session-Id']).toBe('rem_boot_1')

    // 4. pair() does NOT send old X-Sonora-Session-Id and binds rem_pair_B
    await client.pair('PairCode_B_222')
    const pairReq = seenHeaders.find((r) => r.url === '/api/remote/pair')
    expect(pairReq?.headers['X-Sonora-Session-Id']).toBeUndefined()
    expect(client.getBoundSessionId()).toBe('rem_pair_B')
    expect(client.getCsrfToken()).toBe('csrf_pair_B')

    // 5. Client-side defense-in-depth: if checkSession() returns another session_id (e.g. rem_other_A),
    // client MUST reject with 401 session_mismatch, invalidate auth, and NEVER commit CSRF A
    nextSessionResp = { session_id: 'rem_other_A', csrf_token: 'csrf_other_A' }
    await expect(client.checkSession()).rejects.toMatchObject({
      status: 401,
      detail: 'session_mismatch',
    })
    expect(client.getCsrfToken()).toBeNull()
    expect(client.getBoundSessionId()).toBeNull()

    // 6. formatRemoteError maps 401 session_mismatch to clean localized copy without raw code leak
    const zhErr = formatRemoteError(new RemoteApiError(401, 'session_mismatch'), true)
    const enErr = formatRemoteError(new RemoteApiError(401, 'session_mismatch'), false)
    expect(zhErr).not.toContain('session_mismatch')
    expect(enErr).not.toContain('session_mismatch')
    expect(zhErr.length).toBeGreaterThan(4)
    expect(enErr.length).toBeGreaterThan(4)
  })
})

describe('MobileRemoteWsClient', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('refuses cross-origin WS URLs, halts immediately on 4001/4401, reconnects on transient close, and cleans up on destroy', () => {
    vi.useFakeTimers()

    // Cross-origin override is refused
    const refused = new MobileRemoteWsClient({
      location: { protocol: 'http:', host: '192.168.1.24:8799' },
      urlOverride: 'ws://evil.example:8799/api/remote/ws',
      onMessage: vi.fn(),
      onRevoked: vi.fn(),
    })
    expect(refused.getUrl()).toBeNull()
    expect(refused.start()).toBe(false)

    // Valid same-origin WS lifecycle
    const sockets: FakeWebSocket[] = []
    const onMessage = vi.fn()
    const onRevoked = vi.fn()
    const statuses: string[] = []

    const wsClient = new MobileRemoteWsClient({
      location: { protocol: 'http:', host: '192.168.1.24:8799' },
      createWebSocket: (url) => {
        const s = new FakeWebSocket(url)
        sockets.push(s)
        return s
      },
      onMessage,
      onRevoked,
      onStatusChange: (st) => statuses.push(st),
      heartbeatMs: 1000,
      reconnectBaseMs: 500,
      reconnectMaxMs: 2000,
    })

    expect(wsClient.start()).toBe(true)
    expect(sockets).toHaveLength(1)
    expect(sockets[0].url).toBe('ws://192.168.1.24:8799/api/remote/ws')

    sockets[0].emitOpen()
    expect(wsClient.getStatus()).toBe('connected')

    // Heartbeat ping fires after 1000ms
    vi.advanceTimersByTime(1000)
    expect(sockets[0].sent).toContain(JSON.stringify({ type: 'ping' }))

    // Transient disconnect triggers backoff reconnect
    sockets[0].emitClose(1006, 'network drop')
    expect(wsClient.getStatus()).toBe('reconnecting')
    vi.advanceTimersByTime(500)
    expect(sockets).toHaveLength(2)

    sockets[1].emitOpen()
    sockets[1].emitMessage({ type: 'desktop_status', desktop_connected: true })
    expect(onMessage).toHaveBeenCalledWith({ type: 'desktop_status', desktop_connected: true })

    // Revocation close code 4001 immediately stops reconnecting
    sockets[1].emitClose(4001, 'Session revoked')
    expect(onRevoked).toHaveBeenCalledWith(4001, 'Session revoked')
    expect(wsClient.getStatus()).toBe('disconnected')
    vi.advanceTimersByTime(10000)
    expect(sockets).toHaveLength(2)

    // Starting again and calling destroy() cleans up socket & timers
    expect(wsClient.start()).toBe(true)
    expect(sockets).toHaveLength(3)
    sockets[2].emitOpen()
    wsClient.destroy()
    expect(sockets[2].closedWith?.code).toBe(1000)
    expect(wsClient.getStatus()).toBe('disconnected')
    vi.advanceTimersByTime(10000)
    expect(sockets).toHaveLength(3)
  })

  it('triggers automatic teardown & reconnect on missing pong and handshake timeout (P1-3)', () => {
    vi.useFakeTimers()
    const sockets: FakeWebSocket[] = []
    const onUnexpectedClose = vi.fn()

    const wsClient = new MobileRemoteWsClient({
      location: { protocol: 'http:', host: '192.168.1.24:8799' },
      createWebSocket: (url) => {
        const s = new FakeWebSocket(url)
        sockets.push(s)
        return s
      },
      onMessage: vi.fn(),
      onRevoked: vi.fn(),
      onUnexpectedClose,
      handshakeTimeoutMs: 4000,
      heartbeatMs: 2000,
      pongTimeoutMs: 1000,
      reconnectBaseMs: 500,
      reconnectMaxMs: 2000,
    })

    // 1) Hung handshake times out at 4000ms and reconnects after 500ms
    wsClient.start()
    expect(sockets).toHaveLength(1)
    vi.advanceTimersByTime(4000)
    expect(sockets[0].closedWith?.code).toBe(1000)
    expect(onUnexpectedClose).toHaveBeenCalledWith(1006, 'Handshake timeout')
    vi.advanceTimersByTime(500)
    expect(sockets).toHaveLength(2)

    // 2) Open socket receives pong on first ping -> stays connected
    sockets[1].emitOpen()
    expect(wsClient.getStatus()).toBe('connected')
    vi.advanceTimersByTime(2000)
    expect(sockets[1].sent).toContain(JSON.stringify({ type: 'ping' }))
    sockets[1].emitMessage({ type: 'pong', ts: 123 })
    vi.advanceTimersByTime(1200)
    expect(wsClient.getStatus()).toBe('connected')
    expect(sockets).toHaveLength(2)

    // 3) Next ping receives NO pong -> tears down after pongTimeoutMs (1000ms) and reconnects
    vi.advanceTimersByTime(800) // triggers second ping at +4000ms from open
    expect(sockets[1].sent.filter((m) => m.includes('"ping"')).length).toBe(2)
    vi.advanceTimersByTime(1000)
    expect(sockets[1].closedWith?.code).toBe(1000)
    expect(onUnexpectedClose).toHaveBeenCalledWith(1006, 'Pong timeout')
    vi.advanceTimersByTime(500)
    expect(sockets).toHaveLength(3)

    // 4) ensureConnected wakes immediately if currently waiting in reconnect backoff
    sockets[2].emitClose(1006, 'sleep')
    expect(wsClient.getStatus()).toBe('reconnecting')
    wsClient.ensureConnected()
    expect(sockets).toHaveLength(4)

    wsClient.destroy()
  })

  it('ensureConnected() probes nominally OPEN half-open socket with immediate ping and reconnects after 4s without pong (P2-3)', () => {
    vi.useFakeTimers()
    const sockets: FakeWebSocket[] = []

    const wsClient = new MobileRemoteWsClient({
      location: { protocol: 'http:', host: '192.168.1.24:8799' },
      createWebSocket: (url) => {
        const s = new FakeWebSocket(url)
        sockets.push(s)
        return s
      },
      onMessage: vi.fn(),
      onRevoked: vi.fn(),
      heartbeatMs: 20000,
      pongTimeoutMs: 10000,
      wakePongTimeoutMs: 4000,
      reconnectBaseMs: 500,
    })

    wsClient.start()
    sockets[0].emitOpen()
    expect(sockets[0].sent).toHaveLength(0)

    // Wake while nominally OPEN -> sends immediate ping
    wsClient.ensureConnected()
    expect(sockets[0].sent).toEqual([JSON.stringify({ type: 'ping' })])

    // Still open at 3999ms; at 4000ms without pong, tears down and schedules reconnect
    vi.advanceTimersByTime(3999)
    expect(sockets[0].closedWith).toBeNull()
    expect(sockets).toHaveLength(1)

    vi.advanceTimersByTime(1)
    expect(sockets[0].closedWith?.code).toBe(1000)
    vi.advanceTimersByTime(500)
    expect(sockets).toHaveLength(2)

    wsClient.destroy()
  })
})
