"""Topological DAG pipeline runner with persisted step progress and SSE notifications."""

from __future__ import annotations

import shutil
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from sonora.contracts.schemas import (
    MixdownRequest,
    PipelineActionResponse,
    PipelineNodeStatus,
    PipelineRun,
    RegionActionRequest,
    ScratchpadGenerateRequest,
)
from sonora.engines.dispatcher import CapabilityDispatcher
from sonora.engines.scheduler import UnifiedEngineScheduler
from sonora.events.bus import StudioEventBus
from sonora.media.cas import ContentAddressedMediaStore
from sonora.media.dsp import analyze_audio, mixdown_tracks
from sonora.projects.store import ProjectStore


def _new_run_id() -> str:
    return f"run_{uuid.uuid4().hex[:12]}"


@dataclass
class DagNode:
    id: str
    label: str
    deps: List[str] = field(default_factory=list)
    fn: Optional[Callable[[Dict[str, Any]], str]] = None


class DagPipelineRunner:
    """Executes audio workflows as persisted topological DAG runs."""

    def __init__(
        self,
        store: ProjectStore,
        cas: ContentAddressedMediaStore,
        scheduler: UnifiedEngineScheduler,
        dispatcher: CapabilityDispatcher,
        event_bus: StudioEventBus,
    ):
        self.store = store
        self.cas = cas
        self.scheduler = scheduler
        self.dispatcher = dispatcher
        self.event_bus = event_bus

    def _execute_dag(self, project_id: str, name: str, nodes: List[DagNode]) -> tuple[PipelineRun, Dict[str, Any]]:
        now = time.time()
        run = PipelineRun(
            id=_new_run_id(), project_id=project_id, name=name, status="running",
            nodes=[PipelineNodeStatus(id=n.id, label=n.label, deps=list(n.deps), status="pending") for n in nodes],
            result={}, created_at=now, updated_at=now,
        )
        self.store.save_pipeline_run(run)
        self.event_bus.publish(project_id, "pipeline.updated", {"run_id": run.id, "status": run.status, "name": name})

        status_by_id = {n.id: n for n in run.nodes}
        completed: set[str] = set()
        ctx: Dict[str, Any] = {}

        while len(completed) < len(nodes):
            ready = [n for n in nodes if n.id not in completed and all(d in completed for d in n.deps)]
            if not ready:
                run.status = "failed"
                run.error = "Cyclic or unsatisfied DAG dependency."
                run.updated_at = time.time()
                self.store.save_pipeline_run(run)
                self.event_bus.publish(project_id, "pipeline.updated", {"run_id": run.id, "status": "failed"})
                raise RuntimeError(run.error)

            for node in ready:
                st = status_by_id[node.id]
                st.status = "running"
                run.updated_at = time.time()
                self.store.save_pipeline_run(run)
                self.event_bus.publish(project_id, "pipeline.updated", {"run_id": run.id, "node_id": node.id, "status": "running"})
                t0 = time.monotonic()
                try:
                    detail = node.fn(ctx) if node.fn is not None else ""
                    st.status = "completed"
                    st.detail = str(detail or "")
                    st.duration_ms = int((time.monotonic() - t0) * 1000)
                    completed.add(node.id)
                except Exception as exc:
                    st.status = "failed"
                    st.detail = str(exc)[:300]
                    st.duration_ms = int((time.monotonic() - t0) * 1000)
                    run.status = "failed"
                    run.error = str(exc)[:500]
                    run.updated_at = time.time()
                    self.store.save_pipeline_run(run)
                    self.event_bus.publish(project_id, "pipeline.updated", {"run_id": run.id, "node_id": node.id, "status": "failed", "error": run.error})
                    raise
                run.updated_at = time.time()
                self.store.save_pipeline_run(run)

        run.status = "completed"
        run.result = {k: v for k, v in ctx.items() if isinstance(v, (str, int, float, bool)) or v is None}
        run.updated_at = time.time()
        self.store.save_pipeline_run(run)
        self.event_bus.publish(project_id, "pipeline.updated", {"run_id": run.id, "status": "completed"})
        return run, ctx

    def run_scratchpad_pipeline(self, project_id: str, req: ScratchpadGenerateRequest, *, record_undo: bool = True) -> PipelineActionResponse:
        project = self.store.get_project_graph(project_id)
        tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_gen_"))
        raw_wav, norm_wav = tmp_dir / "raw.wav", tmp_dir / "norm.wav"
        target_lufs = -12.0 if req.role == "music" else (-18.0 if req.role == "sfx" else project.target_lufs)

        ref_audio_path: Optional[Path] = self.cas.resolve_blob_path(req.ref_asset_id) if req.ref_asset_id else None

        try:
            def _resolve(ctx: Dict[str, Any]) -> str:
                cap = "sfx.generate" if req.role == "sfx" else ("voice.tts" if req.role in ("vocal", "voice", "adr") else "music.generate")
                eid = self.dispatcher.resolve_engine(cap, preferred_engine=req.preferred_engine)  # type: ignore[arg-type]
                ctx["engine_id"] = eid
                return f"选中引擎：{eid}"

            def _gen(ctx: Dict[str, Any]) -> str:
                eid = self.dispatcher.generate_audio(
                    prompt=req.prompt,
                    lyrics=req.lyrics,
                    role=req.role,
                    duration_s=req.duration_s,
                    seed=req.seed,
                    dst_path=raw_wav,
                    preferred_engine=ctx.get("engine_id"),
                    instructions=req.instructions,
                    ref_audio_path=ref_audio_path,
                    instrumental=req.instrumental,
                    bpm=req.bpm,
                    track_type=req.track_type,
                )
                ctx["engine_id"] = eid
                return f"生成 {req.duration_s:.1f}s ({eid})"

            def _master(_ctx: Dict[str, Any]) -> str:
                self.dispatcher.master_loudness(raw_wav, norm_wav, target_lufs=target_lufs, guard_tail=(req.role == "music"))
                return f"4x 软限幅规整至 {target_lufs:.1f} LUFS"

            def _audit(ctx: Dict[str, Any]) -> str:
                rep = analyze_audio(norm_wav, target_lufs=target_lufs)
                ctx["audit_score"] = rep.score
                return f"听觉评分 {rep.score}/100 ({rep.estimated_lufs:.1f} LUFS)"

            def _commit(ctx: Dict[str, Any]) -> str:
                asset = self.store.upsert_media_asset(self.cas.ingest_file(norm_wav, filename=f"{req.role}_idea.wav", target_lufs=target_lufs))
                track_id = req.track_id or self.store.ensure_track_for_role(project_id, req.role).id
                title = (req.clip_name or req.prompt.strip().splitlines()[0][:28] or f"{req.role.title()} Idea").strip()
                take_params: Dict[str, Any] = {"duration_s": req.duration_s, "seed": req.seed, "role": req.role}
                if req.instructions:
                    take_params["instructions"] = req.instructions
                if req.ref_asset_id:
                    take_params["ref_asset_id"] = req.ref_asset_id
                if req.instrumental is not None:
                    take_params["instrumental"] = req.instrumental
                if req.bpm is not None:
                    take_params["bpm"] = req.bpm
                if req.track_type:
                    take_params["track_type"] = req.track_type
                clip, take = self.store.create_clip_with_take(
                    project_id, track_id, asset, title, start_s=req.start_s, label="Take 1",
                    engine_id=str(ctx.get("engine_id") or "studio_dsp"), prompt=req.prompt,
                    params=take_params,
                    operation="scratchpad_generate", record_undo=record_undo,
                )
                ctx.update({"clip_id": clip.id, "take_id": take.id, "asset_id": asset.asset_id})
                return f"入库 CAS {asset.asset_id[:8]}"

            run, ctx = self._execute_dag(project_id, f"灵感生成 · {req.role}", [
                DagNode("resolve", "调度引擎", [], _resolve),
                DagNode("generate", "合成音频", ["resolve"], _gen),
                DagNode("master", "母带规整", ["generate"], _master),
                DagNode("audit", "听觉质检", ["master"], _audit),
                DagNode("commit", "入库与血缘", ["audit"], _commit),
            ])
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

        return PipelineActionResponse(
            project=self.store.get_project_graph(project_id), pipeline=run,
            clip_id=ctx.get("clip_id"), take_id=ctx.get("take_id"),
            asset_id=ctx.get("asset_id"), engine_id=ctx.get("engine_id"),
        )

    def run_region_action_pipeline(self, project_id: str, clip_id: str, req: RegionActionRequest, *, record_undo: bool = True) -> PipelineActionResponse:
        project = self.store.get_project_graph(project_id)
        clip = self.store.get_clip(project_id, clip_id)
        active = next((t for t in clip.takes if t.id == clip.active_take_id), clip.takes[-1] if clip.takes else None)
        if active is None:
            raise ValueError(f"Clip {clip_id} has no takes.")
        if req.end_s <= req.start_s:
            raise ValueError("Region end_s must be greater than start_s.")

        src_blob = self.cas.resolve_blob_path(active.asset_id)
        raw_ref_id = str((req.params or {}).get("ref_asset_id") or "").strip()
        ref_audio_path: Optional[Path] = self.cas.resolve_blob_path(raw_ref_id) if raw_ref_id else None
        tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_reg_"))
        spliced_wav, norm_wav = tmp_dir / "spliced.wav", tmp_dir / "norm.wav"
        raw_lufs = (req.params or {}).get("target_lufs")
        try:
            target_lufs = max(-30.0, min(-5.0, float(raw_lufs))) if raw_lufs is not None else project.target_lufs
        except (TypeError, ValueError):
            target_lufs = project.target_lufs
        labels = {
            "repaint": "重绘编曲", "lyric_fix": "改词重唱", "voice_convert": "换声线",
            "adr_patch": "ADR 补字", "sfx_bed": "音效铺底", "isolate": "人声隔离",
            "loudness_master": "响度规整", "variation": "生成变体",
        }
        label_zh = labels.get(req.action, req.action)

        try:
            def _load(ctx: Dict[str, Any]) -> str:
                ctx["parent_asset_id"] = active.asset_id
                return f"源 Take：{active.label}"

            def _proc(ctx: Dict[str, Any]) -> str:
                eid = self.dispatcher.process_region(
                    src_path=src_blob, start_s=req.start_s, end_s=req.end_s, action=req.action,
                    params=req.params, dst_path=spliced_wav, target_lufs=target_lufs,
                    preferred_engine=req.preferred_engine, prompt=req.prompt, ref_audio_path=ref_audio_path,
                )
                ctx["engine_id"] = eid
                return f"{req.start_s:.2f}s–{req.end_s:.2f}s · {label_zh}"

            def _master(_ctx: Dict[str, Any]) -> str:
                self.dispatcher.master_loudness(spliced_wav, norm_wav, target_lufs=target_lufs)
                return f"4x 软限幅规整 ({target_lufs:.1f} LUFS)"

            def _audit(ctx: Dict[str, Any]) -> str:
                rep = analyze_audio(norm_wav, target_lufs=target_lufs)
                ctx["audit_score"] = rep.score
                return f"听觉评分 {rep.score}/100"

            def _commit(ctx: Dict[str, Any]) -> str:
                asset = self.store.upsert_media_asset(self.cas.ingest_file(norm_wav, filename=f"{clip.name}_{req.action}.wav", target_lufs=target_lufs))
                take = self.store.add_take_to_clip(
                    project_id, clip_id, asset, label=f"Take {len(clip.takes) + 1} · {label_zh}",
                    engine_id=str(ctx.get("engine_id") or "studio_dsp"), prompt=req.prompt or label_zh,
                    params={**req.params, "action": req.action, "start_s": req.start_s, "end_s": req.end_s},
                    parent_asset_id=active.asset_id, operation=req.action,
                    region_start_s=req.start_s, region_end_s=req.end_s, activate=True, record_undo=record_undo,
                )
                ctx.update({"clip_id": clip.id, "take_id": take.id, "asset_id": asset.asset_id})
                return f"新分支 {take.label}"

            run, ctx = self._execute_dag(project_id, f"选区动作 · {label_zh}", [
                DagNode("load", "读取当前 Take", [], _load),
                DagNode("process", f"选区处理 ({label_zh})", ["load"], _proc),
                DagNode("master", "响度匹配母带", ["process"], _master),
                DagNode("audit", "听觉质检", ["master"], _audit),
                DagNode("commit", "写入 Take 与血缘", ["audit"], _commit),
            ])
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

        return PipelineActionResponse(
            project=self.store.get_project_graph(project_id), pipeline=run,
            clip_id=ctx.get("clip_id"), take_id=ctx.get("take_id"),
            asset_id=ctx.get("asset_id"), engine_id=ctx.get("engine_id"),
        )

    def run_separate_stems_pipeline(self, project_id: str, clip_id: str, *, record_undo: bool = True) -> PipelineActionResponse:
        """Split a clip into aligned Vocal + Backing stem tracks under ONE atomic undo step."""
        clip = self.store.get_clip(project_id, clip_id)
        active = next((t for t in clip.takes if t.id == clip.active_take_id), clip.takes[-1] if clip.takes else None)
        if active is None:
            raise ValueError(f"Clip {clip_id} has no takes to separate.")
        src_blob = self.cas.resolve_blob_path(active.asset_id)
        tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_stems_"))
        vocal_wav, backing_wav = tmp_dir / "vocal.wav", tmp_dir / "backing.wav"
        before_snap = self.store.capture_project_snapshot(project_id) if record_undo else None

        try:
            def _split(ctx: Dict[str, Any]) -> str:
                eid = self.dispatcher.separate_stems(src_path=src_blob, vocal_dst=vocal_wav, backing_dst=backing_wav)
                ctx["engine_id"] = eid
                return f"分轨引擎：{eid}"

            def _commit(ctx: Dict[str, Any]) -> str:
                v_asset = self.store.upsert_media_asset(self.cas.ingest_file(vocal_wav, filename=f"{clip.name}_vocal.wav", target_lufs=-14.0))
                b_asset = self.store.upsert_media_asset(self.cas.ingest_file(backing_wav, filename=f"{clip.name}_backing.wav", target_lufs=-14.0))
                v_tr = self.store.add_track(project_id, f"{clip.name} · 人声轨", "vocal", record_undo=False)
                b_tr = self.store.add_track(project_id, f"{clip.name} · 伴奏轨", "backing", record_undo=False)
                v_cl, v_tk = self.store.create_clip_with_take(
                    project_id, v_tr.id, v_asset, f"{clip.name} (Vocal)", start_s=clip.start_s,
                    label="Stem · Vocal", engine_id=str(ctx.get("engine_id") or "studio_dsp"),
                    parent_asset_id=active.asset_id, operation="separate_stems",
                    params={"source_clip_id": clip.id, "stem_kind": "vocal"}, record_undo=False,
                )
                b_cl, _b_tk = self.store.create_clip_with_take(
                    project_id, b_tr.id, b_asset, f"{clip.name} (Backing)", start_s=clip.start_s,
                    label="Stem · Backing", engine_id=str(ctx.get("engine_id") or "studio_dsp"),
                    parent_asset_id=active.asset_id, operation="separate_stems",
                    params={"source_clip_id": clip.id, "stem_kind": "backing"}, record_undo=False,
                )
                if before_snap is not None:
                    self.store.commit_snapshot_checkpoint(project_id, f"分轨拆轨：{clip.name}", before_snap)
                ctx.update({
                    "clip_id": v_cl.id,
                    "take_id": v_tk.id,
                    "asset_id": v_asset.asset_id,
                    "vocal_clip_id": v_cl.id,
                    "backing_clip_id": b_cl.id,
                    "vocal_asset_id": v_asset.asset_id,
                    "backing_asset_id": b_asset.asset_id,
                })
                return "已生成人声轨与伴奏轨"

            run, ctx = self._execute_dag(project_id, f"分轨拆轨 · {clip.name}", [
                DagNode("split", "分离人声与伴奏", [], _split),
                DagNode("commit", "写入多轨与血缘", ["split"], _commit),
            ])
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

        stem_clip_ids = [cid for cid in (ctx.get("vocal_clip_id"), ctx.get("backing_clip_id")) if cid]
        stem_asset_ids: Dict[str, str] = {}
        if ctx.get("vocal_asset_id"):
            stem_asset_ids["vocal"] = str(ctx["vocal_asset_id"])
        if ctx.get("backing_asset_id"):
            stem_asset_ids["backing"] = str(ctx["backing_asset_id"])

        return PipelineActionResponse(
            project=self.store.get_project_graph(project_id), pipeline=run,
            clip_id=ctx.get("clip_id"), take_id=ctx.get("take_id"),
            asset_id=ctx.get("asset_id"), engine_id=ctx.get("engine_id"),
            stem_clip_ids=stem_clip_ids, stem_asset_ids=stem_asset_ids,
        )

    def run_mixdown_pipeline(self, project_id: str, req: MixdownRequest) -> PipelineActionResponse:
        project = self.store.get_project_graph(project_id)
        target_lufs = float(req.target_lufs if req.target_lufs is not None else -9.5)
        tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_mix_"))
        out_wav = tmp_dir / "mixdown.wav"
        parent_ids: List[str] = []

        try:
            def _collect(ctx: Dict[str, Any]) -> str:
                specs = []
                cnt = 0
                for tr in project.tracks:
                    t_clips = []
                    for cl in tr.clips:
                        active = next((t for t in cl.takes if t.id == cl.active_take_id), cl.takes[-1] if cl.takes else None)
                        if active and self.cas.has_blob(active.asset_id):
                            t_clips.append({"path": self.cas.resolve_blob_path(active.asset_id), "start_s": cl.start_s})
                            parent_ids.append(active.asset_id)
                            cnt += 1
                    specs.append({"gain_db": tr.gain_db, "pan": tr.pan, "muted": tr.muted, "solo": tr.solo, "clips": t_clips})
                ctx["specs"] = specs
                return f"收集 {cnt} 个活动片段"

            def _render(ctx: Dict[str, Any]) -> str:
                dur = mixdown_tracks(ctx["specs"], out_wav, sample_rate=project.sample_rate, target_lufs=target_lufs)
                ctx["duration_s"] = dur
                return f"混缩 {dur:.2f}s ({target_lufs:.1f} LUFS)"

            def _audit(ctx: Dict[str, Any]) -> str:
                rep = analyze_audio(out_wav, target_lufs=target_lufs)
                ctx["audit_score"] = rep.score
                return f"母带评分 {rep.score}/100 ({rep.estimated_lufs:.1f} LUFS)"

            def _commit(ctx: Dict[str, Any]) -> str:
                asset = self.store.upsert_media_asset(self.cas.ingest_file(out_wav, filename=f"{req.name}.wav", target_lufs=target_lufs))
                ctx.update({"asset_id": asset.asset_id, "engine_id": "studio_dsp"})
                self.store.add_lineage_edge(project_id, parent_ids[0] if parent_ids else None, asset.asset_id, "mixdown", "studio_dsp", params={"target_lufs": target_lufs, "sources": parent_ids[:16]})
                if req.add_as_track:
                    before = self.store.capture_project_snapshot(project_id)
                    tr = self.store.add_track(project_id, req.name, "master", record_undo=False)
                    cl, tk = self.store.create_clip_with_take(project_id, tr.id, asset, req.name, start_s=0.0, label="Master", engine_id="studio_dsp", operation="mixdown", record_undo=False)
                    self.store.commit_snapshot_checkpoint(project_id, f"混缩母带：{req.name}", before)
                    ctx.update({"clip_id": cl.id, "take_id": tk.id})
                self.event_bus.publish(project_id, "mixdown.completed", {"asset_id": asset.asset_id, "lufs": asset.estimated_lufs})
                return f"母带入库 {asset.asset_id[:8]}"

            run, ctx = self._execute_dag(project_id, "多轨混缩母带", [
                DagNode("collect", "收集多轨片段", [], _collect),
                DagNode("render", "混缩与 4x 过采样母带", ["collect"], _render),
                DagNode("audit", "母带听觉质检", ["render"], _audit),
                DagNode("commit", "写入母带血缘", ["audit"], _commit),
            ])
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

        return PipelineActionResponse(
            project=self.store.get_project_graph(project_id), pipeline=run,
            clip_id=ctx.get("clip_id"), take_id=ctx.get("take_id"),
            asset_id=ctx.get("asset_id"), engine_id="studio_dsp",
        )
