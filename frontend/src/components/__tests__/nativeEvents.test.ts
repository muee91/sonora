import { afterEach, expect, it, vi } from 'vitest'
import { controlVersions, readNativeEvents } from '../music/useFlash'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('retries the same event cursor after transient failures', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn().mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(new Response('', {status: 503}))
    .mockResolvedValueOnce(Response.json({status: 'complete', events: []}))
  vi.stubGlobal('fetch', fetch)
  const promise = readNativeEvents('/events?since=17', new AbortController().signal)
  await vi.runAllTimersAsync()
  expect((await promise).status).toBe('complete')
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(Array(3).fill('/events?since=17'))
})

it('does not retry permanent failures or aborted requests', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response('', {status: 422}))
  vi.stubGlobal('fetch', fetch)
  const controller = new AbortController()
  await expect(readNativeEvents('/events', controller.signal)).rejects.toMatchObject({status:422})
  controller.abort()
  await expect(readNativeEvents('/events', controller.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('stops a snapshot of every version serially even if one has already ended', async () => {
  const ids = ['a', 'b', 'c']
  let pending = 0
  let peak = 0
  const fetch = vi.fn(async (url: string) => {
    peak = Math.max(peak, ++pending)
    ids.shift()
    await Promise.resolve()
    pending--
    return Response.json({}, { status: url.endsWith('/b/stop') ? 409 : 200 })
  })
  vi.stubGlobal('fetch', fetch)
  await expect(controlVersions(ids, 'stop')).rejects.toMatchObject({ status: 409 })
  expect(peak).toBe(1)
  expect(fetch.mock.calls.map(([url]) => url.split('/').at(-2))).toEqual(['a', 'b', 'c'])
})
