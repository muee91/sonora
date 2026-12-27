"""Sonora voices API routes (extracted from server.py).

All mutable server globals, managers, paths, and helpers are accessed via
`import server as _s` at call time so `unittest.mock.patch.object(server, ...)`
continues to intercept cleanly.
"""

from fastapi import APIRouter
from concurrent.futures import ThreadPoolExecutor
from fastapi import Body
from fastapi import File
from fastapi import Form
from fastapi import HTTPException
from fastapi import Query
from fastapi import UploadFile
from fastapi.responses import FileResponse
from pathlib import Path
from pydantic import BaseModel
from starlette.background import BackgroundTask
from typing import Any
from typing import Dict
from typing import List
from typing import Optional
from typing import Tuple
import base64
import hashlib
import json
import re
import shutil
import tempfile
import time
import urllib
import uuid
import zipfile

import server as _s
from server import ArenaPickReq, CastArenaReq, DEFAULT_GEMINI_TTS_MODEL, DirectorReq, ExportMasterReq, ExportSrtReq, RemixReq, VoiceDesignReq

router = APIRouter()

def load_voice_library() -> List[Dict[str, Any]]:
    with _s._VOICE_LIBRARY_LOCK:
        if not _s.VOICE_LIBRARY_FILE.is_file():
            return []
        try:
            data = json.loads(_s.VOICE_LIBRARY_FILE.read_text(encoding="utf-8"))
        except Exception:
            return []
        if not isinstance(data, list):
            return []
        out: List[Dict[str, Any]] = []
        seen = set()
        for raw in data:
            item = _s._normalize_library_voice(raw)
            if not item or item["id"] in seen:
                continue
            seen.add(item["id"])
            out.append(item)
        return out[:_s.VOICE_LIBRARY_MAX]


def _write_voice_library(voices: List[Dict[str, Any]]) -> None:
    payload = json.dumps(voices[:_s.VOICE_LIBRARY_MAX], ensure_ascii=False, indent=2).encode("utf-8")
    _s._atomic_write_bytes(_s.VOICE_LIBRARY_FILE, payload)


@router.get("/api/voices/library")
def api_voice_library_list():
    voices = load_voice_library()
    return {"ok": True, "voices": voices, "count": len(voices)}


@router.post("/api/voices/library")
def api_voice_library_save(payload: Dict[str, Any] = Body(...)):
    raw = payload.get("voice") if isinstance(payload.get("voice"), dict) else payload
    item = _s._normalize_library_voice(raw)
    if not item:
        raise HTTPException(status_code=400, detail="声优条目缺少 id 或参考音频 refAudio")
    with _s._VOICE_LIBRARY_LOCK:
        existing: List[Dict[str, Any]] = []
        if _s.VOICE_LIBRARY_FILE.is_file():
            try:
                data = json.loads(_s.VOICE_LIBRARY_FILE.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    existing = [x for x in (_s._normalize_library_voice(r) for r in data) if x]
            except Exception:
                existing = []
        merged = [item, *[v for v in existing if v.get("id") != item["id"]]][:_s.VOICE_LIBRARY_MAX]
        _write_voice_library(merged)
    return {"ok": True, "voice": item, "count": len(merged)}


@router.delete("/api/voices/library/{voice_id}")
def api_voice_library_delete(voice_id: str):
    if not re.fullmatch(r"[A-Za-z0-9_.\-]{1,128}", voice_id):
        raise HTTPException(status_code=400, detail="Invalid voice_id format.")
    removed = False
    with _s._VOICE_LIBRARY_LOCK:
        voices: List[Dict[str, Any]] = []
        if _s.VOICE_LIBRARY_FILE.is_file():
            try:
                data = json.loads(_s.VOICE_LIBRARY_FILE.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    voices = [x for x in (_s._normalize_library_voice(r) for r in data) if x]
            except Exception:
                voices = []
        kept = [v for v in voices if v.get("id") != voice_id]
        removed = len(kept) != len(voices)
        if removed:
            _write_voice_library(kept)
    return {"ok": True, "deleted_id": voice_id, "removed": removed, "count": len(kept)}


@router.get("/api/voices/cloud")
def api_cloud_voices(
    type: Optional[str] = None,
    language_code: Optional[str] = None,
    gender: Optional[str] = None,
    pitch: Optional[str] = None,
    search: Optional[str] = None,
    page_size: int = 50,
    page_token: Optional[str] = None,
):
    key = _s.get_gemini_key()
    page_size = max(1, min(200, int(page_size)))
    params: List[Tuple[str, str]] = [("page_size", str(page_size))]
    if type == "custom":
        params.extend([("type", "prompted"), ("type", "replicated")])
    elif type:
        params.append(("type", type))
    if language_code:
        params.append(("language_code", language_code))
    if gender:
        params.append(("gender", gender))
    if pitch:
        params.append(("pitch", pitch))
    if search:
        params.append(("search", search))
    if page_token:
        params.append(("page_token", page_token))

    qs = urllib.parse.urlencode(params, doseq=True)
    res = _s.http_json(
        f"{_s.GEMINI_API_BASE}/voices?{qs}",
        method="GET",
        headers=_s.gemini_headers(key, json_body=False),
        timeout=30,
    )
    voices = res.get("voices", [])
    custom_count = sum(1 for v in voices if v.get("type") in ("prompted", "replicated"))
    return {
        "ok": True,
        "voices": voices,
        "next_page_token": res.get("next_page_token"),
        "custom_count": custom_count,
    }


@router.get("/api/voices/cloud/{voice_id}/preview")
def api_cloud_voice_preview(voice_id: str, lang: str = Query("en-US"), text: str = Query("")):
    if not re.fullmatch(r"[a-zA-Z0-9_\-]{1,128}", voice_id):
        raise HTTPException(status_code=400, detail="Invalid voice_id format.")
    safe_lang = re.sub(r"[^a-zA-Z0-9_\-]", "_", (lang or "en-US").strip())[:24] or "en-US"
    custom_text = text.strip()[:300]
    if custom_text:
        thash = hashlib.sha1(f"{safe_lang}|{custom_text}".encode("utf-8")).hexdigest()[:10]
        cache_path = _s.VOICES_DIR / f"cloud_prev_{voice_id}_{safe_lang}_{thash}.wav"
    else:
        cache_path = _s.VOICES_DIR / f"cloud_prev_{voice_id}_{safe_lang}.wav"

    lock = _s._get_keyed_lock(f"cloud_prev:{cache_path.name}")
    with lock:
        if cache_path.is_file() and cache_path.stat().st_size > 0:
            return {
                "ok": True,
                "audio_url": f"/workspace_audio/voices/{cache_path.name}",
                "duration": _s.probe_duration(cache_path),
                "source": "cache",
            }

        key = _s.get_gemini_key()
        if not custom_text and voice_id.startswith("voice_"):
            vdata = _s.http_json(
                f"{_s.GEMINI_API_BASE}/voices/{voice_id}",
                method="GET",
                headers=_s.gemini_headers(key, json_body=False),
                timeout=30,
            )
            sample_b64 = (vdata.get("sample_audio") or {}).get("data")
            if sample_b64:
                _s._atomic_write_bytes(cache_path, base64.b64decode(sample_b64))
                return {
                    "ok": True,
                    "audio_url": f"/workspace_audio/voices/{cache_path.name}",
                    "duration": _s.probe_duration(cache_path),
                    "source": "sample_audio",
                }
            lang = vdata.get("language_code") or lang

        audition_line = custom_text or (
            "有些故事，不需要大声宣讲，时间会替它说话。"
            if lang.lower().startswith("zh")
            else "Every great story begins with a voice that feels unmistakably real."
        )
        wav_bytes = _s.gemini_tts_call(key, _s.DEFAULT_GEMINI_TTS_LITE_MODEL, audition_line, "", voice_id)
        _s._atomic_write_bytes(cache_path, wav_bytes)
        return {
            "ok": True,
            "audio_url": f"/workspace_audio/voices/{cache_path.name}",
            "duration": _s.probe_duration(cache_path),
            "source": "synthesized",
        }


@router.delete("/api/voices/cloud/{voice_id}")
def api_voice_delete(voice_id: str):
    if not re.fullmatch(r"voice_[a-zA-Z0-9_\-]{4,120}", voice_id):
        raise HTTPException(status_code=400, detail="Only stored custom voices (voice_...) can be deleted.")
    key = _s.get_gemini_key()
    _s.http_json(
        f"{_s.GEMINI_API_BASE}/voices/{voice_id}",
        method="DELETE",
        headers=_s.gemini_headers(key, json_body=False),
        timeout=30,
    )
    for p in _s.VOICES_DIR.glob(f"cloud_prev_{voice_id}*.wav"):
        p.unlink(missing_ok=True)
    return {"ok": True, "deleted_id": voice_id}


@router.post("/api/voices/design")
def api_voice_design(req: VoiceDesignReq):
    persona = req.persona.strip()
    eff_model = _s.validate_speech_model(
        req.model,
        allowed=_s.get_gemini_tts_models() | frozenset({"breeze-tts-2", "voxcpm2"}),
        context="voice design",
    )
    if eff_model in ("breeze-tts-2", "voxcpm2"):
        sample_line = req.sample_text.strip() or (
            "有些故事，不需要大声宣讲，时间会替它说话。"
            if req.language_code.lower().startswith("zh")
            else "Every great story begins with a voice that feels unmistakably real."
        )
        if eff_model == "voxcpm2":
            wav_bytes = _s.voxcpm2_tts_call(
                sample_line,
                voice_persona=persona,
                language=req.language_code,
                guidance_scale=req.guidance_scale,
                ultimate_clone=False,
                seed=req.seed,
            )
            uid = uuid.uuid4().hex[:8]
            preview_name = f"voxcpm2_design_{uid}.wav"
            voice_id_out = f"voxcpm2_design_{uid}"
            sr_out = 48000
        else:
            wav_bytes = _s.breeze_tts_call(
                sample_line,
                "",
                persona,
                None,
                "",
                req.language_code,
                guidance_scale=req.guidance_scale,
                seed=req.seed,
            )
            uid = uuid.uuid4().hex[:8]
            preview_name = f"breeze_design_{uid}.wav"
            voice_id_out = f"breeze_design_{uid}"
            sr_out = 24000
        _s.VOICES_DIR.mkdir(parents=True, exist_ok=True)
        preview_path = _s.VOICES_DIR / preview_name
        preview_path.write_bytes(wav_bytes)
        _s.normalize_wav_loudness(preview_path)
        _s._ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        prev_url = f"/workspace_audio/voices/{preview_name}"
        return {
            "ok": True,
            "voice_id": voice_id_out,
            "preview_url": prev_url,
            "ref_audio": prev_url,
            "ref_text": sample_line,
            "duration": _s.probe_duration(preview_path),
            "display_name": req.display_name,
            "persona": persona,
            "local": True,
            "engine": eff_model,
            "sample_rate": sr_out,
        }

    key = _s.get_gemini_key()
    translation_note = ""
    if req.auto_translate_persona and re.search(r"[\u4e00-\u9fff]", persona):
        try:
            res = _s.call_llm_json(
                (
                    "Translate and refine this voice persona into a concise 1-2 sentence English studio "
                    "Voice Design prompt (include pop filter, clean studio mic, zero harsh sibilance).\n"
                    f"Input: {persona}"
                ),
                "You are a vocal casting director.",
                req.llm_config,
                json_schema=_s.PERSONA_SCHEMA,
            )
            if res.get("persona"):
                persona = res["persona"]
        except Exception as exc:
            translation_note = f"人设自动译为英文失败，已使用原文提交（{_s._format_exc_detail(exc)[:100]}）"
            _s.logger.warning("Voice design persona translation failed: %s", exc)

    vdata = _s.http_json(
        f"{_s.GEMINI_API_BASE}/voices",
        payload={
            "store": True,
            "voice": {
                "model": eff_model,
                "type": "prompted",
                "display_name": req.display_name,
                "gender": req.gender,
                "language_code": req.language_code,
                "prompted": {"input": persona},
            },
        },
        headers=_s.gemini_headers(key),
        timeout=90,
    )
    vid = vdata.get("id")
    if not vid:
        raise HTTPException(status_code=502, detail="Gemini Voices API returned no voice id.")
    preview_name = f"voice_{uuid.uuid4().hex[:8]}.wav"
    preview_path = _s.VOICES_DIR / preview_name
    wrote_preview = False
    if req.sample_text.strip():
        wav_bytes = _s.gemini_tts_call(key, eff_model, req.sample_text, "", vid)
        preview_path.write_bytes(wav_bytes)
        _s.normalize_wav_loudness(preview_path)
        _s._ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        wrote_preview = True
    elif (vdata.get("sample_audio") or {}).get("data"):
        preview_path.write_bytes(base64.b64decode(vdata["sample_audio"]["data"]))
        try:
            _s._finalize_speech_wav(preview_path)
        except Exception:
            pass
        wrote_preview = True

    return {
        "ok": True,
        "voice_id": vid,
        "preview_url": f"/workspace_audio/voices/{preview_name}" if wrote_preview else None,
        "duration": _s.probe_duration(preview_path) if wrote_preview else 0.0,
        "display_name": req.display_name,
        "persona": persona,
        "expire_time": vdata.get("expire_time"),
        "translation_note": translation_note,
    }


@router.post("/api/voices/cast-arena")
def api_cast_arena(req: CastArenaReq):
    brief = req.brief.strip()
    eff_model = _s.validate_speech_model(
        req.model,
        allowed=_s.get_gemini_tts_models() | frozenset({"breeze-tts-2"}),
        context="cast arena",
    )
    angles = [
        ("A", "Warm & Natural", f"{brief}. Warm, natural tone, studio pop-filter mic, smooth rounded consonants."),
        ("B", "Crisp & Youthful", f"{brief}. Slightly younger, crisp articulate diction, clean studio mic."),
        ("C", "Deep & Restrained", f"{brief}. Slightly deeper chest resonance, calm restrained gravity, studio mic."),
        ("D", "Intimate Storyteller", f"{brief}. Intimate documentary storytelling cadence, gentle understated emotion."),
    ]
    if eff_model == "breeze-tts-2":
        candidates = []
        seeds = [101, 202, 303, 404]
        for (slot, angle, persona), seed in zip(angles, seeds):
            wav_bytes = _s.breeze_tts_call(
                req.audition_text,
                "",
                persona,
                None,
                "",
                req.language_code,
                seed=seed,
            )
            uid = uuid.uuid4().hex[:6]
            vid = f"breeze_arena_{slot}_{uid}"
            fname = f"{vid}.wav"
            fpath = _s.VOICES_DIR / fname
            fpath.write_bytes(wav_bytes)
            _s.normalize_wav_loudness(fpath)
            prev_url = f"/workspace_audio/voices/{fname}"
            candidates.append({
                "slot": slot,
                "angle": angle,
                "voice_id": vid,
                "persona": persona,
                "preview_url": prev_url,
                "ref_audio": prev_url,
                "ref_text": req.audition_text,
                "seed": seed,
                "duration": _s.probe_duration(fpath),
                "local": True,
            })
        return {"ok": True, "candidates": candidates, "translation_note": ""}

    key = _s.get_gemini_key()
    translation_note = ""
    if req.auto_translate_brief and re.search(r"[\u4e00-\u9fff]", brief):
        try:
            res = _s.call_llm_json(
                f"Translate this casting brief into a concise English studio voice description:\n{brief}",
                "You are a vocal casting director.",
                req.llm_config,
                json_schema=_s.PERSONA_SCHEMA,
            )
            if res.get("persona"):
                brief = res["persona"]
        except Exception as exc:
            translation_note = f"盲测简介自动译为英文失败，已使用原文生成（{_s._format_exc_detail(exc)[:100]}）"
            _s.logger.warning("Cast arena brief translation failed: %s", exc)

    angles = [
        ("A", "Warm & Natural", f"{brief}. Warm, natural tone, studio pop-filter mic, smooth rounded consonants."),
        ("B", "Crisp & Youthful", f"{brief}. Slightly younger, crisp articulate diction, clean studio mic."),
        ("C", "Deep & Restrained", f"{brief}. Slightly deeper chest resonance, calm restrained gravity, studio mic."),
        ("D", "Intimate Storyteller", f"{brief}. Intimate documentary storytelling cadence, gentle understated emotion."),
    ]

    def build_slot(slot_tuple):
        slot, angle, persona = slot_tuple
        vdata = _s.http_json(
            f"{_s.GEMINI_API_BASE}/voices",
            payload={
                "store": True,
                "voice": {
                    "model": eff_model,
                    "type": "prompted",
                    "display_name": f"Arena_{slot}_{uuid.uuid4().hex[:4]}",
                    "gender": req.gender,
                    "language_code": req.language_code,
                    "prompted": {"input": persona},
                },
            },
            headers=_s.gemini_headers(key),
            timeout=90,
        )
        vid = vdata.get("id")
        if not vid:
            raise HTTPException(status_code=502, detail=f"Gemini Voices API returned no voice id for slot {slot}.")
        wav_bytes = _s.gemini_tts_call(key, eff_model, req.audition_text, "", vid)
        fname = f"arena_{slot}_{uuid.uuid4().hex[:6]}.wav"
        fpath = _s.VOICES_DIR / fname
        fpath.write_bytes(wav_bytes)
        _s.normalize_wav_loudness(fpath)
        return {
            "slot": slot,
            "angle": angle,
            "voice_id": vid,
            "persona": persona,
            "preview_url": f"/workspace_audio/voices/{fname}",
            "duration": _s.probe_duration(fpath),
        }

    with ThreadPoolExecutor(max_workers=4) as pool:
        candidates = list(pool.map(build_slot, angles))
    return {"ok": True, "candidates": candidates, "translation_note": translation_note}


@router.post("/api/voices/arena-pick")
def api_arena_pick(req: ArenaPickReq):
    has_cloud_rejects = any(rid and rid != req.winner_id and rid.startswith("voice_") for rid in req.reject_ids)
    key = _s.get_gemini_key() if has_cloud_rejects else ""
    deleted = 0
    warnings: List[str] = []
    for rid in req.reject_ids:
        if not rid or rid == req.winner_id:
            continue
        if rid.startswith("breeze_arena_") and re.fullmatch(r"breeze_arena_[A-D]_[a-f0-9]{6}", rid):
            p = _s.VOICES_DIR / f"{rid}.wav"
            if p.is_file():
                try:
                    p.unlink()
                    deleted += 1
                except OSError as exc:
                    warnings.append(f"本地候选 {rid} 清理失败: {exc}")
            continue
        if not rid.startswith("voice_"):
            continue
        try:
            _s.http_json(
                f"{_s.GEMINI_API_BASE}/voices/{rid}",
                method="DELETE",
                headers=_s.gemini_headers(key, json_body=False),
                timeout=20,
            )
            deleted += 1
        except Exception as exc:
            warnings.append(f"云端候选 {rid} 删除失败: {_s._format_exc_detail(exc)[:100]}")
            _s.logger.warning("Failed to delete rejected arena cloud voice %s: %s", rid, exc)
    return {"ok": True, "winner_id": req.winner_id, "deleted": deleted, "warnings": warnings}


@router.post("/api/voices/remix")
def api_voice_remix(req: RemixReq):
    eff_model = _s.validate_speech_model(req.model, context="voice remix")
    if eff_model in _s.LOCAL_SPEECH_MODELS:
        directives = []
        if req.age_shift == "younger":
            directives.append("slightly younger tone")
        elif req.age_shift == "older":
            directives.append("slightly more mature tone")
        if req.warmth == "lighter":
            directives.append("lighter brighter timbre")
        elif req.warmth == "warmer":
            directives.append("warmer richer chest resonance")
        if req.pitch_shift == "deeper":
            directives.append("deeper lower pitch")
        elif req.pitch_shift == "brighter":
            directives.append("higher brighter pitch")
        if req.pace_shift == "slower":
            directives.append("slower unhurried pacing")
        elif req.pace_shift == "faster":
            directives.append("faster brisk pacing")
        if req.note.strip():
            directives.append(req.note.strip())
        remix_dir = ", ".join(directives) or "refined studio delivery"
        merged_persona = f"{req.base_persona}. {remix_dir}".strip(". ")
        audition = req.audition_text.strip() or (
            "有些故事，不需要大声宣讲，时间会替它说话。"
            if req.language_code.lower().startswith("zh")
            else "Every great story begins with a voice that feels unmistakably real."
        )
        has_ref = bool((req.ref_audio or "").strip())
        if eff_model in ("cosyvoice3-tts", "indextts-2.5") and not has_ref:
            raise HTTPException(
                status_code=400,
                detail=f"{eff_model} 微调试听需要参考音频（ref_audio），不支持无参考音色的纯文字造音。",
            )
        wav_bytes = _s._dispatch_local_speech_wav(
            eff_model,
            text=audition,
            style=remix_dir if has_ref else "",
            voice_persona="" if has_ref else merged_persona,
            ref_audio=req.ref_audio,
            ref_text=req.ref_text,
            language=req.language_code,
        )
        vid = uuid.uuid4().hex[:8]
        if req.preview_only:
            fname = f"breeze_remix_prev_{vid}.wav"
            fpath = _s.TAKES_DIR / fname
            fpath.write_bytes(wav_bytes)
            _s.normalize_wav_loudness(fpath)
            prev_url = f"/workspace_audio/takes/{fname}"
            return {
                "ok": True,
                "preview_only": True,
                "audio": prev_url,
                "preview_url": prev_url,
                "duration": _s.probe_duration(fpath),
                "direction": remix_dir,
                "persona": merged_persona,
                "base_voice": req.base_voice,
                "local": True,
                "translation_note": "",
            }

        fname = f"breeze_remix_{vid}.wav"
        fpath = _s.VOICES_DIR / fname
        fpath.write_bytes(wav_bytes)
        _s.normalize_wav_loudness(fpath)
        prev_url = f"/workspace_audio/voices/{fname}"
        return {
            "ok": True,
            "voice_id": f"breeze_remix_{vid}",
            "preview_url": prev_url,
            "audio": prev_url,
            "duration": _s.probe_duration(fpath),
            "display_name": req.display_name,
            "ref_audio": prev_url,
            "ref_text": audition,
            "persona": merged_persona,
            "direction": remix_dir,
            "base_voice": req.base_voice,
            "local": True,
            "translation_note": "",
        }

    if req.base_voice.startswith(("breeze_", "recipe_")):
        raise HTTPException(
            status_code=400,
            detail=f"本地音色「{req.base_voice}」不能用于 Gemini 云端微调，请把音色库/引擎切到 Breeze 或 CosyVoice3 后再微调。",
        )

    key = _s.get_gemini_key()
    note = req.note.strip()
    translation_note = ""
    if note and req.auto_translate_note and re.search(r"[\u4e00-\u9fff]", note):
        try:
            res = _s.call_llm_json(
                f"Translate this voice remix instruction into concise English:\n{note}",
                "You are a vocal casting director.",
                req.llm_config,
                json_schema=_s.PERSONA_SCHEMA,
            )
            if res.get("persona"):
                note = res["persona"]
        except Exception as exc:
            translation_note = f"微调说明自动译为英文失败，已使用原文提交（{_s._format_exc_detail(exc)[:100]}）"
            _s.logger.warning("Voice remix note translation failed: %s", exc)

    deltas = []
    if req.age_shift == "younger":
        deltas.append("make the voice sound slightly younger and fresher")
    elif req.age_shift == "older":
        deltas.append("make the voice sound slightly older and more seasoned")

    if req.warmth == "lighter":
        deltas.append("lighter, crisper, and brighter diction")
    elif req.warmth == "warmer":
        deltas.append("warmer, richer chest resonance")

    if req.pitch_shift == "deeper":
        deltas.append("slightly lower pitch")
    elif req.pitch_shift == "brighter":
        deltas.append("slightly higher pitch")

    if req.pace_shift == "slower":
        deltas.append("more unhurried, measured pacing")
    elif req.pace_shift == "faster":
        deltas.append("slightly brisker, tighter pacing")

    if note:
        deltas.append(note)

    relative_prompt = "; ".join(deltas) if deltas else "slightly smoother studio delivery"

    # Official Gemini Voice Remixing: omit gender/language_code so base_voice accent & language are preserved
    store_voice = not req.preview_only
    vdata = _s.http_json(
        f"{_s.GEMINI_API_BASE}/voices",
        payload={
            "store": store_voice,
            "voice": {
                "model": eff_model,
                "type": "prompted",
                "display_name": req.display_name,
                "prompted": {
                    "base_voice": req.base_voice,
                    "input": relative_prompt,
                },
            },
        },
        headers=_s.gemini_headers(key),
        timeout=90,
    )
    vid = vdata.get("id") if store_voice else (vdata.get("key") or vdata.get("id"))
    if not vid and not (vdata.get("sample_audio") or {}).get("data"):
        raise HTTPException(status_code=502, detail="Gemini Voices API returned no remixed voice id or audio.")

    if req.preview_only:
        preview_name = f"remix_prev_{uuid.uuid4().hex[:8]}.wav"
        preview_path = _s.TAKES_DIR / preview_name
        audition_line = req.audition_text.strip()
        if audition_line and vid:
            wav_bytes = _s.gemini_tts_call(key, eff_model, audition_line, "", vid)
            preview_path.write_bytes(wav_bytes)
            _s.normalize_wav_loudness(preview_path)
            _s._ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        elif (vdata.get("sample_audio") or {}).get("data"):
            preview_path.write_bytes(base64.b64decode(vdata["sample_audio"]["data"]))
            _s.normalize_wav_loudness(preview_path)
            _s._ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        elif vid:
            fallback_line = (
                "有些故事，不需要大声宣讲，时间会替它说话。"
                if req.language_code.lower().startswith("zh")
                else "Every great story begins with a voice that feels unmistakably real."
            )
            wav_bytes = _s.gemini_tts_call(key, eff_model, fallback_line, "", vid)
            preview_path.write_bytes(wav_bytes)
            _s.normalize_wav_loudness(preview_path)
            _s._ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        else:
            raise HTTPException(status_code=502, detail="Gemini voice remix returned no audition audio.")
        prev_url = f"/workspace_audio/takes/{preview_name}"
        return {
            "ok": True,
            "preview_only": True,
            "audio": prev_url,
            "preview_url": prev_url,
            "duration": _s.probe_duration(preview_path),
            "direction": relative_prompt,
            "remix_prompt": relative_prompt,
            "base_voice": req.base_voice,
            "translation_note": translation_note,
        }

    if not vid:
        raise HTTPException(status_code=502, detail="Gemini Voices API returned no voice id.")
    preview_name = f"remix_{uuid.uuid4().hex[:8]}.wav"
    preview_path = _s.VOICES_DIR / preview_name
    wrote_preview = False

    if req.audition_text.strip():
        wav_bytes = _s.gemini_tts_call(key, eff_model, req.audition_text, "", vid)
        preview_path.write_bytes(wav_bytes)
        _s.normalize_wav_loudness(preview_path)
        _s._ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        wrote_preview = True
    elif (vdata.get("sample_audio") or {}).get("data"):
        preview_path.write_bytes(base64.b64decode(vdata["sample_audio"]["data"]))
        try:
            _s._finalize_speech_wav(preview_path)
        except Exception:
            pass
        wrote_preview = True

    prev_url = f"/workspace_audio/voices/{preview_name}" if wrote_preview else None
    return {
        "ok": True,
        "voice_id": vid,
        "base_voice": req.base_voice,
        "preview_url": prev_url,
        "audio": prev_url,
        "duration": _s.probe_duration(preview_path) if wrote_preview else 0.0,
        "display_name": req.display_name,
        "expire_time": vdata.get("expire_time"),
        "direction": relative_prompt,
        "remix_prompt": relative_prompt,
        "translation_note": translation_note,
    }


@router.post("/api/voices/replicate")
def api_voice_replicate(
    display_name: str = Form(...),
    language_code: str = Form("zh-CN"),
    sample_text: str = Form(""),
    store: bool = Form(True),
    model: str = Form(DEFAULT_GEMINI_TTS_MODEL),
    denoise: bool = Form(False),
    denoise_engine: str = Form("voice_isolator"),
    source_audio: UploadFile = File(...),
    consent_audio: UploadFile = File(...),
):
    eff_model = _s.validate_speech_model(model, allowed=_s.get_gemini_tts_models(), context="voice replication")
    eff_denoise_engine = str(_s._unwrap_form(denoise_engine, "voice_isolator") or "voice_isolator").strip().lower()
    if denoise and eff_denoise_engine not in _s._ALLOWED_PRECLEAN_ENGINES:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的预清理降噪引擎：{eff_denoise_engine}。",
        )
    key = _s.get_gemini_key()
    rid = uuid.uuid4().hex[:8]
    raw_src = _s.VOICES_DIR / f"rep_raw_src_{rid}.bin"
    raw_con = _s.VOICES_DIR / f"rep_raw_con_{rid}.bin"
    wav_src = _s.VOICES_DIR / f"rep_src_{rid}.wav"
    wav_con = _s.VOICES_DIR / f"rep_con_{rid}.wav"
    clean_src = _s.VOICES_DIR / f"rep_csrc_{rid}.wav"
    clean_con = _s.VOICES_DIR / f"rep_ccon_{rid}.wav"
    preview_name = f"rep_prev_{rid}.wav"
    preview_path = _s.VOICES_DIR / preview_name

    try:
        raw_src.write_bytes(_s._read_upload_limited(source_audio))
        raw_con.write_bytes(_s._read_upload_limited(consent_audio))
        _s.convert_to_24k_mono(raw_src, wav_src)
        _s.convert_to_24k_mono(raw_con, wav_con)
        if denoise:
            if eff_denoise_engine in ("mossformer2_se_48k", "mossformer2_sr_48k"):
                _s._preclean_ref_wav_inplace(wav_src, eff_denoise_engine, target_sr=24000, strict_mossformer=True)
                _s._preclean_ref_wav_inplace(wav_con, eff_denoise_engine, target_sr=24000, strict_mossformer=True)
            else:
                _s.denoise_wav_file(wav_src, clean_src, "standard")
                _s.denoise_wav_file(wav_con, clean_con, "standard")
                shutil.move(str(clean_src), str(wav_src))
                shutil.move(str(clean_con), str(wav_con))

        src_bytes = wav_src.read_bytes()
        con_bytes = wav_con.read_bytes()
        if len(src_bytes) > _s.MAX_INLINE_AUDIO_BYTES or len(con_bytes) > _s.MAX_INLINE_AUDIO_BYTES:
            raise HTTPException(
                status_code=413,
                detail="参考或授权音频超过 Gemini 音色复刻 14MB 内联上限。",
            )
        src_b64 = base64.b64encode(src_bytes).decode("utf-8")
        con_b64 = base64.b64encode(con_bytes).decode("utf-8")

        voice_payload: Dict[str, Any] = {
            "model": eff_model,
            "type": "replicated",
            "display_name": display_name,
            "replicated": {
                "source_audio": {"mime_type": "audio/wav", "data": src_b64},
                "consent_audio": {"mime_type": "audio/wav", "data": con_b64},
            },
        }
        if language_code and language_code.strip():
            voice_payload["language_code"] = language_code.strip()

        vdata = _s.http_json(
            f"{_s.GEMINI_API_BASE}/voices",
            payload={
                "store": store,
                "voice": voice_payload,
            },
            headers=_s.gemini_headers(key),
            timeout=120,
        )
        vid = vdata.get("id") if store else vdata.get("key")
        if not vid:
            raise HTTPException(status_code=502, detail="Gemini Voices API returned no replicated voice id/key.")
        if sample_text.strip():
            wav_bytes = _s.gemini_tts_call(key, eff_model, sample_text, "", vid)
            preview_path.write_bytes(wav_bytes)
            _s.normalize_wav_loudness(preview_path)
            _s._ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        else:
            shutil.copyfile(wav_src, preview_path)

        return {
            "ok": True,
            "voice_id": vid,
            "storage_mode": "stateful" if store else "stateless",
            "expire_time": vdata.get("expire_time"),
            "preview_url": f"/workspace_audio/voices/{preview_name}",
            "duration": _s.probe_duration(preview_path),
            "display_name": display_name,
        }
    finally:
        for p in (raw_src, raw_con, wav_src, wav_con, clean_src, clean_con):
            p.unlink(missing_ok=True)


class VoiceExportPackReq(BaseModel):
    voice: Dict[str, Any]


@router.post("/api/voices/export-pack")
def api_voices_export_pack(req: VoiceExportPackReq):
    """Export a local voice (metadata + lossless 24kHz FLAC reference audio) as a .sonora-voice pack."""
    v = req.voice or {}
    name = str(v.get("name") or "").strip()[:80]
    if not name:
        raise HTTPException(status_code=400, detail="音色名称不能为空。")
    ref_url = str(v.get("refAudio") or v.get("ref_audio") or v.get("previewAudio") or "").strip()
    if not ref_url:
        raise HTTPException(status_code=400, detail="该音色缺少本地参考音频，建议改用纯文字分享码。")
    src_path = _s.resolve_local_audio(ref_url)

    tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_vpack_"))
    try:
        flac_path = tmp_dir / "ref.flac"
        _s.run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(src_path), "-ar", "24000", "-ac", "1", "-c:a", "flac", "-compression_level", "6", str(flac_path)],
            err_prefix="Failed to encode voice pack audio",
        )
        audio_bytes = flac_path.read_bytes()
        if not audio_bytes:
            raise HTTPException(status_code=500, detail="编码后的参考音频为空。")
        audio_sha = hashlib.sha256(audio_bytes).hexdigest()
        dur = round(_s.probe_duration(flac_path) or float(v.get("dur") or 0.0), 2)

        manifest = {
            "format": "sonora-voice",
            "version": 1,
            "name": name,
            "lang": str(v.get("lang") or "zh-CN")[:24],
            "gender": str(v.get("gender") or "neutral") if str(v.get("gender") or "neutral") in ("male", "female", "neutral") else "neutral",
            "desc": str(v.get("desc") or "")[:300],
            "persona": str(v.get("persona") or "")[:400],
            "group": str(v.get("group") or "")[:40],
            "moodTag": str(v.get("moodTag") or "")[:40],
            "refText": str(v.get("refText") or "")[:800],
            "source": str(v.get("source") or "clone")[:24],
            "dur": dur,
            "audio_file": "ref.flac",
            "audio_sha256": audio_sha,
            "created_at": int(time.time()),
        }
        pack_path = tmp_dir / "voice.sonora-voice"
        with zipfile.ZipFile(pack_path, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
            zf.write(flac_path, "ref.flac")

        stem = _s._safe_export_stem(name, "sonora_voice")
        headers = _s._build_download_headers(stem, "sonora-voice", "sonora_voice")
        return FileResponse(
            pack_path,
            media_type="application/octet-stream",
            headers=headers,
            background=BackgroundTask(shutil.rmtree, tmp_dir, True),
        )
    except Exception:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise


@router.post("/api/voices/import-pack")
async def api_voices_import_pack(file: UploadFile = File(...)):
    """Import a .sonora-voice zip pack with path-traversal, zip-bomb, and SHA-256 verification."""
    max_upload = 12 * 1024 * 1024
    max_uncompressed = 25 * 1024 * 1024
    chunks: List[bytes] = []
    total = 0
    while True:
        chunk = await file.read(256 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > max_upload:
            raise HTTPException(status_code=413, detail="音色包文件不能超过 12 MB。")
        chunks.append(chunk)
    raw = b"".join(chunks)
    if not raw:
        raise HTTPException(status_code=400, detail="上传的音色包为空。")

    tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_vimp_"))
    try:
        pack_path = tmp_dir / "in.sonora-voice"
        pack_path.write_bytes(raw)
        try:
            zf = zipfile.ZipFile(pack_path, "r")
        except zipfile.BadZipFile as exc:
            raise HTTPException(status_code=400, detail="无效的 .sonora-voice 音色包文件。") from exc

        with zf:
            infos = zf.infolist()
            if len(infos) == 0 or len(infos) > 8:
                raise HTTPException(status_code=400, detail="音色包结构异常（文件数量超出限制）。")
            total_uncompressed = 0
            for info in infos:
                nm = info.filename
                if nm.startswith("/") or "\\" in nm or ".." in Path(nm).parts:
                    raise HTTPException(status_code=400, detail="音色包包含非法路径。")
                total_uncompressed += info.file_size
                if total_uncompressed > max_uncompressed:
                    raise HTTPException(status_code=413, detail="音色包解压体积超出限制。")
            if "manifest.json" not in zf.namelist():
                raise HTTPException(status_code=400, detail="音色包缺少 manifest.json。")
            try:
                manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
            except Exception as exc:
                raise HTTPException(status_code=400, detail="manifest.json 解析失败。") from exc
            if not isinstance(manifest, dict) or manifest.get("format") != "sonora-voice" or int(manifest.get("version") or 0) != 1:
                raise HTTPException(status_code=400, detail="不支持的音色包格式或版本。")
            audio_entry = str(manifest.get("audio_file") or "ref.flac")
            if audio_entry not in zf.namelist() or Path(audio_entry).suffix.lower() not in (".flac", ".wav", ".mp3", ".ogg", ".m4a"):
                raise HTTPException(status_code=400, detail="音色包缺少有效的参考音频。")
            audio_bytes = zf.read(audio_entry)
            expected_sha = str(manifest.get("audio_sha256") or "").strip().lower()
            if not re.fullmatch(r"[0-9a-f]{64}", expected_sha):
                raise HTTPException(status_code=400, detail="音色包缺少有效的 audio_sha256 校验值。")
            actual_sha = hashlib.sha256(audio_bytes).hexdigest()
            if actual_sha != expected_sha:
                raise HTTPException(status_code=400, detail="音色包音频 SHA-256 校验失败，文件可能已损坏或被篡改。")

            raw_audio = tmp_dir / f"raw{Path(audio_entry).suffix.lower()}"
            raw_audio.write_bytes(audio_bytes)
            sid = uuid.uuid4().hex[:8]
            _s.VOICES_DIR.mkdir(parents=True, exist_ok=True)
            out_wav = _s.VOICES_DIR / f"imp_{sid}.wav"
            try:
                _s.convert_to_24k_mono(raw_audio, out_wav)
                dur = _s.probe_duration(out_wav)
                if dur < 1.0:
                    raise HTTPException(status_code=400, detail="音色包参考音频过短（需 >= 1 秒）。")
                if dur > 30.5:
                    trimmed = tmp_dir / "trim.wav"
                    _s.run_ffmpeg(
                        ["ffmpeg", "-y", "-i", str(out_wav), "-t", "30", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(trimmed)],
                        err_prefix="Failed to trim imported voice audio",
                    )
                    shutil.move(str(trimmed), str(out_wav))
                    dur = _s.probe_duration(out_wav)
            except HTTPException:
                out_wav.unlink(missing_ok=True)
                raise
            except Exception as exc:
                out_wav.unlink(missing_ok=True)
                raise HTTPException(status_code=400, detail=f"音色音频解码失败：{exc}") from exc

        gender = str(manifest.get("gender") or "neutral")
        if gender not in ("male", "female", "neutral"):
            gender = "neutral"
        src_kind = str(manifest.get("source") or "clone")
        if src_kind not in ("clone", "design", "remix", "saved_take", "singer"):
            src_kind = "clone"
        url = f"/workspace_audio/voices/{out_wav.name}"
        return {
            "ok": True,
            "voice": {
                "id": f"voice_imp_{sid}",
                "name": str(manifest.get("name") or "导入音色").strip()[:80] or "导入音色",
                "lang": str(manifest.get("lang") or "zh-CN")[:24],
                "gender": gender,
                "refAudio": url,
                "previewAudio": url,
                "refText": str(manifest.get("refText") or "")[:800],
                "desc": str(manifest.get("desc") or "")[:300],
                "persona": str(manifest.get("persona") or "")[:400],
                "group": str(manifest.get("group") or "")[:40] or None,
                "moodTag": str(manifest.get("moodTag") or "")[:40] or None,
                "source": src_kind,
                "dur": round(dur, 2),
                "createdAt": time.strftime("%Y-%m-%d"),
            },
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@router.post("/api/director")
def api_director(req: DirectorReq):
    active_model = str((req.project or {}).get("model") or _s.DEFAULT_GEMINI_TTS_MODEL).strip()
    if active_model == "cosyvoice3-tts":
        engine_rules = (
            "Active engine: CosyVoice3 (local zero-shot/instruct TTS, speed 0.5-2.0).\n"
            "- Keep `text` clean verbatim speech (do NOT inject Gemini angle-bracket tags like <sigh> or <breath>).\n"
            "- Put concise natural-language delivery instruction in `style` (e.g. '温柔舒缓的旁白').\n"
        )
    elif active_model == "breeze-tts-2":
        engine_rules = (
            "Active engine: Breeze-TTS-2 (local neural TTS).\n"
            "- Keep `text` clean verbatim speech (you may use Breeze-native Chinese cues like [轻笑]/[叹气] sparingly; avoid Gemini angle-bracket tags).\n"
            "- Put concise delivery guidance in `style`.\n"
        )
    else:
        engine_rules = (
            f"Active engine: {active_model} (Gemini TTS).\n"
            "- `text` is a verbatim transcript. Use English inline vocal tags only for point-in-time events: "
            "<short pause>, <long pause>, <breath>, <sigh>, <chuckle>, <laugh>, <gasp>, <whispers>.\n"
            "- `style` is a concise turn-level acting cue (e.g. 'calm, restrained documentary storytelling' or 'whispered urgently'). "
            "NEVER put speaker age/gender/persona essays or meta-instructions like 'keep voice steady' in `style`.\n"
        )
    system_prompt = (
        "You are an AI Voiceover Director for Sonora (supports Breeze-TTS-2, CosyVoice3, and Gemini TTS). "
        "Given the user's instruction and current project JSON, return STRICT JSON matching the schema.\n"
        f"{engine_rules}"
        "- Only include `segments` if script text/style/pauseAfter/splitting changed. Keep existing roleId values from project.cast."
    )
    user_prompt = f"Instruction: {req.instruction}\n\nCurrent Project:\n{json.dumps(req.project, ensure_ascii=False)}"
    plan = _s.call_llm_json(user_prompt, system_prompt, req.llm_config, json_schema=_s.DIRECTOR_PLAN_SCHEMA)
    # Normalize convenience summary alias for clients that read plan.summary
    if isinstance(plan, dict) and not plan.get("summary"):
        plan["summary"] = plan.get("summary_zh") or plan.get("summary_en") or ""
    return {"ok": True, "plan": plan}


def _clamp_pause(val) -> float:
    try:
        v = float(val)
    except (TypeError, ValueError):
        return 0.0
    if not (v == v):  # NaN guard
        return 0.0
    return max(0.0, min(10.0, round(v, 3)))


def _make_silence_wav(out_path: Path, sr: int, duration: float) -> Path:
    dur = max(0.01, float(duration))
    _s.run_ffmpeg(
        [
            "ffmpeg", "-y", "-f", "lavfi",
            "-i", f"anullsrc=r={sr}:cl=stereo",
            "-t", f"{dur:.3f}",
            "-c:a", "pcm_s16le",
            str(out_path),
        ],
        err_prefix="Silence generation failed",
    )
    return out_path


@router.post("/api/export/srt")
def api_export_srt(req: ExportSrtReq):
    offset = 0.0
    idx = 1
    blocks = []
    engine_used = req.asr_engine
    total = len(req.items)

    for i, item in enumerate(req.items):
        url = item.get("audio_url")
        dur = float(item.get("duration") or 0.0)
        if url:
            p = _s.resolve_local_audio(url)
            dur = _s.probe_duration(p) or dur
            segs, engine_used = _s.transcribe_audio(p, req.language, req.asr_engine)
            for s in segs:
                txt = s["text"].strip()
                if txt:
                    blocks.append(f"{idx}\n{_s.fmt_srt_ts(offset + s['start'])} --> {_s.fmt_srt_ts(offset + s['end'])}\n{txt}")
                    idx += 1
        offset += dur
        if i < total - 1:
            offset += _clamp_pause(item.get("pause_after"))

    return {"ok": True, "engine_used": engine_used, "srt": "\n\n".join(blocks)}


@router.post("/api/export/master")
def api_export_master(req: ExportMasterReq):
    if not req.items:
        raise HTTPException(status_code=400, detail="No audio items to export.")

    missing = [item.get("title") or f"#{i+1}" for i, item in enumerate(req.items) if not item.get("audio_url")]
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Some blocks have no synthesized audio yet: {', '.join(missing[:4])}",
        )

    sr = int(req.sample_rate or 48000)
    af = _s.build_ffmpeg_filter(req.fx)
    job_id = uuid.uuid4().hex[:8]
    job_dir = _s.EXPORTS_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    try:
        processed_paths: List[Path] = []
        processed_durs: List[float] = []
        gap_paths: List[Optional[Path]] = []
        master_concat_parts: List[Path] = []
        total = len(req.items)
        pad_w = max(2, len(str(total)))

        for i, item in enumerate(req.items):
            src = _s.resolve_local_audio(item.get("audio_url"))
            raw_title = re.sub(r"[^a-zA-Z0-9_\-\u4e00-\u9fff]", "_", item.get("title") or f"part{i+1}")
            safe_title = (raw_title[:48].strip("_") or f"part{i+1}")
            out_p = job_dir / f"{i+1:0{pad_w}d}_{safe_title}.wav"
            cmd = ["ffmpeg", "-y", "-i", str(src), "-ar", str(sr), "-ac", "2"]
            if af:
                cmd += ["-af", af]
            cmd += ["-c:a", "pcm_s16le", str(out_p)]
            _s.run_ffmpeg(cmd, err_prefix=f"Mastering failed on {safe_title}")
            processed_paths.append(out_p)
            processed_durs.append(_s.probe_duration(out_p) or float(item.get("duration") or 0.5))
            master_concat_parts.append(out_p)

            gap_sec = _clamp_pause(item.get("pause_after")) if i < total - 1 else 0.0
            if gap_sec > 0.0:
                gap_wav = _make_silence_wav(job_dir / f"_gap_{i+1:02d}.wav", sr, gap_sec)
                gap_paths.append(gap_wav)
                master_concat_parts.append(gap_wav)
            else:
                gap_paths.append(None)

        concat_list = job_dir / "concat.txt"
        concat_list.write_text("\n".join(_s._ffmpeg_concat_quote(p) for p in master_concat_parts), encoding="utf-8")
        master_wav = job_dir / "master_voice.wav"
        _s.run_ffmpeg(
            ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c", "copy", str(master_wav)],
            err_prefix="Master concat failed",
        )

        raw_proj = _s._safe_export_stem(req.project_name, "") if (req.project_name or "").strip() else ""
        master_label = f"{raw_proj} - 配音母带" if raw_proj else "master_voice"
        pack_label = f"{raw_proj} - 交付包" if raw_proj else "voiceover_delivery_pack"

        if req.format == "wav_voice":
            return FileResponse(
                master_wav,
                media_type="audio/wav",
                headers=_s._build_download_headers(master_label, "wav", "master_voice"),
                background=BackgroundTask(shutil.rmtree, job_dir, True),
            )

        if req.format == "mp3_voice":
            master_mp3 = job_dir / "master_voice.mp3"
            _s.run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(master_wav), "-c:a", "libmp3lame", "-b:a", "320k", str(master_mp3)],
                err_prefix="MP3 encode failed",
            )
            return FileResponse(
                master_mp3,
                media_type="audio/mpeg",
                headers=_s._build_download_headers(master_label, "mp3", "master_voice"),
                background=BackgroundTask(shutil.rmtree, job_dir, True),
            )

        srt_items = [
            {**item, "duration": processed_durs[i]}
            for i, item in enumerate(req.items)
        ]
        srt_res = api_export_srt(_s.ExportSrtReq(items=srt_items, language=req.language, asr_engine=req.asr_engine))
        srt_path = job_dir / "subtitles.srt"
        srt_path.write_text(srt_res["srt"], encoding="utf-8")

        # Optional timeline-aligned per-role stems when project has multiple speakers
        role_stem_files: List[tuple[str, Path]] = []
        if req.include_role_stems:
            ordered_roles: List[str] = []
            item_roles: List[str] = []
            for item in req.items:
                rname = str(item.get("role_name") or item.get("role_id") or "default").strip() or "default"
                item_roles.append(rname)
                if rname not in ordered_roles:
                    ordered_roles.append(rname)
            if len(ordered_roles) >= 2:
                seg_silence_cache: dict[int, Path] = {}
                for r_idx, rname in enumerate(ordered_roles):
                    role_parts: List[Path] = []
                    for i in range(total):
                        if item_roles[i] == rname:
                            role_parts.append(processed_paths[i])
                        else:
                            if i not in seg_silence_cache:
                                seg_silence_cache[i] = _make_silence_wav(
                                    job_dir / f"_sil_seg_{i+1:02d}.wav", sr, processed_durs[i]
                                )
                            role_parts.append(seg_silence_cache[i])
                        if gap_paths[i] is not None:
                            role_parts.append(gap_paths[i])
                    raw_role = re.sub(r"[^a-zA-Z0-9_\-\u4e00-\u9fff]", "_", rname)
                    safe_role = (raw_role[:48].strip("_") or f"role{r_idx+1}")
                    r_list = job_dir / f"_concat_role_{r_idx+1:02d}.txt"
                    r_list.write_text("\n".join(_s._ffmpeg_concat_quote(p) for p in role_parts), encoding="utf-8")
                    r_wav = job_dir / f"role_{r_idx+1:02d}_{safe_role}.wav"
                    _s.run_ffmpeg(
                        ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(r_list), "-c", "copy", str(r_wav)],
                        err_prefix=f"Role stem concat failed for {rname}",
                    )
                    role_stem_files.append((f"stems_by_role/{r_wav.name}", r_wav))

        zip_path = job_dir / "voiceover_delivery_pack.zip"
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            for p in processed_paths:
                zf.write(p, p.name)
            zf.write(master_wav, "master_voice.wav")
            zf.write(srt_path, "subtitles.srt")
            for arcname, r_wav in role_stem_files:
                zf.write(r_wav, arcname)
        return FileResponse(
            zip_path,
            media_type="application/zip",
            headers=_s._build_download_headers(pack_label, "zip", "voiceover_delivery_pack"),
            background=BackgroundTask(shutil.rmtree, job_dir, True),
        )
    except Exception:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise


__all__ = [
    "VoiceExportPackReq",
    "_clamp_pause",
    "_make_silence_wav",
    "_write_voice_library",
    "api_arena_pick",
    "api_cast_arena",
    "api_cloud_voice_preview",
    "api_cloud_voices",
    "api_director",
    "api_export_master",
    "api_export_srt",
    "api_voice_delete",
    "api_voice_design",
    "api_voice_library_delete",
    "api_voice_library_list",
    "api_voice_library_save",
    "api_voice_remix",
    "api_voice_replicate",
    "api_voices_export_pack",
    "api_voices_import_pack",
    "load_voice_library",
]
