"""Sonora dedicated Producer Agent runtime.

This is a real observe -> plan -> act -> inspect -> replan loop owned by the
backend. The frontend only renders events and supplies approval/cancel actions;
it no longer executes an Agent plan itself.

Key guarantees:
* every step is persisted before the next one starts (resume after crash/restart);
* expensive/destructive tools can pause for explicit approval;
* tool failures are fed back to the planner and retryable tools retry safely;
* the Agent cannot complete a run that has an unverified fresh generation.
"""

from __future__ import annotations

import copy
import json
import logging
import re
import threading
import time
from typing import Any, Callable, Dict, List, Optional

from agent_store import AgentStore, TERMINAL_RUN_STATUSES
from agent_tools import ToolContext, ToolError, ToolRegistry, _draft_lyrics, _draft_summary
from agent_profiles import get_profile, allowed_tools, normalize_profile, verification_tool


_SECRET_KEYS = {"llm_api_key", "api_key", "openai_api_key", "gemini_api_key", "token", "authorization"}


def _strip_secrets(value: Any, depth: int = 0) -> Any:
    if depth > 8:
        return "[truncated]"
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            if str(k).lower() in _SECRET_KEYS:
                continue
            out[k] = _strip_secrets(v, depth + 1)
        return out
    if isinstance(value, list):
        return [_strip_secrets(v, depth + 1) for v in value[:100]]
    if isinstance(value, (str, int, float, bool)) or value is None:
        if isinstance(value, str) and len(value) > 12000:
            return value[:12000] + "…"
        return value
    return str(value)


def _clip(text: Any, limit: int = 1200) -> str:
    s = str(text or "")
    return s if len(s) <= limit else s[: limit - 1] + "…"


def _compact_observation(tool: str, result: Dict[str, Any]) -> Dict[str, Any]:
    item: Dict[str, Any] = {
        "tool": tool,
        "ok": bool(result.get("ok")),
        "summary": _clip(result.get("summary"), 600),
        "code": result.get("code") or "",
        "artifacts": [
            {"type": a.get("type"), "url": a.get("url"), "role": a.get("role"), "title": a.get("title")}
            for a in (result.get("artifacts") or [])[:6]
            if isinstance(a, dict)
        ],
    }
    if isinstance(result.get("verification"), dict):
        v = result["verification"]
        item["verification"] = {
            "passed": v.get("passed"),
            "score": v.get("score"),
            "issues": (v.get("issues") or [])[:5],
            "warnings": v.get("warnings"),
            "failures": v.get("failures"),
        }
    if isinstance(result.get("suggestions"), list) and result["suggestions"]:
        item["suggestions"] = [str(s) for s in result["suggestions"][:4]]
    return item


def _voice_ctx_record(context: Dict[str, Any], voice_id: str) -> Dict[str, Any]:
    voices = context.get("voices")
    if not isinstance(voices, list) or not voice_id:
        return {}
    for v in voices:
        if isinstance(v, dict) and str(v.get("id") or v.get("voice_id") or "") == voice_id:
            return v
    return {}


def _parse_dialogue_turns(command: str, context: Dict[str, Any]) -> List[Dict[str, Any]]:
    pairs: List[tuple[str, str]] = []
    # quoted form: 旁白：“...” 主角：“...”
    for sp, tx in re.findall(r'([^：:，,。；;\n“”"「」『』]{1,18})\s*[：:]\s*[“"「『]([^”"」』]+)[”"」』]', command):
        sp = sp.strip(" 　，,。；;：:")
        if sp and tx.strip():
            pairs.append((sp, tx.strip()))
    if not pairs:
        for sp, tx in re.findall(r'([\u4e00-\u9fa5A-Za-z0-9_·]{1,12})\s*(?:说|道|问|答|：|:)\s*[“"「『]([^”"」』]+)[”"」』]', command):
            if sp.strip() and tx.strip():
                pairs.append((sp.strip(), tx.strip()))
    if not pairs:
        body = re.sub(
            r'^(?:请|帮我|麻烦)?\s*(?:把.*?做成对话|多角色对话合成|多人对话合成|角色对话|分角色配音|对话合成|对话|dialogue\s*synth(?:esis)?|multi[- ]speaker)\s*[：:，,\s]*',
            '',
            command,
            flags=re.I,
        ).strip()
        for part in re.split(r'[；;\n]+', body):
            m = re.match(r'^\s*([^：:；;]{1,16})[：:]\s*(.+?)\s*$', part)
            if not m:
                continue
            sp, tx = m.group(1).strip(" 　，,"), m.group(2).strip(" “”\"「」『』")
            if sp and tx:
                pairs.append((sp, tx))

    default_voice = str(context.get("selected_voice_id") or context.get("voice_id") or "").strip()
    active_project = context.get("active_project") if isinstance(context.get("active_project"), dict) else {}
    cast = [c for c in (active_project.get("cast") or []) if isinstance(c, dict)]
    turns: List[Dict[str, Any]] = []
    for sp, tx in pairs[:40]:
        role: Dict[str, Any] = {}
        for c in cast:
            names = [str(c.get(k) or "").strip() for k in ("roleNameZh", "roleNameEn", "roleId", "name")]
            if any(n and (n == sp or n in sp or sp in n) for n in names):
                role = c
                break
        voice_id = str(role.get("voiceId") or default_voice or "").strip()
        if not voice_id:
            return []
        voice = _voice_ctx_record(context, voice_id)
        turn: Dict[str, Any] = {
            "speaker": sp,
            "voice_id": voice_id,
            "text": tx[:4000],
        }
        ref_audio = role.get("refAudio") or voice.get("refAudio") or voice.get("ref_audio")
        if ref_audio:
            turn["ref_audio"] = str(ref_audio)
        ref_text = role.get("refText") or voice.get("refText") or voice.get("ref_text")
        if ref_text:
            turn["ref_text"] = str(ref_text)
        lang = role.get("lang") or voice.get("lang") or voice.get("language") or context.get("language")
        if lang:
            turn["language"] = str(lang)
        persona = role.get("persona") or voice.get("persona") or voice.get("description")
        if persona:
            turn["voice_persona"] = str(persona)
        turns.append(turn)
    return turns


def _extract_tts_text(command: str, context: Dict[str, Any]) -> str:
    m_quote = re.search(r"[“\"「『](.+?)[”\"」』]", command)
    if m_quote:
        return m_quote.group(1).strip()[:4000]
    m_colon = re.search(r"[:：]\s*(.+)", command)
    if m_colon:
        val = m_colon.group(1).strip()
        if len(val) >= 2:
            return val[:4000]
    script = str(context.get("script_text") or "").strip()
    if script:
        return script[:4000]
    cleaned = re.sub(r'^(帮我|请|麻烦\s*)?', '', command).strip()
    cleaned = re.sub(r'^(用\s*)?(当前|这个|选中|默认)?(音色|声音)?\s*', '', cleaned).strip()
    cleaned = re.sub(
        r'^(给我|帮忙)?(合成|朗读|念一下|念一段|念|读一下|读一段|读出来|说一段|配音|tts|speak|做一段|来一段)(一下|一段|一句|一个)?\s*',
        '',
        cleaned,
        flags=re.I,
    ).strip(' ，,。:：')
    if not cleaned or re.fullmatch(r'(旁白|台词|文本|内容|语音|配音|声音|一下|一段|一句|这句|这段话)', cleaned):
        return ''
    return cleaned[:4000]


class RulePlanner:
    """Deterministic fallback planner used when no LLM is configured or LLM output is invalid."""

    def decide(self, state: Dict[str, Any], registry: ToolRegistry) -> Dict[str, Any]:
        command = str(state.get("command") or "").strip()
        low = command.lower()
        observations: List[Dict[str, Any]] = list(state.get("observations") or [])
        called = [str(o.get("tool") or "") for o in observations if isinstance(o, dict)]
        last = observations[-1] if observations else None
        draft = state.get("draft") if isinstance(state.get("draft"), dict) else {}
        context = state.get("context") if isinstance(state.get("context"), dict) else {}
        has_draft = bool(draft) and (bool(_draft_lyrics(draft)) or bool(draft.get("style_prompt") or draft.get("style")))

        def final(message: str, *, status: str = "completed", suggestions: Optional[List[str]] = None, **extra: Any) -> Dict[str, Any]:
            out = {"message": message, "summary": message, "suggestions": suggestions or []}
            out.update(extra)
            return {"thought": "整理结果并交付", "tool": None, "arguments": {}, "final": out}

        def pick(tool: str, args: Dict[str, Any], thought: str) -> Optional[Dict[str, Any]]:
            if registry.get(tool) is None:
                return None
            return {"thought": thought, "tool": tool, "arguments": args}

        if last and last.get("ok") is False and last.get("code") in {"cancelled", "backend_unavailable", "unknown_tool"}:
            return final(f"这一步没能完成：{last.get('summary') or last.get('code')}", suggestions=["检查引擎/设置后重试，或换一种做法"])

        profile = normalize_profile(state.get("profile"))
        if profile == "voice":
            return self._decide_voice(state, registry, command, low, observations, called, last, context, final, pick)
        if profile == "sfx":
            return self._decide_sfx(state, registry, command, low, observations, called, last, context, final, pick)

        # Explicit memory actions.
        if any(k in low for k in ("记住", "记一下", "remember")):
            if "remember_preference" in called:
                return final("已经记住了，可在记忆面板查看或删除。")
            m = re.search(r"记住[：:，,\s]*(.+)", command)
            note = (m.group(1).strip() if m else command)[:500] or command
            return pick("remember_preference", {"kind": "preference", "key": "producer_note_" + str(len(note)) + "_" + note[:24], "value": note, "weight": 1.0}, "把用户要求写入长期记忆")

        if any(k in low for k in ("当前引擎", "什么模型", "有哪些模型", "引擎状态", "模型状态", "inspect engine")):
            if "inspect_engine" in called:
                return final("已读取当前引擎状态。")
            return pick("inspect_engine", {}, "检查当前可用引擎")

        if any(k in low for k in ("保存工程", "save project", "存为工程", "保存版本")):
            if "save_project_version" in called:
                return final("当前工程版本已保存。")
            return pick("save_project_version", {"note": command[:200]}, "保存当前工程快照")

        m_restore = re.search(r"(?:恢复|回滚|restore|rollback).*?v(?:ersion)?\s*(\d+)", low)
        if m_restore:
            idx = called.count("restore_project_version")
            if idx > 0:
                return final("工程已恢复到指定版本并生成了新版本。")
            return pick("restore_project_version", {"version": int(m_restore.group(1))}, "恢复历史工程版本")

        if any(k in low for k in ("对比", "比较", "a/b", "ab 对比", "哪个版本好")):
            if "compare_takes" in called:
                return final("已完成自动指标对比；音色和情绪仍需你试听决定。")
            return pick("compare_takes", {}, "对比最近两个 take")

        # Existing song workflows first; then creation pipeline.
        if any(k in low for k in ("6轨", "6 轨", "六轨", "分轨", "拆轨", "6-stem", "6 stem", "提取伴奏", "提取纯伴奏", "纯伴奏", "伴奏提取", "去掉人声", "去人声", "消除人声", "人声分离", "消音", "卡拉ok", "karaoke", "separate")):
            if "separate_stems" in called:
                return final("分轨处理已结束。")
            mode = "6stem" if any(k in low for k in ("6轨", "6 轨", "六轨", "6-stem", "6 stem", "6轨分轨")) else "2stem"
            song = _target_song(state)
            args = {"mode": mode}
            if isinstance(song, dict) and song.get("id"):
                args["song_id"] = str(song["id"])
            return pick("separate_stems", args, "分离歌曲分轨")

        if any(k in low for k in ("扒谱", "乐谱", "五线谱", "abc", "简谱", "记谱", "transcribe", "sheet music")):
            if "transcribe_score" in called:
                return final("扒谱已完成。")
            song = _target_song(state)
            args = {"song_id": str(song["id"])} if isinstance(song, dict) and song.get("id") else {}
            return pick("transcribe_score", args, "把音频扒成 ABC 乐谱")

        if any(k in low for k in ("翻唱", "换声", "声优唱", "ai cover")):
            if "ai_cover" in called:
                return final("翻唱生成已结束。")
            song = _target_song(state)
            args = {"song_id": str(song["id"])} if isinstance(song, dict) and song.get("id") else {}
            for key in ("voice_id", "voice_audio_url", "mode"):
                if isinstance(context.get(key), str) and context.get(key):
                    args[key] = context[key]
            return pick("ai_cover", args, "对原曲做 AI 翻唱")

        if any(k in low for k in ("修音", "错字", "纠音", "念错", "唱错", "多音字", "fix lyric")) or (
            "改词" in low and (
                isinstance(_target_song(state), dict) and bool(_target_song(state).get("audio_url"))
                and (_find_fix_timing(state, command) is not None or any(k in low for k in ("重唱", "这句", "那句", "第")))
            )
        ):
            if "fix_lyrics" in called:
                return final("改词修音已结束。")
            timing = _find_fix_timing(state, command)
            if timing is None:
                return final("改词修音需要明确的时间区间，或先对歌曲做一次对齐检查。", suggestions=["告诉我第几句，或先生成并运行 evaluate_song"])
            song = _target_song(state)
            args: Dict[str, Any] = {"start_sec": timing[0], "end_sec": timing[1]}
            if isinstance(song, dict) and song.get("id"):
                args["song_id"] = str(song["id"])
            m_line = re.search(r"第\s*(\d+)\s*句", command)
            if m_line:
                args["line_text"] = m_line.group(0)
            return pick("fix_lyrics", args, "修复指定歌词片段")

        if any(k in low for k in ("续写", "加长", "延长", "extend")):
            if "extend_song" in called:
                return final("续写已结束。")
            song = _target_song(state)
            args = {"goal": "outro" if any(k in low for k in ("结尾", "收尾", "outro")) else "auto"}
            if isinstance(song, dict) and song.get("id"):
                args["song_id"] = str(song["id"])
            m_sec = re.search(r"(\d+)\s*(?:秒|s\b)", low)
            if m_sec:
                args["target_duration_sec"] = int(m_sec.group(1))
            elif isinstance(song, dict):
                try:
                    base = float(song.get("duration") or song.get("duration_sec") or 0)
                    if base > 0:
                        args["target_duration_sec"] = min(600.0, base + 60.0)
                except (TypeError, ValueError):
                    pass
            return pick("extend_song", args, "续写歌曲")

        if any(k in low for k in ("重绘", "局部改", "局部重画", "repaint")):
            if "repaint_section" in called:
                return final("局部重绘已结束。")
            song = _target_song(state)
            args = {}
            if isinstance(song, dict) and song.get("id"):
                args["song_id"] = str(song["id"])
            m_range = re.search(r"(\d+(?:\.\d+)?)\s*(?:s|秒)?\s*[-~到至]\s*(\d+(?:\.\d+)?)", low)
            if m_range:
                args["start_sec"] = float(m_range.group(1))
                args["end_sec"] = float(m_range.group(2))
            return pick("repaint_section", args, "局部重绘歌曲片段")

        is_revoice = any(k in low for k in ("改成", "换成", "改为", "转为", "重奏", "改编", "revoice", "纯音乐", "钢琴", "大提琴", "小提琴", "古筝", "爵士三重奏", "8-bit", "chiptune"))
        if is_revoice and (has_draft or context.get("active_song_id") or _songs(state)):
            if "revoice_instrumental" in called:
                return final("改编版本已生成。")
            style = _revoice_style_prompt(command)
            song = _target_song(state)
            args = {"style_prompt": style}
            if isinstance(song, dict) and song.get("id"):
                args["song_id"] = str(song["id"])
            return pick("revoice_instrumental", args, "按指定乐器/风格重新编曲")

        wants_eval = any(k in low for k in ("自检", "漏词", "诊断", "评测", "对齐检查", "检查一下", "检查这", "验收", "evaluate", "diagnose", "check song"))
        if wants_eval:
            if "evaluate_song" in called:
                return final("验收检查已完成，结果见验收卡片。")
            return pick("evaluate_song", {}, "对目标歌曲做客观验收")

        wants_create = any(k in low for k in ("写一首", "写首", "生成一首", "做一首", "写歌", "创作一首", "帮我写", "来一首", "generate a song", "write a song"))
        wants_compose = any(k in low for k in ("改词", "重写", "改写", "改一下歌词", "修改歌词", "润色", "rewrite")) and (has_draft or context.get("draft"))
        wants_generate = any(k in low for k in ("生成", "做出来", "出歌", "渲染", "唱出来", "generate"))
        wants_search = any(k in low for k in ("找", "搜", "歌库", "以前那首", "之前那首", "search"))
        wants_inspect_song = any(k in low for k in ("当前歌曲", "这首歌", "当前草稿"))
        basic_info_question = any(k in low for k in ("有什么歌", "歌库里有", "最近做了"))

        if basic_info_question or (wants_search and not wants_create and not wants_compose and not is_revoice):
            if "search_library" in called:
                return final("歌库检索结果已列出。")
            return pick("search_library", {"query": command[:120]}, "检索本地歌库")

        if wants_eval:
            return final("已完成检查。")
        if wants_inspect_song and not wants_create and not wants_compose and not is_revoice:
            if "inspect_song" in called:
                return final("已读取当前歌曲与草稿。")
            return pick("inspect_song", {}, "读取当前歌曲与草稿")

        # Creation / compose -> generate -> evaluate pipeline.
        if wants_create or wants_compose or wants_generate:
            compose_obs = [o for o in observations if o.get("tool") == "compose_song"]
            gen_obs = [o for o in observations if o.get("tool") == "generate_song"]
            eval_obs = [o for o in observations if o.get("tool") == "evaluate_song"]
            if wants_compose and not compose_obs:
                args = {"idea": command, "instruction": command}
                if has_draft:
                    args["current_draft"] = draft
                return pick("compose_song", args, "改写当前草稿")
            if (wants_create or wants_compose) and not has_draft and not compose_obs:
                return pick("compose_song", {"idea": command}, "先写词并整理风格")
            if compose_obs and compose_obs[-1].get("ok") is False:
                return final(f"写词失败：{compose_obs[-1].get('summary')}", suggestions=["检查 LLM 配置或稍后重试"])
            if (wants_create or wants_compose or wants_generate) and has_draft and not gen_obs:
                args: Dict[str, Any] = {}
                if wants_generate or wants_create:
                    # For text2music, prefer the draft's style/lyrics unless user asked instrumental.
                    pass
                return pick("generate_song", args, "按草稿生成音频")
            if gen_obs and gen_obs[-1].get("ok") is False:
                return final(f"生成失败：{gen_obs[-1].get('summary')}", suggestions=["检查引擎与模型后重试"])
            if gen_obs and gen_obs[-1].get("ok") and not eval_obs:
                return pick("evaluate_song", {}, "生成完成后做客观验收")
            if eval_obs:
                last_v = state.get("last_verification") if isinstance(state.get("last_verification"), dict) else {}
                if last_v.get("passed"):
                    return final("歌曲已生成并通过客观验收，可以试听并决定是否保存或继续修改。", suggestions=["试听并 A/B 对比", "需要的话可继续改词、续写或局部重绘"])
                return final(
                    "歌曲已生成，但客观验收发现需要关注的问题：" + "；".join((last_v.get("issues") or [])[:3]),
                    suggestions=last_v.get("suggestions") or ["试听后决定是否局部重绘或重新生成"],
                )

        if "inspect_song" in called:
            return final("已读取当前歌曲与草稿。")
        return final(
            "我可以帮你查看引擎、检索歌库、写词、生成歌曲、验收、改词修音、分轨、扒谱、翻唱、续写、局部重绘、对比 take 或管理记忆与工程版本。告诉我具体想做什么。",
            suggestions=["写一首关于……的歌", "检查当前歌曲有没有漏词", "把这首歌改成钢琴独奏"],
        )


    # ------------------------------------------------------------------ board rules
    @staticmethod
    def _seen(observations: List[Dict[str, Any]], tool: str) -> Optional[Dict[str, Any]]:
        for obs in reversed(observations):
            if isinstance(obs, dict) and obs.get("tool") == tool:
                return obs
        return None

    def _decide_voice(
        self,
        state: Dict[str, Any],
        registry: ToolRegistry,
        command: str,
        low: str,
        observations: List[Dict[str, Any]],
        called: List[str],
        last: Optional[Dict[str, Any]],
        context: Dict[str, Any],
        final: Callable[..., Dict[str, Any]],
        pick: Callable[..., Optional[Dict[str, Any]]],
    ) -> Dict[str, Any]:
        def done_or_fail(tool: str, ok_message: str) -> Optional[Dict[str, Any]]:
            seen = self._seen(observations, tool)
            if seen is None:
                return None
            if seen.get("ok") is False:
                return final(f"这一步没有完成：{seen.get('summary') or '执行失败'}", suggestions=["检查引擎、音色或设置后重试", "换一个音色或缩短文本再试"])
            ver = next((o.get("verification") for o in reversed(observations) if isinstance(o, dict) and isinstance(o.get("verification"), dict)), None)
            if isinstance(ver, dict) and ver.get("passed") is False:
                issues = "；".join((ver.get("issues") or [])[:2]) or "请查看验收详情"
                if tool == "evaluate_voice":
                    return final(f"配音验收未通过：{issues}", suggestions=ver.get("suggestions") or ["试听后决定是否重试或换音色"])
                return final(f"已生成配音，但客观验收未通过：{issues}", suggestions=ver.get("suggestions") or ["重试生成或换一个音色", "调整文本长度或语速后再试"])
            return final(ok_message)

        if any(k in low for k in ("记住", "记一下", "remember")):
            if "remember_preference" in called:
                return final("已经记住了，可在记忆面板查看或删除。")
            m = re.search(r"记住[：:，,\s]*(.+)", command)
            note = (m.group(1).strip() if m else command)[:500] or command
            return pick("remember_preference", {"kind": "preference", "key": "voice_note_" + str(len(note)) + "_" + note[:24], "value": note, "weight": 1.0}, "把用户配音偏好写入长期记忆")

        if any(k in low for k in ("当前引擎", "什么模型", "有哪些模型", "引擎状态", "模型状态", "inspect engine")):
            if "inspect_engine" in called:
                return final("已读取当前引擎状态。")
            return pick("inspect_engine", {}, "检查当前可用引擎")

        if any(k in low for k in ("保存工程", "save project", "存为工程", "保存版本")):
            if "save_project_version" in called:
                return final("当前配音工程版本已保存。")
            return pick("save_project_version", {"note": command[:200]}, "保存当前配音工程快照")

        m_restore = re.search(r"(?:恢复|回滚|restore|rollback).*?v(?:ersion)?\s*(\d+)", low)
        if m_restore:
            if self._seen(observations, "restore_project_version") is not None:
                return final("配音工程已恢复到指定版本并生成了新版本。")
            return pick("restore_project_version", {"version": int(m_restore.group(1))}, "恢复历史工程版本")

        if any(k in low for k in ("对比", "比较", "a/b", "哪个版本好")):
            if "compare_takes" in called:
                return final("已完成自动指标对比；音色和情绪仍需你试听决定。")
            return pick("compare_takes", {}, "对比最近两个配音 take")

        # List voices
        wants_list = any(k in low for k in ("哪些音色", "有什么音色", "列出", "音色列表", "可用音色", "list voice", "list voices", "看看音色", "查看音色"))
        if wants_list:
            res = done_or_fail("list_voices", "可用音色列表见下方。")
            if res:
                return res
            args: Dict[str, Any] = {}
            m = re.search(r"(?:音色|voices?)[：:\s]*(.+)", command, re.I)
            if m:
                args["query"] = m.group(1).strip()[:60]
            return pick("list_voices", args, "查看可用音色")

        # Longform AI direction
        wants_direct = any(k in low for k in ("编排", "预告感", "导演", "停顿", "节奏感", "柔化齿音", "direct script", "pace the script"))
        if wants_direct and isinstance(context.get("active_project"), dict) and context["active_project"].get("segments"):
            res = done_or_fail("direct_longform_script", "已按你的要求完成长篇剧本编排并回写。")
            if res:
                return res
            return pick("direct_longform_script", {"instruction": command}, "编排当前长篇剧本的语气与停顿")

        # Longform batch synthesis
        wants_batch = any(k in low for k in ("批量合成", "全部合成", "渲染全部", "batch render", "render all"))
        if wants_batch and isinstance(context.get("active_project"), dict) and context["active_project"].get("segments"):
            res = done_or_fail("batch_render_longform", "长篇批量合成完成，已写回剧本段落。")
            if res:
                return res
            return pick("batch_render_longform", {}, "批量合成当前长篇剧本")

        # ADR segment patching
        wants_adr = any(k in low for k in ("补录", "重录", "adr patch", "patch segment"))
        m_adr_idx = re.search(r"第?\s*(\d+)\s*句", command)
        if wants_adr and isinstance(context.get("adr_session"), dict) and context["adr_session"].get("segments"):
            res = done_or_fail("patch_adr_segment", "已完成 ADR 局部补录并更新母带。")
            if res:
                return res
            target_idx = max(0, int(m_adr_idx.group(1)) - 1) if m_adr_idx else 0
            m_quote = re.search(r"[“\"「『](.+?)[”\"」』]", command)
            new_text = m_quote.group(1).strip() if m_quote else ""
            if new_text:
                return pick("patch_adr_segment", {"target_index": target_idx, "new_text": new_text}, f"ADR 补录第 #{target_idx + 1} 句")
            return final("请告诉我你要补录第几句，并用引号写出替换台词，例如：补录第 2 句“新的台词”。")

        # Voice conversion before generic synthesis
        create_lead = bool(re.match(r"^(帮我|请|麻烦\s*)?\s*(生成|合成|朗读|念|读一段|读一下|读出来|说一段|tts|speak|做一段|来一段)", low))
        wants_vc = any(k in low for k in ("换声", "变声", "原声换", "音色转换", "vc", "voice convert", "voice_convert", "换成", "改成") )
        if wants_vc and any(k in low for k in ("音色", "换声", "变声", "vc", "voice convert", "voice_convert", "原声")) and not any(k in low for k in ("合成", "朗读", "念", "读一下", "tts")):
            res = done_or_fail("voice_convert", "换声结果见下方，可直接试听并验收。")
            if res:
                return res
            args = {}
            for key in ("target_voice_id", "target_voice_audio_url", "audio_url"):
                if isinstance(context.get(key), str) and context.get(key):
                    args[key] = context[key]
            return pick("voice_convert", args, "把当前音频转换为目标音色")

        wants_eval = any(k in low for k in ("验收", "检查", "评测", "响度", "时长", "削波", "静音", "evaluate", "diagnose", "check"))
        if wants_eval and not create_lead and not any(k in low for k in ("换声", "变声", "voice_convert", "原声换")):
            res = done_or_fail("evaluate_voice", "配音验收已完成，结果见验收卡片。")
            if res:
                return res
            args = {}
            if isinstance(context.get("active_voice_url"), str) and context.get("active_voice_url"):
                args["audio_url"] = context["active_voice_url"]
            return pick("evaluate_voice", args, "对最近配音结果做客观验收")

        # Cast-arena follow-up: a short "选 A" picks the stored winner and cleans rejected candidates.
        m_pick_arena = re.fullmatch(r"\s*(?:就|我)?(?:选|选择|定|pick)\s*([A-Da-d])\s*(?:号|吧|了)?\s*[。.!！]?\s*", command, re.I)
        if m_pick_arena:
            res = done_or_fail("pick_cast_winner", "已保存胜出候选并清理其余候选。")
            if res:
                return res
            return pick("pick_cast_winner", {"winner_slot": m_pick_arena.group(1).upper()}, "选定选角胜出候选")

        wants_arena = any(k in low for k in ("四路选角", "选角盲听", "盲听选角", "四路盲听", "cast arena", "cast_arena"))
        if wants_arena:
            res = done_or_fail("cast_arena", "四路选角盲听已生成，试听后回复「选 A/B/C/D」。")
            if res:
                return res
            m_aud = re.search(r"(?:试听台词|audition_text|台词)\s*[：:]\s*[“\"「『]?([^”\"」』\n]+)", command)
            if not m_aud:
                m_aud = re.search(r"[“\"「『](.+?)[”\"」』]", command)
            audition = (m_aud.group(1).strip() if m_aud else str(context.get("script_text") or "").strip())
            if not audition:
                return final("请给出试听台词，例如：四路选角，温柔自然的纪录片旁白，试听台词：“夜色降临。”")
            if m_aud:
                brief = command[:m_aud.start()].strip(" ，,。：:")
            else:
                brief = command
            brief = re.sub(
                r"^(帮我|请|麻烦)?\s*(做|生成|来|开始|进行)?(一个|一次|一组)?\s*(四路选角盲听|四路选角|选角盲听|盲听选角|四路盲听|cast\s*arena)\s*[：:，,]?\s*",
                "", brief, flags=re.I,
            ).strip(" ，,。：:")
            if not brief:
                brief = "自然、有感染力的声音"
            return pick("cast_arena", {"brief": brief[:300], "audition_text": audition[:4000]}, "生成四路选角盲听候选")

        wants_remix = any(k in low for k in ("微调", "remix", "调整音色", "音色调整")) and not any(k in low for k in ("克隆", "文字造音", "设计音色"))
        if wants_remix:
            res = done_or_fail("remix_voice", "音色微调完成，可试听或直接使用。")
            if res:
                return res
            base_voice = str(context.get("selected_voice_id") or context.get("voice_id") or "").strip()
            if not base_voice:
                return final("请先在配音台选中一个要微调的音色，再说想怎么调（例如更年轻、更温暖、语速更慢）。")
            args = {"base_voice": base_voice}
            if "年轻" in low or "年青" in low:
                args["age_shift"] = "younger"
            elif any(k in low for k in ("成熟", "年长", "老一点", "更老")):
                args["age_shift"] = "older"
            if any(k in low for k in ("温暖", "更厚", "厚实", "暖一点", "暖一些")):
                args["warmth"] = "warmer"
            elif any(k in low for k in ("清亮", "轻盈", "更轻", "亮一点")):
                args["warmth"] = "lighter"
            if any(k in low for k in ("低沉", "更低", "压低声线", "更深")):
                args["pitch_shift"] = "deeper"
            elif any(k in low for k in ("音高更高", "更高", "偏亮")):
                args["pitch_shift"] = "brighter"
            if any(k in low for k in ("慢一点", "更慢", "舒缓", "慢些")):
                args["pace_shift"] = "slower"
            elif any(k in low for k in ("快一点", "更快", "紧凑", "快些")):
                args["pace_shift"] = "faster"
            args["note"] = command[:200]
            args["preview_only"] = not any(k in low for k in ("保存", "另存", "存为", "新建", "save"))
            return pick("remix_voice", args, "微调当前音色")

        wants_delete_voice = any(k in low for k in ("删除声优", "删掉声优", "移除声优", "删除音色", "删掉音色", "移除音色", "删除这个音色", "删除当前声优", "delete voice")) or bool(re.search(r"(?:删除|移除|删掉|delete)\s*(?:这个|当前)?\s*(?:声优|音色|voice)", low))
        if wants_delete_voice:
            res = done_or_fail("delete_voice", "已删除指定声优并清理失效绑定。")
            if res:
                return res
            m_vid = re.search(r"((?:voice|breeze|cosy_clone|cosy)_[A-Za-z0-9_\-]+)", command)
            args = {"voice_id": m_vid.group(1)} if m_vid else {}
            return pick("delete_voice", args, "删除指定声优")

        wants_clone = any(k in low for k in ("克隆", "复刻音色", "clone voice", "声音克隆"))
        if wants_clone:
            res = done_or_fail("clone_voice", "克隆音色完成，已加入声优库。")
            if res:
                return res
            args = {}
            attachment = context.get("voice_attachment")
            attachment = attachment if isinstance(attachment, dict) else {}
            att_ref = str(attachment.get("ref_audio") or "").strip()
            if att_ref:
                args["source_audio_url"] = att_ref
            elif isinstance(context.get("active_voice_url"), str) and context["active_voice_url"].strip():
                args["source_audio_url"] = context["active_voice_url"]
            m_name = re.search(r"(?:名为|命名|叫做|name(?:d)?)[：:\s]*[“\"「『]?([^”\"」』，,。\n]{1,30})", command, re.I)
            if m_name:
                args["display_name"] = m_name.group(1).strip()
            return pick("clone_voice", args, "用当前参考音频克隆本地声优")

        wants_design = any(k in low for k in ("文字造音", "设计音色", "造一个音色", "新建音色", "design voice", "设计声优"))
        if wants_design:
            res = done_or_fail("design_voice", "文字造音完成，已生成试听。")
            if res:
                return res
            persona = command
            m_quote = re.search(r"[“\"「『](.+?)[”\"」』]", command)
            if m_quote:
                persona = m_quote.group(1).strip()
            return pick("design_voice", {"persona": persona[:300]}, "按文字人设设计新音色")

        wants_save_voice = any(k in low for k in ("保存声优", "保存这个音色", "存为音色", "存成音色", "save voice", "保存音色"))
        if wants_save_voice:
            res = done_or_fail("save_voice", "已保存声优到声优库。")
            if res:
                return res
            args = {}
            if isinstance(context.get("active_voice_url"), str) and context["active_voice_url"].strip():
                args["audio_url"] = context["active_voice_url"]
            m_name = re.search(r"(?:名为|命名|叫做|name(?:d)?)[：:\s]*[“\"「『]?([^”\"」』，,。\n]{1,30})", command, re.I)
            if m_name:
                args["name"] = m_name.group(1).strip()
            return pick("save_voice", args, "把当前配音保存为声优")

        wants_export_voice = any(k in low for k in ("导出", "export")) and any(k in low for k in ("配音", "音频", "take", "wav", "mp3", "flac", "成品"))
        if wants_export_voice:
            res = done_or_fail("export_voice", "音频已导出到本机导出目录。")
            if res:
                return res
            args = {}
            for fmt in ("mp3", "flac", "wav"):
                if re.search(rf"(?<![a-z]){fmt}(?![a-z])", low):
                    args["format"] = fmt
                    break
            if isinstance(context.get("active_voice_url"), str) and context["active_voice_url"].strip():
                args["audio_url"] = context["active_voice_url"]
            return pick("export_voice", args, "导出当前配音成品")

        wants_dialogue = any(k in low for k in ("对话合成", "多角色", "多人对话", "角色对话", "分角色", "做成对话", "synthesize_dialogue", "dialogue synth", "multi-speaker", "multi speaker"))
        if wants_dialogue:
            res = done_or_fail("synthesize_dialogue", "多角色对话已合成并通过客观验收，可直接试听。")
            if res:
                return res
            turns = _parse_dialogue_turns(command, context)
            if not turns:
                return final(
                    "请按「旁白：“……” 主角：“……”」的格式给出对话台词，并先在配音台选择可用音色。",
                    suggestions=["多角色对话合成：旁白：“夜色降临。” 主角：“我来了。”"],
                )
            return pick("synthesize_dialogue", {"turns": turns}, "合成多角色对话母带")

        wants_synth = any(k in low for k in ("合成", "配音", "朗读", "念一下", "念一段", "读一下", "读一段", "tts", "语音", "旁白", "口播", "synthesize", "speak", "读出来"))
        if wants_synth:
            res = done_or_fail("synthesize_voice", "配音已生成并通过客观验收，可直接试听。")
            if res:
                return res
            text = _extract_tts_text(command, context)
            if not text:
                return final(
                    "请告诉我要朗读/合成的台词文本，或先在快速配音里填写台词。",
                    suggestions=["用当前音色念一段旁白：“有些故事不需要大声宣讲”"],
                )
            args = {"text": text}
            voice_id = str(context.get("voice_id") or context.get("selected_voice_id") or "").strip()
            if voice_id:
                args["voice_id"] = voice_id
            return pick("synthesize_voice", args, "调用配音引擎合成语音")

        return final(
            "我可以帮你查看可用音色、文字转语音、多角色对话合成、原声换音色、长篇编排/批量合成、ADR 补录、文字造音、克隆音色、音色微调、四路选角、删除声优、保存声优、导出、验收、对比 take 或管理记忆与工程版本。告诉我具体想做什么。",
            suggestions=["用当前音色念一段旁白", "多角色对话合成：旁白：“夜色降临。” 主角：“我来了。”", "看看现在有哪些可用音色", "检查最近一段配音的时长和响度"],
        )

    def _decide_sfx(
        self,
        state: Dict[str, Any],
        registry: ToolRegistry,
        command: str,
        low: str,
        observations: List[Dict[str, Any]],
        called: List[str],
        last: Optional[Dict[str, Any]],
        context: Dict[str, Any],
        final: Callable[..., Dict[str, Any]],
        pick: Callable[..., Optional[Dict[str, Any]]],
    ) -> Dict[str, Any]:
        def done_or_fail(tool: str, ok_message: str) -> Optional[Dict[str, Any]]:
            seen = self._seen(observations, tool)
            if seen is None:
                return None
            if seen.get("ok") is False:
                return final(f"这一步没有完成：{seen.get('summary') or '执行失败'}", suggestions=["检查音效引擎/模型后重试", "换一种描述或缩短时长再试"])
            ver = next((o.get("verification") for o in reversed(observations) if isinstance(o, dict) and isinstance(o.get("verification"), dict)), None)
            if isinstance(ver, dict) and ver.get("passed") is False:
                issues = "；".join((ver.get("issues") or [])[:2]) or "请查看验收详情"
                if tool == "evaluate_sfx":
                    return final(f"音效验收未通过：{issues}", suggestions=ver.get("suggestions") or ["试听后决定是否重试或调整参数"])
                return final(f"已生成音效，但客观验收未通过：{issues}", suggestions=ver.get("suggestions") or ["换一种描述或种子重试", "缩短时长或调整响度设置后再试"])
            return final(ok_message)

        if any(k in low for k in ("记住", "记一下", "remember")):
            if "remember_preference" in called:
                return final("已经记住了，可在记忆面板查看或删除。")
            m = re.search(r"记住[：:，,\s]*(.+)", command)
            note = (m.group(1).strip() if m else command)[:500] or command
            return pick("remember_preference", {"kind": "preference", "key": "sfx_note_" + str(len(note)) + "_" + note[:24], "value": note, "weight": 1.0}, "把用户音效偏好写入长期记忆")

        if any(k in low for k in ("当前引擎", "什么模型", "有哪些模型", "引擎状态", "模型状态", "inspect engine")):
            if "inspect_engine" in called:
                return final("已读取当前引擎状态。")
            return pick("inspect_engine", {}, "检查当前可用引擎")

        if any(k in low for k in ("保存工程", "save project", "存为工程", "保存版本")):
            if "save_project_version" in called:
                return final("当前音效工程版本已保存。")
            return pick("save_project_version", {"note": command[:200]}, "保存当前音效工程快照")

        m_restore = re.search(r"(?:恢复|回滚|restore|rollback).*?v(?:ersion)?\s*(\d+)", low)
        if m_restore:
            if self._seen(observations, "restore_project_version") is not None:
                return final("音效工程已恢复到指定版本并生成了新版本。")
            return pick("restore_project_version", {"version": int(m_restore.group(1))}, "恢复历史工程版本")

        if any(k in low for k in ("对比", "比较", "a/b", "哪个版本好")):
            if "compare_takes" in called:
                return final("已完成自动指标对比；听感仍需你试听决定。")
            return pick("compare_takes", {}, "对比最近两个音效 take")

        wants_search = any(k in low for k in ("历史", "找一下", "搜一下", "搜索", "检索", "以前", "之前", "search", "find", "library"))
        wants_mix = any(k in low for k in ("混音", "mix", "和伴奏", "配音伴奏", "合并伴奏"))
        wants_eval = any(k in low for k in ("验收", "检查", "评测", "削波", "响度", "静音", "evaluate", "check", "diagnose"))
        wants_gen_verb = any(k in low for k in ("生成", "来一段", "来点", "做一段", "做一个", "做个", "配一段", "创作", "配乐", "背景音乐", "bgm", "sound effect", "generate", "make a", "create a", "作曲"))
        sfx_non_gen = any(k in low for k in ("历史", "找一下", "搜一下", "搜索", "检索", "检查", "验收", "评测", "削波", "响度", "静音", "evaluate", "diagnose"))
        wants_gen = wants_gen_verb or (("音效" in low) and not sfx_non_gen and not wants_mix)

        if wants_search and not wants_gen and not wants_mix and not wants_eval:
            res = done_or_fail("search_sfx_library", "音效历史检索结果已列出。")
            if res:
                return res
            q = re.sub(r"^(帮我|请)?(在)?(音效)?(历史|库)(里|中)?(找一下|找|搜索|搜一下|检索)?[：:，,\s]*", "", command).strip()
            return pick("search_sfx_library", {"query": (q or command)[:120]}, "在音效历史中检索")

        if wants_mix:
            res = done_or_fail("mix_sfx", "混音已完成并通过验收，可直接试听。")
            if res:
                return res
            args = {}
            for key in ("recording_url", "backing_url"):
                if isinstance(context.get(key), str) and context.get(key):
                    args["source_url" if key == "recording_url" else "backing_url"] = context[key]
            return pick("mix_sfx", args, "把录音与伴奏混音")

        sfx_create_lead = bool(re.match(r"^(帮我|请|麻烦\s*)?\s*(生成|做|来一段|来点|做一个|做个|创作|配一段|合成|mix|混音)", low))
        if wants_eval and not sfx_create_lead and not wants_mix:
            res = done_or_fail("evaluate_sfx", "音效验收已完成，结果见验收卡片。")
            if res:
                return res
            args = {}
            if isinstance(context.get("active_sfx_url"), str) and context.get("active_sfx_url"):
                args["audio_url"] = context["active_sfx_url"]
            return pick("evaluate_sfx", args, "对最近音效结果做客观验收")

        if wants_gen:
            res = done_or_fail("generate_sfx", "音效/配乐已生成并通过客观验收，可直接试听。")
            if res:
                return res
            m_sec = re.search(r"(\d+(?:\.\d+)?)\s*(?:秒|s\b|sec)", low)
            duration = float(m_sec.group(1)) if m_sec else float((context.get("sfx") or {}).get("duration") or 8.0)
            track_type = "sfx"
            if any(k in low for k in ("配乐", "背景音乐", "bgm", "score", "music", "配一段")):
                track_type = "music"
            if any(k in low for k in ("纯器乐", "instrument", "乐器")):
                track_type = "instrument"
            m_quote = re.search(r"[“\"「『](.+?)[”\"」』]", command)
            m_colon = re.search(r"[:：]\s*(.+)", command)
            if m_quote:
                prompt = m_quote.group(1).strip()
            elif m_colon and len(m_colon.group(1).strip()) >= 2:
                prompt = m_colon.group(1).strip()
            else:
                prompt = re.sub(r"^(帮我|请)?(生成|做|来|创作|配)(一段|一个|一首|个|段)?\s*\d+(?:\.\d+)?\s*(?:秒|s|sec)?\s*(的)?", "", command, flags=re.I).strip() or command
            return pick("generate_sfx", {"prompt": prompt[:1200], "duration": max(1.0, min(380.0, duration)), "track_type": track_type}, "生成音效/配乐")

        return final(
            "我可以帮你生成音效或配乐、检索音效历史、把录音和伴奏混音、验收成品、对比 take 或管理记忆与工程版本。告诉我具体想做什么。",
            suggestions=["来一段 8 秒的雨夜窗檐音效", "生成一段 12 秒悬疑感配乐", "在历史里找一下雨声"],
        )


class AgentRuntime:
    def __init__(
        self,
        store: AgentStore,
        registry: Optional[ToolRegistry] = None,
        *,
        llm_call: Optional[Callable[..., Dict[str, Any]]] = None,
        max_steps: int = 8,
        max_tool_retries: int = 1,
        auto_snapshot: bool = True,
    ):
        self.store = store
        self.registry = registry or ToolRegistry()
        self.llm_call = llm_call
        self.rule_planner = RulePlanner()
        self.max_steps = max(1, min(int(max_steps or 8), 20))
        self.max_tool_retries = max(0, min(int(max_tool_retries or 0), 3))
        self.auto_snapshot = bool(auto_snapshot)
        self._active_lock = threading.RLock()
        self._threads: Dict[str, threading.Thread] = {}
        self._run_options: Dict[str, Dict[str, Any]] = {}

    # ------------------------------------------------------------------ public API
    def start_run(
        self,
        *,
        command: str,
        session_id: Optional[str] = None,
        context: Optional[Dict[str, Any]] = None,
        llm_config: Optional[Dict[str, Any]] = None,
        auto_approve: bool = True,
        title: str = "",
        backend: Any = None,
        max_steps: Optional[int] = None,
        planner_factory: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
        profile: Optional[str] = None,
    ) -> Dict[str, Any]:
        command = str(command or "").strip()
        if not command:
            raise ValueError("command is required")
        context = context if isinstance(context, dict) else {}
        profile_id = normalize_profile(profile)
        session = self.store.get_session(session_id) if session_id else None
        if session is None:
            session = self.store.create_session(
                title=title or command[:60],
                context={"draft": context.get("draft"), "active_song_id": context.get("active_song_id"), "profile": profile_id},
            )
        sid = session["id"]
        safe_context = _strip_secrets(context)
        voice_state = safe_context.get("voice_state") if isinstance(safe_context.get("voice_state"), dict) else {}
        active_project = safe_context.get("active_project") if isinstance(safe_context.get("active_project"), dict) else None
        state: Dict[str, Any] = {
            "command": command,
            "session_id": sid,
            "profile": profile_id,
            "context": safe_context,
            "draft": safe_context.get("draft") if isinstance(safe_context.get("draft"), dict) else {},
            "observations": [],
            "artifacts": [],
            "takes": safe_context.get("takes") if isinstance(safe_context.get("takes"), list) else [],
            # A take carried over from the board/previous run was already delivered; only takes
            # rendered inside this run must pass the verification postcondition.
            "last_generation": (
                {k: v for k, v in safe_context["last_generation"].items() if k != "requires_verification"}
                if isinstance(safe_context.get("last_generation"), dict)
                else None
            ),
            "last_verification": None,
            "step_count": 0,
            "max_steps": max(1, min(int(max_steps or self.max_steps), 20)),
            "final": None,
            "pending_tool": None,
        }
        if voice_state:
            state["voice_state"] = voice_state
            if isinstance(voice_state.get("quick_history"), list):
                state["quick_history"] = voice_state["quick_history"]
            if isinstance(voice_state.get("vc_history"), list):
                state["vc_history"] = voice_state["vc_history"]
            if active_project is None and isinstance(voice_state.get("project"), dict):
                active_project = voice_state["project"]
        if active_project is not None:
            state["active_project"] = active_project
        if isinstance(safe_context.get("project_id"), str) and safe_context["project_id"].strip():
            state["project_id"] = safe_context["project_id"].strip()
        elif active_project and active_project.get("id"):
            state["project_id"] = str(active_project["id"])
        run = self.store.create_run(sid, command, state, auto_approve=auto_approve)
        rid = run["id"]
        self.store.append_event(rid, "run.queued", {"command": command, "session_id": sid, "profile": profile_id})
        self._run_options[rid] = {"llm_config": llm_config, "backend": backend, "planner_factory": planner_factory}
        self._launch(rid)
        return self._public_run(self.store.get_run(rid) or run)

    def resume_run(
        self,
        run_id: str,
        *,
        approve: bool = False,
        llm_config: Optional[Dict[str, Any]] = None,
        backend: Any = None,
        planner_factory: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
    ) -> Optional[Dict[str, Any]]:
        run = self.store.get_run(run_id)
        if run is None:
            return None
        if run["status"] == "completed":
            return self._public_run(run)
        with self._active_lock:
            thread = self._threads.get(run_id)
        if thread is not None and thread.is_alive():
            # The worker sets waiting_approval just before exiting; let it unwind so a fast
            # approval click does not fail with a spurious "run is still active" 409.
            if run["status"] == "waiting_approval":
                thread.join(timeout=1.0)
                with self._active_lock:
                    thread = self._threads.get(run_id)
            if thread is not None and thread.is_alive():
                raise RuntimeError("run is still active")
        state = dict(run.get("state") or {})
        pending = state.get("pending_tool")
        if run["status"] == "waiting_approval" and pending:
            if not isinstance(pending, dict):
                return self._public_run(run)
            if approve:
                state.pop("pending_tool", None)
                state["_approved_pending"] = pending
                state["approved_at"] = time.time()
                self.store.update_run(run_id, status="queued", state=state, error="")
                self.store.append_event(run_id, "tool.approved", {"tool": pending.get("tool"), "arguments": pending.get("arguments") or {}})
            else:
                state.pop("pending_tool", None)
                self.store.update_run(run_id, status="cancelled", state=state, result={"message": "用户拒绝了该操作", "summary": "用户拒绝了该操作"}, finished_at=time.time())
                self.store.append_event(run_id, "run.cancelled", {"reason": "approval_rejected"})
                return self._public_run(self.store.get_run(run_id) or run)
        else:
            if run["status"] not in {"failed", "cancelled"}:
                return self._public_run(run)
            state["cancel_requested"] = False
            self.store.update_run(run_id, status="queued", state=state, error="", cancel_requested=False)
            self.store.append_event(run_id, "run.resumed", {"previous_status": run["status"]})
        prev = self._run_options.get(run_id) or {}
        self._run_options[run_id] = {
            "llm_config": llm_config if llm_config is not None else prev.get("llm_config"),
            "backend": backend if backend is not None else prev.get("backend"),
            "planner_factory": planner_factory if planner_factory is not None else prev.get("planner_factory"),
        }
        self._launch(run_id)
        return self._public_run(self.store.get_run(run_id) or run)

    def cancel_run(self, run_id: str) -> Optional[Dict[str, Any]]:
        run = self.store.get_run(run_id)
        if run is None:
            return None
        if run["status"] in TERMINAL_RUN_STATUSES:
            return self._public_run(run)
        self.store.request_cancel(run_id)
        with self._active_lock:
            thread = self._threads.get(run_id)
            alive = thread is not None and thread.is_alive()
        if run["status"] == "waiting_approval" or not alive:
            state = dict(run.get("state") or {})
            state.pop("pending_tool", None)
            self.store.update_run(run_id, status="cancelled", state=state, result={"message": "任务已取消", "summary": "任务已取消"}, finished_at=time.time())
            self.store.append_event(run_id, "run.cancelled", {"reason": "user_cancelled"})
        else:
            self.store.append_event(run_id, "run.cancel_requested", {})
        return self._public_run(self.store.get_run(run_id) or run)

    def recover_stale_runs(self, reason: str = "interrupted_by_restart") -> int:
        """Fail runs left in running/queued by a previous server process so the UI never waits forever."""
        recovered = 0
        # list_active_runs returns the full checkpointed state (list_runs omits state_json
        # and is LIMIT-ed), so interrupted runs keep command/profile/draft/observations/takes
        # and can be resumed via /resume instead of restarting from an empty state.
        for run in self.store.list_active_runs(["running", "queued"]):
            with self._active_lock:
                thread = self._threads.get(run["id"])
            if thread is not None and thread.is_alive():
                continue
            state = dict(run.get("state") or {})
            state.pop("_approved_pending", None)
            self.store.update_run(
                run["id"],
                status="failed",
                state=state,
                error=reason,
                finished_at=time.time(),
                cancel_requested=False,
            )
            self.store.append_event(run["id"], "run.failed", {"error": reason})
            recovered += 1
        return recovered

    def wait(self, run_id: str, timeout: float = 10.0) -> Optional[Dict[str, Any]]:
        deadline = time.monotonic() + max(0.0, timeout)
        while time.monotonic() < deadline:
            with self._active_lock:
                thread = self._threads.get(run_id)
            if thread is None or not thread.is_alive():
                break
            time.sleep(0.02)
        run = self.store.get_run(run_id)
        return self._public_run(run) if run else None

    def run_sync(self, *, backend: Any = None, planner_factory: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None, timeout: float = 10.0, **kwargs: Any) -> Dict[str, Any]:
        run = self.start_run(backend=backend, planner_factory=planner_factory, **kwargs)
        rid = run["id"]
        return self.wait(rid, timeout=timeout) or run

    # ------------------------------------------------------------------ internals
    def _launch(self, run_id: str) -> None:
        with self._active_lock:
            existing = self._threads.get(run_id)
            if existing is not None and existing.is_alive():
                return
            thread = threading.Thread(target=self._execute_run, args=(run_id,), daemon=True, name=f"sonora-agent-{run_id[-8:]}")
            self._threads[run_id] = thread
            thread.start()

    def _public_run(self, run: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        if run is None:
            return {}
        out = dict(run)
        out["events_url"] = f"/api/agent/runs/{run['id']}/events"
        out["stream_url"] = f"/api/agent/runs/{run['id']}/stream"
        return out

    def _emit(self, run_id: str, event_type: str, payload: Optional[Dict[str, Any]] = None) -> None:
        self.store.append_event(run_id, event_type, payload or {})

    def _execute_run(self, run_id: str) -> None:
        try:
            self._execute_run_inner(run_id)
        except Exception as exc:  # last-resort boundary: never leave a run stuck in running
            logging.getLogger(__name__).exception("Agent run %s terminated unexpectedly", run_id)
            try:
                run = self.store.get_run(run_id)
                if run is not None and run["status"] not in TERMINAL_RUN_STATUSES:
                    detail = getattr(exc, "detail", None)
                    err_msg = (
                        detail.strip()
                        if isinstance(detail, str) and detail.strip()
                        else str(exc).strip()
                        if isinstance(exc, (ValueError, RuntimeError, TimeoutError)) and str(exc).strip()
                        else "任务执行遇到意外错误，请稍后重试。"
                    )
                    self.store.update_run(run_id, status="failed", error=err_msg, finished_at=time.time())
                    self._emit(run_id, "run.failed", {"error": err_msg})
            except Exception:
                pass
        finally:
            with self._active_lock:
                self._threads.pop(run_id, None)

    def _execute_run_inner(self, run_id: str) -> None:
        run = self.store.get_run(run_id)
        if run is None:
            return
        opts = self._run_options.get(run_id) or {}
        backend = opts.get("backend")
        llm_config = opts.get("llm_config")
        planner_factory = opts.get("planner_factory")
        state = dict(run.get("state") or {})
        if run["cancel_requested"] or state.get("cancel_requested"):
            self._finish_cancelled(run_id, state, "cancelled_before_start")
            return
        self.store.update_run(run_id, status="running", error="")
        self._emit(run_id, "run.started", {"command": run["command"], "profile": normalize_profile(state.get("profile")), "resumed": bool(state.get("observations"))})

        while True:
            run = self.store.get_run(run_id)
            if run is None:
                return
            state = dict(run.get("state") or {})
            if run.get("cancel_requested") or state.get("cancel_requested") or self.store.is_cancel_requested(run_id):
                self._finish_cancelled(run_id, state, "user_cancelled")
                return

            max_steps = int(state.get("max_steps") or self.max_steps)
            step = int(state.get("step_count") or 0)

            approved_pending = state.pop("_approved_pending", None)
            if isinstance(approved_pending, dict):
                tool_name = str(approved_pending.get("tool") or "")
                args = approved_pending.get("arguments") if isinstance(approved_pending.get("arguments"), dict) else {}
                if not tool_name:
                    state["step_count"] = step + 1
                    self.store.update_run(run_id, state=state)
                    continue
                decision = {"thought": "执行已批准的工具", "tool": tool_name, "arguments": args, "_approved": True}
            else:
                if step >= max_steps:
                    self._finish_completed(
                        run_id,
                        state,
                        {
                            "message": "已达到最大执行步数，先交付当前进度。",
                            "summary": "达到最大步数，交付当前进度",
                            "suggestions": ["可以继续回复“继续”或进一步指定下一步"],
                        },
                        reason="max_steps",
                    )
                    return
                decision = self._decide(state, registry=self.registry, backend=backend, llm_config=llm_config, planner_factory=planner_factory, run_id=run_id)

            final = decision.get("final") if isinstance(decision, dict) else None
            if isinstance(final, dict) and final:
                # Postcondition: a fresh generation without matching verification must be evaluated first.
                if step < max_steps and self._needs_verification(state):
                    verify_name = verification_tool(state.get("profile"))
                    self._emit(run_id, "plan.postcondition", {"reason": "fresh_generation_requires_verification", "tool": verify_name, "profile": normalize_profile(state.get("profile"))})
                    gen = state.get("last_generation") if isinstance(state.get("last_generation"), dict) else {}
                    gen_url = str(gen.get("audio_url") or gen.get("url") or "")
                    verify_spec = self.registry.get(verify_name)
                    verify_props = ((verify_spec.parameters or {}).get("properties") or {}) if verify_spec else {}
                    # Pin the verifier to the fresh take so it never evaluates an unrelated board song.
                    verify_args = {"audio_url": gen_url} if gen_url and "audio_url" in verify_props else {}
                    decision = {"thought": "生成后必须先做客观验收", "tool": verify_name, "arguments": verify_args}
                    final = None
                else:
                    self._finish_completed(run_id, state, final)
                    return

            tool_name = str((decision or {}).get("tool") or "").strip()
            args = (decision or {}).get("arguments")
            thought = _clip((decision or {}).get("thought") or "", 800)
            if not tool_name:
                self._finish_failed(run_id, state, "规划器没有返回工具或最终回复")
                return
            try:
                # Internal custom planners (tests/advanced callers) may register private tools;
                # LLM and rule decisions remain constrained by the board profile allowlist.
                allowed = None if callable(planner_factory) else allowed_tools(state.get("profile"))
                spec = self.registry.validate_arguments(tool_name, args, allowed=allowed)
                args = args if isinstance(args, dict) else {}
            except ToolError as exc:
                obs = {"step": step + 1, "tool": tool_name, "ok": False, "summary": exc.message, "code": exc.code, "arguments": args if isinstance(args, dict) else {}}
                state.setdefault("observations", []).append(obs)
                state["step_count"] = step + 1
                self.store.update_run(run_id, state=state)
                self._emit(run_id, "plan.invalid_tool", {"step": step + 1, "tool": tool_name, "error": exc.message, "code": exc.code})
                # Give planner one chance to recover; rule planner will produce final next turn.
                continue

            approved = bool((decision or {}).get("_approved"))
            must_confirm = spec.requires_approval and (
                spec.side_effect == "destructive" or not run.get("auto_approve")
            )
            if must_confirm and not approved:
                pending = {"tool": tool_name, "arguments": args, "step": step + 1, "summary": spec.description}
                state["pending_tool"] = pending
                self.store.update_run(run_id, status="waiting_approval", state=state)
                self._emit(run_id, "plan.decision", {"step": step + 1, "thought": thought, "tool": tool_name, "arguments": args, "requires_approval": True})
                self._emit(run_id, "tool.approval_required", pending)
                return

            self._emit(run_id, "plan.decision", {"step": step + 1, "thought": thought, "tool": tool_name, "arguments": args})
            result, attempts, duration_ms = self._invoke_tool(
                run_id=run_id, step=step + 1, tool_name=tool_name, args=args, state=state,
                backend=backend, llm_config=llm_config, session_id=run["session_id"],
            )
            if self.store.is_cancel_requested(run_id):
                self._finish_cancelled(run_id, state, "user_cancelled_during_tool")
                return

            if result.get("ok"):
                patch = result.get("state_patch") if isinstance(result.get("state_patch"), dict) else {}
                for k, v in patch.items():
                    state[k] = v
                gen = patch.get("last_generation")
                if isinstance(gen, dict):
                    # Fresh synthesis/render takes need objective verification; library
                    # operations (save/pick/clone/delete) opt out with requires_verification=False.
                    marked = dict(gen)
                    marked["requires_verification"] = bool(
                        gen.get("requires_verification", True) and (gen.get("audio_url") or gen.get("url"))
                    )
                    state["last_generation"] = marked
            artifacts = result.get("artifacts") if isinstance(result.get("artifacts"), list) else []
            if artifacts:
                existing = list(state.get("artifacts") or [])
                existing.extend(artifacts)
                state["artifacts"] = existing[-40:]
            obs = {
                "step": step + 1,
                "tool": tool_name,
                "arguments": args,
                "ok": bool(result.get("ok")),
                "summary": _clip(result.get("summary"), 600),
                "code": result.get("code") or "",
            }
            if isinstance(result.get("verification"), dict):
                obs["verification"] = _compact_observation(tool_name, result).get("verification")
            state.setdefault("observations", []).append(obs)
            state["step_count"] = step + 1
            if isinstance(result.get("verification"), dict):
                state["last_verification"] = result["verification"]
            self.store.update_run(run_id, state=state)
            self._emit(
                run_id,
                "tool.completed",
                {
                    "step": step + 1,
                    "tool": tool_name,
                    "ok": bool(result.get("ok")),
                    "summary": _clip(result.get("summary"), 800),
                    "code": result.get("code") or "",
                    "data": _clip_payload(result.get("data")),
                    "artifacts": artifacts,
                    "verification": result.get("verification"),
                    "suggestions": result.get("suggestions") or [],
                    "attempts": attempts,
                    "duration_ms": duration_ms,
                },
            )

    def _needs_verification(self, state: Dict[str, Any]) -> bool:
        gen = state.get("last_generation")
        if not isinstance(gen, dict) or not (gen.get("audio_url") or gen.get("url")):
            return False
        if gen.get("requires_verification") is not True:
            return False
        ver = state.get("last_verification")
        if not isinstance(ver, dict):
            return True
        return str(ver.get("audio_url") or "") != str(gen.get("audio_url") or gen.get("url") or "")

    def _decide(
        self,
        state: Dict[str, Any],
        *,
        registry: ToolRegistry,
        backend: Any,
        llm_config: Optional[Dict[str, Any]],
        planner_factory: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]],
        run_id: str,
    ) -> Dict[str, Any]:
        if callable(planner_factory):
            try:
                decision = planner_factory(copy.deepcopy(state))
                if isinstance(decision, dict) and (decision.get("tool") or decision.get("final")):
                    return decision
                self._emit(run_id, "planner.fallback", {"reason": "custom_planner_empty"})
            except Exception as exc:
                logging.getLogger(__name__).warning("Custom planner failed for run %s: %s", run_id, exc)
                self._emit(run_id, "planner.fallback", {"reason": "custom_planner_error"})
        if self.llm_call is not None and isinstance(llm_config, dict) and llm_config:
            try:
                decision = self._llm_decide(state, registry, llm_config, backend=backend)
                if isinstance(decision, dict) and (decision.get("tool") or decision.get("final")):
                    return decision
                self._emit(run_id, "planner.fallback", {"reason": "llm_empty_decision"})
            except Exception as exc:
                detail = getattr(exc, "detail", None)
                err_text = (
                    detail.strip()
                    if isinstance(detail, str) and detail.strip()
                    else f"{type(exc).__name__}: {str(exc).strip()}"
                    if str(exc).strip()
                    else type(exc).__name__
                )
                reason_msg = _clip(err_text, 240)
                logging.getLogger(__name__).warning(
                    "LLM planner failed for run %s (falling back to RulePlanner): %s",
                    run_id,
                    reason_msg,
                )
                self._emit(run_id, "planner.fallback", {"reason": reason_msg})
        return self.rule_planner.decide(state, registry)

    @staticmethod
    def _compact_tool_line(spec: Dict[str, Any]) -> str:
        """Format one tool schema concisely so 20+ tools fit comfortably inside an 8K context."""
        params = spec.get("parameters") if isinstance(spec.get("parameters"), dict) else {}
        props = params.get("properties") if isinstance(params.get("properties"), dict) else {}
        req = set(params.get("required") or []) if isinstance(params.get("required"), list) else set()
        short_type = {
            "string": "str",
            "integer": "int",
            "number": "num",
            "boolean": "bool",
            "array": "list",
            "object": "obj",
        }
        parts: List[str] = []
        for pname, pspec in props.items():
            star = "*" if pname in req else ""
            if isinstance(pspec, dict):
                enum_vals = pspec.get("enum")
                if isinstance(enum_vals, list) and enum_vals:
                    t = "|".join(str(x) for x in enum_vals[:6])
                else:
                    raw_t = pspec.get("type")
                    if isinstance(raw_t, list):
                        t = "/".join(short_type.get(str(x), str(x)) for x in raw_t)
                    elif raw_t:
                        t = short_type.get(str(raw_t), str(raw_t))
                    else:
                        t = "any"
            else:
                t = "any"
            parts.append(f"{pname}{star}:{t}")
        flags = spec["side_effect"] + (",approval" if spec.get("requires_approval") else "")
        desc = _clip(spec.get("description") or "", 90)
        arg_str = ", ".join(parts) if parts else "none"
        return f"- {spec['name']} [{flags}]: {desc} ({arg_str})"

    @staticmethod
    def _budget_planner_payload(payload: Dict[str, Any], max_chars: int) -> str:
        """Shrink structured dict fields BEFORE json.dumps so output is always valid JSON <= max_chars."""
        def _dump(obj: Dict[str, Any]) -> str:
            return json.dumps(obj, ensure_ascii=False, default=str)

        data = dict(payload)
        raw = _dump(data)
        if len(raw) <= max_chars:
            return raw

        # Stage 1: trim bulky board_context arrays & summarize voices.
        bctx = data.get("board_context")
        if isinstance(bctx, dict):
            trimmed_bctx = {
                k: v
                for k, v in bctx.items()
                if k not in {"quick_history", "vc_history", "sfx_history", "active_project", "voice_state"}
            }
            if isinstance(trimmed_bctx.get("voices"), list):
                trimmed_bctx["voices"] = [
                    {
                        "id": v.get("id") or v.get("voice_id") or "",
                        "name": _clip(v.get("name") or v.get("display_name") or "", 40),
                        "source": v.get("source") or "",
                        "lang": v.get("lang") or v.get("language") or "",
                    }
                    for v in trimmed_bctx["voices"][:12]
                    if isinstance(v, dict)
                ]
            data["board_context"] = trimmed_bctx
        raw = _dump(data)
        if len(raw) <= max_chars:
            return raw

        # Stage 2: tighten secondary lists & text previews.
        if isinstance(data.get("songs"), list) and len(data["songs"]) > 8:
            data["songs"] = data["songs"][:8]
        if isinstance(data.get("artifacts"), list) and len(data["artifacts"]) > 6:
            data["artifacts"] = data["artifacts"][-6:]
        if isinstance(data.get("observations"), list) and len(data["observations"]) > 5:
            data["observations"] = data["observations"][-5:]
        if isinstance(data.get("memory"), str) and len(data["memory"]) > 800:
            data["memory"] = _clip(data["memory"], 800)
        if isinstance(data.get("draft_lyrics"), str) and len(data["draft_lyrics"]) > 800:
            data["draft_lyrics"] = _clip(data["draft_lyrics"], 800)
        if isinstance(data.get("active_song"), dict):
            act = dict(data["active_song"])
            if isinstance(act.get("lyrics"), str) and len(act["lyrics"]) > 1200:
                act["lyrics"] = _clip(act["lyrics"], 1200)
            data["active_song"] = act
        raw = _dump(data)
        if len(raw) <= max_chars:
            return raw

        # Stage 3: keep only essential scalar board_context pointers and compact engines.
        bctx = data.get("board_context")
        if isinstance(bctx, dict):
            keep_keys = (
                "source_audio_url",
                "vc_source_url",
                "active_voice_url",
                "active_audio_url",
                "voice_id",
                "selected_voice_id",
                "target_voice_id",
                "voice_audio_url",
                "cover_mode",
                "voice_model",
                "model_id",
                "language",
                "script_text",
                "voice_attachment",
            )
            slim: Dict[str, Any] = {}
            for k in keep_keys:
                if k in bctx and bctx[k] not in (None, "", []):
                    val = bctx[k]
                    slim[k] = _clip(val, 240) if isinstance(val, str) else _clip_payload(val)
            data["board_context"] = slim
        if isinstance(data.get("engines"), dict) and data["engines"].get("summary"):
            data["engines"] = {"summary": _clip(data["engines"]["summary"], 240)}
        data["last_verification"] = (
            {
                "passed": data["last_verification"].get("passed"),
                "score": data["last_verification"].get("score"),
                "issues": (data["last_verification"].get("issues") or [])[:3],
            }
            if isinstance(data.get("last_verification"), dict)
            else None
        )
        raw = _dump(data)
        if len(raw) <= max_chars:
            return raw

        # Stage 4: aggressive compaction preserving command + recent observations + active target.
        data["songs"] = (data.get("songs") or [])[:4] if isinstance(data.get("songs"), list) else []
        data["artifacts"] = []
        data["memory"] = _clip(data.get("memory") or "", 300)
        data["draft_lyrics"] = _clip(data.get("draft_lyrics") or "", 400)
        if isinstance(data.get("active_song"), dict):
            act = dict(data["active_song"])
            act["lyrics"] = _clip(act.get("lyrics") or "", 500)
            data["active_song"] = act
        if isinstance(data.get("observations"), list):
            data["observations"] = [
                {
                    "step": o.get("step"),
                    "tool": o.get("tool"),
                    "ok": o.get("ok"),
                    "summary": _clip(o.get("summary") or "", 160),
                }
                for o in data["observations"][-3:]
                if isinstance(o, dict)
            ]
        raw = _dump(data)
        if len(raw) <= max_chars:
            return raw

        # Stage 5: drop remaining optional sections so JSON always stays valid within budget.
        for drop_key in ("songs", "engines", "memory", "draft_lyrics", "last_verification"):
            data.pop(drop_key, None)
            raw = _dump(data)
            if len(raw) <= max_chars:
                return raw
        if isinstance(data.get("board_context"), dict):
            data["board_context"] = {}
            raw = _dump(data)
            if len(raw) <= max_chars:
                return raw
        if isinstance(data.get("active_song"), dict):
            data["active_song"] = {"id": data["active_song"].get("id"), "title": _clip(data["active_song"].get("title") or "", 80)}
            raw = _dump(data)
            if len(raw) <= max_chars:
                return raw
        if isinstance(data.get("command"), str) and len(data["command"]) > 1000:
            data["command"] = _clip(data["command"], max(200, max_chars - 600))
        return _dump(data)

    def _llm_decide(self, state: Dict[str, Any], registry: ToolRegistry, llm_config: Dict[str, Any], *, backend: Any = None) -> Dict[str, Any]:
        profile_id = normalize_profile(state.get("profile"))
        profile_cfg = get_profile(profile_id)
        verify_name = verification_tool(profile_id)
        tools = registry.public_specs(allowed=allowed_tools(profile_id))
        tool_lines = [self._compact_tool_line(spec) for spec in tools]
        memories = self.store.list_memory(limit=12)
        mem_text = "\n".join(
            f"- ({m['kind']}) {m['key']}: {_clip(json.dumps(m['value'], ensure_ascii=False), 240)}"
            for m in memories
        ) or "（暂无）"
        system_prompt = (
            f"{profile_cfg.get('system_prompt') or '你是 Sonora 的专属制作人 Agent。'}\n"
            "你每次只决定下一步：调用一个工具，或给出最终交付。\n"
            "规则：\n"
            "1. 严格输出 JSON：{\"thought\":\"简短理由\",\"tool\":\"工具名或null\",\"arguments\":{...},\"final\":null或{\"message\":\"给用户的交付说明\",\"summary\":\"一句话摘要\",\"suggestions\":[\"...\"]}}。\n"
            "2. tool 与 final 二选一；不要编造工具不存在的参数，不要声称未调用工具就已完成。\n"
            f"3. 新的生成结果必须先调用 {verify_name} 做客观验收，再交付；验收未通过要如实说明并给出修复选项。\n"
            "4. 昂贵操作会由用户在卡片中确认；你只需提出正确工具与参数。\n"
            "5. 尊重用户长期偏好记忆；用户明确要求“记住/别用/喜欢”时调用 remember_preference。\n"
            "6. 如果信息不足（例如改词缺少时间区间、目标歌曲不明确、缺音色或音频），直接 final 提问，不要猜测。\n"
            "7. 能力状态以 inspect_engine 或上下文为准，不虚构已安装引擎。\n"
            f"8. 只能使用下列属于「{profile_cfg.get('label')}」板块的工具。\n"
            "9. 当用户对当前歌曲/歌词/配音台词提出纯文字需求（如翻译外语歌词、点评押韵与曲式、润色或改写某句、回答音乐问题），无需强行找工具，直接用 final 输出清晰完整的答案；如果用户还希望把翻译或改写后的歌词做成新歌或翻唱，再继续调用对应工具。\n"
            "可用工具：\n" + "\n".join(tool_lines)
        )
        context = state.get("context") if isinstance(state.get("context"), dict) else {}
        songs = context.get("songs") if isinstance(context.get("songs"), list) else []
        song_brief = [
            {
                "id": s.get("id") or s.get("song_id") or "",
                "title": s.get("title") or "",
                "duration": s.get("duration") or s.get("duration_sec") or 0,
                "model_id": s.get("model_id") or "",
            }
            for s in songs[:20]
            if isinstance(s, dict)
        ]
        active_song_id = str(context.get("active_song_id") or "")
        active_song = None
        if active_song_id:
            for s in songs:
                if isinstance(s, dict) and str(s.get("id") or s.get("song_id") or "") == active_song_id:
                    active_song = {
                        "id": active_song_id,
                        "title": s.get("title") or "",
                        "duration": s.get("duration") or s.get("duration_sec") or 0,
                        "instrumental": bool(s.get("instrumental")),
                        "model_id": s.get("model_id") or "",
                        "style_prompt": _clip(s.get("style_prompt") or "", 400),
                        "lyrics": _clip(s.get("lyrics") or "", 3000),
                    }
                    break
        observations = state.get("observations") or []
        obs_brief = observations[-8:]
        draft = state.get("draft") if isinstance(state.get("draft"), dict) else {}
        board_ctx = _clip_payload({k: v for k, v in context.items() if k not in {"draft", "songs", "engines"}})
        provider = str((llm_config or {}).get("provider") or "").strip().lower()
        # Local llama-server runs with -c 8192 (with 768 output tokens reserved for planner);
        # budget structured dict fields before json.dumps and NEVER slice raw JSON text.
        user_budget = 6500 if provider in {"local_llm", ""} else 16000
        user_payload = {
            "profile": profile_id,
            "command": state.get("command") or "",
            "step": state.get("step_count", 0),
            "max_steps": state.get("max_steps", self.max_steps),
            "active_song_id": active_song_id,
            "active_song": active_song,
            "draft": _draft_summary(draft),
            "draft_lyrics": _clip(_draft_lyrics(draft), 1500),
            "last_generation": state.get("last_generation"),
            "last_verification": _clip_payload(state.get("last_verification")),
            "observations": obs_brief,
            "memory": mem_text,
            "artifacts": state.get("artifacts") or [],
            "songs": song_brief,
            "engines": _clip_payload(context.get("engines")),
            "board_context": board_ctx,
        }
        user_prompt = self._budget_planner_payload(user_payload, user_budget)
        schema = {
            "type": "object",
            "properties": {
                "thought": {"type": "string"},
                "tool": {"type": ["string", "null"]},
                "arguments": {"type": "object"},
                "final": {"type": ["object", "null"]},
            },
            "required": ["thought", "tool", "arguments", "final"],
        }
        call_kwargs: Dict[str, Any] = {"llm_config": llm_config, "json_schema": schema}
        try:
            import inspect as _inspect

            sig = _inspect.signature(self.llm_call)
            if "max_tokens" in sig.parameters or any(
                p.kind == _inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
            ):
                call_kwargs["max_tokens"] = 768
        except (TypeError, ValueError):
            pass
        raw = self.llm_call(user_prompt, system_prompt, **call_kwargs)
        if not isinstance(raw, dict):
            raise ValueError("LLM planner did not return a JSON object")
        decision = {
            "thought": _clip(raw.get("thought") or "", 800),
            "tool": raw.get("tool"),
            "arguments": raw.get("arguments") if isinstance(raw.get("arguments"), dict) else {},
            "final": raw.get("final") if isinstance(raw.get("final"), dict) else None,
        }
        if decision["final"] is not None:
            decision["final"]["message"] = str(decision["final"].get("message") or decision["final"].get("summary") or "任务完成")
            decision["final"]["summary"] = str(decision["final"].get("summary") or decision["final"]["message"])
            if not isinstance(decision["final"].get("suggestions"), list):
                decision["final"]["suggestions"] = []
        if decision["tool"] is not None and not isinstance(decision["tool"], str):
            decision["tool"] = str(decision["tool"])
        return decision

    def _invoke_tool(
        self,
        *,
        run_id: str,
        step: int,
        tool_name: str,
        args: Dict[str, Any],
        state: Dict[str, Any],
        backend: Any,
        llm_config: Optional[Dict[str, Any]],
        session_id: str,
    ) -> tuple[Dict[str, Any], int, int]:
        spec = self.registry.get(tool_name)
        attempts_allowed = 1 + (self.max_tool_retries if (spec and spec.retryable) else 0)
        ctx = ToolContext(
            store=self.store,
            backend=backend,
            context=state.get("context") if isinstance(state.get("context"), dict) else {},
            state=state,
            run_id=run_id,
            session_id=session_id,
            llm_config=llm_config,
            cancel_check=lambda: self.store.is_cancel_requested(run_id),
            emit=lambda t, p: self._emit(run_id, t, p),
        )
        started = time.monotonic()
        last_result: Dict[str, Any] = {"ok": False, "summary": "未执行", "code": "not_run"}
        attempts = 0
        for attempt in range(1, attempts_allowed + 1):
            attempts = attempt
            if self.store.is_cancel_requested(run_id):
                return {"ok": False, "summary": "任务已取消", "code": "cancelled"}, attempts, int((time.monotonic() - started) * 1000)
            self._emit(run_id, "tool.started", {"step": step, "tool": tool_name, "arguments": _clip_payload(args), "attempt": attempt})
            t0 = time.monotonic()
            result = self.registry.execute(tool_name, args, ctx)
            duration_ms = int((time.monotonic() - t0) * 1000)
            ok = bool(result.get("ok"))
            self.store.record_tool_call(
                run_id, step, tool_name, args, _trace_result(result),
                ok=ok, error=str(result.get("summary") or "") if not ok else "",
                duration_ms=duration_ms, attempt=attempt,
            )
            last_result = result
            if ok:
                break
            retryable = bool(result.get("retryable")) and spec is not None and spec.retryable
            if not retryable or attempt >= attempts_allowed:
                break
            self._emit(run_id, "tool.retry", {"step": step, "tool": tool_name, "attempt": attempt, "error": result.get("summary") or result.get("code") or ""})
            # short cancellable backoff
            for _ in range(5):
                if self.store.is_cancel_requested(run_id):
                    break
                time.sleep(0.02)
        total_ms = int((time.monotonic() - started) * 1000)
        return last_result, attempts, total_ms

    def _finish_completed(self, run_id: str, state: Dict[str, Any], final: Dict[str, Any], *, reason: str = "final") -> None:
        final = dict(final) if isinstance(final, dict) else {"message": str(final or "任务完成")}
        message = str(final.get("message") or final.get("summary") or "任务完成")
        final["message"] = message
        final["summary"] = str(final.get("summary") or message)
        if not isinstance(final.get("suggestions"), list):
            final["suggestions"] = []
        restored_this_run = isinstance(state.get("restored"), dict)
        if self.auto_snapshot and not restored_this_run and (state.get("project_id") or state.get("draft") or state.get("last_generation") or state.get("takes")):
            try:
                project_id = state.get("project_id") if isinstance(state.get("project_id"), str) else None
                draft = state.get("draft") if isinstance(state.get("draft"), dict) else {}
                snap_state = {
                    "draft": draft,
                    "last_generation": state.get("last_generation"),
                    "last_verification": state.get("last_verification"),
                    "takes": state.get("takes") or [],
                    "lyrics": _draft_lyrics(draft),
                    "voice_state": state.get("voice_state") if isinstance(state.get("voice_state"), dict) else {},
                }
                last_gen = state.get("last_generation") if isinstance(state.get("last_generation"), dict) else {}
                saved = self.store.save_project_version(
                    project_id,
                    name=str(draft.get("title") or last_gen.get("prompt") or last_gen.get("text") or "")[:80],
                    state=snap_state,
                    provenance={"run_id": run_id, "session_id": state.get("session_id") or "", "profile": normalize_profile(state.get("profile")), "command": state.get("command") or "", "reason": reason},
                )
                state["project_id"] = saved["id"]
                state["project_version"] = saved["version"]
                final.setdefault("project_id", saved["id"])
                final.setdefault("project_version", saved["version"])
            except Exception as exc:
                self._emit(run_id, "project.snapshot_failed", {"error": str(exc)})
        result = {
            "message": message,
            "summary": final["summary"],
            "suggestions": final.get("suggestions") or [],
            "status": "completed",
            "reason": reason,
            "session_id": state.get("session_id") or "",
            "run_id": run_id,
            "profile": normalize_profile(state.get("profile")),
            "step_count": state.get("step_count", 0),
            "artifacts": state.get("artifacts") or [],
            "draft": state.get("draft") if isinstance(state.get("draft"), dict) else {},
            "last_generation": state.get("last_generation"),
            "last_verification": state.get("last_verification"),
            "takes": state.get("takes") or [],
            "project_id": state.get("project_id"),
            "project_version": state.get("project_version"),
            "restored": state.get("restored") if isinstance(state.get("restored"), dict) else None,
            "voice_state": state.get("voice_state") if isinstance(state.get("voice_state"), dict) else None,
            "extra": {k: v for k, v in final.items() if k not in {"message", "summary", "suggestions", "project_id", "project_version"}},
        }
        state["final"] = result
        state.pop("pending_tool", None)
        self.store.update_run(run_id, status="completed", state=state, result=result, error="", finished_at=time.time(), cancel_requested=False)
        if state.get("session_id"):
            try:
                self.store.update_session(
                    str(state["session_id"]),
                    context={"last_run_id": run_id, "last_summary": result["summary"], "draft": state.get("draft")},
                )
            except Exception:
                pass
        self._emit(run_id, "run.completed", {"result": result})
        self._run_options.pop(run_id, None)

    def _finish_failed(self, run_id: str, state: Dict[str, Any], error: str) -> None:
        result = {"message": f"任务失败：{error}", "summary": f"任务失败：{error}", "suggestions": [], "status": "failed", "run_id": run_id, "step_count": state.get("step_count", 0)}
        state["final"] = result
        self.store.update_run(run_id, status="failed", state=state, result=result, error=str(error)[:2000], finished_at=time.time())
        self._emit(run_id, "run.failed", {"error": str(error)})
        self._run_options.pop(run_id, None)

    def _finish_cancelled(self, run_id: str, state: Dict[str, Any], reason: str) -> None:
        result = {"message": "任务已取消", "summary": "任务已取消", "suggestions": [], "status": "cancelled", "reason": reason, "run_id": run_id}
        state["final"] = result
        state.pop("pending_tool", None)
        self.store.update_run(run_id, status="cancelled", state=state, result=result, error="", finished_at=time.time())
        self._emit(run_id, "run.cancelled", {"reason": reason})
        self._run_options.pop(run_id, None)


def _target_song(state: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    context = state.get("context") if isinstance(state.get("context"), dict) else {}
    songs = context.get("songs") if isinstance(context.get("songs"), list) else []
    command = str(state.get("command") or "").lower()
    for song in songs:
        if not isinstance(song, dict):
            continue
        title = str(song.get("title") or "").strip().lower()
        if title and len(title) >= 2 and title in command:
            return song
    active = str(context.get("active_song_id") or "")
    if active:
        for song in songs:
            if isinstance(song, dict) and str(song.get("id") or song.get("song_id") or "") == active:
                return song
    return songs[0] if songs and isinstance(songs[0], dict) else None


def _songs(state: Dict[str, Any]) -> List[Dict[str, Any]]:
    context = state.get("context") if isinstance(state.get("context"), dict) else {}
    songs = context.get("songs") if isinstance(context.get("songs"), list) else []
    return [s for s in songs if isinstance(s, dict)]


def _find_fix_timing(state: Dict[str, Any], command: str) -> Optional[tuple[float, float]]:
    m = re.search(r"(\d+(?:\.\d+)?)\s*(?:s|秒)?\s*[-~到至]\s*(\d+(?:\.\d+)?)", command.lower())
    if m:
        a, b = float(m.group(1)), float(m.group(2))
        if 0 <= a < b:
            return a, b
    ver = state.get("last_verification") if isinstance(state.get("last_verification"), dict) else {}
    alignment = ver.get("alignment") if isinstance(ver.get("alignment"), dict) else {}
    timings = alignment.get("timings") if isinstance(alignment.get("timings"), list) else []
    m_line = re.search(r"第\s*(\d+)\s*句", command)
    if m_line:
        idx = int(m_line.group(1)) - 1
        if 0 <= idx < len(timings):
            t = timings[idx]
            if isinstance(t, dict) and isinstance(t.get("start"), (int, float)) and isinstance(t.get("end"), (int, float)):
                return float(t["start"]), float(t["end"])
    for t in timings:
        if isinstance(t, dict) and t.get("matched") is False and isinstance(t.get("start"), (int, float)) and isinstance(t.get("end"), (int, float)):
            return float(t["start"]), float(t["end"])
    return None


def _revoice_style_prompt(command: str) -> str:
    low = command.lower()
    mapping = [
        (("钢琴", "piano"), "solo grand piano, expressive acoustic piano arrangement, warm concert hall reverb, instrumental, no vocals"),
        (("小提琴", "violin"), "solo violin with soft acoustic strings, lyrical melody, warm chamber reverb, instrumental, no vocals"),
        (("大提琴", "cello"), "solo cello, deep expressive legato tone, gentle piano accompaniment, warm acoustic studio, instrumental, no vocals"),
        (("古筝", "竹笛", "笛子", "国风", "guzheng", "flute"), "traditional Chinese guzheng and bamboo flute, serene pentatonic melody, airy acoustic texture, instrumental, no vocals"),
        (("爵士", "jazz", "三重奏"), "intimate acoustic jazz trio, warm grand piano, upright bass, brushed drums, relaxed swing, instrumental, no vocals"),
        (("8-bit", "8bit", "像素", "红白机", "芯片音乐", "chiptune"), "retro 8-bit chiptune synthesizer, crisp square wave melody, nostalgic arcade arrangement, instrumental, no vocals"),
    ]
    for keys, prompt in mapping:
        if any(k in low for k in keys):
            return prompt
    return "instrumental arrangement, " + command[:300]


def _clip_payload(value: Any, depth: int = 0) -> Any:
    if depth > 6:
        return "[truncated]"
    if isinstance(value, dict):
        out = {}
        for k, v in list(value.items())[:40]:
            if str(k).lower() in _SECRET_KEYS:
                continue
            if isinstance(v, str) and len(v) > 6000:
                out[k] = v[:6000] + "…"
            else:
                out[k] = _clip_payload(v, depth + 1)
        return out
    if isinstance(value, list):
        return [_clip_payload(v, depth + 1) for v in value[:30]]
    if isinstance(value, str) and len(value) > 6000:
        return value[:6000] + "…"
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def _trace_result(result: Dict[str, Any]) -> Dict[str, Any]:
    out = _clip_payload(result)
    out.pop("data", None) if isinstance(out.get("data"), dict) and len(json.dumps(out.get("data"), default=str)) > 4000 else None
    return out