import type { LlmConfig, LlmProvider } from '../types'

/**
 * Helpers for the stored 3rd-party (OpenAI-compatible) LLM key's host binding.
 *
 * The backend only attaches the stored OPENAI_COMPAT_API_KEY to requests whose base_url
 * host is in `llm_key_hosts` (built-in public hosts + explicitly saved hosts). If the user
 * later changes base_url to a different non-loopback host, the key is silently not sent
 * (401) unless they save the key again against the new host — the UI must surface that.
 */

export const DEFAULT_GEMINI_LLM_MODEL = 'gemini-4-hydrogen'
export const DEFAULT_OPENAI_LLM_MODEL = 'gpt-6.2-sol'
const VALID_LLM_PROVIDERS = new Set<LlmProvider>(['local_llm', 'gemini', 'openai', 'openai_compat'])

export function sanitizeProviderModels(
  raw: unknown,
): Partial<Record<LlmProvider, string>> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Partial<Record<LlmProvider, string>> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (VALID_LLM_PROVIDERS.has(k as LlmProvider) && typeof v === 'string') {
      const trimmed = v.trim()
      if (trimmed) out[k as LlmProvider] = trimmed
    }
  }
  return out
}

export function setLlmProviderModel(
  prev: LlmConfig,
  nextModel: string,
  providerOverride?: LlmProvider,
): LlmConfig {
  const targetProvider = providerOverride ?? prev.provider
  const providerModels = sanitizeProviderModels(prev.providerModels)
  const trimmed = nextModel.trim()
  if (targetProvider !== 'local_llm') {
    if (trimmed) {
      providerModels[targetProvider] = trimmed
    } else {
      delete providerModels[targetProvider]
    }
  }
  return {
    ...prev,
    provider: targetProvider,
    model: nextModel,
    providerModels,
  }
}

/**
 * Switch active LLM provider while isolating remembered models per provider so
 * auto-filled Gemini/OpenAI defaults never leak into openai_compat (and vice versa).
 */
export function switchLlmProviderConfig(
  prev: LlmConfig,
  nextProvider: LlmProvider,
  opts?: { openaiDefaultModel?: string },
): LlmConfig {
  if (nextProvider === prev.provider) return prev
  const providerModels = sanitizeProviderModels(prev.providerModels)
  const curModel = (prev.model || '').trim()
  if (prev.provider !== 'local_llm') {
    if (curModel) {
      providerModels[prev.provider] = curModel
    } else {
      delete providerModels[prev.provider]
    }
  }

  let nextModel = providerModels[nextProvider] || ''
  if (!nextModel) {
    if (nextProvider === 'local_llm') {
      nextModel = 'Qwen3.5-4B-Q4_K_M'
    } else if (nextProvider === 'gemini') {
      nextModel = DEFAULT_GEMINI_LLM_MODEL
    } else if (nextProvider === 'openai') {
      nextModel = (opts?.openaiDefaultModel || '').trim() || DEFAULT_OPENAI_LLM_MODEL
    } else {
      nextModel = ''
    }
  }

  return {
    ...prev,
    provider: nextProvider,
    model: nextModel,
    api_key: '',
    providerModels,
  }
}

export function normalizeLlmUrlHost(raw: string): string {
  const value = (raw || '').trim()
  if (!value) return ''
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`
    const url = new URL(withScheme)
    return (url.hostname || '').toLowerCase().replace(/\.+$/, '')
  } catch {
    return ''
  }
}

export function isLoopbackLlmHost(host: string): boolean {
  const h = (host || '').toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.startsWith('127.')
}

/**
 * True only when a stored key exists, a concrete non-loopback host is configured, the
 * backend reported its host allowlist, and that host is not in it.
 */
export function isStoredLlmKeyHostUnbound(baseUrl: string, hosts?: string[] | null): boolean {
  if (!Array.isArray(hosts)) return false
  const host = normalizeLlmUrlHost(baseUrl)
  if (!host || isLoopbackLlmHost(host)) return false
  const allowed = new Set(hosts.map((h) => String(h || '').trim().toLowerCase().replace(/\.+$/, '')).filter(Boolean))
  return !allowed.has(host)
}
