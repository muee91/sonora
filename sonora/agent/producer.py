"""Cross-domain Timeline Diff Producer Agent with atomic single-checkpoint apply."""

from __future__ import annotations

import json
import time
import uuid
from typing import Any, List, Optional

from sonora.agent.auditor import audit_project
from sonora.contracts.schemas import (
    DiffOp,
    ProducerProposal,
    ProjectGraph,
    RegionActionRequest,
    ScratchpadGenerateRequest,
)
from sonora.engines.dispatcher import CapabilityDispatcher
from sonora.events.bus import StudioEventBus
from sonora.media.cas import ContentAddressedMediaStore
from sonora.pipeline.dag import DagPipelineRunner
from sonora.projects.store import ProjectStore


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def _find_lead_clip(graph: ProjectGraph) -> tuple[Optional[str], Optional[str], float]:
    for role in ("vocal", "voice", "music", "adr", "sfx"):
        for tr in graph.tracks:
            if tr.role == role and tr.clips:
                cl = tr.clips[0]
                return tr.id, cl.id, max(0.5, cl.duration_s)
    for tr in graph.tracks:
        if tr.clips:
            cl = tr.clips[0]
            return tr.id, cl.id, max(0.5, cl.duration_s)
    return None, None, 0.0


def _deterministic_plan(graph: ProjectGraph, audit_findings: list[Any], prompt: str, audit_score: int = 100) -> tuple[str, List[DiffOp]]:
    text = (prompt or "").strip().lower()
    audit_ops: List[DiffOp] = []
    prompt_ops: List[DiffOp] = []
    lead_track_id, lead_clip_id, lead_dur = _find_lead_clip(graph)

    vocal_track = next((t for t in graph.tracks if t.role in ("vocal", "voice")), None)
    music_track = next((t for t in graph.tracks if t.role in ("music", "backing")), None)
    sfx_track = next((t for t in graph.tracks if t.role == "sfx"), None)

    for f in audit_findings:
        if f.code == "clipping" and f.clip_id:
            audit_ops.append(DiffOp(
                id=_new_id("dop"), kind="run_region_action", title="消除削波并规整响度", reason=f.message,
                track_id=f.track_id, clip_id=f.clip_id, region_start_s=0.0, region_end_s=max(0.5, f.end_s or lead_dur),
                payload={"action": "loudness_master", "prompt": "修复削波与响度"},
            ))
        elif f.code == "loudness_off_target" and f.clip_id and not any(o.clip_id == f.clip_id and o.payload.get("action") == "loudness_master" for o in audit_ops):
            audit_ops.append(DiffOp(
                id=_new_id("dop"), kind="run_region_action", title="响度规整至目标标准", reason=f.message,
                track_id=f.track_id, clip_id=f.clip_id, region_start_s=0.0, region_end_s=max(0.5, f.end_s or lead_dur),
                payload={"action": "loudness_master", "prompt": "对齐目标 LUFS"},
            ))
        elif f.code == "vocal_masked_by_music" and music_track is not None:
            new_gain = max(-24.0, round(music_track.gain_db - 4.5, 1))
            audit_ops.append(DiffOp(
                id=_new_id("dop"), kind="update_track_mix", title=f"伴奏轨道压低至 {new_gain:+.1f} dB",
                reason=f.message, track_id=music_track.id, payload={"gain_db": new_gain},
            ))

    wants_stems = any(k in text for k in ("分轨", "拆轨", "分离", "stem", "split", "separate"))
    wants_rain_sfx = any(k in text for k in ("雨", "雷", "氛围", "环境", "音效", "rain", "thunder", "ambien", "sfx", "bed"))
    wants_bright_vocal = any(k in text for k in ("人声", "提亮", "清晰", "隔离", "降噪", "vocal", "voice", "bright", "isolate", "clean"))
    wants_variation = any(k in text for k in ("变体", "重绘", "副歌", "情绪", "remix", "variation", "repaint", "warm", "温暖"))
    wants_master = any(k in text for k in ("响度", "母带", "音量", "均衡", "master", "loudness", "normalize", "balance"))
    wants_new_music = any(k in text for k in ("配乐", "和声", "铺底音乐", "bgm", "chord", "music"))

    if wants_stems and lead_clip_id:
        prompt_ops.append(DiffOp(
            id=_new_id("dop"), kind="separate_stems", title="将主片段拆分为人声轨与伴奏轨",
            reason="按需求执行非破坏式分轨，拆出独立的人声与伴奏轨道便于精调。",
            track_id=lead_track_id, clip_id=lead_clip_id, region_start_s=0.0, region_end_s=lead_dur,
        ))

    if wants_bright_vocal and lead_clip_id:
        prompt_ops.append(DiffOp(
            id=_new_id("dop"), kind="run_region_action", title="人声聚焦隔离与空气感提亮",
            reason="强化主片段人声清晰度与中高频临场感。",
            track_id=vocal_track.id if vocal_track else lead_track_id, clip_id=lead_clip_id,
            region_start_s=0.0, region_end_s=lead_dur, payload={"action": "isolate", "prompt": prompt or "人声聚焦提亮"},
        ))
        if vocal_track is not None and not any(o.kind == "update_track_mix" and o.track_id == vocal_track.id for o in prompt_ops + audit_ops):
            boost = min(6.0, round(vocal_track.gain_db + 2.0, 1))
            prompt_ops.append(DiffOp(
                id=_new_id("dop"), kind="update_track_mix", title=f"人声轨道提升至 {boost:+.1f} dB",
                reason="配合提亮处理，让人声更突出。", track_id=vocal_track.id, payload={"gain_db": boost},
            ))

    if wants_rain_sfx:
        if sfx_track is None:
            prompt_ops.append(DiffOp(
                id=_new_id("dop"), kind="add_track", title="新建环境氛围轨道",
                reason="为环境音效铺底提供独立音量与静音控制。", payload={"name": "SFX / 环境氛围", "role": "sfx", "gain_db": -10.0},
            ))
        prompt_ops.append(DiffOp(
            id=_new_id("dop"), kind="run_scratchpad_generate", title="生成 10s 远处雨声氛围铺底",
            reason="在氛围轨添加柔和立体声环境声，增强空间包裹感。",
            track_id=sfx_track.id if sfx_track else None, region_start_s=0.0, region_end_s=10.0,
            payload={"prompt": prompt or "soft distant rain ambience", "role": "sfx", "duration_s": 10.0, "clip_name": "雨声氛围 · Ambience", "start_s": 0.0},
        ))

    if wants_variation and lead_clip_id:
        s_t = round(lead_dur * 0.2, 2) if lead_dur >= 3.0 else 0.0
        e_t = round(lead_dur * 0.85, 2) if lead_dur >= 3.0 else lead_dur
        prompt_ops.append(DiffOp(
            id=_new_id("dop"), kind="run_region_action", title=f"生成 {s_t:.1f}s–{e_t:.1f}s 情绪暖色变体",
            reason="派生新 Take 分支并保留原版本，便于响度对齐 A/B 对比。",
            track_id=lead_track_id, clip_id=lead_clip_id, region_start_s=s_t, region_end_s=max(s_t + 0.5, e_t),
            payload={"action": "variation", "prompt": prompt or "情绪暖色变体"},
        ))

    if wants_master and lead_clip_id and not any(o.payload.get("action") == "loudness_master" for o in prompt_ops + audit_ops):
        prompt_ops.append(DiffOp(
            id=_new_id("dop"), kind="run_region_action", title="主片段响度与 4x 软限幅规整",
            reason="统一至目标 LUFS 并保护 -1 dBFS 峰值余量。",
            track_id=lead_track_id, clip_id=lead_clip_id, region_start_s=0.0, region_end_s=lead_dur,
            payload={"action": "loudness_master", "prompt": "响度母带规整"},
        ))

    if wants_new_music:
        prompt_ops.append(DiffOp(
            id=_new_id("dop"), kind="run_scratchpad_generate", title="生成 12s 和声铺底乐段",
            reason="在旋律轨补充温暖和弦铺底。", track_id=music_track.id if music_track else None,
            region_start_s=0.0, region_end_s=12.0,
            payload={"prompt": prompt or "warm lo-fi chord pad", "role": "music", "duration_s": 12.0, "clip_name": "AI 和声铺底", "start_s": 0.0},
        ))

    ops = (prompt_ops + audit_ops)[:5]
    if not ops:
        if lead_clip_id:
            ops.append(DiffOp(
                id=_new_id("dop"), kind="run_region_action", title="为当前主片段派生润色变体 Take",
                reason="听觉检测整体健康；建议派生温暖润色 Take 供响度对齐 A/B 试听。",
                track_id=lead_track_id, clip_id=lead_clip_id, region_start_s=0.0, region_end_s=lead_dur,
                payload={"action": "variation", "prompt": "温柔润色 A/B 对比版"},
            ))
        else:
            ops.append(DiffOp(
                id=_new_id("dop"), kind="run_scratchpad_generate", title="生成 8s 开场音乐灵感",
                reason="当前时间轴尚无片段，先生成一段和声铺底作为创作起点。",
                region_start_s=0.0, region_end_s=8.0,
                payload={"prompt": prompt or "深夜温柔钢琴与雨声", "role": "music", "duration_s": 8.0, "clip_name": "开场灵感", "start_s": 0.0},
            ))

    summary = f"已完成全轨听觉诊断（健康分 {audit_score}/100），生成 {len(ops)} 项可勾选的时间轴变更建议。"
    if prompt.strip():
        summary = f"围绕「{prompt.strip()[:40]}」并结合实测音频波形（健康分 {audit_score}/100），生成 {len(ops)} 项可勾选变更预览。"
    return summary, ops


def _parse_llm_ops(raw: dict[str, Any], graph: ProjectGraph) -> Optional[tuple[str, List[DiffOp]]]:
    raw_ops = raw.get("ops")
    if not isinstance(raw_ops, list) or not raw_ops:
        return None
    valid_tracks = {t.id for t in graph.tracks}
    valid_clips = {c.id for t in graph.tracks for c in t.clips}
    parsed: List[DiffOp] = []
    allowed_kinds = {"add_track", "update_track_mix", "run_region_action", "run_scratchpad_generate", "separate_stems"}
    for item in raw_ops[:5]:
        if not isinstance(item, dict) or item.get("kind") not in allowed_kinds:
            continue
        tid = item.get("track_id")
        cid = item.get("clip_id")
        if tid and tid not in valid_tracks:
            tid = None
        if cid and cid not in valid_clips:
            continue
        parsed.append(DiffOp(
            id=_new_id("dop"), kind=item["kind"], title=str(item.get("title") or item["kind"])[:80],
            reason=str(item.get("reason") or "制作人建议")[:240],
            track_id=tid, clip_id=cid,
            region_start_s=float(item["region_start_s"]) if item.get("region_start_s") is not None else None,
            region_end_s=float(item["region_end_s"]) if item.get("region_end_s") is not None else None,
            payload=item.get("payload") if isinstance(item.get("payload"), dict) else {},
        ))
    if not parsed:
        return None
    return str(raw.get("summary") or f"生成 {len(parsed)} 项制作人变更建议。")[:300], parsed


def propose_timeline_diff(
    store: ProjectStore,
    cas: ContentAddressedMediaStore,
    event_bus: StudioEventBus,
    dispatcher: CapabilityDispatcher,
    project_id: str,
    prompt: str,
) -> ProducerProposal:
    graph = store.get_project_graph(project_id)
    audit = audit_project(store, cas, project_id)
    planner_engine = "deterministic_ear"
    summary: Optional[str] = None
    ops: List[DiffOp] = []

    if prompt.strip():
        ctx_compact = {
            "project": graph.name, "bpm": graph.bpm, "target_lufs": graph.target_lufs, "audit_score": audit.overall_score,
            "tracks": [{"id": t.id, "name": t.name, "role": t.role, "gain_db": t.gain_db, "clips": [{"id": c.id, "name": c.name, "duration_s": c.duration_s} for c in t.clips]} for t in graph.tracks],
            "findings": [f.message for f in audit.findings[:6]],
        }
        sys_prompt = (
            "You are Sonora Producer Agent. Return JSON: {\"summary\": str, \"ops\": [{\"kind\": \"update_track_mix\"|\"run_region_action\"|\"run_scratchpad_generate\"|\"separate_stems\", "
            "\"title\": str, \"reason\": str, \"track_id\": str|null, \"clip_id\": str|null, \"region_start_s\": number|null, \"region_end_s\": number|null, \"payload\": object}]}. "
            "Only use existing track_id/clip_id from context. Reply in Chinese."
        )
        llm_res = dispatcher.call_planner_llm_json(
            prompt=f"Context: {json.dumps(ctx_compact, ensure_ascii=False)}\nUser request: {prompt.strip()}",
            system_prompt=sys_prompt,
        )
        if llm_res is not None:
            eng_name, parsed_json = llm_res
            validated = _parse_llm_ops(parsed_json, graph)
            if validated is not None:
                summary, ops = validated
                planner_engine = eng_name

    if summary is None or not ops:
        summary, ops = _deterministic_plan(graph, audit.findings, prompt, audit_score=audit.overall_score)
        planner_engine = "deterministic_ear"

    proposal = ProducerProposal(
        id=_new_id("prop"), project_id=project_id, prompt=prompt.strip(), summary=summary,
        audit_score=audit.overall_score, findings=audit.findings, ops=ops,
        status="open", planner_engine=planner_engine, created_at=time.time(),
    )
    store.save_proposal(proposal)
    event_bus.publish(project_id, "proposal.created", {"proposal_id": proposal.id, "op_count": len(ops)})
    return proposal


def apply_proposal(
    store: ProjectStore,
    pipeline: DagPipelineRunner,
    event_bus: StudioEventBus,
    project_id: str,
    proposal_id: str,
    selected_op_ids: List[str],
) -> tuple[ProjectGraph, ProducerProposal]:
    proposal = store.get_proposal(project_id, proposal_id)
    if proposal.status != "open":
        raise ValueError(f"Proposal {proposal_id} is already {proposal.status}.")
    chosen = set(selected_op_ids) if selected_op_ids else {op.id for op in proposal.ops}
    ops_to_run = [op for op in proposal.ops if op.id in chosen]
    if not ops_to_run:
        raise ValueError("No diff operations selected.")

    before_snap = store.capture_project_snapshot(project_id)
    created_sfx_track_id: Optional[str] = None

    for op in ops_to_run:
        p = dict(op.payload or {})
        if op.kind == "add_track":
            tr = store.add_track(project_id, str(p.get("name") or "New Track"), p.get("role") or "sfx", gain_db=float(p.get("gain_db", 0.0)), record_undo=False)
            if tr.role == "sfx":
                created_sfx_track_id = tr.id
        elif op.kind == "update_track_mix" and op.track_id:
            store.update_track(project_id, op.track_id, gain_db=p.get("gain_db"), pan=p.get("pan"), muted=p.get("muted"), solo=p.get("solo"), record_undo=False)
        elif op.kind == "switch_take" and op.clip_id and p.get("take_id"):
            store.switch_active_take(project_id, op.clip_id, str(p["take_id"]), record_undo=False)
        elif op.kind == "separate_stems" and op.clip_id:
            pipeline.run_separate_stems_pipeline(project_id, op.clip_id, record_undo=False)
        elif op.kind == "run_region_action" and op.clip_id:
            pipeline.run_region_action_pipeline(
                project_id, op.clip_id,
                RegionActionRequest(action=p.get("action") or "variation", start_s=float(op.region_start_s or 0.0), end_s=float(op.region_end_s or 1.0), prompt=str(p.get("prompt") or op.title)),
                record_undo=False,
            )
        elif op.kind == "run_scratchpad_generate":
            pipeline.run_scratchpad_pipeline(
                project_id,
                ScratchpadGenerateRequest(
                    prompt=str(p.get("prompt") or op.title), role=p.get("role") or "sfx",
                    duration_s=float(p.get("duration_s", 8.0)),
                    track_id=op.track_id or (created_sfx_track_id if p.get("role") == "sfx" else None),
                    clip_name=str(p.get("clip_name") or op.title)[:80], start_s=float(p.get("start_s", 0.0)),
                ),
                record_undo=False,
            )

    store.commit_snapshot_checkpoint(project_id, f"制作人建议 ({len(ops_to_run)} 项)", before_snap)
    proposal.status = "applied"
    proposal.applied_at = time.time()
    store.save_proposal(proposal)
    event_bus.publish(project_id, "proposal.applied", {"proposal_id": proposal.id, "applied_count": len(ops_to_run)})
    event_bus.publish(project_id, "project.updated", {"action": "apply_proposal", "proposal_id": proposal.id})
    return store.get_project_graph(project_id), proposal
