import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowUpRight,
  BookOpen,
  Dices,
  Loader2,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from 'lucide-react'
import { ShortScrollArea, playUiSound } from '@/components/beui'
import type { ProducerDraft } from './songProducer'
import { AgentRunCard } from '@/components/agent/AgentRunCard'
import type { AgentEvent, AgentRunDetail, AgentRunResult } from '@/lib/sonoraAgent'

export type { ProducerDraft }

export interface ProducerChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  plan?: ProducerDraft
  instructionLabel?: string
}

export function ProducerChatPane({
  messages,
  activePlan,
  rightShowingDraft,
  isZh,
  busy,
  generating,
  soundEnabled,
  attachedSong,
  attachedSongTitle,
  starterIdeas,
  onPickStarter,
  onRefreshStarters,
  onRandomIdea,
  onOpenLibrary,
  promptLibOpen = false,
  onAttachAction,
  onRestoreVersion,
  onRevealDraft,
  onResetChat,
  onQuickRemixChip,
  onQuickRefineChip,
  agentRun,
  agentEvents,
  agentResult,
  agentRunning,
  agentError,
  onAgentApprove,
  onAgentReject,
  onAgentCancel,
  onAgentResume,
  onApplyAgentDraft,
  onAgentSuggestion,
  agentActivityKey,
}: {
  messages: ProducerChatMessage[]
  activePlan: ProducerDraft | null
  rightShowingDraft: boolean
  isZh: boolean
  busy: boolean
  generating: boolean
  soundEnabled: boolean
  attachedSong: boolean
  attachedSongTitle: string
  starterIdeas: { labelZh: string; labelEn: string; promptZh: string; promptEn: string }[]
  onPickStarter: (prompt: string) => void
  onRefreshStarters: () => void
  onRandomIdea: () => void
  onOpenLibrary: () => void
  promptLibOpen?: boolean
  onAttachAction: () => void
  onRestoreVersion: (plan: ProducerDraft) => void
  onRevealDraft: () => void
  onResetChat: () => void
  onQuickRemixChip: (cmd: string) => void
  onQuickRefineChip?: (instruction: string, label: string) => void
  agentRun?: AgentRunDetail | null
  agentEvents?: AgentEvent[]
  agentResult?: AgentRunResult | null
  agentRunning?: boolean
  agentError?: string
  onAgentApprove?: () => void
  onAgentReject?: () => void
  onAgentCancel?: () => void
  onAgentResume?: () => void
  onApplyAgentDraft?: (draft: Record<string, unknown>) => void
  onAgentSuggestion?: (suggestion: string) => void
  agentActivityKey?: string | number
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    })
  }, [messages.length, busy, agentActivityKey])

  // Assign stable sequential version numbers to assistant drafts (v1, v2, v3...)
  let versionCounter = 0
  const messageVersions = messages.map((m) => (m.role === 'assistant' && m.plan ? ++versionCounter : 0))

  if (attachedSong && messages.length === 0 && !busy && !agentRun && !agentRunning) {
    const remixChips = [
      {
        cmdZh: '把这首歌的歌词翻译成中文',
        cmdEn: 'Translate these lyrics into English',
        zh: '翻译歌词',
        en: 'Translate Lyrics',
      },
      {
        cmdZh: '改成钢琴独奏纯音乐',
        cmdEn: 'Arrange this as a solo piano instrumental',
        zh: '钢琴独奏',
        en: 'Solo Piano',
      },
      {
        cmdZh: '改成大提琴独奏纯音乐',
        cmdEn: 'Arrange this as a solo cello instrumental',
        zh: '大提琴',
        en: 'Solo Cello',
      },
      {
        cmdZh: '提取纯伴奏',
        cmdEn: 'Extract the instrumental backing track',
        zh: '提取纯伴奏',
        en: 'Instrumental',
      },
      {
        cmdZh: '扒谱',
        cmdEn: 'Transcribe this song to sheet music',
        zh: '扒成五线谱',
        en: 'Transcribe Score',
      },
      {
        cmdZh: '改词',
        cmdEn: 'Open lyric editor to fix words',
        zh: '改词纠音',
        en: 'Fix Lyrics',
      },
    ]
    return (
      <div className="flex-1 min-h-0 flex flex-col justify-center items-center text-center px-6 py-8">
        <div className="max-w-md space-y-4">
          <div className="space-y-1.5">
            <div className="font-display text-[17px] font-semibold text-[var(--ink-primary)]">
              {isZh ? `想怎么改编《${attachedSongTitle}》？` : `How should we remix "${attachedSongTitle}"?`}
            </div>
            <p className="text-[13px] text-[var(--ink-muted)] leading-relaxed">
              {isZh ? '可以直接聊歌词翻译/点评，或点一个常用改编' : 'Ask about lyrics/translation, or pick a quick edit'}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {remixChips.map((chip) => (
              <button
                key={chip.en}
                type="button"
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  onQuickRemixChip(isZh ? chip.cmdZh : chip.cmdEn)
                }}
                className="h-8 px-3 rounded-[7px] text-[12.5px] bg-[var(--surface-card)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
              >
                {isZh ? chip.zh : chip.en}
              </button>
            ))}
          </div>
        </div>
      </div>
    )
  }

  if (messages.length === 0 && !busy && !agentRun && !agentRunning) {
    return (
      <div className="flex-1 min-h-0 flex flex-col justify-center items-center text-center px-6 py-6">
        <div className="max-w-lg space-y-5">
          <div className="space-y-1.5">
            <div className="font-display text-[19px] font-semibold tracking-tight text-[var(--ink-primary)]">
              {isZh ? '今天想写一首什么样的歌？' : 'What song do you want to make today?'}
            </div>
            <p className="text-[13px] text-[var(--ink-muted)] leading-relaxed">
              {isZh
                ? '在下方说一句话就行；点「发送」一起聊方案，点「生成歌曲」直接做出来'
                : 'Type one sentence below — click Send to brainstorm together, or Generate Song right away'}
            </p>
          </div>

          <div className="flex flex-wrap justify-center gap-2">
            {starterIdeas.map((item) => (
              <button
                key={item.labelEn}
                type="button"
                onClick={() => {
                  playUiSound('tick', soundEnabled)
                  onPickStarter(isZh ? item.promptZh : item.promptEn)
                }}
                className="h-8 px-3 rounded-[7px] text-[12.5px] bg-[var(--surface-card)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
              >
                {isZh ? item.labelZh : item.labelEn}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-1.5 text-[12px] text-[var(--ink-muted)]">
            <button
              type="button"
              onClick={() => {
                playUiSound('tick', soundEnabled)
                onRefreshStarters()
              }}
              className="inline-flex items-center gap-1 h-7 px-2 rounded-[7px] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{isZh ? '换一批' : 'Shuffle'}</span>
            </button>
            <button
              type="button"
              onClick={onRandomIdea}
              className="inline-flex items-center gap-1 h-7 px-2 rounded-[7px] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <Dices className="w-3.5 h-3.5" />
              <span>{isZh ? '随机一首' : 'Surprise me'}</span>
            </button>
            <button
              type="button"
              aria-pressed={promptLibOpen}
              onClick={onOpenLibrary}
              className={`inline-flex items-center gap-1 h-7 px-2 rounded-[7px] border transition-colors cursor-pointer ${
                promptLibOpen
                  ? 'bg-[var(--status-amber-bg)] border-[var(--status-amber-border)] text-[var(--status-amber-ink)]'
                  : 'border-transparent hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>{isZh ? '灵感库' : 'Library'}</span>
            </button>
            <button
              type="button"
              onClick={onAttachAction}
              className="inline-flex items-center gap-1 h-7 px-2 rounded-[7px] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span>{isZh ? '改编已有歌' : 'Attach song'}</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="shrink-0 flex items-center justify-end gap-2 pb-1.5">
        <button
          type="button"
          disabled={busy || generating}
          onClick={onResetChat}
          className="inline-flex items-center gap-1 text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-45"
        >
          <RotateCcw className="w-3 h-3" />
          <span>{isZh ? '新对话' : 'New song'}</span>
        </button>
      </div>
      <ShortScrollArea
        scrollRef={scrollRef}
        className="flex-1 min-h-0"
        gutterClassName="pr-3"
        contentClassName="space-y-4 pb-3"
      >
        <AnimatePresence initial={false}>
          {messages.map((msg, idx) => {
            const ver = messageVersions[idx]
            const isActive = Boolean(msg.plan && activePlan === msg.plan)
            const title = (msg.plan?.title || '').trim() || (isZh ? '未命名歌曲' : 'Untitled song')

            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[82%] rounded-[12px] rounded-tr-[4px] bg-[var(--surface-inner)] border border-[var(--border-subtle)] px-3.5 py-2 text-[13.5px] leading-relaxed text-[var(--ink-primary)]">
                    {msg.text}
                  </div>
                ) : (
                  <div className="max-w-[90%] flex items-start gap-2.5 text-[13.5px] leading-[1.65] text-[var(--ink-secondary)]">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--mod-song)] shrink-0 mt-1.5 opacity-90" />
                    <div className="min-w-0 space-y-1">
                      <p className="text-[var(--ink-primary)] whitespace-pre-wrap break-words">
                        {msg.plan ? (
                          <>
                            {isZh ? (
                              <>
                                {ver > 1 ? '已更新为 ' : '已写好 '}
                                <span className="font-semibold">《{title}》</span>
                                {msg.plan.note ? `——${msg.plan.note}` : '，右侧已展开歌词和节奏，想改哪儿直接说。'}
                              </>
                            ) : (
                              <>
                                {ver > 1 ? 'Updated to ' : 'Drafted '}
                                <span className="font-semibold">“{title}”</span>
                                {msg.plan.note ? ` — ${msg.plan.note}` : ' — lyrics and arrangement are ready on the right.'}
                              </>
                            )}
                          </>
                        ) : (
                          msg.text
                        )}
                      </p>

                      {msg.plan && (
                        <div className="flex flex-wrap items-center gap-3 text-[12px]">
                          {isActive ? (
                            rightShowingDraft ? (
                              <span className="text-[var(--mod-song)] font-medium">
                                {isZh ? `右侧预览中 · v${ver}` : `Viewing draft · v${ver}`}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={onRevealDraft}
                                className="inline-flex items-center gap-0.5 text-[var(--mod-song)] hover:underline underline-offset-2 cursor-pointer"
                              >
                                <span>{isZh ? `打开右侧草稿 · v${ver}` : `Open draft · v${ver}`}</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </button>
                            )
                          ) : (
                            <button
                              type="button"
                              disabled={busy || generating}
                              onClick={() => {
                                playUiSound('tick', soundEnabled)
                                onRestoreVersion(msg.plan!)
                              }}
                              className="inline-flex items-center gap-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer disabled:opacity-45"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{isZh ? `切回 v${ver} · ${title}` : `Use v${ver} · ${title}`}</span>
                            </button>
                          )}
                        </div>
                      )}
                      {isActive &&
                        msg.plan &&
                        !busy &&
                        !generating &&
                        !attachedSong &&
                        onQuickRefineChip && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                            {(msg.plan.lyrics?.trim() === '[Instrumental]'
                              ? [
                                  { label: isZh ? '更欢快一点' : 'Upbeat', cmd: isZh ? '让节奏更轻快活泼、情绪更明朗一点' : 'Make it brighter and more upbeat' },
                                  { label: isZh ? '加吉他独奏' : 'Guitar Solo', cmd: isZh ? '加入一段温暖克制的电吉他或木吉他独奏' : 'Add an expressive guitar solo' },
                                  { label: isZh ? '氛围更空灵' : 'Ambient', cmd: isZh ? '让整体氛围更空灵治愈、混响更深一点' : 'Make the atmosphere more ethereal and spacious' },
                                  { label: isZh ? '节奏更有律动' : 'Groovier', cmd: isZh ? '加强贝斯和鼓组的律动感' : 'Boost the bass and drum groove' },
                                ]
                              : [
                                  { label: isZh ? '更欢快一点' : 'Upbeat', cmd: isZh ? '让节奏更轻快活泼、情绪更明朗一点' : 'Make it brighter and more upbeat' },
                                  { label: isZh ? '更温柔抒情' : 'Softer', cmd: isZh ? '让编曲更温柔细腻、留白多一点' : 'Make the arrangement softer and more intimate' },
                                  { label: isZh ? '换个歌手音色' : 'Swap Vocal', cmd: isZh ? '换一种不同质感的演唱音色与唱腔，保留当前语种' : 'Use a different vocal timbre and delivery while keeping the current language' },
                                  msg.plan.language === 'yue'
                                    ? { label: isZh ? '改成普通话' : 'Mandarin', cmd: isZh ? '把歌词改写成自然流畅的普通话，保持旋律结构' : 'Rewrite the lyrics in natural Mandarin keeping the structure' }
                                    : { label: isZh ? '改成粤语' : 'Cantonese', cmd: isZh ? '把歌词改写成自然地道的粤语，保持旋律结构' : 'Rewrite the lyrics in natural Cantonese keeping the structure' },
                                ]
                            ).map((chip) => (
                              <button
                                key={chip.label}
                                type="button"
                                onClick={() => {
                                  playUiSound('tick', soundEnabled)
                                  onQuickRefineChip(chip.cmd, chip.label)
                                }}
                                className="h-6.5 px-2.5 rounded-[6px] text-[11.5px] bg-[var(--surface-card)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
                              >
                                {chip.label}
                              </button>
                            ))}
                          </div>
                        )}
                    </div>
                  </div>
                )}
              </motion.div>
            )
          })}
        </AnimatePresence>

        {(agentRun || agentRunning) && (
          <div className="pt-1">
            <AgentRunCard
              run={agentRun || null}
              events={agentEvents || []}
              result={agentResult || null}
              running={Boolean(agentRunning)}
              error={agentError || ''}
              isZh={isZh}
              onApprove={() => onAgentApprove?.()}
              onReject={() => onAgentReject?.()}
              onCancel={() => onAgentCancel?.()}
              onResume={() => onAgentResume?.()}
              onApplyDraft={onApplyAgentDraft}
              onSuggestionClick={onAgentSuggestion}
              compact
            />
          </div>
        )}

        {busy && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex justify-start items-center gap-2.5 text-[13px] text-[var(--ink-muted)]"
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--mod-song)] shrink-0" />
            <span>
              {activePlan
                ? isZh ? '正在按你的要求修改这首歌…' : 'Updating your song draft…'
                : isZh ? '正在帮你想歌名、歌词和旋律…' : 'Drafting title, lyrics & vibe…'}
            </span>
          </motion.div>
        )}
      </ShortScrollArea>
    </div>
  )
}
