import { isMacPlatform } from './platform'

export const destinations = {
  '1':'studio', '2':'song', '3':'sfx', '4':'voices', '5':'settings', '6':'adr',
} as const
const panels = { L:'library', J:'tasks', U:'queue' } as const
const mod = isMacPlatform() ? '⌘' : 'Ctrl+'
export const shortcuts: Record<string,string> = {
  palette:mod+'K', help:mod+'/', play:'Space',
  ...Object.fromEntries(Object.entries(destinations).map(([key,id]) => ['nav-'+id,mod+key])),
  ...Object.fromEntries(Object.entries(panels).map(([key,id]) => ['nav-'+id,mod+(isMacPlatform()?'⇧':'Shift+')+key])),
}

type Key = Pick<KeyboardEvent,'key'|'code'|'metaKey'|'ctrlKey'|'altKey'|'shiftKey'|'isComposing'|'keyCode'|'repeat'|'defaultPrevented'>
export function ignoredKey(e:Key) {
  return e.defaultPrevented || e.isComposing || e.keyCode === 229
}

export function submitKey(e:Key) {
  return !ignoredKey(e) && !e.repeat && !e.shiftKey && !e.altKey &&
    e.metaKey !== e.ctrlKey && e.key === 'Enter'
}

export function shortcut(e:Key) {
  if (ignoredKey(e) || e.altKey || e.metaKey === e.ctrlKey) return
  const key = e.code.startsWith('Key') ? e.code.slice(3) : e.key.toUpperCase()
  if (e.shiftKey) return Object.hasOwn(panels, key) ? panels[key as keyof typeof panels] : undefined
  if (key === 'K') return 'palette'
  if (e.key === '/' || e.code === 'Slash') return 'help'
  return Object.hasOwn(destinations, e.key) ? destinations[e.key as keyof typeof destinations] : undefined
}

export function overlayOpen() {
  return Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'))
    .some(el => !el.closest('[hidden], [inert], [aria-hidden="true"], .hidden'))
}
