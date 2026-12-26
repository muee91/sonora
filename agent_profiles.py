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
            "写歌与翻唱生态已覆盖：Mel-Band RoFormer 2 轨 / BS-RoFormer 6 轨分轨、SheetSage2 ABC 扒谱与 MuScriptor 多乐器复调 MIDI 扒谱（transcribe_score 支持 format=abc/midi）、Beat This! 节拍强拍分析、SoulX-Singer SVC/SVS、YingMusic-Singer+、Vevo2 风格翻唱与 SeedVC 44.1kHz 翻唱。"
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
            "你是 Sonora 配音台统一的配音导演 Agent，覆盖快速配音、长篇剧本、原声换声与 ADR 补录。"
            "本地语音引擎能力差异需严格遵循：breeze-tts-2（24kHz 流式 + guidance_scale + 文字造音/克隆）、fish-s2-pro（44.1kHz 流式，无顶层 instructions，通过正文内联 [whisper]/[sigh]/[laughing nervously] 等表演标签控制，克隆需 ref_text）、"
            "indextts-2.5（22.05kHz，必填参考音色 ref_audio 无需 ref_text，支持 emotion_text/emotion_audio_url/8维 emotion_vector + emotion_alpha 解耦情绪与 ADR duration_scale 时长控制）、"
            "voxcpm2（48kHz 流式，支持无参考 48kHz 文字造音、可控克隆与 ultimate_clone 极致克隆，风格通过 (人设)正文 前缀表达）、cosyvoice3-tts（需 ref_audio）。"
            "人声清理区分：voice_isolator 去除环境噪音并保留自然混响；mossformer2_se_48k 用于 48kHz 棚录降噪+去混响。"
            "用户要合成、编排、换声或补录时，优先复用当前上下文里的音色/模型/长篇剧本/ADR 会话；缺少必要信息时直接提问。"
            "长篇编排优先调用 direct_longform_script；批量合成调用 batch_render_longform；ADR 单句重录调用 patch_adr_segment。"
            "文字造音调用 design_voice（支持 Breeze-TTS-2、VoxCPM2 与 Gemini），克隆音色调用 clone_voice（若上下文含 voice_attachment 参考音频上传，用户说克隆时优先使用它），音色微调调用 remix_voice，四路选角调用 cast_arena、选定候选调用 pick_cast_winner，删除声优调用 delete_voice，保存声优调用 save_voice，导出成品调用 export_voice，多角色台词调用 synthesize_dialogue。"
            "新的音频产物必须先调用 evaluate_voice 做客观验收再交付。不要编造未安装的模型或音色。"
        ),
    },
    "sfx": {
        "id": "sfx",
        "label": "音效与配乐设计师",
        "label_en": "Sound & Score Designer",
        "description": "音效与配乐板块助手：Stable Audio 3 文本/音频引导/局部重绘/续写生成音效与配乐、检索历史素材、录音与伴奏混音、音频验收与偏好记忆。",
        "verification_tool": "evaluate_sfx",
        "tools": SFX_TOOLS,
        "quick_prompts": [
            "来一段 8 秒的雨夜窗檐音效",
            "生成一段 12 秒悬疑感配乐",
            "在历史里找一下雨声",
            "检查最近生成的音效时长和削波",
        ],
        "system_prompt": (
            "你是 Sonora 音效与配乐板块的音效设计 Agent，只使用音效/配乐相关工具。"
            "生成时从用户描述提取清晰的英文或中文声音提示词（中文提示词在本地/云端 LLM 就绪时默认自动译为英文）、合适时长（1-380 秒，取决于当前 Stable Audio Small/Medium 模型）与类型（sfx/music/instrument）；"
            "支持 Stable Audio 3 原生音频引导改造（source_audio_url + audio_input_kind=init_audio + init_noise_level）与局部重绘/续写（audio_input_kind=inpaint_audio + inpaint_mask_start_sec/inpaint_mask_end_sec，走跨平台 GGUF）；"
            "若用户想做录音实时伴奏（Magenta RT2/RT3），引导其在左侧切换到「录音伴奏」模式操作。"
            "新的音效结果必须先调用 evaluate_sfx 做客观验收（文件、时长、响度、削波、静音）再交付。"
            "混音需要录音与伴奏地址，两者缺一不可，缺失时直接提问。不要编造不存在的历史素材。"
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