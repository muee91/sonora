"""Resource-aware LRU memory-budget slot scheduler with active-job lease protection."""

from __future__ import annotations

import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Callable, Dict, Iterator, List, Optional

from sonora.contracts.schemas import (
    EngineManifest,
    EngineSlotState,
    HardwareProfile,
    InstallProgress,
    SchedulerStatus,
)
from sonora.engines.hardware import detect_hardware_profile
from sonora.engines.registry import manifest_map


class ResourceBusyError(RuntimeError):
    """Raised when memory budget cannot be freed because all loaded slots are actively leased."""


@dataclass
class _SlotRecord:
    engine_id: str
    memory_mb: int
    last_used_at: float
    active_leases: int = 0


@dataclass
class _EngineHooks:
    probe_installed: Optional[Callable[[], bool]] = None
    probe_install_progress: Optional[Callable[[], Optional[InstallProgress]]] = None
    on_load: Optional[Callable[[], None]] = None
    on_evict: Optional[Callable[[], None]] = None
    on_install: Optional[Callable[[], Dict[str, object]]] = None
    on_cancel_install: Optional[Callable[[], Dict[str, object]]] = None
    on_delete: Optional[Callable[[], Dict[str, object]]] = None


class UnifiedEngineScheduler:
    """Single memory-budget governor coordinating all local and cloud audio engines."""

    def __init__(self, *, hardware: Optional[HardwareProfile] = None, budget_mb: Optional[int] = None):
        self.hardware = hardware or detect_hardware_profile()
        self.budget_mb = int(budget_mb if budget_mb is not None else self.hardware.recommended_budget_mb)
        self._manifests: Dict[str, EngineManifest] = manifest_map()
        self._hooks: Dict[str, _EngineHooks] = {}
        self._slots: Dict[str, _SlotRecord] = {
            "studio_dsp": _SlotRecord(engine_id="studio_dsp", memory_mb=0, last_used_at=time.time(), active_leases=0)
        }
        self._lock = threading.RLock()
        self._load_locks: Dict[str, threading.Lock] = {}

    def register_hooks(
        self,
        engine_id: str,
        *,
        probe_installed: Optional[Callable[[], bool]] = None,
        probe_install_progress: Optional[Callable[[], Optional[InstallProgress]]] = None,
        on_load: Optional[Callable[[], None]] = None,
        on_evict: Optional[Callable[[], None]] = None,
        on_install: Optional[Callable[[], Dict[str, object]]] = None,
        on_cancel_install: Optional[Callable[[], Dict[str, object]]] = None,
        on_delete: Optional[Callable[[], Dict[str, object]]] = None,
    ) -> None:
        with self._lock:
            self._hooks[engine_id] = _EngineHooks(
                probe_installed=probe_installed,
                probe_install_progress=probe_install_progress,
                on_load=on_load,
                on_evict=on_evict,
                on_install=on_install,
                on_cancel_install=on_cancel_install,
                on_delete=on_delete,
            )

    def _get_load_lock(self, engine_id: str) -> threading.Lock:
        with self._lock:
            return self._load_locks.setdefault(engine_id, threading.Lock())

    def _used_mb_locked(self) -> int:
        return sum(s.memory_mb for s in self._slots.values())

    def is_installed(self, engine_id: str) -> bool:
        m = self._manifests.get(engine_id)
        if m is None:
            return False
        if m.is_builtin:
            return True
        hook = self._hooks.get(engine_id)
        if hook and hook.probe_installed is not None:
            try:
                return bool(hook.probe_installed())
            except Exception:
                return False
        return bool(m.installed)

    def _install_progress(self, engine_id: str) -> Optional[InstallProgress]:
        hook = self._hooks.get(engine_id)
        if hook and hook.probe_install_progress is not None:
            try:
                return hook.probe_install_progress()
            except Exception:
                return None
        return None

    def _make_room_locked(self, needed_mb: int, exclude_id: str) -> List[str]:
        if needed_mb <= 0 or self._used_mb_locked() + needed_mb <= self.budget_mb:
            return []
        evicted: List[str] = []
        candidates = sorted(
            (s for eid, s in self._slots.items() if eid != exclude_id and s.memory_mb > 0 and s.active_leases == 0),
            key=lambda s: s.last_used_at,
        )
        for slot in candidates:
            if self._used_mb_locked() + needed_mb <= self.budget_mb:
                break
            hook = self._hooks.get(slot.engine_id)
            if hook and hook.on_evict is not None:
                try:
                    hook.on_evict()
                except Exception:
                    pass
            self._slots.pop(slot.engine_id, None)
            evicted.append(slot.engine_id)
        if self._used_mb_locked() + needed_mb > self.budget_mb:
            raise ResourceBusyError(
                f"内存预算不足：需要 {needed_mb} MB，当前可用 {max(0, self.budget_mb - self._used_mb_locked())} MB，且驻留引擎正忙。"
            )
        return evicted

    def load_engine(self, engine_id: str) -> SchedulerStatus:
        if engine_id not in self._manifests:
            raise KeyError(f"Unknown engine: {engine_id}")
        manifest = self._manifests[engine_id]
        with self._get_load_lock(engine_id):
            with self._lock:
                if engine_id in self._slots:
                    self._slots[engine_id].last_used_at = time.time()
                    return self.get_status()
                self._make_room_locked(manifest.memory_mb, exclude_id=engine_id)
                hook = self._hooks.get(engine_id)
            if hook and hook.on_load is not None:
                hook.on_load()
            with self._lock:
                self._slots[engine_id] = _SlotRecord(
                    engine_id=engine_id, memory_mb=manifest.memory_mb, last_used_at=time.time(), active_leases=0
                )
        return self.get_status()

    def evict_engine(self, engine_id: str) -> SchedulerStatus:
        if engine_id not in self._manifests:
            raise KeyError(f"Unknown engine: {engine_id}")
        with self._lock:
            slot = self._slots.get(engine_id)
            if slot is None or self._manifests[engine_id].is_builtin:
                return self.get_status()
            if slot.active_leases > 0:
                raise ResourceBusyError(f"引擎 {engine_id} 正在执行活动任务，无法卸载。")
            hook = self._hooks.get(engine_id)
            self._slots.pop(engine_id, None)
        if hook and hook.on_evict is not None:
            try:
                hook.on_evict()
            except Exception:
                pass
        return self.get_status()

    def start_install(self, engine_id: str) -> SchedulerStatus:
        if engine_id not in self._manifests:
            raise KeyError(f"Unknown engine: {engine_id}")
        hook = self._hooks.get(engine_id)
        if not hook or hook.on_install is None:
            raise ValueError(f"引擎 {engine_id} 不支持自动安装或已在内置环境中就绪。")
        hook.on_install()
        return self.get_status()

    def cancel_install(self, engine_id: str) -> SchedulerStatus:
        if engine_id not in self._manifests:
            raise KeyError(f"Unknown engine: {engine_id}")
        hook = self._hooks.get(engine_id)
        if hook and hook.on_cancel_install is not None:
            hook.on_cancel_install()
        return self.get_status()

    def delete_engine_weights(self, engine_id: str) -> SchedulerStatus:
        if engine_id not in self._manifests:
            raise KeyError(f"Unknown engine: {engine_id}")
        self.evict_engine(engine_id)
        hook = self._hooks.get(engine_id)
        if not hook or hook.on_delete is None:
            raise ValueError(f"引擎 {engine_id} 不支持删除权重。")
        hook.on_delete()
        return self.get_status()

    @contextmanager
    def acquire(self, engine_id: str) -> Iterator[EngineManifest]:
        if engine_id not in self._manifests:
            raise KeyError(f"Unknown engine: {engine_id}")
        manifest = self._manifests[engine_id]
        with self._get_load_lock(engine_id):
            with self._lock:
                if engine_id not in self._slots:
                    self._make_room_locked(manifest.memory_mb, exclude_id=engine_id)
                    hook = self._hooks.get(engine_id)
                else:
                    hook = None
            if hook and hook.on_load is not None:
                hook.on_load()
            with self._lock:
                slot = self._slots.get(engine_id)
                if slot is None:
                    slot = _SlotRecord(engine_id=engine_id, memory_mb=manifest.memory_mb, last_used_at=time.time(), active_leases=1)
                    self._slots[engine_id] = slot
                else:
                    slot.active_leases += 1
                    slot.last_used_at = time.time()
        try:
            yield manifest.model_copy(deep=True)
        finally:
            with self._lock:
                slot = self._slots.get(engine_id)
                if slot is not None:
                    slot.active_leases = max(0, slot.active_leases - 1)
                    slot.last_used_at = time.time()

    def get_status(self) -> SchedulerStatus:
        with self._lock:
            used = self._used_mb_locked()
            loaded_ids = set(self._slots.keys())
            slots = [
                EngineSlotState(
                    engine_id=s.engine_id, display_name=self._manifests[s.engine_id].display_name,
                    memory_mb=s.memory_mb, active_leases=s.active_leases, last_used_at=s.last_used_at,
                    capabilities=list(self._manifests[s.engine_id].capabilities),
                )
                for s in sorted(self._slots.values(), key=lambda x: -x.last_used_at)
            ]
        engines: List[EngineManifest] = []
        for eid, m in self._manifests.items():
            copy_m = m.model_copy(deep=True)
            copy_m.installed = self.is_installed(eid)
            copy_m.loaded = eid in loaded_ids
            copy_m.install_progress = self._install_progress(eid)
            engines.append(copy_m)
        return SchedulerStatus(
            hardware=self.hardware, budget_mb=self.budget_mb, used_mb=used,
            free_mb=max(0, self.budget_mb - used), loaded_slots=slots, engines=engines,
        )

    def shutdown(self) -> None:
        with self._lock:
            hooks = [(eid, self._hooks.get(eid)) for eid in list(self._slots.keys()) if eid != "studio_dsp"]
            self._slots = {"studio_dsp": _SlotRecord(engine_id="studio_dsp", memory_mb=0, last_used_at=time.time(), active_leases=0)}
        for _eid, hook in hooks:
            if hook and hook.on_evict is not None:
                try:
                    hook.on_evict()
                except Exception:
                    pass
