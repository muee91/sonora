"""Single-source Pydantic v2 contracts for Sonora REST API, SSE events, and TS codegen."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field

TrackRole = Literal["music", "vocal", "voice", "sfx", "adr", "backing", "master"]
RegionActionKind = Literal[
    "repaint",
    "lyric_fix",
    "voice_convert",
    "adr_patch",
    "sfx_bed",
    "isolate",
    "loudness_master",
    "variation",
]
CapabilityId = Literal[
    "music.generate",
    "music.repaint",
    "music.extend",
    "music.separate",
    "music.lyric_fix",
    "voice.tts",
    "voice.clone",
    "voice.convert",
    "sfx.generate",
    "adr.align",
    "adr.patch",
    "audio.isolate",
    "audio.master",
    "llm.chat",
]
DiffOpKind = Literal[
    "add_track",
    "add_clip",
    "update_track_mix",
    "switch_take",
    "run_region_action",
    "run_scratchpad_generate",
    "separate_stems",
]
FindingSeverity = Literal["info", "warn", "error"]
ProposalStatus = Literal["open", "applied", "dismissed"]
PipelineStatus = Literal["pending", "running", "completed", "failed"]
HardwareTier = Literal["lite", "balanced", "pro"]


class SilenceRange(BaseModel):
    start_s: float
    end_s: float


class AcousticFinding(BaseModel):
    code: str
    severity: FindingSeverity
    message: str
    start_s: Optional[float] = None
    end_s: Optional[float] = None
    suggested_action: Optional[RegionActionKind] = None
    track_id: Optional[str] = None
    clip_id: Optional[str] = None


class AcousticReport(BaseModel):
    duration_s: float
    sample_rate: int
    channels: int
    peak_dbfs: float
    rms_dbfs: float
    estimated_lufs: float
    clipping_samples: int
    dc_offset: float
    crest_factor_db: float
    low_energy_ratio: float
    mid_energy_ratio: float
    high_energy_ratio: float
    stereo_balance: float
    silence_ranges: List[SilenceRange] = Field(default_factory=list)
    score: int = Field(ge=0, le=100)
    findings: List[AcousticFinding] = Field(default_factory=list)


class MediaAsset(BaseModel):
    asset_id: str
    filename: str
    mime_type: str = "audio/wav"
    duration_s: float
    sample_rate: int
    channels: int
    size_bytes: int
    peak_dbfs: float
    estimated_lufs: float
    peaks: List[float] = Field(default_factory=list)
    audit: Optional[AcousticReport] = None
    created_at: float


class LineageEdge(BaseModel):
    id: str
    project_id: str
    parent_asset_id: Optional[str] = None
    child_asset_id: str
    operation: str
    engine_id: str
    params: Dict[str, Any] = Field(default_factory=dict)
    region_start_s: Optional[float] = None
    region_end_s: Optional[float] = None
    created_at: float


class AssetLineageResponse(BaseModel):
    asset_id: str
    ancestors: List[LineageEdge] = Field(default_factory=list)
    descendants: List[LineageEdge] = Field(default_factory=list)


class Take(BaseModel):
    id: str
    clip_id: str
    project_id: str
    asset_id: str
    label: str
    engine_id: str
    prompt: str = ""
    params: Dict[str, Any] = Field(default_factory=dict)
    lufs: Optional[float] = None
    peak_dbfs: Optional[float] = None
    audit: Optional[AcousticReport] = None
    peaks: List[float] = Field(default_factory=list)
    duration_s: Optional[float] = None
    created_at: float


class Clip(BaseModel):
    id: str
    project_id: str
    track_id: str
    name: str
    start_s: float
    duration_s: float
    active_take_id: Optional[str] = None
    notes: str = ""
    takes: List[Take] = Field(default_factory=list)
    created_at: float
    updated_at: float


class Track(BaseModel):
    id: str
    project_id: str
    name: str
    role: TrackRole
    color: str
    order_index: int
    gain_db: float = 0.0
    pan: float = 0.0
    muted: bool = False
    solo: bool = False
    clips: List[Clip] = Field(default_factory=list)
    created_at: float


class UndoRedoState(BaseModel):
    can_undo: bool = False
    can_redo: bool = False
    undo_count: int = 0
    redo_count: int = 0
    next_undo_label: Optional[str] = None
    next_redo_label: Optional[str] = None


class ProjectSummary(BaseModel):
    id: str
    name: str
    description: str = ""
    bpm: float = 120.0
    sample_rate: int = 44100
    target_lufs: float = -14.0
    track_count: int = 0
    clip_count: int = 0
    duration_s: float = 0.0
    created_at: float
    updated_at: float


class ProjectGraph(BaseModel):
    id: str
    name: str
    description: str = ""
    bpm: float = 120.0
    sample_rate: int = 44100
    target_lufs: float = -14.0
    tracks: List[Track] = Field(default_factory=list)
    lineage: List[LineageEdge] = Field(default_factory=list)
    undo_redo: UndoRedoState = Field(default_factory=UndoRedoState)
    latest_seq: int = 0
    duration_s: float = 0.0
    created_at: float
    updated_at: float


class CreateProjectRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    bpm: float = Field(default=120.0, ge=30.0, le=300.0)
    sample_rate: int = Field(default=44100, ge=8000, le=96000)
    target_lufs: float = Field(default=-14.0, ge=-30.0, le=-5.0)


class UpdateProjectRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=2000)
    bpm: Optional[float] = Field(default=None, ge=30.0, le=300.0)
    target_lufs: Optional[float] = Field(default=None, ge=-30.0, le=-5.0)


class CreateTrackRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    role: TrackRole = "music"
    color: Optional[str] = Field(default=None, max_length=32)
    gain_db: float = Field(default=0.0, ge=-36.0, le=18.0)
    pan: float = Field(default=0.0, ge=-1.0, le=1.0)


class UpdateTrackRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    gain_db: Optional[float] = Field(default=None, ge=-36.0, le=18.0)
    pan: Optional[float] = Field(default=None, ge=-1.0, le=1.0)
    muted: Optional[bool] = None
    solo: Optional[bool] = None
    order_index: Optional[int] = Field(default=None, ge=0, le=500)


class CreateClipRequest(BaseModel):
    track_id: str
    asset_id: str
    name: str = Field(min_length=1, max_length=200)
    start_s: float = Field(default=0.0, ge=0.0, le=7200.0)
    label: str = Field(default="Take 1", max_length=80)
    engine_id: str = Field(default="upload", max_length=80)
    prompt: str = Field(default="", max_length=4000)
    notes: str = Field(default="", max_length=2000)


class UpdateClipRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    start_s: Optional[float] = Field(default=None, ge=0.0, le=7200.0)
    track_id: Optional[str] = None
    notes: Optional[str] = Field(default=None, max_length=2000)


class SwitchTakeRequest(BaseModel):
    take_id: str


class ScratchpadGenerateRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=4000)
    lyrics: str = Field(default="", max_length=8000)
    role: TrackRole = "music"
    duration_s: float = Field(default=8.0, ge=1.0, le=120.0)
    seed: Optional[int] = Field(default=None, ge=0, le=2_147_483_647)
    preferred_engine: Optional[str] = None
    track_id: Optional[str] = None
    clip_name: Optional[str] = Field(default=None, max_length=200)
    start_s: float = Field(default=0.0, ge=0.0, le=7200.0)
    instructions: str = Field(default="", max_length=1000)
    ref_asset_id: Optional[str] = None
    instrumental: Optional[bool] = None
    bpm: Optional[float] = Field(default=None, ge=40.0, le=240.0)
    track_type: str = Field(default="sfx", max_length=32)


class RegionActionRequest(BaseModel):
    action: RegionActionKind
    start_s: float = Field(ge=0.0, le=7200.0)
    end_s: float = Field(gt=0.0, le=7200.0)
    prompt: str = Field(default="", max_length=2000)
    preferred_engine: Optional[str] = None
    params: Dict[str, Any] = Field(default_factory=dict)


class MixdownRequest(BaseModel):
    target_lufs: Optional[float] = Field(default=None, ge=-30.0, le=-5.0)
    name: str = Field(default="Master Mixdown", max_length=200)
    add_as_track: bool = False


class GcRequest(BaseModel):
    dry_run: bool = True


class GcReport(BaseModel):
    scanned: int
    referenced: int
    orphan_count: int
    reclaimed_bytes: int
    orphan_ids: List[str] = Field(default_factory=list)
    dry_run: bool


class InstallProgress(BaseModel):
    state: str = "idle"
    stage: str = ""
    percent: float = 0.0
    downloaded_mb: float = 0.0
    total_mb: float = 0.0
    speed_mbps: float = 0.0
    message: str = ""
    error: str = ""


class HardwareProfile(BaseModel):
    os_name: str
    arch: str
    is_apple_silicon: bool
    total_ram_gb: float
    gpu_hint: str
    recommended_tier: HardwareTier
    recommended_budget_mb: int
    recommendation_label: str


class EngineManifest(BaseModel):
    engine_id: str
    display_name: str
    description: str
    capabilities: List[CapabilityId]
    memory_mb: int
    cold_start_s: float
    platforms: List[str]
    is_cloud: bool = False
    is_builtin: bool = False
    installable: bool = False
    license_note: str = ""
    installed: bool = False
    loaded: bool = False
    install_progress: Optional[InstallProgress] = None


class EngineSlotState(BaseModel):
    engine_id: str
    display_name: str
    memory_mb: int
    active_leases: int
    last_used_at: float
    capabilities: List[CapabilityId]


class SchedulerStatus(BaseModel):
    hardware: HardwareProfile
    budget_mb: int
    used_mb: int
    free_mb: int
    loaded_slots: List[EngineSlotState] = Field(default_factory=list)
    engines: List[EngineManifest] = Field(default_factory=list)


class PipelineNodeStatus(BaseModel):
    id: str
    label: str
    deps: List[str] = Field(default_factory=list)
    status: PipelineStatus = "pending"
    duration_ms: Optional[int] = None
    detail: str = ""


class PipelineRun(BaseModel):
    id: str
    project_id: str
    name: str
    status: PipelineStatus
    nodes: List[PipelineNodeStatus] = Field(default_factory=list)
    result: Dict[str, Any] = Field(default_factory=dict)
    error: Optional[str] = None
    created_at: float
    updated_at: float


class DiffOp(BaseModel):
    id: str
    kind: DiffOpKind
    title: str
    reason: str
    track_id: Optional[str] = None
    clip_id: Optional[str] = None
    region_start_s: Optional[float] = None
    region_end_s: Optional[float] = None
    payload: Dict[str, Any] = Field(default_factory=dict)


class ProducerProposal(BaseModel):
    id: str
    project_id: str
    prompt: str
    summary: str
    audit_score: int = 100
    findings: List[AcousticFinding] = Field(default_factory=list)
    ops: List[DiffOp] = Field(default_factory=list)
    status: ProposalStatus = "open"
    planner_engine: str = "deterministic_ear"
    created_at: float
    applied_at: Optional[float] = None


class ProposeRequest(BaseModel):
    prompt: str = Field(default="", max_length=2000)


class ApplyProposalRequest(BaseModel):
    selected_op_ids: List[str] = Field(default_factory=list)


class ProjectAuditResponse(BaseModel):
    project_id: str
    overall_score: int
    clip_reports: Dict[str, AcousticReport] = Field(default_factory=dict)
    findings: List[AcousticFinding] = Field(default_factory=list)


class LegacyImportRequest(BaseModel):
    state_path: Optional[str] = None
    name: str = Field(default="Legacy Studio Import", max_length=200)


class LegacyImportResponse(BaseModel):
    project: ProjectGraph
    imported_assets: int
    skipped_assets: int


class PipelineActionResponse(BaseModel):
    project: ProjectGraph
    pipeline: PipelineRun
    clip_id: Optional[str] = None
    take_id: Optional[str] = None
    asset_id: Optional[str] = None
    engine_id: Optional[str] = None
    stem_clip_ids: List[str] = Field(default_factory=list)
    stem_asset_ids: Dict[str, str] = Field(default_factory=dict)


class CloudSettingsStatus(BaseModel):
    has_openai_compat_key: bool = False
    openai_compat_base_url: str = ""
    openai_compat_model: str = ""
    has_gemini_key: bool = False
    models_dir: str = ""
    export_dir: str = ""


class UpdateCloudSettingsRequest(BaseModel):
    openai_compat_api_key: Optional[str] = Field(default=None, max_length=400)
    openai_compat_base_url: Optional[str] = Field(default=None, max_length=400)
    openai_compat_model: Optional[str] = Field(default=None, max_length=200)
    gemini_api_key: Optional[str] = Field(default=None, max_length=400)


class StudioEvent(BaseModel):
    seq: int
    project_id: str
    event_type: str
    payload: Dict[str, Any] = Field(default_factory=dict)
    created_at: float
