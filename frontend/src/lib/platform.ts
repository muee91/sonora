/**
 * Platform-aware UI shortcut and file-manager labels.
 */
function readPlatformString(): string {
  if (typeof navigator === 'undefined') return 'macOS'
  return (
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    ''
  )
}

export function isMacPlatform(platform = readPlatformString()): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform)
}

export function isWindowsPlatform(platform = readPlatformString()): boolean {
  return /win/i.test(platform)
}

export function revealInFolderLabel(isZh: boolean, platform?: string): string {
  if (isMacPlatform(platform)) return isZh ? '在访达中显示' : 'Show in Finder'
  if (isWindowsPlatform(platform)) return isZh ? '在资源管理器中显示' : 'Show in Explorer'
  return isZh ? '打开所在文件夹' : 'Show in Folder'
}

export function modEnterShortcutLabel(platform?: string): string {
  return isMacPlatform(platform) ? '⌘↵' : 'Ctrl+↵'
}
