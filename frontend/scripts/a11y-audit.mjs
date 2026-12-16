#!/usr/bin/env node
/**
 * Accessibility / screen-reader walkthrough against a running Sonora instance.
 *
 * What it actually measures (not a static guess):
 *   1. axe-core WCAG 2.0/2.1/2.2 A+AA (+ best-practice) scan on every workspace view
 *      and on the first-run onboarding dialog, including computed color contrast.
 *   2. Keyboard focus order (real Tab key presses) with the focused control's role,
 *      accessible name/text and visible focus-ring style.
 *   3. Dialog semantics: initial focus, Tab / Shift+Tab containment, Escape close.
 *   4. Live-region behaviour of toast notifications.
 *   5. Accessible-name coverage for interactive controls.
 *
 * Read-only with respect to user data: GET requests go to the live instance, every
 * non-GET API request is stubbed with `{ok:true}` so the user's studio state and files
 * are never touched. `/api/state` GET is stubbed to an empty state and a deterministic
 * localStorage snapshot is seeded, so the run does not depend on (or modify) the
 * signed-in user's current tab / onboarding flag.
 *
 * Usage:
 *   node scripts/a11y-audit.mjs [--url http://127.0.0.1:8788] [--out report.json]
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { chromium } from 'playwright-core'

const require = createRequire(import.meta.url)
const AXE_PATH = require.resolve('axe-core/axe.min.js')

const args = process.argv.slice(2)
const argValue = (flag, fallback) => {
  const i = args.indexOf(flag)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const BASE_URL = argValue('--url', process.env.SONORA_URL || 'http://127.0.0.1:8788')
const OUT_PATH = argValue('--out', '')
const SHOT_DIR = argValue('--shots', '')
const THEME = argValue('--theme', 'dark')

const STORAGE_KEY = 'sonora_studio_state_v1'

// Deterministic minimal state: default values are merged in by loadState().
function seededState(extra = {}) {
  return {
    lang: 'zh',
    theme: THEME,
    onboardingCompleted: true,
    activeTab: 'studio',
    studioMode: 'quick',
    songSubMode: 'song',
    voicesTab: 'mine',
    sfx: { trackType: 'sfx' },
    sidebarCompact: false,
    // One result card per workspace so the unified card header/action bar is scanned too.
    quickHistory: [
      {
        id: 'take_audit_1',
        text: '有些故事，不需要大声宣讲，时间会替它说话。',
        style: '语速稍缓，语气平静克制',
        voiceId: 'breeze_preset_02',
        voiceName: '清亮沉静青年',
        model: 'breeze-tts-2',
        audioUrl: '/demo_audio/casting/v02.wav',
        duration: 3.9,
        createdAt: '今天 10:17',
        guidanceScale: 2.5,
        seed: 1024,
        isSaved: false,
      },
    ],
    songHistory: [
      {
        id: 'song-1700000000000',
        title: '暖光缓缓',
        modelId: 'ace_music',
        language: 'zh',
        duration: 180,
        stylePrompt: 'warm healing Chinese pop folk ballad, clear female vocal, guitar',
        lyrics: '[verse]\n清晨的风 穿过小巷 把昨夜雨 轻轻吹干\n你抬起头 看见微光 落在肩上 像一句晚安',
        audioUrl: '/demo_audio/takes/01_part1.wav',
        createdAt: '今天 10:17',
        bpm: 84,
        keyscale: 'C major',
      },
    ],
    ...extra,
  }
}

const VIEWS = [
  { id: 'studio/quick', steps: [['button', '配音台']] },
  { id: 'studio/longform', steps: [['tab', '长篇剧本']] },
  { id: 'studio/vc', steps: [['tab', '口播换声']] },
  { id: 'studio/adr', steps: [['tab', '录音改词']] },
  { id: 'song/song', steps: [['button', '歌曲工坊']] },
  { id: 'song/cover', steps: [['tab', 'AI 翻唱']] },
  { id: 'song/lyric_fix', steps: [['tab', '改词纠音']] },
  { id: 'sfx/sfx', steps: [['button', '音效与配乐']] },
  { id: 'voices/mine', steps: [['button', '声优库']] },
  { id: 'voices/builtin', steps: [['tab', '内置与官方']] },
  { id: 'settings/engines', steps: [['button', '引擎与设置']] },
  { id: 'settings/prefs', steps: [['tab', '偏好']] },
  { id: 'settings/about', steps: [['tab', '关于']] },
]

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']

async function newAuditContext(browser, { onboarding = false } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    colorScheme: THEME,
  })
  // Never let the walkthrough write to the real backend / user state.
  await context.route('**/api/**', async (route) => {
    const req = route.request()
    if (req.method() !== 'GET' && req.method() !== 'HEAD') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      })
    }
    const pathname = new URL(req.url()).pathname
    if (pathname === '/api/state') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, state: null, source: 'empty', saved_at: 0 }),
      })
    }
    if (pathname === '/api/app/check-update') {
      // Deterministic "already latest" response so the Check Update button produces a toast.
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          current_version: '2.0.1',
          latest_version: '2.0.1',
          has_update: false,
          release_url: '',
          release_notes: '',
          published_at: '',
          can_one_click_update: false,
          source: 'audit',
          error: '',
        }),
      })
    }
    return route.continue()
  })
  const page = await context.newPage()
  await page.addInitScript(
    ({ key, state }) => {
      try {
        window.localStorage.setItem(key, JSON.stringify(state))
      } catch {
        /* ignore */
      }
    },
    {
      key: STORAGE_KEY,
      state: seededState(onboarding ? { onboardingCompleted: false } : {}),
    },
  )
  return { context, page }
}

async function waitForApp(page) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' })
  // LaunchTransition fades out once state hydration + /api/health complete.
  await page.waitForTimeout(1800)
  await page.waitForFunction(
    () => !document.querySelector('.launch-transition, [data-launch-transition]'),
    null,
    { timeout: 8000 },
  ).catch(() => {})
  await page.waitForTimeout(400)
}

async function runAxe(page) {
  await page.addScriptTag({ path: AXE_PATH })
  return await page.evaluate(async (tags) => {
    // eslint-disable-next-line no-undef
    const res = await axe.run(document, {
      runOnly: { type: 'tag', values: tags },
      resultTypes: ['violations'],
    })
    return res.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      helpUrl: v.helpUrl,
      tags: v.tags.filter((t) => t.startsWith('wcag') || t === 'best-practice'),
      nodes: v.nodes.slice(0, 12).map((n) => ({
        target: n.target.join(' '),
        html: n.html.slice(0, 220),
        summary: (n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 300),
        any: (n.any || []).map((c) => c.message).slice(0, 3),
      })),
      nodeCount: v.nodes.length,
    }))
  }, AXE_TAGS)
}

async function describeFocus(page) {
  return await page.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return { tag: 'BODY', name: '', role: '', focusVisible: false }
    const cs = getComputedStyle(el)
    const text = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || el.getAttribute('placeholder') || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
    const role = el.getAttribute('role') || el.tagName.toLowerCase()
    const ring =
      cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth || '0') > 0
        ? `outline ${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor}`
        : cs.boxShadow && cs.boxShadow !== 'none'
          ? `box-shadow ${cs.boxShadow.slice(0, 100)}`
          : ''
    return {
      tag: el.tagName.toLowerCase(),
      role,
      name: text,
      id: el.id || '',
      type: el.getAttribute('type') || '',
      focusVisible: el.matches(':focus-visible'),
      ring,
      inDialog: Boolean(el.closest('[role="dialog"], [role="alertdialog"]')),
    }
  })
}

async function keyboardWalk(page, steps = 16) {
  // Start from the top of the document.
  await page.evaluate(() => {
    document.activeElement?.blur?.()
    window.scrollTo(0, 0)
  })
  await page.locator('body').click({ position: { x: 4, y: 4 } }).catch(() => {})
  const order = []
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Tab')
    await page.waitForTimeout(60)
    order.push(await describeFocus(page))
  }
  return order
}

async function interactiveCoverage(page) {
  return await page.evaluate(() => {
    const sel = 'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="slider"], [role="switch"], [role="checkbox"]'
    const els = Array.from(document.querySelectorAll(sel)).filter((el) => {
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && !el.closest('[aria-hidden="true"]')
    })
    const unnamed = []
    for (const el of els) {
      const label =
        el.getAttribute('aria-label') ||
        (el.getAttribute('aria-labelledby') &&
          document.getElementById(el.getAttribute('aria-labelledby'))?.textContent) ||
        el.innerText ||
        el.getAttribute('title') ||
        el.getAttribute('alt') ||
        (el.labels && Array.from(el.labels).map((l) => l.innerText).join(' ')) ||
        ''
      const name = String(label).replace(/\s+/g, ' ').trim()
      if (!name) {
        unnamed.push({
          tag: el.tagName.toLowerCase(),
          role: el.getAttribute('role') || '',
          id: el.id || '',
          cls: String(el.className || '').slice(0, 90),
          html: el.outerHTML.slice(0, 160),
        })
      }
    }
    const tabs = Array.from(document.querySelectorAll('[role="tablist"]')).map((tl) => ({
      name: tl.getAttribute('aria-label') || tl.getAttribute('aria-labelledby') || '',
      tabs: Array.from(tl.querySelectorAll('[role="tab"]')).map((t) => t.innerText.trim().slice(0, 30)),
    }))
    return { interactiveCount: els.length, unnamed, tablists: tabs }
  })
}

function compactViolations(violations) {
  return violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodeCount: v.nodeCount,
    help: v.help,
    samples: v.nodes.slice(0, 4).map((n) => ({ target: n.target, summary: n.summary, any: n.any })),
  }))
}

async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    theme: THEME,
    axeTags: AXE_TAGS,
    onboarding: null,
    views: {},
    keyboard: null,
    commandPalette: null,
  }

  // ---------- 1) Main views ----------
  {
    const { context, page } = await newAuditContext(browser)
    const consoleErrors = []
    page.on('pageerror', (e) => consoleErrors.push(String(e)))
    await waitForApp(page)
    await page.screenshot({ path: SHOT_DIR ? path.join(SHOT_DIR, 'studio-quick.png') : '/tmp/sonora-a11y-studio.png' })

    for (const view of VIEWS) {
      // Reset navigation: first go back to studio root, then click requested controls.
      const ok = await (async () => {
        try {
          // Some controls include live counts in their accessible name ("声优库 14", "内置与官方 14").
          const counted = new Set(['声优库', '内置与官方', '我的声优'])
          for (const [kind, name] of view.steps) {
            const isCounted = counted.has(name)
            await page
              .getByRole(kind, { name: isCounted ? new RegExp(`^${name}`) : name, exact: !isCounted })
              .first()
              .click({ timeout: 4000 })
          }
          await page.waitForTimeout(700)
          return true
        } catch (err) {
          return String(err).slice(0, 200)
        }
      })()
      if (ok !== true) {
        report.views[view.id] = { navigationError: ok }
        continue
      }
      const violations = await runAxe(page)
      const coverage = await interactiveCoverage(page)
      report.views[view.id] = {
        violations: compactViolations(violations),
        violationCount: violations.reduce((n, v) => n + v.nodeCount, 0),
        interactiveCount: coverage.interactiveCount,
        unnamedCount: coverage.unnamed.length,
        unnamed: coverage.unnamed.slice(0, 12),
        tablists: coverage.tablists,
      }
      if (SHOT_DIR) {
        await page.screenshot({ path: path.join(SHOT_DIR, `${view.id.replace('/', '-')}.png`) })
      }
    }

    // Persistent live region used for screen-reader toast announcements.
    report.liveRegion = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="sr-live-status"]')
      if (!el) return null
      return {
        role: el.getAttribute('role'),
        ariaLive: el.getAttribute('aria-live'),
        ariaAtomic: el.getAttribute('aria-atomic'),
        text: (el.textContent || '').trim(),
      }
    })

    // Keyboard order on the settings/engines view (has tabs, buttons, inputs).
    await page.getByRole('button', { name: '引擎与设置', exact: true }).first().click().catch(() => {})
    await page.waitForTimeout(700)
    report.keyboard = await keyboardWalk(page, 18)

    // Toast live-region announcement: switch to About, trigger Check Update and read the
    // persistent status region that screen readers announce.
    await page.getByRole('tab', { name: '关于', exact: true }).first().click().catch(() => {})
    await page.waitForTimeout(600)
    const updateBtn = page.getByRole('button', { name: '检查更新' }).first()
    if (await updateBtn.count()) {
      await updateBtn.click().catch(() => {})
      await page.waitForTimeout(900)
    }
    report.liveAnnouncement = await page.evaluate(() => {
      const status = document.querySelector('[data-testid="sr-live-status"]')
      const alert = document.querySelector('[data-testid="sr-live-alert"]')
      return {
        statusText: (status?.textContent || '').trim(),
        statusRole: status?.getAttribute('role') || '',
        statusLive: status?.getAttribute('aria-live') || '',
        alertText: (alert?.textContent || '').trim(),
        visualToastText: (document.querySelector('[role="status"]:not(.sr-only)')?.textContent || '').trim(),
      }
    })

    // Command palette dialog: focus containment + Escape restore.
    await page.keyboard.press('Meta+k').catch(() => {})
    await page.waitForTimeout(500)
    const paletteOpen = await page.locator('[role="dialog"]').count()
    if (paletteOpen) {
      const dialogInfo = []
      for (let i = 0; i < 6; i++) {
        dialogInfo.push(await describeFocus(page))
        await page.keyboard.press('Tab')
        await page.waitForTimeout(60)
      }
      await page.keyboard.press('Escape')
      await page.waitForTimeout(700)
      report.commandPalette = {
        opened: true,
        focusTrail: dialogInfo,
        stayedInsideDialog: dialogInfo.every((d) => d.inDialog),
        closedByEscape: (await page.locator('[role="dialog"]:visible').count()) === 0,
      }
    } else {
      report.commandPalette = { opened: false }
    }

    report.pageErrors = consoleErrors
    await context.close()
  }

  // ---------- 2) Onboarding dialog (fresh profile) ----------
  {
    const { context, page } = await newAuditContext(browser, { onboarding: true })
    await waitForApp(page)
    const dialog = page.locator('[role="dialog"]').first()
    const visible = await dialog.isVisible().catch(() => false)
    if (!visible) {
      report.onboarding = { visible: false }
    } else {
      await page.waitForTimeout(300)
      const initial = await describeFocus(page)
      const trail = []
      for (let i = 0; i < 14; i++) {
        trail.push(await describeFocus(page))
        await page.keyboard.press('Tab')
        await page.waitForTimeout(50)
      }
      const shiftTrail = []
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Shift+Tab')
        await page.waitForTimeout(50)
        shiftTrail.push(await describeFocus(page))
      }
      const axeViolations = await runAxe(page)
      const semantics = await dialog.evaluate((el) => ({
        role: el.getAttribute('role'),
        ariaModal: el.getAttribute('aria-modal'),
        ariaLabel: el.getAttribute('aria-label'),
        heading: el.querySelector('h1,h2,h3')?.textContent?.trim() || '',
      }))
      const shotPath = SHOT_DIR ? path.join(SHOT_DIR, 'onboarding.png') : '/tmp/sonora-a11y-onboarding.png'
      await page.screenshot({ path: shotPath })
      // Escape should close the dialog (skip onboarding).
      await page.keyboard.press('Escape')
      await page.waitForTimeout(450)
      const closedByEscape = (await page.locator('[role="dialog"]').count()) === 0
      report.onboarding = {
        visible: true,
        semantics,
        initialFocus: initial,
        tabTrail: trail,
        shiftTabTrail: shiftTrail,
        focusStayedInside: trail.concat(shiftTrail).every((d) => d.inDialog),
        closedByEscape,
        violations: compactViolations(axeViolations),
        violationCount: axeViolations.reduce((n, v) => n + v.nodeCount, 0),
      }
    }
    await context.close()
  }

  await browser.close()

  if (OUT_PATH) {
    fs.mkdirSync(path.dirname(path.resolve(OUT_PATH)), { recursive: true })
    fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2))
  }

  // ---------- Human summary ----------
  console.log(`\nSonora a11y audit @ ${BASE_URL}`)
  const ids = ['color-contrast', 'button-name', 'label', 'link-name', 'aria-allowed-attr', 'aria-valid-attr-value', 'nested-interactive', 'scrollable-region-focusable', 'heading-order', 'landmark-one-main']
  for (const [view, data] of Object.entries(report.views)) {
    if (data.navigationError) {
      console.log(`- ${view}: NAV ERROR ${data.navigationError}`)
      continue
    }
    const summary = data.violations.map((v) => `${v.id}(${v.nodeCount})`).join(', ') || 'clean'
    console.log(`- ${view}: ${summary} | unnamed=${data.unnamedCount}/${data.interactiveCount}`)
  }
  if (report.onboarding?.visible) {
    const o = report.onboarding
    console.log(
      `- onboarding: focusInside=${o.focusStayedInside} esc=${o.closedByEscape} initial=${o.initialFocus.role}:${o.initialFocus.name} violations=${o.violations.map((v) => `${v.id}(${v.nodeCount})`).join(', ') || 'clean'}`,
    )
  }
  if (report.commandPalette?.opened) {
    console.log(
      `- command palette: focusInside=${report.commandPalette.stayedInsideDialog} esc=${report.commandPalette.closedByEscape}`,
    )
  }
  console.log('\nKeyboard order (settings/engines):')
  report.keyboard?.forEach((k, i) => console.log(`  ${i + 1}. ${k.role} "${k.name}" [${k.ring ? 'ring' : 'no-ring'}]`))
  console.log('\nLive announcement:', JSON.stringify(report.liveAnnouncement || null))
  console.log('\nAxe detail (first samples):')
  const seen = new Set()
  for (const [view, data] of Object.entries(report.views)) {
    for (const v of data.violations || []) {
      const key = `${view}:${v.id}`
      if (seen.has(key)) continue
      seen.add(key)
      console.log(`  [${view}] ${v.id} x${v.nodeCount} — ${v.samples[0]?.target || ''} :: ${(v.samples[0]?.summary || '').slice(0, 180)}`)
    }
  }
  if (report.onboarding?.visible) {
    for (const v of report.onboarding.violations) {
      console.log(`  [onboarding] ${v.id} x${v.nodeCount} — ${v.samples[0]?.target || ''} :: ${(v.samples[0]?.summary || '').slice(0, 180)}`)
    }
  }
  if (report.pageErrors?.length) console.log('\nPage errors:', report.pageErrors.slice(0, 5))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
