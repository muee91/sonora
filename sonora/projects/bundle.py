"""Portable .sonora bundle import/export, demo seeding, and legacy studio_state.json migration."""

from __future__ import annotations

import hashlib
import io
import json
import stat
import tempfile
import zipfile
from pathlib import Path
from typing import Any, Dict, Optional, Set, Tuple

from sonora.contracts.schemas import ProjectGraph
from sonora.media.cas import ContentAddressedMediaStore, is_valid_asset_id
from sonora.media.dsp import synthesize_idea_wav, transform_region_dsp
from sonora.projects.store import ProjectStore

MAX_BUNDLE_MEMBER_BYTES = 256 * 1024 * 1024
MAX_BUNDLE_TOTAL_BYTES = 1024 * 1024 * 1024
MAX_MANIFEST_BYTES = 10 * 1024 * 1024


def export_project_bundle(store: ProjectStore, cas: ContentAddressedMediaStore, project_id: str, out_zip_path: Path) -> Path:
    graph = store.get_project_graph(project_id)
    asset_ids: Set[str] = set()
    for tr in graph.tracks:
        for cl in tr.clips:
            for tk in cl.takes:
                asset_ids.add(tk.asset_id)
    for edge in graph.lineage:
        if edge.parent_asset_id:
            asset_ids.add(edge.parent_asset_id)
        asset_ids.add(edge.child_asset_id)

    assets_meta: Dict[str, Dict[str, Any]] = {}
    for aid in sorted(asset_ids):
        ma = store.get_media_asset(aid)
        if ma is not None:
            assets_meta[aid] = {"filename": ma.filename, "sha256": aid, "duration_s": ma.duration_s, "sample_rate": ma.sample_rate, "channels": ma.channels}

    manifest = {"format": "sonora-bundle-v3", "version": 1, "project": graph.model_dump(exclude={"undo_redo", "latest_seq"}), "assets": assets_meta}
    out_zip_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        for aid in sorted(assets_meta.keys()):
            if cas.has_blob(aid):
                zf.write(cas.resolve_blob_path(aid), arcname=f"blobs/{aid}.wav")
    return out_zip_path


def _validate_zip_info(info: zipfile.ZipInfo) -> None:
    name = info.filename
    if not name or name.startswith("/") or "\\" in name or "\x00" in name:
        raise ValueError(f"Unsafe archive entry path: {name!r}")
    if any(p in ("..", ".") for p in Path(name).parts):
        raise ValueError(f"Path traversal blocked in archive entry: {name!r}")
    if stat.S_ISLNK(info.external_attr >> 16):
        raise ValueError(f"Symlink entry blocked in archive: {name!r}")
    if info.file_size > MAX_BUNDLE_MEMBER_BYTES:
        raise ValueError(f"Archive entry exceeds size limit: {name!r}")


def import_project_bundle(store: ProjectStore, cas: ContentAddressedMediaStore, zip_bytes: bytes) -> ProjectGraph:
    if not zip_bytes:
        raise ValueError("Empty bundle payload.")
    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        total = 0
        for info in zf.infolist():
            _validate_zip_info(info)
            total += info.file_size
            if total > MAX_BUNDLE_TOTAL_BYTES:
                raise ValueError("Archive total uncompressed size exceeds limit.")
        if "manifest.json" not in zf.namelist():
            raise ValueError("Bundle missing manifest.json.")
        if zf.getinfo("manifest.json").file_size > MAX_MANIFEST_BYTES:
            raise ValueError("manifest.json exceeds size limit.")
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        if manifest.get("format") != "sonora-bundle-v3" or not isinstance(manifest.get("project"), dict):
            raise ValueError("Unsupported bundle format.")

        id_remap: Dict[str, str] = {}
        for expected_sha, meta in (manifest.get("assets") or {}).items():
            if not is_valid_asset_id(expected_sha):
                raise ValueError(f"Invalid asset SHA-256: {expected_sha!r}")
            arcname = f"blobs/{expected_sha}.wav"
            if arcname not in zf.namelist():
                if cas.has_blob(expected_sha):
                    id_remap[expected_sha] = expected_sha
                    continue
                raise ValueError(f"Bundle missing referenced blob: {arcname}")
            raw = zf.read(arcname)
            if hashlib.sha256(raw).hexdigest() != expected_sha:
                raise ValueError(f"SHA-256 integrity mismatch for {arcname}.")
            ingested = cas.ingest_bytes(raw, filename=str(meta.get("filename") or f"{expected_sha[:8]}.wav"), convert_to_wav=False)
            store.upsert_media_asset(ingested)
            id_remap[expected_sha] = ingested["asset_id"]

    proj_data = manifest["project"]
    graph = store.create_project(
        f"{proj_data.get('name', 'Imported Project')} (Imported)",
        description=str(proj_data.get("description") or ""),
        bpm=float(proj_data.get("bpm") or 120.0),
        sample_rate=int(proj_data.get("sample_rate") or 44100),
        target_lufs=float(proj_data.get("target_lufs") or -14.0),
        default_tracks=False,
    )
    for t in proj_data.get("tracks") or []:
        track = store.add_track(graph.id, str(t.get("name") or "Track"), t.get("role") or "music", color=t.get("color"), gain_db=float(t.get("gain_db", 0.0)), pan=float(t.get("pan", 0.0)), record_undo=False)
        for c in t.get("clips") or []:
            takes = c.get("takes") or []
            if not takes:
                continue
            first = takes[0]
            first_aid = id_remap.get(first.get("asset_id", ""))
            first_asset = store.get_media_asset(first_aid) if first_aid else None
            if first_asset is None:
                continue
            clip, created_take = store.create_clip_with_take(
                graph.id, track.id, first_asset, str(c.get("name") or "Clip"),
                start_s=float(c.get("start_s", 0.0)), label=str(first.get("label") or "Take 1"),
                engine_id=str(first.get("engine_id") or "bundle"), prompt=str(first.get("prompt") or ""),
                params=first.get("params") or {}, notes=str(c.get("notes") or ""), record_undo=False,
            )
            desired_old = c.get("active_take_id")
            active_new = created_take.id
            for tk in takes[1:]:
                aid = id_remap.get(tk.get("asset_id", ""))
                ma = store.get_media_asset(aid) if aid else None
                if ma is None:
                    continue
                added = store.add_take_to_clip(
                    graph.id, clip.id, ma, label=str(tk.get("label") or "Take"),
                    engine_id=str(tk.get("engine_id") or "bundle"), prompt=str(tk.get("prompt") or ""),
                    params=tk.get("params") or {}, parent_asset_id=first_asset.asset_id,
                    operation="bundle_take", activate=False, record_undo=False,
                )
                if tk.get("id") == desired_old:
                    active_new = added.id
            if active_new != created_take.id:
                store.switch_active_take(graph.id, clip.id, active_new, record_undo=False)
    return store.get_project_graph(graph.id)


def seed_demo_project(store: ProjectStore, cas: ContentAddressedMediaStore, demo_dir: Path) -> ProjectGraph:
    graph = store.create_project(
        "声澜 Demo · 深夜雨声电台",
        description="开箱即用的多轨示范工程：含真实配音片段、和声铺底、细雨氛围与响度对齐 Take A/B 分支。",
        bpm=92.0, sample_rate=44100, target_lufs=-14.0, default_tracks=True,
    )
    by_role = {t.role: t for t in graph.tracks}
    store.update_track(graph.id, by_role["music"].id, gain_db=-7.5, record_undo=False)
    store.update_track(graph.id, by_role["sfx"].id, gain_db=-10.0, record_undo=False)

    with tempfile.TemporaryDirectory(prefix="sonora_demo_") as td:
        tmp = Path(td)
        cand_v1 = demo_dir / "takes" / "01_part1.wav"
        cand_v2 = demo_dir / "takes" / "02_part2.wav"
        if cand_v1.is_file():
            vocal_asset = store.upsert_media_asset(cas.ingest_file(cand_v1, filename="intro_vocal.wav", target_lufs=-14.0))
        else:
            p = tmp / "intro_vocal.wav"
            synthesize_idea_wav("late night radio host intro", role="vocal", duration_s=8.0, seed=101, dst_path=p)
            vocal_asset = store.upsert_media_asset(cas.ingest_file(p, filename="intro_vocal.wav", target_lufs=-14.0))

        lead_clip, _ = store.create_clip_with_take(
            graph.id, by_role["vocal"].id, vocal_asset, "开场独白 · Intro",
            start_s=0.0, label="Take 1 · 原声",
            engine_id="demo_audio" if cand_v1.is_file() else "studio_dsp",
            prompt="深夜十一点，窗外下着细雨。", operation="demo_seed", record_undo=False,
        )

        alt_wav = tmp / "intro_vocal_warm.wav"
        dur_alt = max(1.0, vocal_asset.duration_s)
        transform_region_dsp(cas.resolve_blob_path(vocal_asset.asset_id), 0.0, dur_alt, "variation", {"seed": 77}, alt_wav, target_lufs=-14.0)
        alt_asset = store.upsert_media_asset(cas.ingest_file(alt_wav, filename="intro_vocal_take2.wav", target_lufs=-14.0))
        store.add_take_to_clip(
            graph.id, lead_clip.id, alt_asset, label="Take 2 · 温暖母带润色",
            engine_id="studio_dsp", prompt="磁带暖色 + 4x 过采样响度规整",
            parent_asset_id=vocal_asset.asset_id, operation="variation",
            region_start_s=0.0, region_end_s=round(dur_alt, 2), activate=False, record_undo=False,
        )

        if cand_v2.is_file():
            v2_asset = store.upsert_media_asset(cas.ingest_file(cand_v2, filename="bridge_vocal.wav", target_lufs=-14.0))
            store.create_clip_with_take(
                graph.id, by_role["vocal"].id, v2_asset, "衔接对白 · Bridge",
                start_s=round(vocal_asset.duration_s + 0.6, 2), label="Take 1 · 原声",
                engine_id="demo_audio", prompt="把耳机戴上，让旋律带你走一会儿。",
                operation="demo_seed", record_undo=False,
            )
            bed_dur = max(12.0, vocal_asset.duration_s + v2_asset.duration_s + 2.0)
        else:
            bed_dur = max(10.0, vocal_asset.duration_s + 2.0)

        pad_wav = tmp / "midnight_pad.wav"
        synthesize_idea_wav("warm lofi Rhodes chords midnight rain", role="music", duration_s=min(22.0, bed_dur), seed=202, dst_path=pad_wav)
        pad_asset = store.upsert_media_asset(cas.ingest_file(pad_wav, filename="midnight_chords.wav", target_lufs=-12.0))
        store.create_clip_with_take(
            graph.id, by_role["music"].id, pad_asset, "午夜和声铺底 · Rhodes Pad",
            start_s=0.0, label="Take 1 · Lo-Fi", engine_id="studio_dsp",
            prompt="warm lofi Rhodes chords Fmaj7-Em7-Dm7-Cmaj7", operation="demo_seed", record_undo=False,
        )

        rain_wav = tmp / "rain_ambience.wav"
        synthesize_idea_wav("soft distant rain window ambience", role="sfx", duration_s=min(22.0, bed_dur), seed=303, dst_path=rain_wav)
        rain_asset = store.upsert_media_asset(cas.ingest_file(rain_wav, filename="rain_ambience.wav", target_lufs=-18.0))
        store.create_clip_with_take(
            graph.id, by_role["sfx"].id, rain_asset, "窗外细雨 · Rain Bed",
            start_s=0.0, label="Take 1 · Rain", engine_id="studio_dsp",
            prompt="soft distant rain ambience", operation="demo_seed", record_undo=False,
        )

    return store.get_project_graph(graph.id)


def _safe_resolve_legacy_audio(url_or_path: str, work_dir: Path) -> Optional[Path]:
    raw = (url_or_path or "").strip()
    if not raw:
        return None
    root = work_dir.resolve()
    cand = (root / raw[len("/workspace_audio/") :].lstrip("/")).resolve() if raw.startswith("/workspace_audio/") else Path(raw).resolve()
    return cand if cand.is_relative_to(root) and cand.is_file() else None


def import_legacy_studio_state(store: ProjectStore, cas: ContentAddressedMediaStore, state_file: Path, work_dir: Path, *, name: str = "Legacy Studio Import") -> Tuple[ProjectGraph, int, int]:
    if not state_file.is_file():
        raise FileNotFoundError(f"Legacy studio_state.json not found at {state_file}")
    payload = json.loads(state_file.read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("Legacy studio_state.json root must be an object.")

    graph = store.create_project(name, description="从旧版 studio_state.json 无损迁移导入（源文件未改动）。", default_tracks=True)
    imported, skipped = 0, 0
    cursors: Dict[str, float] = {"music": 0.0, "sfx": 0.0, "vocal": 0.0}

    def _try_import(item: Dict[str, Any], role: str, default_title: str) -> None:
        nonlocal imported, skipped
        path = _safe_resolve_legacy_audio(str(item.get("audioUrl") or item.get("url") or item.get("audio_url") or ""), work_dir)
        if path is None:
            skipped += 1
            return
        try:
            asset = store.upsert_media_asset(cas.ingest_file(path, filename=path.name, target_lufs=-14.0))
            track = store.ensure_track_for_role(graph.id, role)  # type: ignore[arg-type]
            title = str(item.get("title") or item.get("name") or item.get("prompt") or default_title)[:80]
            start_s = cursors.get(role, 0.0)
            store.create_clip_with_take(
                graph.id, track.id, asset, title, start_s=round(start_s, 2), label="Legacy Take",
                engine_id="legacy_import", prompt=str(item.get("prompt") or item.get("lyrics") or "")[:1000],
                operation="legacy_import", record_undo=False,
            )
            cursors[role] = start_s + asset.duration_s + 0.5
            imported += 1
        except (OSError, ValueError):
            skipped += 1

    for song in (payload.get("songHistory") or [])[:20]:
        if isinstance(song, dict):
            _try_import(song, "music", "Imported Song")
    for sfx in (payload.get("sfxHistory") or [])[:20]:
        if isinstance(sfx, dict):
            _try_import(sfx, "sfx", "Imported SFX")
    for qt in (payload.get("quickHistory") or [])[:20]:
        if isinstance(qt, dict):
            _try_import(qt, "vocal", "Imported Voice")

    return store.get_project_graph(graph.id), imported, skipped
