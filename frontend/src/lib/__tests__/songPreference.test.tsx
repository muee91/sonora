// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { selectSongEngine, useSongPreference } from '../songPreference'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Observer() {
  return useSongPreference() ?? 'auto'
}

it.each([['step', 'step_native'], ['1', 'flash_native'], ['yue2', 'yue2_native'], ['0', 'auto']])(
  'reads legacy %s and synchronizes selection and reset in the same window', (legacy, expected) => {
    const node = document.createElement('div')
    const root = createRoot(node)
    localStorage.setItem('sonora.nativeFlash', legacy)
    try {
      act(() => root.render(<Observer />))
      expect(node.textContent).toBe(expected)
      act(() => selectSongEngine('ace_step'))
      expect(node.textContent).toBe('ace_step')
      expect(localStorage.getItem('sonora.nativeFlash')).toBeNull()
      act(() => selectSongEngine(null))
      expect(node.textContent).toBe('auto')
    } finally {
      act(() => root.unmount())
      localStorage.removeItem('sonora.nativeFlash')
      localStorage.removeItem('sonora.songEngine')
    }
  },
)
