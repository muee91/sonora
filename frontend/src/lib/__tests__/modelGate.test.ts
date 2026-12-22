import { expect, it } from 'vitest'
import { modelGate } from '../../components/beui/ModelGate'
import { validStoragePaths } from '../storagePaths'
import type { StoragePathsInfo } from '../../types'

it('keeps cloud configuration separate from local download, progress and recovery', () => {
  expect(modelGate(true, 'api', '', {state:'error'}).action).toBe('配置密钥')
  expect(modelGate(true, 'song', '需要写歌模型').action).toBe('下载模型')
  expect(modelGate(true, 'cover', '', {state:'downloading', percent:42}).reason).toContain('42%')
  expect(modelGate(true, 'breeze', '', {state:'error'}).action).toBe('检查模型')
})

it('rejects incomplete path responses before updating drafts', () => {
  const paths = { ok:true } as StoragePathsInfo
  expect(validStoragePaths(paths)).toBe(false)
  Object.assign(paths, { models_dir:'/m', workspace_dir:'/w', export_dir:'/e' })
  expect(validStoragePaths(paths)).toBe(true)
  expect(validStoragePaths(paths, true)).toBe(false)
})
