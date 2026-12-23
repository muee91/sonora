"""Clean FastAPI router for Sonora (/api/*) including Tauri shell health/task probes."""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import tempfile
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any, AsyncIterator, Dict, List, Optional

from fastapi import APIRouter, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from starlette.background import BackgroundTask

from sonora.agent.auditor import audit_project
from sonora.agent.producer import apply_proposal, propose_timeline_diff
from sonora.config import APP_VERSION, GITHUB_REPO, save_dotenv_keys, validate_external_llm_url
from sonora.contracts.schemas import (
    ApplyProposalRequest,
    AssetLineageResponse,
    Clip,
    CloudSettingsStatus,
    CreateClipRequest,
    CreateProjectRequest,
    CreateTrackRequest,
    GcReport,
    GcRequest,
    LegacyImportRequest,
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
    SwitchTakeRequest,
    Track,
    UpdateClipRequest,
    UpdateCloudSettingsRequest,
    UpdateProjectRequest,
    UpdateTrackRequest,
)
from sonora.engines.scheduler import ResourceBusyError
from sonora.projects.bundle import (
    export_project_bundle,
    import_legacy_studio_state,
    import_project_bundle,
    seed_demo_project,
)

if TYPE_CHECKING:
    from sonora.api.runtime import SonoraAppRuntime

MAX_MEDIA_UPLOAD_BYTES = 300 * 1024 * 1024
MAX_BUNDLE_UPLOAD_BYTES = 1024 * 1024 * 1024


async def _read_upload_bounded(upload: UploadFile, max_bytes: int) -> bytes:
    chunks: List[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(status_code=413, detail="上传文件超过大小限制。")
        chunks.append(chunk)
    return b"".join(chunks)


def _format_sse(event_id: int, event_name: str, data: Dict[str, Any]) -> str:
    return f"id: {event_id}\nevent: {event_name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def build_api_router(rt: "SonoraAppRuntime") -> APIRouter:
    router = APIRouter(prefix="/api", tags=["sonora"])
    store = rt.store
    cas = rt.cas
    bus = rt.event_bus
    scheduler = rt.scheduler
    dispatcher = rt.dispatcher
    pipeline = rt.pipeline

    def _raise_http(exc: Exception) -> None:
        if isinstance(exc, (KeyError, FileNotFoundError)):
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        if isinstance(exc, ResourceBusyError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        raise exc

    # ---------------------------------------------- health & Tauri shell probes
    @router.get("/health")
    def health() -> Dict[str, Any]:
        st = scheduler.get_status()
        channels, subs = bus.subscriber_counts()
        launcher_raw = os.environ.get("SONORA_LAUNCHER_PID", "").strip()
        return {
            "ok": True,
            "version": APP_VERSION,
            "github_repo": GITHUB_REPO,
            "pid": os.getpid(),
            "launcher_pid": int(launcher_raw) if launcher_raw.isdigit() else 0,
            "breeze_ready": scheduler.is_installed("breeze_tts_2"),
            "sfx_ready": scheduler.is_installed("stable_audio_3"),
            "budget_mb": st.budget_mb,
            "used_mb": st.used_mb,
            "sse_channels": channels,
            "sse_subscribers": subs,
            "ts": time.time(),
        }

    @router.get("/local/inference/status")
    def local_inference_status() -> Dict[str, Any]:
        if rt.engines is not None:
            return rt.engines.inference_status()
        return {
            "flash": {"running": False, "busy": False, "rssMiB": 0.0},
            "addons": {"running": False, "busy": False, "rssMiB": 0.0, "task": {"active": False}},
            "breeze": {"running": False, "busy": False, "rssMiB": 0.0},
            "sfx": {"running": False, "busy": False, "rssMiB": 0.0},
        }

    @router.get("/local/addons/task-status")
    def local_addons_task_status() -> Dict[str, Any]:
        if rt.engines is not None:
            return rt.engines.addons.get_task_status()
        return {"active": False}

    # ----------------------------------------------------------------- projects
    @router.get("/projects", response_model=List[ProjectSummary])
    def list_projects() -> List[ProjectSummary]:
        return store.list_projects()

    @router.post("/projects", response_model=ProjectGraph)
    def create_project(req: CreateProjectRequest) -> ProjectGraph:
        return store.create_project(req.name, description=req.description, bpm=req.bpm, sample_rate=req.sample_rate, target_lufs=req.target_lufs)

    @router.post("/projects/demo", response_model=ProjectGraph)
    def create_demo_project() -> ProjectGraph:
        return seed_demo_project(store, cas, rt.paths.demo_dir)

    @router.post("/projects/import-legacy", response_model=LegacyImportResponse)
    def import_legacy(req: LegacyImportRequest) -> LegacyImportResponse:
        state_file = Path(req.state_path) if req.state_path else (rt.paths.runtime_dir / "studio_state.json")
        try:
            proj, imported, skipped = import_legacy_studio_state(store, cas, state_file, rt.paths.workspace_dir, name=req.name)
            return LegacyImportResponse(project=proj, imported_assets=imported, skipped_assets=skipped)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/projects/import-bundle", response_model=ProjectGraph)
    async def import_bundle(file: UploadFile = File(...)) -> ProjectGraph:
        data = await _read_upload_bounded(file, MAX_BUNDLE_UPLOAD_BYTES)
        try:
            return import_project_bundle(store, cas, data)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.get("/projects/{project_id}", response_model=ProjectGraph)
    def get_project(project_id: str) -> ProjectGraph:
        try:
            return store.get_project_graph(project_id)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.patch("/projects/{project_id}", response_model=ProjectGraph)
    def update_project(project_id: str, req: UpdateProjectRequest) -> ProjectGraph:
        try:
            return store.update_project(project_id, name=req.name, description=req.description, bpm=req.bpm, target_lufs=req.target_lufs)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.delete("/projects/{project_id}")
    def delete_project(project_id: str) -> Dict[str, Any]:
        try:
            store.delete_project(project_id)
            return {"ok": True, "project_id": project_id}
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.get("/projects/{project_id}/export")
    def export_bundle(project_id: str) -> FileResponse:
        tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_exp_"))
        try:
            out_zip = tmp_dir / f"{project_id}.sonora"
            export_project_bundle(store, cas, project_id, out_zip)
            return FileResponse(out_zip, media_type="application/zip", filename=f"{project_id}.sonora", background=BackgroundTask(shutil.rmtree, tmp_dir, True))
        except Exception as exc:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            _raise_http(exc)
            raise

    # -------------------------------------------------------- undo / redo & SSE
    @router.post("/projects/{project_id}/undo", response_model=ProjectGraph)
    def undo(project_id: str) -> ProjectGraph:
        try:
            return store.undo(project_id)[0]
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/projects/{project_id}/redo", response_model=ProjectGraph)
    def redo(project_id: str) -> ProjectGraph:
        try:
            return store.redo(project_id)[0]
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.get("/projects/{project_id}/events")
    async def stream_events(
        project_id: str,
        request: Request,
        last_seq: Optional[int] = Query(default=None),
        once: int = Query(default=0),
        max_events: int = Query(default=0, ge=0, le=500),
    ) -> StreamingResponse:
        hdr_id = (request.headers.get("last-event-id") or "").strip()
        cursor = last_seq if last_seq is not None else (int(hdr_id) if hdr_id.isdigit() else 0)
        replayed = bus.replay_since(project_id, cursor)

        async def _gen() -> AsyncIterator[str]:
            sent = 0
            for ev in replayed:
                yield _format_sse(ev.seq, ev.event_type, ev.model_dump())
                sent += 1
                if max_events and sent >= max_events:
                    return
            if once:
                if sent == 0:
                    yield _format_sse(cursor, "connected", {"project_id": project_id, "last_seq": cursor})
                return
            loop = asyncio.get_running_loop()
            with bus.subscribe_async(project_id, loop) as q:
                yield _format_sse(cursor, "connected", {"project_id": project_id, "last_seq": cursor})
                while True:
                    if await request.is_disconnected():
                        break
                    try:
                        ev = await asyncio.wait_for(q.get(), timeout=15.0)
                        yield _format_sse(ev.seq, ev.event_type, ev.model_dump())
                        sent += 1
                        if max_events and sent >= max_events:
                            break
                    except asyncio.TimeoutError:
                        yield ": keepalive\n\n"

        return StreamingResponse(_gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"})

    # ------------------------------------------------------------ tracks / clips
    @router.post("/projects/{project_id}/tracks", response_model=Track)
    def create_track(project_id: str, req: CreateTrackRequest) -> Track:
        try:
            return store.add_track(project_id, req.name, req.role, color=req.color, gain_db=req.gain_db, pan=req.pan)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.patch("/projects/{project_id}/tracks/{track_id}", response_model=Track)
    def update_track(project_id: str, track_id: str, req: UpdateTrackRequest) -> Track:
        try:
            return store.update_track(project_id, track_id, name=req.name, gain_db=req.gain_db, pan=req.pan, muted=req.muted, solo=req.solo, order_index=req.order_index)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/projects/{project_id}/clips", response_model=Clip)
    def create_clip(project_id: str, req: CreateClipRequest) -> Clip:
        try:
            asset = store.get_media_asset(req.asset_id)
            if asset is None:
                raise HTTPException(status_code=404, detail=f"Media asset not found: {req.asset_id}")
            return store.create_clip_with_take(project_id, req.track_id, asset, req.name, start_s=req.start_s, label=req.label, engine_id=req.engine_id, prompt=req.prompt, notes=req.notes)[0]
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.patch("/projects/{project_id}/clips/{clip_id}", response_model=Clip)
    def update_clip(project_id: str, clip_id: str, req: UpdateClipRequest) -> Clip:
        try:
            return store.update_clip(project_id, clip_id, name=req.name, start_s=req.start_s, track_id=req.track_id, notes=req.notes)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.delete("/projects/{project_id}/clips/{clip_id}")
    def delete_clip(project_id: str, clip_id: str) -> Dict[str, Any]:
        try:
            store.delete_clip(project_id, clip_id)
            return {"ok": True, "clip_id": clip_id}
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/projects/{project_id}/clips/{clip_id}/active-take", response_model=Clip)
    def switch_active_take(project_id: str, clip_id: str, req: SwitchTakeRequest) -> Clip:
        try:
            return store.switch_active_take(project_id, clip_id, req.take_id)
        except Exception as exc:
            _raise_http(exc)
            raise

    # ---------------------------------------------------- CAS media & lineage
    @router.post("/media/upload", response_model=MediaAsset)
    async def upload_media(file: UploadFile = File(...)) -> MediaAsset:
        raw = await _read_upload_bounded(file, MAX_MEDIA_UPLOAD_BYTES)
        try:
            return store.upsert_media_asset(cas.ingest_bytes(raw, filename=file.filename or "upload.wav"))
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.get("/media/{asset_id}/audio")
    def get_media_audio(asset_id: str) -> FileResponse:
        try:
            return FileResponse(cas.resolve_blob_path(asset_id), media_type="audio/wav", headers={"Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"})
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.get("/media/{asset_id}/download")
    def download_media_audio(asset_id: str, filename: Optional[str] = Query(default=None, max_length=180)) -> FileResponse:
        try:
            blob_path = cas.resolve_blob_path(asset_id)
            raw_name = (filename or "").strip()
            # Strip path separators, quotes, traversal dots, and control chars.
            cleaned = raw_name.replace("/", "_").replace("\\", "_").replace('"', "").replace("\x00", "")
            cleaned = "".join(ch for ch in cleaned if ch.isprintable() and ch not in ("\r", "\n"))
            cleaned = cleaned.replace("..", "_").strip(" ._")
            if not cleaned:
                safe_name = f"sonora_{asset_id[:8]}.wav"
            elif cleaned.lower().endswith(".wav"):
                safe_name = cleaned
            else:
                safe_name = f"{cleaned}.wav"
            return FileResponse(blob_path, media_type="audio/wav", filename=safe_name, headers={"X-Content-Type-Options": "nosniff"})
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.get("/media/{asset_id}/peaks")
    def get_media_peaks(asset_id: str) -> Dict[str, Any]:
        try:
            cas.resolve_blob_path(asset_id)
            return {"asset_id": asset_id, "peaks": cas.get_peaks(asset_id)}
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.get("/media/{asset_id}/lineage", response_model=AssetLineageResponse)
    def get_lineage(asset_id: str) -> AssetLineageResponse:
        try:
            return store.get_asset_lineage(asset_id)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/storage/gc", response_model=GcReport)
    def garbage_collect(req: GcRequest) -> GcReport:
        return cas.garbage_collect(store.referenced_asset_ids(), dry_run=req.dry_run)

    # ----------------------------------------------------- DAG pipelines
    @router.post("/projects/{project_id}/scratchpad/generate", response_model=PipelineActionResponse)
    def scratchpad_generate(project_id: str, req: ScratchpadGenerateRequest) -> PipelineActionResponse:
        try:
            return pipeline.run_scratchpad_pipeline(project_id, req)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/projects/{project_id}/clips/{clip_id}/region-action", response_model=PipelineActionResponse)
    def region_action(project_id: str, clip_id: str, req: RegionActionRequest) -> PipelineActionResponse:
        try:
            return pipeline.run_region_action_pipeline(project_id, clip_id, req)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/projects/{project_id}/clips/{clip_id}/separate-stems", response_model=PipelineActionResponse)
    def separate_stems(project_id: str, clip_id: str) -> PipelineActionResponse:
        try:
            return pipeline.run_separate_stems_pipeline(project_id, clip_id)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/projects/{project_id}/mixdown", response_model=PipelineActionResponse)
    def mixdown(project_id: str, req: MixdownRequest) -> PipelineActionResponse:
        try:
            return pipeline.run_mixdown_pipeline(project_id, req)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.get("/projects/{project_id}/pipelines", response_model=List[PipelineRun])
    def list_pipelines(project_id: str) -> List[PipelineRun]:
        return store.list_pipeline_runs(project_id)

    # --------------------------------------------------- audio-in-loop producer
    @router.get("/projects/{project_id}/audit", response_model=ProjectAuditResponse)
    def get_audit(project_id: str) -> ProjectAuditResponse:
        try:
            return audit_project(store, cas, project_id)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.get("/projects/{project_id}/proposals", response_model=List[ProducerProposal])
    def list_proposals(project_id: str) -> List[ProducerProposal]:
        return store.list_proposals(project_id)

    @router.post("/projects/{project_id}/agent/propose", response_model=ProducerProposal)
    def agent_propose(project_id: str, req: ProposeRequest) -> ProducerProposal:
        try:
            return propose_timeline_diff(store, cas, bus, dispatcher, project_id, req.prompt)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/projects/{project_id}/agent/proposals/{proposal_id}/apply", response_model=ProjectGraph)
    def agent_apply(project_id: str, proposal_id: str, req: ApplyProposalRequest) -> ProjectGraph:
        try:
            return apply_proposal(store, pipeline, bus, project_id, proposal_id, req.selected_op_ids)[0]
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/projects/{project_id}/agent/proposals/{proposal_id}/dismiss", response_model=ProducerProposal)
    def agent_dismiss(project_id: str, proposal_id: str) -> ProducerProposal:
        try:
            prop = store.get_proposal(project_id, proposal_id)
            prop.status = "dismissed"
            store.save_proposal(prop)
            bus.publish(project_id, "proposal.dismissed", {"proposal_id": prop.id})
            return prop
        except Exception as exc:
            _raise_http(exc)
            raise

    # --------------------------------------- unified compute scheduler & install
    @router.get("/engines/status", response_model=SchedulerStatus)
    def scheduler_status() -> SchedulerStatus:
        return scheduler.get_status()

    @router.post("/engines/{engine_id}/load", response_model=SchedulerStatus)
    def engine_load(engine_id: str) -> SchedulerStatus:
        try:
            return scheduler.load_engine(engine_id)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/engines/{engine_id}/evict", response_model=SchedulerStatus)
    def engine_evict(engine_id: str) -> SchedulerStatus:
        try:
            return scheduler.evict_engine(engine_id)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/engines/{engine_id}/install", response_model=SchedulerStatus)
    def engine_install(engine_id: str) -> SchedulerStatus:
        try:
            return scheduler.start_install(engine_id)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.post("/engines/{engine_id}/cancel-install", response_model=SchedulerStatus)
    def engine_cancel_install(engine_id: str) -> SchedulerStatus:
        try:
            return scheduler.cancel_install(engine_id)
        except Exception as exc:
            _raise_http(exc)
            raise

    @router.delete("/engines/{engine_id}/weights", response_model=SchedulerStatus)
    def engine_delete_weights(engine_id: str) -> SchedulerStatus:
        try:
            return scheduler.delete_engine_weights(engine_id)
        except Exception as exc:
            _raise_http(exc)
            raise

    # ------------------------------------------------- cloud settings (.env 0600)
    @router.get("/settings/cloud", response_model=CloudSettingsStatus)
    def get_cloud_settings() -> CloudSettingsStatus:
        return CloudSettingsStatus(
            has_openai_compat_key=bool(os.environ.get("OPENAI_COMPAT_API_KEY", "").strip()),
            openai_compat_base_url=os.environ.get("OPENAI_COMPAT_BASE_URL", "").strip(),
            openai_compat_model=os.environ.get("OPENAI_COMPAT_MODEL", "").strip(),
            has_gemini_key=bool(os.environ.get("GEMINI_API_KEY", "").strip()),
            models_dir=str(rt.paths.models_dir),
            export_dir=str(rt.paths.export_dir),
        )

    @router.post("/settings/cloud", response_model=CloudSettingsStatus)
    def update_cloud_settings(req: UpdateCloudSettingsRequest) -> CloudSettingsStatus:
        updates: Dict[str, Optional[str]] = {}
        try:
            if req.openai_compat_base_url is not None:
                cleaned = req.openai_compat_base_url.strip()
                updates["OPENAI_COMPAT_BASE_URL"] = validate_external_llm_url(cleaned) if cleaned else None
            if req.openai_compat_api_key is not None:
                updates["OPENAI_COMPAT_API_KEY"] = req.openai_compat_api_key.strip() or None
            if req.openai_compat_model is not None:
                updates["OPENAI_COMPAT_MODEL"] = req.openai_compat_model.strip() or None
            if req.gemini_api_key is not None:
                updates["GEMINI_API_KEY"] = req.gemini_api_key.strip() or None
            save_dotenv_keys(rt.paths.env_file, updates)
        except Exception as exc:
            _raise_http(exc)
            raise
        return get_cloud_settings()

    return router
