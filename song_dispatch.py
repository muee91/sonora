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

    def run_audio_cpp(self, native, render):
        # Keep the lease inside the render thread even if the HTTP caller disconnects.
        with self.admission():
            native.require_idle()
            self._render.active = True
            try:
                return render()
            finally:
                self._render.active = False


songs = SongDispatch()
