"""Sonora's process-local Step 1.5 adapter for the pinned ACE Music 0.5.0 executor."""

import json
import os
from dataclasses import dataclass
import zipfile
import math
import runpy
from types import SimpleNamespace
import numpy as np

SR = 48000


def blend(source, offset, generated, start, end=None, fade_ms=None):
    """Preserve the exact decoded samples outside the edit, including packet boundaries."""
    out = generated.copy()
    overlap = min(len(out), max(0, len(source) - offset))
    if end is None and len(source) == start:
        # At EOF there is no tail to overlap. Decay the last sample into the new take.
        decay = fade_ms * 48 if fade_ms else 480
        boundary = len(source) - offset
        left, right = max(0, boundary), min(len(out), boundary + decay)
        if right > left:
            t = (np.arange(left, right) - boundary) / decay
            w = (0.5 - 0.5 * np.cos(np.pi * t)).astype(np.float32)[:, None]
            last = source[-1]
            out[left:right] = (1.0 - w) * last + w * out[left:right]
    if not overlap:
        return out
    stop = offset + overlap
    prefix = min(overlap, max(0, start - offset))
    out[:prefix] = source[offset : offset + prefix]
    if end is not None and end < stop:
        tail = max(0, end - offset)
        out[tail:overlap] = source[offset + tail : stop]
    fade = (fade_ms or 80) * 48
    if end is not None:
        fade = min(fade, max(1, (end - start) // 4))
    if end is None:
        fade = min(fade, max(1, len(source) - start - 1))

    def ramp(left, right, reverse=False):
        lo, hi = max(offset, left), min(stop, right)
        if lo >= hi:
            return
        pos = np.arange(lo, hi)
        distance = right - 1 - pos if reverse else pos - left
        weight = (0.5 - 0.5 * np.cos(np.pi * (distance / fade))).astype(np.float32)[:, None]
        region = out[lo - offset : hi - offset]
        region[:] = source[lo:hi] * (1 - weight) + region * weight

    ramp(start, start + fade)
    if end is not None:
        ramp(end - fade, end, True)
    return out


def cached_codes(path, options, cover):
    marker = path.parent / "sonora-source"
    if not marker.is_file() or marker.is_symlink():
        return None
    try:
        key = marker.read_text()
        original = cover.source_path(path.parent.parent, key)
        meta = json.loads((original.parent / "session.json").read_text())
        if (
            meta["id"] != key
            or meta["status"] != "complete"
            or meta["options"]["model"] != "ace-step-1.5"
            or original.stat().st_size != path.stat().st_size
        ):
            return None
        if not meta.get("checkpoint"):
            return None
        seconds = cover.source_seconds(path.parent.parent, key)
        codes = cover.saved_codes(
            original,
            dict(
                reference_id=key,
                reference_checkpoint=meta["checkpoint"],
                duration=seconds,
            ),
        )
        count = options["duration"] * 5
        if not codes:
            return None
        if count > len(codes):
            if options.get("edit", {}).get("kind") != "extend":
                return None
            codes.extend([0] * (count - len(codes)))  # Replaced by LM before decoding.
        return codes[:count]
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
        EOFError,
        zipfile.BadZipFile,
    ):
        return None


def edit_codes(session, pipe, backend, encode):
    """Keep whole 10s tokenizer tiles and the VAE's 16-frame right context."""
    opts = session.options
    duration = opts["duration"]
    if opts["edit"]["kind"] == "extend":
        first = int(opts["edit"]["start"] * 5)
        seconds = min(duration, max(10, math.ceil(first / 50) * 10 + 1))
        if seconds < duration:
            # Keep the real session's options immutable during polling and saves.
            view = SimpleNamespace(directory=session.directory, cancelled=session.cancelled,
                                   options=dict(opts, duration=seconds))
            try:
                codes = encode(view, pipe, backend)
            except ValueError as exc:
                # An intro may be silent even when the complete recording is valid.
                if str(exc) != "Silent or invalid reference audio":
                    raise
            else:
                codes.extend([0] * ((duration - seconds) * 5))
                return codes
    try:
        return encode(session, pipe, backend)
    finally:
        session.cover_latent = None


def local_origin(edit):
    """Retain at least 20s of DiT context, aligned to even-second patches."""
    if not edit.get("local_decode"):
        return 0
    return max(0, math.floor(edit["start"] / 2) * 2 - 20)


@dataclass(frozen=True)
class Prefix:
    """One immutable, process-local MLX snapshot per resident Step pipeline."""
    key: str
    codes: tuple
    history: tuple
    latent: np.ndarray
    pending: np.ndarray
    committed: int

    def matches(self, key, codes, start):
        n = len(self.codes)
        return (self.key == key and n < len(codes) and n * (SR // 5) <= start
                and self.codes == tuple(codes[:n]))


class PrefixCache:
    """Small LRU owned by the pipeline thread. Account tensor and PCM payloads."""
    def __init__(self, budget, capacity=8):
        self.budget = budget
        self.capacity = capacity
        self.entries = {}
        self.used = 0

    def put(self, item):
        size = (item.latent.nbytes + item.pending.nbytes
                + sum(t.nbytes for t in item.history)
                + len(item.codes) * 40 + len(item.key.encode()))
        if size > self.budget:
            return
        key = (item.key, item.codes)
        if key in self.entries:
            self.used -= self.entries.pop(key)[1]
        while self.entries and (self.used + size > self.budget or len(self.entries) >= self.capacity):
            self.used -= self.entries.pop(next(iter(self.entries)))[1]
        self.entries[key] = (item, size)
        self.used += size

    def best(self, key, codes, start):
        match = max((k for k, (item, _) in self.entries.items()
                     if item.matches(key, codes, start)), key=lambda k: len(k[1]), default=None)
        if match is None:
            return None
        self.entries[match] = self.entries.pop(match)
        return self.entries[match][0]


def decoder_key(session):
    state = session.state
    # Include every non-code conditioning input. Solver settings and weights
    # are fixed for the lifetime of the pipeline.
    return json.dumps([session.options["seed"], state["metadata"], state["lyrics"]],
                      sort_keys=True, ensure_ascii=False)


def install():
    from acemusic.backend import step15
    from acemusic.backend.step15 import pipeline as api
    from acemusic.backend.step15.cover import source_path, committed_pcm

    from acemusic.backend.step15 import cover
    from acemusic.backend.step15.streaming import LiveCodes

    original_saved = cover.saved_codes

    def saved(path, options):
        if options.get("reference_checkpoint"):
            return original_saved(path, options)
        return cached_codes(path, options, cover)

    cover.saved_codes = saved

    class EditStream(api.StepStream):
        cache_owner = None

        def restore(self, owner):
            if self.origin or owner.backend != "mlx" or self.session.timeline.committed:
                return
            self.cache_owner = owner
            self.key = decoder_key(self.session)
            codes = self.session.state["codes"]
            saved = owner.prefixes.best(self.key, codes, self.start_sample)
            if not saved:
                return
            # Reuse the solver history only. PCM always comes from this import.
            timeline = self.windows.timeline
            timeline.latent = saved.latent.copy()
            timeline.pending = saved.pending.copy()
            timeline.committed = saved.committed
            self.windows.decode.history = list(saved.history)
            self.windows.codes.extend(saved.codes)
            self.skip_codes = len(saved.codes)
            self.session.emit("sonora_checkpoint_hit", codes=self.skip_codes,
                              seconds=saved.committed / SR)
            for pos in range(0, saved.committed, SR * 10):
                super().publish(pos, self.source[pos : min(pos + SR * 10, saved.committed)])

        def packet(self, window, offset, pcm):
            super().packet(window, offset, pcm)
            timeline = self.windows.timeline
            # Cache complete pre-edit windows. The held overlap
            # is a view into a much larger PCM packet, so detach it explicitly.
            if (self.cache_owner is not None and not window.final
                    and window.end <= self.start_sample * api.FRAME_RATE // SR
                    ):
                history = tuple(self.windows.decode.history)
                if history:
                    self.cache_owner.prefixes.put(Prefix(
                        self.key, tuple(self.windows.codes), history,
                        timeline.latent.copy(), timeline.pending.copy(), timeline.committed,
                    ))

        def prepare(self, edit):
            seconds = local_origin(edit)
            self.origin = seconds * SR
            self.skip_codes = seconds * step15.RATE
            if not seconds:
                return
            # Keep LM state, checkpoint and noise on the absolute song timeline.
            # Only the decoder's private CodeStream starts a fresh history.
            self.windows.total -= self.skip_codes
            decoder = self.windows.decode
            decoder.noise = decoder.noise[:, seconds * api.FRAME_RATE :]
            self.session.emit("sonora_prefix_copy", seconds=seconds)
            for pos in range(0, self.origin, SR * 10):
                super().publish(pos, self.source[pos : min(pos + SR * 10, self.origin)])

        def consume(self, code):
            if len(self.codes) <= self.skip_codes:
                return
            if (
                self.end_sample is None
                or self.origin + self.windows.timeline.committed < self.end_sample
            ):
                super().consume(code)

        def finish(self, codes):
            LiveCodes.finish(self, codes)
            offset = self.origin + self.windows.timeline.committed
            if len(self.windows.codes) == self.windows.total:
                self.windows.finish()
            elif self.end_sample is not None and offset >= self.end_sample:
                self.session.emit("sonora_tail_copy", start=offset)
                for pos in range(offset, len(self.source), SR * 10):
                    super().publish(pos, self.source[pos : pos + SR * 10])
            else:
                raise ValueError("Incomplete edit stream")

        def publish(self, offset, pcm):
            offset += self.origin
            # A paused checkpoint hit may have copied 10s packets, while a
            # resumed full decode produces 6s then 20s packets. Publish only new PCM.
            skip = max(0, self.session.timeline.committed - offset)
            pcm = pcm[skip:]
            offset += skip
            end = self.end_sample
            if end is not None:
                pcm = pcm[: max(0, len(self.source) - offset)]
            if len(pcm):
                super().publish(
                    offset, blend(self.source, offset, pcm, self.start_sample, end, self.fade_ms)
                )

    class Pipeline(api.StepPipeline):
        prefixes = None

        def normalize(self, values):
            if "edit" not in values:
                return super().normalize(values)
            data = values.copy()
            edit = data.pop("edit")
            key = data.pop("reference_id")
            seconds = api.source_seconds(self.songs, key)
            if edit["kind"] == "repaint":
                data["duration"] = seconds
            result = super().normalize(data)
            result["options"].update(reference_id=key, edit=edit, cover_noise_strength=0)
            return result

        def close(self):
            self.prefixes = None
            super().close()

        def render(self, session):
            if self.backend != "mlx":
                return self.render_song(session)
            import mlx.core as mx

            limit = int(os.environ.get("ACEMUSIC_MLX_CACHE_LIMIT_MB", "2048"))
            mx.set_cache_limit(limit * 1024**2)
            if self.prefixes is None:
                self.prefixes = PrefixCache(min(128, limit // 24) * 2**20)
            mx.reset_peak_memory()
            try:
                return self.render_song(session)
            finally:
                session.emit("sonora_memory", mlx_memory_mib=dict(
                    active=round(mx.get_active_memory() / 2**20),
                    cache=round(mx.get_cache_memory() / 2**20),
                    peak=round(mx.get_peak_memory() / 2**20),
                ))

        def render_song(self, session):
            opts = session.options
            edit = opts.get("edit")
            if not edit:
                return super().render(session)
            source = committed_pcm(
                source_path(session.directory.parent, opts["reference_id"])
            )
            start = round(edit["start"] * SR)
            end = round(edit["end"] * SR) if edit["kind"] == "repaint" else None
            if (
                not 0 <= start < (end or opts["duration"] * SR)
                or start > len(source)
                or (end and end > len(source))
            ):
                raise ValueError("Invalid source interval")
            if self.pipe is None:
                self.load_audio()
            if not session.state or "codes" not in session.state:
                lyrics = opts["lyrics"] or "[Instrumental]"
                meta = dict(
                    caption=opts["caption"],
                    duration=opts["duration"],
                    language=api.dit_language(None, lyrics),
                )
                if meta["language"] == "zxx":
                    meta["language"] = "unknown"
                for key in ("bpm", "keyscale"):
                    if opts.get(key) is not None:
                        meta[key] = opts[key]
                if opts.get("timesignature"):
                    meta["timesignature"] = int(opts["timesignature"].split("/")[0])
                session.emit("metadata", metadata=meta)
                path = source_path(session.directory.parent, opts["reference_id"])
                codes = cached_codes(path, opts, cover)
                if codes is None:
                    codes = edit_codes(session, self.pipe, self.backend, api.cover_codes)
                else:
                    session.emit("sonora_codes_reused")
                first = int(edit["start"] * step15.RATE)
                last = math.ceil(edit["end"] * step15.RATE) if end else len(codes)
                if self.away:
                    self.load_lm()
                prompt = step15.prompt_ids(
                    self.tokenizer, opts["caption"], lyrics, meta
                )
                prompt.extend(self.allowed.start + n for n in codes[:first])
                sampled = step15.sample(
                    SimpleNamespace(backend=self.backend, seed=opts["seed"]),
                    prompt,
                    self.allowed,
                    last - first,
                    model=self.lm,
                    cancelled=session.cancelled.is_set,
                )
                if session.cancelled.is_set():
                    raise InterruptedError
                codes[first:last] = [
                    int(token) - self.allowed.start for token in sampled
                ]
                session.state = dict(
                    format=step15.FORMAT, metadata=meta, lyrics=lyrics, codes=codes
                )
                step15.validate(session.state)
                session.save()
            if self.pipe is None:
                self.load_audio()
            stream = EditStream(session, self.pipe, self.params)
            stream.fade_ms = edit.get("fade_ms")
            stream.source, stream.start_sample, stream.end_sample = source, start, end
            try:
                stream.prepare(edit)
                stream.restore(self)
                stream.finish(session.state["codes"])
            finally:
                # CodeStream.publish holds a bound method back to the stream.
                # Drop decoder history and the source mapping before the next job.
                stream.windows.publish = None
                stream.windows.decode = None
                stream.source = None
                if self.backend == "mlx":
                    import mlx.core as mx

                    if mx.get_cache_memory() > 512 * 1024**2:
                        mx.clear_cache()

    api.StepPipeline = Pipeline


if __name__ == "__main__":
    install()
    runpy.run_module("acemusic.engine", run_name="__main__")
