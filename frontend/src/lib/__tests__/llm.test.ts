import { describe, expect, it } from 'vitest'
import {
  isLoopbackLlmHost,
  isStoredLlmKeyHostUnbound,
  normalizeLlmUrlHost,
  setLlmProviderModel,
  switchLlmProviderConfig,
} from '../llm'
import type { LlmConfig } from '../../types'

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

describe('per-provider LLM model isolation', () => {
  it('restores each provider model without leaking defaults across tabs', () => {
    const start: LlmConfig = {
      provider: 'openai_compat',
      model: 'deepseek-chat',
      base_url: 'https://accgate.ddnsto.com/v1',
      api_key: '',
    }
    const toOpenai = switchLlmProviderConfig(start, 'openai')
    expect(toOpenai.provider).toBe('openai')
    expect(toOpenai.model).toBe('gpt-6.2-sol')
    expect(toOpenai.providerModels?.openai_compat).toBe('deepseek-chat')

    const toGemini = switchLlmProviderConfig(toOpenai, 'gemini')
    expect(toGemini.model).toBe('gemini-4-hydrogen')
    expect(toGemini.providerModels?.openai).toBe('gpt-6.2-sol')

    const backToCompat = switchLlmProviderConfig(toGemini, 'openai_compat')
    expect(backToCompat.model).toBe('deepseek-chat')
  })

  it('does not pollute empty openai_compat with auto-filled gpt-6.2-sol', () => {
    const start: LlmConfig = {
      provider: 'openai_compat',
      model: '',
      base_url: 'https://accgate.ddnsto.com/v1',
      api_key: '',
    }
    const toOpenai = switchLlmProviderConfig(start, 'openai')
    expect(toOpenai.model).toBe('gpt-6.2-sol')
    const back = switchLlmProviderConfig(toOpenai, 'openai_compat')
    expect(back.model).toBe('')
  })

  it('remembers explicit model edits per provider including custom gpt names on compat', () => {
    const base: LlmConfig = {
      provider: 'openai_compat',
      model: '',
      base_url: 'https://proxy.example/v1',
      api_key: '',
    }
    const edited = setLlmProviderModel(base, 'gpt-6.2-sol')
    const toGemini = switchLlmProviderConfig(edited, 'gemini')
    expect(toGemini.model).toBe('gemini-4-hydrogen')
    const back = switchLlmProviderConfig(toGemini, 'openai_compat')
    expect(back.model).toBe('gpt-6.2-sol')
  })

  it('does not let local_llm overwrite remembered cloud models', () => {
    const start: LlmConfig = {
      provider: 'openai_compat',
      model: 'qwen3:8b',
      base_url: 'http://127.0.0.1:11434/v1',
      api_key: '',
    }
    const toLocal = switchLlmProviderConfig(start, 'local_llm')
    expect(toLocal.model).toBe('Qwen3.5-4B-Q4_K_M')
    const back = switchLlmProviderConfig(toLocal, 'openai_compat')
    expect(back.model).toBe('qwen3:8b')
  })
})
