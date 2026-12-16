import { describe, expect, it } from 'vitest'
import { isLoopbackLlmHost, isStoredLlmKeyHostUnbound, normalizeLlmUrlHost } from '../llm'

const DEFAULT_HOSTS = ['api.deepseek.com', 'accgate.ddnsto.com', 'api.siliconflow.cn']

describe('llm host binding helpers', () => {
  it('normalizes hosts from full URLs, bare hosts, case and trailing dot', () => {
    expect(normalizeLlmUrlHost('https://API.DeepSeek.com/v1')).toBe('api.deepseek.com')
    expect(normalizeLlmUrlHost('accgate.ddnsto.com.')).toBe('accgate.ddnsto.com')
    expect(normalizeLlmUrlHost('  https://api.DeepSeek.com:443/v1 ')).toBe('api.deepseek.com')
    expect(normalizeLlmUrlHost('')).toBe('')
    expect(normalizeLlmUrlHost('http://[bad')).toBe('')
  })

  it('detects loopback hosts that never need a stored key', () => {
    expect(isLoopbackLlmHost('127.0.0.1')).toBe(true)
    expect(isLoopbackLlmHost('localhost')).toBe(true)
    expect(isLoopbackLlmHost('::1')).toBe(true)
    expect(isLoopbackLlmHost('api.deepseek.com')).toBe(false)
  })

  it('reports unbound only for non-loopback hosts missing from the allowlist', () => {
    expect(isStoredLlmKeyHostUnbound('https://accgate.ddnsto.com/v1', DEFAULT_HOSTS)).toBe(false)
    expect(isStoredLlmKeyHostUnbound('https://api.deepseek.com/v1', DEFAULT_HOSTS)).toBe(false)
    expect(isStoredLlmKeyHostUnbound('https://raw.example.com/v1', DEFAULT_HOSTS)).toBe(true)
    expect(isStoredLlmKeyHostUnbound('http://127.0.0.1:11434/v1', DEFAULT_HOSTS)).toBe(false)
    expect(isStoredLlmKeyHostUnbound('http://localhost:1234/v1', DEFAULT_HOSTS)).toBe(false)
    expect(isStoredLlmKeyHostUnbound('', DEFAULT_HOSTS)).toBe(false)
  })

  it('stays quiet for legacy backends without llm_key_hosts or with an empty allowlist edge', () => {
    expect(isStoredLlmKeyHostUnbound('https://raw.example.com/v1', undefined)).toBe(false)
    expect(isStoredLlmKeyHostUnbound('https://raw.example.com/v1', null)).toBe(false)
    expect(isStoredLlmKeyHostUnbound('https://raw.example.com/v1', [])).toBe(true)
  })

  it('case-insensitive host match against allowlist entries', () => {
    expect(isStoredLlmKeyHostUnbound('https://ACC.GATE.example/v1', ['acc.gate.example'])).toBe(false)
  })
})
