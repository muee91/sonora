"""Pure-Python ABC score transposition and vocal octave shifting.

Supports:
- `shift_vocal(abc, octaves)`: shifts only the vocal melody voice by whole octaves
  while keeping chords, key signature, and accompaniment intact.
- `transpose_abc(abc, semitones)`: transposes the key signature (`K:`), every note
  in every voice, inline `[K:...]` changes, and quoted chord symbols (`"Bb"`, `"F#m7"`,
  `"C/E"`) with proper enharmonic spelling (<= 6 sharps / 5 flats).
- 5 quick presets matching common vocal register conversions:
  `0` (原调), `o1` (人声升八度), `s5` (全曲升五半音), `o-1` (人声降八度), `s-5` (全曲降五半音).
"""

from __future__ import annotations

import re
from typing import Dict, Optional, Tuple

_TOKEN_RE = re.compile(
    r'(?P<quote>"[^"]*")|(?P<deco>![^!\n]*!|\+[^+\n]*\+)|\[(?P<field>[A-Za-z]):(?P<value>[^\]\n]*)\]'
    r"|(?P<bar>\|)|(?P<acc>\^\^|__|\^|_|=)?(?P<letter>[A-Ga-g])(?P<marks>[,']*)"
)
_FIELD_RE = re.compile(r"^([A-Za-z]):(.*)$")
_VOICE_RE = re.compile(r"^\s*V:\s*(\S+)(.*)$")
_KEY_RE = re.compile(r"^\s*([A-G])([#b]?)\s*([A-Za-z]*)(.*)$", re.S)

_LETTERS = "CDEFGAB"
_NATURAL: Dict[str, int] = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
_ACCIDENTAL: Dict[str, int] = {"^^": 2, "^": 1, "=": 0, "_": -1, "__": -2}
_SPELL: Dict[int, str] = {2: "^^", 1: "^", 0: "=", -1: "_", -2: "__"}
_FIFTHS: Dict[str, int] = {"F": -1, "C": 0, "G": 1, "D": 2, "A": 3, "E": 4, "B": 5}
_MODES: Dict[str, int] = {
    "": 0,
    "maj": 0,
    "major": 0,
    "ion": 0,
    "m": -3,
    "min": -3,
    "minor": -3,
    "aeo": -3,
    "dor": -2,
    "phr": -4,
    "lyd": 1,
    "mix": -1,
    "loc": -5,
}

TRANSPOSE_PRESETS: Dict[str, Tuple[int, int]] = {
    "0": (0, 0),
    "o1": (0, 1),
    "s5": (5, 0),
    "o-1": (0, -1),
    "s-5": (-5, 0),
}


def _height(letter: str, marks: str) -> int:
    return (1 if letter.islower() else 0) + marks.count("'") - marks.count(",")


def _spell(letter: str, height: int) -> str:
    if height >= 1:
        return letter.lower() + "'" * (height - 1)
    return letter.upper() + "," * (-height)


def detect_vocal_voice(abc: str) -> Optional[str]:
    """Return the voice ID representing the sung melody (or None for single-voice scores)."""
    voices = [(m.group(1), m.group(2)) for m in map(_VOICE_RE.match, abc.splitlines()) if m]
    if not voices:
        return None
    for ident, rest in voices:
        low = (ident + rest).lower()
        if "vocal" in low or "voice" in low or "melody" in low or "lead" in low:
            return ident
    return voices[0][0]


def _iter_lines_by_voice(abc: str):
    declared = [m.group(1) for m in map(_VOICE_RE.match, abc.splitlines()) if m]
    current: Optional[str] = None
    in_body = False
    for line in abc.split("\n"):
        voice = _VOICE_RE.match(line)
        if voice:
            current = voice.group(1)
            yield line, False, current
            continue
        field = _FIELD_RE.match(line)
        if field and not line.startswith("|"):
            if field.group(1) == "K" and not in_body:
                in_body = True
                current = declared[0] if declared else None
            yield line, False, current
            continue
        yield line, in_body, current


def shift_vocal(abc: str, octaves: int) -> str:
    """Move only the vocal melody voice by `octaves` (positive is higher)."""
    if not octaves:
        return abc
    if not -2 <= octaves <= 2:
        raise ValueError("octaves must be between -2 and 2")
    target = detect_vocal_voice(abc)

    def _replace_note(match: re.Match[str]) -> str:
        if match.group("letter") is None:
            return match.group(0)
        h = _height(match.group("letter"), match.group("marks")) + octaves
        return (match.group("acc") or "") + _spell(match.group("letter"), h)

    out_lines = []
    for line, is_music, voice in _iter_lines_by_voice(abc):
        if is_music and (target is None or voice == target):
            body, sep, comment = line.partition("%")
            line = _TOKEN_RE.sub(_replace_note, body) + sep + comment
        out_lines.append(line)
    return "\n".join(out_lines)


class _AbcKey:
    def __init__(self, value: str) -> None:
        m = _KEY_RE.match(value)
        if not m:
            self.tonic: Optional[str] = None
            self.mode = ""
            self.rest = value
            self.tonic_fifths = 0
            self.fifths = 0
            return
        self.tonic = m.group(1) + m.group(2)
        self.mode = m.group(3)
        self.rest = m.group(4)
        mode_low = self.mode.lower()
        mode_offset = _MODES.get(mode_low, _MODES.get(mode_low[:3], 0))
        acc_shift = {"#": 1, "b": -1, "": 0}[m.group(2)]
        self.tonic_fifths = _FIFTHS[m.group(1)] + 7 * acc_shift
        self.fifths = self.tonic_fifths + mode_offset

    def signature(self) -> Dict[str, int]:
        sharps, flats = "FCGDAEB", "BEADGCF"
        if self.fifths >= 0:
            return {letter: 1 for letter in sharps[: self.fifths]}
        return {letter: -1 for letter in flats[: -self.fifths]}

    def moved(self, semitones: int) -> "_AbcKey":
        nxt = _AbcKey.__new__(_AbcKey)
        nxt.mode = self.mode
        nxt.rest = self.rest
        if self.tonic is None:
            nxt.tonic = None
            nxt.tonic_fifths = 0
            nxt.fifths = 0
            return nxt
        mode_offset = self.fifths - self.tonic_fifths
        fifths = (self.fifths + 7 * semitones + 5) % 12 - 5
        nxt.fifths = fifths
        nxt.tonic_fifths = fifths - mode_offset
        letter = "FCGDAEB"[(nxt.tonic_fifths + 1) % 7]
        acc = (nxt.tonic_fifths + 1) // 7
        if acc > 0:
            nxt.tonic = letter + ("#" * acc)
        elif acc < 0:
            nxt.tonic = letter + ("b" * (-acc))
        else:
            nxt.tonic = letter
        return nxt

    def value(self) -> str:
        return self.rest if self.tonic is None else f"{self.tonic}{self.mode}{self.rest}"


def _diatonic_steps(old: _AbcKey, new: _AbcKey, semitones: int) -> int:
    if old.tonic is None or new.tonic is None:
        return round(semitones * 7 / 12)
    diff = (_LETTERS.index(new.tonic[0]) - _LETTERS.index(old.tonic[0])) % 7
    octaves = semitones // 12
    candidates = [diff + 7 * (octaves + k) for k in (-1, 0, 1)]
    return min(candidates, key=lambda st: abs(st * 12 / 7 - semitones))


def _move_chord_symbol(quoted: str, semitones: int, steps: int) -> str:
    text = quoted[1:-1]
    if not text or text[0] in "^_<>@":
        return quoted

    def _replace_root(match: re.Match[str]) -> str:
        letter = match.group(1)
        acc = {"#": 1, "b": -1, "": 0}[match.group(2)]
        pitch = _NATURAL[letter] + acc + semitones
        new_letter = _LETTERS[(_LETTERS.index(letter) + steps) % 7]
        shift = (pitch - _NATURAL[new_letter] + 6) % 12 - 6
        if abs(shift) > 2:
            return match.group(0)
        return new_letter + ("#" * shift if shift > 0 else "b" * (-shift))

    return '"' + re.sub(r"(?:(?<=^)|(?<=/))([A-G])([#b]?)", _replace_root, text) + '"'


def _transpose_music_line(body: str, semitones: int, state: Dict[str, object]) -> str:
    read_acc: Dict[Tuple[str, int], int] = {}
    wrote_acc: Dict[Tuple[str, int], int] = {}

    def _replace(match: re.Match[str]) -> str:
        if match.group("quote"):
            return _move_chord_symbol(match.group("quote"), semitones, int(state["steps"]))
        if match.group("field"):
            if match.group("field") == "K":
                old_k = _AbcKey(match.group("value"))
                new_k = old_k.moved(semitones)
                state["old"] = old_k
                state["new"] = new_k
                state["steps"] = _diatonic_steps(old_k, new_k, semitones)
                read_acc.clear()
                wrote_acc.clear()
                return f"[K:{new_k.value()}]"
            return match.group(0)
        if match.group("bar"):
            read_acc.clear()
            wrote_acc.clear()
            return match.group(0)
        if match.group("letter") is None:
            return match.group(0)

        old_k = state["old"]
        new_k = state["new"]
        assert isinstance(old_k, _AbcKey) and isinstance(new_k, _AbcKey)
        steps = int(state["steps"])

        letter = match.group("letter").upper()
        height = _height(match.group("letter"), match.group("marks"))
        if match.group("acc"):
            read_acc[(letter, height)] = _ACCIDENTAL[match.group("acc")]
        acc = read_acc.get((letter, height), old_k.signature().get(letter, 0))
        pitch = 12 * height + _NATURAL[letter] + acc + semitones

        idx = _LETTERS.index(letter) + 7 * height + steps
        new_letter, new_height = _LETTERS[idx % 7], idx // 7
        new_acc = pitch - 12 * new_height - _NATURAL[new_letter]
        if abs(new_acc) >= 2:
            for cand_idx in range(idx - 1, idx + 2):
                c_letter, c_height = _LETTERS[cand_idx % 7], cand_idx // 7
                c_acc = pitch - 12 * c_height - _NATURAL[c_letter]
                if -1 <= c_acc <= 1:
                    new_letter, new_height, new_acc = c_letter, c_height, c_acc
                    break

        implied = wrote_acc.get((new_letter, new_height), new_k.signature().get(new_letter, 0))
        prefix = ""
        if new_acc != implied:
            prefix = _SPELL[new_acc]
            wrote_acc[(new_letter, new_height)] = new_acc
        return prefix + _spell(new_letter, new_height)

    return _TOKEN_RE.sub(_replace, body)


def transpose_abc(abc: str, semitones: int) -> str:
    """Transpose an entire ABC score (key, notes, inline keys, chord names) by `semitones`."""
    if not semitones:
        return abc
    if not -12 <= semitones <= 12:
        raise ValueError("semitones must be between -12 and 12")
    old_k = _AbcKey("C")
    new_k = old_k.moved(semitones)
    steps = _diatonic_steps(old_k, new_k, semitones)
    voice_keys: Dict[Optional[str], Dict[str, object]] = {}
    out_lines = []

    for line, is_music, voice in _iter_lines_by_voice(abc):
        field = _FIELD_RE.match(line)
        if field and field.group(1) == "K" and not line.startswith("|"):
            old_k = _AbcKey(field.group(2))
            new_k = old_k.moved(semitones)
            steps = _diatonic_steps(old_k, new_k, semitones)
            voice_keys.clear()
            out_lines.append("K:" + new_k.value())
            continue
        if not is_music:
            out_lines.append(line)
            continue
        state = voice_keys.setdefault(voice, {"old": old_k, "new": new_k, "steps": steps})
        body, sep, comment = line.partition("%")
        out_lines.append(_transpose_music_line(body, semitones, state) + sep + comment)
    return "\n".join(out_lines)


def apply_transpose_preset(
    abc: str,
    *,
    preset: Optional[str] = None,
    semitones: int = 0,
    octaves: int = 0,
) -> Tuple[str, int, int]:
    """Apply either a named preset ('0','o1','s5','o-1','s-5') or explicit semitones/octaves."""
    if preset is not None and preset != "":
        if preset not in TRANSPOSE_PRESETS:
            raise ValueError(f"Unsupported transpose preset: {preset}")
        semi, octv = TRANSPOSE_PRESETS[preset]
    else:
        semi, octv = int(semitones), int(octaves)
    if not -12 <= semi <= 12:
        raise ValueError("semitones must be between -12 and 12")
    if not -2 <= octv <= 2:
        raise ValueError("octaves must be between -2 and 2")
    res = transpose_abc(abc, semi)
    res = shift_vocal(res, octv)
    return res, semi, octv
