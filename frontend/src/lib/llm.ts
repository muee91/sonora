/**
 * Helpers for the stored 3rd-party (OpenAI-compatible) LLM key's host binding.
 *
 * The backend only attaches the stored OPENAI_COMPAT_API_KEY to requests whose base_url
 * host is in `llm_key_hosts` (built-in public hosts + explicitly saved hosts). If the user
 * later changes base_url to a different non-loopback host, the key is silently not sent
 * (401) unless they save the key again against the new host — the UI must surface that.
 */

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
