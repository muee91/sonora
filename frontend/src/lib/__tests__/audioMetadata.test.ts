import { afterEach, expect, it, vi } from 'vitest'
import { probeDuration } from '../audioMetadata'

afterEach(() => { vi.unstubAllGlobals() })

it('releases metadata probes on replacement, success and error', () => {
  const probes: any[] = []
  vi.stubGlobal('Audio', class {
    duration = 4
    load = vi.fn()
    removeAttribute = vi.fn()
    constructor() { probes.push(this) }
  })
  const accept = vi.fn()
  const cancel = probeDuration('old', accept)
  const late = probes[0].onloadedmetadata
  cancel()
  cancel()
  probeDuration('new', accept)
  probes[1].onloadedmetadata()
  late()
  probeDuration('broken', accept)
  probes[2].onerror()
  expect(accept.mock.calls).toEqual([[4]])
  for (const audio of probes) {
    expect(audio.load).toHaveBeenCalledTimes(1)
    expect(audio.removeAttribute).toHaveBeenCalledWith('src')
    expect(audio.onloadedmetadata).toBeNull()
    expect(audio.onerror).toBeNull()
  }
})
