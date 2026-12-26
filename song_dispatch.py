"""Admission shared by the two song generation paths, independent of idle eviction."""

import threading
from contextlib import contextmanager

from fastapi import HTTPException


class SongDispatch:
    def __init__(self):
        self._lock = threading.Lock()
        self._render = threading.local()

    @contextmanager
    def eviction(self):
        # The audio.cpp before-start hook runs inside its own render lease.
        if getattr(self._render, "active", False):
            yield
        else:
            with self.admission():
                yield

    @contextmanager
    def admission(self):
        if not self._lock.acquire(blocking=False):
            raise HTTPException(409, "歌曲引擎正忙，请稍后重试")
        try:
            yield
        finally:
            self._lock.release()

    @contextmanager
    def lease(self):
        """Hold admission for a whole request on this thread.

        Heavy work started inside the lease (audio.cpp before-start hooks, SheetSage2
        transcription) may evict the idle Native worker from the same thread without
        re-entering the non-reentrant admission lock.
        """
        with self.admission():
            prev = getattr(self._render, "active", False)
            self._render.active = True
            try:
                yield
            finally:
                self._render.active = prev

    def run_audio_cpp(self, native, render):
        # Keep the lease inside the render thread even if the HTTP caller disconnects.
        with self.lease():
            native.require_idle()
            return render()


songs = SongDispatch()
