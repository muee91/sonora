import { describe, expect, it } from 'vitest'
import { shouldUseSfxDeepAgent, shouldUseSongDeepAgent } from '../sonoraAgent'

describe('shouldUseSongDeepAgent', () => {
  it('keeps normal song ideas and simple edits on the fast compose path', () => {
    expect(shouldUseSongDeepAgent('写一首关于夏夜晚风的温暖民谣')).toBe(false)
    expect(shouldUseSongDeepAgent('再温柔一点，加点钢琴')).toBe(false)
    expect(shouldUseSongDeepAgent('帮我写一首分手后重新出发的歌')).toBe(false)
    expect(shouldUseSongDeepAgent('')).toBe(false)
  })

  it('routes multi-step / tool-driven commands to the L3 producer agent', () => {
    expect(shouldUseSongDeepAgent('检查当前歌曲有没有漏词')).toBe(true)
    expect(shouldUseSongDeepAgent('提取纯伴奏')).toBe(true)
    expect(shouldUseSongDeepAgent('把这首歌改成钢琴独奏')).toBe(true)
    expect(shouldUseSongDeepAgent('把最近两个版本对比一下')).toBe(true)
    expect(shouldUseSongDeepAgent('记住我喜欢慢节奏的城市民谣')).toBe(true)
    expect(shouldUseSongDeepAgent('保存工程并恢复 v1')).toBe(true)
    expect(shouldUseSongDeepAgent('把这段改词修音后重新生成')).toBe(true)
    expect(shouldUseSongDeepAgent('把这首歌的歌词翻译成中文')).toBe(true)
    expect(shouldUseSongDeepAgent('粤语歌词押韵怎么写')).toBe(true)
    expect(shouldUseSongDeepAgent('帮我点评一下这首歌的副歌')).toBe(true)
  })
})


describe('shouldUseSfxDeepAgent', () => {
  it('keeps plain sound descriptions on the direct SFX generation path', () => {
    expect(shouldUseSfxDeepAgent('雨夜木质窗檐滴落声，远处低沉雷声缓缓滚过')).toBe(false)
    expect(shouldUseSfxDeepAgent('来一段 8 秒的雨夜窗檐音效')).toBe(false)
    expect(shouldUseSfxDeepAgent('生成一段 12 秒悬疑感配乐')).toBe(false)
    expect(shouldUseSfxDeepAgent('')).toBe(false)
  })

  it('routes check/search/mix/memory commands to the SFX agent inside the same window', () => {
    expect(shouldUseSfxDeepAgent('检查最近生成的音效时长和削波')).toBe(true)
    expect(shouldUseSfxDeepAgent('在历史里找一下雨声')).toBe(true)
    expect(shouldUseSfxDeepAgent('把录音和伴奏混音')).toBe(true)
    expect(shouldUseSfxDeepAgent('对比最近两条音效')).toBe(true)
    expect(shouldUseSfxDeepAgent('记住我喜欢干净少混响的音效')).toBe(true)
    expect(shouldUseSfxDeepAgent('生成一段 8 秒音效然后验收')).toBe(true)
    expect(shouldUseSfxDeepAgent('去掉开头 1 秒、结尾淡出 2 秒并做成无缝循环')).toBe(true)
    expect(shouldUseSfxDeepAgent('给当前音效加地下车库混响并滤掉低频底噪')).toBe(true)
    expect(shouldUseSfxDeepAgent('给刚才的配音配一段钢琴底乐并自动闪避')).toBe(true)
  })
})
