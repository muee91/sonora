"""Thread-safe SSE event bus with SQLite replay support."""

from __future__ import annotations

import asyncio
import threading
import time
from contextlib import contextmanager
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

from sonora.contracts.schemas import StudioEvent

PersistEventFn = Callable[[str, str, Dict[str, Any]], StudioEvent]
ReplayEventFn = Callable[[str, int], List[StudioEvent]]


class _Subscriber:
    def __init__(self, loop: asyncio.AbstractEventLoop):
        self.loop = loop
        self.async_queue: asyncio.Queue[StudioEvent] = asyncio.Queue(maxsize=256)

    def push(self, event: StudioEvent) -> None:
        if self.loop.is_closed():
            return

        def _put() -> None:
            if self.async_queue.full():
                try:
                    self.async_queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                self.async_queue.put_nowait(event)
            except asyncio.QueueFull:
                pass

        try:
            self.loop.call_soon_threadsafe(_put)
        except RuntimeError:
            pass


class StudioEventBus:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subs: Dict[str, List[_Subscriber]] = {}
        self._persist_fn: Optional[PersistEventFn] = None
        self._replay_fn: Optional[ReplayEventFn] = None
        self._local_seq = 0

    def bind_store(self, persist_fn: PersistEventFn, replay_fn: ReplayEventFn) -> None:
        with self._lock:
            self._persist_fn = persist_fn
            self._replay_fn = replay_fn

    def publish(self, project_id: str, event_type: str, payload: Optional[Dict[str, Any]] = None) -> StudioEvent:
        body = dict(payload or {})
        with self._lock:
            persist = self._persist_fn
        if persist is not None:
            event = persist(project_id, event_type, body)
        else:
            with self._lock:
                self._local_seq += 1
                seq = self._local_seq
            event = StudioEvent(seq=seq, project_id=project_id, event_type=event_type, payload=body, created_at=time.time())
        self.fanout(event)
        return event

    def fanout(self, event: StudioEvent) -> None:
        with self._lock:
            targets = list(self._subs.get(event.project_id, ())) + list(self._subs.get("*", ()))
        for sub in targets:
            sub.push(event)

    def replay_since(self, project_id: str, last_seq: int) -> List[StudioEvent]:
        with self._lock:
            replay = self._replay_fn
        return replay(project_id, max(0, int(last_seq))) if replay is not None else []

    @contextmanager
    def subscribe_async(self, project_id: str, loop: asyncio.AbstractEventLoop) -> Iterator[asyncio.Queue[StudioEvent]]:
        sub = _Subscriber(loop=loop)
        with self._lock:
            self._subs.setdefault(project_id, []).append(sub)
        try:
            yield sub.async_queue
        finally:
            with self._lock:
                lst = self._subs.get(project_id)
                if lst and sub in lst:
                    lst.remove(sub)
                    if not lst:
                        self._subs.pop(project_id, None)

    def subscriber_counts(self) -> Tuple[int, int]:
        with self._lock:
            return len(self._subs), sum(len(v) for v in self._subs.values())
