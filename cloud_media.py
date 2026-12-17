"""Official Gemini & OpenAI cloud media helpers (cover image generation, TTS, ASR).

Strict key isolation:
- Gemini helpers use only GEMINI_API_KEY against generativelanguage.googleapis.com.
- OpenAI helpers use only OPENAI_API_KEY against api.openai.com (never OPENAI_COMPAT_API_KEY).
"""

from __future__ import annotations

import base64
import binascii
import json
import mimetypes
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
import urllib.error
import urllib.request
import uuid

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"
OPENAI_OFFICIAL_BASE = "https://api.openai.com/v1"

GEMINI_IMAGE_MODELS = (
    "gemini-3.1-flash-image-preview",
    "gemini-3-pro-image-preview",
)
OPENAI_IMAGE_MODELS = (
    "gpt-image-2.6-flare",
    "gpt-image-2.6-sunburst",
    "gpt-image-2.5-flare",
    "gpt-image-2.5-sunburst",
)
OPENAI_LLM_MODELS = (
    "gpt-6.2-sol",
    "gpt-6.1-terra",
    "gpt-6-luna",
    "gpt-6.3-astra",
)
OPENAI_TTS_MODEL = "gpt-4o-mini-tts"
OPENAI_ASR_MODEL = "gpt-transcribe"
OPENAI_TTS_VOICES = ("alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer")


def validate_image_magic(raw: bytes) -> Optional[str]:
    """Validate PNG/JPEG/WebP magic bytes and return canonical extension (or None)."""
    if not raw:
        return None
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if raw.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if len(raw) >= 12 and raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
        return ".webp"
    return None


def build_album_cover_prompt(
    *,
    title: str = "",
    style_prompt: str = "",
    lyrics: str = "",
    custom_prompt: str = "",
) -> str:
    """Compose a refined 1:1 album cover art-direction prompt."""
    custom = (custom_prompt or "").strip()
    if custom:
        return custom
    parts = [
        "Square 1:1 album cover art, editorial photography and tasteful graphic atmosphere, "
        "high aesthetic restraint, cohesive color palette, crisp lighting, rich texture."
    ]
    if title.strip():
        parts.append(f"Song mood inspired by title: {title.strip()[:80]}.")
    if style_prompt.strip():
        parts.append(f"Musical style and instrumentation cues: {style_prompt.strip()[:280]}.")
    clean_lyrics = " ".join(
        line.strip()
        for line in (lyrics or "").splitlines()
        if line.strip() and not line.strip().startswith("[")
    )[:260]
    if clean_lyrics:
        parts.append(f"Visual imagery inspired by lyric theme: {clean_lyrics}.")
    parts.append("No text, no letters, no song title typography, no watermark, no border, full-bleed artwork.")
    return " ".join(parts)


def generate_cover_gemini(
    api_key: str,
    prompt: str,
    *,
    model: str = "gemini-3.1-flash-image-preview",
    aspect_ratio: str = "1:1",
    image_size: str = "1K",
    http_json_fn: Optional[Callable[..., dict]] = None,
    timeout: int = 90,
) -> Tuple[bytes, str]:
    """Generate a square album cover via Gemini generateContent image output."""
    eff_model = (model or "").strip() or GEMINI_IMAGE_MODELS[0]
    if eff_model not in GEMINI_IMAGE_MODELS:
        raise ValueError(f"不支持的 Gemini 生图模型：{eff_model}")
    if not api_key or not api_key.strip():
        raise ValueError("尚未配置 Gemini API Key。")
    url = f"{GEMINI_API_BASE}/models/{eff_model}:generateContent"
    payload = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "responseModalities": ["TEXT", "IMAGE"],
            "imageConfig": {
                "aspectRatio": aspect_ratio,
                "imageSize": image_size,
            },
        },
    }
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": api_key.strip(),
    }
    if http_json_fn is not None:
        res = http_json_fn(url, payload=payload, headers=headers, timeout=timeout)
    else:
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                res = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", "replace")[:400]
            raise RuntimeError(f"Gemini 生图失败 (HTTP {exc.code}): {body}") from exc

    b64_data = ""
    for cand in (res.get("candidates") or []):
        content = cand.get("content") if isinstance(cand, dict) else None
        for part in ((content or {}).get("parts") or []):
            if not isinstance(part, dict):
                continue
            inline = part.get("inlineData") or part.get("inline_data")
            if isinstance(inline, dict) and inline.get("data"):
                b64_data = str(inline["data"])
                break
        if b64_data:
            break
    if not b64_data:
        raise RuntimeError(f"Gemini 生图未返回图片数据（模型：{eff_model}）。")
    try:
        raw = base64.b64decode(b64_data)
    except (binascii.Error, ValueError) as exc:
        raise RuntimeError("Gemini 生图返回的 Base64 数据无效。") from exc
    ext = validate_image_magic(raw)
    if not ext:
        raise RuntimeError("Gemini 返回的内容不是有效的 PNG / JPG / WebP 图片。")
    return raw, eff_model


def generate_cover_openai(
    api_key: str,
    prompt: str,
    *,
    model: str = "gpt-image-2.6-flare",
    size: str = "1024x1024",
    http_json_fn: Optional[Callable[..., dict]] = None,
    timeout: int = 120,
) -> Tuple[bytes, str]:
    """Generate a square album cover via OpenAI Images API (api.openai.com only)."""
    eff_model = (model or "").strip() or OPENAI_IMAGE_MODELS[0]
    if eff_model not in OPENAI_IMAGE_MODELS:
        raise ValueError(f"不支持的 OpenAI 生图模型：{eff_model}")
    if not api_key or not api_key.strip():
        raise ValueError("尚未配置 OpenAI API Key。")
    url = f"{OPENAI_OFFICIAL_BASE}/images/generations"
    payload = {
        "model": eff_model,
        "prompt": prompt,
        "n": 1,
        "size": size,
    }
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key.strip()}",
    }
    if http_json_fn is not None:
        res = http_json_fn(url, payload=payload, headers=headers, timeout=timeout)
    else:
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                res = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", "replace")[:400]
            raise RuntimeError(f"OpenAI 生图失败 (HTTP {exc.code}): {body}") from exc

    data_list = res.get("data") or []
    b64_data = str(data_list[0].get("b64_json") or "") if data_list and isinstance(data_list[0], dict) else ""
    if not b64_data:
        raise RuntimeError(f"OpenAI 生图未返回 b64_json 图片数据（模型：{eff_model}）。")
    try:
        raw = base64.b64decode(b64_data)
    except (binascii.Error, ValueError) as exc:
        raise RuntimeError("OpenAI 生图返回的 Base64 数据无效。") from exc
    ext = validate_image_magic(raw)
    if not ext:
        raise RuntimeError("OpenAI 返回的内容不是有效的 PNG / JPG / WebP 图片。")
    return raw, eff_model


def synthesize_openai_tts(
    api_key: str,
    text: str,
    *,
    voice: str = "alloy",
    instructions: str = "",
    model: str = OPENAI_TTS_MODEL,
    speed: float = 1.0,
    timeout: int = 90,
) -> bytes:
    """Synthesize speech WAV via OpenAI Audio Speech API (api.openai.com only)."""
    if not api_key or not api_key.strip():
        raise ValueError("尚未配置 OpenAI API Key。")
    txt = (text or "").strip()
    if not txt:
        raise ValueError("请输入要合成的文本。")
    eff_voice = (voice or "alloy").strip().lower()
    if eff_voice not in OPENAI_TTS_VOICES:
        eff_voice = "alloy"
    payload: Dict[str, Any] = {
        "model": (model or OPENAI_TTS_MODEL).strip(),
        "input": txt,
        "voice": eff_voice,
        "response_format": "wav",
        "speed": max(0.25, min(4.0, float(speed))),
    }
    if instructions.strip():
        payload["instructions"] = instructions.strip()[:1000]
    req = urllib.request.Request(
        f"{OPENAI_OFFICIAL_BASE}/audio/speech",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key.strip()}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            wav = resp.read()
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")[:400]
        raise RuntimeError(f"OpenAI TTS 失败 (HTTP {exc.code}): {body}") from exc
    if len(wav) < 44 or not wav.startswith(b"RIFF"):
        raise RuntimeError("OpenAI TTS 未返回有效的 WAV 音频。")
    return wav


def transcribe_openai_audio(
    api_key: str,
    audio_path: Path,
    *,
    language: str = "",
    model: str = OPENAI_ASR_MODEL,
    duration_hint: float = 0.0,
    timeout: int = 120,
) -> List[dict]:
    """Transcribe an audio file via OpenAI /v1/audio/transcriptions (api.openai.com only)."""
    if not api_key or not api_key.strip():
        raise ValueError("尚未配置 OpenAI API Key。")
    if not audio_path.is_file():
        raise ValueError(f"找不到音频文件：{audio_path}")

    boundary = f"----SonoraBoundary{uuid.uuid4().hex}"
    chunks: List[bytes] = []

    def _add_field(name: str, value: str) -> None:
        chunks.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
            f"{value}\r\n".encode("utf-8")
        )

    _add_field("model", (model or OPENAI_ASR_MODEL).strip())
    _add_field("response_format", "json")
    lang_code = (language or "").strip().split("-")[0].lower()
    if lang_code and lang_code != "auto":
        _add_field("language", lang_code)

    mime = mimetypes.guess_type(audio_path.name)[0] or "audio/wav"
    chunks.append(
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="{audio_path.name}"\r\n'
        f"Content-Type: {mime}\r\n\r\n".encode("utf-8")
    )
    chunks.append(audio_path.read_bytes())
    chunks.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(chunks)

    req = urllib.request.Request(
        f"{OPENAI_OFFICIAL_BASE}/audio/transcriptions",
        data=body,
        headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Authorization": f"Bearer {api_key.strip()}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            res = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", "replace")[:400]
        raise RuntimeError(f"OpenAI ASR 失败 (HTTP {exc.code}): {err_body}") from exc

    text = str(res.get("text") or "").strip()
    if not text:
        return []
    raw_segs = res.get("segments")
    if isinstance(raw_segs, list) and raw_segs:
        out = []
        for s in raw_segs:
            if isinstance(s, dict) and str(s.get("text") or "").strip():
                out.append({
                    "start": round(float(s.get("start") or 0.0), 3),
                    "end": round(float(s.get("end") or duration_hint or 0.0), 3),
                    "text": str(s["text"]).strip(),
                })
        if out:
            return out
    return [{"start": 0.0, "end": round(float(duration_hint or 0.0), 3), "text": text}]
