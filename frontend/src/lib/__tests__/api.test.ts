import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiGet, apiPost, apiPostBlob, parseErrorDetail, safeFileStem } from '../api'

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

describe('parseErrorDetail', () => {
  it('returns FastAPI string detail verbatim', async () => {
    const res = jsonResponse(400, { detail: '分段 start/end 必须为数字' })
    await expect(parseErrorDetail(res)).resolves.toBe('分段 start/end 必须为数字')
  })

  it('joins pydantic validation arrays into readable text', async () => {
    const res = jsonResponse(422, {
      detail: [
        { msg: 'Field required', loc: ['body', 'state'] },
        { msg: 'Input should be greater than 0', loc: ['body', 'start'] },
      ],
    })
    await expect(parseErrorDetail(res)).resolves.toBe('Field required; Input should be greater than 0')
  })

  it('falls back through error / message fields', async () => {
    await expect(parseErrorDetail(jsonResponse(500, { error: 'boom' }))).resolves.toBe('boom')
    await expect(parseErrorDetail(jsonResponse(500, { message: 'nope' }))).resolves.toBe('nope')
  })

  it('truncates plain-text bodies and falls back to HTTP status for empty bodies', async () => {
    const longText = 'x'.repeat(500)
    const resText = new Response(longText, { status: 502, headers: { 'content-type': 'text/plain' } })
    await expect(parseErrorDetail(resText)).resolves.toHaveLength(320)
    const empty = new Response('', { status: 503, statusText: 'Service Unavailable' })
    await expect(parseErrorDetail(empty)).resolves.toBe('HTTP 503 Service Unavailable')
  })

  it('does not throw on malformed JSON content-type responses', async () => {
    const broken = new Response('not-json', { status: 500, headers: { 'content-type': 'application/json' } })
    await expect(parseErrorDetail(broken)).resolves.toContain('HTTP 500')
  })
})

describe('API error handling', () => {
  const originalFetch = globalThis.fetch
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('apiGet throws ApiError carrying status and parsed detail', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse(403, { detail: 'Forbidden: non-local Host header.' })) as never
    const err = (await apiGet('/api/state').catch((e) => e)) as ApiError
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(403)
    expect(err.detail).toBe('Forbidden: non-local Host header.')
    expect(err.message).toBe('Forbidden: non-local Host header.')
  })

  it('apiPost sends JSON body with Content-Type and parses response', async () => {
    const spy = vi.fn(async () => jsonResponse(200, { ok: true, saved_at: 123 }))
    globalThis.fetch = spy as never
    const out = await apiPost<{ ok: boolean; saved_at: number }>('/api/state', { state: {}, saved_at: 123 })
    expect(out).toEqual({ ok: true, saved_at: 123 })
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/state')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(JSON.parse(String(init.body))).toEqual({ state: {}, saved_at: 123 })
  })

  it('apiPostBlob extracts UTF-8 filename from content-disposition', async () => {
    const payload = new Uint8Array([1, 2, 3])
    globalThis.fetch = vi.fn(
      async () =>
        new Response(payload, {
          status: 200,
          headers: {
            'content-type': 'audio/mpeg',
            'content-disposition': `attachment; filename="song.mp3"; filename*=UTF-8''${encodeURIComponent('夜曲.mp3')}`,
          },
        }),
    ) as never
    const { blob, filename } = await apiPostBlob('/api/music/song/export', { format: 'mp3' })
    expect(filename).toBe('夜曲.mp3')
    expect(blob.size).toBe(3)
  })
})

describe('safeFileStem', () => {
  it('sanitizes reserved characters, trims dots/spaces, caps length, and falls back', () => {
    expect(safeFileStem('  霓虹/海风:Demo?.  ', 'fallback')).toBe('霓虹_海风_Demo_')
    expect(safeFileStem(' ... ', 'fallback')).toBe('fallback')
    expect(safeFileStem('', 'fallback')).toBe('fallback')
    expect(safeFileStem('a'.repeat(140), 'fallback')).toHaveLength(100)
  })
})
