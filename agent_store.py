"""Persistent state for Sonora's dedicated Producer Agent.

SQLite is used because every Agent run is a small transactional state machine:
sessions keep long-lived context, runs checkpoint after every step, events power
SSE/replay, tool_calls power the trace view, and memory/projects survive app restarts.
"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
from contextlib import contextmanager
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional


TERMINAL_RUN_STATUSES = {"completed", "failed", "cancelled"}
ACTIVE_RUN_STATUSES = {"queued", "running", "waiting_approval"}


def _now() -> float:
    return time.time()


def _safe_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, allow_nan=False, default=str)


def _loads(raw: Any, fallback: Any) -> Any:
    if raw is None or raw == "":
        return fallback
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return fallback


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex}"


def _text_tokens(text: str) -> List[str]:
    raw = (text or "").lower()
    words = re.findall(r"[a-z0-9_+-]{2,}|[\u4e00-\u9fff]", raw)
    chinese = re.findall(r"[\u4e00-\u9fff]+", raw)
    for chunk in chinese:
        if len(chunk) >= 2:
            words.extend(chunk[i : i + 2] for i in range(len(chunk) - 1))
    return list(dict.fromkeys(words))


class AgentStore:
    """Thread-safe SQLite store scoped to one Sonora data directory."""

    def __init__(self, root: str | Path, db_path: Optional[str | Path] = None):
        self.root = Path(root)
        if db_path is not None:
            self.db_path = Path(db_path)
        else:
            self.db_path = self.root / "agent" / "agent.db"
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        # One WAL connection per thread: SSE polls (150ms) and cancel checks (20ms) must not
        # pay connect + 3 PRAGMAs on every call. sqlite3 connections are thread-affine, so
        # each worker thread lazily opens its own and reuses it for the store's lifetime.
        self._local = threading.local()
        self._all_conns: Dict[int, tuple[threading.Thread, sqlite3.Connection]] = {}
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        # check_same_thread=False only so a dead thread's pooled connection can be closed
        # from another thread; live connections are still used by their owner thread only.
        conn = sqlite3.connect(str(self.db_path), timeout=30.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA busy_timeout=30000")
        return conn

    def _thread_conn(self) -> sqlite3.Connection:
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = self._connect()
            self._local.conn = conn
            self._local.depth = 0
            me = threading.current_thread()
            with self._lock:
                # Agent runs use short-lived worker threads: reap connections whose owner
                # thread has exited so long sessions never leak file descriptors.
                for tid, (owner, old) in list(self._all_conns.items()):
                    if not owner.is_alive():
                        self._all_conns.pop(tid, None)
                        try:
                            old.close()
                        except Exception:
                            pass
                self._all_conns[id(me)] = (me, conn)
        return conn

    @contextmanager
    def _conn(self, *, immediate: bool = False):
        """Yield the thread-local connection inside one transaction.

        Nested ``_conn`` blocks on the same thread join the outermost transaction, so a
        read-modify-write helper can call ``get_run``/``get_session`` without committing
        half-way. ``immediate=True`` takes the SQLite write lock up-front (BEGIN IMMEDIATE)
        so another process cannot interleave an UPDATE between our SELECT and UPDATE.
        """
        conn = self._thread_conn()
        depth = int(getattr(self._local, "depth", 0) or 0)
        if depth == 0 and immediate and not conn.in_transaction:
            conn.execute("BEGIN IMMEDIATE")
        self._local.depth = depth + 1
        try:
            yield conn
        except BaseException:
            self._local.depth = depth
            if depth == 0 and conn.in_transaction:
                conn.rollback()
            raise
        else:
            self._local.depth = depth
            if depth == 0 and conn.in_transaction:
                conn.commit()

    def close(self) -> None:
        """Close every pooled connection (tests / shutdown). Safe to call repeatedly."""
        with self._lock:
            conns, self._all_conns = [c for _, c in self._all_conns.values()], {}
        for conn in conns:
            try:
                conn.close()
            except Exception:
                pass
        self._local = threading.local()

    def _init_schema(self) -> None:
        with self._lock, self._conn() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL DEFAULT '',
                    context_json TEXT NOT NULL DEFAULT '{}',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS runs (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    command TEXT NOT NULL,
                    status TEXT NOT NULL,
                    auto_approve INTEGER NOT NULL DEFAULT 1,
                    cancel_requested INTEGER NOT NULL DEFAULT 0,
                    state_json TEXT NOT NULL DEFAULT '{}',
                    result_json TEXT,
                    error TEXT NOT NULL DEFAULT '',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL,
                    finished_at REAL
                );
                CREATE INDEX IF NOT EXISTS idx_runs_session ON runs(session_id, created_at DESC);
                CREATE TABLE IF NOT EXISTS events (
                    run_id TEXT NOT NULL,
                    seq INTEGER NOT NULL,
                    type TEXT NOT NULL,
                    payload_json TEXT NOT NULL DEFAULT '{}',
                    created_at REAL NOT NULL,
                    PRIMARY KEY (run_id, seq)
                );
                CREATE TABLE IF NOT EXISTS tool_calls (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    run_id TEXT NOT NULL,
                    step INTEGER NOT NULL,
                    attempt INTEGER NOT NULL DEFAULT 1,
                    tool TEXT NOT NULL,
                    arguments_json TEXT NOT NULL DEFAULT '{}',
                    result_json TEXT NOT NULL DEFAULT '{}',
                    ok INTEGER NOT NULL DEFAULT 0,
                    error TEXT NOT NULL DEFAULT '',
                    duration_ms INTEGER NOT NULL DEFAULT 0,
                    created_at REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_tool_calls_run ON tool_calls(run_id, step, id);
                CREATE TABLE IF NOT EXISTS memory_items (
                    id TEXT PRIMARY KEY,
                    kind TEXT NOT NULL,
                    key TEXT NOT NULL,
                    value_json TEXT NOT NULL,
                    weight REAL NOT NULL DEFAULT 1.0,
                    source TEXT NOT NULL DEFAULT 'user',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL,
                    UNIQUE(kind, key)
                );
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL DEFAULT '',
                    latest_version INTEGER NOT NULL DEFAULT 0,
                    state_json TEXT NOT NULL DEFAULT '{}',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS project_versions (
                    project_id TEXT NOT NULL,
                    version INTEGER NOT NULL,
                    state_json TEXT NOT NULL DEFAULT '{}',
                    provenance_json TEXT NOT NULL DEFAULT '{}',
                    created_at REAL NOT NULL,
                    PRIMARY KEY (project_id, version)
                );
                """
            )

    # ------------------------------------------------------------------ sessions
    def create_session(
        self,
        title: str = "",
        context: Optional[Dict[str, Any]] = None,
        session_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        sid = session_id or _new_id("sess")
        now = _now()
        context = context if isinstance(context, dict) else {}
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO sessions(id, title, context_json, created_at, updated_at) VALUES(?,?,?,?,?)",
                (sid, str(title or "")[:200], _safe_json(context), now, now),
            )
        return self.get_session(sid) or {}

    def get_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
        if row is None:
            return None
        return {
            "id": row["id"],
            "title": row["title"],
            "context": _loads(row["context_json"], {}),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_sessions(self, limit: int = 50) -> List[Dict[str, Any]]:
        limit = max(1, min(int(limit or 50), 200))
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                "SELECT id,title,created_at,updated_at FROM sessions ORDER BY updated_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [dict(row) for row in rows]

    def update_session(
        self,
        session_id: str,
        *,
        title: Optional[str] = None,
        context: Optional[Dict[str, Any]] = None,
        merge_context: bool = True,
    ) -> Optional[Dict[str, Any]]:
        with self._lock, self._conn(immediate=True) as conn:
            current = self.get_session(session_id)
            if current is None:
                return None
            next_context = current["context"] if merge_context else {}
            if isinstance(context, dict):
                if merge_context:
                    next_context = {**next_context, **context}
                else:
                    next_context = dict(context)
            next_title = current["title"] if title is None else str(title)[:200]
            now = _now()
            conn.execute(
                "UPDATE sessions SET title=?, context_json=?, updated_at=? WHERE id=?",
                (next_title, _safe_json(next_context), now, session_id),
            )
        return self.get_session(session_id)

    # ---------------------------------------------------------------------- runs
    def create_run(
        self,
        session_id: str,
        command: str,
        state: Dict[str, Any],
        *,
        auto_approve: bool = True,
        run_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        rid = run_id or _new_id("run")
        now = _now()
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO runs(id, session_id, command, status, auto_approve, cancel_requested, state_json, created_at, updated_at) "
                "VALUES(?,?,?,?,?,0,?,?,?)",
                (rid, session_id, command, "queued", 1 if auto_approve else 0, _safe_json(state), now, now),
            )
        return self.get_run(rid) or {}

    def get_run(self, run_id: str) -> Optional[Dict[str, Any]]:
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
        if row is None:
            return None
        return {
            "id": row["id"],
            "session_id": row["session_id"],
            "command": row["command"],
            "status": row["status"],
            "auto_approve": bool(row["auto_approve"]),
            "cancel_requested": bool(row["cancel_requested"]),
            "state": _loads(row["state_json"], {}),
            "result": _loads(row["result_json"], None),
            "error": row["error"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "finished_at": row["finished_at"],
        }

    def list_runs(self, session_id: Optional[str] = None, limit: int = 30) -> List[Dict[str, Any]]:
        limit = max(1, min(int(limit or 30), 200))
        with self._lock, self._conn() as conn:
            if session_id:
                rows = conn.execute(
                    "SELECT id,session_id,command,status,error,created_at,updated_at,finished_at "
                    "FROM runs WHERE session_id=? ORDER BY created_at DESC LIMIT ?",
                    (session_id, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT id,session_id,command,status,error,created_at,updated_at,finished_at "
                    "FROM runs ORDER BY created_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()
        return [dict(row) for row in rows]

    def list_active_runs(self, statuses: Optional[List[str]] = None) -> List[Dict[str, Any]]:
        """Return every run in the given statuses with its full checkpointed ``state``.

        Unlike ``list_runs`` (a lightweight, LIMIT-ed listing without ``state_json``), this
        is used by startup recovery, which must preserve the checkpoint for ``/resume``.
        """
        wanted = [str(s) for s in (statuses or ["running", "queued"]) if str(s)]
        if not wanted:
            return []
        marks = ",".join("?" for _ in wanted)
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                f"SELECT id FROM runs WHERE status IN ({marks}) ORDER BY created_at ASC",
                wanted,
            ).fetchall()
            ids = [row["id"] for row in rows]
            return [run for run in (self.get_run(rid) for rid in ids) if run is not None]

    def update_run(self, run_id: str, **fields: Any) -> Optional[Dict[str, Any]]:
        allowed = {"status", "state", "result", "error", "auto_approve", "cancel_requested", "finished_at"}
        updates: List[str] = []
        params: List[Any] = []
        for key, value in fields.items():
            if key not in allowed:
                continue
            if key == "state":
                updates.append("state_json=?")
                params.append(_safe_json(value or {}))
            elif key == "result":
                updates.append("result_json=?")
                params.append(None if value is None else _safe_json(value))
            elif key in ("auto_approve", "cancel_requested"):
                updates.append(f"{key}=?")
                params.append(1 if value else 0)
            else:
                updates.append(f"{key}=?")
                params.append(value)
        if not updates:
            return self.get_run(run_id)
        updates.append("updated_at=?")
        params.append(_now())
        params.append(run_id)
        with self._lock, self._conn() as conn:
            conn.execute(f"UPDATE runs SET {', '.join(updates)} WHERE id=?", params)
        return self.get_run(run_id)

    def patch_run_state(self, run_id: str, patch: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        with self._lock, self._conn(immediate=True):
            run = self.get_run(run_id)
            if run is None:
                return None
            state = dict(run.get("state") or {})
            state.update(patch or {})
            return self.update_run(run_id, state=state)

    def request_cancel(self, run_id: str) -> Optional[Dict[str, Any]]:
        with self._lock, self._conn(immediate=True):
            run = self.get_run(run_id)
            if run is None:
                return None
            if run["status"] in TERMINAL_RUN_STATUSES:
                return run
            return self.update_run(run_id, cancel_requested=True)

    def is_cancel_requested(self, run_id: str) -> bool:
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT cancel_requested FROM runs WHERE id=?", (run_id,)).fetchone()
        return bool(row and row["cancel_requested"])

    # -------------------------------------------------------------------- events
    def append_event(self, run_id: str, event_type: str, payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        now = _now()
        payload = payload if isinstance(payload, dict) else {}
        with self._lock, self._conn() as conn:
            row = conn.execute(
                "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM events WHERE run_id=?", (run_id,)
            ).fetchone()
            seq = int(row["max_seq"] or 0) + 1
            conn.execute(
                "INSERT INTO events(run_id, seq, type, payload_json, created_at) VALUES(?,?,?,?,?)",
                (run_id, seq, event_type, _safe_json(payload), now),
            )
            # Touch the parent run so clients can sort by activity.
            conn.execute("UPDATE runs SET updated_at=? WHERE id=?", (now, run_id))
        return {"run_id": run_id, "seq": seq, "type": event_type, "payload": payload, "created_at": now}

    def list_events(
        self,
        run_id: str,
        *,
        after: int = 0,
        limit: int = 500,
    ) -> List[Dict[str, Any]]:
        after = max(0, int(after or 0))
        limit = max(1, min(int(limit or 500), 2000))
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                "SELECT seq,type,payload_json,created_at FROM events WHERE run_id=? AND seq>? ORDER BY seq ASC LIMIT ?",
                (run_id, after, limit),
            ).fetchall()
        return [
            {
                "run_id": run_id,
                "seq": row["seq"],
                "type": row["type"],
                "payload": _loads(row["payload_json"], {}),
                "created_at": row["created_at"],
            }
            for row in rows
        ]

    # ---------------------------------------------------------------- tool traces
    def record_tool_call(
        self,
        run_id: str,
        step: int,
        tool: str,
        arguments: Dict[str, Any],
        result: Dict[str, Any],
        *,
        ok: bool,
        error: str = "",
        duration_ms: int = 0,
        attempt: int = 1,
    ) -> None:
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO tool_calls(run_id, step, attempt, tool, arguments_json, result_json, ok, error, duration_ms, created_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?)",
                (
                    run_id,
                    int(step),
                    int(attempt),
                    tool,
                    _safe_json(arguments or {}),
                    _safe_json(result or {}),
                    1 if ok else 0,
                    str(error or "")[:2000],
                    int(duration_ms or 0),
                    _now(),
                ),
            )

    def list_traces(self, run_id: Optional[str] = None, limit: int = 200) -> List[Dict[str, Any]]:
        limit = max(1, min(int(limit or 200), 1000))
        with self._lock, self._conn() as conn:
            if run_id:
                rows = conn.execute(
                    "SELECT * FROM tool_calls WHERE run_id=? ORDER BY step ASC, id ASC LIMIT ?",
                    (run_id, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM tool_calls ORDER BY id DESC LIMIT ?", (limit,)
                ).fetchall()
        out = []
        for row in rows:
            item = dict(row)
            item["ok"] = bool(item["ok"])
            item["arguments"] = _loads(item.pop("arguments_json"), {})
            item["result"] = _loads(item.pop("result_json"), {})
            out.append(item)
        return out

    def stats(self) -> Dict[str, Any]:
        with self._lock, self._conn() as conn:
            status_rows = conn.execute("SELECT status, COUNT(*) AS n FROM runs GROUP BY status").fetchall()
            tool_row = conn.execute(
                "SELECT COUNT(*) AS total, COALESCE(SUM(ok),0) AS ok, COALESCE(AVG(duration_ms),0) AS avg_ms FROM tool_calls"
            ).fetchone()
            mem_n = conn.execute("SELECT COUNT(*) AS n FROM memory_items").fetchone()["n"]
            proj_n = conn.execute("SELECT COUNT(*) AS n FROM projects").fetchone()["n"]
            recent = conn.execute(
                "SELECT tool, COUNT(*) AS calls, COALESCE(SUM(ok),0) AS ok, COALESCE(AVG(duration_ms),0) AS avg_ms "
                "FROM tool_calls GROUP BY tool ORDER BY calls DESC LIMIT 20"
            ).fetchall()
        total_tools = int(tool_row["total"] or 0)
        ok_tools = int(tool_row["ok"] or 0)
        return {
            "runs_by_status": {row["status"]: int(row["n"]) for row in status_rows},
            "tool_calls": total_tools,
            "tool_ok": ok_tools,
            "tool_success_rate": round(ok_tools / total_tools, 4) if total_tools else None,
            "tool_avg_ms": round(float(tool_row["avg_ms"] or 0.0), 2),
            "memory_items": int(mem_n or 0),
            "projects": int(proj_n or 0),
            "tools": [
                {
                    "tool": row["tool"],
                    "calls": int(row["calls"]),
                    "ok": int(row["ok"]),
                    "avg_ms": round(float(row["avg_ms"] or 0.0), 2),
                }
                for row in recent
            ],
        }

    # -------------------------------------------------------------------- memory
    def upsert_memory(
        self,
        kind: str,
        key: str,
        value: Any,
        *,
        weight: float = 1.0,
        source: str = "user",
        memory_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        kind = str(kind or "preference").strip()[:64] or "preference"
        key = str(key or "").strip()[:200]
        if not key:
            raise ValueError("memory key is required")
        try:
            weight_f = float(weight)
        except (TypeError, ValueError):
            weight_f = 1.0
        weight_f = max(0.0, min(10.0, weight_f))
        now = _now()
        with self._lock, self._conn() as conn:
            existing = conn.execute(
                "SELECT id, created_at FROM memory_items WHERE kind=? AND key=?", (kind, key)
            ).fetchone()
            if existing is not None:
                mid = existing["id"]
                conn.execute(
                    "UPDATE memory_items SET value_json=?, weight=?, source=?, updated_at=? WHERE id=?",
                    (_safe_json(value), weight_f, str(source or "user")[:64], now, mid),
                )
                created_at = existing["created_at"]
            else:
                mid = memory_id or _new_id("mem")
                created_at = now
                conn.execute(
                    "INSERT INTO memory_items(id, kind, key, value_json, weight, source, created_at, updated_at) "
                    "VALUES(?,?,?,?,?,?,?,?)",
                    (mid, kind, key, _safe_json(value), weight_f, str(source or "user")[:64], created_at, now),
                )
        return {
            "id": mid,
            "kind": kind,
            "key": key,
            "value": value,
            "weight": weight_f,
            "source": str(source or "user")[:64],
            "created_at": created_at,
            "updated_at": now,
        }

    def _memory_row(self, row: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": row["id"],
            "kind": row["kind"],
            "key": row["key"],
            "value": _loads(row["value_json"], None),
            "weight": float(row["weight"]),
            "source": row["source"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_memory(self, kind: Optional[str] = None, limit: int = 200) -> List[Dict[str, Any]]:
        limit = max(1, min(int(limit or 200), 500))
        with self._lock, self._conn() as conn:
            if kind:
                rows = conn.execute(
                    "SELECT * FROM memory_items WHERE kind=? ORDER BY weight DESC, updated_at DESC LIMIT ?",
                    (kind, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM memory_items ORDER BY weight DESC, updated_at DESC LIMIT ?", (limit,)
                ).fetchall()
        return [self._memory_row(row) for row in rows]

    def delete_memory(self, memory_id: str) -> bool:
        with self._lock, self._conn() as conn:
            cur = conn.execute("DELETE FROM memory_items WHERE id=?", (memory_id,))
            return cur.rowcount > 0

    def delete_memory_by_key(self, kind: str, key: str) -> bool:
        with self._lock, self._conn() as conn:
            cur = conn.execute("DELETE FROM memory_items WHERE kind=? AND key=?", (kind, key))
            return cur.rowcount > 0

    def search_memory(self, query: str, *, kind: Optional[str] = None, limit: int = 8) -> List[Dict[str, Any]]:
        items = self.list_memory(kind=kind, limit=500)
        q = (query or "").strip().lower()
        tokens = _text_tokens(q)
        scored: List[tuple[float, Dict[str, Any]]] = []
        for item in items:
            haystack = f"{item['kind']} {item['key']} {_safe_json(item['value'])}".lower()
            score = 0.0
            if q and q in haystack:
                score += 3.0
            for token in tokens:
                if token in haystack:
                    score += 1.0 + min(1.0, len(token) / 8.0)
            if score > 0:
                score += min(1.0, item["weight"] * 0.05)
                scored.append((score, item))
        if not scored:
            # Empty query or no lexical overlap: return the most important recent memories.
            return sorted(items, key=lambda x: (x["weight"], x["updated_at"]), reverse=True)[:limit]
        scored.sort(key=lambda pair: (pair[0], pair[1]["weight"], pair[1]["updated_at"]), reverse=True)
        return [item for _, item in scored[: max(1, min(limit, 50))]]

    # ------------------------------------------------------------------ projects
    def save_project_version(
        self,
        project_id: Optional[str] = None,
        *,
        name: str = "",
        state: Optional[Dict[str, Any]] = None,
        provenance: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        pid = project_id or _new_id("proj")
        state = state if isinstance(state, dict) else {}
        provenance = provenance if isinstance(provenance, dict) else {}
        now = _now()
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
            if row is None:
                version = 1
                display_name = str(name or state.get("title") or "未命名工程")[:200]
                conn.execute(
                    "INSERT INTO projects(id, name, latest_version, state_json, created_at, updated_at) VALUES(?,?,?,?,?,?)",
                    (pid, display_name, version, _safe_json(state), now, now),
                )
            else:
                version = int(row["latest_version"] or 0) + 1
                display_name = str(name or row["name"] or state.get("title") or "未命名工程")[:200]
                conn.execute(
                    "UPDATE projects SET name=?, latest_version=?, state_json=?, updated_at=? WHERE id=?",
                    (display_name, version, _safe_json(state), now, pid),
                )
            conn.execute(
                "INSERT INTO project_versions(project_id, version, state_json, provenance_json, created_at) VALUES(?,?,?,?,?)",
                (pid, version, _safe_json(state), _safe_json(provenance), now),
            )
        return {
            "id": pid,
            "name": display_name,
            "version": version,
            "state": state,
            "provenance": provenance,
            "created_at": now,
            "updated_at": now,
        }

    def get_project_version(self, project_id: str, version: Optional[int] = None) -> Optional[Dict[str, Any]]:
        with self._lock, self._conn() as conn:
            proj = conn.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            if proj is None:
                return None
            if version is None:
                version = int(proj["latest_version"] or 0)
            row = conn.execute(
                "SELECT * FROM project_versions WHERE project_id=? AND version=?", (project_id, int(version))
            ).fetchone()
        if row is None:
            return None
        return {
            "id": proj["id"],
            "name": proj["name"],
            "version": row["version"],
            "latest_version": proj["latest_version"],
            "state": _loads(row["state_json"], {}),
            "provenance": _loads(row["provenance_json"], {}),
            "created_at": row["created_at"],
            "updated_at": proj["updated_at"],
        }

    def list_projects(self, limit: int = 100) -> List[Dict[str, Any]]:
        limit = max(1, min(int(limit or 100), 300))
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                "SELECT id,name,latest_version,created_at,updated_at FROM projects ORDER BY updated_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [dict(row) for row in rows]

    def list_project_versions(self, project_id: str) -> List[Dict[str, Any]]:
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                "SELECT version, provenance_json, created_at FROM project_versions WHERE project_id=? ORDER BY version DESC",
                (project_id,),
            ).fetchall()
        return [
            {
                "version": row["version"],
                "provenance": _loads(row["provenance_json"], {}),
                "created_at": row["created_at"],
            }
            for row in rows
        ]

    def restore_project_version(
        self,
        project_id: str,
        version: int,
        *,
        name: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        old = self.get_project_version(project_id, version)
        if old is None:
            return None
        return self.save_project_version(
            project_id,
            name=name or old["name"],
            state=old["state"],
            provenance={"restored_from": int(version), "reason": "agent_restore"},
        )

    def project_stats(self, project_id: str) -> Dict[str, Any]:
        with self._lock, self._conn() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS versions, COALESCE(MAX(version),0) AS latest FROM project_versions WHERE project_id=?",
                (project_id,),
            ).fetchone()
        return {"versions": int(row["versions"] or 0), "latest_version": int(row["latest"] or 0)}