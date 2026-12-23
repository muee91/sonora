"""Sonora Backend — thin assembly entrypoint (~150 lines) replacing the 13k-line monolith."""

from __future__ import annotations

import mimetypes
import os
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from sonora import create_runtime
from sonora.config import APP_VERSION, allowed_write_origins, host_header_is_local

_SERVER_PORT = int(os.environ.get("PORT", "8788") or "8788")
_UI_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "media-src 'self' blob: data:; "
    "font-src 'self' data:; "
    "connect-src 'self' ws: wss:; "
    "object-src 'none'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'"
)
_FAVICON_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
    '<rect width="64" height="64" rx="16" fill="#0E1118"/>'
    "<path d='M14 33.5C25.5 33.5 27.5 18.2 42.5 18.2' stroke='#F59E0B' stroke-width='4.6' stroke-linecap='round'/>"
    "<path d='M14 39.5C28 39.5 30.8 24.2 49.5 24.2' stroke='#F97316' stroke-width='4.6' stroke-linecap='round'/>"
    "<path d='M21 45.5C34 45.5 36.5 30.2 49.5 30.2' stroke='#FB7144' stroke-width='4.6' stroke-linecap='round'/>"
    "<path d='M20.8 39.2C25.6 38.2 28.6 33.2 31.8 29' stroke='#F8FAFC' stroke-width='2.4' stroke-linecap='round'/>"
    "<circle cx='34.8' cy='26.4' r='1.6' fill='#F8FAFC'/>"
    "</svg>"
)

runtime = create_runtime()

# Convenient top-level aliases for retained engine tests and Tauri shell inspection.
addon_manager = runtime.engines.addons if runtime.engines else None
breeze_manager = runtime.engines.breeze if runtime.engines else None
sfx_manager = runtime.engines.sfx if runtime.engines else None
local_llm_manager = runtime.engines.local_llm if runtime.engines else None
flash_native = runtime.engines.flash if runtime.engines else None


def inference_status():
    return runtime.engines.inference_status() if runtime.engines else {}


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    yield
    runtime.shutdown(fast=True)


app = FastAPI(title="Sonora Studio", version=APP_VERSION, lifespan=_lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(allowed_write_origins(_SERVER_PORT)),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


@app.middleware("http")
async def _local_security_middleware(request: Request, call_next):
    client_host = getattr(getattr(request, "client", None), "host", "") or ""
    if not host_header_is_local(request.headers.get("host", ""), client_host):
        return Response(content='{"detail":"Forbidden: non-local Host header."}', status_code=403, media_type="application/json")

    if request.method not in ("GET", "HEAD", "OPTIONS"):
        origin = (request.headers.get("origin") or "").strip().rstrip("/").lower()
        if origin and origin not in allowed_write_origins(_SERVER_PORT):
            return Response(content='{"detail":"Forbidden: cross-origin write request."}', status_code=403, media_type="application/json")
        raw_len = (request.headers.get("content-length") or "").strip()
        if raw_len.isdigit():
            path = request.url.path or ""
            limit = 1024 * 1024 * 1024 if path == "/api/projects/import-bundle" else (310 * 1024 * 1024 if path == "/api/media/upload" else 64 * 1024 * 1024)
            if int(raw_len) > limit:
                return Response(content='{"detail":"上传内容超过大小上限。"}', status_code=413, media_type="application/json")

    response = await call_next(request)
    path = request.url.path or "/"
    if path in ("/", "/index.html") or path.endswith(".html"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Content-Security-Policy"] = _UI_CSP
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
    elif path.startswith("/assets/"):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        response.headers["X-Content-Type-Options"] = "nosniff"
    return response


app.include_router(runtime.router)


def _dist_dir() -> Path:
    return runtime.paths.web_dist_dir.resolve()


@app.get("/favicon.ico")
def serve_favicon():
    return Response(content=_FAVICON_SVG, media_type="image/svg+xml")


def _serve_index():
    root = _dist_dir()
    target = (root / "index.html").resolve()
    if not target.is_file() or not target.is_relative_to(root):
        raise HTTPException(status_code=503, detail="Frontend build not found. Run 'cd frontend && npm install && npm run build'.")
    return FileResponse(target, media_type="text/html; charset=utf-8")


@app.get("/")
def serve_root():
    return _serve_index()


@app.get("/index.html")
def serve_index_html():
    return _serve_index()


@app.get("/assets/{file_path:path}")
def serve_asset(file_path: str):
    if not file_path or "\x00" in file_path:
        raise HTTPException(status_code=404, detail="Asset not found.")
    assets_root = (_dist_dir() / "assets").resolve()
    target = (assets_root / file_path).resolve()
    if not assets_root.is_dir() or not target.is_relative_to(assets_root) or not target.is_file():
        raise HTTPException(status_code=404, detail="Asset not found.")
    ext = target.suffix.lower()
    media_type = {
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
    }.get(ext) or mimetypes.guess_type(str(target))[0]
    return FileResponse(target, media_type=media_type)


app.mount("/demo_audio", StaticFiles(directory=str(runtime.paths.demo_dir), check_dir=False), name="demo_audio")

if __name__ == "__main__":
    import multiprocessing

    multiprocessing.freeze_support()
    uvicorn.run(app, host=os.environ.get("HOST", "127.0.0.1").strip() or "127.0.0.1", port=_SERVER_PORT)
