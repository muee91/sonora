"""Source-verified speech & 48kHz voice-enhancement contracts for audio.cpp v0.9.9.

Pure helper module (zero external dependencies) exporting:
- Verified HuggingFace weight manifests (`SPEECH_ADDON_SPECS`) pinned to
  `audio-cpp/audio.cpp-gguf` commit `b0cc520b36ebcf0434a97184224a670677379895`.
- Strict request payload builders enforcing upstream `audio.cpp` C++ invariants:
  * `build_fish_s2_payload` (Fish Audio S2 Pro, 44.1 kHz, inline tags, required ref_text)
  * `build_indextts25_payload` (IndexTTS-2.5, 22.05 kHz, required voice_ref, 3 disentangled emotion modes, duration_scale)
  * `build_voxcpm2_payload` (VoxCPM2, 48 kHz, `(style)text` prefix policy, `retry_badcase=False` when streaming)
  * `build_mossformer2_payload` (MossFormer2 SE/SR 48K, 48 kHz mono WAV)
- SSE speech stream line parser (`parse_speech_sse_line`) and PCM-to-WAV helper (`pcm_s16le_to_wav`).
"""

from __future__ import annotations

import base64
import binascii
import io
import json
import math
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Union

AUDIO_CPP_GGUF_REPO = "audio-cpp/audio.cpp-gguf"
AUDIO_CPP_GGUF_REVISION = "b0cc520b36ebcf0434a97184224a670677379895"
AUDIO_CPP_GGUF_BASE_URL = (
    f"https://huggingface.co/{AUDIO_CPP_GGUF_REPO}/resolve/{AUDIO_CPP_GGUF_REVISION}"
)

INDEXTTS25_SUPPORTED_LANGUAGES = frozenset({"auto", "zh", "en", "ja", "es", "ar"})
VALID_TEXT_CHUNK_MODES = frozenset({"default", "tag_aware", "japanese", "endline"})


def _build_spec(
    *,
    addon_id: str,
    family: str,
    task: str,
    mode: str,
    server_model_id: str,
    subpath: str,
    size_bytes: int,
    sha256: str,
    sample_rate: int,
    channels: int = 1,
    supports_streaming: bool = False,
    instructions_policy: str = "none",
    session_options: Optional[Dict[str, Any]] = None,
    precision: str = "",
    license_tier: str = "commercial",
    license_name: str = "Apache-2.0",
    label_zh: str = "",
    label_en: str = "",
    desc_zh: str = "",
    desc_en: str = "",
) -> Dict[str, Any]:
    filename = subpath.rsplit("/", 1)[-1]
    url = f"{AUDIO_CPP_GGUF_BASE_URL}/{subpath}"
    size_gb = round(size_bytes / (1024.0 ** 3), 2)
    sess_opts = dict(session_options or {})
    return {
        "id": addon_id,
        "family": family,
        "task": task,
        "mode": mode,
        "server_model_id": server_model_id,
        "repo": AUDIO_CPP_GGUF_REPO,
        "revision": AUDIO_CPP_GGUF_REVISION,
        "subpath": subpath,
        "filename": filename,
        "url": url,
        "size_bytes": size_bytes,
        "size_gb": size_gb,
        "sha256": sha256,
        "sample_rate": sample_rate,
        "channels": channels,
        "supports_streaming": supports_streaming,
        "instructions_policy": instructions_policy,
        "session_options": sess_opts,
        "precision": precision,
        "license_tier": license_tier,
        "license_name": license_name,
        "label_zh": label_zh,
        "label_en": label_en,
        "desc_zh": desc_zh,
        "desc_en": desc_en,
        "files": [
            {
                "filename": filename,
                "url": url,
                "size_bytes": size_bytes,
                "sha256": sha256,
            }
        ],
    }


SPEECH_ADDON_SPECS: Dict[str, Dict[str, Any]] = {
    "fish_s2_pro": _build_spec(
        addon_id="fish_s2_pro",
        family="fish_audio",
        task="tts",
        mode="streaming",
        server_model_id="fish-s2-pro",
        subpath="Fish-Audio-S2-Pro-GGUF/fish-audio-s2-pro-q8_0.gguf",
        size_bytes=6317915552,
        sha256="4f051347079cfb61f9ef2996f67057229e486fefce31374721b5690940dfc34a",
        sample_rate=44100,
        channels=1,
        supports_streaming=True,
        instructions_policy="none",
        session_options={
            "fish_audio.mem_saver": True,
            "fish_audio.codec_window_frames": 32,
        },
        precision="Q8_0",
        license_tier="non_commercial",
        license_name="Fish Audio Research (NC)",
        label_zh="Fish Audio S2 Pro (Q8_0) · 44.1kHz 表演配音",
        label_en="Fish Audio S2 Pro (Q8_0) · 44.1kHz Expressive TTS",
        desc_zh="44.1kHz 流式配音与零样本克隆，支持行内表演标签（[whisper]/[sigh]）与多角色对话",
        desc_en="44.1kHz streaming TTS & zero-shot clone with inline acting tags & multi-speaker dialogue",
    ),
    "fish_s2_pro_bf16": _build_spec(
        addon_id="fish_s2_pro_bf16",
        family="fish_audio",
        task="tts",
        mode="streaming",
        server_model_id="fish-s2-pro-bf16",
        subpath="Fish-Audio-S2-Pro-GGUF/fish-audio-s2-pro-bf16.gguf",
        size_bytes=10229282400,
        sha256="b938ecf9968fc0a432c04d2b05cc6f729663017d1b1c0a079c90e3c504750447",
        sample_rate=44100,
        channels=1,
        supports_streaming=True,
        instructions_policy="none",
        session_options={
            "fish_audio.mem_saver": True,
            "fish_audio.codec_window_frames": 32,
        },
        precision="BF16",
        license_tier="non_commercial",
        license_name="Fish Audio Research (NC)",
        label_zh="Fish Audio S2 Pro (BF16) · 原精度 44.1kHz 配音",
        label_en="Fish Audio S2 Pro (BF16) · Full-Precision 44.1kHz TTS",
        desc_zh="无量化 BF16 原精度 44.1kHz 流式配音与克隆（建议 ≥24 GB 内存）",
        desc_en="Unquantized BF16 44.1kHz streaming expressive TTS & clone (>=24 GB RAM)",
    ),
    "indextts25": _build_spec(
        addon_id="indextts25",
        family="index_tts2",
        task="tts",
        mode="offline",
        server_model_id="indextts-2.5",
        subpath="IndexTTS2.5-GGUF/index-tts2_5-f16.gguf",
        size_bytes=4547359840,
        sha256="505f896d83aa5d309a3180e5e72f95a9b192c95930d6d9d534b93c0ca8b42e73",
        sample_rate=22050,
        channels=1,
        supports_streaming=False,
        instructions_policy="emotion",
        session_options={},
        precision="F16",
        license_tier="non_commercial",
        license_name="bilibili Model License",
        label_zh="IndexTTS-2.5 (F16) · 音色/情绪解耦与 ADR 时长控制",
        label_en="IndexTTS-2.5 (F16) · Disentangled Emotion & ADR Duration",
        desc_zh="音色与情绪独立控制（情绪参考音频 / 情绪文本 / 8维向量），支持 ADR 时长缩放与 <字|音> 纠音",
        desc_en="Disentangled speaker timbre & emotion (ref audio/text/8D vector), ADR duration_scale & pronunciation override",
    ),
    "voxcpm2": _build_spec(
        addon_id="voxcpm2",
        family="voxcpm2",
        task="tts",
        mode="streaming",
        server_model_id="voxcpm2",
        subpath="VoxCPM2-GGUF/voxcpm2-bf16.gguf",
        size_bytes=4772295296,
        sha256="dc48028ebf08b9fd2456cbf5fa1ab52568d16660e34d0fa418c35e251ca1ecab",
        sample_rate=48000,
        channels=1,
        supports_streaming=True,
        instructions_policy="text_prefix",
        session_options={
            "voxcpm2.mem_saver": True,
        },
        precision="BF16",
        license_tier="commercial",
        license_name="Apache-2.0",
        label_zh="VoxCPM2 (BF16) · 48kHz 商用语音设计与克隆",
        label_en="VoxCPM2 (BF16) · 48kHz Commercial Voice Design & Clone",
        desc_zh="Apache-2.0 可商用 48kHz 流式语音设计、可控克隆与极致克隆（BF16 原精度）",
        desc_en="Apache-2.0 48kHz streaming voice design, controllable clone & ultimate clone (BF16)",
    ),
    "mossformer2_se_48k": _build_spec(
        addon_id="mossformer2_se_48k",
        family="mossformer2",
        task="s2s",
        mode="offline",
        server_model_id="mossformer2-se-48k",
        subpath="MossFormer2-GGUF/mossformer2-se-48k-f32.gguf",
        size_bytes=221204900,
        sha256="5bf9c8bfc1b08a0c7a655a3cbd408967f0c807ad8cab3a3365cad5b8f743246c",
        sample_rate=48000,
        channels=1,
        supports_streaming=False,
        instructions_policy="none",
        session_options={},
        precision="F32",
        license_tier="commercial",
        license_name="Apache-2.0",
        label_zh="MossFormer2 SE 48K (F32) · 48kHz 去混响与棚录降噪",
        label_en="MossFormer2 SE 48K (F32) · 48kHz Dereverb & Enhancement",
        desc_zh="Apache-2.0 48kHz FP32 语音增强，强力去除房间混响与环境噪声（仅 211 MB）",
        desc_en="Apache-2.0 48kHz FP32 speech enhancement removing room reverb & noise (211 MB)",
    ),
    "mossformer2_sr_48k": _build_spec(
        addon_id="mossformer2_sr_48k",
        family="mossformer2",
        task="s2s",
        mode="offline",
        server_model_id="mossformer2-sr-48k",
        subpath="MossFormer2-GGUF/mossformer2-sr-48k-f16.gguf",
        size_bytes=219883232,
        sha256="03cc96163a039b64ee048c9852731395661fd647d88ff752dc4035ff3b7ff680",
        sample_rate=48000,
        channels=1,
        supports_streaming=False,
        instructions_policy="none",
        session_options={},
        precision="F16",
        license_tier="commercial",
        license_name="Apache-2.0",
        label_zh="MossFormer2 SR 48K (F16) · 48kHz 人声超分修复",
        label_en="MossFormer2 SR 48K (F16) · 48kHz Speech Super-Resolution",
        desc_zh="Apache-2.0 48kHz 语音超分修复，恢复低采样率/压缩语音高频清晰度（仅 210 MB）",
        desc_en="Apache-2.0 48kHz speech super-resolution restoring high-frequency clarity (210 MB)",
    ),
}


def build_speech_addon_load_config(
    spec_id: str,
    model_path: Union[str, Path],
    *,
    mode: Optional[str] = None,
    server_model_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Build an `audiocpp_server` model-load dict from a verified `SPEECH_ADDON_SPECS` entry."""
    if spec_id not in SPEECH_ADDON_SPECS:
        raise ValueError(f"Unknown speech addon spec: {spec_id!r}")
    spec = SPEECH_ADDON_SPECS[spec_id]
    cfg: Dict[str, Any] = {
        "id": server_model_id or spec["server_model_id"],
        "model": str(model_path),
        "family": spec["family"],
        "task": spec["task"],
        "mode": mode or spec["mode"],
    }
    if spec["session_options"]:
        cfg["options"] = dict(spec["session_options"])
    return cfg


def parse_speech_sse_line(line: Union[str, bytes]) -> Optional[Dict[str, Any]]:
    """Parse a single SSE line from `audiocpp_server` `POST /v1/audio/speech` streaming.

    Returns:
      - `None` for blank lines, SSE comments (`:...`), or non-`data:` lines.
      - `{"type": "delta", "pcm": bytes, "raw": dict}` for `speech.audio.delta`.
      - `{"type": "done", "done": True, "timing": dict, "raw": dict}` for `speech.audio.done`.
      - `{"type": "eof", "done": True}` for `data: [DONE]`.
      - Raises `RuntimeError` on `type == "error"`, invalid JSON, or invalid base64.
    """
    if isinstance(line, bytes):
        text = line.decode("utf-8", errors="replace").strip()
    else:
        text = str(line or "").strip()
    if not text or text.startswith(":") or not text.startswith("data:"):
        return None
    body = text[5:].strip()
    if not body:
        return None
    if body == "[DONE]":
        return {"type": "eof", "done": True}
    try:
        obj = json.loads(body)
    except ValueError as exc:
        raise RuntimeError(f"Invalid speech SSE JSON payload: {body[:200]}") from exc
    if not isinstance(obj, dict):
        raise RuntimeError("Speech SSE payload must be a JSON object.")

    kind = str(obj.get("type") or "")
    if kind == "error" or (obj.get("error") and kind not in ("speech.audio.delta", "speech.audio.done")):
        err = obj.get("error")
        if isinstance(err, dict):
            msg = str(err.get("message") or err)
        else:
            msg = str(err or "unknown speech stream error")
        raise RuntimeError(f"audio.cpp speech stream error: {msg}")

    if kind == "speech.audio.delta":
        b64_audio = obj.get("audio")
        if b64_audio is None:
            return {"type": "delta", "pcm": b"", "raw": obj}
        if not isinstance(b64_audio, str):
            raise RuntimeError("audio.cpp speech.audio.delta 'audio' field must be a base64 string.")
        try:
            pcm_bytes = base64.b64decode(b64_audio, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise RuntimeError(f"audio.cpp speech.audio.delta returned invalid base64: {exc}") from exc
        return {"type": "delta", "pcm": pcm_bytes, "raw": obj}

    if kind == "speech.audio.done":
        timing = obj.get("timing")
        return {
            "type": "done",
            "done": True,
            "timing": dict(timing) if isinstance(timing, dict) else {},
            "raw": obj,
        }

    return {"type": kind or "unknown", "raw": obj}


def pcm_s16le_to_wav(
    pcm_bytes: bytes,
    sample_rate: int = 24000,
    channels: int = 1,
) -> bytes:
    """Wrap raw signed 16-bit little-endian PCM bytes in a standard 44-byte RIFF/WAVE header."""
    sr = int(sample_rate)
    ch = int(channels)
    if sr <= 0:
        raise ValueError(f"sample_rate must be > 0, got {sample_rate}")
    if ch <= 0:
        raise ValueError(f"channels must be >= 1, got {channels}")
    raw = bytes(pcm_bytes)
    frame_bytes = 2 * ch
    if len(raw) % frame_bytes != 0:
        raise ValueError(
            f"PCM s16le length ({len(raw)}) must be a multiple of frame size ({frame_bytes})."
        )
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(ch)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(raw)
    return buf.getvalue()


def _format_voxcpm2_text_prefix(text: str, style: str) -> str:
    clean_text = str(text or "").strip()
    clean_style = str(style or "").strip()
    if not clean_style:
        return clean_text
    # Strip outer ASCII/CJK parentheses if the caller already wrapped the style cue.
    if (
        (clean_style.startswith("(") and clean_style.endswith(")"))
        or (clean_style.startswith("（") and clean_style.endswith("）"))
    ) and len(clean_style) >= 2:
        clean_style = clean_style[1:-1].strip()
    if not clean_style:
        return clean_text
    # Avoid double-prefixing if the text already starts with the exact style prefix.
    prefix = f"({clean_style})"
    if clean_text.startswith(prefix):
        return clean_text
    return f"{prefix}{clean_text}"


def build_fish_s2_payload(
    text: str,
    *,
    model_id: str = "fish-s2-pro",
    ref_audio_path: Optional[Union[str, Path]] = None,
    ref_text: str = "",
    multi_reference_cond: Optional[List[Dict[str, str]]] = None,
    stream: bool = False,
    text_chunk_mode: str = "tag_aware",
    text_chunk_size: int = 200,
    max_tokens: int = 1024,
    temperature: float = 0.8,
    top_p: float = 0.8,
    top_k: int = 30,
    seed: Optional[int] = None,
    stream_chunk_policy: str = "grow",
    stream_frames_per_event: int = 16,
    stream_lookahead_margin: int = 0,
) -> Dict[str, Any]:
    """Build verified `POST /v1/audio/speech` payload for Fish Audio S2 Pro (44100 Hz).

    Invariants (audio.cpp `model_specs/fish_audio.json`):
    - No `instructions`/`instruct` field (`advertised_instructions_policy: "none"`):
      paralinguistic/acting cues belong inline in `input` (e.g. `[whispering]`, `[sigh]`).
    - When `ref_audio_path` is provided, `ref_text` is strictly required.
    - When `stream=True`, sets `stream=True`, `stream_format="sse"`, `response_format="pcm"`
      (raw 44100 Hz mono `pcm_s16le`), never `response_format="json"`.
    """
    clean_text = str(text or "").strip()
    if not clean_text:
        raise ValueError("Fish Audio S2 Pro input text must be non-empty.")

    temp = float(temperature)
    if not (0.0 < temp < 2.0):
        raise ValueError(f"Fish Audio S2 Pro temperature must be in (0, 2), got {temperature}")
    tp = float(top_p)
    if not (0.0 < tp <= 1.0):
        raise ValueError(f"Fish Audio S2 Pro top_p must be in (0, 1], got {top_p}")
    tk = int(top_k)
    if tk < 1:
        raise ValueError(f"Fish Audio S2 Pro top_k must be >= 1, got {top_k}")
    mt = int(max_tokens)
    if mt < 1:
        raise ValueError(f"Fish Audio S2 Pro max_tokens must be >= 1, got {max_tokens}")
    tcs = int(text_chunk_size)
    if tcs < 1:
        raise ValueError(f"Fish Audio S2 Pro text_chunk_size must be >= 1, got {text_chunk_size}")
    chunk_mode = (text_chunk_mode or "tag_aware").strip()
    if chunk_mode not in VALID_TEXT_CHUNK_MODES:
        raise ValueError(f"Invalid text_chunk_mode: {chunk_mode!r}")

    options: Dict[str, Any] = {
        "text_chunk_mode": chunk_mode,
        "text_chunk_size": tcs,
        "max_tokens": mt,
        "temperature": temp,
        "top_p": tp,
        "top_k": tk,
    }
    if seed is not None:
        options["seed"] = int(seed)

    if multi_reference_cond is not None:
        normalized_refs: List[Dict[str, str]] = []
        for idx, item in enumerate(multi_reference_cond):
            if not isinstance(item, dict):
                raise ValueError(f"multi_reference_cond[{idx}] must be a dict with 'audio' and 'text'.")
            audio_val = str(item.get("audio") or "").strip()
            text_val = str(item.get("text") or "").strip()
            if not audio_val or not text_val:
                raise ValueError(f"multi_reference_cond[{idx}] requires non-empty 'audio' and 'text'.")
            normalized_refs.append({"audio": audio_val, "text": text_val})
        if normalized_refs:
            options["multi_reference_cond"] = json.dumps(normalized_refs, ensure_ascii=False)

    payload: Dict[str, Any] = {
        "model": model_id,
        "input": clean_text,
    }
    if ref_audio_path is not None and str(ref_audio_path).strip():
        clean_ref_text = str(ref_text or "").strip()
        if not clean_ref_text:
            raise ValueError(
                "Fish Audio S2 Pro requires reference_text whenever ref_audio_path is provided."
            )
        payload["voice_ref"] = str(ref_audio_path)
        payload["reference_text"] = clean_ref_text

    if stream:
        payload["stream"] = True
        payload["stream_format"] = "sse"
        payload["response_format"] = "pcm"
        options["stream_chunk_policy"] = str(stream_chunk_policy or "grow")
        options["stream_frames_per_event"] = int(stream_frames_per_event)
        options["stream_lookahead_margin"] = int(stream_lookahead_margin)
    else:
        payload["response_format"] = "json"

    payload["options"] = options
    return payload


def _parse_emotion_vector(vec: Union[str, Sequence[float]]) -> str:
    if isinstance(vec, str):
        parts = [p.strip() for p in vec.split(",") if p.strip() != ""]
        if len(parts) != 8:
            raise ValueError(f"IndexTTS-2.5 emotion_vector requires exactly 8 floats, got {len(parts)}.")
        vals: List[float] = []
        for part in parts:
            v = float(part)
            if not math.isfinite(v):
                raise ValueError("IndexTTS-2.5 emotion_vector entries must be finite numbers.")
            vals.append(v)
    elif isinstance(vec, Sequence):
        if len(vec) != 8:
            raise ValueError(f"IndexTTS-2.5 emotion_vector requires exactly 8 floats, got {len(vec)}.")
        vals = []
        for item in vec:
            v = float(item)
            if not math.isfinite(v):
                raise ValueError("IndexTTS-2.5 emotion_vector entries must be finite numbers.")
            vals.append(v)
    else:
        raise ValueError("IndexTTS-2.5 emotion_vector must be an 8-element sequence or comma-separated string.")
    return ",".join(f"{v:g}" for v in vals)


def build_indextts25_payload(
    text: str,
    ref_audio_path: Union[str, Path],
    *,
    model_id: str = "indextts-2.5",
    emotion_audio_path: Optional[Union[str, Path]] = None,
    emotion_text: str = "",
    emotion_vector: Optional[Union[str, Sequence[float]]] = None,
    emotion_alpha: Optional[float] = None,
    duration_scale: Optional[float] = None,
    language: str = "auto",
    interval_silence_ms: int = 200,
    text_chunk_tokens: int = 120,
    text_normalization: bool = True,
    temperature: float = 0.8,
    top_p: float = 0.8,
    top_k: int = 30,
    num_beams: int = 3,
    repetition_penalty: float = 10.0,
    max_tokens: int = 1500,
    seed: Optional[int] = None,
) -> Dict[str, Any]:
    """Build verified `POST /v1/tasks/run` payload for IndexTTS-2.5 (22050 Hz).

    Invariants (audio.cpp `src/models/index_tts2/request.cpp`):
    - `voice_ref` is ALWAYS required (no `reference_text` needed).
    - Disentangled emotion priority: `options.emotion_vector` > `request.emotion` > `request.audio`.
      Only the highest-priority emotion mode is emitted; never sends conflicting `options.emotion_text`.
    - `duration_scale`, when provided, must be `> 0.0`.
    """
    clean_text = str(text or "").strip()
    if not clean_text:
        raise ValueError("IndexTTS-2.5 text must be non-empty.")
    if ref_audio_path is None or not str(ref_audio_path).strip():
        raise ValueError("IndexTTS-2.5 requires ref_audio_path (voice_ref).")

    lang = str(language or "auto").strip().lower()
    if lang not in INDEXTTS25_SUPPORTED_LANGUAGES:
        raise ValueError(
            f"IndexTTS-2.5 unsupported language {language!r}; expected one of {sorted(INDEXTTS25_SUPPORTED_LANGUAGES)}."
        )
    chunk_tokens = int(text_chunk_tokens)
    if not (1 <= chunk_tokens <= 600):
        raise ValueError(f"IndexTTS-2.5 text_chunk_tokens must be in 1..600, got {text_chunk_tokens}")

    options: Dict[str, Any] = {
        "language": lang,
        "interval_silence_ms": int(interval_silence_ms),
        "text_chunk_tokens": chunk_tokens,
        "text_normalization": bool(text_normalization),
        "temperature": float(temperature),
        "top_p": float(top_p),
        "top_k": int(top_k),
        "num_beams": int(num_beams),
        "repetition_penalty": float(repetition_penalty),
        "max_tokens": int(max_tokens),
    }

    if duration_scale is not None:
        ds = float(duration_scale)
        if not math.isfinite(ds) or ds <= 0.0:
            raise ValueError(f"IndexTTS-2.5 duration_scale must be > 0, got {duration_scale}")
        options["duration_scale"] = ds

    if seed is not None:
        options["seed"] = int(seed)

    request_body: Dict[str, Any] = {
        "text": clean_text,
        "voice_ref": str(ref_audio_path),
    }

    # Strict disentangled emotion priority: emotion_vector > emotion text > emotion audio ref.
    has_emotion_mode = False
    if emotion_vector is not None and (not isinstance(emotion_vector, str) or emotion_vector.strip()):
        options["emotion_vector"] = _parse_emotion_vector(emotion_vector)
        has_emotion_mode = True
    elif emotion_text and str(emotion_text).strip():
        request_body["emotion"] = str(emotion_text).strip()
        has_emotion_mode = True
    elif emotion_audio_path is not None and str(emotion_audio_path).strip():
        request_body["audio"] = str(emotion_audio_path)
        has_emotion_mode = True

    if emotion_alpha is not None:
        ea = float(emotion_alpha)
        if not math.isfinite(ea) or ea < 0.0:
            raise ValueError(f"IndexTTS-2.5 emotion_alpha must be >= 0.0, got {emotion_alpha}")
        if has_emotion_mode:
            options["emotion_alpha"] = ea

    request_body["options"] = options
    return {"model": model_id, "request": request_body}


def build_voxcpm2_payload(
    text: str,
    *,
    model_id: str = "voxcpm2",
    style: str = "",
    ref_audio_path: Optional[Union[str, Path]] = None,
    ref_text: str = "",
    ultimate_clone: bool = False,
    guidance_scale: float = 2.0,
    num_inference_steps: int = 10,
    retry_badcase: Optional[bool] = None,
    min_tokens: int = 2,
    max_tokens: int = 4096,
    seed: Optional[int] = None,
    stream: bool = False,
    chunk_strategy: str = "continuation",
    text_chunk_mode: str = "tag_aware",
    text_chunk_size: int = 2048,
    stream_chunk_policy: str = "grow",
    stream_frames_per_event: int = 16,
    stream_lookahead_margin: int = 0,
) -> Dict[str, Any]:
    """Build verified `POST /v1/audio/speech` payload for VoxCPM2 (48000 Hz).

    Invariants (audio.cpp `src/models/voxcpm2/session.cpp`, `model_specs/voxcpm2.json`):
    - NO `instructions`/`instruct` field (`advertised_instructions_policy = "text_prefix"`):
      Voice Design & Controllable Clone prepend `(style)` directly onto `input`.
    - 3 modes:
      1. Voice Design: no `voice_ref`, `input = "(style)text"`, `ultimate_clone = False`.
      2. Controllable Clone: `voice_ref` set, `reference_text` OMITTED, `input = "(style)text"`, `ultimate_clone = False`.
      3. Ultimate Clone: `voice_ref` AND `reference_text` required, `ultimate_clone = True`, NO `(style)` prefix.
    - `retry_badcase` MUST be `False` when `stream=True` (defaults to `True` in offline mode).
    """
    clean_text = str(text or "").strip()
    if not clean_text:
        raise ValueError("VoxCPM2 input text must be non-empty.")

    gs = float(guidance_scale)
    if not math.isfinite(gs) or gs < 0.0:
        raise ValueError(f"VoxCPM2 guidance_scale must be >= 0.0, got {guidance_scale}")
    steps = int(num_inference_steps)
    if steps < 1:
        raise ValueError(f"VoxCPM2 num_inference_steps must be >= 1, got {num_inference_steps}")

    has_ref_audio = ref_audio_path is not None and str(ref_audio_path).strip() != ""
    clean_ref_text = str(ref_text or "").strip()

    if ultimate_clone:
        if not has_ref_audio:
            raise ValueError("VoxCPM2 ultimate_clone requires ref_audio_path.")
        if not clean_ref_text:
            raise ValueError("VoxCPM2 ultimate_clone requires non-empty ref_text.")
        final_input = clean_text
    else:
        final_input = _format_voxcpm2_text_prefix(clean_text, style)

    options: Dict[str, Any] = {
        "guidance_scale": gs,
        "num_inference_steps": steps,
        "ultimate_clone": bool(ultimate_clone),
        "retry_badcase": False if stream else (True if retry_badcase is None else bool(retry_badcase)),
        "min_tokens": int(min_tokens),
        "max_tokens": int(max_tokens),
    }
    if seed is not None:
        options["seed"] = int(seed)

    payload: Dict[str, Any] = {
        "model": model_id,
        "input": final_input,
    }
    if has_ref_audio:
        payload["voice_ref"] = str(ref_audio_path)
        if ultimate_clone:
            payload["reference_text"] = clean_ref_text

    if stream:
        payload["stream"] = True
        payload["stream_format"] = "sse"
        payload["response_format"] = "pcm"
        options["stream_chunk_policy"] = str(stream_chunk_policy or "grow")
        options["stream_frames_per_event"] = int(stream_frames_per_event)
        options["stream_lookahead_margin"] = int(stream_lookahead_margin)
    else:
        payload["response_format"] = "json"
        chunk_mode = (text_chunk_mode or "tag_aware").strip()
        if chunk_mode not in VALID_TEXT_CHUNK_MODES:
            raise ValueError(f"Invalid text_chunk_mode: {chunk_mode!r}")
        options["chunk_strategy"] = str(chunk_strategy or "continuation")
        options["text_chunk_mode"] = chunk_mode
        options["text_chunk_size"] = int(text_chunk_size)

    payload["options"] = options
    return payload


def build_mossformer2_payload(
    audio_path: Union[str, Path],
    *,
    model_id: Optional[str] = None,
    super_res: bool = False,
    normalize_output: bool = False,
    audio_chunk_duration_sec: Optional[float] = None,
    audio_chunk_overlap_sec: Optional[float] = None,
) -> Dict[str, Any]:
    """Build verified `POST /v1/tasks/run` payload for MossFormer2 SE/SR 48K (48000 Hz mono WAV)."""
    if audio_path is None or not str(audio_path).strip():
        raise ValueError("MossFormer2 requires a non-empty audio_path.")

    eff_model_id = model_id or ("mossformer2-sr-48k" if super_res else "mossformer2-se-48k")
    options: Dict[str, Any] = {
        "normalize_output": bool(normalize_output),
    }
    if audio_chunk_duration_sec is not None:
        dur = float(audio_chunk_duration_sec)
        if not math.isfinite(dur) or dur <= 0.0:
            raise ValueError(f"audio_chunk_duration_sec must be > 0, got {audio_chunk_duration_sec}")
        options["audio_chunk_duration_sec"] = dur
    if audio_chunk_overlap_sec is not None:
        ov = float(audio_chunk_overlap_sec)
        if not math.isfinite(ov) or ov < 0.0:
            raise ValueError(f"audio_chunk_overlap_sec must be >= 0, got {audio_chunk_overlap_sec}")
        if audio_chunk_duration_sec is not None and ov >= float(audio_chunk_duration_sec):
            raise ValueError("audio_chunk_overlap_sec must be less than audio_chunk_duration_sec.")
        options["audio_chunk_overlap_sec"] = ov

    return {
        "model": eff_model_id,
        "request": {
            "audio": str(audio_path),
            "options": options,
        },
    }


__all__ = [
    "AUDIO_CPP_GGUF_BASE_URL",
    "AUDIO_CPP_GGUF_REPO",
    "AUDIO_CPP_GGUF_REVISION",
    "INDEXTTS25_SUPPORTED_LANGUAGES",
    "SPEECH_ADDON_SPECS",
    "VALID_TEXT_CHUNK_MODES",
    "build_fish_s2_payload",
    "build_indextts25_payload",
    "build_mossformer2_payload",
    "build_speech_addon_load_config",
    "build_voxcpm2_payload",
    "parse_speech_sse_line",
    "pcm_s16le_to_wav",
]
