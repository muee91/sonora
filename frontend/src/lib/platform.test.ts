import { describe, expect, it } from 'vitest'
import {
  isMacPlatform,
  isWindowsPlatform,
  modEnterShortcutLabel,
  revealInFolderLabel,
} from './platform'

describe('platform labels', () => {
  it('returns Finder and ⌘↵ on macOS', () => {
    expect(isMacPlatform('MacIntel')).toBe(true)
    expect(isWindowsPlatform('MacIntel')).toBe(false)
    expect(revealInFolderLabel(true, 'MacIntel')).toBe('在访达中显示')
    expect(revealInFolderLabel(false, 'MacIntel')).toBe('Show in Finder')
    expect(modEnterShortcutLabel('MacIntel')).toBe('⌘↵')
  })

  it('returns Explorer and Ctrl+↵ on Windows', () => {
    expect(isMacPlatform('Win32')).toBe(false)
    expect(isWindowsPlatform('Win32')).toBe(true)
    expect(revealInFolderLabel(true, 'Win32')).toBe('在资源管理器中显示')
    expect(revealInFolderLabel(false, 'Win32')).toBe('Show in Explorer')
    expect(modEnterShortcutLabel('Win32')).toBe('Ctrl+↵')
  })

  it('falls back gracefully on Linux', () => {
    expect(revealInFolderLabel(true, 'Linux x86_64')).toBe('打开所在文件夹')
    expect(revealInFolderLabel(false, 'Linux x86_64')).toBe('Show in Folder')
    expect(modEnterShortcutLabel('Linux x86_64')).toBe('Ctrl+↵')
  })
})
