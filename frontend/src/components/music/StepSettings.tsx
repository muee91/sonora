import { Check, ChevronDown, Download, Loader2, Pause, Play, Power, Trash2 } from 'lucide-react'
import { selectSongEngine, useSongPreference } from '../../lib/songPreference'
import { useEffect, useState } from 'react'
import { PillButton, SlidingTabs } from '../beui'
import { apiPost } from '../../lib/api'
import {
  MODEL_BTN_DOWNLOAD,
  MODEL_BTN_GHOST,
  MODEL_BTN_NEUTRAL,
  MODEL_GHOST_TRASH_CLS,
} from '../settings/modelRowStyles'
import type { NativeRemoval } from './NativeStorage'

const key = 'sonora.stepRecipe'
const api = '/api/music/flash/step/'
const sizes = ['4B', '0.6B'] as const
const variants = ['turbo', 'sft', 'xl-turbo', 'xl-sft'] as const
const presets = [
  { lm: '0.6B', dit: 'turbo', zh: '快速', en: 'Fast' },
  { lm: '4B', dit: 'xl-sft', zh: '旗舰', en: 'Flagship' },
] as const
const vaes = ['official', 'scragvae'] as const
export type Recipe = { vae: (typeof vaes)[number]; lm: (typeof sizes)[number]; dit: (typeof variants)[number] }
export type StepTask = { recipe: Recipe; error: string; paused: boolean }
type Plan = { ready: boolean; remaining: number; partial: number }

function same(a: Recipe | undefined, b: Recipe) {
  return a?.lm === b.lm && a.dit === b.dit && (a.vae ?? 'official') === b.vae
}

function selected(): Recipe {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    if (sizes.includes(value?.lm) && variants.includes(value?.dit))
      return { lm: value.lm, dit: value.dit, vae: vaes.includes(value.vae) ? value.vae : 'official' }
  } catch {
    /* Ignore stale preferences. */
  }
  return { lm: presets[1].lm, dit: presets[1].dit, vae: 'official' }
}

export function useStepRecipe(installed: boolean, installing = false, folder?: string) {
  const [recipe, setRecipe] = useState<Recipe>()
  useEffect(() => {
    if (!installed) return
    let revision = 0
    const refresh = async () => {
      const current = ++revision
      const value = selected()
      try {
        const plan = await apiPost<Plan>(api + 'plan', value)
        if (current === revision) setRecipe(plan.ready ? value : undefined)
      } catch {
        if (current === revision) setRecipe(undefined)
      }
    }
    void refresh()
    window.addEventListener('step-change', refresh)
    return () => {
      revision++
      window.removeEventListener('step-change', refresh)
    }
  }, [installed, installing, folder])
  return installed ? recipe : undefined
}

export function StepSettings({
  zh,
  sound,
  installing,
  busy,
  running,
  isRunningStep,
  mlxMemory,
  onRelease,
  removal,
  onRemove,
  removing,
  task,
  download,
  speed,
}: {
  zh: boolean
  sound: boolean
  installing: boolean
  busy: boolean
  running?: boolean
  isRunningStep?: boolean
  mlxMemory?: { active: number; cache: number; peak: number }
  onRelease?: () => void
  removal?: NativeRemoval
  onRemove?: (removal: NativeRemoval) => void
  removing?: boolean
  task?: StepTask
  download?: Recipe
  speed?: number
}) {
  const [expanded, setExpanded] = useState(false)
  const [recipe, choose] = useState(selected)
  const [active, activate] = useState(selected)
  const [customOpen, setCustomOpen] = useState(() => {
    const initial = selected()
    return !(presets.some((p) => p.lm === initial.lm && p.dit === initial.dit) && initial.vae === 'official')
  })
  const [checked, setChecked] = useState<{ recipe: Recipe; plan: Plan }>()
  const plan = checked?.recipe === recipe ? checked.plan : undefined
  const [error, fail] = useState('')
  const [revision, refreshPlan] = useState(0)
  const [pending, wait] = useState(false)
  const [pausing, setPausing] = useState(false)
  useEffect(() => {
    if (download) choose((prev) => (same(prev, download) ? prev : download))
    else setPausing(false)
  }, [download?.lm, download?.dit, download?.vae])
  useEffect(() => {
    if (task?.paused && task.recipe) choose(task.recipe)
  }, [task?.paused])
  const current = same(task?.recipe, recipe) ? task : undefined
  const paused = !download && !plan?.ready && (current?.paused || !!plan?.partial)
  const taskError = !download && !plan?.ready && current?.error
  const preference = useSongPreference()
  const applied = same(active, recipe) && preference === 'step_native'
  useEffect(() => {
    let alive = true
    setChecked(undefined)
    fail('')
    let timer: number | undefined
    const refresh = async () => {
      try {
        const p = await apiPost<Plan>(api + 'plan', recipe)
        if (alive) {
          setChecked({ recipe, plan: p })
          fail('')
        }
      } catch (e) {
        if (alive) fail(String(e))
      }
      if (alive && installing) timer = window.setTimeout(refresh, 3000)
    }
    void refresh()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [recipe, installing, task?.error, task?.paused, revision])

  async function apply() {
    fail('')
    wait(true)
    try {
      if (download) {
        await apiPost(api + 'pause', {})
        setPausing(true)
        window.dispatchEvent(new Event('flash-change'))
      } else if (!plan) {
        refreshPlan((n) => n + 1)
      } else if (!plan.ready) {
        const result = await apiPost<Plan | { installing: boolean }>(api + 'install', recipe)
        if ('ready' in result) setChecked({ recipe, plan: result })
        else refreshPlan((n) => n + 1)
        window.dispatchEvent(new Event('flash-change'))
      } else {
        localStorage.setItem(key, JSON.stringify(recipe))
        activate(recipe)
        selectSongEngine('step_native')
        window.dispatchEvent(new Event('step-change'))
      }
    } catch (e) {
      fail(String(e))
    } finally {
      wait(false)
    }
  }

  const sizeLabel = plan
    ? plan.remaining < 2 ** 30
      ? Math.ceil(plan.remaining / 2 ** 20) + ' MiB'
      : (plan.remaining / 2 ** 30).toFixed(2) + ' GiB'
    : ''
  const stepTone = error || taskError
    ? 'error'
    : download
      ? 'active'
      : isRunningStep
        ? 'running'
        : plan && !plan.ready
          ? 'warn'
          : undefined

  return (
    <div>
      <div className="song-model-row">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-ink-primary">ACE-Step 1.5</div>
          <div className="mt-0.5 text-[12.5px] text-ink-muted truncate">
            {recipe.lm} · {recipe.dit.toUpperCase().replace('-', ' ')}
            {recipe.vae === 'scragvae' ? ' · ScragVAE' : ''}
          </div>
          {isRunningStep && mlxMemory && (
            <div className="mt-1 break-words font-mono-tabular text-[11.5px] text-ink-muted">
              Step MLX · {zh ? '活跃' : 'Active'} {mlxMemory.active} MiB · {zh ? '缓存' : 'Cache'} {mlxMemory.cache} MiB
            </div>
          )}
        </div>
        <span
          role="status"
          data-tone={stepTone}
          className={stepTone === 'error' ? 'min-w-0 break-words' : 'whitespace-nowrap'}
        >
          {error ||
            taskError ||
            (!plan
              ? '…'
              : download
                ? pausing || current?.paused
                  ? zh
                    ? '正在暂停'
                    : 'Pausing'
                  : plan.remaining === 0
                    ? zh
                      ? '校验中'
                      : 'Verifying'
                    : zh
                      ? '下载中'
                      : 'Downloading'
                : isRunningStep
                  ? zh
                    ? '运行中'
                    : 'Active'
                  : plan.ready
                    ? zh
                      ? '已就绪'
                      : 'Ready'
                    : paused && plan.remaining === 0
                      ? zh
                        ? '待校验'
                        : 'Verification pending'
                      : plan.remaining === 0
                        ? zh
                          ? '校验中'
                          : 'Verifying'
                        : `${paused ? (zh ? '已暂停' : 'Paused') : zh ? '未下载' : 'Missing'} · ${sizeLabel}`)}
        </span>
        <div className="song-model-actions">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
            className={MODEL_BTN_GHOST}
          >
            {expanded ? (zh ? '收起' : 'Close') : zh ? '配置' : 'Configure'}
          </button>
          {isRunningStep && onRelease ? (
            <button type="button" disabled={busy || pending} onClick={onRelease} className={MODEL_BTN_NEUTRAL}>
              <Power className="w-3 h-3" />
              <span>{zh ? '释放内存' : 'Free RAM'}</span>
            </button>
          ) : plan?.ready && applied ? (
            <span className="inline-flex items-center gap-1 px-2 text-[12px] font-medium text-amber-400/90 whitespace-nowrap">
              <Check className="w-3 h-3" />
              <span>{zh ? '使用中' : 'Active'}</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={apply}
              disabled={
                pending ||
                (download && (pausing || current?.paused)) ||
                (!download && ((!plan && !error) || busy || (running && !plan?.ready) || installing))
              }
              className={!download && !plan?.ready ? MODEL_BTN_DOWNLOAD : MODEL_BTN_NEUTRAL}
            >
              {download ? (
                <Pause className="w-3 h-3" />
              ) : plan?.ready ? null : paused ? (
                <Play className="w-3 h-3" />
              ) : (
                <Download className="w-3 h-3" />
              )}
              <span>
                {download
                  ? pausing || current?.paused
                    ? zh
                      ? '暂停中'
                      : 'Pausing'
                    : zh
                      ? '暂停'
                      : 'Pause'
                  : plan?.ready
                    ? zh
                      ? '选用'
                      : 'Select'
                    : taskError || error
                      ? zh
                        ? '重试'
                        : 'Retry'
                      : paused
                        ? zh
                          ? '继续'
                          : 'Resume'
                        : zh
                          ? '下载'
                          : 'Download'}
              </span>
            </button>
          )}
          {!running && !installing && removal && onRemove ? (
            <button
              type="button"
              disabled={removing || busy}
              onClick={() => onRemove(removal)}
              title={zh ? '卸载 ACE-Step 1.5' : 'Remove ACE-Step 1.5'}
              aria-label={zh ? '卸载 ACE-Step 1.5' : 'Remove ACE-Step 1.5'}
              className={MODEL_GHOST_TRASH_CLS}
            >
              {removing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            </button>
          ) : (
            <span className="w-7 shrink-0" aria-hidden="true" />
          )}
        </div>
      </div>
      {!!download && (
        <div className="pl-2 sm:pl-[52px] pr-1.5 pb-2.5 -mt-1 space-y-1.5">
          <div className="h-[3px] w-full rounded-full bg-[var(--surface-recessed)] overflow-hidden">
            <div className="h-full w-1/3 rounded-full bg-amber-400/80 animate-pulse" />
          </div>
          <div className="flex items-center justify-between gap-3 text-[11.5px] text-[var(--ink-muted)]">
            <span className="truncate">
              {zh ? `正在下载 ACE-Step ${recipe.lm} · ${recipe.dit.toUpperCase()}…` : `Downloading ACE-Step ${recipe.lm}…`}
            </span>
            <span className="font-mono-tabular whitespace-nowrap shrink-0">
              {plan && plan.remaining > 0 ? `${zh ? '剩余 ' : 'Remaining '}${sizeLabel}` : zh ? '校验中' : 'Verifying'}
              {!!speed && ` · ${(speed / 2 ** 20).toFixed(1)} MiB/s`}
            </span>
          </div>
        </div>
      )}
      {expanded && (
        <div className="space-y-3 pb-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {presets.map((preset) => (
              <PillButton
                key={preset.dit}
                size="xs"
                variant="secondary"
                soundEnabled={sound}
                disabled={pending || installing}
                active={recipe.lm === preset.lm && recipe.dit === preset.dit && recipe.vae === 'official'}
                onClick={() => choose({ lm: preset.lm, dit: preset.dit, vae: 'official' })}
              >
                {zh ? preset.zh : preset.en} · {preset.lm} + {preset.dit === 'turbo' ? 'Turbo' : 'XL SFT'}
              </PillButton>
            ))}
            <button
              type="button"
              aria-expanded={customOpen}
              onClick={() => setCustomOpen((v) => !v)}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[11.5px] text-ink-muted hover:text-ink-primary hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <span>{zh ? '自定义' : 'Custom'}</span>
              <ChevronDown className={`w-3 h-3 transition-transform ${customOpen ? 'rotate-180' : ''}`} />
            </button>
          </div>
          {customOpen && (
            <div className="flex flex-wrap items-center gap-3">
              <SlidingTabs
                layoutId="step-lm"
                size="xs"
                ariaLabel={zh ? '编曲模型' : 'Music LM'}
                soundEnabled={sound}
                value={recipe.lm}
                onChange={(lm) => choose({ ...recipe, lm })}
                options={sizes.map((value) => ({ value, label: 'LM ' + value, disabled: pending || installing }))}
              />
              <SlidingTabs
                layoutId="step-dit"
                size="xs"
                ariaLabel="DiT"
                soundEnabled={sound}
                value={recipe.dit}
                onChange={(dit) => choose({ ...recipe, dit })}
                options={variants.map((value, i) => ({
                  value,
                  label: ['Turbo', 'SFT', 'XL Turbo', 'XL SFT'][i],
                  disabled: pending || installing,
                }))}
              />
              <SlidingTabs
                layoutId="step-vae"
                size="xs"
                ariaLabel="VAE"
                soundEnabled={sound}
                value={recipe.vae}
                onChange={(vae) => choose({ ...recipe, vae })}
                options={vaes.map((value) => ({
                  value,
                  label: value === 'official' ? (zh ? '官方 VAE' : 'Official VAE') : 'ScragVAE',
                  disabled: pending || installing,
                }))}
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
