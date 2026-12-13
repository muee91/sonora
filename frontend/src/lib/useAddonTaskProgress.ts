import { useEffect, useState } from 'react'
import { apiGet } from './api'
import type { AddonTaskStatus } from '../types'

const EMPTY_TASK: AddonTaskStatus = {
  active: false,
  task_type: '',
  model_id: '',
  step: 0,
  total_steps: 0,
  percent: 0,
  stage: '',
  elapsed_sec: 0,
}

/** Poll live multi-stage progress from `/api/local/addons/task-status` while long addon tasks run. */
export function useAddonTaskProgress(active: boolean, expectedTaskType?: string): AddonTaskStatus {
  const [status, setStatus] = useState<AddonTaskStatus>(EMPTY_TASK)

  useEffect(() => {
    if (!active) {
      setStatus(EMPTY_TASK)
      return
    }
    let alive = true
    const poll = async () => {
      try {
        const res = await apiGet<AddonTaskStatus & { ok?: boolean }>('/api/local/addons/task-status')
        if (!alive || !res) return
        if (res.active && (!expectedTaskType || res.task_type === expectedTaskType)) {
          setStatus(res)
        }
      } catch {
        // transient poll error
      }
    }
    void poll()
    const id = window.setInterval(() => {
      void poll()
    }, 600)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [active, expectedTaskType])

  return status
}
