"""Capability dispatcher invoking real installed local engines with clean DSP fallback."""

from __future__ import annotations

import json
import logging
import os
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from sonora.config import validate_external_llm_url
from sonora.contracts.schemas import CapabilityId, RegionActionKind, TrackRole
from sonora.engines.runtime import LocalEnginesRuntime
from sonora.engines.scheduler import UnifiedEngineScheduler
from sonora.media.dsp import (
    normalize_loudness_wav,
    separate_stems_dsp,
    synthesize_idea_wav,
    transform_region_dsp,
)

logger = logging.getLogger("sonora.dispatcher")


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        raise ValueError(f"Refused HTTP redirect during outbound LLM call ({code}).")


class CapabilityDispatcher:
    """Routes capability calls to real installed engines, falling back transparently to studio_dsp."""

    def __init__(self, scheduler: UnifiedEngineScheduler, engines: Optional[LocalEnginesRuntime] = None):
        self.scheduler = scheduler
        self.engines = engines

    def resolve_engine(self, capability: CapabilityId, preferred_engine: Optional[str] = None) -> str:
        status = self.scheduler.get_status()
        by_id = {e.engine_id: e for e in status.engines}
        if preferred_engine and preferred_engine in by_id:
            cand = by_id[preferred_engine]
            if capability in cand.capabilities and cand.installed:
                return cand.engine_id
        if capability == "audio.master":
            return "studio_dsp"

        # Prefer real installed local neural engines when weights are present on disk!
        preference_order: Dict[str, Tuple[str, ...]] = {
            "voice.tts": ("breeze_tts_2", "cosyvoice_3", "studio_dsp"),
            "adr.patch": ("breeze_tts_2", "studio_dsp"),
            "sfx.generate": ("stable_audio_3", "studio_dsp"),
            "music.generate": ("ace_music_flash_gguf", "ace_step_1_5", "studio_dsp"),
            "audio.isolate": ("bs_roformer", "studio_dsp"),
            "music.separate": ("bs_roformer", "studio_dsp"),
            "voice.convert": ("cosyvoice_3", "studio_dsp"),
            "llm.chat": ("qwen3_5_4b", "cloud_llm"),
        }
        for eid in preference_order.get(capability, ("studio_dsp",)):
            cand = by_id.get(eid)
            if cand and cand.installed:
                return eid
        return "studio_dsp"

    def generate_audio(
        self,
        *,
        prompt: str,
        lyrics: str = "",
        role: TrackRole,
        duration_s: float,
        seed: Optional[int],
        dst_path: Path,
        preferred_engine: Optional[str] = None,
        instructions: str = "",
        ref_audio_path: Optional[Path] = None,
        instrumental: Optional[bool] = None,
        bpm: Optional[float] = None,
        track_type: str = "sfx",
    ) -> str:
        cap: CapabilityId = "sfx.generate" if role == "sfx" else ("voice.tts" if role in ("vocal", "voice", "adr") else "music.generate")
        engine_id = self.resolve_engine(cap, preferred_engine=preferred_engine)

        if self.engines is not None and engine_id != "studio_dsp":
            try:
                with self.scheduler.acquire(engine_id):
                    if engine_id == "breeze_tts_2":
                        wav_bytes = self.engines.breeze.synthesize(
                            text=lyrics.strip() or prompt,
                            instructions=instructions,
                            ref_audio_path=ref_audio_path,
                            seed=seed,
                        )
                        dst_path.write_bytes(wav_bytes)
                        return engine_id
                    if engine_id == "stable_audio_3":
                        self.engines.sfx.generate(
                            prompt=prompt,
                            out_path=dst_path,
                            duration=duration_s,
                            seed=seed,
                            track_type=track_type or "sfx",
                        )
                        if dst_path.is_file() and dst_path.stat().st_size > 44:
                            return engine_id
                    if engine_id == "ace_music_flash_gguf":
                        addon_id = "ace_music" if self.engines.addons.is_installed("ace_music") else "ace_music_q4"
                        is_inst = bool(instrumental) if instrumental is not None else (not bool(lyrics.strip()))
                        style = prompt
                        if bpm and "bpm" not in style.lower():
                            style = f"{style}, {int(round(bpm))} BPM"
                        wav_bytes, _sr = self.engines.addons.generate_song_ace_music(
                            lyrics="" if is_inst else lyrics,
                            style_prompt=style,
                            duration_sec=duration_s,
                            instrumental=is_inst,
                            seed=seed,
                            addon_id=addon_id,
                        )
                        dst_path.write_bytes(wav_bytes)
                        return engine_id
                    if engine_id == "ace_step_1_5":
                        is_inst = bool(instrumental) if instrumental is not None else (not bool(lyrics.strip()))
                        style = prompt
                        if bpm and "bpm" not in style.lower():
                            style = f"{style}, {int(round(bpm))} BPM"
                        wav_bytes, _sr = self.engines.addons.generate_song_ace_step(
                            lyrics="[Instrumental]" if is_inst else (lyrics or "[Instrumental]"),
                            style_prompt=style,
                            duration_sec=duration_s,
                            seed=seed,
                        )
                        dst_path.write_bytes(wav_bytes)
                        return engine_id
            except Exception as exc:
                logger.warning("Engine %s generation failed (%s); falling back cleanly to studio_dsp.", engine_id, exc)

        with self.scheduler.acquire("studio_dsp"):
            synthesize_idea_wav(prompt, role=role, duration_s=duration_s, seed=seed, dst_path=dst_path)
        return "studio_dsp"

    def process_region(
        self,
        *,
        src_path: Path,
        start_s: float,
        end_s: float,
        action: RegionActionKind,
        params: Optional[Dict[str, Any]],
        dst_path: Path,
        target_lufs: float = -14.0,
        preferred_engine: Optional[str] = None,
        prompt: str = "",
        ref_audio_path: Optional[Path] = None,
    ) -> str:
        cap_map: Dict[str, CapabilityId] = {
            "repaint": "music.repaint",
            "lyric_fix": "music.lyric_fix",
            "voice_convert": "voice.convert",
            "adr_patch": "adr.patch",
            "sfx_bed": "sfx.generate",
            "isolate": "audio.isolate",
            "loudness_master": "audio.master",
            "variation": "music.repaint",
        }
        engine_id = self.resolve_engine(cap_map.get(action, "music.repaint"), preferred_engine=preferred_engine)

        if self.engines is not None and engine_id == "bs_roformer" and action == "isolate":
            try:
                with self.scheduler.acquire("bs_roformer"):
                    iso_bytes = self.engines.addons.run_voice_isolation(src_path)
                    dst_path.write_bytes(iso_bytes)
                    return "bs_roformer"
            except Exception as exc:
                logger.warning("BS-RoFormer isolation failed (%s); falling back to studio_dsp.", exc)

        if self.engines is not None and engine_id == "cosyvoice_3" and action == "voice_convert" and ref_audio_path and ref_audio_path.is_file():
            try:
                with self.scheduler.acquire("cosyvoice_3"):
                    vc_bytes = self.engines.addons.run_voice_conversion(src_path, ref_audio_path)
                    dst_path.write_bytes(vc_bytes)
                    return "cosyvoice_3"
            except Exception as exc:
                logger.warning("CosyVoice3 voice conversion failed (%s); falling back to studio_dsp.", exc)

        if self.engines is not None and engine_id == "breeze_tts_2" and action == "adr_patch" and prompt.strip():
            rep_tmp = dst_path.parent / "adr_replacement.wav"
            try:
                with self.scheduler.acquire("breeze_tts_2"):
                    wav_bytes = self.engines.breeze.synthesize(
                        text=prompt.strip(),
                        instructions=str((params or {}).get("instructions") or ""),
                        ref_audio_path=ref_audio_path,
                    )
                    rep_tmp.write_bytes(wav_bytes)
                from sonora.media.dsp import splice_region_crossfade

                splice_region_crossfade(src_path, rep_tmp, start_s, end_s, dst_path)
                return "breeze_tts_2"
            except Exception as exc:
                logger.warning("Breeze-TTS-2 ADR patch failed (%s); falling back to studio_dsp.", exc)
            finally:
                rep_tmp.unlink(missing_ok=True)

        if self.engines is not None and engine_id == "stable_audio_3" and action == "sfx_bed" and prompt.strip():
            rep_tmp = dst_path.parent / "sfx_replacement.wav"
            try:
                with self.scheduler.acquire("stable_audio_3"):
                    self.engines.sfx.generate(
                        prompt=prompt.strip(),
                        out_path=rep_tmp,
                        duration=max(1.0, end_s - start_s),
                        track_type="sfx",
                    )
                if rep_tmp.is_file() and rep_tmp.stat().st_size > 44:
                    from sonora.media.dsp import splice_region_crossfade

                    splice_region_crossfade(src_path, rep_tmp, start_s, end_s, dst_path)
                    return "stable_audio_3"
            except Exception as exc:
                logger.warning("Stable Audio 3 region SFX failed (%s); falling back to studio_dsp.", exc)
            finally:
                rep_tmp.unlink(missing_ok=True)

        with self.scheduler.acquire("studio_dsp"):
            transform_region_dsp(src_path, start_s, end_s, action, params, dst_path, target_lufs=target_lufs)
        return "studio_dsp"

    def separate_stems(self, *, src_path: Path, vocal_dst: Path, backing_dst: Path) -> str:
        engine_id = self.resolve_engine("music.separate")
        if self.engines is not None and engine_id == "bs_roformer":
            try:
                with self.scheduler.acquire("bs_roformer"):
                    out_dir = vocal_dst.parent / "roformer_out"
                    v_path, b_path = self.engines.addons.separate_vocals_bs_roformer(src_path, out_dir)
                    vocal_dst.write_bytes(v_path.read_bytes())
                    backing_dst.write_bytes(b_path.read_bytes())
                    return "bs_roformer"
            except Exception as exc:
                logger.warning("BS-RoFormer stem split failed (%s); falling back to studio_dsp.", exc)

        with self.scheduler.acquire("studio_dsp"):
            separate_stems_dsp(src_path, vocal_dst, backing_dst)
        return "studio_dsp"

    def master_loudness(self, src_path: Path, dst_path: Path, target_lufs: float = -14.0, guard_tail: bool = False) -> str:
        with self.scheduler.acquire("studio_dsp"):
            normalize_loudness_wav(src_path, dst_path, target_lufs=target_lufs, guard_tail=guard_tail)
        return "studio_dsp"

    def call_planner_llm_json(self, prompt: str, system_prompt: str) -> Optional[Tuple[str, Dict[str, Any]]]:
        """Invoke installed local Qwen3.5-4B or configured OpenAI-compatible cloud LLM for structured planning."""
        # 1. Local offline LLM if installed
        if self.engines is not None and self.scheduler.is_installed("qwen3_5_4b"):
            try:
                with self.scheduler.acquire("qwen3_5_4b"):
                    parsed = self.engines.local_llm.chat_json(prompt=prompt, system_prompt=system_prompt, timeout=60.0)
                    if isinstance(parsed, dict):
                        return "qwen3_5_4b", parsed
            except Exception as exc:
                logger.warning("Local LLM planning skipped (%s).", exc)

        # 2. Cloud OpenAI-compatible endpoint if explicitly configured in .env
        api_key = os.environ.get("OPENAI_COMPAT_API_KEY", "").strip()
        base_url = os.environ.get("OPENAI_COMPAT_BASE_URL", "").strip()
        model = os.environ.get("OPENAI_COMPAT_MODEL", "").strip()
        if api_key and base_url and model:
            try:
                safe_base = validate_external_llm_url(base_url)
                endpoint = f"{safe_base}/chat/completions" if safe_base.endswith("/v1") else f"{safe_base}/v1/chat/completions"
                body = json.dumps({
                    "model": model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": prompt},
                    ],
                    "temperature": 0.4,
                    "response_format": {"type": "json_object"},
                }).encode("utf-8")
                req = urllib.request.Request(
                    endpoint,
                    data=body,
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
                    method="POST",
                )
                opener = urllib.request.build_opener(_NoRedirectHandler())
                with opener.open(req, timeout=25) as resp:
                    raw = json.loads(resp.read().decode("utf-8"))
                content = raw["choices"][0]["message"]["content"]
                return f"cloud:{model}", json.loads(content)
            except Exception as exc:
                logger.warning("Cloud LLM planning skipped (%s).", exc)
        return None
