import { describe, expect, it } from 'vitest'
import {
  buildPortableSongParamsJson,
  CURATED_SONG_PROMPTS,
  parseFlashExamples, promptChanges,
  parsePortableSongParamsJson,
} from '../songPromptLibrary'

describe('songPromptLibrary', () => {
  it('provides curated presets across languages with gentle outro phrasing', () => {
    const langs = new Set(CURATED_SONG_PROMPTS.map((p) => p.language))
    expect(langs.has('zh')).toBe(true)
    expect(langs.has('yue')).toBe(true)
    expect(langs.has('en')).toBe(true)
    expect(langs.has('ja')).toBe(true)
    expect(langs.has('ko')).toBe(true)
    expect(langs.has('zxx')).toBe(true)
    for (const p of CURATED_SONG_PROMPTS) {
      expect(p.stylePrompt.toLowerCase()).toContain('fade out')
      if (!p.instrumental) {
        expect(p.lyrics).toContain('[outro]')
      }
    }
  })

  it('round-trips portable song params JSON and rejects missing stylePrompt', () => {
    const raw = buildPortableSongParamsJson({
      title: 'Test Song',
      stylePrompt: 'warm acoustic ballad, gentle fade out ending',
      lyrics: '[verse]\nHello\n[outro]\nBye',
      language: 'en',
      bpm: 88,
      seed: 42,
      loraScale: 0.75,
    })
    const parsed = parsePortableSongParamsJson(raw)
    expect(parsed.stylePrompt).toContain('warm acoustic ballad')
    expect(parsed.bpm).toBe(88)
    expect(parsed.seed).toBe(42)
    expect(parsed.loraScale).toBe(0.75)

    expect(() => parsePortableSongParamsJson('{"lyrics":"only lyrics"}')).toThrow()
  })
})

describe('Flash prompt application', () => {
  const example = { id: '001', language: 'es', family: 'Pop', style: 'Latin', caption: 'warm', lyrics: 'hola' }
  it('recognizes instrumental markers even with nonempty structure tags', () => {
    const [item] = parseFlashExamples([{ ...example, language: 'instrumental', lyrics: '[Intro]' }])
    expect(item).toMatchObject({ language: 'zxx', instrumental: true, lyrics: '' })
    expect(promptChanges(item, 'full').lyrics).toBe('')
    expect(promptChanges(item, 'lyrics').lyrics).toBeUndefined()
  })
  it('keeps catalog language and limits changes to the chosen fields', () => {
    const [item] = parseFlashExamples([example])
    expect(item.language).toBe('es')
    expect(promptChanges(item, 'lyrics')).toMatchObject({ language: 'auto', lyrics: 'hola', stylePrompt: undefined, metadata: undefined })
    expect(promptChanges(item, 'style')).toMatchObject({ stylePrompt: 'warm', language: undefined, lyrics: undefined, instrumental: undefined, metadata: undefined })
    expect(promptChanges(CURATED_SONG_PROMPTS[0], 'full').language).toBe('zh')
    expect(() => parseFlashExamples([{}])).toThrow()
  })
})
