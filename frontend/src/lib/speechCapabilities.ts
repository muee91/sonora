/**
 * Shared speech request capability helpers (Rule 8 · one contract across Quick Studio,
 * Longform, Voices, ADR and the Agent batch renderer).
 *
 * `tight_rhythm` is a pure WAV post-processor on the backend (`_finalize_speech_wav` for
 * `/api/tts/synthesize` + `/api/tts/dialogue`, `_tighten_speech_pauses_wav` for ADR) that runs
 * for every speech engine (Breeze-TTS-2, CosyVoice3, Gemini). The toggle is therefore shown
 * and honoured on all engines — never displayed as active while silently forced to `false`.
 */
export function speechTightRhythm(enabled: boolean | null | undefined): boolean {
  return Boolean(enabled)
}

/**
 * Native seed is only sent for Breeze-TTS-2. Take metadata must record exactly what the
 * request carried, so CosyVoice3 / Gemini takes never get a seed stamped on them.
 */
export function speechRequestSeed(model: string, seed: number | null | undefined): number | null {
  return model === 'breeze-tts-2' && typeof seed === 'number' && Number.isFinite(seed) ? seed : null
}
