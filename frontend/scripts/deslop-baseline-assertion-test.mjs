#!/usr/bin/env node
/**
 * Regression guard (item:55) for the desktop audit's bottom action-row baseline assertion.
 *
 * Proves, against a real Chrome + the built `frontend/dist` preview (default
 * http://127.0.0.1:4173), that:
 *   1. POSITIVE — the current baseline passes the bottom action-row alignment assertion
 *      (centerY / bottom-edge spread <= BASELINE_TOLERANCE_PX) on 「口播换声」, 「配音台」,
 *      「歌曲工坊」 and 「音效与配乐」; every page must expose at least one detected row.
 *   2. NEGATIVE — a DOM-only hint line injected under 「开始换声」 (the pre-item:51 layout:
 *      pushes that button ~14px off the baseline) makes the assertion FAIL with a report
 *      naming which control drifted and on which axis. A second injection (hint line placed
 *      INSIDE the button with height:auto, inline wrap + row overhang) must also be caught.
 *
 *   3. USAGE — `--only <unknown>` must exit non-zero with a clear error (no silent zero-shot pass).
 *
 * No source files are modified; the injected DOM lives only for the lifetime of the page.
 * The test drives scripts/deslop-audit.mjs through its exported helper API so it can never
 * drift from what the audit actually runs.
 *
 * Usage:
 *   node scripts/deslop-baseline-assertion-test.mjs [--url http://127.0.0.1:4173]
 *   SONORA_NODE_MODULES=/path/to/frontend node scripts/deslop-baseline-assertion-test.mjs
 */
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND_DIR = path.resolve(__dirname, '..')
const BASE_URL = (() => {
  const i = process.argv.indexOf('--url')
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : process.env.SONORA_AUDIT_URL || 'http://127.0.0.1:4173'
})()

function fail(msg) {
  console.error(`\nBASELINE ASSERTION TEST FAILED: ${msg}`)
  process.exit(1)
}

async function loadChromium() {
  const bases = [FRONTEND_DIR]
  if (process.env.SONORA_NODE_MODULES) bases.push(process.env.SONORA_NODE_MODULES)
  for (const base of bases) {
    try {
      const req = createRequire(path.join(base, 'package.json'))
      const resolved = req.resolve('playwright-core')
      const pw = await import(pathToFileURL(resolved).href)
      return pw.default?.chromium || pw.chromium
    } catch {
      /* try next base */
    }
  }
  throw new Error('playwright-core not found (set SONORA_NODE_MODULES to a frontend dir with node_modules)')
}

async function main() {
  // The audit module reads this at import time (IS_ENTRYPOINT is false when imported).
  process.env.SONORA_AUDIT_URL = BASE_URL
  const audit = await import(pathToFileURL(path.join(__dirname, 'deslop-audit.mjs')).href)
  const { geometryAudit, baselineFailures, runBaselineNegativeControl, newContext, waitForApp, BASELINE_TOLERANCE_PX } =
    audit
  for (const [name, fn] of Object.entries({ geometryAudit, baselineFailures, runBaselineNegativeControl, newContext, waitForApp })) {
    if (typeof fn !== 'function') fail(`audit module did not export ${name}`)
  }

  const chromium = await loadChromium()
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  let positiveRows = 0
  try {
    const pages = [
      { id: 'studio/vc', theme: 'dark', activeTab: 'studio', studioMode: 'vc' },
      { id: 'studio/quick', theme: 'dark', activeTab: 'studio', studioMode: 'quick' },
      { id: 'song/song', theme: 'dark', activeTab: 'song', songSubMode: 'song' },
      { id: 'sfx/sfx', theme: 'dark', activeTab: 'sfx', musicSubMode: 'sfx' },
    ]
    for (const p of pages) {
      const { context, page } = await newContext(browser, p)
      try {
        await waitForApp(page)
        await page.evaluate(() => document.fonts?.ready)
        await page.waitForTimeout(300)
        const geo = await geometryAudit(page, { tolerance: BASELINE_TOLERANCE_PX })
        if (!geo.baseline || geo.baseline.rows.length === 0) fail(`${p.id}: no bottom action row detected on baseline`)
        const fails = baselineFailures(p.id, geo)
        if (fails.length > 0) fail(`${p.id}: clean baseline unexpectedly failed the assertion:\n  ${fails.join('\n  ')}`)
        for (const row of geo.baseline.rows) {
          positiveRows += 1
          console.log(
            `POSITIVE ${p.id}: PASS anchor=${row.anchor.kind}:${row.anchor.text} centerDelta=${row.centerDelta}px bottomDelta=${row.bottomDelta}px [${row.controls
              .map((c) => `${c.name}:cy=${c.centerY},b=${c.bottom},h=${c.height}${c.disabled ? ',disabled' : ''}`)
              .join(' | ')}]`,
          )
        }
      } finally {
        await context.close()
      }
    }

    // NEGATIVE: DOM-only injections must be caught by the same assertion.
    const negative = await runBaselineNegativeControl(browser)
    console.log(`NEGATIVE detected=${negative.detected}`)
    for (const sc of negative.scenarios || []) {
      const s = sc.injected?.buttonShift
      console.log(
        `  [${sc.mask}] detected=${sc.detected}` +
          (s ? ` buttonShift(center=${s.centerDelta}px, bottom=${s.bottomDelta}px)` : ' (button not found)'),
      )
      for (const v of sc.violations) console.log(`    FAIL as expected -> ${v}`)
    }
    if (!negative.detected) fail('DOM injection under 「开始换声」 was NOT caught by the baseline assertion')
    if (!negative.inline?.detected) fail('DOM injection inside 「开始换声」 (inline wrap) was NOT caught')
  } finally {
    await browser.close()
  }

  // --only with an unknown shot name must exit non-zero with a clear error and do no work.
  {
    const { spawnSync } = await import('node:child_process')
    const res = spawnSync(
      process.execPath,
      [path.join(__dirname, 'deslop-audit.mjs'), '--url', BASE_URL, '--only', 'nonexistent-shot'],
      { encoding: 'utf8', env: process.env },
    )
    const stderr = res.stderr || ''
    console.log(`ONLY-UNKNOWN exit=${res.status} stderr=${stderr.trim().split('\n')[0]}`)
    if (res.status === 0) fail('--only nonexistent-shot unexpectedly exited 0')
    if (!/unknown --only shot "nonexistent-shot"/.test(stderr)) fail(`--only nonexistent-shot error unclear: ${stderr}`)
    if (/AUDIT PASSED/.test(res.stdout || '')) fail('--only nonexistent-shot printed AUDIT PASSED')
  }

  console.log(
    `\nBASELINE ASSERTION TEST PASSED: ${positiveRows} clean rows within ${BASELINE_TOLERANCE_PX}px; negative controls detected.`,
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
