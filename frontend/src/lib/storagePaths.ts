import type { StoragePathsInfo } from '../types'

// Reject incomplete snapshots before updating drafts or submitting a migration.
export function validStoragePaths(data: StoragePathsInfo | null | undefined, requireStats = false) {
  if (!data?.ok || ![data.models_dir, data.workspace_dir, data.export_dir]
    .every(path => typeof path === 'string' && path.trim().length > 0)) return false
  return !requireStats || [data.models_gb, data.workspace_mb, data.models_free_gb,
    data.workspace_free_gb, data.export_free_gb].every(Number.isFinite)
}
