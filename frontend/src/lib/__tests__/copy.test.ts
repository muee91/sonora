import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { COPY, flattenCopy, fmt, txt } from '../copy'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_DIR = path.resolve(__dirname, '../..')

function walk(dir: string, exts: string[], out: string[] = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    const stat = fs.statSync(p)
    if (stat.isDirectory()) {
      if (name === '__tests__') continue
      walk(p, exts, out)
    } else if (exts.some((ext) => name.endsWith(ext))) {
      out.push(p)
    }
  }
  return out
}

describe('全站文案字典', () => {
  const entries = flattenCopy(COPY)

  it('每个词条都同时提供非空的中英文', () => {
    expect(entries.length).toBeGreaterThan(60)
    for (const { key, zh, en } of entries) {
      expect(zh.trim(), `${key}.zh`).not.toBe('')
      expect(en.trim(), `${key}.en`).not.toBe('')
      expect(zh, `${key}.zh 不应有首尾空白`).toBe(zh.trim())
      expect(en, `${key}.en 不应有首尾空白`).toBe(en.trim())
    }
  })

  it('带占位符的词条在中英文里占位符集合一致', () => {
    const varsOf = (s: string) => Array.from(new Set(Array.from(s.matchAll(/\{(\w+)\}/g), (m) => m[1]))).sort()
    for (const { key, zh, en } of entries) {
      expect(varsOf(zh), `${key} 占位符不一致`).toEqual(varsOf(en))
    }
  })

  it('txt() 按语言/布尔值取词，fmt() 只替换已知变量', () => {
    expect(txt(COPY.nav.settings, true)).toBe('引擎与设置')
    expect(txt(COPY.nav.settings, 'en')).toBe('Engines & Settings')
    expect(txt(COPY.nav.settings, 'zh')).toBe('引擎与设置')
    expect(fmt(txt(COPY.quick.exported, true), { format: 'MP3', path: '/tmp/a.mp3' })).toBe('已导出 MP3 到：/tmp/a.mp3')
    expect(fmt(txt(COPY.a11y.segmentStyle, true), { index: 3 })).toBe('第 3 句语气')
    expect(fmt(txt(COPY.a11y.segmentStyle, true), {})).toBe('第 {index} 句语气')
  })

  it('全站源码不再出现已废弃的菜单/术语写法', () => {
    const legacy = ['语音与模型', '本地模型管理', '魔塔社区', 'Studio Navigation', 'Global audio scrubber', 'Delete preset', 'Delete take', 'Delete cover']
    const files = walk(SRC_DIR, ['.ts', '.tsx'])
    const hits: string[] = []
    for (const file of files) {
      // The dictionary itself contains both zh/en strings, including the English a11y labels.
      if (file.endsWith(path.join('lib', 'copy.ts'))) continue
      const src = fs.readFileSync(file, 'utf8')
      for (const term of legacy) {
        if (src.includes(term)) hits.push(`${path.relative(SRC_DIR, file)}: ${term}`)
      }
    }
    expect(hits).toEqual([])
  })

  it('源码中的字面量 aria-label 必须为中文（英文可访问名称走字典）', () => {
    const files = walk(SRC_DIR, ['.tsx'])
    const hits: string[] = []
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8')
      const re = /aria-label="([^"]+)"/g
      for (const m of src.matchAll(re)) {
        const val = m[1]
        if (/^[A-Za-z][A-Za-z\s]+$/.test(val) && !/^(BPM|WAV|MP3|FLAC)$/.test(val)) {
          hits.push(`${path.relative(SRC_DIR, file)}: ${val}`)
        }
      }
    }
    expect(hits).toEqual([])
  })
})
