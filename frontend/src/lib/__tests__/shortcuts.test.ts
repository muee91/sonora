// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { overlayOpen, shortcut, submitKey } from '../shortcuts'

afterEach(() => document.body.replaceChildren())

it('ignores collapsed BeUI controls but blocks shortcuts behind a visible layer', () => {
  document.body.innerHTML = `<div role="listbox" inert aria-hidden="true"></div>
    <section hidden><div role="dialog"></div></section>
    <section class="hidden"><div role="menu"></div></section>`
  expect(overlayOpen()).toBe(false)
  document.body.appendChild(document.createElement('div')).setAttribute('role', 'alertdialog')
  expect(overlayOpen()).toBe(true)
})

it('distinguishes navigation, help and workspace commands', () => {
  const key = (key: string, init: KeyboardEventInit = {}) =>
    shortcut(new KeyboardEvent('keydown', { metaKey: true, key, ...init }))
  expect(key('k')).toBe('palette')
  expect(key('/')).toBe('help')
  expect(key('6')).toBe('adr')
  expect(key('J', { shiftKey: true })).toBe('tasks')
  expect(key('k', { altKey: true })).toBeUndefined()
  expect(key('k', { ctrlKey: true })).toBeUndefined()
  expect(key('k', { isComposing: true })).toBeUndefined()
})

it('only submits once and respects input method and local handlers', () => {
  const submit = (init: KeyboardEventInit = {}) =>
    new KeyboardEvent('keydown', { ctrlKey: true, key: 'Enter', cancelable: true, ...init })
  expect(submitKey(submit())).toBe(true)
  expect(submitKey(submit({ repeat: true }))).toBe(false)
  expect(submitKey(submit({ isComposing: true }))).toBe(false)
  const handled = submit()
  handled.preventDefault()
  expect(submitKey(handled)).toBe(false)
})
