"""Declarative engine capability registry — single manifest source for Sonora."""

from __future__ import annotations

from typing import Dict, List

from sonora.contracts.schemas import CapabilityId, EngineManifest

ENGINE_MANIFESTS: List[EngineManifest] = [
    EngineManifest(
        engine_id="studio_dsp",
        display_name="Sonora Built-in DSP",
        description="零显存常驻核心：4x 过采样软限幅母带、交叉淡化拼接、分轨兜底与离线和声原型。",
        capabilities=[
            "music.generate", "music.repaint", "music.extend", "music.separate", "music.lyric_fix",
            "voice.tts", "voice.convert", "sfx.generate", "adr.patch", "audio.isolate", "audio.master",
        ],
        memory_mb=0, cold_start_s=0.0, platforms=["darwin", "windows", "linux"],
        is_builtin=True, installable=False, installed=True, loaded=True, license_note="MIT (built-in)",
    ),
    EngineManifest(
        engine_id="ace_music_flash_mlx",
        display_name="ACE Music V1 Flash (MLX)",
        description="Apple Silicon 原生流式写歌与编曲重绘引擎。",
        capabilities=["music.generate", "music.repaint", "music.extend"],
        memory_mb=6400, cold_start_s=8.0, platforms=["darwin"],
        installable=False, license_note="Community commercial (<$500K)",
    ),
    EngineManifest(
        engine_id="ace_music_flash_gguf",
        display_name="ACE Music V1 Flash (GGUF)",
        description="跨平台量化写歌引擎（audio.cpp Q8 / Q4）。",
        capabilities=["music.generate", "music.repaint", "music.extend"],
        memory_mb=6400, cold_start_s=12.0, platforms=["darwin", "windows", "linux"],
        installable=True, license_note="Community commercial (<$500K)",
    ),
    EngineManifest(
        engine_id="ace_step_1_5",
        display_name="ACE-Step 1.5",
        description="高精度编曲、局部重绘与风格迁移引擎。",
        capabilities=["music.generate", "music.repaint"],
        memory_mb=5800, cold_start_s=14.0, platforms=["darwin", "windows", "linux"],
        installable=True, license_note="Upstream model license",
    ),
    EngineManifest(
        engine_id="breeze_tts_2",
        display_name="Breeze-TTS-2",
        description="本地双语配音、零样本克隆与 ADR 补录引擎（5.08 GB GGUF）。",
        capabilities=["voice.tts", "voice.clone", "adr.patch"],
        memory_mb=5200, cold_start_s=10.0, platforms=["darwin", "windows", "linux"],
        installable=True, license_note="Research / non-commercial only",
    ),
    EngineManifest(
        engine_id="cosyvoice_3",
        display_name="CosyVoice3",
        description="保留语气节奏的原声换声与语音克隆引擎（Apache-2.0）。",
        capabilities=["voice.convert", "voice.tts"],
        memory_mb=3200, cold_start_s=8.0, platforms=["darwin", "windows", "linux"],
        installable=True, license_note="Apache-2.0",
    ),
    EngineManifest(
        engine_id="stable_audio_3",
        display_name="Stable Audio 3",
        description="44.1kHz 立体声拟音、氛围配乐与节拍循环生成引擎。",
        capabilities=["sfx.generate"],
        memory_mb=2800, cold_start_s=9.0, platforms=["darwin", "windows", "linux"],
        installable=True, license_note="Stability AI Community License",
    ),
    EngineManifest(
        engine_id="qwen3_asr",
        display_name="Qwen3-ASR + ForcedAligner",
        description="多语方言识别、字级时间轴对齐与改词定位。",
        capabilities=["adr.align", "music.lyric_fix"],
        memory_mb=1800, cold_start_s=6.0, platforms=["darwin", "windows", "linux"],
        installable=True, license_note="Apache-2.0",
    ),
    EngineManifest(
        engine_id="bs_roformer",
        display_name="BS-RoFormer SW",
        description="棚录级人声/伴奏分轨与 48kHz 人声降噪隔离。",
        capabilities=["audio.isolate", "music.separate"],
        memory_mb=1600, cold_start_s=5.0, platforms=["darwin", "windows", "linux"],
        installable=True, license_note="MIT / upstream weights",
    ),
    EngineManifest(
        engine_id="qwen3_5_4b",
        display_name="Qwen3.5-4B (Local LLM)",
        description="内置离线制作人推理、作词润色与编排规划模型（2.6 GB）。",
        capabilities=["llm.chat"],
        memory_mb=2600, cold_start_s=7.0, platforms=["darwin", "windows", "linux"],
        installable=True, license_note="Apache-2.0",
    ),
    EngineManifest(
        engine_id="cloud_llm",
        display_name="Cloud LLM (OpenAI-compat)",
        description="按需启用的云端制作人规划模型（零本地内存占用）。",
        capabilities=["llm.chat"],
        memory_mb=0, cold_start_s=0.2, platforms=["darwin", "windows", "linux"],
        is_cloud=True, installable=False,
    ),
]


def manifest_map() -> Dict[str, EngineManifest]:
    return {m.engine_id: m.model_copy(deep=True) for m in ENGINE_MANIFESTS}


def engines_for_capability(cap: CapabilityId) -> List[EngineManifest]:
    return [m.model_copy(deep=True) for m in ENGINE_MANIFESTS if cap in m.capabilities]
