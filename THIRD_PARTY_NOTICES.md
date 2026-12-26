# Third-Party Notices

Sonora (声澜) source code is licensed under the **MIT License** (see [LICENSE](LICENSE)).

Desktop installers and optional runtime components include or download the following third-party software and models. Each remains governed by its own upstream license.

---

## 1. Bundled Binaries (Included in Desktop Installers)

### FFmpeg / FFprobe (GPL-3.0-or-later)
- **Windows (`ffmpeg.exe` / `ffprobe.exe`)**: Packaged from [gyan.dev FFmpeg essentials builds](https://www.gyan.dev/ffmpeg/builds/) (`ffmpeg-release-essentials.zip`), distributed under the **GNU General Public License v3.0 or later (GPL-3.0-or-later)**.
- **macOS arm64 (`ffmpeg` / `ffprobe`)**: Packaged from [eugeneware/ffmpeg-static](https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1) (`b6.1.1`), distributed under the **GPL-3.0-or-later** license.
- **License text**: Included verbatim at [LICENSES/GPL-3.0.txt](LICENSES/GPL-3.0.txt) (and bundled as `GPL-3.0.txt` in desktop installer resources / Release assets); online copy: https://www.gnu.org/licenses/gpl-3.0.html
- **Corresponding source code**:
  - Official FFmpeg source: https://ffmpeg.org/download.html and https://github.com/FFmpeg/FFmpeg
  - macOS build scripts: https://github.com/eugeneware/ffmpeg-static/tree/b6.1.1
  - Windows build scripts / source pointers: https://www.gyan.dev/ffmpeg/builds/
  - Sonora ships FFmpeg as a standalone external subprocess executable (not statically linked into Sonora's Python/Rust code). For any bundled binary covered by GPLv3, a written offer to provide corresponding source code is maintained via GitHub Issues at https://github.com/muee91/sonora/issues.

### eSpeak-ng (GPL-3.0-or-later, loaded via `espeakng-loader`)
- **Shared library & phonetic data (`libespeak-ng` + `espeak-ng-data/`)**: Packaged via [`espeakng-loader`](https://pypi.org/project/espeakng-loader/) (`>=0.2.4`, MIT Python loader wrapper; bundled `eSpeak-ng` shared library and phonetic data tables are distributed under the **GNU General Public License v3.0 or later (GPL-3.0-or-later)**).
- **Runtime usage**: Dynamically loaded (`dlopen` / `LoadLibraryW`) by `audiocpp_server` for `YingMusic-Singer+` English lyric phonemization (`yingmusic_singer_plus.espeak_library_path` / `yingmusic_singer_plus.espeak_data_path`).
- **License text**: Included verbatim at [LICENSES/GPL-3.0.txt](LICENSES/GPL-3.0.txt) (and bundled as `GPL-3.0.txt` in desktop installer resources); online copy: https://www.gnu.org/licenses/gpl-3.0.html
- **Corresponding source code**:
  - Upstream eSpeak-ng source: https://github.com/espeak-ng/espeak-ng
  - Loader packaging scripts: https://github.com/thewh1teagle/espeakng-loader
  - Written source offer for any bundled GPLv3 component: https://github.com/muee91/sonora/issues.

### Python Sidecar & JavaScript Libraries
- Bundled Python packages (`fastapi`, `uvicorn`, `pydantic`, `numpy`, `httpx`, etc.) and frontend dependencies (`react`, `framer-motion`, `motion`, `lucide-react`, `tailwindcss`, `abcjs`, `uqr`, `@fontsource-variable/*`, etc.) are distributed under their respective permissive licenses (MIT / BSD / ISC / Apache-2.0 / SIL OFL 1.1).

---

## 2. Optional Runtimes & Models (Downloaded on Demand, Not Bundled in Repo)

Model weights are **not** bundled in this repository or desktop installers. They are downloaded at runtime only when explicitly requested by the user. Verify commercial eligibility with each upstream model card before commercial use:

- **ACE Music V1 Flash / ACE-Step 1.5 / Native MLX runtime**: Upstream [ACE-Music-V1-Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash) (runtime Apache-2.0; model weights subject to community commercial terms `<$500K` revenue / attribution where applicable).
- **audio.cpp (`audiocpp_server`) & Breeze-TTS-2**: Inference engine Apache-2.0; Breeze-TTS-2 weights are **research / non-commercial only**.
- **Stable Audio 3 (Medium / Small-SFX / Small-Music)**: Stability AI Community License (free for qualifying revenue under `$1M/year`).
- **CosyVoice3 / Qwen3-ASR / Qwen3-ForcedAligner / Qwen3.5-4B / Qwen3.5-9B / llama.cpp / SoulX-Singer (SVC & SVS) / ROSVOT / YingMusic-Singer+ / BS-RoFormer / Mel-Band RoFormer / Voice Isolator / MossFormer2 (SE & SR 48K) / Fish Audio S2 Pro / IndexTTS-2.5 / VoxCPM2 / Vevo2 / SeedVC / MuScriptor / Beat This! ONNX / HeartMuLa / YuE2 / MuLaCover**: Subject to their respective upstream repositories and model cards (including non-commercial research terms where applicable, e.g. Fish Audio S2 Pro, Vevo2, SheetSage2, YuE2, MuLaCover). Full inventory and SHA-256 verification details are documented in [docs/MODELS.md](docs/MODELS.md).
