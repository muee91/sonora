"""Adapter that exposes Sonora's existing backend capabilities to the Agent tools."""

from __future__ import annotations

import asyncio
import math
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional


class SonoraAgentBackend:
    """Bridge between the generic Agent runtime and server.py functions.

    The server module is injected lazily so importing this module (and the Agent
    tests) does not start models, audio services, or FastAPI routes.
    """

    def __init__(self, srv: Any):
        self.srv = srv

    # ------------------------------------------------------------------ helpers
    def _llm_fields(self, llm_config: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        cfg = dict(llm_config or {})
        out: Dict[str, Any] = {}
        if cfg:
            out["llm"] = cfg
        if cfg.get("provider"):
            out["llm_provider"] = str(cfg.get("provider"))
        if cfg.get("model"):
            out["llm_model"] = str(cfg.get("model"))
        if cfg.get("base_url"):
            out["llm_base_url"] = str(cfg.get("base_url"))
        if cfg.get("api_key"):
            out["llm_api_key"] = str(cfg.get("api_key"))
        return out

    @staticmethod
    def _run(coro: Any) -> Any:
        return asyncio.run(coro)

    def _native_song_ready(self, model_id: str) -> Optional[bool]:
        fn = getattr(self.srv, "flash_native", None)
        if fn is None:
            return None
        try:
            root = fn.worker.root
            if not fn.runtime_present(root):
                return False
            if model_id == "flash_native":
                return bool(fn.FlashRecipe().inspect(root).get("ready"))
            if model_id == "yue2_native":
                return bool(fn.YueRecipe(model="yue2").inspect(root).get("ready"))
            if model_id == "step_native":
                return self._find_ready_step_recipe(fn, root) is not None
        except Exception:
            return False
        return False

    @staticmethod
    def _find_ready_step_recipe(fn: Any, root: Any) -> Any:
        for lm in ("4B", "0.6B"):
            for dit in ("xl-sft", "turbo", "sft", "xl-turbo"):
                for vae in ("official", "scragvae"):
                    try:
                        recipe = fn.StepRecipe(lm=lm, dit=dit, vae=vae)
                        if recipe.inspect(root).get("ready"):
                            return recipe
                    except Exception:
                        continue
        return None

    def _fallback_addon_song_model(self, native_model_id: str) -> str:
        addon_manager = getattr(self.srv, "addon_manager", None)
        candidates_map = {
            "flash_native": ("ace_music_f16", "ace_music", "ace_music_q4"),
            "step_native": ("ace_step_xl_sft_q8dit", "ace_step_xl_turbo_q8dit", "ace_step_q8", "ace_step_base_q8", "ace_step"),
            "yue2_native": ("yue2",),
        }
        if addon_manager is not None:
            for cid in candidates_map.get(native_model_id, ()):
                try:
                    if addon_manager.is_installed(cid):
                        return cid
                except Exception:
                    continue
        return "auto"

    @staticmethod
    def _parse_timesignature(raw: Any) -> Optional[int]:
        if raw is None or raw == "":
            return None
        try:
            text = str(raw).split("/", 1)[0].strip()
            val = int(text)
        except (TypeError, ValueError):
            return None
        return val if 2 <= val <= 12 else None

    def _run_native_song(
        self,
        model_id: str,
        data: Dict[str, Any],
        *,
        cancel_check: Optional[Callable[[], bool]] = None,
    ) -> Dict[str, Any]:
        srv = self.srv
        fn = srv.flash_native
        worker = fn.worker
        root = worker.root
        step_recipe = None
        launch_kwargs: Dict[str, Any] = {}
        if model_id == "yue2_native":
            launch_kwargs["yue2"] = True
        elif model_id == "step_native":
            step_recipe = self._find_ready_step_recipe(fn, root)
            if step_recipe is None:
                raise RuntimeError("原生 Step MLX 模型尚未安装")
            launch_kwargs["step"] = step_recipe
        if data.get("lora_path"):
            launch_kwargs["lora"] = str(data["lora_path"])
        if data.get("lora_scale") is not None:
            launch_kwargs["scale"] = float(data["lora_scale"])
        launch = fn.Launch(**launch_kwargs)

        caption = str(data.get("style_prompt") or "").strip()
        instrumental = bool(data.get("instrumental", False))
        lyrics = "" if instrumental else str(data.get("lyrics") or "")
        language = str(data.get("language") or "zh").strip()[:10] or "zh"
        duration: Optional[float] = None
        if data.get("duration_sec") is not None and float(data["duration_sec"]) > 0:
            raw_dur = float(data["duration_sec"])
            if model_id == "step_native":
                duration = float(min(600, max(10, math.ceil(raw_dur))))
            elif model_id == "yue2_native":
                duration = float(min(360, max(1, math.ceil(raw_dur))))
            else:
                duration = raw_dur
        seed = int(data["seed"]) if data.get("seed") is not None else None
        bpm = int(data["bpm"]) if data.get("bpm") is not None else None
        keyscale = str(data["keyscale"]).strip()[:32] if data.get("keyscale") else None
        timesignature = self._parse_timesignature(data.get("timesignature"))
        score = str(data["abc_score"]).strip() if data.get("abc_score") else None

        comp_kwargs: Dict[str, Any] = {
            "caption": caption,
            "lyrics": lyrics,
            "language": language,
            "duration": duration,
            "seed": seed,
            "bpm": bpm,
            "keyscale": keyscale,
            "timesignature": timesignature,
        }
        if model_id == "yue2_native":
            comp_kwargs["yue2"] = True
            if score:
                comp_kwargs["score"] = score
            comp = fn.Composition(**comp_kwargs)
            req_body = fn.yue_payload(comp)
        elif model_id == "step_native":
            comp_kwargs["step"] = step_recipe
            comp = fn.Composition(**comp_kwargs)
            req_body = fn.step_payload(comp)
        else:
            if score:
                comp_kwargs["score"] = score
            comp = fn.Composition(**comp_kwargs)
            req_body = comp.model_dump(
                exclude_none=True,
                exclude={
                    "yue2",
                    "yue2_cot",
                    "step",
                    "edit",
                    "retake",
                    "seconds",
                    "abc_prefix",
                    "source_song_url",
                },
            )

        activate = getattr(srv, "_activate_heavy_audio_slot", None)
        touch = getattr(srv, "_touch_heavy_activity", None)
        with srv.song_dispatch.admission():
            if callable(activate):
                activate("flash")
            worker.start(launch)

        # Wait for engine readiness outside admission() so stop/evict is never blocked by cold load.
        ready_deadline = time.monotonic() + 180.0
        while True:
            if cancel_check is not None and cancel_check():
                raise RuntimeError("原生歌曲生成已取消")
            if callable(touch):
                touch("flash")
            state = worker.poll_engine() or {}
            readiness = str(state.get("readiness") or "")
            if readiness == "ready":
                break
            if not worker.running() or readiness in ("failed", "error"):
                raise RuntimeError("原生歌曲引擎启动失败，请重试")
            if time.monotonic() >= ready_deadline:
                raise RuntimeError("原生歌曲引擎启动超时，请重试")
            time.sleep(0.5)

        with srv.song_dispatch.admission(), worker.lock:
            if callable(touch):
                touch("flash")
            worker.check()
            if worker.options is not None and (
                bool(launch.yue2) != bool(worker.options.yue2)
                or launch.step != worker.options.step
            ):
                raise RuntimeError("原生歌曲引擎已切换，请重试")
            created = worker.request("sessions", post=True, body=req_body)
            sid = str(created.get("id") or "")
            if not sid:
                raise RuntimeError("原生歌曲引擎未返回 session id")
            worker.sessions.add(sid)

        status = str(created.get("status") or "running")
        cancelled = False
        try:
            deadline = time.time() + 600.0
            while status not in ("complete", "stopped", "failed") and time.time() < deadline:
                if callable(touch):
                    touch("flash")
                if cancel_check is not None and cancel_check():
                    cancelled = True
                    try:
                        worker.request(f"sessions/{sid}/stop", post=True)
                    except Exception:
                        pass
                    break
                time.sleep(1.0)
                info = worker.request(f"sessions/{sid}")
                status = str(info.get("status") or "")
                if status == "failed":
                    err_msg = str(info.get("error") or "原生歌曲生成失败")
                    raise RuntimeError(err_msg)
        finally:
            worker.finish(sid)

        if cancelled:
            raise RuntimeError("原生歌曲生成已取消")
        if status not in ("complete", "stopped"):
            raise RuntimeError("原生歌曲生成超时")

        normalize_fn = None
        if callable(getattr(srv, "normalize_wav_loudness", None)):
            target_lufs = getattr(srv, "SONG_TARGET_LUFS", -9.5)
            limit_db = getattr(srv, "SONG_LIMIT_DB", -1.0)
            def normalize_fn(p: Path) -> Any:
                return srv.normalize_wav_loudness(
                    p, target_lufs=target_lufs, limit_db=limit_db, deess=False
                )
        saved = worker.save(sid, srv.SONGS_DIR, srv.probe_duration, normalize=normalize_fn)
        return {
            "ok": True,
            "id": saved.get("id") or f"flash-{sid}",
            "title": saved.get("title") or data.get("title") or "",
            "audio_url": saved.get("audioUrl") or "",
            "duration": float(saved.get("duration") or 0),
            "model_id": model_id,
            "style_prompt": saved.get("stylePrompt") or caption,
            "lyrics": data.get("lyrics") or "",
            "instrumental": instrumental,
            "language": language,
            "abc_score": saved.get("abcScore") or data.get("abc_score") or "",
        }

    # ------------------------------------------------------------------- status
    def engine_status(self) -> Dict[str, Any]:
        import os

        srv = self.srv
        registry = getattr(srv, "SONG_REGISTRY", {}) or {}
        addon_manager = getattr(srv, "addon_manager", None)
        engines: List[Dict[str, Any]] = []
        for model_id, spec in registry.items():
            spec = spec if isinstance(spec, dict) else {}
            runtime = str(spec.get("runtime") or "audiocpp")
            ready: Optional[bool] = None
            if runtime == "native":
                ready = self._native_song_ready(model_id)
            elif addon_manager is not None:
                try:
                    ready = bool(addon_manager.is_installed(model_id))
                except Exception:
                    ready = None
            engines.append(
                {
                    "id": model_id,
                    "family": spec.get("family") or model_id,
                    "runtime": runtime,
                    "edit": spec.get("edit") or "none",
                    "max_duration": spec.get("maxDuration") or 600,
                    "labels": spec.get("labels") or [model_id],
                    "ready": ready,
                }
            )
        addons: List[Dict[str, Any]] = []
        addon_ids = (
            "qwen3_asr",
            "qwen3_asr_1_7b",
            "voice_isolator",
            "mossformer2_se_48k",
            "mossformer2_sr_48k",
            "mel_band_roformer",
            "cosyvoice3_vc",
            "fish_s2_pro",
            "fish_s2_pro_bf16",
            "indextts25",
            "voxcpm2",
            "bs_roformer_6stem",
            "bs_roformer_6stem_f32",
            "sheetsage2",
            "muscriptor_large",
            "muscriptor_medium",
            "soulx_singer_svc",
            "soulx_singer_svc_f16",
            "soulx_singer_svs",
            "rosvot",
            "yingmusic_singer_plus",
            "yingmusic_singer_plus_f32",
            "vevo2",
            "seed_vc",
            "magenta_rt2",
            "magenta_rt3",
            "ace_step",
            "ace_step_q8",
            "ace_step_base_q8",
            "ace_step_xl_turbo_q8dit",
            "ace_step_xl_sft_q8dit",
            "ace_music",
            "ace_music_f16",
            "ace_music_q4",
            "yue2",
            "mulacover",
            "heartmula",
        )
        if addon_manager is not None:
            for aid in addon_ids:
                try:
                    addons.append({"id": aid, "installed": bool(addon_manager.is_installed(aid))})
                except Exception:
                    pass

        breeze_ready = False
        breeze_mgr = getattr(srv, "breeze_manager", None)
        if breeze_mgr is not None:
            try:
                breeze_ready = bool((breeze_mgr.get_status() or {}).get("ready"))
            except Exception:
                breeze_ready = False
        cosy_ready = False
        fish_ready = False
        indextts_ready = False
        voxcpm2_ready = False
        if addon_manager is not None:
            for attr_aid, name in (
                ("cosyvoice3_vc", "cosy"),
                ("indextts25", "indextts"),
                ("voxcpm2", "voxcpm2"),
            ):
                try:
                    val = bool(addon_manager.is_installed(attr_aid))
                except Exception:
                    val = False
                if name == "cosy":
                    cosy_ready = val
                elif name == "indextts":
                    indextts_ready = val
                elif name == "voxcpm2":
                    voxcpm2_ready = val
            try:
                fish_ready = bool(addon_manager.is_installed("fish_s2_pro")) or bool(addon_manager.is_installed("fish_s2_pro_bf16"))
            except Exception:
                fish_ready = False
        has_gemini_key = bool(os.environ.get("GEMINI_API_KEY", "").strip())
        default_tts_model = str(getattr(srv, "DEFAULT_GEMINI_TTS_MODEL", "gemini-3.8-flash-tts"))
        voice_engines = [
            {"id": "breeze-tts-2", "runtime": "local", "ready": breeze_ready, "streaming": True, "sample_rate": 24000},
            {"id": "cosyvoice3-tts", "runtime": "local", "ready": cosy_ready, "streaming": False},
            {"id": "fish-s2-pro", "runtime": "local", "ready": fish_ready, "streaming": True, "sample_rate": 44100},
            {"id": "indextts-2.5", "runtime": "local", "ready": indextts_ready, "streaming": False, "sample_rate": 22050},
            {"id": "voxcpm2", "runtime": "local", "ready": voxcpm2_ready, "streaming": True, "sample_rate": 48000},
            {"id": default_tts_model, "id_alias": "gemini-tts", "runtime": "cloud", "ready": has_gemini_key},
        ]

        sfx_ready = False
        sfx_models: List[str] = []
        sfx_mgr = getattr(srv, "sfx_manager", None)
        if sfx_mgr is not None:
            try:
                st = sfx_mgr.get_status() or {}
                sfx_ready = bool(st.get("ready"))
                raw_models = st.get("models")
                if isinstance(raw_models, list):
                    sfx_models = [str(m.get("id")) for m in raw_models if isinstance(m, dict) and m.get("installed")]
            except Exception:
                sfx_ready = False
        rt2_ready = False
        rt3_ready = False
        if addon_manager is not None:
            try:
                rt2_ready = bool(addon_manager.is_installed("magenta_rt2"))
                rt3_ready = bool(addon_manager.is_installed("magenta_rt3"))
            except Exception:
                pass
        sfx_engines = [
            {"id": "stable-audio", "runtime": "local", "ready": sfx_ready, "models": sfx_models, "audio_conditioned": True},
            {"id": "magenta_rt2", "runtime": "local", "ready": rt2_ready},
            {"id": "magenta_rt3", "runtime": "local", "ready": rt3_ready},
        ]

        local_llm_ready = False
        local_llm_mgr = getattr(srv, "local_llm_manager", None)
        if local_llm_mgr is not None:
            try:
                local_llm_ready = bool((local_llm_mgr.get_status() or {}).get("ready"))
            except Exception:
                local_llm_ready = False

        beat_tracker_ready = False
        bt_getter = getattr(srv, "_get_beat_tracker_manager", None)
        if callable(bt_getter):
            try:
                bt_mgr = bt_getter()
                if bt_mgr is not None and hasattr(bt_mgr, "get_status"):
                    bt_st = bt_mgr.get_status() or {}
                    beat_tracker_ready = bool(bt_st.get("ready") or bt_st.get("installed"))
            except Exception:
                beat_tracker_ready = False

        vevo2_ready = False
        seed_vc_ready = False
        if addon_manager is not None:
            try:
                vevo2_ready = bool(addon_manager.is_installed("vevo2"))
                seed_vc_ready = bool(addon_manager.is_installed("seed_vc"))
            except Exception:
                pass
        vc_engines = [
            {"id": "cosyvoice3", "ready": cosy_ready},
            {"id": "seed_vc", "ready": seed_vc_ready},
            {"id": "vevo2", "ready": vevo2_ready},
        ]
        song_ok = sum(1 for e in engines if e["ready"])
        voice_ok = sum(1 for e in voice_engines if e["ready"])
        sfx_ok = sum(1 for e in sfx_engines if e["ready"])
        return {
            "engines": engines,
            "addons": addons,
            "voice_engines": voice_engines,
            "vc_engines": vc_engines,
            "sfx_engines": sfx_engines,
            "local_llm_ready": local_llm_ready,
            "beat_tracker_ready": beat_tracker_ready,
            "has_gemini_key": has_gemini_key,
            "default_tts_model": default_tts_model,
            "summary": f"写歌 {song_ok}/{len(engines)} · 配音 {voice_ok}/{len(voice_engines)} · 音效 {sfx_ok}/{len(sfx_engines)} · 本地LLM {'就绪' if local_llm_ready else '未装'}",
        }

    # ------------------------------------------------------------------ compose
    def compose(self, *, llm_config: Optional[Dict[str, Any]] = None, **kwargs: Any) -> Dict[str, Any]:
        srv = self.srv
        SongAiComposeReq = getattr(srv, "SongAiComposeReq")
        explicit_language = bool(kwargs.get("language_explicit"))
        current = kwargs.get("current") if isinstance(kwargs.get("current"), dict) else None
        if "allow_language_infer" in kwargs and kwargs.get("allow_language_infer") is not None:
            allow_infer = bool(kwargs.get("allow_language_infer"))
        else:
            # Never let a Chinese refinement instruction flip an existing / explicit draft
            # language back to "zh" (Rule 13): infer only for brand-new, non-explicit drafts.
            allow_infer = current is None and not explicit_language
        req_fields = {
            "idea": str(kwargs.get("idea") or kwargs.get("instruction") or "")[:4000],
            "language": str(kwargs.get("language") or "zh")[:32],
            "allow_language_infer": allow_infer,
            "instrumental": bool(kwargs.get("instrumental")),
            "model_id": str(kwargs.get("model_id") or "ace_step")[:32],
            "instruction": str(kwargs.get("instruction") or "")[:2000],
            "current": current,
            "history": [str(h)[:500] for h in (kwargs.get("history") or [])][:8] if isinstance(kwargs.get("history"), list) else [],
            "inspiration": kwargs.get("inspiration") if isinstance(kwargs.get("inspiration"), dict) else None,
            "section_target": kwargs.get("section_target") or None,
        }
        req_fields.update(self._llm_fields(llm_config))
        req = SongAiComposeReq(**req_fields)
        result = srv.api_music_song_ai_compose(req)
        if not isinstance(result, dict) or not result.get("ok"):
            raise RuntimeError("写词后端没有返回成功结果")
        draft = {
            k: result.get(k)
            for k in ("title", "style_prompt", "lyrics", "bpm", "keyscale", "timesignature", "duration_sec", "language", "instrumental", "abc_score")
            if k in result
        }
        return {
            "ok": True,
            "draft": draft,
            "provider": result.get("provider") or result.get("engine") or "",
            "reply_note": result.get("reply_note") or "",
        }

    # ----------------------------------------------------------------- generate
    def generate(
        self,
        *,
        payload: Dict[str, Any],
        llm_config: Optional[Dict[str, Any]] = None,
        cancel_check: Optional[Callable[[], bool]] = None,
    ) -> Dict[str, Any]:
        srv = self.srv
        MusicSongReq = getattr(srv, "MusicSongReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None}
        if not data.get("style_prompt"):
            raise ValueError("style_prompt is required")
        model_id = str(data.get("model_id") or "").strip()
        route = str(data.get("route") or "text2music").strip()
        if model_id in {"flash_native", "step_native", "yue2_native"}:
            if route == "text2music" and self._native_song_ready(model_id):
                result = self._run_native_song(model_id, data, cancel_check=cancel_check)
                if not result.get("audio_url"):
                    raise RuntimeError("原生生成引擎没有返回音频地址")
                return result
            data["model_id"] = self._fallback_addon_song_model(model_id)
        # Filter to accepted MusicSongReq fields so UI/LoRA/native extras never trigger 422.
        valid_fields = getattr(MusicSongReq, "model_fields", None)
        if isinstance(valid_fields, dict):
            data = {k: v for k, v in data.items() if k in valid_fields}
        else:
            for key in ("sampler", "steps", "extra", "requested_duration", "draft", "lora_path", "lora_scale"):
                data.pop(key, None)
        req = MusicSongReq(**data)
        result = self._run(srv.api_music_song(req))
        if not isinstance(result, dict):
            raise RuntimeError("生成后端返回格式无效")
        if not result.get("audio_url"):
            raise RuntimeError("生成后端没有返回音频地址")
        return result

    # ------------------------------------------------------------------- align
    def align_lyrics(self, *, audio_url: str, lyrics: str = "", duration: float = 0.0, language: str = "zh", llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        AlignReq = getattr(srv, "MusicSongAlignLyricsReq")
        req = AlignReq(audio_url=audio_url, lyrics=lyrics or "", duration=float(duration or 0.0), language=str(language or "zh")[:32])
        result = self._run(srv.api_music_song_align_lyrics(req))
        return result if isinstance(result, dict) else {"mode": "estimated", "timings": []}

    # ----------------------------------------------------------------- separate
    def separate(self, *, audio_url: str, mode: str = "auto", llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "SongSeparateReq")
        result = srv.api_music_song_separate(Req(audio_url=audio_url, mode=mode))
        return result if isinstance(result, dict) else {}

    # ---------------------------------------------------------------- transcribe
    def transcribe(self, *, audio_url: str, llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "ScoreTranscribeReq")
        result = self._run(srv.api_music_score_transcribe(Req(audio_url=audio_url)))
        return result if isinstance(result, dict) else {}

    def transcribe_midi(
        self,
        *,
        audio_url: str,
        instruments: str = "",
        model_id: str = "muscriptor_large",
        llm_config: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "ScoreTranscribeMidiReq")
        result = self._run(
            srv.api_music_score_transcribe_midi(
                Req(audio_url=audio_url, instruments=instruments or "", model_id=model_id or "muscriptor_large")
            )
        )
        return result if isinstance(result, dict) else {}

    def analyze_beats(self, *, audio_url: str, llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "MusicAnalyzeBeatsReq")
        result = self._run(srv.api_music_analyze_beats(Req(audio_url=audio_url)))
        return result if isinstance(result, dict) else {}

    def singing_svs(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "MusicSingingSvsReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        result = self._run(srv.api_music_singing_svs(Req(**data)))
        return result if isinstance(result, dict) else {}

    # --------------------------------------------------------------- fix lyrics
    def fix_lyrics(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "SongFixLyricsReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        req = Req(**data)
        result = self._run(srv.api_music_song_fix_lyrics(req))
        return result if isinstance(result, dict) else {}

    # ------------------------------------------------------------------ repaint
    def repaint(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        duration = 0.0
        source = payload.get("source_song_url") or ""
        try:
            duration = float(self.srv.probe_duration(self.srv.resolve_local_audio(source)) or 0.0)
        except Exception:
            duration = 0.0
        song_payload: Dict[str, Any] = {
            "style_prompt": str(payload.get("style_prompt") or "").strip() or "expressive pop arrangement, clear vocals",
            "lyrics": str(payload.get("lyrics") or ""),
            "instrumental": bool(payload.get("instrumental", False)),
            "route": "repaint",
            "source_song_url": source,
            "repainting_start": float(payload.get("start_sec") or 0.0),
            "repainting_end": float(payload.get("end_sec") or 0.0),
            "duration_sec": max(10.0, min(600.0, duration or 60.0)),
        }
        for field in ("language", "model_id", "bpm", "keyscale", "timesignature", "repaint_strength"):
            val = payload.get(field)
            if val is not None and val != "":
                song_payload[field] = val
        return self.generate(payload=song_payload, llm_config=llm_config)

    # ------------------------------------------------------------------- extend
    def extend(self, *, audio_url: str, target_duration_sec: Optional[float] = None, goal: str = "auto", lyrics: str = "", style_prompt: str = "", language: str = "zh", duration: float = 0.0, llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        orig_dur = float(duration or 0.0)
        if orig_dur <= 0:
            try:
                orig_dur = float(srv.probe_duration(srv.resolve_local_audio(audio_url)) or 0.0)
            except Exception:
                orig_dur = 120.0
        target = float(target_duration_sec or (orig_dur + 60.0))
        target = max(orig_dur + 10.0, min(600.0, target))
        extended_lyrics = lyrics
        if lyrics.strip():
            ExtendReq = getattr(srv, "SongExtendLyricsReq")
            fields = {
                "lyrics": lyrics,
                "style_prompt": style_prompt or "",
                "orig_duration": orig_dur,
                "target_duration": target,
                "language": language or "zh",
                "goal": goal if goal in ("auto", "section", "full", "outro") else "auto",
            }
            fields.update(self._llm_fields(llm_config))
            ext = srv.api_music_song_extend_lyrics(ExtendReq(**fields))
            extended_lyrics = str((ext or {}).get("extended_lyrics") or lyrics)
        payload = {
            "style_prompt": str(style_prompt or "").strip() or "extended arrangement with natural continuation",
            "lyrics": extended_lyrics,
            "route": "extend",
            "source_song_url": audio_url,
            "instrumental": not bool(extended_lyrics.strip()),
            "duration_sec": target,
        }
        return self.generate(payload=payload, llm_config=llm_config)

    # ----------------------------------------------------------------- ai cover
    def ai_cover(
        self,
        *,
        audio_url: str,
        voice_id: str = "",
        voice_audio_url: str = "",
        mode: str = "",
        engine: str = "",
        style_ref_url: str = "",
        prosody_ref_url: str = "",
        style_ref_text: str = "",
        vevo2_route: str = "singing_style_conversion",
        use_prosody_code: bool = True,
        source_shift_steps: int = 0,
        lyrics: str = "",
        reference_text: str = "",
        lyric_alignment: str = "sentence_level",
        lyric_segments_json: str = "",
        llm_config: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        srv = self.srv
        if not voice_id and not voice_audio_url:
            raise ValueError("AI 翻唱需要 voice_id 或 voice_audio_url")
        eff_mode = (mode or "").strip().lower()
        if eff_mode not in ("svc", "lyric_cover"):
            addon_manager = getattr(srv, "addon_manager", None)
            soulx_ok = False
            ying_ok = False
            cover_pref = ""
            if addon_manager is not None:
                try:
                    soulx_ok = bool(addon_manager.is_installed("soulx_singer_svc"))
                    ying_ok = bool(addon_manager.is_installed("yingmusic_singer_plus"))
                    st = addon_manager.get_status() or {}
                    cover_pref = str(st.get("cover_model") or "")
                except Exception:
                    pass
            if ying_ok and (not soulx_ok or cover_pref == "yingmusic_singer_plus" or bool((lyrics or "").strip())):
                eff_mode = "lyric_cover"
            else:
                eff_mode = "svc"
        cover = getattr(srv, "api_music_cover")
        result = self._run(
            cover(
                source_audio=None,
                source_audio_url=audio_url,
                target_voice_audio_url=voice_audio_url,
                target_voice_id=voice_id,
                mode=eff_mode,
                engine=engine or "",
                style_ref_url=style_ref_url or "",
                style_ref_audio=None,
                prosody_ref_url=prosody_ref_url or "",
                prosody_ref_audio=None,
                style_ref_text=style_ref_text or "",
                vevo2_route=vevo2_route or "singing_style_conversion",
                use_prosody_code="true" if use_prosody_code else "false",
                source_shift_steps=int(source_shift_steps or 0),
                lyrics=lyrics or "",
                reference_text=reference_text or "",
                lyric_alignment=lyric_alignment or "sentence_level",
                lyric_segments_json=lyric_segments_json or "",
                preserve_accompaniment="true",
                auto_pitch_shift="true",
                pitch_shift=0,
                vocal_gain_db=2.5,
                vocal_polish="true",
                num_steps=36,
                guidance_scale=1.8,
                seed=None,
                source_start_sec=None,
                source_end_sec=None,
            )
        )
        out = dict(result) if isinstance(result, dict) else {}
        # Preserve the effective cover mode (svc vs lyric_cover) so history never hardcodes svc.
        out.setdefault("mode", eff_mode)
        return out

    # ------------------------------------------------------------------ audio
    def resolve_audio_path(self, *, audio_url: str, llm_config: Optional[Dict[str, Any]] = None) -> Optional[str]:
        try:
            p = self.srv.resolve_local_audio(audio_url)
            return str(p) if p and Path(p).is_file() else None
        except Exception:
            return None
    # ------------------------------------------------------------ voice (配音台)
    def synthesize_voice(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "SynthesizeReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        validator = getattr(srv, "validate_speech_model", None)
        if callable(validator) and data.get("model"):
            data["model"] = validator(str(data["model"]), context="agent.synthesize_voice")
        eff_model = str(data.get("model") or "")
        local_models = getattr(srv, "LOCAL_SPEECH_MODELS", frozenset({"breeze-tts-2", "cosyvoice3-tts", "fish-s2-pro", "indextts-2.5", "voxcpm2"}))
        if eff_model == "cosyvoice3-tts":
            for breeze_only in ("guidance_scale", "polyphone_fixes", "tight_rhythm"):
                data.pop(breeze_only, None)
        elif eff_model and eff_model not in local_models:
            for local_only in (
                "guidance_scale",
                "polyphone_fixes",
                "tight_rhythm",
                "speed",
                "seed",
                "emotion_text",
                "emotion_audio_url",
                "emotion_vector",
                "emotion_alpha",
                "duration_scale",
                "ultimate_clone",
                "prefer_bf16",
            ):
                data.pop(local_only, None)
        req = Req(**data)
        result = srv.api_synthesize(req)
        return result if isinstance(result, dict) else {}

    def voice_convert(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        payload = payload or {}
        seed = payload.get("seed")
        result = srv.api_vc_convert(
            source_audio=None,
            source_audio_url=str(payload.get("source_audio_url") or ""),
            target_voice_audio_url=str(payload.get("target_voice_audio_url") or ""),
            target_voice_id=str(payload.get("target_voice_id") or ""),
            speed=float(payload.get("speed") or 1.0),
            num_inference_steps=int(payload.get("num_inference_steps") or 10),
            seed=str(seed) if seed not in (None, "") else None,
            preclean=str(payload.get("preclean") or "false"),
            engine=str(payload.get("engine") or "cosyvoice3"),
            vc_route=str(payload.get("vc_route") or ""),
            voice_anonymization=bool(payload.get("voice_anonymization", False)),
            intelligibility_guidance_scale=float(
                payload["intelligibility_guidance_scale"]
                if payload.get("intelligibility_guidance_scale") is not None
                else 0.7
            ),
            similarity_guidance_scale=float(
                payload["similarity_guidance_scale"]
                if payload.get("similarity_guidance_scale") is not None
                else 0.7
            ),
            auto_f0_adjust=bool(payload.get("auto_f0_adjust", False)),
            semitone_shift=int(payload.get("semitone_shift") or 0),
            prosody_ref_url=str(payload.get("prosody_ref_url") or ""),
            prosody_ref_audio=None,
            style_ref_url=str(payload.get("style_ref_url") or ""),
            style_ref_audio=None,
            target_text=str(payload.get("target_text") or ""),
            style_ref_text=str(payload.get("style_ref_text") or ""),
            use_prosody_code=payload.get("use_prosody_code"),
            use_pitch_shift=payload.get("use_pitch_shift"),
            denoise_engine=str(payload.get("denoise_engine") or "voice_isolator"),
            lora_path=str(payload.get("lora_path") or ""),
            lora_scale=float(payload["lora_scale"] if payload.get("lora_scale") is not None else 1.0),
        )
        return result if isinstance(result, dict) else {}

    def direct_longform_script(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "DirectorReq")
        payload = payload or {}
        req = Req(
            instruction=str(payload.get("instruction") or ""),
            project=dict(payload.get("project") or {}),
            llm_config=dict(llm_config or payload.get("llm_config") or {}) or None,
        )
        result = srv.api_director(req)
        return result if isinstance(result, dict) else {}

    def patch_adr_segment(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "AdrPatchReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        req = Req(**data)
        result = srv.api_adr_patch(req)
        return result if isinstance(result, dict) else {}

    def design_voice(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "VoiceDesignReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        if llm_config and "llm_config" in Req.model_fields:
            data["llm_config"] = dict(llm_config)
        req = Req(**data)
        result = srv.api_voice_design(req)
        return result if isinstance(result, dict) else {}

    def clone_voice(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        import uuid

        srv = self.srv
        payload = payload or {}
        source = str(payload.get("source_audio_url") or "").strip()
        if not source:
            raise ValueError("克隆音色缺少参考音频")
        try:
            path = Path(srv.resolve_local_audio(source))
        except Exception as exc:
            raise ValueError(f"无法定位参考音频：{source}") from exc
        if not path.is_file():
            raise ValueError("参考音频文件不存在")
        req_model = str(payload.get("model") or "").strip()
        breeze_ready = False
        cosy_ready = False
        breeze_mgr = getattr(srv, "breeze_manager", None)
        addon_mgr = getattr(srv, "addon_manager", None)
        if breeze_mgr is not None:
            try:
                breeze_ready = bool((breeze_mgr.get_status() or {}).get("ready"))
            except Exception:
                pass
        if addon_mgr is not None:
            try:
                cosy_ready = bool(addon_mgr.is_installed("cosyvoice3_vc"))
            except Exception:
                pass
        use_cosy = req_model == "cosyvoice3-tts" or (not req_model and not breeze_ready and cosy_ready)
        if use_cosy and hasattr(srv, "cosyvoice3_tts_call"):
            vid = uuid.uuid4().hex[:8]
            lang = str(payload.get("language_code") or "zh-CN")
            display_name = str(payload.get("display_name") or "CosyVoice3 Clone").strip()
            ref_wav = srv.VOICES_DIR / f"cosy_ref_{vid}.wav"
            prev_wav = srv.VOICES_DIR / f"cosy_prev_{vid}.wav"
            max_sec = int(getattr(srv, "BREEZE_MAX_REF_SEC", 30))
            srv.run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(path), "-t", str(max_sec), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_wav)],
                err_prefix="Failed to normalize CosyVoice3 reference audio",
            )
            denoise_eng = str(payload.get("denoise_engine") or "").strip().lower()
            if denoise_eng and hasattr(srv, "_preclean_ref_wav_inplace"):
                srv._preclean_ref_wav_inplace(ref_wav, denoise_eng, target_sr=24000, strict_mossformer=True)
            srv.normalize_wav_loudness(ref_wav)
            resolved_ref = str(payload.get("ref_text") or "").strip()
            asr_warning = ""
            if not resolved_ref:
                try:
                    segs, _, asr_warning = srv.transcribe_audio_with_warning(ref_wav, lang, "auto")
                    resolved_ref = " ".join(s["text"].strip() for s in segs if s.get("text")).strip()
                except Exception as exc:
                    ref_wav.unlink(missing_ok=True)
                    raise ValueError(f"自动识别参考音频台词失败：{exc}") from exc
            audition = str(payload.get("sample_text") or "").strip() or (
                "有些故事，不需要大声宣讲，时间会替它说话。"
                if lang.lower().startswith("zh")
                else "Every great story begins with a voice that feels unmistakably real."
            )
            ref_url = f"/workspace_audio/voices/{ref_wav.name}"
            try:
                wav_bytes = srv.cosyvoice3_tts_call(
                    audition,
                    style=str(payload.get("instructions") or "").strip(),
                    ref_audio_url=ref_url,
                    ref_text=resolved_ref,
                    speed=float(payload["speed"]) if payload.get("speed") is not None else 1.0,
                    seed=int(payload["seed"]) if payload.get("seed") is not None else None,
                )
                prev_wav.write_bytes(wav_bytes)
                srv.normalize_wav_loudness(prev_wav)
            except Exception:
                ref_wav.unlink(missing_ok=True)
                prev_wav.unlink(missing_ok=True)
                raise
            return {
                "ok": True,
                "voice_id": f"cosy_clone_{vid}",
                "display_name": display_name,
                "language_code": lang,
                "ref_audio": ref_url,
                "ref_text": resolved_ref,
                "asr_warning": asr_warning,
                "preview_url": f"/workspace_audio/voices/{prev_wav.name}",
                "duration": srv.probe_duration(prev_wav),
                "model": "cosyvoice3-tts",
            }
        from starlette.datastructures import UploadFile

        with path.open("rb") as fh:
            upload = UploadFile(filename=path.name, file=fh)
            result = srv.api_breeze_clone_voice(
                display_name=str(payload.get("display_name") or "克隆声优"),
                language_code=str(payload.get("language_code") or "zh-CN"),
                ref_text=str(payload.get("ref_text") or ""),
                instructions=str(payload.get("instructions") or ""),
                sample_text=str(payload.get("sample_text") or ""),
                guidance_scale=payload.get("guidance_scale"),
                seed=payload.get("seed"),
                asr_engine="auto",
                preclean=payload.get("preclean"),
                denoise_engine=str(payload.get("denoise_engine") or ""),
                source_audio=upload,
            )
        return result if isinstance(result, dict) else {}

    def save_voice(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        payload = payload or {}
        voice = payload.get("voice") if isinstance(payload.get("voice"), dict) else payload
        result = srv.api_voice_library_save(dict(voice))
        return result if isinstance(result, dict) else {}

    def remix_voice(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "RemixReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        if llm_config and "llm_config" in Req.model_fields:
            data["llm_config"] = dict(llm_config)
        req = Req(**data)
        result = srv.api_voice_remix(req)
        return result if isinstance(result, dict) else {}

    def cast_arena(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "CastArenaReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        if llm_config and "llm_config" in Req.model_fields:
            data["llm_config"] = dict(llm_config)
        req = Req(**data)
        result = srv.api_cast_arena(req)
        return result if isinstance(result, dict) else {}

    def pick_cast_winner(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "ArenaPickReq")
        payload = payload or {}
        req = Req(
            winner_id=str(payload.get("winner_id") or ""),
            reject_ids=[str(x) for x in (payload.get("reject_ids") or []) if str(x)],
        )
        result = srv.api_arena_pick(req)
        return result if isinstance(result, dict) else {}

    def delete_voice(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        payload = payload or {}
        voice_id = str(payload.get("voice_id") or "").strip()
        if not voice_id:
            raise ValueError("删除音色缺少 voice_id")
        if "local" in payload and payload.get("local") is not None:
            local = bool(payload.get("local"))
        else:
            # voice_saved_* are locally saved takes; only other voice_* ids are Gemini Cloud.
            local = voice_id.startswith("voice_saved_") or not voice_id.startswith("voice_")
        if not local:
            result = srv.api_voice_delete(voice_id)
            return result if isinstance(result, dict) else {"ok": True, "deleted_id": voice_id, "local": False}
        # Fail loudly (Rule 5): a failed library write must surface instead of claiming success.
        result = srv.api_voice_library_delete(voice_id)
        out = dict(result) if isinstance(result, dict) else {"ok": True, "deleted_id": voice_id}
        out["local"] = True
        return out

    def tts_dialogue(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "DialogueSynthesizeReq")
        Turn = getattr(srv, "DialogueTurn")
        payload = payload or {}
        turns = []
        for item in payload.get("turns") or []:
            if not isinstance(item, dict):
                continue
            fields = {k: v for k, v in item.items() if v is not None and k in Turn.model_fields}
            turns.append(Turn(**fields))
        model = str(payload.get("model") or getattr(srv, "DEFAULT_GEMINI_TTS_MODEL", "gemini-3.8-flash-tts"))
        validator = getattr(srv, "validate_speech_model", None)
        if callable(validator):
            model = validator(model, context="agent.tts_dialogue")
        req_kwargs: Dict[str, Any] = {
            "model": model,
            "turns": turns,
            "prefer_native": bool(payload.get("prefer_native", True)),
        }
        if "single_pass_dialogue" in Req.model_fields:
            req_kwargs["single_pass_dialogue"] = bool(payload.get("single_pass_dialogue", True))
        if "lora_path" in Req.model_fields and payload.get("lora_path"):
            req_kwargs["lora_path"] = str(payload["lora_path"])
        if "lora_scale" in Req.model_fields and payload.get("lora_scale") is not None:
            req_kwargs["lora_scale"] = float(payload["lora_scale"])
        req = Req(**req_kwargs)
        result = srv.api_tts_dialogue(req)
        if isinstance(result, dict):
            return result
        if hasattr(result, "__await__"):
            return self._run(result)
        return {}

    def export_voice(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "SongExportReq")
        payload = payload or {}
        req = Req(
            audio_url=str(payload.get("audio_url") or ""),
            format=str(payload.get("format") or "wav"),
            title=str(payload.get("title") or "sonora_voice"),
            save_to_export_dir=True,
        )
        result = srv.api_music_song_export(req)
        if isinstance(result, dict):
            return result
        return {}

    # -------------------------------------------------------------- sfx (音效)
    def generate_sfx(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "SfxGenerateReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        if llm_config and "llm" in Req.model_fields:
            data["llm"] = dict(llm_config)
        req = Req(**data)
        result = srv.api_sfx_generate(req)
        return result if isinstance(result, dict) else {}

    def mix_sfx(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "BackingMixReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        req = Req(**data)
        result = srv.api_sfx_mix(req)
        return result if isinstance(result, dict) else {}

    def postprocess_sfx(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "SfxPostprocessReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        req = Req(**data)
        result = srv.api_sfx_postprocess(req)
        return result if isinstance(result, dict) else {}

    def duck_mix_voice_bgm(self, *, payload: Dict[str, Any], llm_config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        srv = self.srv
        Req = getattr(srv, "SfxDuckMixReq")
        data = {k: v for k, v in (payload or {}).items() if v is not None and k in Req.model_fields}
        req = Req(**data)
        result = srv.api_sfx_duck_mix(req)
        return result if isinstance(result, dict) else {}
