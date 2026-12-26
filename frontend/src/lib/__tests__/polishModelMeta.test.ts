import { describe, expect, it } from 'vitest'
import { DEFAULT_GEMINI_TTS_MODEL, isGeminiTtsModel } from '../model-meta'

describe('isGeminiTtsModel (polish)', () => {
  it('matches known and env-overridden gemini-* models case-insensitively', () => {
    expect(isGeminiTtsModel(DEFAULT_GEMINI_TTS_MODEL)).toBe(true)
    expect(isGeminiTtsModel('gemini-3.8-flash-lite-tts')).toBe(true)
    expect(isGeminiTtsModel('gemini-2.5-pro-preview-tts')).toBe(true)
    expect(isGeminiTtsModel('  GEMINI-4-TTS  ')).toBe(true)
  })

  it('rejects local models, empty strings, and nullish values', () => {
    expect(isGeminiTtsModel('breeze-tts-2')).toBe(false)
    expect(isGeminiTtsModel('cosyvoice3-tts')).toBe(false)
    expect(isGeminiTtsModel('gemini')).toBe(false)
    expect(isGeminiTtsModel('')).toBe(false)
    expect(isGeminiTtsModel('   ')).toBe(false)
    expect(isGeminiTtsModel(null)).toBe(false)
    expect(isGeminiTtsModel(undefined)).toBe(false)
  })
})
