import { selectSongEngine, useSongPreference } from '../../lib/songPreference'
import { useEffect, useState } from 'react'
import { PillButton, SlidingTabs } from '../beui'
import { apiPost } from '../../lib/api'

const key = 'sonora.stepRecipe'
const api = '/api/music/flash/step/'
const sizes = ['4B', '0.6B'] as const
const variants = ['turbo', 'sft', 'xl-turbo', 'xl-sft'] as const
const presets = [
  { lm: '0.6B', dit: 'turbo', zh: '快速', en: 'Fast' },
  { lm: '4B', dit: 'xl-sft', zh: '质量', en: 'Quality' },
] as const
const vaes = ['official', 'scragvae'] as const
export type Recipe = { vae: typeof vaes[number]; lm: typeof sizes[number]; dit: typeof variants[number] }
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
  } catch { /* Ignore stale preferences. */ }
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
    return () => { revision++; window.removeEventListener('step-change', refresh) }
  }, [installed, installing, folder])
  return installed ? recipe : undefined
}

export function StepSettings({ zh, sound, installing, busy, running, task, download, speed }: {
  zh: boolean; sound: boolean; installing: boolean; busy: boolean; running?: boolean; task?: StepTask; download?: Recipe; speed?: number
}) {
  const [expanded, setExpanded] = useState(false)
  const [recipe, choose] = useState(selected)
  const [active, activate] = useState(selected)
  const [checked, setChecked] = useState<{ recipe: Recipe; plan: Plan }>()
  const plan = checked?.recipe === recipe ? checked.plan : undefined
  const [error, fail] = useState('')
  const [revision, refreshPlan] = useState(0)
  const [pending, wait] = useState(false)
  const [pausing, setPausing] = useState(false)
  useEffect(() => {
    if (download) choose(prev => same(prev, download) ? prev : download)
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
        if (alive) { setChecked({ recipe, plan: p }); fail('') }
      } catch (e) {
        if (alive) fail(String(e))
      }
      if (alive && installing) timer = window.setTimeout(refresh, 3000)
    }
    void refresh()
    return () => { alive = false; clearTimeout(timer) }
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
        refreshPlan(n => n + 1)
      } else if (!plan.ready) {
        const result = await apiPost<Plan | { installing: boolean }>(api + 'install', recipe)
        if ('ready' in result) setChecked({ recipe, plan: result })
        else refreshPlan(n => n + 1)
        window.dispatchEvent(new Event('flash-change'))
      } else {
        localStorage.setItem(key, JSON.stringify(recipe))
        activate(recipe)
        selectSongEngine('step_native')
        window.dispatchEvent(new Event('step-change'))
      }
    } catch (e) { fail(String(e)) }
    finally { wait(false) }
  }
  const sizeLabel = plan
    ? (plan.remaining < 2 ** 30 ? Math.ceil(plan.remaining / 2 ** 20) + ' MiB' : (plan.remaining / 2 ** 30).toFixed(2) + ' GiB')
    : ''
  const stepTone = error || taskError
    ? 'error'
    : download
      ? 'active'
      : plan && !plan.ready
        ? 'warn'
        : undefined
  return (
    <div>
      <div className="song-model-row">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-ink-primary">ACE-Step 1.5</div>
          <div className="mt-0.5">{recipe.lm} · {recipe.dit.toUpperCase().replace('-', ' ')} · {recipe.vae === 'official' ? (zh ? '官方 VAE' : 'Official VAE') : 'ScragVAE'}</div>
        </div>
        <span
          role="status"
          data-tone={stepTone}
          className={stepTone === 'error' ? 'min-w-0 break-words' : 'whitespace-nowrap'}
        >
          {error || taskError || (!plan ? '…' : download
            ? (pausing || current?.paused ? (zh ? '正在暂停' : 'Pausing') : plan.remaining === 0 ? (zh ? '校验中' : 'Verifying') : (zh ? '下载中' : 'Downloading'))
            : plan.ready ? (zh ? '已就绪' : 'Ready')
            : paused && plan.remaining === 0 ? (zh ? '待校验' : 'Verification pending')
            : plan.remaining === 0 ? (zh ? '校验中' : 'Verifying')
            : `${paused ? (zh ? '已暂停' : 'Paused') : (zh ? '未下载' : 'Missing')} · ${sizeLabel}`)}
        </span>
        <div className="song-model-actions">
          <PillButton size="xs" variant="ghost" soundEnabled={sound} aria-expanded={expanded}
            onClick={() => setExpanded(open => !open)}>
            {expanded ? (zh ? '收起' : 'Close') : (zh ? '配置' : 'Configure')}
          </PillButton>
        <PillButton size="xs" soundEnabled={sound} onClick={apply}
          disabled={pending || (download && (pausing || current?.paused)) || (!download && ((!plan && !error) || busy || (running && !plan?.ready) || installing || (plan?.ready && applied)))}>
          {download ? pausing || current?.paused ? (zh ? '暂停中' : 'Pausing') : (zh ? '暂停下载' : 'Pause')
            : plan?.ready ? applied ? (zh ? '已选用' : 'Selected') : (zh ? '选用' : 'Select') : taskError || error ? (zh ? '重试' : 'Retry')
            : paused ? (zh ? '继续下载' : 'Resume') : (zh ? '下载' : 'Download')}
        </PillButton>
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
              {plan && plan.remaining > 0 ? `${zh ? '剩余 ' : 'Remaining '}${sizeLabel}` : (zh ? '校验中' : 'Verifying')}
              {!!speed && ` · ${(speed / 2 ** 20).toFixed(1)} MiB/s`}
            </span>
          </div>
        </div>
      )}
      {expanded && <div className="space-y-3 pb-4">
      <div className="flex flex-wrap gap-1.5">
        {presets.map(preset => (
          <PillButton key={preset.dit} size="xs" variant="secondary" soundEnabled={sound}
            disabled={pending || installing}
            active={recipe.lm === preset.lm && recipe.dit === preset.dit}
            onClick={() => choose({ ...recipe, lm: preset.lm, dit: preset.dit })}>
            {zh ? preset.zh : preset.en} · {preset.lm} + {preset.dit === 'turbo' ? 'Turbo' : 'XL SFT'}
          </PillButton>
        ))}
      </div>
        <div className="flex flex-wrap items-center gap-3">
        <SlidingTabs layoutId="step-lm" size="xs" ariaLabel={zh ? '编曲模型' : 'Music LM'}
          soundEnabled={sound} value={recipe.lm} onChange={lm => choose({ ...recipe, lm })}
          options={sizes.map(value => ({ value, label: 'LM ' + value, disabled: pending || installing }))}/>
      <SlidingTabs layoutId="step-dit" size="xs" ariaLabel="DiT" soundEnabled={sound}
        value={recipe.dit} onChange={dit => choose({ ...recipe, dit })}
        options={variants.map((value, i) => ({ value, label: ['Turbo','SFT','XL Turbo','XL SFT'][i], disabled: pending || installing }))}/>
      <SlidingTabs layoutId="step-vae" size="xs" ariaLabel="VAE" soundEnabled={sound}
        value={recipe.vae} onChange={vae => choose({ ...recipe, vae })}
        options={vaes.map(value => ({ value, label: value === 'official' ? (zh ? '官方 VAE' : 'Official VAE') : 'ScragVAE', disabled: pending || installing }))}/>
        </div>
      </div>}
    </div>
  )
}
