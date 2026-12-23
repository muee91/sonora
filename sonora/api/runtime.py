"""Runtime container wiring config, CAS, SQLite store, real engines, scheduler, DAGs, and FastAPI router."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from fastapi import APIRouter

from sonora.api.router import build_api_router
from sonora.config import SonoraPaths, load_dotenv_secure, resolve_paths
from sonora.engines.dispatcher import CapabilityDispatcher
from sonora.engines.runtime import LocalEnginesRuntime
from sonora.engines.scheduler import UnifiedEngineScheduler
from sonora.events.bus import StudioEventBus
from sonora.media.cas import ContentAddressedMediaStore
from sonora.pipeline.dag import DagPipelineRunner
from sonora.projects.store import ProjectStore


@dataclass
class SonoraAppRuntime:
    paths: SonoraPaths
    cas: ContentAddressedMediaStore
    event_bus: StudioEventBus
    store: ProjectStore
    scheduler: UnifiedEngineScheduler
    engines: Optional[LocalEnginesRuntime]
    dispatcher: CapabilityDispatcher
    pipeline: DagPipelineRunner
    router: APIRouter

    def shutdown(self, fast: bool = True) -> None:
        if self.engines is not None:
            self.engines.shutdown_all(fast=fast)
        else:
            self.scheduler.shutdown()


def create_runtime(
    *,
    paths: Optional[SonoraPaths] = None,
    root_override: Optional[Path] = None,
    enable_local_engines: bool = True,
    budget_mb: Optional[int] = None,
) -> SonoraAppRuntime:
    eff_paths = paths or resolve_paths()
    if root_override is not None:
        root = Path(root_override).resolve()
        root.mkdir(parents=True, exist_ok=True)
        eff_paths = SonoraPaths(
            app_bundle_dir=eff_paths.app_bundle_dir,
            data_dir=root,
            runtime_dir=root / "runtime",
            models_dir=root / "models",
            workspace_dir=root / "workspace",
            export_dir=root / "exports",
            demo_dir=eff_paths.demo_dir,
            web_dist_dir=eff_paths.web_dist_dir,
            studio_db_path=root / "sonora.db",
            cas_dir=root / "cas",
            env_file=root / ".env",
        )
    load_dotenv_secure(eff_paths.env_file)
    cas = ContentAddressedMediaStore(eff_paths.cas_dir)
    bus = StudioEventBus()
    store = ProjectStore(eff_paths.studio_db_path, cas, bus)
    scheduler = UnifiedEngineScheduler(budget_mb=budget_mb)
    engines = LocalEnginesRuntime(eff_paths, scheduler) if enable_local_engines else None
    dispatcher = CapabilityDispatcher(scheduler, engines=engines)
    pipeline = DagPipelineRunner(store, cas, scheduler, dispatcher, bus)
    rt = SonoraAppRuntime(
        paths=eff_paths, cas=cas, event_bus=bus, store=store,
        scheduler=scheduler, engines=engines, dispatcher=dispatcher,
        pipeline=pipeline, router=APIRouter(),
    )
    rt.router = build_api_router(rt)
    return rt
