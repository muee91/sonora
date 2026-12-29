<p align="center">
  <img src="assets/brand/sonora-hero-banner.png" alt="Sonora · 声澜 — Unified Desktop AI Audio, Voice & Music Workstation" width="100%" />
</p>

<p align="center">
  <img src="assets/brand/sonora-lockup-dark.svg#gh-dark-mode-only" alt="Sonora · 声澜 Logo (Dark)" height="64" />
  <img src="assets/brand/sonora-lockup-light.svg#gh-light-mode-only" alt="Sonora · 声澜 Logo (Light)" height="64" />
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  <a href="https://github.com/muee91/sonora/releases">Download (v2.1.1)</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/MODELS.md">Models</a> ·
  <a href="docs/API.md">API</a> ·
  <a href="docs/TROUBLESHOOTING.md">Troubleshooting</a> ·
  <a href="LICENSE">MIT License</a>
</p>

# Sonora · 声澜

**Sonora** is a cross-platform **Windows / macOS desktop AI audio, voice & music workstation** built **local-first** with optional **Gemini, Ollama, LM Studio, and OpenAI-compatible cloud APIs**. One native desktop app brings together **AI song creation & arrangement, vocal covers & lyric repair, bilingual TTS & zero-shot voice cloning, voice conversion, multi-character longform scripts, SFX/BGM generation, and word-level ADR editing**.

- **Zero-config installers**: Built with **Tauri 2 + bundled Python Sidecar + FFmpeg**. Download native installers from [GitHub Releases](https://github.com/muee91/sonora/releases) with no manual Python, FFmpeg, or CLI setup.
- **Local-first & private**: Model weights are downloaded on demand, lazy-loaded, and explicitly unloadable to free memory. API keys stay strictly in local `.env` (`0600` permissions).
- **Built-in update checks**: Check for new GitHub releases under **Settings → About**. Source checkouts support one-click fast-forward updates (strict official-`origin` check, clean tree, no active engine jobs, automatic code rollback on failure); packaged builds link directly to GitHub Releases. Set `SONORA_DISABLE_UPDATE_CHECK=1` in `.env` to disable startup checks.

> **Disclaimer**: Sonora is an independent open-source community project and is not affiliated with Google, BreezeBlue, Stability AI, Alibaba Qwen, ACE-Step, or ACE Music.

---

## Highlights in v2.1.0

- **Conversational Song Creation & Producer Agent**: Create songs in a single-window **Inspiration** chat—describe a mood to brainstorm lyrics and arrangement, or generate immediately. Seamlessly hand off to the **Producer** drawer and **Pro** arrangement workspace, guided by Sonora's actual per-model capability contracts.
- **Native Apple Silicon MLX Music Runtime**: Run **ACE Music V1 Flash, Step MLX, and YuE2** natively on Apple Silicon with streaming preview, background autosave & offline recovery, Piano Roll & ABC score editing, redo-from-time / redo-from-bar, LoRA support, and session management.
- **Unified Loudness Mastering**: Native and legacy generation paths share consistent integrated loudness targets (`-9.5 LUFS` for songs, `-14.0 LUFS` for speech) so outputs play at balanced, predictable levels.
- **End-to-End Creative Suite**: Bilingual TTS, 5–30s zero-shot cloning, Voice Design (4-candidate blind audition), voice conversion, multi-character scripts with an AI director, vocal covers, lyric fix, 6-stem separation, score transcription, 48kHz voice isolation, word-level ADR patching, and SRT/ASS export.
- **Single-Hub Lifecycle & Mobile Companion**: One Settings hub handles resumable downloads with SHA-256 verification, lazy loading, and automatic/manual slot eviction. Optional LAN QR companion remote control (disabled by default) lets you control and audition from a phone.

---

## Quick Start (3 Steps)

> Model weights are **not** bundled in this repository or desktop installers (see [docs/MODELS.md](docs/MODELS.md)). Download them once on demand for full offline use, or plug in a cloud API key instead.

### 🎵 AI Song Creation
1. Open **Settings → Engines & Models**:
   - **Apple Silicon Mac**: Install native **ACE Music V1 Flash** (MLX acceleration + streaming preview).
   - **Windows / General**: Download **ACE Music V1 Flash · Q8 (~6.31 GB)**.
   - Optionally add the offline **Qwen3.5-4B (~2.6 GB)** LLM (or a cloud LLM key) for one-line lyrics & arrangement, and **Qwen3-ASR 0.6B + ForcedAligner** for synced scrolling lyrics.
2. Go to **Song Studio → Inspiration**, describe a song in one sentence, click **Send** to iterate on the concept or **Generate Song** to create directly (keeps running in the background).
3. Click a song cover to edit title/album/artwork, then export **MP3 320k / FLAC (with embedded cover)** or **WAV**.

### 🎙️ Text-to-Speech / Voiceover
1. Install the desktop app, or run from source and open `http://127.0.0.1:8788/`.
2. Download **Breeze-TTS-2 (~5.08 GB, research/non-commercial only)** in **Settings → Engines & Models**, or configure `GEMINI_API_KEY` for cloud TTS. All other models are optional.
3. Open **Voice Studio → Quick TTS**, paste your script, click **Generate**, audition, and export **MP3 / WAV** (saved to `~/Music/Sonora/Exports` by default).

---

## Studios & Capabilities

| Workspace | Capabilities | Engines |
| :--- | :--- | :--- |
| **Song Studio**<br>Create / Cover / Lyric Fix | Single-window Inspiration Agent & Pro arrangement; streaming preview, Piano Roll & ABC score editing, extend, repaint, style cover, redo from time/bar, 6-stem separation, score transcription, synced lyrics & artwork tags; AI vocal covers with auto pitch range & vocal/backing separation; per-line ASR lyric fix & targeted re-singing | **ACE Music V1 Flash** (MLX / GGUF Q8·Q4) · **Step MLX / ACE-Step 1.5** (Turbo / Base / XL SFT / XL Turbo) · **YuE2** · **HeartMuLa 3B** · **SoulX-Singer** · **YingMusic-Singer+** · **BS-RoFormer SW** · **SheetSage2** |
| **Voice Studio**<br>Quick TTS / Voice Convert / Longform | Preset TTS, 5–30s zero-shot voice cloning, Voice Design (4-candidate blind audition); speech-to-speech voice conversion preserving timing & delivery; batch multi-character scripts with dirty re-takes, AI director (with undo & auto-tuning), mastering & WAV/MP3/ZIP/SRT export | **Breeze-TTS-2** (local Metal/GGUF, non-commercial) · **CosyVoice3** (S2S VC) · **Gemini 3.8 Flash TTS** (cloud) |
| **SFX & Music**<br>Foley / BGM / Loops | Prompt-to-44.1kHz stereo foley, long ambient scores (Medium up to 380s), and beat-matched loops with **BPM duration math**, seamless loop export, quick presets & seed reuse | **Stable Audio 3** (Medium / Small-SFX / Small-Music; macOS MLX + Windows/Linux `audio.cpp v0.9.10-preview` GGUF) |
| **ADR / Word-Level Edit** | Import or record speech → **word-level highlight & click-to-seek** → edit transcript text like a doc, re-record only changed words & crossfade seamlessly; 48kHz denoising/dereverb and word/line **SRT & ASS** export | **Qwen3-ASR 0.6B / 1.7B + ForcedAligner** (multilingual/dialect ASR + alignment) · **Voice Isolator** (48kHz) |
| **Offline LLM & Cloud AI** | Powers songwriting/producer Agent, longform AI director, prompt polish & translation; one-click scan for local **Ollama / LM Studio**, plus presets for DeepSeek, DashScope/Qwen, Zhipu GLM, Kimi, SiliconFlow & OpenRouter with live model listing & connectivity tests | **llama.cpp + Qwen3.5-4B** (offline, no key) · **Ollama / LM Studio** · **Gemini / OpenAI-compatible APIs** |
| **Voice Library & Settings** | Unified local clones, built-in recipes & cloud voices (audition-first Remix A/B tuning); single-hub resumable model downloads with SHA-256 checks, pre-warm & memory eviction; opt-in LAN mobile companion remote | Unified engine lifecycle |

---

## Installation & Data Directories

### Native Installers (Recommended)

* **Windows 10 / 11 (x64)**: Download `Sonora_2.1.1_x64-setup.exe` (NSIS) or `Sonora_2.1.1_x64_en-US.msi` from [GitHub Releases](https://github.com/muee91/sonora/releases). Unsigned community preview builds may trigger SmartScreen warnings.
* **macOS (Apple Silicon M1–M4)**: Download `Sonora_2.1.1_aarch64.dmg` and drag Sonora to Applications.
  * **First-launch prompt (unsigned/unnotarized preview)**: Right-click `Sonora.app` → **Open**, or run once in Terminal:
    ```bash
    xattr -cr /Applications/Sonora.app
    ```
* **Verified scope & limitations**: End-to-end workflows are verified on Apple Silicon macOS. Clean Windows installer smoke testing and manual VoiceOver QA remain pending. Native MLX song engines (Flash / Step / YuE2) are macOS Apple Silicon only; Windows / Linux use compatible GGUF engines.

### Data Locations

| Item | Source Run (`python server.py`) | Desktop Installer (Tauri) |
| :--- | :--- | :--- |
| `.env` (API keys, `0600`) & logs | Repo root `.env`; stdout / `logs/sonora-backend.log` | `~/Library/Application Support/com.local.sonora/` (macOS)<br>`%LOCALAPPDATA%\com.local.sonora\` (Windows) |
| Runtime state `studio_state.json` | `~/Library/Application Support/Sonora/` (macOS)<br>`%LOCALAPPDATA%\Sonora\` (Windows)<br>`~/.local/share/sonora/` (Linux) | Same (`SONORA_DATA_DIR`) |
| Local models | `~/Music/Sonora/Models/` (keeps legacy `models/` if populated) | Same |
| Projects & cache | `~/Music/Sonora/Projects/` (keeps legacy `workspace_audio/` if populated) | Same |
| Exports | `~/Music/Sonora/Exports/` | Same |

> Paths can be customized in **Settings → Preferences → Storage Paths**. Environment variables `SONORA_MODELS_DIR`, `SONORA_WORKSPACE_DIR`, `SONORA_EXPORT_DIR`, and `SONORA_RUNTIME_DIR` take highest precedence. See [.env.example](.env.example).

---

## Local Development & Packaging

### Prerequisites
* Python `>= 3.10` ([requirements.txt](requirements.txt))
* Node.js `>= 20` (Node 22 recommended, for `frontend/`)
* [`ffmpeg`](https://ffmpeg.org/) (transcoding, loudness normalization, mixing & ADR crossfades)
* [`uv`](https://docs.astral.sh/uv/) (isolated MLX SFX venv on Apple Silicon without polluting `.venv`)
* Rust + Cargo (required only for building the Tauri 2 desktop shell)

### 1. Run Web App from Source

```bash
# macOS example (use winget/choco on Windows)
brew install ffmpeg uv

# Build frontend static bundle (frontend/dist/)
cd frontend && npm install && npm run build && cd ..

# Create virtualenv and install backend deps
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt

# Launch server (default http://127.0.0.1:8788)
.venv/bin/python server.py
```

Frontend HMR dev mode (proxies `/api`, `/demo_audio`, `/workspace_audio` to `127.0.0.1:8788`):

```bash
cd frontend && npm run dev
```

### 2. Build Native Tauri 2 Installers

```bash
cd frontend && npm ci && npm run build && cd ..
uv pip install --python .venv/bin/python -r requirements-dev.txt
.venv/bin/python scripts/build_sidecar.py --bundle-ffmpeg

cargo install tauri-cli --version "^2" --locked
cd src-tauri && cargo tauri build
```

Run the Tauri shell against your local `.venv` backend while iterating:

```bash
SONORA_USE_DEV_PYTHON=1 cargo run --manifest-path src-tauri/Cargo.toml
```

> Pushing a semantic version tag (e.g., `v2.1.1`) or manually running **Release Desktop Installers** executes the test & version-consistency gate, then builds `.exe` / `.msi` / `.dmg` in parallel on `windows-latest` and `macos-latest` alongside `THIRD_PARTY_NOTICES.md`, `GPL-3.0.txt`, and `SHA256SUMS`.

---

## Architecture, Ports & Privacy

* **Frontend (`frontend/`)**: React 19 + TypeScript + Tailwind CSS v4 + Framer Motion + Lucide, featuring dark/light themes, `⌘K` command palette, draggable waveforms & repaint selection, a floating global audio player, optional Web Audio cues, and Chinese/English UI.
* **Desktop Shell (`src-tauri/`)**: Probes `127.0.0.1:8788` (falling back to an ephemeral port if occupied), silently launches `sonora-backend`, and terminates the entire process group on exit.
* **Local Service Ports**:
  * `127.0.0.1:8788` — Main FastAPI server & allowlisted static frontend ([server.py](server.py))
  * `127.0.0.1:17868` — `audio.cpp` primary TTS server ([breeze_engine.py](breeze_engine.py), on-demand)
  * `127.0.0.1:17869` — SFX worker ([sfx_engine.py](sfx_engine.py) / [sfx_worker.py](sfx_worker.py), macOS MLX venv or Windows/Linux `audio.cpp v0.9.10-preview` GGUF)
  * `127.0.0.1:17871` — Single-slot `audio.cpp v0.9.10-preview` addon server ([audiocpp_addons.py](audiocpp_addons.py), 20 swappable models)
  * `127.0.0.1:17872` — On-demand offline `llama-server` ([local_llm_engine.py](local_llm_engine.py), `Qwen3.5-4B-Q4_K_M`)
  * `127.0.0.1:23861` — macOS native MLX music runtime ([flash_native.py](flash_native.py), background autosave & offline recovery)
  * `<single LAN IPv4>:8799` — Phone companion remote ([remote_control.py](remote_control.py), **disabled by default**, refuses `0.0.0.0`/public binds, QR pairing + HttpOnly cookie + CSRF + session revocation)
* **Local Security Guards**: Loopback-only binding by default, strict `Host` check, exact `Origin` matching on writes (blocks `null` and external origins), per-route `Content-Length` limits, and HTML CSP headers.
* **Network Access Transparency**: ① Checks GitHub once ~3s after launch for updates (disable via `SONORA_DISABLE_UPDATE_CHECK=1`); ② Sends text/audio to cloud providers only when explicitly configured/selected—failed local Qwen3-ASR **never** uploads audio automatically unless `SONORA_ALLOW_CLOUD_ASR_FALLBACK=1`; ③ Downloads models/runtimes from HuggingFace / ModelScope / hf-mirror / gh-proxy / GitHub Releases (`SONORA_DOWNLOAD_SOURCE=official` restricts to official origins); ④ One-click updates fetch from GitHub.
* **Fallback Port Note**: If `8788` is occupied by another app and Tauri falls back to an ephemeral port, titlebar drag/double-click maximize is unavailable due to Tauri capability scoping; free port `8788` and restart to restore.

---

## License & Third-Party Notices

* **Sonora source code**: Licensed under the [MIT License](LICENSE).
* **Bundled third-party binaries**: Desktop installers ship standalone **FFmpeg / FFprobe** binaries (GPL-3.0-or-later). See [LICENSES/GPL-3.0.txt](LICENSES/GPL-3.0.txt) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for license terms and corresponding source offers.
* **Third-party model weights (downloaded on demand, not bundled in this repo)**:
  * **Breeze-TTS-2** (via `audio.cpp` GGUF): Engine is Apache-2.0; **model weights are research / non-commercial only**.
  * **Stable Audio 3** (Medium / Small-SFX / Small-Music): **Stability AI Community License** (free commercial use under `$1M/year` revenue).
  * **ACE Music V1 Flash / ACE-Step 1.5 / Qwen3-ASR / Qwen3-ForcedAligner / Qwen3.5-4B / CosyVoice3 / HeartMuLa / YuE2 / SoulX-Singer / YingMusic-Singer+ / BS-RoFormer / Voice Isolator / RNNoise**: Governed by each upstream repository and model card (including `<$500K` revenue / attribution terms where applicable for ACE Music V1 Flash). Verify eligibility before commercial use.
* **Demo audio**: `demo_audio/` is for local demonstration only; replace with your own or CC0 assets when redistributing.

---

## Documentation & Tests

* Architecture, processes & security boundaries: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
* HTTP API overview & error codes: [docs/API.md](docs/API.md)
* Local model inventory & SHA-256 verification: [docs/MODELS.md](docs/MODELS.md)
* Native MLX music runtime notes: [docs/FLASH_NATIVE.md](docs/FLASH_NATIVE.md)
* Brand guidelines & icon assets: [docs/BRAND_GUIDELINES.md](docs/BRAND_GUIDELINES.md) · [`assets/brand/`](assets/brand/)
* Copy dictionary: [docs/COPY_DICTIONARY.md](docs/COPY_DICTIONARY.md)
* Accessibility audit report: [docs/A11Y_REPORT.md](docs/A11Y_REPORT.md)
* Troubleshooting: [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)

```bash
# Frontend build & unit tests (vitest: 52 files / 270 tests)
cd frontend && npm ci && npm run build && npm test -- --run && cd ..

# Backend lint, syntax, static health audit & tests (423 tests)
.venv/bin/ruff check --select E4,E7,E9,F *.py scripts/build_sidecar.py scripts/audit_health.py scripts/flash/*.py
.venv/bin/python -m py_compile *.py scripts/build_sidecar.py scripts/audit_health.py scripts/flash/*.py
.venv/bin/python scripts/audit_health.py --static-only
.venv/bin/python -m pytest -q tests/

# Rust / Tauri 2 check & unit tests (4 tests; requires placeholder sidecar)
mkdir -p src-tauri/binaries
TRIPLE=$(rustc -vV | awk '/^host:/ {print $2}' | tr -d '\r')
touch "src-tauri/binaries/sonora-backend-${TRIPLE}"
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml --lib

# Accessibility audit (dark / light)
cd frontend && npm run a11y:audit
cd frontend && npm run a11y:audit -- --theme light
```
