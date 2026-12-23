import type {
  ApplyProposalRequest,
  AssetLineageResponse,
  Clip,
  CloudSettingsStatus,
  CreateClipRequest,
  CreateProjectRequest,
  CreateTrackRequest,
  GcReport,
  LegacyImportResponse,
  MediaAsset,
  MixdownRequest,
  PipelineActionResponse,
  PipelineRun,
  ProducerProposal,
  ProjectAuditResponse,
  ProjectGraph,
  ProjectSummary,
  ProposeRequest,
  RegionActionRequest,
  SchedulerStatus,
  ScratchpadGenerateRequest,
  StudioEvent,
  Track,
  UpdateClipRequest,
  UpdateCloudSettingsRequest,
  UpdateProjectRequest,
  UpdateTrackRequest,
} from './schema.generated'

export type {
  AcousticFinding,
  AcousticReport,
  AssetLineageResponse,
  Clip,
  CloudSettingsStatus,
  DiffOp,
  EngineManifest,
  EngineSlotState,
  GcReport,
  InstallProgress,
  LineageEdge,
  MediaAsset,
  PipelineActionResponse,
  PipelineRun,
  ProducerProposal,
  ProjectAuditResponse,
  ProjectGraph,
  ProjectSummary,
  RegionActionRequest,
  SchedulerStatus,
  ScratchpadGenerateRequest,
  StudioEvent,
  Take,
  Track,
} from './schema.generated'

const BASE = '/api'

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    try {
      const body = await res.json()
      if (body && typeof body.detail === 'string') detail = body.detail
    } catch {
      // non-json error body
    }
    throw new Error(detail)
  }
  return (await res.json()) as T
}

function postJson<T>(url: string, body: unknown): Promise<T> {
  return reqJson<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function patchJson<T>(url: string, body: unknown): Promise<T> {
  return reqJson<T>(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export const studioApi = {
  mediaAudioUrl: (assetId: string) => `${BASE}/media/${encodeURIComponent(assetId)}/audio`,
  mediaDownloadUrl: (assetId: string, filename?: string) => {
    const base = `${BASE}/media/${encodeURIComponent(assetId)}/download`
    return filename ? `${base}?filename=${encodeURIComponent(filename)}` : base
  },
  exportBundleUrl: (projectId: string) => `${BASE}/projects/${encodeURIComponent(projectId)}/export`,

  listProjects: () => reqJson<ProjectSummary[]>(`${BASE}/projects`),
  createProject: (body: CreateProjectRequest) => postJson<ProjectGraph>(`${BASE}/projects`, body),
  createDemoProject: () => postJson<ProjectGraph>(`${BASE}/projects/demo`, {}),
  getProject: (projectId: string) => reqJson<ProjectGraph>(`${BASE}/projects/${encodeURIComponent(projectId)}`),
  updateProject: (projectId: string, body: UpdateProjectRequest) =>
    patchJson<ProjectGraph>(`${BASE}/projects/${encodeURIComponent(projectId)}`, body),
  deleteProject: (projectId: string) =>
    reqJson<{ ok: boolean }>(`${BASE}/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' }),

  importLegacy: (name = '旧版工作台迁移') =>
    postJson<LegacyImportResponse>(`${BASE}/projects/import-legacy`, { name }),
  importBundle: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return reqJson<ProjectGraph>(`${BASE}/projects/import-bundle`, { method: 'POST', body: fd })
  },

  undo: (projectId: string) => postJson<ProjectGraph>(`${BASE}/projects/${encodeURIComponent(projectId)}/undo`, {}),
  redo: (projectId: string) => postJson<ProjectGraph>(`${BASE}/projects/${encodeURIComponent(projectId)}/redo`, {}),

  createTrack: (projectId: string, body: CreateTrackRequest) =>
    postJson<Track>(`${BASE}/projects/${encodeURIComponent(projectId)}/tracks`, body),
  updateTrack: (projectId: string, trackId: string, body: UpdateTrackRequest) =>
    patchJson<Track>(
      `${BASE}/projects/${encodeURIComponent(projectId)}/tracks/${encodeURIComponent(trackId)}`,
      body,
    ),

  uploadMedia: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return reqJson<MediaAsset>(`${BASE}/media/upload`, { method: 'POST', body: fd })
  },
  createClip: (projectId: string, body: CreateClipRequest) =>
    postJson<Clip>(`${BASE}/projects/${encodeURIComponent(projectId)}/clips`, body),
  updateClip: (projectId: string, clipId: string, body: UpdateClipRequest) =>
    patchJson<Clip>(
      `${BASE}/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(clipId)}`,
      body,
    ),
  deleteClip: (projectId: string, clipId: string) =>
    reqJson<{ ok: boolean }>(
      `${BASE}/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(clipId)}`,
      { method: 'DELETE' },
    ),
  switchActiveTake: (projectId: string, clipId: string, takeId: string) =>
    postJson<Clip>(
      `${BASE}/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(clipId)}/active-take`,
      { take_id: takeId },
    ),

  getLineage: (assetId: string) =>
    reqJson<AssetLineageResponse>(`${BASE}/media/${encodeURIComponent(assetId)}/lineage`),
  runGc: (dryRun: boolean) => postJson<GcReport>(`${BASE}/storage/gc`, { dry_run: dryRun }),

  scratchpadGenerate: (projectId: string, body: ScratchpadGenerateRequest) =>
    postJson<PipelineActionResponse>(
      `${BASE}/projects/${encodeURIComponent(projectId)}/scratchpad/generate`,
      body,
    ),
  runRegionAction: (projectId: string, clipId: string, body: RegionActionRequest) =>
    postJson<PipelineActionResponse>(
      `${BASE}/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(clipId)}/region-action`,
      body,
    ),
  separateStems: (projectId: string, clipId: string) =>
    postJson<PipelineActionResponse>(
      `${BASE}/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(clipId)}/separate-stems`,
      {},
    ),
  runMixdown: (projectId: string, body: MixdownRequest) =>
    postJson<PipelineActionResponse>(`${BASE}/projects/${encodeURIComponent(projectId)}/mixdown`, body),
  listPipelines: (projectId: string) =>
    reqJson<PipelineRun[]>(`${BASE}/projects/${encodeURIComponent(projectId)}/pipelines`),

  getAudit: (projectId: string) =>
    reqJson<ProjectAuditResponse>(`${BASE}/projects/${encodeURIComponent(projectId)}/audit`),
  listProposals: (projectId: string) =>
    reqJson<ProducerProposal[]>(`${BASE}/projects/${encodeURIComponent(projectId)}/proposals`),
  propose: (projectId: string, body: ProposeRequest) =>
    postJson<ProducerProposal>(`${BASE}/projects/${encodeURIComponent(projectId)}/agent/propose`, body),
  applyProposal: (projectId: string, proposalId: string, body: ApplyProposalRequest) =>
    postJson<ProjectGraph>(
      `${BASE}/projects/${encodeURIComponent(projectId)}/agent/proposals/${encodeURIComponent(proposalId)}/apply`,
      body,
    ),
  dismissProposal: (projectId: string, proposalId: string) =>
    postJson<ProducerProposal>(
      `${BASE}/projects/${encodeURIComponent(projectId)}/agent/proposals/${encodeURIComponent(proposalId)}/dismiss`,
      {},
    ),

  getSchedulerStatus: () => reqJson<SchedulerStatus>(`${BASE}/engines/status`),
  loadEngine: (engineId: string) =>
    postJson<SchedulerStatus>(`${BASE}/engines/${encodeURIComponent(engineId)}/load`, {}),
  evictEngine: (engineId: string) =>
    postJson<SchedulerStatus>(`${BASE}/engines/${encodeURIComponent(engineId)}/evict`, {}),
  installEngine: (engineId: string) =>
    postJson<SchedulerStatus>(`${BASE}/engines/${encodeURIComponent(engineId)}/install`, {}),
  cancelInstall: (engineId: string) =>
    postJson<SchedulerStatus>(`${BASE}/engines/${encodeURIComponent(engineId)}/cancel-install`, {}),
  deleteEngineWeights: (engineId: string) =>
    reqJson<SchedulerStatus>(`${BASE}/engines/${encodeURIComponent(engineId)}/weights`, { method: 'DELETE' }),

  getCloudSettings: () => reqJson<CloudSettingsStatus>(`${BASE}/settings/cloud`),
  updateCloudSettings: (body: UpdateCloudSettingsRequest) =>
    postJson<CloudSettingsStatus>(`${BASE}/settings/cloud`, body),
}

export function subscribeProjectEvents(
  projectId: string,
  lastSeq: number,
  onEvent: (ev: StudioEvent) => void,
): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return () => {}
  const url = `${BASE}/projects/${encodeURIComponent(projectId)}/events?last_seq=${Math.max(0, lastSeq)}`
  const es = new EventSource(url)
  const types = [
    'project.updated',
    'project.created',
    'pipeline.updated',
    'proposal.created',
    'proposal.applied',
    'proposal.dismissed',
    'mixdown.completed',
  ]
  const handler = (evt: MessageEvent) => {
    try {
      const parsed = JSON.parse(evt.data) as StudioEvent
      if (parsed && typeof parsed.event_type === 'string') onEvent(parsed)
    } catch {
      // ignore keepalive
    }
  }
  for (const name of types) es.addEventListener(name, handler as EventListener)
  return () => {
    for (const name of types) es.removeEventListener(name, handler as EventListener)
    es.close()
  }
}
