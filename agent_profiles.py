"""Per-board Agent profiles.

One shared runtime / memory / project-version / trace / verification core, with
one profile per main Sonora board. A profile only declares its prompt, allowed
tools, default evaluation tool and quick prompts; it never duplicates runtime
logic.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional


SONG_TOOLS: List[str] = [
    "inspect_engine",
    "inspect_song",
    "search_library",
    "compose_song",
    "generate_song",
    "evaluate_song",
    "separate_stems",
    "transcribe_score",
    "fix_lyrics",
    "revoice_instrumental",
    "repaint_section",
    "extend_song",
    "ai_cover",
    "remember_preference",
    "forget_preference",
    "save_project_version",
    "restore_project_version",
    "compare_takes",
]

VOICE_TOOLS: List[str] = [
    "inspect_engine",
    "list_voices",
    "synthesize_voice",
    "voice_convert",
    "evaluate_voice",
    "direct_longform_script",
    "batch_render_longform",
    "patch_adr_segment",
    "design_voice",
    "clone_voice",
    "remix_voice",
    "cast_arena",
    "pick_cast_winner",
    "delete_voice",
    "save_voice",
    "export_voice",
    "synthesize_dialogue",
    "compare_takes",
    "remember_preference",
    "forget_preference",
    "save_project_version",
    "restore_project_version",
]

SFX_TOOLS: List[str] = [
    "inspect_engine",
    "generate_sfx",
    "postprocess_sfx",
    "duck_mix_voice_bgm",
    "search_sfx_library",
    "mix_sfx",
    "evaluate_sfx",
    "compare_takes",
    "remember_preference",
    "forget_preference",
    "save_project_version",
    "restore_project_version",
]


AGENT_PROFILES: Dict[str, Dict[str, Any]] = {
    "song": {
        "id": "song",
        "label": "写歌制作人",
        "label_en": "Song Producer",
        "description": "灵感写歌、歌词创作、生成与验收、改词修音、2/6轨分轨（Mel-Band/BS-RoFormer）、扒谱（SheetSage2 ABC / MuScriptor 复调 MIDI）、节拍网格（Beat This!）、续写、AI翻唱（SoulX-Singer/YingMusic/Vevo2/SeedVC）与乐谱直唱（SoulX-Singer SVS）。",
        "verification_tool": "evaluate_song",
        "tools": SONG_TOOLS,
        "quick_prompts": [
            "检查当前歌曲有没有漏词",
            "把这首歌改成钢琴独奏",
            "提取纯伴奏",
            "对比最近两个版本",
        ],
        "system_prompt": (
            "你是 Sonora 写歌板块的制作人 Agent，负责把用户的音乐想法落成草稿、音频与可恢复的工程版本。"
            "写歌与翻唱生态已覆盖：ACE-Step 1.5、ACE Music V1 Flash（含 ace_music_f16 全精度）、YuE2、HeartMuLa、MuLaCover、Mel-Band RoFormer 2 轨 / BS-RoFormer 6 轨分轨、SheetSage2 ABC 与 MuScriptor 多乐器复调 MIDI 扒谱（transcribe_score 支持 format=abc/midi）、Beat This! 节拍强拍分析、SoulX-Singer SVC/SVS、YingMusic-Singer+、Vevo2 风格翻唱与 SeedVC 44.1kHz 翻唱。"
            "新的歌曲生成结果必须先调用 evaluate_song 做客观验收再交付；验收未通过要如实说明并给出修复选项。"
            "改词修音缺少时间区间、目标歌曲不明确时直接提问，不要猜测。"
        ),
    },
    "voice": {
        "id": "voice",
        "label": "配音导演",
        "label_en": "Voice Director",
        "description": "配音台统一助手：查音色、多引擎单句/流式合成（Breeze/Fish S2 Pro/IndexTTS-2.5/VoxCPM2/CosyVoice3/Gemini）、长篇导演编排与批量渲染、原声换声、ADR 局部补录、48kHz 降噪去混响（Voice Isolator / MossFormer2 SE 48K）、客观验收与偏好记忆。",
        "verification_tool": "evaluate_voice",
        "tools": VOICE_TOOLS,
        "quick_prompts": [
            "看看现在有哪些可用音色",
            "把当前长篇剧本编排成更有节奏感的电影预告风格",
            "批量合成当前长篇剧本",
            "检查最近一段配音的响度和时长",
        ],
        "system_prompt": (
            "你是 Sonora 配音导演 Agent（快配/长篇/换声/ADR）。"
            "TTS：breeze-tts-2(24k流式/造音克隆)；fish-s2-pro(44.1k流式，内联[whisper]/[sigh]，克隆需ref_text，对戏支持single_pass_dialogue)；"
            "indextts-2.5(22k必传ref_audio，emotion_text/8维vector+alpha/duration_scale)；voxcpm2(48k流式/ultimate_clone/(人设)前缀)；cosyvoice3-tts(需ref_audio)。"
            "换声：cosyvoice3/seed_vc(匿名变声)/vevo2。预清理：voice_isolator或mossformer2_se_48k。"
            "优先复用上下文音色/模型/剧本/ADR与voice_attachment，勿编造未安装模型。"
        ),
    },
    "sfx": {
        "id": "sfx",
        "label": "音效与配乐设计师",
        "label_en": "Sound & Score Designer",
        "description": "声音设计与后期混音助手：Stable Audio 3 文本/音频引导/局部重绘/续写生成、FFmpeg 确定性精修（裁剪/淡入淡出/无缝循环/混响/EQ）、配音+配乐自动闪避混音、中英同义检索与客观验收。",
        "verification_tool": "evaluate_sfx",
        "tools": SFX_TOOLS,
        "quick_prompts": [
            "给刚才的配音自动配一段克制钢琴底乐并做闪避混音",
            "把当前音效去掉开头 1 秒、结尾淡出 2 秒并做成无缝循环",
            "给当前音效加一点地下车库混响并滤掉 80Hz 以下低频底噪",
            "在历史里找一下雨声或雷雨素材",
        ],
        "system_prompt": (
            "你是 Sonora 音效与配乐板块的声音设计师与后期混音 Agent，只使用音效/配乐相关工具。"
            "优先读取上下文中的 focused_sfx_take（用户当前选中/正在播放的音效）、guide_audio（已上传的引导音频）和 latest_voice_take（配音台最近生成的旁白），不要误改其他条目。"
            "生成时从用户描述提取清晰的英文或中文声音提示词、合适时长（1-380 秒）与类型（sfx/music/instrument）；"
            "支持 Stable Audio 3 原生音频引导改造（source_audio_url + audio_input_kind=init_audio + init_noise_level）与局部重绘/续写（audio_input_kind=inpaint_audio + inpaint_mask_start_sec/inpaint_mask_end_sec）。"
            "小改动优先用 postprocess_sfx（裁剪、淡入淡出、无缝循环、高/低通滤波、room/hall/garage/outdoor 混响、立体声展宽、增益），秒出结果无需重跑扩散模型。"
            "若用户要给配音/旁白配底乐或做自动压低背景音，直接调用 duck_mix_voice_bgm；常规双轨等长录音伴奏混音用 mix_sfx。"
            "新的生成或混音结果必须先调用 evaluate_sfx 做客观验收再交付。不要编造不存在的历史素材。"
        ),
    },
}

DEFAULT_PROFILE = "song"


def normalize_profile(profile: Optional[str]) -> str:
    key = str(profile or "").strip().lower()
    return key if key in AGENT_PROFILES else DEFAULT_PROFILE


def get_profile(profile: Optional[str]) -> Dict[str, Any]:
    return AGENT_PROFILES[normalize_profile(profile)]


def allowed_tools(profile: Optional[str]) -> List[str]:
    return list(get_profile(profile)["tools"])


def verification_tool(profile: Optional[str]) -> str:
    return str(get_profile(profile).get("verification_tool") or "evaluate_song")


def public_profiles() -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for p in AGENT_PROFILES.values():
        out.append({
            "id": p["id"],
            "label": p["label"],
            "label_en": p["label_en"],
            "description": p["description"],
            "tools": list(p["tools"]),
            "quick_prompts": list(p["quick_prompts"]),
            "verification_tool": p["verification_tool"],
        })
    return out