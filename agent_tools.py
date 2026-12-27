"""Typed tool layer for the Sonora Producer Agent.

Every capability the Agent may use is declared here with a JSON-schema-like
parameter contract, a side-effect level and a single normalized envelope:
    {ok, summary, data, artifacts, state_patch, verification, suggestions, ...}
The runtime never edits Agent state directly from model output; only a tool's
``state_patch`` is merged after the tool succeeds, which keeps LLM behavior
observable and reversible.
"""

from __future__ import annotations

import inspect
import logging
import re
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional

from agent_store import AgentStore, _text_tokens
from agent_verifier import compare_takes as _compare_takes_impl
from agent_verifier import verify_generation, verify_voice, verify_sfx


class ToolError(Exception):
    def __init__(self, message: str, *, code: str = "tool_error", retryable: bool = False):
        super().__init__(message)
        self.code = code
        self.retryable = retryable
        self.message = message


DEFAULT_SPEECH_MODEL_IDS = frozenset({
    "breeze-tts-2",
    "cosyvoice3-tts",
    "fish-s2-pro",
    "indextts-2.5",
    "voxcpm2",
    "gemini-3.8-flash-tts",
    "gemini-3.8-flash-lite-tts",
})


def _allowed_speech_models(ctx: "ToolContext") -> set[str]:
    allowed = set(DEFAULT_SPEECH_MODEL_IDS)
    raw = ctx.context.get("speech_models") if isinstance(ctx.context, dict) else None
    if isinstance(raw, list):
        allowed.update(str(x).strip() for x in raw if str(x).strip())
    return allowed


def _resolve_voice_model(ctx: "ToolContext", requested: Any = None, *, default: str = "gemini-3.8-flash-tts") -> str:
    raw = ""
    if requested is not None and str(requested).strip():
        raw = str(requested).strip()
    elif isinstance(ctx.context, dict):
        for key in ("voice_model", "default_model", "default_tts_model"):
            val = ctx.context.get(key)
            if isinstance(val, str) and val.strip():
                raw = val.strip()
                break
    if not raw:
        raw = default
    if raw not in _allowed_speech_models(ctx):
        raise ToolError(f"不支持的配音模型：{raw}", code="invalid_model")
    return raw


@dataclass
class ToolContext:
    store: AgentStore
    backend: Any = None
    context: Dict[str, Any] = field(default_factory=dict)
    state: Dict[str, Any] = field(default_factory=dict)
    run_id: str = ""
    session_id: str = ""
    llm_config: Optional[Dict[str, Any]] = None
    cancel_check: Callable[[], bool] = lambda: False
    emit: Callable[[str, Dict[str, Any]], None] = lambda _t, _p: None


@dataclass
class ToolSpec:
    name: str
    description: str
    parameters: Dict[str, Any]
    handler: Callable[[ToolContext, Dict[str, Any]], Dict[str, Any]]
    side_effect: str = "read"  # read | write | expensive | destructive
    requires_approval: bool = False
    retryable: bool = False
    max_attempts: int = 1

    def public(self) -> Dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "parameters": self.parameters,
            "side_effect": self.side_effect,
            "requires_approval": self.requires_approval,
            "retryable": self.retryable,
        }


def _schema(properties: Optional[Dict[str, Any]] = None, required: Optional[List[str]] = None) -> Dict[str, Any]:
    out: Dict[str, Any] = {"type": "object", "properties": properties or {}}
    if required:
        out["required"] = required
    return out


def _ok(summary: str, *, data: Any = None, artifacts: Optional[List[Dict[str, Any]]] = None, state_patch: Optional[Dict[str, Any]] = None, verification: Optional[Dict[str, Any]] = None, suggestions: Optional[List[str]] = None, **extra: Any) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "ok": True,
        "summary": summary,
        "data": data if data is not None else {},
        "artifacts": artifacts or [],
        "state_patch": state_patch or {},
        "verification": verification,
        "suggestions": suggestions or [],
    }
    out.update(extra)
    return out


def _fail(summary: str, *, code: str = "tool_error", retryable: bool = False, data: Any = None, suggestions: Optional[List[str]] = None, **extra: Any) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "ok": False,
        "summary": summary,
        "code": code,
        "retryable": bool(retryable),
        "data": data if data is not None else {},
        "artifacts": [],
        "state_patch": {},
        "verification": None,
        "suggestions": suggestions or [],
    }
    out.update(extra)
    return out


def _has_backend(ctx: ToolContext, name: str) -> bool:
    return callable(getattr(ctx.backend, name, None))


def _call_backend(ctx: ToolContext, name: str, **kwargs: Any) -> Any:
    fn = getattr(ctx.backend, name, None)
    if not callable(fn):
        raise ToolError(f"后端未提供 {name} 能力", code="backend_unavailable", retryable=False)
    try:
        sig = inspect.signature(fn)
        if not any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()):
            accepted = {k: v for k, v in kwargs.items() if k in sig.parameters}
            kwargs = accepted
    except (TypeError, ValueError):
        pass
    if ctx.llm_config is not None:
        try:
            sig = inspect.signature(fn)
            if "llm_config" in sig.parameters or any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()):
                kwargs.setdefault("llm_config", ctx.llm_config)
        except (TypeError, ValueError):
            pass
    return fn(**kwargs)


def _songs(ctx: ToolContext) -> List[Dict[str, Any]]:
    songs = ctx.context.get("songs")
    if isinstance(songs, list):
        return [s for s in songs if isinstance(s, dict)]
    state_songs = ctx.state.get("songs")
    return state_songs if isinstance(state_songs, list) else []


def _find_song(ctx: ToolContext, song_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
    songs = _songs(ctx)
    target_id = str(song_id or ctx.context.get("active_song_id") or "").strip()
    if target_id:
        for song in songs:
            if str(song.get("id") or song.get("song_id") or "") == target_id:
                return song
        # A caller may pass an audio URL or title directly.
        for song in songs:
            if target_id in {str(song.get("audio_url") or ""), str(song.get("title") or "")}:
                return song
    active = ctx.context.get("active_song_id")
    if active:
        for song in songs:
            if str(song.get("id") or "") == str(active):
                return song
    return songs[0] if songs else None


def _fresh_last_generation(ctx: ToolContext) -> Optional[Dict[str, Any]]:
    """Return ``last_generation`` only when it was produced inside this run.

    ``state.last_generation`` is seeded from the board context at run start; a value that
    differs from the context snapshot is a fresh take this run created.
    """
    last = ctx.state.get("last_generation")
    if not isinstance(last, dict):
        return None
    url = str(last.get("audio_url") or last.get("url") or "").strip()
    if not url:
        return None
    seeded = ctx.context.get("last_generation") if isinstance(ctx.context, dict) else None
    seeded_url = str((seeded or {}).get("audio_url") or (seeded or {}).get("url") or "").strip() if isinstance(seeded, dict) else ""
    return last if url != seeded_url else None


def _resolve_audio(ctx: ToolContext, args: Dict[str, Any], *, consumer: bool = True) -> Dict[str, Any]:
    """Resolve the audio a song-board tool should operate on.

    Priority: explicit ``audio_url`` / ``song_id`` → (evaluators) a take generated in this
    run → (consumers) attached board media ``context.source_audio_url`` → the active song →
    ``last_generation`` → the newest library song. Attached media must win over an
    unrelated ``songs[0]`` so AI Cover / stems / transcription never silently run on the
    wrong song (Rule 13).
    """
    audio_url = str(args.get("audio_url") or "").strip()
    song_id = str(args.get("song_id") or "").strip()
    song: Optional[Dict[str, Any]] = None
    if song_id:
        song = _find_song(ctx, song_id)
        if song and not audio_url:
            audio_url = str(song.get("audio_url") or song.get("url") or "").strip()
    if not audio_url and not consumer:
        fresh = _fresh_last_generation(ctx)
        if fresh:
            audio_url = str(fresh.get("audio_url") or fresh.get("url") or "").strip()
    if not audio_url and consumer:
        for ctx_key in ("source_audio_url", "vc_source_url"):
            attached = ctx.context.get(ctx_key) if isinstance(ctx.context, dict) else None
            if isinstance(attached, str) and attached.strip():
                audio_url = attached.strip()
                break
    if not audio_url and not song_id:
        song = _find_song(ctx, None)
        if song:
            audio_url = str(song.get("audio_url") or song.get("url") or "").strip()
    if not audio_url:
        last = ctx.state.get("last_generation")
        if isinstance(last, dict):
            audio_url = str(last.get("audio_url") or last.get("url") or "").strip()
    if not song_id and song and audio_url and audio_url not in {str(song.get("audio_url") or ""), str(song.get("url") or "")}:
        song = None
    attached_url = str(ctx.context.get("source_audio_url") or "").strip() if isinstance(ctx.context, dict) else ""
    duration = 0.0
    if song:
        try:
            duration = float(song.get("duration") or song.get("duration_sec") or 0.0)
        except (TypeError, ValueError):
            duration = 0.0
    if duration <= 0 and audio_url and audio_url == attached_url:
        try:
            duration = float(ctx.context.get("source_duration") or ctx.context.get("source_audio_duration") or 0.0)
        except (TypeError, ValueError):
            duration = 0.0
    elif duration <= 0:
        last = ctx.state.get("last_generation")
        if isinstance(last, dict):
            try:
                duration = float(last.get("duration") or last.get("duration_sec") or 0.0)
            except (TypeError, ValueError):
                duration = 0.0
    return {
        "audio_url": audio_url,
        "song_id": song_id or (str(song.get("id") or "") if song else ""),
        "song": song,
        "duration": duration,
    }


def _draft_lyrics(draft: Optional[Dict[str, Any]]) -> str:
    if not isinstance(draft, dict):
        return ""
    for key in ("lyrics", "lyric_text", "text"):
        val = draft.get(key)
        if isinstance(val, str) and val.strip():
            return val
    sections = draft.get("sections")
    if isinstance(sections, list):
        lines: List[str] = []
        for sec in sections:
            if not isinstance(sec, dict):
                continue
            tag = str(sec.get("type") or sec.get("name") or "").strip()
            if tag:
                lines.append(f"[{tag}]")
            for line in sec.get("lines") or []:
                if isinstance(line, str) and line.strip():
                    lines.append(line.strip())
                elif isinstance(line, dict) and isinstance(line.get("text"), str):
                    lines.append(line["text"].strip())
            lines.append("")
        return "\n".join(lines).strip()
    return ""


def _draft_summary(draft: Any) -> Dict[str, Any]:
    if not isinstance(draft, dict):
        return {"present": False}
    lyrics = _draft_lyrics(draft)
    return {
        "present": True,
        "title": str(draft.get("title") or "")[:120],
        "style_prompt": str(draft.get("style_prompt") or draft.get("style") or "")[:400],
        "language": str(draft.get("language") or ""),
        "instrumental": bool(draft.get("instrumental")),
        "bpm": draft.get("bpm"),
        "duration_sec": draft.get("duration_sec"),
        "lyrics_preview": lyrics[:500],
        "lyrics_chars": len(lyrics),
    }


# --------------------------------------------------------------------------- tools
def tool_inspect_engine(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    if _has_backend(ctx, "engine_status"):
        data = _call_backend(ctx, "engine_status") or {}
    else:
        data = ctx.context.get("engines") or ctx.state.get("engines") or {"engines": [], "note": "未提供引擎状态快照"}
    if isinstance(data, dict):
        engines = data.get("engines") if isinstance(data.get("engines"), list) else []
        ready = [e for e in engines if isinstance(e, dict) and e.get("ready", True)]
    else:
        engines, ready = [], []
    summary = f"已读取引擎状态：{len(ready)}/{len(engines)} 可用" if engines else "已读取引擎状态"
    return _ok(summary, data=data)


def tool_inspect_song(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    song = _find_song(ctx, args.get("song_id"))
    draft = ctx.state.get("draft") if isinstance(ctx.state.get("draft"), dict) else ctx.context.get("draft")
    songs = _songs(ctx)
    data: Dict[str, Any] = {
        "library_count": len(songs),
        "active_song_id": ctx.context.get("active_song_id") or "",
        "song": song or None,
        "draft": _draft_summary(draft),
    }
    if song:
        data["audio_url"] = song.get("audio_url") or song.get("url") or ""
        data["title"] = song.get("title") or ""
        data["duration"] = song.get("duration") or song.get("duration_sec") or 0
        summary = f"当前歌曲《{data['title'] or '未命名'}》"
    elif draft:
        summary = f"当前草稿《{data['draft'].get('title') or '未命名'}》，歌库 {len(songs)} 首"
    else:
        summary = f"当前没有选中歌曲或草稿，歌库 {len(songs)} 首"
    return _ok(summary, data=data)


def tool_search_library(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    query = str(args.get("query") or "").strip()
    limit = max(1, min(20, int(args.get("limit") or 8)))
    tokens = _text_tokens(query)
    scored: List[tuple[float, Dict[str, Any]]] = []
    for song in _songs(ctx):
        hay = " ".join(
            str(song.get(k) or "")
            for k in ("title", "artist", "style_prompt", "style", "lyrics", "genre", "model_id", "tags")
        ).lower()
        score = 0.0
        if query and query.lower() in hay:
            score += 4.0
        for tok in tokens:
            if tok and tok in hay:
                score += 1.0
        if score > 0:
            scored.append((score, song))
    scored.sort(key=lambda pair: pair[0], reverse=True)
    matches = [
        {
            "id": s.get("id") or s.get("song_id") or "",
            "title": s.get("title") or "",
            "audio_url": s.get("audio_url") or s.get("url") or "",
            "duration": s.get("duration") or s.get("duration_sec") or 0,
            "score": round(score, 2),
        }
        for score, s in scored[:limit]
    ]
    if matches:
        summary = f"歌库中找到 {len(matches)} 首与“{query}”相关的歌曲"
    else:
        summary = f"歌库中没有找到与“{query}”匹配的歌曲"
    return _ok(summary, data={"query": query, "matches": matches, "library_count": len(_songs(ctx))})


def tool_compose_song(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    idea = str(args.get("idea") or "").strip()
    instruction = str(args.get("instruction") or "").strip()
    if not idea and not instruction:
        return _fail("compose_song 需要 idea 或 instruction", code="invalid_arguments")
    if not _has_backend(ctx, "compose"):
        return _fail("后端未配置写词能力（compose）", code="backend_unavailable")
    current = args.get("current_draft") if isinstance(args.get("current_draft"), dict) else (
        ctx.state.get("draft") if isinstance(ctx.state.get("draft"), dict) else ctx.context.get("draft")
    )
    arg_language = str(args.get("language") or "").strip()
    draft_language = str((current or {}).get("language") or "").strip() if isinstance(current, dict) else ""
    board_language = str(ctx.context.get("language") or "").strip()
    # A language is "explicit" when the caller, the existing draft, or the board selector set
    # it; only brand-new drafts without any explicit language may infer it from the idea text.
    # The board selector defaults to "zh", so only a non-default board choice counts as explicit.
    explicit_language = bool(
        arg_language
        or draft_language
        or ctx.context.get("language_explicit")
        or (board_language and board_language.lower() not in {"zh", "auto"})
    )
    payload: Dict[str, Any] = {
        "idea": idea or instruction,
        "instruction": instruction,
        "language": arg_language or draft_language or board_language or "zh",
        "language_explicit": explicit_language,
        "allow_language_infer": (not isinstance(current, dict)) and not explicit_language,
        "instrumental": bool(args.get("instrumental", (current or {}).get("instrumental", False))),
        "current": current if isinstance(current, dict) else None,
        "inspiration": args.get("inspiration") if isinstance(args.get("inspiration"), dict) else ctx.context.get("inspiration"),
        "history": ctx.context.get("conversation_history") if isinstance(ctx.context.get("conversation_history"), list) else [],
        "section_target": args.get("section_target"),
    }
    if ctx.context.get("model_id"):
        payload["model_id"] = ctx.context.get("model_id")
    result = _call_backend(ctx, "compose", **payload)
    if not isinstance(result, dict):
        return _fail("写词后端返回格式无效", code="invalid_backend_result")
    draft = result.get("draft") or result.get("song") or result.get("data")
    if not isinstance(draft, dict):
        # Some backends return the composer fields at top level.
        draft = {k: result.get(k) for k in ("title", "style_prompt", "lyrics", "sections", "language", "instrumental", "bpm", "duration_sec", "abc_score") if k in result}
    if not draft:
        return _fail("写词后端没有返回草稿", code="empty_draft")
    merged_draft = dict(current or {})
    merged_draft.update(draft)
    summary = f"已生成草稿《{merged_draft.get('title') or '未命名'}》（{len(_draft_lyrics(merged_draft))} 字歌词）"
    return _ok(
        summary,
        data={"draft": merged_draft, "provider": result.get("provider"), "reply_note": result.get("reply_note") or ""},
        state_patch={"draft": merged_draft},
        suggestions=["确认歌词与风格后运行 generate_song 生成音频"],
    )


def tool_generate_song(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    if not _has_backend(ctx, "generate"):
        return _fail("后端未配置生成能力（generate）", code="backend_unavailable")
    draft = dict(ctx.state.get("draft") or ctx.context.get("draft") or {})
    if isinstance(args.get("draft"), dict):
        draft.update(args["draft"])
    payload: Dict[str, Any] = dict(draft)
    payload["style_prompt"] = str(args.get("style_prompt") or draft.get("style_prompt") or draft.get("style") or "").strip()
    if not payload["style_prompt"]:
        return _fail("缺少 style_prompt，无法生成歌曲", code="invalid_arguments")
    lyrics = args.get("lyrics") if isinstance(args.get("lyrics"), str) else _draft_lyrics(draft)
    if lyrics:
        payload["lyrics"] = lyrics
    for key in (
        "instrumental", "language", "duration_sec", "bpm", "bpm_float", "route",
        "model_id", "abc_score", "cot", "stop_after", "semantic_prefix",
        "export_semantic", "lyrics_guidance_scale", "ar_lora_path", "ar_lora_scale",
        "nar_lora_path", "nar_lora_scale", "keyscale", "timesignature", "negative_prompt",
        "seed", "retake_seed", "retake_variance", "track_name", "complete_track_classes",
        "audio_codes", "num_inference_steps", "sampler_mode", "shift", "lm_temperature",
        "reference_voice_audio_url", "source_song_url", "audio_cover_strength",
        "repainting_start", "repainting_end", "repaint_strength", "title",
        "lora_path", "lora_scale", "sampler", "steps", "extra",
    ):
        if key in args and args[key] is not None:
            payload[key] = args[key]
    if args.get("title"):
        payload["title"] = args["title"]
    if not payload.get("title") and draft.get("title"):
        payload["title"] = draft.get("title")
    if ctx.context.get("model_id") and "model_id" not in payload:
        payload["model_id"] = ctx.context.get("model_id")
    route = str(payload.get("route") or "text2music")
    if route != "text2music" and not payload.get("source_song_url"):
        resolved = _resolve_audio(ctx, args)
        if resolved["audio_url"]:
            payload["source_song_url"] = resolved["audio_url"]
        else:
            return _fail(f"{route} 需要源歌曲音频或 source_song_url", code="invalid_arguments")
    result = _call_backend(ctx, "generate", payload=payload)
    if not isinstance(result, dict):
        return _fail("生成后端返回格式无效", code="invalid_backend_result")
    audio_url = str(result.get("audio_url") or result.get("url") or "").strip()
    if not audio_url:
        return _fail("生成后端没有返回音频地址", code="missing_audio", data=result)
    duration = result.get("duration") or result.get("duration_sec") or payload.get("duration_sec") or 0
    take = {
        "audio_url": audio_url,
        "duration": duration,
        "title": result.get("title") or payload.get("title") or "",
        "model_id": result.get("model_id") or payload.get("model_id") or "",
        "route": route,
        "requested_duration": payload.get("duration_sec"),
        "instrumental": bool(payload.get("instrumental")),
        "created_at": time.time(),
        "raw_summary": {k: result.get(k) for k in ("ok", "provider", "engine", "routing", "bpm", "keyscale", "timesignature", "seed") if k in result},
    }
    artifacts = [{"type": "audio", "url": audio_url, "title": take["title"], "duration": duration, "role": "take"}]
    takes = list(ctx.state.get("takes") or [])
    takes.append(take)
    summary = f"已生成《{take['title'] or '未命名'}》（{round(float(duration or 0), 1)}s）"
    return _ok(
        summary,
        data={"take": take, "result": {k: v for k, v in result.items() if k not in ("audio_base64",)}},
        artifacts=artifacts,
        state_patch={"last_generation": take, "takes": takes[-12:]},
        suggestions=["运行 evaluate_song 做客观验收", "保留本 take 与旧版本做 A/B 试听"],
    )


def tool_evaluate_song(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_audio(ctx, args, consumer=False)
    audio_url = resolved["audio_url"]
    if not audio_url:
        return _fail("没有可验收的音频，请先生成或指定 song_id/audio_url", code="missing_audio")
    draft = ctx.state.get("draft") or ctx.context.get("draft") or {}
    last = ctx.state.get("last_generation") if isinstance(ctx.state.get("last_generation"), dict) else {}
    song_lyrics = (resolved.get("song") or {}).get("lyrics", "") if isinstance(resolved.get("song"), dict) else ""
    lyrics = str(args.get("lyrics") or last.get("lyrics") or _draft_lyrics(draft) or song_lyrics or "")
    instrumental = bool(args.get("instrumental", last.get("instrumental", draft.get("instrumental", False))))
    duration = float(args.get("duration") or resolved["duration"] or last.get("duration") or 0.0)
    requested = args.get("requested_duration")
    if requested is None:
        requested = last.get("requested_duration") or draft.get("duration_sec")
    alignment = args.get("alignment") if isinstance(args.get("alignment"), dict) else None
    if alignment is None and _has_backend(ctx, "align_lyrics") and not instrumental and lyrics.strip():
        try:
            raw = _call_backend(
                ctx,
                "align_lyrics",
                audio_url=audio_url,
                lyrics=lyrics,
                duration=duration,
                language=str(args.get("language") or draft.get("language") or ctx.context.get("language") or "zh"),
            )
            if isinstance(raw, dict):
                alignment = raw.get("alignment") if isinstance(raw.get("alignment"), dict) else raw
        except Exception as exc:  # alignment is optional; verification still runs hard checks
            alignment = None
            ctx.emit("verification.alignment_unavailable", {"error": str(exc)})
    wav_path = args.get("audio_path")
    if not wav_path and _has_backend(ctx, "resolve_audio_path"):
        try:
            wav_path = _call_backend(ctx, "resolve_audio_path", audio_url=audio_url)
        except Exception:
            wav_path = None
    verification = verify_generation(
        {"audio_url": audio_url, "duration": duration, "bpm": last.get("bpm") or draft.get("bpm") or args.get("bpm")},
        audio_path=wav_path,
        requested_duration=float(requested) if isinstance(requested, (int, float)) or (isinstance(requested, str) and requested.replace(".", "", 1).isdigit()) else None,
        alignment=alignment,
        instrumental=instrumental,
        lyrics=lyrics,
        target_bpm=args.get("target_bpm") or draft.get("bpm"),
    )
    verification["alignment"] = alignment if isinstance(alignment, dict) else None
    mode = "通过" if verification["passed"] else "未通过"
    warnings = verification.get("warnings", 0)
    summary = f"验收{mode}：{verification['score']} 分" + (f"，{warnings} 项告警" if warnings else "")
    if verification.get("issues"):
        summary += "；" + "；".join(verification["issues"][:2])
    return _ok(
        summary,
        data={"verification": verification, "audio_url": audio_url},
        verification=verification,
        state_patch={"last_verification": verification},
        suggestions=verification.get("suggestions") or [],
    )


def tool_separate_stems(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_audio(ctx, args)
    if not resolved["audio_url"]:
        return _fail("分离分轨需要 audio_url 或 song_id", code="missing_audio")
    if not _has_backend(ctx, "separate"):
        return _fail("后端未配置分轨能力（separate）", code="backend_unavailable")
    result = _call_backend(ctx, "separate", audio_url=resolved["audio_url"], mode=str(args.get("mode") or "auto"))
    stems = result.get("stems") if isinstance(result, dict) else None
    artifacts = []
    for stem in stems or []:
        if isinstance(stem, dict) and (stem.get("url") or stem.get("audio_url")):
            artifacts.append({"type": "audio", "role": stem.get("id") or stem.get("label") or "stem", "url": stem.get("url") or stem.get("audio_url"), "title": stem.get("label") or stem.get("id") or "stem"})
    return _ok(
        f"已分离 {len(artifacts)} 条分轨",
        data={"result": result},
        artifacts=artifacts,
        state_patch={"last_stems": result},
    )


def tool_transcribe_score(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_audio(ctx, args)
    if not resolved["audio_url"]:
        return _fail("扒谱需要 audio_url 或 song_id", code="missing_audio")
    fmt = str(args.get("format") or "abc").strip().lower()
    if fmt == "midi":
        if not _has_backend(ctx, "transcribe_midi"):
            return _fail("后端未配置复调 MIDI 扒谱能力（transcribe_midi）", code="backend_unavailable")
        result = _call_backend(
            ctx,
            "transcribe_midi",
            audio_url=resolved["audio_url"],
            instruments=str(args.get("instruments") or ""),
            model_id=str(args.get("model_id") or "muscriptor_large"),
        )
        midi_url = (result or {}).get("midi_url") or ""
        artifacts = [{"type": "score", "format": "midi", "url": midi_url}] if midi_url else []
        return _ok(
            f"已完成 MuScriptor 复调 MIDI 扒谱：{midi_url}" if midi_url else "MIDI 扒谱完成但未返回文件地址",
            data=result,
            artifacts=artifacts,
            state_patch={"last_score": {"midi_url": midi_url, "audio_url": resolved["audio_url"], "source": result if isinstance(result, dict) else {}}},
        )
    if not _has_backend(ctx, "transcribe"):
        return _fail("后端未配置扒谱能力（transcribe）", code="backend_unavailable")
    result = _call_backend(ctx, "transcribe", audio_url=resolved["audio_url"])
    abc = (result or {}).get("abc") or (result or {}).get("score") or ""
    artifacts = [{"type": "score", "format": "abc", "content": abc}] if abc else []
    return _ok(
        f"已完成扒谱，得到 {len(abc)} 字符 ABC 乐谱" if abc else "扒谱完成但未返回 ABC 文本",
        data=result,
        artifacts=artifacts,
        state_patch={"last_score": {"abc": abc, "audio_url": resolved["audio_url"], "source": result if isinstance(result, dict) else {}}},
    )


def tool_fix_lyrics(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_audio(ctx, args)
    if not resolved["audio_url"]:
        return _fail("改词修音需要 audio_url 或 song_id", code="missing_audio")
    if not _has_backend(ctx, "fix_lyrics"):
        return _fail("后端未配置改词修音能力（fix_lyrics）", code="backend_unavailable")
    draft = ctx.state.get("draft") or ctx.context.get("draft") or {}
    start_sec = args.get("start_sec")
    end_sec = args.get("end_sec")
    if start_sec is None or end_sec is None:
        return _fail("fix_lyrics 需要 start_sec 与 end_sec（可先用对齐结果定位句子）", code="invalid_arguments")
    payload = {
        "source_song_url": resolved["audio_url"],
        "lyrics": str(args.get("lyrics") or _draft_lyrics(draft) or (resolved.get("song") or {}).get("lyrics") or ""),
        "target_line_text": str(args.get("line_text") or args.get("target_line_text") or ""),
        "start_sec": float(start_sec),
        "end_sec": float(end_sec),
        "mode": str(args.get("mode") or "fast_repaint"),
        "style_prompt": str(args.get("style_prompt") or draft.get("style_prompt") or ""),
        "language": str(args.get("language") or draft.get("language") or "zh"),
        "bpm": draft.get("bpm") or args.get("bpm"),
        "keyscale": str(draft.get("keyscale") or args.get("keyscale") or ""),
        "timesignature": str(draft.get("timesignature") or args.get("timesignature") or ""),
        "repaint_strength": float(args.get("repaint_strength") or 0.92),
    }
    if not payload["lyrics"].strip():
        return _fail("fix_lyrics 缺少歌词文本", code="invalid_arguments")
    result = _call_backend(ctx, "fix_lyrics", payload=payload)
    url = (result or {}).get("audio_url") or (result or {}).get("song_url") or ""
    artifacts = [{"type": "audio", "url": url, "title": (result or {}).get("title") or "改词修音", "role": "take"}] if url else []
    return _ok(
        "改词修音完成" if url else "改词修音已返回结果",
        data={"result": result},
        artifacts=artifacts,
        state_patch={"last_fix": result, "last_generation": {"audio_url": url, "duration": (result or {}).get("duration") or resolved["duration"], "instrumental": False, "route": "fix_lyrics"}} if url else {"last_fix": result},
    )


def tool_revoice_instrumental(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_audio(ctx, args)
    if not resolved["audio_url"]:
        return _fail("改编/换乐器需要源歌曲 audio_url 或 song_id", code="missing_audio")
    draft = ctx.state.get("draft") or ctx.context.get("draft") or {}
    style = str(args.get("style_prompt") or draft.get("style_prompt") or "").strip()
    if not style:
        return _fail("缺少 style_prompt（目标乐器/编曲风格）", code="invalid_arguments")
    if _has_backend(ctx, "revoice"):
        result = _call_backend(ctx, "revoice", audio_url=resolved["audio_url"], style_prompt=style, instrumental=bool(args.get("instrumental", True)), payload={"song_id": resolved["song_id"], "instrument_preset": args.get("instrument_preset")})
    elif _has_backend(ctx, "generate"):
        payload = {
            "style_prompt": style,
            "instrumental": True,
            "route": "cover",
            "source_song_url": resolved["audio_url"],
            "duration_sec": args.get("duration_sec") or resolved["duration"] or draft.get("duration_sec") or 60,
            "model_id": args.get("model_id") or ctx.context.get("model_id"),
        }
        result = _call_backend(ctx, "generate", payload={k: v for k, v in payload.items() if v is not None})
    else:
        return _fail("后端未配置改编能力", code="backend_unavailable")
    url = (result or {}).get("audio_url") or (result or {}).get("url") or ""
    take = {"audio_url": url, "duration": (result or {}).get("duration") or 0, "route": "revoice_instrumental", "instrumental": True, "requested_duration": None}
    return _ok(
        "已生成纯音乐改编版本" if url else "改编工具已返回结果",
        data={"result": result},
        artifacts=[{"type": "audio", "url": url, "role": "take"}] if url else [],
        state_patch={"last_generation": take, "takes": (list(ctx.state.get("takes") or []) + [take])[-12:]} if url else {},
    )


def tool_repaint_section(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_audio(ctx, args)
    if not resolved["audio_url"]:
        return _fail("局部重绘需要源歌曲 audio_url 或 song_id", code="missing_audio")
    draft = ctx.state.get("draft") or ctx.context.get("draft") or {}
    start = args.get("start_sec")
    end = args.get("end_sec")
    if start is None or end is None:
        vr = ctx.state.get("last_verification") or {}
        # Try to locate the first unmatched timing line as a sensible default.
        timings = ((vr.get("alignment") or {}).get("timings") or [])
        for t in timings:
            if isinstance(t, dict) and t.get("matched") is False:
                start = t.get("start")
                end = t.get("end")
                break
    if not _has_backend(ctx, "repaint"):
        return _fail("后端未配置局部重绘能力（repaint）", code="backend_unavailable")
    payload = {
        "source_song_url": resolved["audio_url"],
        "start_sec": float(start) if isinstance(start, (int, float)) else None,
        "end_sec": float(end) if isinstance(end, (int, float)) else None,
        "style_prompt": str(args.get("style_prompt") or draft.get("style_prompt") or ""),
        "lyrics": str(args.get("lyrics") or _draft_lyrics(draft) or ""),
        "instrumental": bool(args.get("instrumental", draft.get("instrumental", False))),
    }
    song_meta = _find_song(ctx, str(args.get("song_id") or "")) or {}
    for meta_key in ("language", "model_id", "bpm", "keyscale", "timesignature", "repaint_strength"):
        val = args.get(meta_key)
        if val is None or val == "":
            val = song_meta.get(meta_key)
        if val is None or val == "":
            val = draft.get(meta_key)
        if val is not None and val != "":
            payload[meta_key] = val
    if payload["start_sec"] is None or payload["end_sec"] is None:
        return _fail("repaint_section 需要 start_sec 与 end_sec，且没有可用的未匹配歌词时间轴", code="invalid_arguments")
    result = _call_backend(ctx, "repaint", payload=payload)
    url = (result or {}).get("audio_url") or (result or {}).get("url") or ""
    take = {"audio_url": url, "duration": (result or {}).get("duration") or resolved["duration"], "route": "repaint", "requested_duration": None}
    return _ok(
        "局部重绘完成" if url else "局部重绘已返回结果",
        data={"result": result},
        artifacts=[{"type": "audio", "url": url, "role": "take"}] if url else [],
        state_patch={"last_generation": take, "takes": (list(ctx.state.get("takes") or []) + [take])[-12:]} if url else {},
    )


def tool_extend_song(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_audio(ctx, args)
    if not resolved["audio_url"]:
        return _fail("续写需要源歌曲 audio_url 或 song_id", code="missing_audio")
    draft = ctx.state.get("draft") or ctx.context.get("draft") or {}
    if not _has_backend(ctx, "extend"):
        return _fail("后端未配置续写能力（extend）", code="backend_unavailable")
    result = _call_backend(
        ctx,
        "extend",
        audio_url=resolved["audio_url"],
        target_duration_sec=args.get("target_duration_sec"),
        goal=str(args.get("goal") or "auto"),
        lyrics=str(args.get("lyrics") or _draft_lyrics(draft) or ""),
        style_prompt=str(args.get("style_prompt") or draft.get("style_prompt") or ""),
        language=str(args.get("language") or draft.get("language") or "zh"),
        duration=resolved["duration"],
    )
    url = (result or {}).get("audio_url") or (result or {}).get("url") or ""
    take = {"audio_url": url, "duration": (result or {}).get("duration") or args.get("target_duration_sec") or 0, "route": "extend", "requested_duration": args.get("target_duration_sec")}
    return _ok(
        "续写完成" if url else "续写工具已返回结果",
        data={"result": result},
        artifacts=[{"type": "audio", "url": url, "role": "take"}] if url else [],
        state_patch={"last_generation": take, "takes": (list(ctx.state.get("takes") or []) + [take])[-12:]} if url else {},
    )


def tool_ai_cover(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_audio(ctx, args)
    if not resolved["audio_url"]:
        return _fail("翻唱需要源歌曲 audio_url 或 song_id", code="missing_audio")
    if not _has_backend(ctx, "ai_cover"):
        return _fail("后端未配置翻唱能力（ai_cover）", code="backend_unavailable")
    board = ctx.context if isinstance(ctx.context, dict) else {}

    def _arg_or_ctx(*keys: str) -> str:
        # LLM tool calls often omit optional args; inherit the Cover board's selection.
        for key in keys:
            val = args.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        for key in keys:
            val = board.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        return ""

    voice_id = _arg_or_ctx("voice_id", "target_voice_id", "selected_voice_id")
    voice_audio_url = _arg_or_ctx("voice_audio_url", "target_voice_audio_url")
    if not voice_audio_url and voice_id:
        rec = _voice_record(ctx, voice_id)
        voice_audio_url = str(rec.get("refAudio") or rec.get("ref_audio") or "").strip()
    mode = _arg_or_ctx("mode", "cover_mode")
    engine = _arg_or_ctx("engine", "cover_engine")
    style_ref_url = _arg_or_ctx("style_ref_url")
    vevo2_route = _arg_or_ctx("vevo2_route")
    lyrics = _arg_or_ctx("lyrics", "cover_lyrics")
    if not voice_id and not voice_audio_url:
        return _fail("AI 翻唱需要 voice_id 或 voice_audio_url（或先在翻唱台选择目标音色）", code="missing_voice")
    cover_kwargs: Dict[str, Any] = {
        "audio_url": resolved["audio_url"],
        "voice_id": voice_id,
        "voice_audio_url": voice_audio_url,
        "mode": mode,
        "lyrics": lyrics,
        "reference_text": str(args.get("reference_text") or ""),
        "lyric_alignment": str(args.get("lyric_alignment") or "sentence_level"),
    }
    if engine:
        cover_kwargs["engine"] = engine
    if style_ref_url:
        cover_kwargs["style_ref_url"] = style_ref_url
    if vevo2_route:
        cover_kwargs["vevo2_route"] = vevo2_route
    if args.get("use_prosody_code") is not None:
        cover_kwargs["use_prosody_code"] = bool(args["use_prosody_code"])
    if args.get("source_shift_steps") is not None:
        cover_kwargs["source_shift_steps"] = int(args["source_shift_steps"])
    result = _call_backend(ctx, "ai_cover", **cover_kwargs)
    url = (result or {}).get("audio_url") or (result or {}).get("url") or ""
    eff_mode = str((result or {}).get("mode") or mode or "").strip()
    take = {
        "audio_url": url,
        "duration": (result or {}).get("duration") or resolved["duration"],
        "route": "ai_cover",
        "mode": eff_mode,
        "voice_id": voice_id,
        "source_audio_url": resolved["audio_url"],
        "lyrics": lyrics,
    }
    return _ok(
        "翻唱生成完成" if url else "翻唱工具已返回结果",
        data={"result": result},
        artifacts=[{"type": "audio", "url": url, "role": "take"}] if url else [],
        state_patch={"last_generation": take, "takes": (list(ctx.state.get("takes") or []) + [take])[-12:]} if url else {},
    )


def tool_remember_preference(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    key = str(args.get("key") or "").strip()
    if not key:
        return _fail("remember_preference 需要 key", code="invalid_arguments")
    kind = str(args.get("kind") or "preference").strip() or "preference"
    value = args.get("value")
    if value is None:
        return _fail("remember_preference 需要 value", code="invalid_arguments")
    item = ctx.store.upsert_memory(kind, key, value, weight=args.get("weight", 1.0), source="agent")
    return _ok(
        f"已记住{kind}：{key}",
        data={"item": item},
        state_patch={"memory": ctx.store.list_memory(limit=50)},
    )


def tool_forget_preference(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    removed = False
    if args.get("id"):
        removed = ctx.store.delete_memory(str(args["id"]))
    elif args.get("key"):
        removed = ctx.store.delete_memory_by_key(str(args.get("kind") or "preference"), str(args["key"]))
    else:
        return _fail("forget_preference 需要 id 或 (kind,key)", code="invalid_arguments")
    return _ok("已忘记该条记忆" if removed else "没有找到匹配的记忆", data={"removed": removed}, state_patch={"memory": ctx.store.list_memory(limit=50)})


def _voice_snapshot_payload(ctx: ToolContext) -> Dict[str, Any]:
    voice_state = ctx.state.get("voice_state")
    if not isinstance(voice_state, dict):
        voice_state = ctx.context.get("voice_state") if isinstance(ctx.context.get("voice_state"), dict) else {}
    if not voice_state:
        # Legacy/minimal contexts: still preserve observable board history and UI fields.
        voice_state = {
            "script_text": ctx.context.get("script_text") or "",
            "style_prompt": ctx.context.get("style_prompt") or "",
            "selected_voice_id": ctx.context.get("selected_voice_id") or ctx.context.get("voice_id") or "",
            "model": ctx.context.get("voice_model") or ctx.context.get("default_model") or "",
            "quick_history": ctx.context.get("quick_history") if isinstance(ctx.context.get("quick_history"), list) else [],
            "vc_history": ctx.context.get("vc_history") if isinstance(ctx.context.get("vc_history"), list) else [],
            "project": ctx.context.get("active_project") if isinstance(ctx.context.get("active_project"), dict) else None,
            "adr_session": ctx.context.get("adr_session") if isinstance(ctx.context.get("adr_session"), dict) else None,
        }
    return voice_state


def _voice_state_copy(ctx: ToolContext) -> Dict[str, Any]:
    raw = ctx.state.get("voice_state")
    if not isinstance(raw, dict) and isinstance(ctx.context, dict):
        raw = ctx.context.get("voice_state")
    return dict(raw) if isinstance(raw, dict) else {}


def _quick_entry_from_take(take: Dict[str, Any], *, ref_audio: str = "", ref_text: str = "") -> Dict[str, Any]:
    return {
        "id": f"agent-{take.get('route') or 'take'}-{int(time.time() * 1000)}",
        "text": str(take.get("text") or ""),
        "style": str(take.get("style") or ""),
        "voiceId": str(take.get("voice_id") or ""),
        "voiceName": str(take.get("voice_name") or ""),
        "model": str(take.get("model_id") or ""),
        "audioUrl": str(take.get("audio_url") or ""),
        "duration": float(take.get("duration") or 0),
        "createdAt": time.strftime("%H:%M"),
        "refAudio": str(ref_audio or take.get("ref_audio") or ""),
        "refText": str(ref_text or take.get("text") or ""),
    }


def _vc_entry_from_take(take: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": f"agent-vc-{int(time.time() * 1000)}",
        "audioUrl": str(take.get("audio_url") or ""),
        "sourceAudioUrl": str(take.get("source_audio_url") or ""),
        "targetVoiceId": str(take.get("target_voice_id") or ""),
        "targetVoiceName": str(take.get("target_voice_name") or ""),
        "duration": float(take.get("duration") or 0),
        "speed": float(take.get("speed") or 1.0),
        "createdAt": time.strftime("%H:%M"),
    }


def _sync_voice_state_take(
    ctx: ToolContext,
    *,
    quick_entry: Optional[Dict[str, Any]] = None,
    vc_entry: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Keep voice_state histories in sync with Agent-generated takes so snapshots capture them."""
    vs = _voice_state_copy(ctx)
    if not vs:
        return {}
    if quick_entry and quick_entry.get("audioUrl"):
        hist = [h for h in (vs.get("quick_history") or []) if isinstance(h, dict)]
        hist = [h for h in hist if h.get("audioUrl") != quick_entry.get("audioUrl")]
        vs["quick_history"] = ([quick_entry] + hist)[:100]
    if vc_entry and vc_entry.get("audioUrl"):
        hist = [h for h in (vs.get("vc_history") or []) if isinstance(h, dict)]
        hist = [h for h in hist if h.get("audioUrl") != vc_entry.get("audioUrl")]
        vs["vc_history"] = ([vc_entry] + hist)[:100]
    ctx.state["voice_state"] = vs
    if "quick_history" in vs:
        ctx.state["quick_history"] = vs["quick_history"]
    if "vc_history" in vs:
        ctx.state["vc_history"] = vs["vc_history"]
    return {"voice_state": vs}


def _sync_voice_state_project(ctx: ToolContext, project: Dict[str, Any]) -> Dict[str, Any]:
    vs = _voice_state_copy(ctx)
    if not vs or not isinstance(project, dict) or not project.get("id"):
        return {}
    current = vs.get("project")
    if isinstance(current, dict) and current.get("id") and str(current.get("id")) != str(project.get("id")):
        return {}
    vs["project"] = project
    ctx.state["voice_state"] = vs
    return {"voice_state": vs}


def _sync_voice_state_adr(ctx: ToolContext, *, session_id: str, stitched_url: str, duration: float, target_index: int, new_text: str, res_segments: Any) -> Dict[str, Any]:
    vs = _voice_state_copy(ctx)
    if not vs:
        return {}
    adr = vs.get("adr_session")
    if not isinstance(adr, dict):
        return {}
    adr_id = str(adr.get("sessionId") or adr.get("session_id") or "")
    if adr_id and session_id and adr_id != session_id:
        return {}
    adr = dict(adr)
    is_camel = any(k in adr for k in ("sessionId", "workingAudioUrl", "patchedAudioUrl"))
    base_segments = adr.get("segments")
    segments = [dict(s) for s in base_segments if isinstance(s, dict)] if isinstance(base_segments, list) else []
    if not segments and isinstance(res_segments, list):
        segments = [dict(s) for s in res_segments if isinstance(s, dict)]
    if 0 <= target_index < len(segments):
        segments[target_index]["patched"] = True
        if new_text:
            segments[target_index]["text"] = new_text
    adr["duration"] = float(duration or adr.get("duration") or 0)
    adr["segments"] = segments
    if is_camel:
        adr["patchedAudioUrl"] = stitched_url
    else:
        adr["patched_audio_url"] = stitched_url
    vs["adr_session"] = adr
    ctx.state["voice_state"] = vs
    return {"voice_state": vs}


def _apply_batch_to_project(project: Dict[str, Any], rendered: List[Dict[str, Any]]) -> Dict[str, Any]:
    import copy

    next_proj = copy.deepcopy(project)
    by_seg = {str(r.get("segment_id") or ""): r for r in rendered if isinstance(r, dict)}
    for seg in next_proj.get("segments") or []:
        if not isinstance(seg, dict):
            continue
        hit = by_seg.get(str(seg.get("id") or ""))
        if not hit or not hit.get("audio_url"):
            continue
        takes = [dict(t) for t in (seg.get("takes") or []) if isinstance(t, dict)]
        max_num = 0
        for t in takes:
            import re as _re
            m = _re.search(r"(\d+)", str(t.get("label") or ""))
            if m:
                max_num = max(max_num, int(m.group(1)))
        next_num = max(len(takes), max_num) + 1
        for t in takes:
            t["label"] = str(t.get("label") or "").replace(" ★", "")
        takes.append({
            "label": f"版本 {next_num} ★",
            "dur": float(hit.get("duration") or 0),
            "audio": str(hit.get("audio_url") or ""),
            "seed": None,
            "synthText": str(hit.get("synth_text") or seg.get("text") or ""),
            "synthStyle": str(hit.get("synth_style") or seg.get("style") or ""),
            "synthRoleId": str(hit.get("synth_role_id") or seg.get("roleId") or ""),
        })
        seg["takes"] = takes[-12:]
        seg["selectedTake"] = len(seg["takes"]) - 1
    return next_proj


def _apply_director_plan_to_project(project: Dict[str, Any], plan: Dict[str, Any]) -> Dict[str, Any]:
    import copy

    raw_patches = plan.get("segments") if isinstance(plan, dict) else None
    if not isinstance(raw_patches, list) or not raw_patches:
        return project
    next_proj = copy.deepcopy(project)
    existing = [s for s in (next_proj.get("segments") or []) if isinstance(s, dict)]
    existing_by_id = {str(s.get("id") or ""): s for s in existing}
    valid_roles = {str(c.get("roleId") or "") for c in (next_proj.get("cast") or []) if isinstance(c, dict)}
    default_role = next((str(c.get("roleId") or "") for c in (next_proj.get("cast") or []) if isinstance(c, dict) and c.get("roleId")), "narrator")
    merged: List[Dict[str, Any]] = []
    for idx, ps in enumerate(raw_patches):
        if not isinstance(ps, dict):
            continue
        prev = existing_by_id.get(str(ps.get("id") or "")) or (existing[idx] if idx < len(existing) else None)
        prev = prev or {}
        next_text = str(ps.get("text", prev.get("text") or "")).strip()
        next_style = str(ps.get("style", prev.get("style") or "")).strip()
        role_candidate = str(ps.get("roleId") or "")
        next_role = role_candidate if role_candidate and (not valid_roles or role_candidate in valid_roles) else str(prev.get("roleId") or default_role)
        unchanged = bool(prev) and prev.get("text") == next_text and prev.get("style") == next_style and prev.get("roleId") == next_role
        merged.append({
            "id": str(ps.get("id") or prev.get("id") or f"seg-{idx}"),
            "title": str(ps.get("title") or prev.get("title") or f"{idx + 1:02d} · 段落"),
            "roleId": next_role,
            "style": next_style,
            "text": next_text,
            "pauseAfter": float(ps.get("pauseAfter")) if isinstance(ps.get("pauseAfter"), (int, float)) else prev.get("pauseAfter", 0.3),
            "selectedTake": prev.get("selectedTake", 0) if unchanged else 0,
            "takes": prev.get("takes") or [],
        })
    if merged:
        next_proj["segments"] = merged
    return next_proj


def tool_save_project_version(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    active_project = ctx.context.get("active_project") if isinstance(ctx.context.get("active_project"), dict) else {}
    project_id = (
        args.get("project_id")
        or ctx.state.get("project_id")
        or ctx.context.get("project_id")
        or active_project.get("id")
    )
    state_snapshot = args.get("state") if isinstance(args.get("state"), dict) else {
        "draft": ctx.state.get("draft"),
        "last_generation": ctx.state.get("last_generation"),
        "last_verification": ctx.state.get("last_verification"),
        "takes": ctx.state.get("takes") or [],
        "lyrics": _draft_lyrics(ctx.state.get("draft")),
        "voice_state": _voice_snapshot_payload(ctx),
    }
    provenance = {
        "run_id": ctx.run_id,
        "session_id": ctx.session_id,
        "command": ctx.state.get("command") or "",
        "note": str(args.get("note") or "")[:500],
    }
    saved = ctx.store.save_project_version(
        str(project_id) if project_id else None,
        name=str(args.get("name") or (ctx.state.get("draft") or {}).get("title") or ""),
        state=state_snapshot,
        provenance=provenance,
    )
    return _ok(
        f"已保存工程版本 v{saved['version']}",
        data={"project": saved},
        state_patch={"project_id": saved["id"], "project_version": saved["version"]},
    )


def tool_restore_project_version(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    active_project = ctx.context.get("active_project") if isinstance(ctx.context.get("active_project"), dict) else {}
    project_id = str(
        args.get("project_id")
        or ctx.state.get("project_id")
        or ctx.context.get("project_id")
        or active_project.get("id")
        or ""
    ).strip()
    version = args.get("version")
    if not project_id or not isinstance(version, int):
        return _fail("restore_project_version 需要 project_id 与整数 version", code="invalid_arguments")
    restored = ctx.store.restore_project_version(project_id, version)
    if restored is None:
        return _fail(f"没有找到工程 {project_id} 的 v{version}", code="not_found")
    snap = restored.get("state") or {}
    patch: Dict[str, Any] = {
        "project_id": project_id,
        "project_version": restored["version"],
        "restored": {"version": int(version), "new_version": int(restored["version"])},
    }
    if isinstance(snap, dict):
        for key in ("draft", "last_generation", "takes", "last_verification", "voice_state"):
            if snap.get(key) is not None:
                patch[key] = snap[key]
        vs = snap.get("voice_state") if isinstance(snap.get("voice_state"), dict) else {}
        if isinstance(vs.get("project"), dict):
            patch["active_project"] = vs["project"]
            if vs["project"].get("id"):
                patch["project_id"] = str(vs["project"]["id"])
        if isinstance(vs.get("quick_history"), list):
            patch["quick_history"] = vs["quick_history"]
        if isinstance(vs.get("vc_history"), list):
            patch["vc_history"] = vs["vc_history"]
    return _ok(
        f"已从 v{version} 恢复并创建新版本 v{restored['version']}",
        data={"project": restored, "ui_restored": True},
        state_patch=patch,
    )


def _item_sort_ts(item: Dict[str, Any]) -> float:
    raw = item.get("created_at")
    if raw is None:
        raw = item.get("created_ts") or item.get("timestamp") or item.get("createdAt")
    if isinstance(raw, (int, float)):
        v = float(raw)
        return v / 1000.0 if v > 1e12 else v
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return 0.0
        try:
            v = float(s)
            return v / 1000.0 if v > 1e12 else v
        except ValueError:
            pass
        # ISO / full date-time strings
        iso = s.replace("Z", "+00:00")
        try:
            from datetime import datetime
            return float(datetime.fromisoformat(iso).timestamp())
        except Exception:
            pass
        # Display timestamps: "16:15:20", "4:15 PM", "下午4:15", "16：15".
        # Full-width colon and CJK meridiems come from toLocaleTimeString on zh-CN locales.
        norm = s.replace("：", ":").replace(".", ":")
        ampm = ""
        if any(tok in norm for tok in ("上午", "凌晨", "早上", "AM", "am")):
            ampm = "am"
        elif any(tok in norm for tok in ("下午", "晚上", "傍晚", "PM", "pm")):
            ampm = "pm"
        m = re.search(r"(\d{1,2}):(\d{2})(?::(\d{2}))?", norm)
        if m:
            hour = int(m.group(1))
            minute = int(m.group(2))
            sec = int(m.group(3) or 0)
            if 0 <= hour <= 23 and 0 <= minute <= 59 and 0 <= sec <= 59:
                if ampm == "pm" and hour < 12:
                    hour += 12
                elif ampm == "am" and hour == 12:
                    hour = 0
                return float(hour * 3600 + minute * 60 + sec)
        # Date + time fallback, e.g. "2026/12/20 16:15"
        m2 = re.search(r"(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?[ T]+(\d{1,2}):(\d{2})", s)
        if m2:
            try:
                from datetime import datetime
                return float(datetime(int(m2.group(1)), int(m2.group(2)), int(m2.group(3)), int(m2.group(4)), int(m2.group(5))).timestamp())
            except Exception:
                pass
    return 0.0


def _collect_all_voice_takes(ctx: ToolContext) -> List[Dict[str, Any]]:
    combined: List[Dict[str, Any]] = []
    takes = ctx.state.get("takes") if isinstance(ctx.state.get("takes"), list) else []
    for t in takes:
        if isinstance(t, dict) and (t.get("audio_url") or t.get("url")):
            combined.append(t)
    for key, route in (("quick_history", "tts"), ("vc_history", "vc"), ("songs", "song"), ("sfx_history", "sfx")):
        raw = ctx.context.get(key)
        if not isinstance(raw, list):
            continue
        for item in raw:
            if not isinstance(item, dict):
                continue
            url = str(item.get("audio_url") or item.get("audioUrl") or item.get("url") or "").strip()
            if not url:
                continue
            entry: Dict[str, Any] = {
                "audio_url": url,
                "duration": item.get("duration") or 0,
                "route": route,
                "text": item.get("text") or item.get("prompt") or item.get("title") or "",
                "voice_id": item.get("voice_id") or item.get("target_voice_id") or "",
                "voice_name": item.get("voice_name") or item.get("target_voice_name") or "",
                "created_at": item.get("created_at") or item.get("createdAt") or 0,
            }
            if route == "song" and item.get("id"):
                entry["id"] = item.get("id")
                entry["title"] = item.get("title") or ""
            elif route == "sfx" and item.get("id"):
                entry["id"] = item.get("id")
                entry["prompt"] = item.get("prompt") or item.get("title") or ""
            combined.append(entry)
    return combined


def _take_from_args(ctx: ToolContext, args: Dict[str, Any], key: str) -> Optional[Dict[str, Any]]:
    val = args.get(key)
    if isinstance(val, dict) and val:
        return val
    takes = _collect_all_voice_takes(ctx)
    idx = args.get(f"{key}_index")
    if isinstance(idx, int) and 0 <= idx < len(takes):
        return takes[idx]
    if key == "take_b" and isinstance(ctx.state.get("last_verification"), dict):
        return ctx.state.get("last_generation") if isinstance(ctx.state.get("last_generation"), dict) else None
    return None


def _local_take_path(ctx: ToolContext, audio_url: str) -> Optional[str]:
    """Resolve a take URL to a readable local file (backend resolver first, then file paths)."""
    path = _resolve_wav_path(ctx, {}, audio_url)
    if path:
        return str(path)
    raw = str(audio_url or "").strip()
    if raw.startswith("file://"):
        raw = raw[len("file://"):]
    if raw and raw.startswith("/"):
        try:
            from pathlib import Path as _Path

            if _Path(raw).is_file():
                return raw
        except OSError:
            return None
    return None


def _ensure_take_metrics(ctx: ToolContext, take: Dict[str, Any]) -> Dict[str, Any]:
    """Objectively evaluate a take that has no ``metrics.wav`` yet so A/B rows are populated."""
    metrics = take.get("metrics") if isinstance(take.get("metrics"), dict) else {}
    if isinstance(metrics.get("wav"), dict) and take.get("score") is not None:
        return take
    audio_url = str(take.get("audio_url") or take.get("url") or "").strip()
    if not audio_url:
        return take
    path = _local_take_path(ctx, audio_url)
    if not path:
        return take
    route = str(take.get("route") or "").lower()
    kind = str(take.get("kind") or "").lower()
    result = {"audio_url": audio_url, "duration": take.get("duration") or take.get("duration_sec") or 0}
    try:
        if route == "sfx" or kind == "sfx" or route.startswith("sfx"):
            verdict = verify_sfx(result, audio_path=path)
        elif kind == "voice" or route in {"tts", "vc", "dialogue", "voice_convert", "batch_render", "adr_patch"}:
            verdict = verify_voice(result, audio_path=path)
        else:
            # Songs: alignment needs ASR, so compare hard file metrics only.
            verdict = verify_generation(result, audio_path=path, instrumental=True)
    except Exception as exc:  # evaluation is best-effort decision support
        ctx.emit("verification.compare_unavailable", {"audio_url": audio_url, "error": str(exc)})
        return take
    merged = dict(take)
    for key in ("passed", "score", "warnings", "failures", "issues"):
        if key in verdict:
            merged[key] = verdict[key]
    merged["metrics"] = {**metrics, **(verdict.get("metrics") or {})}
    if float(verdict.get("duration") or 0) > 0:
        merged["duration"] = verdict["duration"]
    return merged


def tool_compare_takes(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    a = _take_from_args(ctx, args, "take_a")
    b = _take_from_args(ctx, args, "take_b")
    if not a or not b:
        takes = _collect_all_voice_takes(ctx)
        if len(takes) >= 2 and not a and not b:
            a, b = takes[-2], takes[-1]
    if not a or not b:
        return _fail("compare_takes 需要两份 take（take_a / take_b 或 take_a_index/take_b_index）", code="invalid_arguments")
    a = _ensure_take_metrics(ctx, a)
    b = _ensure_take_metrics(ctx, b)
    comparison = _compare_takes_impl(a, b)
    winner = {"A": "前一首", "B": "后一首", "tie": "持平"}.get(comparison["winner"], comparison["winner"])
    if comparison["winner"] == "tie":
        summary = "自动对比结果：两版硬指标持平（仍需人工试听决定）"
    else:
        summary = f"自动对比结果：{winner}更优（仍需人工试听决定）"
    return _ok(summary, data={"comparison": comparison}, state_patch={"last_comparison": comparison})


# --------------------------------------------------------------------------- board tools (voice / sfx)
def _resolve_generic_audio(ctx: ToolContext, args: Dict[str, Any], context_keys: List[str], *, allow_last: bool = True) -> Dict[str, Any]:
    audio_url = str(args.get("audio_url") or "").strip()
    if not audio_url:
        song_id = str(args.get("song_id") or "").strip()
        song = _find_song(ctx, song_id) if song_id else None
        if song:
            audio_url = str(song.get("audio_url") or song.get("url") or "").strip()
    last = ctx.state.get("last_generation") if isinstance(ctx.state.get("last_generation"), dict) else {}
    # Prefer the audio generated inside this run over potentially stale board context keys.
    if not audio_url and allow_last and last:
        audio_url = str(last.get("audio_url") or last.get("url") or "").strip()
    if not audio_url:
        for key in context_keys:
            val = ctx.context.get(key)
            if isinstance(val, str) and val.strip():
                audio_url = val.strip()
                break
    duration = 0.0
    for candidate in (last.get("duration"), last.get("duration_sec"), ctx.context.get("active_audio_duration")):
        try:
            if candidate and float(candidate) > duration:
                duration = float(candidate)
        except (TypeError, ValueError):
            pass
    return {"audio_url": audio_url, "duration": duration, "last": last}


def _history_items(ctx: ToolContext, keys: List[str]) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    for key in keys:
        raw = ctx.context.get(key)
        if isinstance(raw, list):
            items.extend(x for x in raw if isinstance(x, dict))
    return items


def _resolve_board_audio(
    ctx: ToolContext,
    args: Dict[str, Any],
    context_keys: List[str],
    history_keys: List[str],
    *,
    allow_last: bool = True,
    prefer_source_field: bool = False,
) -> Dict[str, Any]:
    resolved = _resolve_generic_audio(ctx, args, context_keys, allow_last=allow_last)
    if resolved.get("audio_url"):
        return resolved
    candidates: List[tuple[float, int, Dict[str, Any], str]] = []
    for key_idx, key in enumerate(history_keys):
        raw = ctx.context.get(key)
        if not isinstance(raw, list):
            continue
        for item_idx, item in enumerate(raw):
            if not isinstance(item, dict):
                continue
            if prefer_source_field and key == "vc_history":
                url = str(item.get("source_audio_url") or item.get("sourceAudioUrl") or "").strip()
            else:
                url = str(item.get("audio_url") or item.get("audioUrl") or item.get("url") or "").strip()
            if not url:
                continue
            ts = _item_sort_ts(item)
            # Prefer newer timestamp; tie-break by newest list first, and when no timestamps exist
            # prefer later context keys (e.g. quick_history over the older vc_history source).
            key_priority = len(history_keys) - 1 - key_idx
            candidates.append((ts, key_priority * 10000 - item_idx, item, url))
    if not candidates and prefer_source_field:
        # Fallback for legacy/test vc_history entries that omit source_audio_url.
        for item_idx, item in enumerate(_history_items(ctx, ["vc_history"])):
            url = str(item.get("audio_url") or item.get("audioUrl") or item.get("url") or "").strip()
            if url:
                candidates.append((_item_sort_ts(item), -item_idx, item, url))
                break
    if candidates:
        has_any_ts = any(c[0] > 0 for c in candidates)
        if has_any_ts:
            candidates.sort(key=lambda c: (c[0], c[1]), reverse=True)
        _, _, item, url = candidates[0]
        try:
            dur = float(item.get("duration") or 0)
        except (TypeError, ValueError):
            dur = 0.0
        resolved["audio_url"] = url
        resolved["duration"] = dur
        resolved["history_item"] = item
        return resolved
    return resolved


def _resolve_wav_path(ctx: ToolContext, args: Dict[str, Any], audio_url: str) -> Optional[str]:
    if args.get("audio_path"):
        return str(args["audio_path"])
    if audio_url and _has_backend(ctx, "resolve_audio_path"):
        try:
            return _call_backend(ctx, "resolve_audio_path", audio_url=audio_url)
        except Exception:
            return None
    return None


def _voice_record(ctx: ToolContext, voice_id: str) -> Dict[str, Any]:
    voices = ctx.context.get("voices")
    if not isinstance(voices, list):
        return {}
    for item in voices:
        if isinstance(item, dict) and str(item.get("id") or item.get("voice_id") or "") == voice_id:
            return item
    for item in voices:
        if isinstance(item, dict) and voice_id and voice_id in {str(item.get("name") or ""), str(item.get("label") or "")}:
            return item
    return {}


def tool_list_voices(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    query = str(args.get("query") or "").strip().lower()
    limit = max(1, min(30, int(args.get("limit") or 12)))
    raw = ctx.context.get("voices")
    voices = [v for v in raw if isinstance(v, dict)] if isinstance(raw, list) else []
    matched: List[Dict[str, Any]] = []
    for v in voices:
        item = {
            "id": v.get("id") or v.get("voice_id") or "",
            "name": v.get("name") or v.get("display_name") or v.get("label") or "",
            "lang": v.get("lang") or v.get("language_code") or v.get("language") or "",
            "gender": v.get("gender") or "",
            "source": v.get("source") or v.get("type") or "",
            "persona": str(v.get("persona") or v.get("description") or v.get("desc") or "")[:160],
            "has_ref_audio": bool(v.get("refAudio") or v.get("ref_audio") or v.get("previewAudio") or v.get("preview_audio") or v.get("preview_url")),
        }
        hay = " ".join(str(item.get(k) or "") for k in ("id", "name", "lang", "gender", "source", "persona")).lower()
        if query and query not in hay and not all(tok in hay for tok in query.split()):
            continue
        matched.append(item)
    matched = matched[:limit]
    if matched:
        summary = f"找到 {len(matched)} 个可用音色" + (f"（共 {len(voices)} 个）" if voices else "")
    elif voices:
        summary = f"没有找到与“{query}”匹配的音色；当前共有 {len(voices)} 个可用音色"
    else:
        summary = "当前上下文没有可用音色列表，请先在声优库选择或导入音色"
    return _ok(summary, data={"query": query, "voices": matched, "total": len(voices)})


def tool_synthesize_voice(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    text = str(args.get("text") or "").strip()
    if not text:
        return _fail("synthesize_voice 需要 text", code="invalid_arguments")
    voice_id = str(args.get("voice_id") or ctx.context.get("voice_id") or ctx.context.get("selected_voice_id") or "").strip()
    voice = _voice_record(ctx, voice_id) if voice_id else {}
    if not voice_id:
        return _fail("请先在配音台选择一个音色，或告诉我要用的 voice_id", code="missing_voice", suggestions=["查看可用音色"])
    payload: Dict[str, Any] = {
        "text": text[:4000],
        "voice_id": voice_id,
        "style": str(args.get("style") or ctx.context.get("voice_style") or ctx.context.get("style_prompt") or ""),
        "language": str(args.get("language") or ctx.context.get("language") or voice.get("lang") or voice.get("language") or "zh-CN"),
    }
    eff_model = _resolve_voice_model(
        ctx,
        args.get("model") or ctx.context.get("tts_model") if isinstance(ctx.context, dict) else args.get("model"),
    )
    payload["model"] = eff_model
    ref_audio = args.get("ref_audio") or voice.get("refAudio") or voice.get("ref_audio") or ctx.context.get("ref_audio")
    if ref_audio:
        payload["ref_audio"] = str(ref_audio)
    ref_text = args.get("ref_text") or voice.get("refText") or voice.get("ref_text") or ctx.context.get("ref_text")
    if ref_text:
        payload["ref_text"] = str(ref_text)
    persona = args.get("voice_persona") or voice.get("persona") or voice.get("description") or ctx.context.get("voice_persona")
    if persona:
        payload["voice_persona"] = str(persona)
    if eff_model == "cosyvoice3-tts":
        if args.get("speed") is not None:
            payload["speed"] = max(0.5, min(2.0, float(args["speed"])))
    elif eff_model == "breeze-tts-2":
        for key in ("guidance_scale", "seed"):
            if args.get(key) is not None:
                payload[key] = args[key]
        if args.get("tight_rhythm") is not None:
            payload["tight_rhythm"] = bool(args.get("tight_rhythm"))
    elif eff_model == "fish-s2-pro":
        if args.get("seed") is not None:
            payload["seed"] = int(args["seed"])
        if args.get("prefer_bf16") is not None:
            payload["prefer_bf16"] = bool(args["prefer_bf16"])
        if args.get("speed") is not None:
            payload["speed"] = max(0.5, min(2.0, float(args["speed"])))
    elif eff_model == "indextts-2.5":
        for key in ("emotion_text", "emotion_audio_url", "emotion_vector", "emotion_alpha", "duration_scale", "seed"):
            if args.get(key) is not None:
                payload[key] = args[key]
        if args.get("speed") is not None:
            payload["speed"] = max(0.5, min(2.0, float(args["speed"])))
    elif eff_model == "voxcpm2":
        for key in ("guidance_scale", "seed"):
            if args.get(key) is not None:
                payload[key] = args[key]
        if args.get("ultimate_clone") is not None:
            payload["ultimate_clone"] = bool(args["ultimate_clone"])
        if args.get("speed") is not None:
            payload["speed"] = max(0.5, min(2.0, float(args["speed"])))
    try:
        result = _call_backend(ctx, "synthesize_voice", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"配音合成失败：{msg}", code="backend_error", retryable=False)
    audio_url = str(result.get("audio_url") or result.get("audio") or "").strip()
    if not audio_url:
        return _fail("配音后端没有返回音频地址", code="backend_error")
    take = {
        "audio_url": audio_url,
        "duration": result.get("duration") or 0,
        "route": "tts",
        "kind": "voice",
        "text": text,
        "voice_id": voice_id,
        "voice_name": voice.get("name") or voice.get("display_name") or voice_id,
        "model_id": result.get("model") or payload.get("model") or "",
        "style": payload.get("style") or "",
        "language": payload.get("language") or "",
        "requested_duration": args.get("requested_duration"),
        "created_at": time.time(),
    }
    takes = list(ctx.state.get("takes") or []) if isinstance(ctx.state.get("takes"), list) else []
    takes.append(take)
    artifact = {
        "type": "audio",
        "role": "take",
        "url": audio_url,
        "title": f"配音：{text[:24]}",
        "duration": take["duration"],
    }
    quick_entry = _quick_entry_from_take(
        take,
        ref_audio=str(ref_audio or audio_url),
        ref_text=str(ref_text or text),
    )
    voice_patch = _sync_voice_state_take(ctx, quick_entry=quick_entry)
    return _ok(
        f"已生成配音，时长 {round(float(take['duration'] or 0), 2)}s",
        data={"take": take, "result": {k: v for k, v in result.items() if k != "audio_base64"}},
        artifacts=[artifact],
        state_patch={"last_generation": take, "takes": takes[-12:], **voice_patch},
        suggestions=["运行 evaluate_voice 做客观验收", "试听后决定是否换音色或重试"],
    )


def tool_voice_convert(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    # A take freshly generated inside this run wins; otherwise attached VC source audio
    # (`vc_source_url`) beats any seeded context `last_generation` or stale history item.
    attached_vc = str(ctx.context.get("vc_source_url") or "").strip() if isinstance(ctx.context, dict) else ""
    if (
        attached_vc
        and not _fresh_last_generation(ctx)
        and not str(args.get("audio_url") or args.get("source_audio_url") or "").strip()
    ):
        args = {**args, "audio_url": attached_vc}
    resolved = _resolve_board_audio(
        ctx,
        args,
        ["vc_source_url", "source_audio_url", "active_voice_url", "active_audio_url"],
        ["vc_history", "quick_history"],
        allow_last=True,
        prefer_source_field=True,
    )
    source_url = resolved["audio_url"]
    if not source_url:
        return _fail("换声需要源音频地址，请先选择或导入一段配音/录音", code="missing_audio")
    hist_item = resolved.get("history_item") if isinstance(resolved.get("history_item"), dict) else {}
    target_voice_id = str(
        args.get("target_voice_id")
        or ctx.context.get("target_voice_id")
        or ctx.context.get("selected_voice_id")
        or hist_item.get("target_voice_id")
        or ""
    ).strip()
    target_voice_audio_url = str(args.get("target_voice_audio_url") or ctx.context.get("target_voice_audio_url") or "").strip()
    voice = _voice_record(ctx, target_voice_id) if target_voice_id else {}
    if not target_voice_audio_url:
        target_voice_audio_url = str(voice.get("refAudio") or voice.get("ref_audio") or "").strip()
    vc_engine = str(args.get("engine") or "cosyvoice3").strip().lower()
    vc_route = str(args.get("vc_route") or "").strip().lower()
    voice_anon = bool(args.get("voice_anonymization", False))
    allow_optional_target = (vc_engine == "seed_vc" and voice_anon) or (vc_engine == "vevo2" and vc_route == "editing")
    if not target_voice_id and not target_voice_audio_url and not allow_optional_target:
        return _fail("换声需要目标音色（target_voice_id 或参考音频）", code="missing_voice")
    payload: Dict[str, Any] = {
        "source_audio_url": source_url,
        "target_voice_id": target_voice_id,
        "target_voice_audio_url": target_voice_audio_url,
        "speed": float(args.get("speed") or 1.0),
        "num_inference_steps": int(args.get("num_inference_steps") or 10),
        "preclean": "true" if args.get("preclean") else "false",
        "engine": vc_engine,
    }
    if vc_route:
        payload["vc_route"] = vc_route
    if voice_anon:
        payload["voice_anonymization"] = True
    for opt_k in (
        "intelligibility_guidance_scale",
        "similarity_guidance_scale",
        "auto_f0_adjust",
        "semitone_shift",
        "prosody_ref_url",
        "style_ref_url",
        "target_text",
        "style_ref_text",
        "use_prosody_code",
        "use_pitch_shift",
        "denoise_engine",
        "lora_path",
        "lora_scale",
    ):
        if args.get(opt_k) is not None and args.get(opt_k) != "":
            payload[opt_k] = args[opt_k]
    if args.get("seed") is not None:
        payload["seed"] = str(args["seed"])
    try:
        result = _call_backend(ctx, "voice_convert", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"换声失败：{msg}", code="backend_error")
    audio_url = str(result.get("audio_url") or result.get("audio") or "").strip()
    if not audio_url:
        return _fail("换声后端没有返回音频地址", code="backend_error")
    take = {
        "audio_url": audio_url,
        "duration": result.get("duration") or 0,
        "route": "vc",
        "kind": "voice",
        "source_audio_url": result.get("source_audio_url") or source_url,
        "target_voice_id": target_voice_id,
        "target_voice_name": voice.get("name") or target_voice_id or "参考音色",
        "speed": payload["speed"],
        "created_at": time.time(),
    }
    takes = list(ctx.state.get("takes") or []) if isinstance(ctx.state.get("takes"), list) else []
    takes.append(take)
    artifact = {
        "type": "audio",
        "role": "take",
        "url": audio_url,
        "title": f"换声：{take['target_voice_name']}",
        "duration": take["duration"],
    }
    vc_entry = _vc_entry_from_take(take)
    voice_patch = _sync_voice_state_take(ctx, vc_entry=vc_entry)
    return _ok(
        f"换声完成，时长 {round(float(take['duration'] or 0), 2)}s",
        data={"take": take, "result": result},
        artifacts=[artifact],
        state_patch={"last_generation": take, "takes": takes[-12:], **voice_patch},
        suggestions=["运行 evaluate_voice 检查时长和响度", "试听对比源音频与换声结果"],
    )


def tool_evaluate_voice(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    last_gen = ctx.state.get("last_generation") if isinstance(ctx.state.get("last_generation"), dict) else {}
    if (
        not args.get("audio_url")
        and not args.get("audio_path")
        and last_gen.get("route") == "batch_render"
        and isinstance(last_gen.get("rendered_segments"), list)
        and len(last_gen.get("rendered_segments") or []) > 1
    ):
        per: List[Dict[str, Any]] = []
        issues: List[str] = []
        for seg in last_gen.get("rendered_segments") or []:
            if not isinstance(seg, dict) or not seg.get("audio_url"):
                continue
            seg_url = str(seg.get("audio_url") or "")
            wav_path = _resolve_wav_path(ctx, {}, seg_url)
            ver = verify_voice(
                {"audio_url": seg_url, "duration": seg.get("duration")},
                audio_path=wav_path,
                expected_text=str(seg.get("synth_text") or ""),
            )
            per.append({
                "segment_id": str(seg.get("segment_id") or ""),
                "audio_url": seg_url,
                "passed": bool(ver.get("passed")),
                "score": ver.get("score"),
                "issues": ver.get("issues") or [],
            })
            for issue in (ver.get("issues") or [])[:2]:
                issues.append(f"句 {seg.get('segment_id')}: {issue}")
        if per:
            passed = all(bool(x["passed"]) for x in per)
            avg_score = round(sum(float(x.get("score") or 0) for x in per) / len(per), 1)
            verification = {
                "kind": "voice",
                "passed": passed,
                "score": avg_score,
                "issues": issues[:6],
                "suggestions": [] if passed else ["查看未通过的句子并单独重录", "用 patch_adr_segment 或重新批量渲染修复问题句"],
                "audio_url": str(last_gen.get("audio_url") or per[-1]["audio_url"]),
                "segments": per,
            }
            summary = f"批量配音验收{'通过' if passed else '未通过'}：{sum(1 for x in per if x['passed'])}/{len(per)} 句通过，平均 {avg_score} 分"
            if issues:
                summary += "；" + "；".join(issues[:2])
            return _ok(
                summary,
                data={"verification": verification, "segments": per, "audio_url": verification["audio_url"]},
                verification=verification,
                state_patch={"last_verification": verification},
                suggestions=verification.get("suggestions") or [],
            )
    resolved = _resolve_board_audio(ctx, args, ["active_voice_url", "active_audio_url", "voice_audio_url"], ["vc_history", "quick_history"])
    audio_url = resolved["audio_url"]
    if not audio_url:
        return _fail("没有可验收的配音，请先生成或指定 audio_url", code="missing_audio")
    last = resolved.get("last") if isinstance(resolved.get("last"), dict) else {}
    hist = resolved.get("history_item") if isinstance(resolved.get("history_item"), dict) else {}
    expected_text = str(args.get("text") or last.get("text") or hist.get("text") or ctx.context.get("active_text") or ctx.context.get("script_text") or "")
    requested = args.get("requested_duration")
    if requested is None:
        requested = last.get("requested_duration") or ctx.context.get("voice_requested_duration")
    wav_path = _resolve_wav_path(ctx, args, audio_url)
    verification = verify_voice(
        {"audio_url": audio_url, "duration": args.get("duration") or resolved["duration"] or last.get("duration") or hist.get("duration")},
        audio_path=wav_path,
        expected_text=expected_text,
        requested_duration=float(requested) if isinstance(requested, (int, float)) or (isinstance(requested, str) and requested.replace(".", "", 1).isdigit()) else None,
    )
    mode = "通过" if verification["passed"] else "未通过"
    summary = f"配音验收{mode}：{verification['score']} 分"
    if verification.get("issues"):
        summary += "；" + "；".join(verification["issues"][:2])
    return _ok(
        summary,
        data={"verification": verification, "audio_url": audio_url},
        verification=verification,
        state_patch={"last_verification": verification},
        suggestions=verification.get("suggestions") or [],
    )


def tool_direct_longform_script(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    instruction = str(args.get("instruction") or "").strip()
    if not instruction:
        return _fail("direct_longform_script 需要编排指令 instruction", code="invalid_arguments")
    project = args.get("project") if isinstance(args.get("project"), dict) else ctx.context.get("active_project")
    if not isinstance(project, dict) or not project.get("segments"):
        return _fail("当前没有可编排的长篇剧本，请先切换到长篇剧本或创建剧本", code="missing_project")
    model = str(ctx.context.get("voice_model") or ctx.context.get("default_model") or project.get("model") or "").strip()
    proj_payload = dict(project)
    if model:
        proj_payload["model"] = model
    try:
        result = _call_backend(
            ctx,
            "direct_longform_script",
            payload={"instruction": instruction, "project": proj_payload},
        ) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"长篇剧本编排失败：{msg}", code="backend_error")
    plan = result.get("plan") if isinstance(result.get("plan"), dict) else {}
    summary = str(plan.get("summary") or plan.get("summary_zh") or plan.get("summary_en") or "已完成剧本与停顿编排")
    draft = dict(ctx.state.get("draft") or {}) if isinstance(ctx.state.get("draft"), dict) else {}
    draft["director_plan"] = {
        "project_id": str(project.get("id") or ""),
        "summary": summary,
        "segments": plan.get("segments") if isinstance(plan.get("segments"), list) else [],
        "fx_patch": plan.get("fx_patch") if isinstance(plan.get("fx_patch"), dict) else {},
    }
    updated_project = _apply_director_plan_to_project(project, plan)
    project_patch = _sync_voice_state_project(ctx, updated_project)
    return _ok(
        summary,
        data={"plan": plan, "project_id": project.get("id")},
        state_patch={"draft": draft, **project_patch},
        suggestions=["批量合成当前剧本", "撤销上次导演编排请恢复历史版本"],
    )


def tool_batch_render_longform(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    project = args.get("project") if isinstance(args.get("project"), dict) else ctx.context.get("active_project")
    if not isinstance(project, dict) or not isinstance(project.get("segments"), list):
        return _fail("当前没有可合成的长篇剧本", code="missing_project")
    raw_model = _resolve_voice_model(ctx, args.get("model"))
    raw_seg_ids = args.get("segment_ids")
    target_ids = {str(x) for x in raw_seg_ids} if isinstance(raw_seg_ids, list) and raw_seg_ids else None
    cast = [c for c in (project.get("cast") or []) if isinstance(c, dict)]
    cast_by_id = {str(c.get("roleId") or ""): c for c in cast}
    rendered: List[Dict[str, Any]] = []
    skipped: List[Dict[str, str]] = []
    for seg in project["segments"]:
        if not isinstance(seg, dict):
            continue
        seg_id = str(seg.get("id") or "")
        text = str(seg.get("text") or "").strip()
        if not seg_id or not text:
            continue
        if target_ids is not None and seg_id not in target_ids:
            continue
        role = cast_by_id.get(str(seg.get("roleId") or "")) or (cast[0] if cast else {})
        voice_id = str(role.get("voiceId") or "").strip()
        if not voice_id:
            skipped.append({"segment_id": seg_id, "reason": "missing_voice"})
            continue
        voice = _voice_record(ctx, voice_id)
        if raw_model == "cosyvoice3-tts" and not (role.get("refAudio") or voice.get("refAudio") or voice.get("ref_audio")):
            skipped.append({"segment_id": seg_id, "reason": "missing_ref_audio_for_cosy"})
            continue
        payload: Dict[str, Any] = {
            "text": text[:4000],
            "voice_id": voice_id,
            "style": str(seg.get("style") or ""),
            "language": str(role.get("lang") or project.get("lang") or "zh-CN"),
        }
        if raw_model:
            payload["model"] = raw_model
        ref_audio = role.get("refAudio") or voice.get("refAudio") or voice.get("ref_audio")
        if ref_audio:
            payload["ref_audio"] = str(ref_audio)
        ref_text = role.get("refText") or voice.get("refText") or voice.get("ref_text")
        if ref_text:
            payload["ref_text"] = str(ref_text)
        persona = role.get("persona") or voice.get("persona")
        if persona:
            payload["voice_persona"] = str(persona)
        if raw_model == "cosyvoice3-tts":
            speed_val = args.get("speed") if args.get("speed") is not None else ctx.context.get("cosy_speed")
            if speed_val is not None:
                payload["speed"] = max(0.5, min(2.0, float(speed_val)))
        try:
            res = _call_backend(ctx, "synthesize_voice", payload=payload) or {}
            audio_url = str(res.get("audio_url") or res.get("audio") or "").strip()
            if not audio_url:
                skipped.append({"segment_id": seg_id, "reason": "empty_audio"})
                continue
            rendered.append({
                "segment_id": seg_id,
                "audio_url": audio_url,
                "duration": float(res.get("duration") or 0),
                "synth_text": text,
                "synth_style": str(seg.get("style") or ""),
                "synth_role_id": str(seg.get("roleId") or ""),
            })
        except Exception as exc:
            skipped.append({"segment_id": seg_id, "reason": str(getattr(exc, "detail", None) or exc)[:120]})
    if not rendered:
        return _fail(
            f"批量合成未产出音频（跳过 {len(skipped)} 句）",
            code="batch_empty",
            suggestions=["检查当前引擎就绪状态与角色音色兼容性"],
        )
    take = {
        "audio_url": rendered[-1]["audio_url"],
        "duration": rendered[-1]["duration"],
        "route": "batch_render",
        "kind": "voice",
        "project_id": str(project.get("id") or ""),
        "rendered_segments": rendered,
        "skipped_segments": skipped,
        "created_at": time.time(),
    }
    summary = f"已批量合成 {len(rendered)} 句" + (f"，跳过 {len(skipped)} 句" if skipped else "")
    updated_project = _apply_batch_to_project(project, rendered)
    project_patch = _sync_voice_state_project(ctx, updated_project)
    return _ok(
        summary,
        data={"rendered": rendered, "skipped": skipped, "project_id": project.get("id")},
        artifacts=[{"type": "audio", "role": "take", "url": r["audio_url"], "title": f"句 {r['segment_id']}", "duration": r["duration"]} for r in rendered[-2:]],
        state_patch={"last_generation": take, **project_patch},
    )


def tool_patch_adr_segment(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    session = args.get("adr_session") if isinstance(args.get("adr_session"), dict) else ctx.context.get("adr_session")
    if not isinstance(session, dict) or not session.get("session_id") or not session.get("segments"):
        return _fail("当前没有打开的 ADR 补录会话，请先在 ADR 页面导入录音", code="missing_adr_session")
    segments = [s for s in (session.get("segments") or []) if isinstance(s, dict)]
    target_index = args.get("target_index")
    if not isinstance(target_index, int) or target_index < 0 or target_index >= len(segments):
        return _fail(f"target_index 需在 0–{len(segments) - 1} 之间", code="invalid_arguments")
    new_text = str(args.get("new_text") or "").strip()
    if not new_text:
        return _fail("patch_adr_segment 需要替换文本 new_text", code="invalid_arguments")
    model = _resolve_voice_model(ctx, args.get("model"), default="breeze-tts-2")
    is_gemini = model in {"gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"} or model.startswith("gemini-")
    engine = "gemini_api" if is_gemini else "breeze_local"
    payload: Dict[str, Any] = {
        "session_id": str(session["session_id"]),
        "audio_url": str(session.get("patched_audio_url") or session.get("audio_url") or ""),
        "segments": segments,
        "target_index": target_index,
        "new_text": new_text,
        "engine": engine,
        "model": model,
        "voice_id": str(args.get("voice_id") or ctx.context.get("selected_voice_id") or "") if is_gemini else "",
        "style": str(args.get("style") or ""),
        "tight_rhythm": bool(args.get("tight_rhythm")) if not is_gemini else False,
    }
    if model == "cosyvoice3-tts":
        speed_val = args.get("speed") if args.get("speed") is not None else ctx.context.get("cosy_speed")
        if speed_val is not None:
            payload["speed"] = max(0.5, min(2.0, float(speed_val)))
    elif not is_gemini and args.get("speed") is not None:
        payload["speed"] = max(0.5, min(2.0, float(args["speed"])))
    if not is_gemini:
        if args.get("seed") is not None:
            payload["seed"] = int(args["seed"])
        if args.get("guidance_scale") is not None:
            payload["guidance_scale"] = float(args["guidance_scale"])
        if isinstance(args.get("polyphone_fixes"), dict):
            payload["polyphone_fixes"] = {str(k): str(v) for k, v in args["polyphone_fixes"].items()}
        for extra_k in ("emotion_text", "emotion_audio_url", "emotion_vector", "emotion_alpha", "duration_scale", "ultimate_clone", "prefer_bf16"):
            if args.get(extra_k) is not None:
                payload[extra_k] = args[extra_k]
    try:
        res = _call_backend(ctx, "patch_adr_segment", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"ADR 局部补录失败：{msg}", code="backend_error")
    stitched_url = str(res.get("stitched_url") or "").strip()
    if not stitched_url:
        return _fail("ADR 补录未返回合成音频", code="backend_error")
    take = {
        "audio_url": stitched_url,
        "duration": float(res.get("duration") or session.get("duration") or 0),
        "route": "adr_patch",
        "kind": "voice",
        "session_id": str(session["session_id"]),
        "target_index": target_index,
        "segments": res.get("segments") if isinstance(res.get("segments"), list) else segments,
        "created_at": time.time(),
    }
    adr_patch = _sync_voice_state_adr(
        ctx,
        session_id=str(session["session_id"]),
        stitched_url=stitched_url,
        duration=take["duration"],
        target_index=target_index,
        new_text=new_text,
        res_segments=take.get("segments"),
    )
    return _ok(
        f"已完成第 #{target_index + 1} 句 ADR 无缝补录",
        data={"result": res, "take": take},
        artifacts=[{"type": "audio", "role": "take", "url": stitched_url, "title": f"ADR 补录 #{target_index + 1}", "duration": take["duration"]}],
        state_patch={"last_generation": take, **adr_patch},
        suggestions=["运行 evaluate_voice 检查补录母带响度与时长"],
    )


def _append_voice_take(ctx: ToolContext, take: Dict[str, Any]) -> List[Dict[str, Any]]:
    takes = list(ctx.state.get("takes") or []) if isinstance(ctx.state.get("takes"), list) else []
    takes.append(take)
    return takes[-12:]


def tool_design_voice(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    persona = str(args.get("persona") or "").strip()
    if not persona:
        return _fail("design_voice 需要人设描述 persona", code="invalid_arguments")
    model = _resolve_voice_model(ctx, args.get("model"))
    if model in ("cosyvoice3-tts", "indextts-2.5", "fish-s2-pro"):
        return _fail(f"{model} 不支持文字造音，请切换 Breeze-TTS-2、VoxCPM2 或 Gemini TTS", code="invalid_model")
    language_code = str(args.get("language_code") or ctx.context.get("language") or "zh-CN")
    gender = str(args.get("gender") or "male")
    display_name = str(args.get("display_name") or ("文字造音" if language_code.startswith("zh") else "Designed Voice"))
    sample_text = str(args.get("sample_text") or ctx.context.get("script_text") or "").strip()
    if not sample_text:
        sample_text = "有些故事，不需要大声宣讲，时间会替它说话。" if language_code.startswith("zh") else "Every great story begins with a voice that feels unmistakably real."
    payload = {
        "display_name": display_name,
        "language_code": language_code,
        "gender": gender,
        "persona": persona,
        "sample_text": sample_text,
        "model": model,
        "auto_translate_persona": bool(args.get("auto_translate_persona", True)),
    }
    if args.get("guidance_scale") is not None:
        payload["guidance_scale"] = float(args["guidance_scale"])
    if args.get("seed") is not None:
        payload["seed"] = int(args["seed"])
    try:
        res = _call_backend(ctx, "design_voice", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"文字造音失败：{msg}", code="backend_error")
    voice_id = str(res.get("voice_id") or "").strip()
    preview = str(res.get("preview_url") or res.get("audio_url") or "").strip()
    if not voice_id and not preview:
        return _fail("文字造音后端没有返回音色或试听音频", code="backend_error")
    dur = float(res.get("duration") or 0)
    take = {
        "audio_url": preview,
        "duration": dur,
        "route": "voice_design",
        "kind": "voice",
        "text": sample_text,
        "style": persona[:60],
        "voice_id": voice_id,
        "voice_name": str(res.get("display_name") or display_name),
        "model_id": model,
        "language": language_code,
        "gender": gender,
        "local": bool(res.get("local")),
        "ref_audio": str(res.get("ref_audio") or preview),
        "ref_text": str(res.get("ref_text") or sample_text),
        "persona": str(res.get("persona") or persona),
        "preview_url": preview,
        "created_at": time.time(),
    }
    takes = _append_voice_take(ctx, take)
    voice_patch = _sync_voice_state_take(
        ctx,
        quick_entry=_quick_entry_from_take(take, ref_audio=str(take.get("ref_audio") or preview), ref_text=sample_text) if preview else None,
    )
    return _ok(
        f"文字造音完成：{take['voice_name']}" + (f"，试听 {round(dur, 2)}s" if preview else ""),
        data={"voice": res, "take": take},
        artifacts=[{"type": "audio", "role": "take", "url": preview, "title": f"造音：{take['voice_name']}", "duration": dur}] if preview else [],
        state_patch={"last_generation": take, "takes": takes, **voice_patch},
        suggestions=["试听并决定是否保存/用于合成", "运行 evaluate_voice 检查成品"],
    )


def tool_clone_voice(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    if not _has_backend(ctx, "clone_voice"):
        return _fail("后端未配置本地克隆能力（clone_voice）", code="backend_unavailable")
    attachment = ctx.context.get("voice_attachment")
    attachment = attachment if isinstance(attachment, dict) else {}
    att_ref = str(attachment.get("ref_audio") or "").strip()
    source = str(args.get("source_audio_url") or args.get("audio_url") or "").strip()
    used_attachment = False
    if not source and att_ref:
        source = att_ref
        used_attachment = True
    if not source:
        resolved = _resolve_board_audio(ctx, {}, ["active_voice_url", "active_audio_url", "recording_url"], ["quick_history", "vc_history"])
        source = resolved.get("audio_url") or ""
    if not source:
        return _fail("克隆需要参考音频 source_audio_url（或先在聊天框上传参考音频）", code="missing_audio")
    lang = str(args.get("language_code") or ctx.context.get("language") or "zh-CN")
    display_name = str(args.get("display_name") or "克隆声优").strip()
    ref_text = str(args.get("ref_text") or "").strip()
    if not ref_text and attachment.get("ref_text") and (used_attachment or source == att_ref):
        ref_text = str(attachment.get("ref_text") or "")
    clone_model = _resolve_voice_model(ctx, args.get("model"))
    payload = {
        "source_audio_url": source,
        "display_name": display_name,
        "language_code": lang,
        "ref_text": ref_text,
        "instructions": str(args.get("instructions") or ""),
        "sample_text": str(args.get("sample_text") or ""),
        "model": clone_model,
    }
    if clone_model == "cosyvoice3-tts":
        if args.get("speed") is not None:
            payload["speed"] = args["speed"]
        if args.get("seed") is not None:
            payload["seed"] = args["seed"]
    else:
        for key in ("guidance_scale", "seed"):
            if args.get(key) is not None:
                payload[key] = args[key]
    if args.get("denoise_engine"):
        payload["denoise_engine"] = str(args["denoise_engine"]).strip()
    if args.get("preclean") is not None:
        payload["preclean"] = "true" if args.get("preclean") else "false"
    try:
        res = _call_backend(ctx, "clone_voice", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"克隆音色失败：{msg}", code="backend_error")
    voice_id = str(res.get("voice_id") or "").strip()
    ref_audio = str(res.get("ref_audio") or source)
    preview = str(res.get("preview_url") or ref_audio)
    if not voice_id:
        return _fail("克隆后端没有返回音色 ID", code="backend_error")
    dur = float(res.get("duration") or 0)
    take = {
        "audio_url": preview,
        "duration": dur,
        "route": "voice_clone",
        "kind": "voice",
        "voice_id": voice_id,
        "voice_name": str(res.get("display_name") or display_name),
        "model_id": str(res.get("model") or clone_model or "breeze-tts-2"),
        "language": lang,
        "local": True,
        "ref_audio": ref_audio,
        "ref_text": str(res.get("ref_text") or args.get("ref_text") or ""),
        "preview_url": preview,
        "sample_text": str(args.get("sample_text") or ""),
        "created_at": time.time(),
        # The preview is the reference/audition of a library voice, not a delivered take.
        "requires_verification": False,
    }
    takes = _append_voice_take(ctx, take)
    return _ok(
        f"克隆音色完成：{take['voice_name']}",
        data={"voice": res, "take": take, "asr_warning": res.get("asr_warning") or ""},
        artifacts=[{"type": "audio", "role": "take", "url": preview, "title": f"克隆试听：{take['voice_name']}", "duration": dur}] if preview else [],
        state_patch={"last_generation": take, "takes": takes},
        suggestions=["用新音色合成一段台词", "检查声优库里是否出现该音色"],
    )


def tool_save_voice(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_board_audio(ctx, args, ["active_voice_url", "active_audio_url", "recording_url"], ["quick_history", "vc_history"])
    audio_url = str(args.get("audio_url") or resolved.get("audio_url") or "").strip()
    if not audio_url:
        return _fail("save_voice 需要音频地址 audio_url 或先有一段配音", code="missing_audio")
    hist = resolved.get("history_item") if isinstance(resolved.get("history_item"), dict) else {}
    name = str(args.get("name") or ctx.context.get("voice_name") or "保存声优").strip()[:80]
    lang = str(args.get("language_code") or ctx.context.get("language") or "zh-CN")
    gender = str(args.get("gender") or "neutral")
    ref_text = str(args.get("ref_text") or hist.get("text") or ctx.context.get("script_text") or "")
    desc = str(args.get("desc") or "").strip() or ref_text[:44]
    dur = float(args.get("duration") or resolved.get("duration") or hist.get("duration") or 0)
    vid = f"voice_saved_{int(time.time() * 1000)}"
    voice = {
        "id": vid,
        "name": name,
        "lang": lang,
        "gender": gender,
        "refAudio": audio_url,
        "refText": ref_text,
        "previewAudio": audio_url,
        "dur": dur,
        "persona": str(args.get("persona") or ""),
        "desc": desc,
        "source": "saved_take",
    }
    if _has_backend(ctx, "save_voice"):
        try:
            res = _call_backend(ctx, "save_voice", payload={"voice": voice}) or {}
        except Exception as exc:
            msg = getattr(exc, "detail", None) or str(exc)
            return _fail(f"保存声优到服务端库失败：{msg}", code="backend_error")
        saved_voice = res.get("voice") if isinstance(res.get("voice"), dict) else None
        if saved_voice:
            voice = {**voice, **saved_voice}
            vid = str(voice.get("id") or vid)
    take = {
        "audio_url": audio_url,
        "duration": dur,
        "route": "voice_saved",
        "kind": "voice",
        "voice_id": vid,
        "voice_name": str(voice.get("name") or name),
        "model_id": str(ctx.context.get("voice_model") or ""),
        "created_at": time.time(),
        "voice": voice,
        "requires_verification": False,
    }
    takes = _append_voice_take(ctx, take)
    return _ok(
        f"已保存声优「{voice.get('name') or name}」到服务端声优库",
        data={"voice": voice},
        state_patch={"last_generation": take, "takes": takes},
        suggestions=["用这个声优合成一段台词", "在声优库查看或导出该音色"],
    )


def tool_export_voice(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    if not _has_backend(ctx, "export_voice"):
        return _fail("后端未配置音频导出能力（export_voice）", code="backend_unavailable")
    resolved = _resolve_board_audio(ctx, args, ["active_voice_url", "active_audio_url", "recording_url"], ["quick_history", "vc_history"])
    audio_url = str(args.get("audio_url") or resolved.get("audio_url") or "").strip()
    if not audio_url:
        return _fail("export_voice 需要音频地址 audio_url 或先有一段配音", code="missing_audio")
    fmt = str(args.get("format") or "wav").lower()
    if fmt not in {"wav", "mp3", "flac"}:
        return _fail("format 仅支持 wav / mp3 / flac", code="invalid_arguments")
    title = str(args.get("title") or ctx.context.get("project_name") or "sonora_voice")
    try:
        res = _call_backend(ctx, "export_voice", payload={"audio_url": audio_url, "format": fmt, "title": title}) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"导出失败：{msg}", code="backend_error")
    saved_path = str(res.get("saved_path") or res.get("path") or "")
    if not saved_path:
        # Backend may return a downloadable URL if local export dir is disabled.
        saved_path = str(res.get("download_url") or res.get("audio_url") or "")
    if not saved_path:
        return _fail("导出后端没有返回保存路径", code="backend_error")
    return _ok(
        f"已导出 {fmt.upper()}：{saved_path}",
        data={"saved_path": saved_path, "format": fmt, "filename": res.get("filename") or ""},
        state_patch={"last_export": {"audio_url": audio_url, "saved_path": saved_path, "format": fmt}},
        suggestions=["在访达/资源管理器中打开导出文件", "检查文件时长与响度"],
    )


def _pick_enum(value: Any, allowed: tuple, default: str) -> str:
    v = str(value or default).strip().lower()
    return v if v in allowed else default


def tool_remix_voice(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    if not _has_backend(ctx, "remix_voice"):
        return _fail("后端未配置音色微调能力（remix_voice）", code="backend_unavailable")
    base_voice = str(args.get("base_voice") or ctx.context.get("selected_voice_id") or ctx.context.get("voice_id") or "").strip()
    if not base_voice:
        return _fail("微调音色需要 base_voice（或在配音台先选中一个音色）", code="missing_voice")
    voice = _voice_record(ctx, base_voice) if base_voice else {}
    model = _resolve_voice_model(ctx, args.get("model"))
    lang = str(args.get("language_code") or voice.get("lang") or voice.get("language") or ctx.context.get("language") or "zh-CN")
    display_name = str(args.get("display_name") or f"{voice.get('name') or 'Voice'} Remix").strip()[:80]
    preview_only = bool(args.get("preview_only", False))
    payload: Dict[str, Any] = {
        "base_voice": base_voice,
        "base_persona": str(args.get("base_persona") or voice.get("persona") or voice.get("description") or ""),
        "display_name": display_name,
        "age_shift": _pick_enum(args.get("age_shift"), ("same", "younger", "older"), "same"),
        "warmth": _pick_enum(args.get("warmth"), ("balanced", "lighter", "warmer"), "balanced"),
        "pitch_shift": _pick_enum(args.get("pitch_shift"), ("same", "deeper", "brighter"), "same"),
        "pace_shift": _pick_enum(args.get("pace_shift"), ("same", "slower", "faster"), "same"),
        "note": str(args.get("note") or ""),
        "audition_text": str(args.get("audition_text") or ctx.context.get("script_text") or ""),
        "model": model,
        "auto_translate_note": bool(args.get("auto_translate_note", True)),
        "language_code": lang,
        "preview_only": preview_only,
    }
    ref_audio = args.get("ref_audio") or voice.get("refAudio") or voice.get("ref_audio")
    if ref_audio:
        payload["ref_audio"] = str(ref_audio)
    ref_text = args.get("ref_text") or voice.get("refText") or voice.get("ref_text")
    if ref_text:
        payload["ref_text"] = str(ref_text)
    try:
        res = _call_backend(ctx, "remix_voice", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"音色微调失败：{msg}", code="backend_error")
    preview = str(res.get("preview_url") or res.get("audio") or "").strip()
    dur = float(res.get("duration") or 0)
    direction = str(res.get("direction") or res.get("remix_prompt") or "")
    if preview_only:
        take = {
            "audio_url": preview,
            "duration": dur,
            "route": "remix_preview",
            "kind": "voice",
            "voice_id": base_voice,
            "voice_name": f"{voice.get('name') or base_voice} 微调试听",
            "model_id": model,
            "local": bool(res.get("local")),
            "direction": direction,
            "persona": str(res.get("persona") or res.get("remix_prompt") or ""),
            "created_at": time.time(),
        }
        takes = _append_voice_take(ctx, take)
        if not preview:
            return _fail("微调后端没有返回试听音频", code="backend_error")
        return _ok(
            f"微调试听已生成，时长 {round(dur, 2)}s",
            data={"result": res, "take": take},
            artifacts=[{"type": "audio", "role": "take", "url": preview, "title": f"微调试听：{display_name}", "duration": dur}],
            state_patch={"last_generation": take, "takes": takes},
            suggestions=["试听后决定是否保存为新声优", "调整年龄/温暖度/音高/语速后再试听"],
        )
    voice_id = str(res.get("voice_id") or "").strip()
    if not voice_id:
        return _fail("微调后端没有返回音色 ID", code="backend_error")
    local = bool(res.get("local")) or model in {"breeze-tts-2", "cosyvoice3-tts"}
    preview = preview or str(res.get("ref_audio") or "")
    local_voice: Dict[str, Any] | None = None
    if local:
        local_voice = {
            "id": voice_id,
            "name": display_name,
            "lang": lang,
            "gender": voice.get("gender") if voice.get("gender") in ("male", "female", "neutral") else "neutral",
            "refAudio": str(res.get("ref_audio") or preview or ref_audio or ""),
            "refText": str(res.get("ref_text") or payload.get("audition_text") or ref_text or ""),
            "previewAudio": preview,
            "dur": dur,
            "desc": str(res.get("persona") or direction or "Remixed voice")[:60],
            "persona": str(res.get("persona") or direction or ""),
            "source": "remix",
        }
    take = {
        "audio_url": preview,
        "duration": dur,
        "route": "voice_remix",
        "kind": "voice",
        "voice_id": voice_id,
        "voice_name": display_name,
        "model_id": model,
        "language": lang,
        "local": local,
        "preview_url": preview,
        "ref_audio": str(res.get("ref_audio") or ref_audio or ""),
        "ref_text": str(res.get("ref_text") or payload.get("audition_text") or ""),
        "persona": str(res.get("persona") or direction or ""),
        "direction": direction,
        "created_at": time.time(),
    }
    if local_voice:
        take["voice"] = local_voice
    takes = _append_voice_take(ctx, take)
    return _ok(
        f"音色微调完成：{display_name}",
        data={"result": res, "take": take},
        artifacts=[{"type": "audio", "role": "take", "url": preview, "title": f"微调声优：{display_name}", "duration": dur}] if preview else [],
        state_patch={"last_generation": take, "takes": takes},
        suggestions=["用新声优合成一段台词", "不满意可降低调整幅度后重试"],
    )


def tool_cast_arena(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    if not _has_backend(ctx, "cast_arena"):
        return _fail("后端未配置选角盲听能力（cast_arena）", code="backend_unavailable")
    brief = str(args.get("brief") or "").strip()
    audition_text = str(args.get("audition_text") or ctx.context.get("script_text") or "").strip()
    if not brief:
        return _fail("cast_arena 需要选角要求 brief（例如：温柔自然的纪录片旁白）", code="invalid_arguments")
    if not audition_text:
        return _fail("cast_arena 需要试听台词 audition_text", code="invalid_arguments")
    model = _resolve_voice_model(ctx, args.get("model"))
    lang = str(args.get("language_code") or ctx.context.get("language") or "zh-CN")
    gender = _pick_enum(args.get("gender"), ("male", "female", "neutral"), "male")
    payload: Dict[str, Any] = {
        "brief": brief,
        "language_code": lang,
        "gender": gender,
        "audition_text": audition_text,
        "model": model,
        "auto_translate_brief": bool(args.get("auto_translate_brief", True)),
    }
    try:
        res = _call_backend(ctx, "cast_arena", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"选角盲听生成失败：{msg}", code="backend_error")
    raw_candidates = res.get("candidates")
    candidates = [c for c in raw_candidates if isinstance(c, dict)] if isinstance(raw_candidates, list) else []
    if not candidates:
        return _fail("选角后端没有返回候选音色", code="backend_error")
    stored = []
    lines = []
    for c in candidates[:4]:
        preview = str(c.get("preview_url") or c.get("audio_url") or "")
        slot = str(c.get("slot") or "")
        vid = str(c.get("voice_id") or "")
        stored.append({
            "slot": slot,
            "angle": str(c.get("angle") or ""),
            "voice_id": vid,
            "preview_url": preview,
            "ref_audio": str(c.get("ref_audio") or preview),
            "ref_text": str(c.get("ref_text") or audition_text),
            "duration": float(c.get("duration") or 0),
            "persona": str(c.get("persona") or ""),
            "local": bool(c.get("local")),
            "model": model,
            "language_code": lang,
            "gender": gender,
            "display_name": f"Arena_{slot}_{str(c.get('angle') or 'Voice')}",
        })
        lines.append(f"{slot}={vid}")
    ctx.store.upsert_memory(
        "fact",
        "arena_last_candidates",
        {"model": model, "language_code": lang, "gender": gender, "candidates": stored, "created_at": time.time()},
        weight=1.0,
        source="agent",
    )
    artifacts = [
        {"type": "audio", "role": "take", "url": c["preview_url"], "title": f"候选 {c['slot']} · {c['angle']}", "duration": c["duration"]}
        for c in stored
        if c.get("preview_url")
    ]
    return _ok(
        "已生成 4 路选角盲听：" + "，".join(lines) + "。试听后说「选 A/B/C/D」即可保存胜出候选并清理其余候选。",
        data={"candidates": stored, "model": model, "translation_note": res.get("translation_note") or ""},
        artifacts=artifacts,
        state_patch={"arena_candidates": stored},
        suggestions=["听完四个候选后说：选 A", "可以要求调整 brief 后重新生成四路候选"],
    )


def tool_pick_cast_winner(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    if not _has_backend(ctx, "pick_cast_winner"):
        return _fail("后端未配置选角候选清理能力（pick_cast_winner）", code="backend_unavailable")
    candidates = ctx.state.get("arena_candidates")
    arena_meta: Dict[str, Any] = {}
    if not isinstance(candidates, list) or not candidates:
        for item in ctx.store.list_memory(limit=50):
            if item.get("key") == "arena_last_candidates" and isinstance(item.get("value"), dict):
                arena_meta = item["value"]
                candidates = arena_meta.get("candidates") if isinstance(arena_meta.get("candidates"), list) else []
                break
    candidates = [c for c in (candidates or []) if isinstance(c, dict)]
    winner_slot = str(args.get("winner_slot") or "").strip().upper()
    winner_id = str(args.get("winner_id") or "").strip()
    winner: Dict[str, Any] = {}
    if winner_slot:
        winner = next((c for c in candidates if str(c.get("slot") or "").upper() == winner_slot), {})
        if not winner:
            return _fail("找不到该候选编号，请先用 cast_arena 生成选角盲听", code="missing_voice")
        winner_id = str(winner.get("voice_id") or "")
    elif winner_id:
        winner = next((c for c in candidates if str(c.get("voice_id") or "") == winner_id), {})
    if not winner_id:
        return _fail("pick_cast_winner 需要 winner_slot（A/B/C/D）或 winner_id", code="invalid_arguments")
    reject_ids = [str(c.get("voice_id") or "") for c in candidates if str(c.get("voice_id") or "") and str(c.get("voice_id") or "") != winner_id]
    if isinstance(args.get("reject_ids"), list):
        reject_ids = [str(x) for x in args["reject_ids"] if str(x) and str(x) != winner_id]
    try:
        res = _call_backend(ctx, "pick_cast_winner", payload={"winner_id": winner_id, "reject_ids": reject_ids}) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"选角候选清理失败：{msg}", code="backend_error")
    if not winner:
        winner = {"voice_id": winner_id, "slot": winner_slot, "angle": "", "preview_url": "", "duration": 0.0, "local": not winner_id.startswith("voice_"), "model": arena_meta.get("model") or _resolve_voice_model(ctx, None), "language_code": arena_meta.get("language_code") or "zh-CN", "gender": arena_meta.get("gender") or "neutral"}
    local = bool(winner.get("local"))
    preview = str(winner.get("preview_url") or winner.get("ref_audio") or "")
    display_name = str(winner.get("display_name") or f"Arena_{winner.get('slot') or 'Voice'}_{winner.get('angle') or ''}").strip("_")
    local_voice: Dict[str, Any] | None = None
    if local:
        local_voice = {
            "id": winner_id,
            "name": display_name,
            "lang": str(winner.get("language_code") or "zh-CN"),
            "gender": winner.get("gender") if winner.get("gender") in ("male", "female", "neutral") else "neutral",
            "refAudio": str(winner.get("ref_audio") or preview),
            "refText": str(winner.get("ref_text") or ""),
            "previewAudio": preview,
            "dur": float(winner.get("duration") or 0),
            "desc": str(winner.get("angle") or "Cast arena winner"),
            "persona": str(winner.get("persona") or ""),
            "source": "design",
        }
    take = {
        "audio_url": preview,
        "duration": float(winner.get("duration") or 0),
        "route": "voice_arena_pick",
        "kind": "voice",
        "voice_id": winner_id,
        "voice_name": display_name,
        "model_id": str(winner.get("model") or arena_meta.get("model") or _resolve_voice_model(ctx, None)),
        "language": str(winner.get("language_code") or arena_meta.get("language_code") or "zh-CN"),
        "local": local,
        "preview_url": preview,
        "ref_audio": str(winner.get("ref_audio") or preview),
        "ref_text": str(winner.get("ref_text") or ""),
        "persona": str(winner.get("persona") or ""),
        "created_at": time.time(),
        "requires_verification": False,
    }
    if local_voice:
        take["voice"] = local_voice
    return _ok(
        f"已选定候选 {winner.get('slot') or winner_id} 并清理其余候选",
        data={"result": res, "winner": winner, "take": take},
        artifacts=[{"type": "audio", "role": "take", "url": preview, "title": f"胜出候选：{display_name}", "duration": take["duration"]}] if preview else [],
        state_patch={"last_generation": take},
        suggestions=["用新声优合成一段台词", "在声优库查看已保存的胜出音色"],
    )


def _is_cloud_voice(voice: Optional[Dict[str, Any]], voice_id: str) -> bool:
    """Classify a voice as Gemini Cloud vs local (Breeze/CosyVoice/saved take).

    The board's voice record is authoritative (``source == "cloud"``). Only when no record
    is available do we fall back to the id shape — and ``voice_saved_*`` (locally saved
    takes) is never treated as a cloud voice even though it starts with ``voice_``.
    """
    vid = str(voice_id or "")
    if vid.startswith("voice_saved_"):
        return False
    source = str((voice or {}).get("source") or (voice or {}).get("type_source") or "").strip().lower()
    if source:
        return source == "cloud"
    return vid.startswith("voice_")


def tool_delete_voice(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    voice_id = str(args.get("voice_id") or ctx.context.get("selected_voice_id") or "").strip()
    if not voice_id:
        return _fail("delete_voice 需要 voice_id（或先选中一个音色）", code="missing_voice")
    voice = _voice_record(ctx, voice_id)
    local = not _is_cloud_voice(voice, voice_id)
    if local and not voice:
        return _fail(f"找不到本地音色「{voice_id}」", code="voice_not_found")
    name = str((voice or {}).get("name") or (voice or {}).get("display_name") or voice_id)
    if not _has_backend(ctx, "delete_voice"):
        return _fail("后端未配置删除音色能力（delete_voice）", code="backend_unavailable")
    try:
        # Always go through the backend so local voices are removed from VOICE_LIBRARY_FILE
        # on disk (not only from the browser cache) and cloud voices hit the Gemini API.
        res = _call_backend(ctx, "delete_voice", payload={"voice_id": voice_id, "local": local}) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"删除{'本地' if local else '云端'}音色失败：{msg}", code="backend_error")
    if isinstance(res, dict):
        res = {**res, "display_name": res.get("display_name") or name}
    take = {
        "audio_url": "",
        "duration": 0.0,
        "route": "voice_deleted",
        "kind": "voice",
        "voice_id": voice_id,
        "voice_name": name,
        "local": local,
        "model_id": str(ctx.context.get("voice_model") or ""),
        "created_at": time.time(),
        "requires_verification": False,
    }
    return _ok(
        f"已删除{'本地' if local else '云端'}声优「{name}」",
        data={"result": res, "take": take},
        state_patch={"last_generation": take},
        suggestions=["查看剩下的声优", "如果误删可以重新克隆或造音"],
    )


def tool_synthesize_dialogue(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    raw_turns = args.get("turns")
    if not isinstance(raw_turns, list) or not raw_turns:
        return _fail("synthesize_dialogue 需要非空 turns 数组", code="invalid_arguments")
    model = _resolve_voice_model(ctx, args.get("model"))
    default_voice = str(ctx.context.get("selected_voice_id") or ctx.context.get("voice_id") or "").strip()
    turns: List[Dict[str, Any]] = []
    for idx, t in enumerate(raw_turns[:40]):
        if not isinstance(t, dict):
            continue
        text = str(t.get("text") or "").strip()
        if not text:
            continue
        voice_id = str(t.get("voice_id") or default_voice).strip()
        if not voice_id:
            return _fail(f"第 {idx + 1} 轮对话缺少 voice_id", code="invalid_arguments")
        voice = _voice_record(ctx, voice_id)
        turn = {
            "id": str(t.get("id") or f"turn_{idx + 1}"),
            "speaker": str(t.get("speaker") or f"Speaker {idx + 1}"),
            "voice_id": voice_id,
            "text": text[:4000],
            "style": str(t.get("style") or ""),
            "voice_persona": str(t.get("voice_persona") or voice.get("persona") or voice.get("description") or ""),
            "ref_audio": t.get("ref_audio") or voice.get("refAudio") or voice.get("ref_audio"),
            "ref_text": str(t.get("ref_text") or voice.get("refText") or voice.get("ref_text") or ""),
            "language": str(t.get("language") or voice.get("lang") or ctx.context.get("language") or "zh-CN"),
        }
        if model in ("cosyvoice3-tts", "indextts-2.5"):
            if not turn["ref_audio"]:
                return _fail(f"第 {idx + 1} 轮缺少参考音频，{model} 不支持无参考音色的对话合成", code="missing_ref_audio")
            if t.get("speed") is not None:
                turn["speed"] = max(0.5, min(2.0, float(t["speed"])))
            if model == "indextts-2.5":
                for ek in ("emotion_text", "emotion_audio_url", "emotion_vector", "emotion_alpha", "duration_scale", "seed"):
                    if t.get(ek) is not None:
                        turn[ek] = t[ek]
        elif model in ("breeze-tts-2", "fish-s2-pro", "voxcpm2"):
            if t.get("guidance_scale") is not None:
                turn["guidance_scale"] = t["guidance_scale"]
            if t.get("seed") is not None:
                turn["seed"] = t["seed"]
            if t.get("ultimate_clone") is not None:
                turn["ultimate_clone"] = bool(t["ultimate_clone"])
            if t.get("prefer_bf16") is not None:
                turn["prefer_bf16"] = bool(t["prefer_bf16"])
            turn["tight_rhythm"] = bool(t.get("tight_rhythm"))
        turns.append(turn)
    if not turns:
        return _fail("turns 中没有有效台词", code="invalid_arguments")
    payload: Dict[str, Any] = {
        "model": model,
        "turns": turns,
        "prefer_native": bool(args.get("prefer_native", True)),
        "single_pass_dialogue": bool(args.get("single_pass_dialogue", True)),
    }
    if args.get("lora_path"):
        payload["lora_path"] = str(args["lora_path"]).strip()
    if args.get("lora_scale") is not None:
        payload["lora_scale"] = float(args["lora_scale"])
    try:
        res = _call_backend(ctx, "tts_dialogue", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"对话合成失败：{msg}", code="backend_error")
    master = str(res.get("master_url") or res.get("audio_url") or "").strip()
    if not master:
        return _fail("对话合成后端没有返回母带地址", code="backend_error")
    dur = float(res.get("duration") or 0)
    take = {
        "audio_url": master,
        "duration": dur,
        "route": "dialogue",
        "kind": "voice",
        "text": " / ".join(t["text"] for t in turns)[:500],
        "voice_id": default_voice or turns[0]["voice_id"],
        "voice_name": "对话合成",
        "model_id": model,
        "segments": res.get("segments") if isinstance(res.get("segments"), list) else [],
        "mode": res.get("mode") or "",
        "created_at": time.time(),
    }
    takes = _append_voice_take(ctx, take)
    voice_patch = _sync_voice_state_take(
        ctx,
        quick_entry=_quick_entry_from_take(take, ref_audio=master, ref_text=take.get("text") or ""),
    )
    return _ok(
        f"对话合成完成，共 {len(turns)} 轮，时长 {round(dur, 2)}s",
        data={"result": res, "take": take},
        artifacts=[{"type": "audio", "role": "take", "url": master, "title": "多角色对话", "duration": dur}],
        state_patch={"last_generation": take, "takes": takes, **voice_patch},
        suggestions=["运行 evaluate_voice 检查母带响度与时长", "试听各轮音色衔接是否自然"],
    )


def tool_generate_sfx(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    prompt = str(args.get("prompt") or "").strip()
    if not prompt:
        return _fail("generate_sfx 需要 prompt", code="invalid_arguments")
    sfx_ctx = ctx.context.get("sfx") if isinstance(ctx.context.get("sfx"), dict) else {}
    try:
        duration = float(args.get("duration") if args.get("duration") is not None else (sfx_ctx.get("duration") or 8.0))
    except (TypeError, ValueError):
        duration = 8.0
    duration = max(1.0, min(380.0, duration))
    track_type = str(args.get("track_type") or sfx_ctx.get("trackType") or sfx_ctx.get("track_type") or "sfx")
    if track_type not in {"sfx", "music", "instrument"}:
        track_type = "sfx"
    payload: Dict[str, Any] = {
        "prompt": prompt[:1200],
        "duration": duration,
        "track_type": track_type,
        "steps": int(args.get("steps") or sfx_ctx.get("steps") or 12),
        "cfg_scale": float(args.get("cfg_scale") or sfx_ctx.get("cfgScale") or sfx_ctx.get("cfg_scale") or 2.5),
        "normalize": bool(args.get("normalize") if args.get("normalize") is not None else sfx_ctx.get("normalize", True)),
        "loop_crossfade": bool(args.get("loop_crossfade") if args.get("loop_crossfade") is not None else sfx_ctx.get("loopCrossfade", False)),
    }
    if args.get("auto_translate") is not None:
        payload["auto_translate"] = bool(args["auto_translate"])
    elif "autoTranslate" in sfx_ctx and sfx_ctx.get("autoTranslate") is not None:
        payload["auto_translate"] = bool(sfx_ctx["autoTranslate"])
    if args.get("source_audio_url"):
        payload["source_audio_url"] = str(args["source_audio_url"]).strip()
    if args.get("audio_input_kind"):
        payload["audio_input_kind"] = str(args["audio_input_kind"]).strip()
    if args.get("init_noise_level") is not None:
        payload["init_noise_level"] = float(args["init_noise_level"])
    if args.get("inpaint_mask_start_sec") is not None:
        payload["inpaint_mask_start_sec"] = str(args["inpaint_mask_start_sec"])
    if args.get("inpaint_mask_end_sec") is not None:
        payload["inpaint_mask_end_sec"] = str(args["inpaint_mask_end_sec"])
    neg = args.get("negative_prompt") if args.get("negative_prompt") is not None else sfx_ctx.get("negativePrompt")
    if neg:
        payload["negative_prompt"] = str(neg)[:600]
    seed = args.get("seed") if args.get("seed") is not None else sfx_ctx.get("seed")
    if seed not in (None, ""):
        try:
            payload["seed"] = int(seed)
        except (TypeError, ValueError):
            pass
    try:
        result = _call_backend(ctx, "generate_sfx", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"音效生成失败：{msg}", code="backend_error")
    audio_url = str(result.get("audio_url") or "").strip()
    if not audio_url:
        return _fail("音效后端没有返回音频地址", code="backend_error")
    take = {
        "audio_url": audio_url,
        "duration": result.get("duration") or duration,
        "route": "sfx_generate",
        "kind": "sfx",
        "prompt": prompt,
        "effective_prompt": result.get("effective_prompt") or prompt,
        "track_type": track_type,
        "requested_duration": duration,
        "loop_crossfade": payload["loop_crossfade"],
        "seed": result.get("seed"),
        "steps": result.get("steps") or payload["steps"],
        "cfg_scale": result.get("cfg_scale") or payload["cfg_scale"],
        "model_id": result.get("model") or result.get("model_id") or "",
        "created_at": time.time(),
    }
    takes = list(ctx.state.get("takes") or []) if isinstance(ctx.state.get("takes"), list) else []
    takes.append(take)
    artifact = {
        "type": "audio",
        "role": "take",
        "url": audio_url,
        "title": f"音效：{prompt[:24]}",
        "duration": take["duration"],
    }
    return _ok(
        f"已生成音效，时长 {round(float(take['duration'] or 0), 2)}s",
        data={"take": take, "result": result},
        artifacts=[artifact],
        state_patch={"last_generation": take, "takes": takes[-12:]},
        suggestions=["运行 evaluate_sfx 做客观验收", "可换种子或调整提示词再生成对比"],
    )


_SFX_BILINGUAL_SYNONYMS: List[tuple[str, ...]] = [
    ("雨", "rain", "rainy", "drizzle"),
    ("雷", "thunder", "storm"),
    ("风", "wind", "breeze"),
    ("海", "浪", "ocean", "wave", "sea"),
    ("火", "柴火", "fire", "campfire", "crackle"),
    ("钢琴", "piano", "felt"),
    ("吉他", "guitar", "acoustic"),
    ("大提琴", "cello"),
    ("小提琴", "violin", "strings"),
    ("古筝", "guzheng"),
    ("鼓", "drum", "drums", "percussion", "beat"),
    ("贝斯", "bass"),
    ("悬疑", "紧张", "suspense", "thriller", "tension"),
    ("温暖", "治愈", "warm", "cozy", "healing"),
    ("脚步", "footstep", "footsteps", "step"),
    ("门", "door", "slam", "creak"),
    ("城市", "街头", "city", "street", "urban"),
    ("警笛", "siren"),
    ("转场", "whoosh", "riser", "transition"),
]


def _expand_sfx_query_tokens(query: str) -> List[str]:
    base = [t for t in _text_tokens(query) if t]
    low = query.lower()
    expanded = set(base)
    for group in _SFX_BILINGUAL_SYNONYMS:
        if any(term in low or term in expanded for term in group):
            expanded.update(group)
    return list(expanded)


def tool_search_sfx_library(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    query = str(args.get("query") or "").strip()
    limit = max(1, min(20, int(args.get("limit") or 8)))
    raw = ctx.context.get("sfx_history") or ctx.context.get("sfx_library")
    items = [x for x in raw if isinstance(x, dict)] if isinstance(raw, list) else []
    tokens = _expand_sfx_query_tokens(query)
    scored: List[tuple[float, Dict[str, Any]]] = []
    for item in items:
        hay = " ".join(str(item.get(k) or "") for k in ("prompt", "effectivePrompt", "effective_prompt", "trackType", "track_type", "name", "title")).lower()
        score = 0.0
        if query and query.lower() in hay:
            score += 4.0
        for tok in tokens:
            if tok and tok in hay:
                score += 1.0
        if score > 0:
            scored.append((score, item))
    scored.sort(key=lambda pair: pair[0], reverse=True)
    matches = [
        {
            "id": s.get("id") or "",
            "prompt": s.get("prompt") or s.get("title") or s.get("name") or "",
            "audio_url": s.get("audioUrl") or s.get("audio_url") or "",
            "duration": s.get("duration") or 0,
            "track_type": s.get("trackType") or s.get("track_type") or "",
            "score": round(score, 2),
        }
        for score, s in scored[:limit]
    ]
    if matches:
        summary = f"音效历史中找到 {len(matches)} 条与“{query}”相关的结果"
    else:
        summary = f"音效历史中没有找到与“{query}”匹配的结果"
    return _ok(summary, data={"query": query, "matches": matches, "library_count": len(items)})


def tool_mix_sfx(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    backing_input = ctx.context.get("backing_input") if isinstance(ctx.context.get("backing_input"), dict) else {}
    quick = _history_items(ctx, ["quick_history"])
    source_url = str(args.get("source_url") or ctx.context.get("recording_url") or ctx.context.get("source_audio_url") or (quick[0].get("audio_url") or quick[0].get("audioUrl") if quick else "") or "").strip()
    backing_url = str(args.get("backing_url") or ctx.context.get("backing_url") or ctx.context.get("backing_audio_url") or backing_input.get("source_url") or backing_input.get("sourceUrl") or "").strip()
    if not source_url or not backing_url:
        return _fail("混音需要录音地址和伴奏地址（source_url / backing_url）", code="invalid_arguments")
    payload = {
        "source_url": source_url,
        "backing_url": backing_url,
        "source_db": float(args.get("source_db") if args.get("source_db") is not None else -3.0),
        "backing_db": float(args.get("backing_db") if args.get("backing_db") is not None else -6.0),
    }
    try:
        result = _call_backend(ctx, "mix_sfx", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"混音失败：{msg}", code="backend_error")
    audio_url = str(result.get("audio_url") or result.get("audio") or "").strip()
    if not audio_url:
        return _fail("混音后端没有返回音频地址", code="backend_error")
    take = {
        "audio_url": audio_url,
        "duration": result.get("duration") or 0,
        "route": "mix",
        "kind": "sfx",
        "source_url": source_url,
        "backing_url": backing_url,
        "created_at": time.time(),
    }
    takes = list(ctx.state.get("takes") or []) if isinstance(ctx.state.get("takes"), list) else []
    takes.append(take)
    artifact = {"type": "audio", "role": "take", "url": audio_url, "title": "混音结果", "duration": take["duration"]}
    return _ok(
        f"混音完成，时长 {round(float(take['duration'] or 0), 2)}s",
        data={"take": take, "result": result},
        artifacts=[artifact],
        state_patch={"last_generation": take, "takes": takes[-12:]},
        suggestions=["运行 evaluate_sfx 检查成品"],
    )


def tool_postprocess_sfx(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_board_audio(ctx, args, ["active_sfx_url", "sfx_audio_url", "active_audio_url"], ["sfx_history"])
    audio_url = resolved["audio_url"]
    if not audio_url:
        return _fail("没有可精修的音效，请先生成或指定 audio_url", code="missing_audio")
    payload: Dict[str, Any] = {"audio_url": audio_url}
    for key in ("trim_start_sec", "trim_end_sec", "fade_in_sec", "fade_out_sec", "gain_db", "highpass_hz", "lowpass_hz", "stereo_width"):
        if args.get(key) is not None:
            try:
                payload[key] = float(args[key])
            except (TypeError, ValueError):
                pass
    if args.get("seamless_loop") is not None:
        payload["seamless_loop"] = bool(args["seamless_loop"])
    if args.get("loop_crossfade_ms") is not None:
        try:
            payload["loop_crossfade_ms"] = int(args["loop_crossfade_ms"])
        except (TypeError, ValueError):
            pass
    reverb = str(args.get("reverb_preset") or "none").strip().lower()
    if reverb in {"none", "room", "hall", "garage", "outdoor"}:
        payload["reverb_preset"] = reverb
    if args.get("normalize") is not None:
        payload["normalize"] = bool(args["normalize"])
    try:
        result = _call_backend(ctx, "postprocess_sfx", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"音效精修失败：{msg}", code="backend_error")
    out_url = str(result.get("audio_url") or "").strip()
    if not out_url:
        return _fail("音效精修未返回音频地址", code="backend_error")
    ops = result.get("operations") if isinstance(result.get("operations"), list) else []
    op_label = " / ".join(str(x) for x in ops[:4]) if ops else "精修"
    take = {
        "audio_url": out_url,
        "duration": result.get("duration") or 0,
        "route": "sfx_postprocess",
        "kind": "sfx",
        "prompt": f"精修：{op_label}",
        "loop_crossfade": bool(result.get("loop_crossfade")),
        "track_type": (resolved.get("history_item") or {}).get("track_type") or (resolved.get("history_item") or {}).get("trackType") or "sfx",
        "created_at": time.time(),
    }
    takes = list(ctx.state.get("takes") or []) if isinstance(ctx.state.get("takes"), list) else []
    takes.append(take)
    artifact = {
        "type": "audio",
        "role": "take",
        "url": out_url,
        "title": f"精修：{op_label}"[:32],
        "duration": take["duration"],
    }
    return _ok(
        f"已完成音效精修（{op_label}），时长 {round(float(take['duration'] or 0), 2)}s",
        data={"take": take, "result": result, "operations": ops},
        artifacts=[artifact],
        state_patch={"last_generation": take, "takes": takes[-12:]},
        suggestions=["运行 evaluate_sfx 检查响度与削波", "可继续叠加混响或裁剪淡出"],
    )


def tool_duck_mix_voice_bgm(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    latest_voice = ctx.context.get("latest_voice_take") if isinstance(ctx.context.get("latest_voice_take"), dict) else {}
    quick = _history_items(ctx, ["quick_history"])
    voice_url = str(
        args.get("voice_url")
        or latest_voice.get("audio_url")
        or latest_voice.get("audioUrl")
        or ctx.context.get("recording_url")
        or (quick[0].get("audio_url") or quick[0].get("audioUrl") if quick else "")
        or ""
    ).strip()
    focused_sfx = ctx.context.get("focused_sfx_take") if isinstance(ctx.context.get("focused_sfx_take"), dict) else {}
    sfx_hist = _history_items(ctx, ["sfx_history"])
    bgm_url = str(
        args.get("bgm_url")
        or ctx.context.get("active_sfx_url")
        or focused_sfx.get("audio_url")
        or focused_sfx.get("audioUrl")
        or ctx.context.get("backing_url")
        or (sfx_hist[0].get("audio_url") or sfx_hist[0].get("audioUrl") if sfx_hist else "")
        or ""
    ).strip()
    if not voice_url:
        return _fail("未找到可用的配音或录音（请先在配音台生成一句旁白，或传入 voice_url）", code="missing_audio")
    if not bgm_url:
        return _fail("未找到可用的背景配乐（请先生成一段配乐，或传入 bgm_url）", code="missing_audio")
    payload: Dict[str, Any] = {"voice_url": voice_url, "bgm_url": bgm_url}
    for key in ("voice_db", "bgm_db", "duck_amount", "intro_pad_sec", "outro_pad_sec", "bgm_fade_in_sec", "bgm_fade_out_sec"):
        if args.get(key) is not None:
            try:
                payload[key] = float(args[key])
            except (TypeError, ValueError):
                pass
    try:
        result = _call_backend(ctx, "duck_mix_voice_bgm", payload=payload) or {}
    except Exception as exc:
        msg = getattr(exc, "detail", None) or str(exc)
        return _fail(f"自动闪避混音失败：{msg}", code="backend_error")
    out_url = str(result.get("audio_url") or "").strip()
    if not out_url:
        return _fail("自动闪避混音未返回音频地址", code="backend_error")
    take = {
        "audio_url": out_url,
        "duration": result.get("duration") or 0,
        "route": "sfx_duck_mix",
        "kind": "sfx",
        "track_type": "music",
        "prompt": "配音 + 配乐自动闪避混音",
        "voice_url": voice_url,
        "bgm_url": bgm_url,
        "created_at": time.time(),
    }
    takes = list(ctx.state.get("takes") or []) if isinstance(ctx.state.get("takes"), list) else []
    takes.append(take)
    artifact = {
        "type": "audio",
        "role": "take",
        "url": out_url,
        "title": "配音 + 配乐自动闪避",
        "duration": take["duration"],
    }
    return _ok(
        f"已完成配音 + 配乐自动闪避混音，成品时长 {round(float(take['duration'] or 0), 2)}s",
        data={"take": take, "result": result},
        artifacts=[artifact],
        state_patch={"last_generation": take, "takes": takes[-12:]},
        suggestions=["运行 evaluate_sfx 检查母带削波与响度", "如需调整背景音量可改 bgm_db 或 duck_amount 重混"],
    )


def tool_evaluate_sfx(ctx: ToolContext, args: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _resolve_board_audio(ctx, args, ["active_sfx_url", "sfx_audio_url", "active_audio_url"], ["sfx_history"])
    audio_url = resolved["audio_url"]
    if not audio_url:
        return _fail("没有可验收的音效，请先生成或指定 audio_url", code="missing_audio")
    last = resolved.get("last") if isinstance(resolved.get("last"), dict) else {}
    hist = resolved.get("history_item") if isinstance(resolved.get("history_item"), dict) else {}
    requested = args.get("requested_duration")
    if requested is None:
        requested = last.get("requested_duration") or ctx.context.get("sfx_requested_duration")
    loop = bool(args.get("loop") if args.get("loop") is not None else (last.get("loop_crossfade") or hist.get("loop_crossfade") or hist.get("loopCrossfade") or ctx.context.get("sfx_loop")))
    wav_path = _resolve_wav_path(ctx, args, audio_url)
    verification = verify_sfx(
        {"audio_url": audio_url, "duration": args.get("duration") or resolved["duration"] or last.get("duration") or hist.get("duration")},
        audio_path=wav_path,
        requested_duration=float(requested) if isinstance(requested, (int, float)) or (isinstance(requested, str) and requested.replace(".", "", 1).isdigit()) else None,
        loop=loop,
    )
    mode = "通过" if verification["passed"] else "未通过"
    summary = f"音效验收{mode}：{verification['score']} 分"
    if verification.get("issues"):
        summary += "；" + "；".join(verification["issues"][:2])
    return _ok(
        summary,
        data={"verification": verification, "audio_url": audio_url},
        verification=verification,
        state_patch={"last_verification": verification},
        suggestions=verification.get("suggestions") or [],
    )



class ToolRegistry:
    def __init__(self) -> None:
        self._tools: Dict[str, ToolSpec] = {}
        self._register_defaults()

    def register(self, spec: ToolSpec) -> None:
        self._tools[spec.name] = spec

    def get(self, name: str) -> Optional[ToolSpec]:
        return self._tools.get(name)

    def specs(self, allowed: Optional[List[str]] = None) -> List[ToolSpec]:
        if allowed is None:
            return list(self._tools.values())
        allow = set(allowed)
        return [spec for spec in self._tools.values() if spec.name in allow]

    def public_specs(self, allowed: Optional[List[str]] = None) -> List[Dict[str, Any]]:
        return [spec.public() for spec in self.specs(allowed)]

    def validate_arguments(self, name: str, args: Any, allowed: Optional[List[str]] = None) -> ToolSpec:
        spec = self._tools.get(name)
        if spec is None:
            raise ToolError(f"未知工具：{name}", code="unknown_tool")
        if allowed is not None and name not in set(allowed):
            raise ToolError(f"当前板块的 Agent Profile 不支持工具：{name}", code="tool_not_allowed")
        if args is None:
            args = {}
        if not isinstance(args, dict):
            raise ToolError("工具参数必须是 JSON 对象", code="invalid_arguments")
        required = spec.parameters.get("required") or []
        missing = [k for k in required if k not in args or args[k] is None]
        if missing:
            raise ToolError(f"缺少必填参数：{', '.join(missing)}", code="invalid_arguments")
        return spec

    def execute(self, name: str, args: Any, ctx: ToolContext) -> Dict[str, Any]:
        spec = self.validate_arguments(name, args)
        if ctx.cancel_check():
            return _fail("任务已取消", code="cancelled")
        try:
            result = spec.handler(ctx, args if isinstance(args, dict) else {})
            if not isinstance(result, dict):
                return _fail("工具返回格式无效", code="invalid_tool_result")
            lowered = {k: v for k, v in result.items()}
            if "ok" not in lowered:
                lowered["ok"] = True
            return lowered
        except ToolError as exc:
            return _fail(exc.message, code=exc.code, retryable=exc.retryable)
        except Exception as exc:  # defensive boundary: one tool failure must not crash a run
            logging.getLogger(__name__).exception("Agent tool %s raised unexpected exception", name)
            detail = getattr(exc, "detail", None)
            if isinstance(detail, str) and detail.strip():
                msg = detail.strip()
            elif isinstance(exc, (ValueError, RuntimeError, TimeoutError)) and str(exc).strip():
                msg = str(exc).strip()
            else:
                msg = "工具执行遇到意外错误，请稍后重试。"
            return _fail(msg, code="tool_exception", retryable=False)

    def _register_defaults(self) -> None:
        self.register(ToolSpec(
            "inspect_engine", "查看可用引擎与模型状态。",
            _schema(), tool_inspect_engine, side_effect="read",
        ))
        self.register(ToolSpec(
            "inspect_song", "查看当前选中歌曲和当前 Agent 草稿的概况。",
            _schema({"song_id": {"type": "string", "description": "可选歌曲 ID；省略时使用当前选中歌曲"}}),
            tool_inspect_song, side_effect="read",
        ))
        self.register(ToolSpec(
            "search_library", "在本地歌库标题、风格、歌词中搜索相关歌曲。",
            _schema({"query": {"type": "string"}, "limit": {"type": "integer"}}, ["query"]),
            tool_search_library, side_effect="read",
        ))
        self.register(ToolSpec(
            "compose_song", "调用 Sonora 写词能力创作或改写歌词、标题、风格与编曲参数。",
            _schema({
                "idea": {"type": "string", "description": "创作想法；改词时可只给 instruction"},
                "instruction": {"type": "string", "description": "对当前草稿的修改指令"},
                "current_draft": {"type": "object"},
                "language": {"type": "string"},
                "instrumental": {"type": "boolean"},
                "section_target": {"type": "string"},
                "inspiration": {"type": "object"},
            }),
            tool_compose_song, side_effect="write", retryable=True,
        ))
        self.register(ToolSpec(
            "generate_song", "根据草稿或参数调用生成引擎渲染音频；支持 text2music/cover/repaint/extend。",
            _schema({
                "style_prompt": {"type": "string"},
                "lyrics": {"type": "string"},
                "instrumental": {"type": "boolean"},
                "duration_sec": {"type": "number"},
                "bpm": {"type": "integer"},
                "route": {"type": "string", "enum": ["text2music", "cover", "repaint", "extend"]},
                "model_id": {"type": "string"},
                "source_song_url": {"type": "string"},
                "title": {"type": "string"},
                "draft": {"type": "object"},
            }),
            tool_generate_song, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "evaluate_song", "对生成音频做客观验收：文件/响度/削波/时长/歌词对齐漏句检查。",
            _schema({
                "song_id": {"type": "string"},
                "audio_url": {"type": "string"},
                "lyrics": {"type": "string"},
                "duration": {"type": "number"},
                "requested_duration": {"type": "number"},
                "language": {"type": "string"},
                "instrumental": {"type": "boolean"},
                "audio_path": {"type": "string"},
                "alignment": {"type": "object"},
                "target_bpm": {"type": "integer"},
            }),
            tool_evaluate_song, side_effect="read", retryable=True,
        ))
        self.register(ToolSpec(
            "separate_stems", "把人声和伴奏分离为 2 轨或 6 轨分轨。",
            _schema({
                "audio_url": {"type": "string"},
                "song_id": {"type": "string"},
                "mode": {"type": "string", "enum": ["auto", "2stem", "6stem"]},
            }),
            tool_separate_stems, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "transcribe_score", "调用 SheetSage2（ABC）或 MuScriptor（多乐器复调 MIDI）把音频扒谱。",
            _schema({
                "audio_url": {"type": "string"},
                "song_id": {"type": "string"},
                "format": {"type": "string", "enum": ["abc", "midi"]},
                "instruments": {"type": "string"},
                "model_id": {"type": "string", "enum": ["muscriptor_large", "muscriptor_medium"]},
            }),
            tool_transcribe_score, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "fix_lyrics", "对指定时间区间做改词修音（局部重绘或锁伴奏替换）。",
            _schema({
                "audio_url": {"type": "string"},
                "song_id": {"type": "string"},
                "lyrics": {"type": "string"},
                "line_text": {"type": "string"},
                "start_sec": {"type": "number"},
                "end_sec": {"type": "number"},
                "mode": {"type": "string", "enum": ["fast_repaint", "lock_accompaniment"]},
                "repaint_strength": {"type": "number"},
            }, ["start_sec", "end_sec"]),
            tool_fix_lyrics, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "revoice_instrumental", "把现有歌曲改成纯音乐或指定乐器/编曲风格版本。",
            _schema({
                "audio_url": {"type": "string"},
                "song_id": {"type": "string"},
                "style_prompt": {"type": "string"},
                "instrument_preset": {"type": "string"},
                "model_id": {"type": "string"},
            }),
            tool_revoice_instrumental, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "repaint_section", "局部重绘歌曲某一时间区间；未指定区间时尝试使用对齐结果中的漏句区间。",
            _schema({
                "audio_url": {"type": "string"},
                "song_id": {"type": "string"},
                "start_sec": {"type": "number"},
                "end_sec": {"type": "number"},
                "style_prompt": {"type": "string"},
                "lyrics": {"type": "string"},
                "instrumental": {"type": "boolean"},
            }),
            tool_repaint_section, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "extend_song", "续写并延长现有歌曲。",
            _schema({
                "audio_url": {"type": "string"},
                "song_id": {"type": "string"},
                "target_duration_sec": {"type": "number"},
                "goal": {"type": "string", "enum": ["auto", "section", "full", "outro"]},
                "lyrics": {"type": "string"},
                "style_prompt": {"type": "string"},
            }),
            tool_extend_song, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "ai_cover", "用指定音色对现有歌曲做 AI 翻唱（支持 SoulX-Singer SVC、YingMusic-Singer+、Vevo2、SeedVC）。",
            _schema({
                "audio_url": {"type": "string"},
                "song_id": {"type": "string"},
                "voice_id": {"type": "string"},
                "voice_audio_url": {"type": "string"},
                "mode": {"type": "string"},
                "engine": {"type": "string", "enum": ["soulx_singer_svc", "yingmusic_singer_plus", "vevo2", "seed_vc"]},
                "style_ref_url": {"type": "string"},
                "vevo2_route": {"type": "string"},
                "use_prosody_code": {"type": "boolean"},
                "source_shift_steps": {"type": "integer"},
                "lyrics": {"type": "string"},
            }),
            tool_ai_cover, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "remember_preference", "写入长期偏好记忆。",
            _schema({
                "kind": {"type": "string", "enum": ["preference", "taste", "fact"]},
                "key": {"type": "string"},
                "value": {},
                "weight": {"type": "number"},
            }, ["key", "value"]),
            tool_remember_preference, side_effect="write",
        ))
        self.register(ToolSpec(
            "forget_preference", "删除长期记忆。",
            _schema({
                "id": {"type": "string"},
                "kind": {"type": "string"},
                "key": {"type": "string"},
            }),
            tool_forget_preference, side_effect="write",
        ))
        self.register(ToolSpec(
            "save_project_version", "保存当前工程版本快照。",
            _schema({
                "project_id": {"type": "string"},
                "name": {"type": "string"},
                "state": {"type": "object"},
                "note": {"type": "string"},
            }),
            tool_save_project_version, side_effect="write",
        ))
        self.register(ToolSpec(
            "restore_project_version", "恢复指定历史工程版本。",
            _schema({"project_id": {"type": "string"}, "version": {"type": "integer"}}, ["version"]),
            tool_restore_project_version, side_effect="write",
        ))
        self.register(ToolSpec(
            "compare_takes", "对比两份 take 验收指标。",
            _schema({
                "take_a": {"type": "object"},
                "take_b": {"type": "object"},
                "take_a_index": {"type": "integer"},
                "take_b_index": {"type": "integer"},
            }),
            tool_compare_takes, side_effect="read",
        ))
        # ---- voice (配音台) profile tools
        self.register(ToolSpec(
            "list_voices", "列出并筛选可用本地/云端音色。",
            _schema({"query": {"type": "string"}, "limit": {"type": "integer"}}),
            tool_list_voices, side_effect="read",
        ))
        self.register(ToolSpec(
            "synthesize_voice", "多引擎文本转语音（含情感/克隆/时长控制）。",
            _schema({
                "text": {"type": "string"},
                "voice_id": {"type": "string"},
                "model": {"type": "string"},
                "style": {"type": "string"},
                "language": {"type": "string"},
                "ref_audio": {"type": "string"},
                "ref_text": {"type": "string"},
                "voice_persona": {"type": "string"},
                "speed": {"type": "number"},
                "guidance_scale": {"type": "number"},
                "seed": {"type": "integer"},
                "tight_rhythm": {"type": "boolean"},
                "emotion_text": {"type": "string"},
                "emotion_audio_url": {"type": "string"},
                "emotion_vector": {"type": "string"},
                "emotion_alpha": {"type": "number"},
                "duration_scale": {"type": "number"},
                "ultimate_clone": {"type": "boolean"},
                "prefer_bf16": {"type": "boolean"},
                "requested_duration": {"type": "number"},
            }, ["text"]),
            tool_synthesize_voice, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "voice_convert", "原声换声（cosyvoice3/seed_vc/vevo2）。",
            _schema({
                "audio_url": {"type": "string"},
                "engine": {"type": "string", "enum": ["cosyvoice3", "seed_vc", "vevo2"]},
                "vc_route": {"type": "string"},
                "target_voice_id": {"type": "string"},
                "target_voice_audio_url": {"type": "string"},
                "voice_anonymization": {"type": "boolean"},
                "speed": {"type": "number"},
                "num_inference_steps": {"type": "integer"},
                "seed": {"type": "integer"},
                "preclean": {"type": "boolean"},
                "denoise_engine": {"type": "string"},
            }),
            tool_voice_convert, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "evaluate_voice", "配音客观验收（时长/响度/削波/静音）。",
            _schema({
                "audio_url": {"type": "string"},
                "audio_path": {"type": "string"},
                "text": {"type": "string"},
                "duration": {"type": "number"},
                "requested_duration": {"type": "number"},
            }),
            tool_evaluate_voice, side_effect="read", retryable=True,
        ))
        self.register(ToolSpec(
            "direct_longform_script", "AI 编排长篇剧本语气、停顿与后处理。",
            _schema({
                "instruction": {"type": "string", "description": "编排指令，如：改成电影预告感，关键转折前加停顿"},
                "project": {"type": "object"},
            }, ["instruction"]),
            tool_direct_longform_script, side_effect="write",
        ))
        self.register(ToolSpec(
            "batch_render_longform", "批量合成长篇剧本段落。",
            _schema({
                "segment_ids": {"type": "array", "items": {"type": "string"}},
                "model": {"type": "string"},
                "speed": {"type": "number"},
            }),
            tool_batch_render_longform, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "patch_adr_segment", "ADR 指定句多引擎无缝补录。",
            _schema({
                "target_index": {"type": "integer"},
                "new_text": {"type": "string"},
                "style": {"type": "string"},
                "model": {"type": "string"},
                "voice_id": {"type": "string"},
                "guidance_scale": {"type": "number"},
                "speed": {"type": "number"},
                "tight_rhythm": {"type": "boolean"},
                "seed": {"type": "integer"},
                "polyphone_fixes": {"type": "object"},
                "emotion_text": {"type": "string"},
                "emotion_audio_url": {"type": "string"},
                "emotion_vector": {"type": "string"},
                "emotion_alpha": {"type": "number"},
                "duration_scale": {"type": "number"},
                "ultimate_clone": {"type": "boolean"},
                "prefer_bf16": {"type": "boolean"},
            }, ["target_index", "new_text"]),
            tool_patch_adr_segment, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "design_voice", "文字人设造音并试听（Breeze/VoxCPM2/Gemini）。",
            _schema({
                "persona": {"type": "string", "description": "音色人设描述"},
                "display_name": {"type": "string"},
                "language_code": {"type": "string"},
                "gender": {"type": "string", "enum": ["male", "female", "neutral"]},
                "sample_text": {"type": "string"},
                "model": {"type": "string"},
                "guidance_scale": {"type": "number"},
                "seed": {"type": "integer"},
                "auto_translate_persona": {"type": "boolean"},
            }, ["persona"]),
            tool_design_voice, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "clone_voice", "用参考音频克隆本地声优。",
            _schema({
                "source_audio_url": {"type": "string"},
                "display_name": {"type": "string"},
                "language_code": {"type": "string"},
                "ref_text": {"type": "string"},
                "instructions": {"type": "string"},
                "sample_text": {"type": "string"},
                "guidance_scale": {"type": "number"},
                "seed": {"type": "integer"},
                "denoise_engine": {"type": "string"},
            }),
            tool_clone_voice, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "remix_voice", "微调现有音色年龄/温暖度/音高/语速，可试听或另存。",
            _schema({
                "base_voice": {"type": "string", "description": "基础音色 ID；省略时使用当前选中音色"},
                "base_persona": {"type": "string"},
                "display_name": {"type": "string"},
                "age_shift": {"type": "string", "enum": ["same", "younger", "older"]},
                "warmth": {"type": "string", "enum": ["balanced", "lighter", "warmer"]},
                "pitch_shift": {"type": "string", "enum": ["same", "deeper", "brighter"]},
                "pace_shift": {"type": "string", "enum": ["same", "slower", "faster"]},
                "note": {"type": "string"},
                "audition_text": {"type": "string"},
                "model": {"type": "string"},
                "ref_audio": {"type": "string"},
                "ref_text": {"type": "string"},
                "language_code": {"type": "string"},
                "preview_only": {"type": "boolean", "description": "true 只生成试听；false 保存为新声优"},
                "auto_translate_note": {"type": "boolean"},
            }),
            tool_remix_voice, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "cast_arena", "生成 A/B/C/D 四路盲听选角候选（Breeze/Gemini）。",
            _schema({
                "brief": {"type": "string", "description": "选角要求/人设简介"},
                "audition_text": {"type": "string"},
                "language_code": {"type": "string"},
                "gender": {"type": "string", "enum": ["male", "female", "neutral"]},
                "model": {"type": "string"},
                "auto_translate_brief": {"type": "boolean"},
            }, ["brief", "audition_text"]),
            tool_cast_arena, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "pick_cast_winner", "选定选角胜出候选并清理其余。",
            _schema({
                "winner_slot": {"type": "string", "enum": ["A", "B", "C", "D"]},
                "winner_id": {"type": "string"},
                "reject_ids": {"type": "array", "items": {"type": "string"}},
            }),
            tool_pick_cast_winner, side_effect="destructive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "delete_voice", "删除指定声优并清理工程绑定。",
            _schema({
                "voice_id": {"type": "string", "description": "要删除的音色 ID；省略时删除当前选中音色"},
            }),
            tool_delete_voice, side_effect="destructive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "save_voice", "把配音保存为本地声优。",
            _schema({
                "audio_url": {"type": "string"},
                "name": {"type": "string"},
                "language_code": {"type": "string"},
                "gender": {"type": "string", "enum": ["male", "female", "neutral"]},
                "ref_text": {"type": "string"},
                "desc": {"type": "string"},
                "persona": {"type": "string"},
            }),
            tool_save_voice, side_effect="write",
        ))
        self.register(ToolSpec(
            "export_voice", "导出配音为 WAV/MP3/FLAC。",
            _schema({
                "audio_url": {"type": "string"},
                "format": {"type": "string", "enum": ["wav", "mp3", "flac"]},
                "title": {"type": "string"},
            }),
            tool_export_voice, side_effect="write",
        ))
        self.register(ToolSpec(
            "synthesize_dialogue", "合成多角色多轮对话母带。",
            _schema({
                "turns": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "speaker": {"type": "string"},
                            "voice_id": {"type": "string"},
                            "text": {"type": "string"},
                            "style": {"type": "string"},
                            "ref_audio": {"type": "string"},
                            "ref_text": {"type": "string"},
                            "language": {"type": "string"},
                            "speed": {"type": "number"},
                            "voice_persona": {"type": "string"},
                            "guidance_scale": {"type": "number"},
                            "seed": {"type": "integer"},
                            "tight_rhythm": {"type": "boolean"},
                        },
                    },
                },
                "model": {"type": "string"},
                "prefer_native": {"type": "boolean"},
                "single_pass_dialogue": {"type": "boolean"},
            }, ["turns"]),
            tool_synthesize_dialogue, side_effect="expensive", requires_approval=True,
        ))
        # ---- sfx (音效与配乐) profile tools
        self.register(ToolSpec(
            "generate_sfx", "根据提示词或源音频生成音效、配乐或纯器乐（Stable Audio 3 支持文本生成、init_audio 改造与 inpaint_audio 重绘/续写）。",
            _schema({
                "prompt": {"type": "string", "description": "声音描述/提示词"},
                "negative_prompt": {"type": "string"},
                "duration": {"type": "number", "description": "时长（秒），1-380"},
                "track_type": {"type": "string", "enum": ["sfx", "music", "instrument"]},
                "steps": {"type": "integer"},
                "cfg_scale": {"type": "number"},
                "seed": {"type": "integer"},
                "normalize": {"type": "boolean"},
                "loop_crossfade": {"type": "boolean"},
                "auto_translate": {"type": "boolean"},
                "source_audio_url": {"type": "string"},
                "audio_input_kind": {"type": "string", "enum": ["", "init_audio", "inpaint_audio"]},
                "init_noise_level": {"type": "number"},
                "inpaint_mask_start_sec": {"type": "string"},
                "inpaint_mask_end_sec": {"type": "string"},
            }, ["prompt"]),
            tool_generate_sfx, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "search_sfx_library", "在音效与配乐历史中搜索标题或提示词相关的素材。",
            _schema({"query": {"type": "string"}, "limit": {"type": "integer"}}, ["query"]),
            tool_search_sfx_library, side_effect="read",
        ))
        self.register(ToolSpec(
            "mix_sfx", "把录音与伴奏按增益混音（需要录音与伴奏两段本地音频）。",
            _schema({
                "source_url": {"type": "string"},
                "backing_url": {"type": "string"},
                "source_db": {"type": "number"},
                "backing_db": {"type": "number"},
            }),
            tool_mix_sfx, side_effect="expensive", requires_approval=True,
        ))
        self.register(ToolSpec(
            "postprocess_sfx", "对已有音效/配乐执行确定性 FFmpeg 后期精修（裁剪、淡入淡出、无缝循环、增益、高/低通滤波、混响预设、立体声展宽）。",
            _schema({
                "audio_url": {"type": "string"},
                "trim_start_sec": {"type": "number"},
                "trim_end_sec": {"type": "number"},
                "fade_in_sec": {"type": "number"},
                "fade_out_sec": {"type": "number"},
                "seamless_loop": {"type": "boolean"},
                "loop_crossfade_ms": {"type": "integer"},
                "gain_db": {"type": "number"},
                "highpass_hz": {"type": "number"},
                "lowpass_hz": {"type": "number"},
                "reverb_preset": {"type": "string", "enum": ["none", "room", "hall", "garage", "outdoor"]},
                "stereo_width": {"type": "number"},
                "normalize": {"type": "boolean"},
            }),
            tool_postprocess_sfx, side_effect="write", requires_approval=False,
        ))
        self.register(ToolSpec(
            "duck_mix_voice_bgm", "跨板块将配音旁白与背景配乐做 sidechain 自动闪避混音（BGM 自动循环铺满、说话压低、停顿抬起、首尾渐入渐出）。",
            _schema({
                "voice_url": {"type": "string"},
                "bgm_url": {"type": "string"},
                "voice_db": {"type": "number"},
                "bgm_db": {"type": "number"},
                "duck_amount": {"type": "number"},
                "intro_pad_sec": {"type": "number"},
                "outro_pad_sec": {"type": "number"},
                "bgm_fade_in_sec": {"type": "number"},
                "bgm_fade_out_sec": {"type": "number"},
            }),
            tool_duck_mix_voice_bgm, side_effect="write", requires_approval=False,
        ))
        self.register(ToolSpec(
            "evaluate_sfx", "对音效/配乐结果做客观验收：文件、时长、响度、削波、静音与尾部静音。",
            _schema({
                "audio_url": {"type": "string"},
                "audio_path": {"type": "string"},
                "duration": {"type": "number"},
                "requested_duration": {"type": "number"},
                "loop": {"type": "boolean"},
            }),
            tool_evaluate_sfx, side_effect="read", retryable=True,
        ))