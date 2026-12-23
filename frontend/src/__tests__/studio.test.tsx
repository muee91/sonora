// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { computeLoudnessDeltaDb, computeLoudnessMatchGain } from '../audio/engine'
import { StudioApp } from '../StudioApp'
import type { ProjectGraph, SchedulerStatus } from '../api/client'

const mockProject: ProjectGraph = {
  id: 'prj_demo',
  name: '声澜示范',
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
      id: 'trk_m',
      project_id: 'prj_demo',
      name: 'Music',
      role: 'music',
      color: '#E59328',
      order_index: 0,
      gain_db: 0,
      pan: 0,
      muted: false,
      solo: false,
      created_at: 1,
      clips: [
        {
          id: 'clp_song',
          project_id: 'prj_demo',
          track_id: 'trk_m',
          name: '午夜爵士铺底',
          start_s: 0,
          duration_s: 8,
          active_take_id: 'tak_s1',
          created_at: 1,
          updated_at: 2,
          takes: [
            {
              id: 'tak_s1',
              clip_id: 'clp_song',
              project_id: 'prj_demo',
              asset_id: 'c'.repeat(64),
              label: 'Take 1 · 原声',
              engine_id: 'studio_dsp',
              lufs: -14.0,
              peak_dbfs: -1.1,
              peaks: [0.3, 0.7, 0.85, 0.4],
              audit: {
                duration_s: 8, sample_rate: 44100, channels: 2, peak_dbfs: -1.1, rms_dbfs: -15.5,
                estimated_lufs: -14.0, clipping_samples: 0, dc_offset: 0, crest_factor_db: 14.4,
                low_energy_ratio: 0.3, mid_energy_ratio: 0.5, high_energy_ratio: 0.2, stereo_balance: 0,
                silence_ranges: [], score: 94, findings: [],
              },
              created_at: 2,
            },
          ],
        },
      ],
    },
    {
      id: 'trk_v',
      project_id: 'prj_demo',
      name: 'Vocal',
      role: 'vocal',
      color: '#5CA4D6',
      order_index: 1,
      gain_db: 0,
      pan: 0,
      muted: false,
      solo: false,
      created_at: 1,
      clips: [
        {
          id: 'clp_voice',
          project_id: 'prj_demo',
          track_id: 'trk_v',
          name: '开场独白',
          start_s: 0,
          duration_s: 8,
          active_take_id: 'tak_v1',
          created_at: 1,
          updated_at: 1,
          takes: [
            {
              id: 'tak_v1',
              clip_id: 'clp_voice',
              project_id: 'prj_demo',
              asset_id: 'a'.repeat(64),
              label: 'Take 1 · 原声',
              engine_id: 'demo_audio',
              lufs: -18.0,
              peak_dbfs: -1.5,
              peaks: [0.2, 0.6, 0.8, 0.3],
              created_at: 1,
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
      engine_id: 'ace_music_flash_gguf', display_name: 'ACE Music V1 Flash (GGUF)', description: 'Music',
      capabilities: ['music.generate'], memory_mb: 6400, cold_start_s: 12, platforms: ['linux'],
      is_builtin: false, installable: true, installed: false, loaded: false,
    },
    {
      engine_id: 'breeze_tts_2', display_name: 'Breeze-TTS-2', description: 'TTS',
      capabilities: ['voice.tts'], memory_mb: 5200, cold_start_s: 10, platforms: ['linux'],
      is_builtin: false, installable: true, installed: false, loaded: false,
    },
    {
      engine_id: 'stable_audio_3', display_name: 'Stable Audio 3', description: 'SFX',
      capabilities: ['sfx.generate'], memory_mb: 2800, cold_start_s: 9, platforms: ['linux'],
      is_builtin: false, installable: true, installed: false, loaded: false,
    },
  ],
}

describe('Sonora 4-Workspace Studio', () => {
  beforeEach(() => {
    ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const json = (data: unknown) =>
        new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } })
      if (url.endsWith('/api/projects')) {
        return json([{ id: mockProject.id, name: mockProject.name, description: '', bpm: 92, sample_rate: 44100, target_lufs: -14, track_count: 2, clip_count: 2, duration_s: 8, created_at: 1, updated_at: 2 }])
      }
      if (url.endsWith('/api/projects/prj_demo')) return json(mockProject)
      if (url.endsWith('/pipelines')) return json([])
      if (url.endsWith('/proposals')) return json([])
      if (url.endsWith('/engines/status')) return json(mockScheduler)
      if (url.endsWith('/settings/cloud')) return json({ has_openai_compat_key: false, openai_compat_base_url: '', openai_compat_model: '', has_gemini_key: false, models_dir: '/models', export_dir: '/exports' })
      if (url.includes('/lineage')) return json({ asset_id: 'c'.repeat(64), ancestors: [], descendants: [] })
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

  it('navigates across Song, Voice, SFX, Process, Library, and Models workspaces cleanly', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    await act(async () => {
      root.render(<StudioApp />)
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25))
    })

    // Sidebar exposes all 6 clear entries immediately
    for (const label of ['写歌', '配音', '音效', '音频处理', '素材库', '模型与设置']) {
      expect(container.textContent).toContain(label)
    }
    expect(container.textContent).not.toContain('经典版')
    expect(container.textContent).not.toContain('CAS 血缘链')
    expect(container.textContent).toContain('写歌创作')
    expect(container.textContent).toContain('未安装写歌模型')
    expect(container.textContent).toContain('午夜爵士铺底')

    // Clicking "改词重唱" opens inline parameter drawer
    const clickNav = async (match: string) => {
      const btn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(match))
      expect(btn, `Expected button containing "${match}"`).toBeTruthy()
      await act(async () => {
        btn!.click()
      })
    }

    await clickNav('改词重唱')
    const drawerInput = container.querySelector('textarea[placeholder*="输入这一段想替换的新歌词"]')
    expect(drawerInput).toBeTruthy()

    await clickNav('配音')
    expect(container.textContent).toContain('人声配音')
    expect(container.textContent).toContain('开场独白')

    await clickNav('音效')
    expect(container.textContent).toContain('音效与氛围')
    expect(container.textContent).toContain('窗外细雨与远雷')

    await clickNav('音频处理')
    expect(container.textContent).toContain('人声与伴奏分离')
    expect(container.textContent).toContain('拖拽音频到此处')

    await clickNav('素材库')
    expect(container.textContent).toContain('在工作台打开')

    await clickNav('模型与设置')
    expect(container.textContent).toContain('Breeze-TTS-2')
    expect(container.textContent).toContain('一键安装')

    await clickNav('扫描未使用的音频缓存')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15))
    })
    expect(container.textContent).toContain('可清理')

    await act(async () => {
      root.unmount()
    })
    container.remove()
  })
})
