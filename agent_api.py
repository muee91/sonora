"""FastAPI routes for Sonora's L3 Producer Agent."""

from __future__ import annotations

import asyncio
import json
import sys
import threading
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from agent_store import AgentStore, TERMINAL_RUN_STATUSES
from agent_runtime import AgentRuntime
from agent_profiles import normalize_profile, public_profiles, allowed_tools

_SHUTDOWN_EVENT = threading.Event()
_UVICORN_HOOK_INSTALLED = False


def signal_shutdown() -> None:
    """Signal all open Agent SSE streams to exit immediately during server shutdown."""
    _SHUTDOWN_EVENT.set()


def reset_shutdown() -> None:
    """Clear the process-wide SSE shutdown flag (used by tests)."""
    _SHUTDOWN_EVENT.clear()


def _install_uvicorn_shutdown_hook() -> None:
    """Observe uvicorn SIGTERM/SIGINT (`Server.handle_exit`) so SSE streams never stall exit."""
    global _UVICORN_HOOK_INSTALLED
    if _UVICORN_HOOK_INSTALLED:
        return
    _UVICORN_HOOK_INSTALLED = True
    try:
        uvicorn_server = sys.modules.get("uvicorn.server")
        if uvicorn_server is None:
            import uvicorn.server as uvicorn_server  # type: ignore
        server_cls = getattr(uvicorn_server, "Server", None)
        orig = getattr(server_cls, "handle_exit", None)
        if server_cls is not None and callable(orig) and not getattr(orig, "_sonora_sse_hook", False):
            def _wrapped_handle_exit(self, sig, frame):  # type: ignore[no-untyped-def]
                _SHUTDOWN_EVENT.set()
                return orig(self, sig, frame)

            _wrapped_handle_exit._sonora_sse_hook = True  # type: ignore[attr-defined]
            server_cls.handle_exit = _wrapped_handle_exit
    except Exception:
        pass


def _is_server_shutting_down(request: Request, runtime: AgentRuntime) -> bool:
    if _SHUTDOWN_EVENT.is_set():
        return True
    if bool(getattr(runtime, "shutting_down", False)):
        return True
    app = getattr(request, "app", None)
    app_state = getattr(app, "state", None) if app is not None else None
    if app_state is not None:
        if bool(getattr(app_state, "shutting_down", False)):
            return True
        ev = getattr(app_state, "shutdown_event", None)
        if ev is not None and callable(getattr(ev, "is_set", None)) and ev.is_set():
            return True
    return False


class AgentSessionReq(BaseModel):
    title: str = Field(default="", max_length=200)
    context: Dict[str, Any] = Field(default_factory=dict)
    session_id: Optional[str] = Field(default=None, max_length=80)


class AgentRunReq(BaseModel):
    command: str = Field(..., min_length=1, max_length=4000)
    profile: Optional[str] = Field(default="song", max_length=24)
    session_id: Optional[str] = Field(default=None, max_length=80)
    context: Dict[str, Any] = Field(default_factory=dict)
    auto_approve: bool = True
    max_steps: Optional[int] = Field(default=None, ge=1, le=20)
    title: str = Field(default="", max_length=200)
    llm: Optional[Dict[str, Any]] = None
    llm_provider: Optional[str] = None
    llm_model: Optional[str] = None
    llm_base_url: Optional[str] = None
    llm_api_key: Optional[str] = None


class AgentRunActionReq(BaseModel):
    llm: Optional[Dict[str, Any]] = None
    llm_provider: Optional[str] = None
    llm_model: Optional[str] = None
    llm_base_url: Optional[str] = None
    llm_api_key: Optional[str] = None


class AgentMemoryReq(BaseModel):
    kind: str = Field(default="preference", max_length=64)
    key: str = Field(..., min_length=1, max_length=200)
    value: Any = None
    weight: float = Field(default=1.0, ge=0.0, le=10.0)
    source: str = Field(default="user", max_length=64)


class AgentProjectReq(BaseModel):
    project_id: Optional[str] = Field(default=None, max_length=100)
    name: str = Field(default="", max_length=200)
    state: Dict[str, Any] = Field(default_factory=dict)
    provenance: Dict[str, Any] = Field(default_factory=dict)
    note: str = Field(default="", max_length=500)


class AgentProjectRestoreReq(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)


def _llm_config_from_req(req: Any) -> Optional[Dict[str, Any]]:
    cfg = dict(getattr(req, "llm", None) or {})
    if getattr(req, "llm_provider", None):
        cfg["provider"] = req.llm_provider
    if getattr(req, "llm_model", None):
        cfg["model"] = req.llm_model
    if getattr(req, "llm_base_url", None):
        cfg["base_url"] = req.llm_base_url
    if getattr(req, "llm_api_key", None):
        cfg["api_key"] = req.llm_api_key
    return cfg or None


def _run_summary(run: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not run:
        return {}
    state = run.get("state") if isinstance(run.get("state"), dict) else {}
    return {
        "id": run["id"],
        "session_id": run["session_id"],
        "command": run["command"],
        "profile": normalize_profile(state.get("profile")),
        "status": run["status"],
        "auto_approve": run.get("auto_approve", True),
        "cancel_requested": run.get("cancel_requested", False),
        "created_at": run.get("created_at"),
        "updated_at": run.get("updated_at"),
        "finished_at": run.get("finished_at"),
        "error": run.get("error") or "",
        "events_url": f"/api/agent/runs/{run['id']}/events",
        "stream_url": f"/api/agent/runs/{run['id']}/stream",
    }


def agent_router(store: AgentStore, runtime: AgentRuntime, backend: Any = None) -> APIRouter:
    routes = APIRouter(prefix="/api/agent")

    @routes.get("/health")
    def health():
        return {"ok": True, "store": str(store.db_path), "tools": len(runtime.registry.specs()), "profiles": [p["id"] for p in public_profiles()]}

    @routes.get("/profiles")
    def profiles():
        return {"profiles": public_profiles()}

    @routes.get("/tools")
    def tools(profile: Optional[str] = None):
        if profile:
            return {"profile": normalize_profile(profile), "tools": runtime.registry.public_specs(allowed=allowed_tools(profile))}
        return {"tools": runtime.registry.public_specs()}

    # ----------------------------------------------------------------- sessions
    @routes.post("/sessions")
    def create_session(req: AgentSessionReq):
        session = store.create_session(req.title, req.context, session_id=req.session_id)
        return {"ok": True, "session": session}

    @routes.get("/sessions")
    def list_sessions(limit: int = Query(default=50, ge=1, le=200)):
        return {"sessions": store.list_sessions(limit=limit)}

    @routes.get("/sessions/{session_id}")
    def get_session(session_id: str):
        session = store.get_session(session_id)
        if session is None:
            raise HTTPException(404, "会话不存在")
        runs = store.list_runs(session_id=session_id, limit=30)
        return {"session": session, "runs": runs}

    @routes.post("/sessions/{session_id}/context")
    def update_session(session_id: str, payload: Dict[str, Any]):
        context = payload.get("context") if isinstance(payload.get("context"), dict) else payload
        title = payload.get("title") if isinstance(payload.get("title"), str) else None
        session = store.update_session(session_id, title=title, context=context)
        if session is None:
            raise HTTPException(404, "会话不存在")
        return {"ok": True, "session": session}

    # --------------------------------------------------------------------- runs
    @routes.post("/runs")
    def start_run(req: AgentRunReq):
        llm_cfg = _llm_config_from_req(req)
        try:
            run = runtime.start_run(
                command=req.command,
                profile=req.profile,
                session_id=req.session_id,
                context=req.context,
                llm_config=llm_cfg,
                auto_approve=req.auto_approve,
                title=req.title,
                backend=backend,
                max_steps=req.max_steps,
            )
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return {"ok": True, "run": _run_summary(run), "run_id": run["id"]}

    @routes.get("/runs")
    def list_runs(session_id: Optional[str] = None, limit: int = Query(default=30, ge=1, le=200)):
        return {"runs": store.list_runs(session_id=session_id, limit=limit)}

    @routes.get("/runs/{run_id}")
    def get_run(run_id: str):
        run = store.get_run(run_id)
        if run is None:
            raise HTTPException(404, "运行不存在")
        out = _run_summary(run)
        out["state"] = run.get("state") or {}
        out["result"] = run.get("result")
        out["events"] = store.list_events(run_id, after=0, limit=2000)
        return {"run": out}

    @routes.get("/runs/{run_id}/events")
    def get_run_events(run_id: str, after: int = Query(default=0, ge=0), limit: int = Query(default=500, ge=1, le=2000)):
        run = store.get_run(run_id)
        if run is None:
            raise HTTPException(404, "运行不存在")
        return {
            "run_id": run_id,
            "status": run["status"],
            "events": store.list_events(run_id, after=after, limit=limit),
        }

    @routes.get("/runs/{run_id}/stream")
    async def stream_run(run_id: str, request: Request, after: int = Query(default=0, ge=0)):
        _install_uvicorn_shutdown_hook()
        run = store.get_run(run_id)
        if run is None:
            raise HTTPException(404, "运行不存在")

        async def event_generator():
            cursor = max(0, int(after or 0))
            try:
                while True:
                    if _is_server_shutting_down(request, runtime) or await request.is_disconnected():
                        break
                    events = store.list_events(run_id, after=cursor, limit=200)
                    terminal_sent = False
                    for ev in events:
                        cursor = int(ev["seq"])
                        data = json.dumps(ev, ensure_ascii=False)
                        yield f"id: {cursor}\nevent: {ev['type']}\ndata: {data}\n\n"
                        if ev["type"] in {"run.completed", "run.failed", "run.cancelled"}:
                            terminal_sent = True
                    if terminal_sent:
                        return
                    current = store.get_run(run_id)
                    if current is None or current["status"] in TERMINAL_RUN_STATUSES:
                        if not events:
                            yield f"event: run.done\ndata: {json.dumps({'run_id': run_id, 'status': current['status'] if current else 'missing'}, ensure_ascii=False)}\n\n"
                        return
                    if _is_server_shutting_down(request, runtime):
                        break
                    await asyncio.sleep(0.15)
            except (asyncio.CancelledError, GeneratorExit):
                return

        return StreamingResponse(
            event_generator(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
        )

    @routes.post("/runs/{run_id}/cancel")
    def cancel_run(run_id: str):
        run = runtime.cancel_run(run_id)
        if run is None:
            raise HTTPException(404, "运行不存在")
        return {"ok": True, "run": _run_summary(run)}

    @routes.post("/runs/{run_id}/approve")
    def approve_run(run_id: str, req: Optional[AgentRunActionReq] = None):
        run = store.get_run(run_id)
        if run is None:
            raise HTTPException(404, "运行不存在")
        if run["status"] != "waiting_approval":
            raise HTTPException(409, f"当前状态不需要审批：{run['status']}")
        try:
            updated = runtime.resume_run(
                run_id,
                approve=True,
                llm_config=_llm_config_from_req(req) if req else None,
                backend=backend,
            )
        except RuntimeError as exc:
            raise HTTPException(409, str(exc)) from exc
        return {"ok": True, "run": _run_summary(updated)}

    @routes.post("/runs/{run_id}/reject")
    def reject_run(run_id: str):
        run = store.get_run(run_id)
        if run is None:
            raise HTTPException(404, "运行不存在")
        if run["status"] != "waiting_approval":
            raise HTTPException(409, f"当前状态不在等待审批：{run['status']}")
        updated = runtime.resume_run(run_id, approve=False)
        return {"ok": True, "run": _run_summary(updated)}

    @routes.post("/runs/{run_id}/resume")
    def resume_run(run_id: str, req: Optional[AgentRunActionReq] = None):
        run = store.get_run(run_id)
        if run is None:
            raise HTTPException(404, "运行不存在")
        if run["status"] not in {"failed", "cancelled", "waiting_approval"}:
            raise HTTPException(409, f"当前状态不能恢复：{run['status']}")
        try:
            if run["status"] == "waiting_approval":
                updated = runtime.resume_run(
                    run_id,
                    approve=True,
                    llm_config=_llm_config_from_req(req) if req else None,
                    backend=backend,
                )
            else:
                updated = runtime.resume_run(
                    run_id,
                    llm_config=_llm_config_from_req(req) if req else None,
                    backend=backend,
                )
        except RuntimeError as exc:
            raise HTTPException(409, str(exc)) from exc
        return {"ok": True, "run": _run_summary(updated)}

    # ------------------------------------------------------------------- memory
    @routes.get("/memory")
    def list_memory(kind: Optional[str] = None, limit: int = Query(default=200, ge=1, le=500)):
        return {"items": store.list_memory(kind=kind, limit=limit)}

    @routes.post("/memory")
    def upsert_memory(req: AgentMemoryReq):
        if req.value is None:
            raise HTTPException(422, "value 不能为空")
        try:
            item = store.upsert_memory(req.kind, req.key, req.value, weight=req.weight, source=req.source)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return {"ok": True, "item": item}

    @routes.delete("/memory/{memory_id}")
    def delete_memory(memory_id: str):
        removed = store.delete_memory(memory_id)
        if not removed:
            raise HTTPException(404, "记忆不存在")
        return {"ok": True, "removed": True}

    @routes.get("/memory/search")
    def search_memory(q: str = Query(default=""), kind: Optional[str] = None, limit: int = Query(default=8, ge=1, le=50)):
        return {"items": store.search_memory(q, kind=kind, limit=limit)}

    # ----------------------------------------------------------------- projects
    @routes.get("/projects")
    def list_projects(limit: int = Query(default=100, ge=1, le=300)):
        return {"projects": store.list_projects(limit=limit)}

    @routes.post("/projects")
    def save_project(req: AgentProjectReq):
        provenance = dict(req.provenance or {})
        if req.note:
            provenance["note"] = req.note
        saved = store.save_project_version(
            req.project_id,
            name=req.name or str(req.state.get("title") or ""),
            state=req.state,
            provenance=provenance,
        )
        return {"ok": True, "project": saved}

    @routes.get("/projects/{project_id}")
    def get_project(project_id: str, version: Optional[int] = None):
        project = store.get_project_version(project_id, version)
        if project is None:
            raise HTTPException(404, "工程不存在")
        return {"project": project, "versions": store.list_project_versions(project_id)}

    @routes.post("/projects/{project_id}/restore/{version}")
    def restore_project(project_id: str, version: int, req: Optional[AgentProjectRestoreReq] = None):
        restored = store.restore_project_version(project_id, version, name=req.name if req else None)
        if restored is None:
            raise HTTPException(404, "工程版本不存在")
        return {"ok": True, "project": restored}

    # ------------------------------------------------------------------- traces
    @routes.get("/traces")
    def traces(run_id: Optional[str] = None, limit: int = Query(default=200, ge=1, le=1000)):
        return {"traces": store.list_traces(run_id=run_id, limit=limit)}

    @routes.get("/stats")
    def stats():
        return {"stats": store.stats(), "tools": [s.public() for s in runtime.registry.specs()]}

    return routes