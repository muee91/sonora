// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { computeLoudnessDeltaDb, computeLoudnessMatchGain } from '../audio/engine'
import { StudioApp } from '../StudioApp'
import type { ProjectGraph, SchedulerStatus } from '../api/client'

const mockProject: ProjectGraph = {
  id: 'prj_demo',
  name: '声澜 Demo',
  description: '',
  bpm: 92,
  sample_rate: 44100,
  target_lufs: -14,
  duration_s: 8,
  latest_seq: 4,
  created_at: 1,
  updated_at: 2,
  undo_redo: { can_undo: true, can_redo: false, undo_count: 1, redo_count: 0, next_undo_label: '添加片段', next_redo_label: null },
  tracks: [
    {
      id: 'trk_v',
      project_id: 'prj_demo',
      name: 'Vocal / 人声',
      role: 'vocal',
      color: '#66A9D9',
      order_index: 0,
      gain_db: 0,
      pan: 0,
      muted: false,
      solo: false,
      created_at: 1,
      clips: [
        {
          id: 'clp_1',
          project_id: 'prj_demo',
          track_id: 'trk_v',
          name: '开场独白',
          start_s: 0,
          duration_s: 8,
          active_take_id: 'tak_1',
          created_at: 1,
          updated_at: 1,
          takes: [
            {
              id: 'tak_1',
              clip_id: 'clp_1',
              project_id: 'prj_demo',
              asset_id: 'a'.repeat(64),
              label: 'Take 1 · 原声',
              engine_id: 'demo_audio',
              lufs: -18.0,
              peak_dbfs: -1.5,
              peaks: [0.2, 0.6, 0.8, 0.3],
              audit: {
                duration_s: 8, sample_rate: 44100, channels: 2, peak_dbfs: -1.5, rms_dbfs: -19.5,
                estimated_lufs: -18.0, clipping_samples: 0, dc_offset: 0, crest_factor_db: 18.0,
                low_energy_ratio: 0.2, mid_energy_ratio: 0.6, high_energy_ratio: 0.2, stereo_balance: 0,
                silence_ranges: [], score: 90, findings: [],
              },
              created_at: 1,
            },
            {
              id: 'tak_2',
              clip_id: 'clp_1',
              project_id: 'prj_demo',
              asset_id: 'b'.repeat(64),
              label: 'Take 2 · 温暖母带润色',
              engine_id: 'studio_dsp',
              lufs: -14.0,
              peak_dbfs: -1.1,
              peaks: [0.3, 0.7, 0.85, 0.4],
              created_at: 2,
            },
          ],
        },
      ],
    },
  ],
  lineage: [],
}

const mockScheduler: SchedulerStatus = {
  budget_mb: 10240,
  used_mb: 0,
  free_mb: 10240,
  loaded_slots: [],
  hardware: {
    os_name: 'linux', arch: 'x86_64', is_apple_silicon: false, total_ram_gb: 16,
    gpu_hint: 'CPU / DSP Runtime', recommended_tier: 'balanced',
    recommended_budget_mb: 10240, recommendation_label: '平衡模式 · 16 GB',
  },
  engines: [
    {
      engine_id: 'studio_dsp', display_name: 'Sonora Built-in DSP', description: 'Built-in',
      capabilities: ['audio.master'], memory_mb: 0, cold_start_s: 0, platforms: ['linux'],
      is_builtin: true, installable: false, installed: true, loaded: true,
    },
    {
      engine_id: 'breeze_tts_2', display_name: 'Breeze-TTS-2', description: 'TTS',
      capabilities: ['voice.tts'], memory_mb: 5200, cold_start_s: 10, platforms: ['linux'],
      is_builtin: false, installable: true, installed: false, loaded: false,
    },
  ],
}

describe('Sonora Studio (v3)', () => {
  beforeEach(() => {
    ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const json = (data: unknown) =>
        new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } })
      if (url.endsWith('/api/projects')) {
        return json([{ id: mockProject.id, name: mockProject.name, description: '', bpm: 92, sample_rate: 44100, target_lufs: -14, track_count: 1, clip_count: 1, duration_s: 8, created_at: 1, updated_at: 2 }])
      }
      if (url.endsWith('/api/projects/prj_demo')) return json(mockProject)
      if (url.endsWith('/pipelines')) return json([])
      if (url.endsWith('/proposals')) return json([])
      if (url.endsWith('/engines/status')) return json(mockScheduler)
      if (url.endsWith('/settings/cloud')) return json({ has_openai_compat_key: false, openai_compat_base_url: '', openai_compat_model: '', has_gemini_key: false, models_dir: '', export_dir: '' })
      if (url.includes('/lineage')) return json({ asset_id: 'a'.repeat(64), ancestors: [], descendants: [] })
      if (url.endsWith('/storage/gc')) return json({ scanned: 2, referenced: 2, orphan_count: 0, reclaimed_bytes: 0, orphan_ids: [], dry_run: true })
      return json({})
    }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('computes clamped loudness-match gain and delta dB', () => {
    expect(computeLoudnessMatchGain(-14, -14, true)).toBe(1)
    expect(computeLoudnessMatchGain(-20, -14, true)).toBeCloseTo(Math.pow(10, 6 / 20), 3)
    expect(computeLoudnessMatchGain(-40, -14, true)).toBeCloseTo(Math.pow(10, 12 / 20), 3)
    expect(computeLoudnessMatchGain(-20, -14, false)).toBe(1)
    expect(computeLoudnessDeltaDb(-18, -14)).toBe(4)
  })

  it('renders unified StudioApp, Scratchpad/Canvas, Inspector tabs, and Compute install/GC actions', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    await act(async () => {
      root.render(<StudioApp />)
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25))
    })

    expect(container.textContent).toContain('声澜 Demo')
    expect(container.textContent).toContain('开场独白')
    expect(container.textContent).toContain('Take 2 · 温暖母带润色')
    expect(container.textContent).not.toContain('经典版')

    const scratchBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === '灵感')
    expect(scratchBtn).toBeTruthy()
    await act(async () => {
      scratchBtn!.click()
    })
    expect(container.textContent).toContain('一句想法，即刻出声')

    const computeBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('算力 Compute'))
    expect(computeBtn).toBeTruthy()
    await act(async () => {
      computeBtn!.click()
    })
    expect(container.textContent).toContain('Breeze-TTS-2')
    expect(container.textContent).toContain('安装')

    const gcBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('扫描孤儿资产'))
    expect(gcBtn).toBeTruthy()
    await act(async () => {
      gcBtn!.click()
      await new Promise((r) => setTimeout(r, 15))
    })
    expect(container.textContent).toContain('孤儿 0')

    await act(async () => {
      root.unmount()
    })
    container.remove()
  })
})
