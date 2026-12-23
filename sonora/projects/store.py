"""SQLite (WAL) Project Graph store with asset lineage and cross-restart undo/redo."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, Optional, Set, Tuple

from sonora.contracts.schemas import (
    AcousticReport,
    AssetLineageResponse,
    Clip,
    LineageEdge,
    MediaAsset,
    PipelineNodeStatus,
    PipelineRun,
    ProducerProposal,
    ProjectGraph,
    ProjectSummary,
    StudioEvent,
    Take,
    Track,
    TrackRole,
    UndoRedoState,
)
from sonora.events.bus import StudioEventBus
from sonora.media.cas import ContentAddressedMediaStore

ROLE_COLORS: Dict[str, str] = {
    "music": "#E59A38",
    "vocal": "#66A9D9",
    "voice": "#66A9D9",
    "sfx": "#57B88F",
    "adr": "#DC828C",
    "backing": "#A88CD9",
    "master": "#D4A46A",
}


def _now() -> float:
    return time.time()


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def _dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, allow_nan=False, default=str)


def _loads(raw: Any, fallback: Any) -> Any:
    if raw is None or raw == "":
        return fallback
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return fallback


class ProjectStore:
    """Backend single source of truth for projects, tracks, clips, takes, lineage, and undo/redo."""

    def __init__(self, db_path: Path, cas: ContentAddressedMediaStore, event_bus: StudioEventBus):
        self.db_path = Path(db_path).resolve()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.cas = cas
        self.event_bus = event_bus
        self._lock = threading.RLock()
        self._init_schema()
        self.event_bus.bind_store(self.append_event, self.replay_events)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA busy_timeout=30000")
        return conn

    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        conn = self._connect()
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._lock, self._conn() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    bpm REAL NOT NULL DEFAULT 120.0,
                    sample_rate INTEGER NOT NULL DEFAULT 44100,
                    target_lufs REAL NOT NULL DEFAULT -14.0,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS tracks (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    name TEXT NOT NULL,
                    role TEXT NOT NULL,
                    color TEXT NOT NULL,
                    order_index INTEGER NOT NULL DEFAULT 0,
                    gain_db REAL NOT NULL DEFAULT 0.0,
                    pan REAL NOT NULL DEFAULT 0.0,
                    muted INTEGER NOT NULL DEFAULT 0,
                    solo INTEGER NOT NULL DEFAULT 0,
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS media_assets (
                    asset_id TEXT PRIMARY KEY,
                    filename TEXT NOT NULL,
                    mime_type TEXT NOT NULL DEFAULT 'audio/wav',
                    duration_s REAL NOT NULL,
                    sample_rate INTEGER NOT NULL,
                    channels INTEGER NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    peak_dbfs REAL NOT NULL,
                    estimated_lufs REAL NOT NULL,
                    peaks_json TEXT NOT NULL DEFAULT '[]',
                    audit_json TEXT,
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS clips (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                    name TEXT NOT NULL,
                    start_s REAL NOT NULL DEFAULT 0.0,
                    duration_s REAL NOT NULL DEFAULT 0.0,
                    active_take_id TEXT,
                    notes TEXT NOT NULL DEFAULT '',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS takes (
                    id TEXT PRIMARY KEY,
                    clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    asset_id TEXT NOT NULL REFERENCES media_assets(asset_id),
                    label TEXT NOT NULL,
                    engine_id TEXT NOT NULL,
                    prompt TEXT NOT NULL DEFAULT '',
                    params_json TEXT NOT NULL DEFAULT '{}',
                    lufs REAL,
                    peak_dbfs REAL,
                    audit_json TEXT,
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS lineage_edges (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    parent_asset_id TEXT,
                    child_asset_id TEXT NOT NULL,
                    operation TEXT NOT NULL,
                    engine_id TEXT NOT NULL,
                    params_json TEXT NOT NULL DEFAULT '{}',
                    region_start_s REAL,
                    region_end_s REAL,
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS operations (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    seq INTEGER NOT NULL,
                    label TEXT NOT NULL,
                    before_snapshot_json TEXT NOT NULL,
                    after_snapshot_json TEXT NOT NULL,
                    applied INTEGER NOT NULL DEFAULT 1,
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS agent_proposals (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    prompt TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    audit_score INTEGER NOT NULL DEFAULT 100,
                    findings_json TEXT NOT NULL DEFAULT '[]',
                    ops_json TEXT NOT NULL DEFAULT '[]',
                    status TEXT NOT NULL DEFAULT 'open',
                    planner_engine TEXT NOT NULL DEFAULT 'deterministic_ear',
                    created_at REAL NOT NULL,
                    applied_at REAL
                );
                CREATE TABLE IF NOT EXISTS pipeline_runs (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    name TEXT NOT NULL,
                    status TEXT NOT NULL,
                    nodes_json TEXT NOT NULL DEFAULT '[]',
                    result_json TEXT NOT NULL DEFAULT '{}',
                    error TEXT,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    payload_json TEXT NOT NULL DEFAULT '{}',
                    created_at REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_tracks_project ON tracks(project_id, order_index);
                CREATE INDEX IF NOT EXISTS idx_clips_project ON clips(project_id, start_s);
                CREATE INDEX IF NOT EXISTS idx_takes_clip ON takes(clip_id, created_at);
                CREATE INDEX IF NOT EXISTS idx_lineage_project ON lineage_edges(project_id, created_at);
                CREATE INDEX IF NOT EXISTS idx_ops_project ON operations(project_id, seq);
                CREATE INDEX IF NOT EXISTS idx_events_project ON events(project_id, seq);
                """
            )

    def append_event(self, project_id: str, event_type: str, payload: Dict[str, Any]) -> StudioEvent:
        now = _now()
        with self._lock, self._conn() as conn:
            cur = conn.execute(
                "INSERT INTO events(project_id, event_type, payload_json, created_at) VALUES (?, ?, ?, ?)",
                (project_id, event_type, _dumps(payload), now),
            )
            seq = int(cur.lastrowid or 0)
        return StudioEvent(seq=seq, project_id=project_id, event_type=event_type, payload=payload, created_at=now)

    def replay_events(self, project_id: str, last_seq: int) -> List[StudioEvent]:
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                "SELECT seq, project_id, event_type, payload_json, created_at FROM events "
                "WHERE project_id = ? AND seq > ? ORDER BY seq ASC LIMIT 500",
                (project_id, max(0, int(last_seq))),
            ).fetchall()
        return [
            StudioEvent(
                seq=int(r["seq"]), project_id=str(r["project_id"]), event_type=str(r["event_type"]),
                payload=_loads(r["payload_json"], {}), created_at=float(r["created_at"]),
            )
            for r in rows
        ]

    def upsert_media_asset(self, meta: Dict[str, Any]) -> MediaAsset:
        now = float(meta.get("created_at") or _now())
        audit_raw = meta.get("audit")
        with self._lock, self._conn() as conn:
            conn.execute(
                """
                INSERT INTO media_assets(
                    asset_id, filename, mime_type, duration_s, sample_rate, channels,
                    size_bytes, peak_dbfs, estimated_lufs, peaks_json, audit_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(asset_id) DO NOTHING
                """,
                (
                    meta["asset_id"], meta.get("filename") or f"{meta['asset_id'][:8]}.wav",
                    meta.get("mime_type") or "audio/wav", float(meta.get("duration_s", 0.0)),
                    int(meta.get("sample_rate", 44100)), int(meta.get("channels", 2)),
                    int(meta.get("size_bytes", 0)), float(meta.get("peak_dbfs", -96.0)),
                    float(meta.get("estimated_lufs", -70.0)), _dumps(meta.get("peaks") or []),
                    _dumps(audit_raw) if audit_raw is not None else None, now,
                ),
            )
        asset = self.get_media_asset(meta["asset_id"])
        assert asset is not None
        return asset

    def get_media_asset(self, asset_id: str) -> Optional[MediaAsset]:
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT * FROM media_assets WHERE asset_id = ?", (asset_id,)).fetchone()
        if row is None:
            return None
        audit_dict = _loads(row["audit_json"], None)
        return MediaAsset(
            asset_id=str(row["asset_id"]), filename=str(row["filename"]), mime_type=str(row["mime_type"]),
            duration_s=float(row["duration_s"]), sample_rate=int(row["sample_rate"]), channels=int(row["channels"]),
            size_bytes=int(row["size_bytes"]), peak_dbfs=float(row["peak_dbfs"]),
            estimated_lufs=float(row["estimated_lufs"]),
            peaks=[float(x) for x in _loads(row["peaks_json"], [])],
            audit=AcousticReport(**audit_dict) if isinstance(audit_dict, dict) else None,
            created_at=float(row["created_at"]),
        )

    def referenced_asset_ids(self) -> Set[str]:
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                """
                SELECT asset_id FROM takes
                UNION SELECT child_asset_id AS asset_id FROM lineage_edges WHERE child_asset_id IS NOT NULL
                UNION SELECT parent_asset_id AS asset_id FROM lineage_edges WHERE parent_asset_id IS NOT NULL
                """
            ).fetchall()
        return {str(r["asset_id"]) for r in rows if r["asset_id"]}

    def _capture_snapshot(self, conn: sqlite3.Connection, project_id: str) -> Dict[str, Any]:
        return {
            "tracks": [dict(r) for r in conn.execute("SELECT * FROM tracks WHERE project_id = ? ORDER BY order_index, created_at", (project_id,)).fetchall()],
            "clips": [dict(r) for r in conn.execute("SELECT * FROM clips WHERE project_id = ? ORDER BY start_s, created_at", (project_id,)).fetchall()],
            "takes": [dict(r) for r in conn.execute("SELECT * FROM takes WHERE project_id = ? ORDER BY created_at", (project_id,)).fetchall()],
            "lineage": [dict(r) for r in conn.execute("SELECT * FROM lineage_edges WHERE project_id = ? ORDER BY created_at", (project_id,)).fetchall()],
        }

    def _restore_snapshot(self, conn: sqlite3.Connection, project_id: str, snap: Dict[str, Any]) -> None:
        conn.execute("DELETE FROM takes WHERE project_id = ?", (project_id,))
        conn.execute("DELETE FROM clips WHERE project_id = ?", (project_id,))
        conn.execute("DELETE FROM tracks WHERE project_id = ?", (project_id,))
        conn.execute("DELETE FROM lineage_edges WHERE project_id = ?", (project_id,))
        for t in snap.get("tracks") or []:
            conn.execute(
                "INSERT INTO tracks(id, project_id, name, role, color, order_index, gain_db, pan, muted, solo, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (t["id"], project_id, t["name"], t["role"], t["color"], int(t["order_index"]),
                 float(t["gain_db"]), float(t["pan"]), int(t["muted"]), int(t["solo"]), float(t["created_at"])),
            )
        for c in snap.get("clips") or []:
            conn.execute(
                "INSERT INTO clips(id, project_id, track_id, name, start_s, duration_s, active_take_id, notes, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (c["id"], project_id, c["track_id"], c["name"], float(c["start_s"]), float(c["duration_s"]),
                 c.get("active_take_id"), c.get("notes", ""), float(c["created_at"]), float(c["updated_at"])),
            )
        for tk in snap.get("takes") or []:
            conn.execute(
                "INSERT INTO takes(id, clip_id, project_id, asset_id, label, engine_id, prompt, params_json, lufs, peak_dbfs, audit_json, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (tk["id"], tk["clip_id"], project_id, tk["asset_id"], tk["label"], tk["engine_id"],
                 tk.get("prompt", ""), tk.get("params_json", "{}"), tk.get("lufs"), tk.get("peak_dbfs"),
                 tk.get("audit_json"), float(tk["created_at"])),
            )
        for edge in snap.get("lineage") or []:
            conn.execute(
                "INSERT INTO lineage_edges(id, project_id, parent_asset_id, child_asset_id, operation, engine_id, params_json, region_start_s, region_end_s, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (edge["id"], project_id, edge.get("parent_asset_id"), edge["child_asset_id"], edge["operation"],
                 edge["engine_id"], edge.get("params_json", "{}"), edge.get("region_start_s"), edge.get("region_end_s"),
                 float(edge["created_at"])),
            )
        conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (_now(), project_id))

    def _record_operation(self, conn: sqlite3.Connection, project_id: str, label: str, before: Dict[str, Any], after: Dict[str, Any]) -> None:
        conn.execute("DELETE FROM operations WHERE project_id = ? AND applied = 0", (project_id,))
        row = conn.execute("SELECT COALESCE(MAX(seq), 0) AS m FROM operations WHERE project_id = ?", (project_id,)).fetchone()
        next_seq = int(row["m"]) + 1 if row else 1
        conn.execute(
            "INSERT INTO operations(id, project_id, seq, label, before_snapshot_json, after_snapshot_json, applied, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
            (_new_id("op"), project_id, next_seq, label[:200], _dumps(before), _dumps(after), _now()),
        )
        conn.execute(
            "DELETE FROM operations WHERE project_id = ? AND seq <= (SELECT COALESCE(MAX(seq), 0) - 100 FROM operations WHERE project_id = ?)",
            (project_id, project_id),
        )

    def run_undoable(self, project_id: str, label: str, fn: Callable[[sqlite3.Connection], Any]) -> Any:
        with self._lock, self._conn() as conn:
            self._ensure_project_exists(conn, project_id)
            before = self._capture_snapshot(conn, project_id)
            result = fn(conn)
            after = self._capture_snapshot(conn, project_id)
            conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (_now(), project_id))
            self._record_operation(conn, project_id, label, before, after)
        return result

    def capture_project_snapshot(self, project_id: str) -> Dict[str, Any]:
        with self._lock, self._conn() as conn:
            self._ensure_project_exists(conn, project_id)
            return self._capture_snapshot(conn, project_id)

    def commit_snapshot_checkpoint(self, project_id: str, label: str, before_snapshot: Dict[str, Any]) -> None:
        with self._lock, self._conn() as conn:
            self._ensure_project_exists(conn, project_id)
            after = self._capture_snapshot(conn, project_id)
            conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (_now(), project_id))
            self._record_operation(conn, project_id, label, before_snapshot, after)

    def get_undo_redo_state(self, project_id: str) -> UndoRedoState:
        with self._lock, self._conn() as conn:
            applied = conn.execute("SELECT label FROM operations WHERE project_id = ? AND applied = 1 ORDER BY seq DESC", (project_id,)).fetchall()
            unapplied = conn.execute("SELECT label FROM operations WHERE project_id = ? AND applied = 0 ORDER BY seq ASC", (project_id,)).fetchall()
        return UndoRedoState(
            can_undo=len(applied) > 0, can_redo=len(unapplied) > 0,
            undo_count=len(applied), redo_count=len(unapplied),
            next_undo_label=str(applied[0]["label"]) if applied else None,
            next_redo_label=str(unapplied[0]["label"]) if unapplied else None,
        )

    def undo(self, project_id: str) -> Tuple[ProjectGraph, Optional[str]]:
        label: Optional[str] = None
        with self._lock, self._conn() as conn:
            self._ensure_project_exists(conn, project_id)
            row = conn.execute(
                "SELECT id, label, before_snapshot_json FROM operations WHERE project_id = ? AND applied = 1 ORDER BY seq DESC LIMIT 1",
                (project_id,),
            ).fetchone()
            if row is not None:
                self._restore_snapshot(conn, project_id, _loads(row["before_snapshot_json"], {}))
                conn.execute("UPDATE operations SET applied = 0 WHERE id = ?", (row["id"],))
                label = str(row["label"])
        graph = self.get_project_graph(project_id)
        if label:
            self.event_bus.publish(project_id, "project.updated", {"action": "undo", "label": label})
        return graph, label

    def redo(self, project_id: str) -> Tuple[ProjectGraph, Optional[str]]:
        label: Optional[str] = None
        with self._lock, self._conn() as conn:
            self._ensure_project_exists(conn, project_id)
            row = conn.execute(
                "SELECT id, label, after_snapshot_json FROM operations WHERE project_id = ? AND applied = 0 ORDER BY seq ASC LIMIT 1",
                (project_id,),
            ).fetchone()
            if row is not None:
                self._restore_snapshot(conn, project_id, _loads(row["after_snapshot_json"], {}))
                conn.execute("UPDATE operations SET applied = 1 WHERE id = ?", (row["id"],))
                label = str(row["label"])
        graph = self.get_project_graph(project_id)
        if label:
            self.event_bus.publish(project_id, "project.updated", {"action": "redo", "label": label})
        return graph, label

    def _ensure_project_exists(self, conn: sqlite3.Connection, project_id: str) -> sqlite3.Row:
        row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        if row is None:
            raise KeyError(f"Project not found: {project_id}")
        return row

    def create_project(
        self, name: str, *, description: str = "", bpm: float = 120.0,
        sample_rate: int = 44100, target_lufs: float = -14.0, default_tracks: bool = True,
    ) -> ProjectGraph:
        pid = _new_id("prj")
        now = _now()
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO projects(id, name, description, bpm, sample_rate, target_lufs, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (pid, name.strip(), description.strip(), float(bpm), int(sample_rate), float(target_lufs), now, now),
            )
            if default_tracks:
                for idx, (tname, trole) in enumerate((("Vocal / 人声", "vocal"), ("Music / 旋律", "music"), ("SFX / 氛围", "sfx"))):
                    conn.execute(
                        "INSERT INTO tracks(id, project_id, name, role, color, order_index, gain_db, pan, muted, solo, created_at) "
                        "VALUES (?, ?, ?, ?, ?, ?, 0.0, 0.0, 0, 0, ?)",
                        (_new_id("trk"), pid, tname, trole, ROLE_COLORS[trole], idx, now),
                    )
        self.event_bus.publish(pid, "project.created", {"project_id": pid, "name": name})
        return self.get_project_graph(pid)

    def list_projects(self) -> List[ProjectSummary]:
        with self._lock, self._conn() as conn:
            rows = conn.execute("SELECT * FROM projects ORDER BY updated_at DESC").fetchall()
            out: List[ProjectSummary] = []
            for r in rows:
                pid = str(r["id"])
                tc = conn.execute("SELECT COUNT(*) AS c FROM tracks WHERE project_id = ?", (pid,)).fetchone()
                cc = conn.execute("SELECT COUNT(*) AS c, COALESCE(MAX(start_s + duration_s), 0.0) AS d FROM clips WHERE project_id = ?", (pid,)).fetchone()
                out.append(ProjectSummary(
                    id=pid, name=str(r["name"]), description=str(r["description"]),
                    bpm=float(r["bpm"]), sample_rate=int(r["sample_rate"]), target_lufs=float(r["target_lufs"]),
                    track_count=int(tc["c"]) if tc else 0, clip_count=int(cc["c"]) if cc else 0,
                    duration_s=round(float(cc["d"]) if cc else 0.0, 2),
                    created_at=float(r["created_at"]), updated_at=float(r["updated_at"]),
                ))
        return out

    def update_project(self, project_id: str, *, name: Optional[str] = None, description: Optional[str] = None, bpm: Optional[float] = None, target_lufs: Optional[float] = None) -> ProjectGraph:
        with self._lock, self._conn() as conn:
            row = self._ensure_project_exists(conn, project_id)
            conn.execute(
                "UPDATE projects SET name = ?, description = ?, bpm = ?, target_lufs = ?, updated_at = ? WHERE id = ?",
                (
                    name.strip() if name is not None else row["name"],
                    description.strip() if description is not None else row["description"],
                    float(bpm) if bpm is not None else float(row["bpm"]),
                    float(target_lufs) if target_lufs is not None else float(row["target_lufs"]),
                    _now(), project_id,
                ),
            )
        self.event_bus.publish(project_id, "project.updated", {"action": "meta"})
        return self.get_project_graph(project_id)

    def delete_project(self, project_id: str) -> None:
        with self._lock, self._conn() as conn:
            if conn.execute("DELETE FROM projects WHERE id = ?", (project_id,)).rowcount == 0:
                raise KeyError(f"Project not found: {project_id}")

    def get_project_graph(self, project_id: str) -> ProjectGraph:
        with self._lock, self._conn() as conn:
            proj = self._ensure_project_exists(conn, project_id)
            track_rows = conn.execute("SELECT * FROM tracks WHERE project_id = ? ORDER BY order_index ASC, created_at ASC", (project_id,)).fetchall()
            clip_rows = conn.execute("SELECT * FROM clips WHERE project_id = ? ORDER BY start_s ASC, created_at ASC", (project_id,)).fetchall()
            take_rows = conn.execute(
                """
                SELECT t.*, m.peaks_json AS asset_peaks_json, m.duration_s AS asset_duration_s
                FROM takes t LEFT JOIN media_assets m ON m.asset_id = t.asset_id
                WHERE t.project_id = ? ORDER BY t.created_at ASC
                """,
                (project_id,),
            ).fetchall()
            edge_rows = conn.execute("SELECT * FROM lineage_edges WHERE project_id = ? ORDER BY created_at ASC", (project_id,)).fetchall()
            seq_row = conn.execute("SELECT COALESCE(MAX(seq), 0) AS m FROM events WHERE project_id = ?", (project_id,)).fetchone()

        takes_by_clip: Dict[str, List[Take]] = {}
        for tr in take_rows:
            audit_dict = _loads(tr["audit_json"], None)
            peaks = _loads(tr["asset_peaks_json"], [])
            take = Take(
                id=str(tr["id"]), clip_id=str(tr["clip_id"]), project_id=str(tr["project_id"]),
                asset_id=str(tr["asset_id"]), label=str(tr["label"]), engine_id=str(tr["engine_id"]),
                prompt=str(tr["prompt"]), params=_loads(tr["params_json"], {}),
                lufs=float(tr["lufs"]) if tr["lufs"] is not None else None,
                peak_dbfs=float(tr["peak_dbfs"]) if tr["peak_dbfs"] is not None else None,
                audit=AcousticReport(**audit_dict) if isinstance(audit_dict, dict) else None,
                peaks=[float(x) for x in peaks] if isinstance(peaks, list) else [],
                duration_s=float(tr["asset_duration_s"]) if tr["asset_duration_s"] is not None else None,
                created_at=float(tr["created_at"]),
            )
            takes_by_clip.setdefault(take.clip_id, []).append(take)

        clips_by_track: Dict[str, List[Clip]] = {}
        max_end = 0.0
        for cr in clip_rows:
            cid = str(cr["id"])
            start, dur = float(cr["start_s"]), float(cr["duration_s"])
            max_end = max(max_end, start + dur)
            clips_by_track.setdefault(str(cr["track_id"]), []).append(Clip(
                id=cid, project_id=str(cr["project_id"]), track_id=str(cr["track_id"]),
                name=str(cr["name"]), start_s=start, duration_s=dur,
                active_take_id=str(cr["active_take_id"]) if cr["active_take_id"] else None,
                notes=str(cr["notes"]), takes=takes_by_clip.get(cid, []),
                created_at=float(cr["created_at"]), updated_at=float(cr["updated_at"]),
            ))

        tracks = [
            Track(
                id=str(trk["id"]), project_id=str(trk["project_id"]), name=str(trk["name"]),
                role=str(trk["role"]), color=str(trk["color"]), order_index=int(trk["order_index"]),  # type: ignore[arg-type]
                gain_db=float(trk["gain_db"]), pan=float(trk["pan"]), muted=bool(trk["muted"]),
                solo=bool(trk["solo"]), clips=clips_by_track.get(str(trk["id"]), []),
                created_at=float(trk["created_at"]),
            )
            for trk in track_rows
        ]
        lineage = [
            LineageEdge(
                id=str(er["id"]), project_id=str(er["project_id"]),
                parent_asset_id=str(er["parent_asset_id"]) if er["parent_asset_id"] else None,
                child_asset_id=str(er["child_asset_id"]), operation=str(er["operation"]),
                engine_id=str(er["engine_id"]), params=_loads(er["params_json"], {}),
                region_start_s=float(er["region_start_s"]) if er["region_start_s"] is not None else None,
                region_end_s=float(er["region_end_s"]) if er["region_end_s"] is not None else None,
                created_at=float(er["created_at"]),
            )
            for er in edge_rows
        ]
        return ProjectGraph(
            id=str(proj["id"]), name=str(proj["name"]), description=str(proj["description"]),
            bpm=float(proj["bpm"]), sample_rate=int(proj["sample_rate"]), target_lufs=float(proj["target_lufs"]),
            tracks=tracks, lineage=lineage, undo_redo=self.get_undo_redo_state(project_id),
            latest_seq=int(seq_row["m"]) if seq_row else 0, duration_s=round(max_end, 3),
            created_at=float(proj["created_at"]), updated_at=float(proj["updated_at"]),
        )

    def add_track(self, project_id: str, name: str, role: TrackRole = "music", *, color: Optional[str] = None, gain_db: float = 0.0, pan: float = 0.0, record_undo: bool = True) -> Track:
        tid = _new_id("trk")
        now = _now()
        chosen_color = color or ROLE_COLORS.get(role, "#E59A38")

        def _op(conn: sqlite3.Connection) -> None:
            row = conn.execute("SELECT COALESCE(MAX(order_index), -1) AS m FROM tracks WHERE project_id = ?", (project_id,)).fetchone()
            conn.execute(
                "INSERT INTO tracks(id, project_id, name, role, color, order_index, gain_db, pan, muted, solo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)",
                (tid, project_id, name.strip(), role, chosen_color, (int(row["m"]) + 1) if row else 0, float(gain_db), float(pan), now),
            )

        if record_undo:
            self.run_undoable(project_id, f"添加轨道：{name}", _op)
        else:
            with self._lock, self._conn() as conn:
                self._ensure_project_exists(conn, project_id)
                _op(conn)
        self.event_bus.publish(project_id, "project.updated", {"action": "add_track", "track_id": tid})
        return next(t for t in self.get_project_graph(project_id).tracks if t.id == tid)

    def ensure_track_for_role(self, project_id: str, role: TrackRole) -> Track:
        for tr in self.get_project_graph(project_id).tracks:
            if tr.role == role:
                return tr
        labels = {"music": "Music / 旋律", "vocal": "Vocal / 人声", "voice": "Voice / 配音", "sfx": "SFX / 氛围", "adr": "ADR / 补录", "backing": "Backing / 伴奏", "master": "Master / 母带"}
        return self.add_track(project_id, labels.get(role, role.title()), role, record_undo=False)

    def update_track(self, project_id: str, track_id: str, *, name: Optional[str] = None, gain_db: Optional[float] = None, pan: Optional[float] = None, muted: Optional[bool] = None, solo: Optional[bool] = None, order_index: Optional[int] = None, record_undo: bool = True) -> Track:
        def _op(conn: sqlite3.Connection) -> None:
            row = conn.execute("SELECT * FROM tracks WHERE id = ? AND project_id = ?", (track_id, project_id)).fetchone()
            if row is None:
                raise KeyError(f"Track not found: {track_id}")
            conn.execute(
                "UPDATE tracks SET name = ?, gain_db = ?, pan = ?, muted = ?, solo = ?, order_index = ? WHERE id = ?",
                (
                    name.strip() if name is not None else row["name"],
                    float(gain_db) if gain_db is not None else float(row["gain_db"]),
                    float(pan) if pan is not None else float(row["pan"]),
                    int(bool(muted)) if muted is not None else int(row["muted"]),
                    int(bool(solo)) if solo is not None else int(row["solo"]),
                    int(order_index) if order_index is not None else int(row["order_index"]),
                    track_id,
                ),
            )

        if record_undo:
            self.run_undoable(project_id, "调整轨道混音", _op)
        else:
            with self._lock, self._conn() as conn:
                _op(conn)
        self.event_bus.publish(project_id, "project.updated", {"action": "update_track", "track_id": track_id})
        return next(t for t in self.get_project_graph(project_id).tracks if t.id == track_id)

    def create_clip_with_take(
        self, project_id: str, track_id: str, asset: MediaAsset, name: str, *,
        start_s: float = 0.0, label: str = "Take 1", engine_id: str = "upload",
        prompt: str = "", params: Optional[Dict[str, Any]] = None, notes: str = "",
        parent_asset_id: Optional[str] = None, operation: str = "create", record_undo: bool = True,
    ) -> Tuple[Clip, Take]:
        cid, tkid, now = _new_id("clp"), _new_id("tak"), _now()

        def _op(conn: sqlite3.Connection) -> None:
            if conn.execute("SELECT id FROM tracks WHERE id = ? AND project_id = ?", (track_id, project_id)).fetchone() is None:
                raise KeyError(f"Track not found: {track_id}")
            conn.execute(
                "INSERT INTO clips(id, project_id, track_id, name, start_s, duration_s, active_take_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (cid, project_id, track_id, name.strip(), float(start_s), float(asset.duration_s), tkid, notes, now, now),
            )
            conn.execute(
                "INSERT INTO takes(id, clip_id, project_id, asset_id, label, engine_id, prompt, params_json, lufs, peak_dbfs, audit_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (tkid, cid, project_id, asset.asset_id, label, engine_id, prompt, _dumps(params or {}),
                 asset.estimated_lufs, asset.peak_dbfs, _dumps(asset.audit.model_dump()) if asset.audit else None, now),
            )
            conn.execute(
                "INSERT INTO lineage_edges(id, project_id, parent_asset_id, child_asset_id, operation, engine_id, params_json, region_start_s, region_end_s, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)",
                (_new_id("lin"), project_id, parent_asset_id, asset.asset_id, operation, engine_id, _dumps(params or {}), now),
            )

        if record_undo:
            self.run_undoable(project_id, f"添加片段：{name}", _op)
        else:
            with self._lock, self._conn() as conn:
                self._ensure_project_exists(conn, project_id)
                _op(conn)
        self.event_bus.publish(project_id, "project.updated", {"action": "add_clip", "clip_id": cid, "take_id": tkid})
        clip = self.get_clip(project_id, cid)
        return clip, next(tk for tk in clip.takes if tk.id == tkid)

    def add_take_to_clip(
        self, project_id: str, clip_id: str, asset: MediaAsset, *,
        label: Optional[str] = None, engine_id: str = "studio_dsp", prompt: str = "",
        params: Optional[Dict[str, Any]] = None, parent_asset_id: Optional[str] = None,
        operation: str = "variation", region_start_s: Optional[float] = None,
        region_end_s: Optional[float] = None, activate: bool = True, record_undo: bool = True,
    ) -> Take:
        tkid, now = _new_id("tak"), _now()

        def _op(conn: sqlite3.Connection) -> None:
            if conn.execute("SELECT id FROM clips WHERE id = ? AND project_id = ?", (clip_id, project_id)).fetchone() is None:
                raise KeyError(f"Clip not found: {clip_id}")
            cnt = conn.execute("SELECT COUNT(*) AS c FROM takes WHERE clip_id = ?", (clip_id,)).fetchone()
            take_label = label or f"Take {(int(cnt['c']) if cnt else 0) + 1}"
            conn.execute(
                "INSERT INTO takes(id, clip_id, project_id, asset_id, label, engine_id, prompt, params_json, lufs, peak_dbfs, audit_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (tkid, clip_id, project_id, asset.asset_id, take_label, engine_id, prompt, _dumps(params or {}),
                 asset.estimated_lufs, asset.peak_dbfs, _dumps(asset.audit.model_dump()) if asset.audit else None, now),
            )
            if activate:
                conn.execute("UPDATE clips SET active_take_id = ?, duration_s = ?, updated_at = ? WHERE id = ?", (tkid, float(asset.duration_s), now, clip_id))
            conn.execute(
                "INSERT INTO lineage_edges(id, project_id, parent_asset_id, child_asset_id, operation, engine_id, params_json, region_start_s, region_end_s, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (_new_id("lin"), project_id, parent_asset_id, asset.asset_id, operation, engine_id, _dumps(params or {}), region_start_s, region_end_s, now),
            )

        if record_undo:
            self.run_undoable(project_id, f"新版本：{operation}", _op)
        else:
            with self._lock, self._conn() as conn:
                _op(conn)
        self.event_bus.publish(project_id, "project.updated", {"action": "add_take", "clip_id": clip_id, "take_id": tkid})
        return next(tk for tk in self.get_clip(project_id, clip_id).takes if tk.id == tkid)

    def switch_active_take(self, project_id: str, clip_id: str, take_id: str, *, record_undo: bool = True) -> Clip:
        def _op(conn: sqlite3.Connection) -> None:
            tk = conn.execute(
                "SELECT t.id, m.duration_s FROM takes t LEFT JOIN media_assets m ON m.asset_id = t.asset_id WHERE t.id = ? AND t.clip_id = ? AND t.project_id = ?",
                (take_id, clip_id, project_id),
            ).fetchone()
            if tk is None:
                raise KeyError(f"Take {take_id} not found on clip {clip_id}")
            if tk["duration_s"] is not None:
                conn.execute("UPDATE clips SET active_take_id = ?, duration_s = ?, updated_at = ? WHERE id = ?", (take_id, float(tk["duration_s"]), _now(), clip_id))
            else:
                conn.execute("UPDATE clips SET active_take_id = ?, updated_at = ? WHERE id = ?", (take_id, _now(), clip_id))

        if record_undo:
            self.run_undoable(project_id, "切换 Take 版本", _op)
        else:
            with self._lock, self._conn() as conn:
                _op(conn)
        self.event_bus.publish(project_id, "project.updated", {"action": "switch_take", "clip_id": clip_id, "take_id": take_id})
        return self.get_clip(project_id, clip_id)

    def update_clip(self, project_id: str, clip_id: str, *, name: Optional[str] = None, start_s: Optional[float] = None, track_id: Optional[str] = None, notes: Optional[str] = None) -> Clip:
        def _op(conn: sqlite3.Connection) -> None:
            cr = conn.execute("SELECT * FROM clips WHERE id = ? AND project_id = ?", (clip_id, project_id)).fetchone()
            if cr is None:
                raise KeyError(f"Clip not found: {clip_id}")
            if track_id is not None and conn.execute("SELECT id FROM tracks WHERE id = ? AND project_id = ?", (track_id, project_id)).fetchone() is None:
                raise KeyError(f"Target track not found: {track_id}")
            conn.execute(
                "UPDATE clips SET name = ?, start_s = ?, track_id = ?, notes = ?, updated_at = ? WHERE id = ?",
                (
                    name.strip() if name is not None else cr["name"],
                    float(start_s) if start_s is not None else float(cr["start_s"]),
                    track_id if track_id is not None else cr["track_id"],
                    notes if notes is not None else cr["notes"],
                    _now(), clip_id,
                ),
            )

        self.run_undoable(project_id, "移动/编辑片段", _op)
        self.event_bus.publish(project_id, "project.updated", {"action": "update_clip", "clip_id": clip_id})
        return self.get_clip(project_id, clip_id)

    def delete_clip(self, project_id: str, clip_id: str) -> None:
        def _op(conn: sqlite3.Connection) -> None:
            if conn.execute("DELETE FROM clips WHERE id = ? AND project_id = ?", (clip_id, project_id)).rowcount == 0:
                raise KeyError(f"Clip not found: {clip_id}")

        self.run_undoable(project_id, "删除片段", _op)
        self.event_bus.publish(project_id, "project.updated", {"action": "delete_clip", "clip_id": clip_id})

    def get_clip(self, project_id: str, clip_id: str) -> Clip:
        for tr in self.get_project_graph(project_id).tracks:
            for cl in tr.clips:
                if cl.id == clip_id:
                    return cl
        raise KeyError(f"Clip not found: {clip_id}")

    def get_asset_lineage(self, asset_id: str) -> AssetLineageResponse:
        with self._lock, self._conn() as conn:
            rows = conn.execute("SELECT * FROM lineage_edges ORDER BY created_at ASC").fetchall()
        edges = [
            LineageEdge(
                id=str(er["id"]), project_id=str(er["project_id"]),
                parent_asset_id=str(er["parent_asset_id"]) if er["parent_asset_id"] else None,
                child_asset_id=str(er["child_asset_id"]), operation=str(er["operation"]),
                engine_id=str(er["engine_id"]), params=_loads(er["params_json"], {}),
                region_start_s=float(er["region_start_s"]) if er["region_start_s"] is not None else None,
                region_end_s=float(er["region_end_s"]) if er["region_end_s"] is not None else None,
                created_at=float(er["created_at"]),
            )
            for er in rows
        ]
        ancestors, descendants = [], []
        seen_up, up_q = {asset_id}, [asset_id]
        while up_q:
            cur = up_q.pop(0)
            for e in edges:
                if e.child_asset_id == cur:
                    ancestors.append(e)
                    if e.parent_asset_id and e.parent_asset_id not in seen_up:
                        seen_up.add(e.parent_asset_id)
                        up_q.append(e.parent_asset_id)
        seen_dn, dn_q = {asset_id}, [asset_id]
        while dn_q:
            cur = dn_q.pop(0)
            for e in edges:
                if e.parent_asset_id == cur:
                    descendants.append(e)
                    if e.child_asset_id not in seen_dn:
                        seen_dn.add(e.child_asset_id)
                        dn_q.append(e.child_asset_id)
        return AssetLineageResponse(asset_id=asset_id, ancestors=ancestors, descendants=descendants)

    def add_lineage_edge(self, project_id: str, parent_asset_id: Optional[str], child_asset_id: str, operation: str, engine_id: str, *, params: Optional[Dict[str, Any]] = None, region_start_s: Optional[float] = None, region_end_s: Optional[float] = None) -> LineageEdge:
        eid, now = _new_id("lin"), _now()
        with self._lock, self._conn() as conn:
            self._ensure_project_exists(conn, project_id)
            conn.execute(
                "INSERT INTO lineage_edges(id, project_id, parent_asset_id, child_asset_id, operation, engine_id, params_json, region_start_s, region_end_s, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (eid, project_id, parent_asset_id, child_asset_id, operation, engine_id, _dumps(params or {}), region_start_s, region_end_s, now),
            )
        return LineageEdge(id=eid, project_id=project_id, parent_asset_id=parent_asset_id, child_asset_id=child_asset_id, operation=operation, engine_id=engine_id, params=params or {}, region_start_s=region_start_s, region_end_s=region_end_s, created_at=now)

    def save_proposal(self, proposal: ProducerProposal) -> ProducerProposal:
        with self._lock, self._conn() as conn:
            self._ensure_project_exists(conn, proposal.project_id)
            conn.execute(
                """
                INSERT INTO agent_proposals(id, project_id, prompt, summary, audit_score, findings_json, ops_json, status, planner_engine, created_at, applied_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET status=excluded.status, applied_at=excluded.applied_at, ops_json=excluded.ops_json
                """,
                (proposal.id, proposal.project_id, proposal.prompt, proposal.summary, proposal.audit_score,
                 _dumps([f.model_dump() for f in proposal.findings]), _dumps([o.model_dump() for o in proposal.ops]),
                 proposal.status, proposal.planner_engine, proposal.created_at, proposal.applied_at),
            )
        return proposal

    def get_proposal(self, project_id: str, proposal_id: str) -> ProducerProposal:
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT * FROM agent_proposals WHERE id = ? AND project_id = ?", (proposal_id, project_id)).fetchone()
        if row is None:
            raise KeyError(f"Proposal not found: {proposal_id}")
        return self._row_to_proposal(row)

    def list_proposals(self, project_id: str, limit: int = 20) -> List[ProducerProposal]:
        with self._lock, self._conn() as conn:
            rows = conn.execute("SELECT * FROM agent_proposals WHERE project_id = ? ORDER BY created_at DESC LIMIT ?", (project_id, limit)).fetchall()
        return [self._row_to_proposal(r) for r in rows]

    @staticmethod
    def _row_to_proposal(row: sqlite3.Row) -> ProducerProposal:
        return ProducerProposal(
            id=str(row["id"]), project_id=str(row["project_id"]), prompt=str(row["prompt"]),
            summary=str(row["summary"]), audit_score=int(row["audit_score"]),
            findings=_loads(row["findings_json"], []), ops=_loads(row["ops_json"], []),
            status=str(row["status"]), planner_engine=str(row["planner_engine"]),  # type: ignore[arg-type]
            created_at=float(row["created_at"]),
            applied_at=float(row["applied_at"]) if row["applied_at"] is not None else None,
        )

    def save_pipeline_run(self, run: PipelineRun) -> PipelineRun:
        with self._lock, self._conn() as conn:
            self._ensure_project_exists(conn, run.project_id)
            conn.execute(
                """
                INSERT INTO pipeline_runs(id, project_id, name, status, nodes_json, result_json, error, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET status=excluded.status, nodes_json=excluded.nodes_json, result_json=excluded.result_json, error=excluded.error, updated_at=excluded.updated_at
                """,
                (run.id, run.project_id, run.name, run.status, _dumps([n.model_dump() for n in run.nodes]),
                 _dumps(run.result), run.error, run.created_at, run.updated_at),
            )
        return run

    def list_pipeline_runs(self, project_id: str, limit: int = 20) -> List[PipelineRun]:
        with self._lock, self._conn() as conn:
            rows = conn.execute("SELECT * FROM pipeline_runs WHERE project_id = ? ORDER BY updated_at DESC LIMIT ?", (project_id, limit)).fetchall()
        return [
            PipelineRun(
                id=str(r["id"]), project_id=str(r["project_id"]), name=str(r["name"]), status=str(r["status"]),  # type: ignore[arg-type]
                nodes=[PipelineNodeStatus(**n) for n in _loads(r["nodes_json"], [])],
                result=_loads(r["result_json"], {}), error=str(r["error"]) if r["error"] is not None else None,
                created_at=float(r["created_at"]), updated_at=float(r["updated_at"]),
            )
            for r in rows
        ]
