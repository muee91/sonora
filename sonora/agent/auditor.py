"""Audio-in-the-loop Acoustic Ear inspecting every active clip and cross-track balance."""

from __future__ import annotations

from typing import Dict, List

from sonora.contracts.schemas import AcousticFinding, AcousticReport, ProjectAuditResponse
from sonora.media.cas import ContentAddressedMediaStore
from sonora.media.dsp import analyze_audio
from sonora.projects.store import ProjectStore


def audit_project(store: ProjectStore, cas: ContentAddressedMediaStore, project_id: str) -> ProjectAuditResponse:
    graph = store.get_project_graph(project_id)
    clip_reports: Dict[str, AcousticReport] = {}
    findings: List[AcousticFinding] = []
    lufs_by_role: Dict[str, List[float]] = {}
    scores: List[int] = []

    for track in graph.tracks:
        for clip in track.clips:
            active = next((t for t in clip.takes if t.id == clip.active_take_id), clip.takes[-1] if clip.takes else None)
            if active is None:
                continue
            target = -18.0 if track.role == "sfx" else (-12.0 if track.role == "music" else graph.target_lufs)
            if active.audit is not None:
                report = active.audit
            elif cas.has_blob(active.asset_id):
                report = analyze_audio(cas.resolve_blob_path(active.asset_id), target_lufs=target)
            else:
                continue
            clip_reports[clip.id] = report
            scores.append(report.score)
            lufs_by_role.setdefault(track.role, []).append(report.estimated_lufs + track.gain_db)

            for f in report.findings:
                findings.append(
                    f.model_copy(
                        update={
                            "track_id": track.id,
                            "clip_id": clip.id,
                            "message": f"[{track.name} · {clip.name}] {f.message}",
                        }
                    )
                )

    vocal_levels = lufs_by_role.get("vocal", []) + lufs_by_role.get("voice", [])
    music_levels = lufs_by_role.get("music", []) + lufs_by_role.get("backing", [])
    if vocal_levels and music_levels:
        v_avg = sum(vocal_levels) / len(vocal_levels)
        m_avg = sum(music_levels) / len(music_levels)
        if m_avg > v_avg - 1.5:
            vocal_track = next((t for t in graph.tracks if t.role in ("vocal", "voice")), None)
            findings.append(
                AcousticFinding(
                    code="vocal_masked_by_music", severity="warn",
                    message=f"伴奏有效响度（{m_avg:.1f} dB）接近或压过人声（{v_avg:.1f} dB），建议压低伴奏约 4–6 dB。",
                    track_id=vocal_track.id if vocal_track else None,
                )
            )
            scores.append(72)

    overall = int(round(sum(scores) / len(scores))) if scores else 100
    return ProjectAuditResponse(
        project_id=project_id,
        overall_score=max(0, min(100, overall)),
        clip_reports=clip_reports,
        findings=findings,
    )
