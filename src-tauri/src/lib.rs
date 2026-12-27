use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::webview::NewWindowResponse;
use tauri::window::Color;
use tauri::{Manager, RunEvent, Theme, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;

#[cfg(target_os = "macos")]
use tauri::TitleBarStyle;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const DEFAULT_PORT: u16 = 8788;
const FALLBACK_PORT_END: u16 = 8797;
const HEALTH_POLL_TIMEOUT_SECS: u64 = 60;
const HEALTH_POLL_INTERVAL_MS: u64 = 200;

#[derive(Clone)]
struct SidecarState {
    child: Arc<Mutex<Option<Child>>>,
    /// Port the backend actually listens on for this launch (used to restrict in-app navigation).
    app_port: Arc<AtomicU16>,
}

impl Default for SidecarState {
    fn default() -> Self {
        Self {
            child: Arc::new(Mutex::new(None)),
            app_port: Arc::new(AtomicU16::new(DEFAULT_PORT)),
        }
    }
}

impl SidecarState {
    fn set(&self, child: Child) {
        if let Ok(mut guard) = self.child.lock() {
            *guard = Some(child);
        }
    }

    fn stop(&self) {
        let maybe_child = self.child.lock().ok().and_then(|mut guard| guard.take());
        let Some(mut child) = maybe_child else {
            return;
        };

        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }

        let pid = child.id();

        #[cfg(target_os = "windows")]
        {
            let mut killer = Command::new("taskkill");
            killer
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW);
            let _ = killer.status();
            let _ = child.kill();
            let _ = child.wait();
        }

        #[cfg(not(target_os = "windows"))]
        {
            // The sidecar is spawned in its own process group (process_group(0)); signal the whole
            // group so ffmpeg / audiocpp_server / llama-server grandchildren are cleaned up even if
            // the Python backend is wedged and cannot run its lifespan shutdown.
            let group = format!("-{pid}");
            let _ = Command::new("/bin/kill")
                .args(["-TERM", &group])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();

            let deadline = Instant::now() + Duration::from_secs(3);
            while Instant::now() < deadline {
                if matches!(child.try_wait(), Ok(Some(_))) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            let _ = Command::new("/bin/kill")
                .args(["-KILL", &group])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn is_local_url_for_port(url: &Url, allowed_port: u16) -> bool {
    match url.scheme() {
        "tauri" | "about" | "blob" | "data" => true,
        "http" | "https" => {
            let host_ok = matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"));
            let port_ok = url.port().unwrap_or(if url.scheme() == "https" { 443 } else { 80 }) == allowed_port;
            host_ok && port_ok
        }
        _ => false,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ExistingBackendDecision {
    /// A still-running sibling app launched the backend -> reuse it.
    Adopt,
    /// No live launcher owns it and no generation task is active -> terminate + respawn.
    ReplaceOrphanIdle,
    /// A generation task is active (or task state is unknown) -> never kill; use another port.
    AvoidBusyOrphan,
}

fn decide_existing_backend(
    launcher_pid: u64,
    self_pid: u32,
    launcher_alive: bool,
    task_active: Option<bool>,
) -> ExistingBackendDecision {
    let live_sibling = launcher_pid > 0 && launcher_pid != self_pid as u64 && launcher_alive;
    if live_sibling {
        ExistingBackendDecision::Adopt
    } else if task_active == Some(false) {
        ExistingBackendDecision::ReplaceOrphanIdle
    } else {
        ExistingBackendDecision::AvoidBusyOrphan
    }
}

fn http_get_json(port: u16, path: &str, timeout: Duration) -> Option<serde_json::Value> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, timeout).ok()?;
    stream.set_read_timeout(Some(timeout)).ok()?;
    stream.set_write_timeout(Some(timeout)).ok()?;
    let req = format!(
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(req.as_bytes()).ok()?;

    let mut buf: Vec<u8> = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if buf.len() > 262_144 {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let text = String::from_utf8_lossy(&buf);
    let (head, body) = text.split_once("\r\n\r\n")?;
    let first_line = head.lines().next().unwrap_or("");
    let ok = first_line.starts_with("HTTP/1.1 200")
        || first_line.starts_with("HTTP/1.0 200")
        || first_line.starts_with("HTTP/1.1 206");
    if !ok {
        return None;
    }
    serde_json::from_str::<serde_json::Value>(body.trim()).ok()
}

fn is_sonora_health(v: &serde_json::Value) -> bool {
    let ok = v.get("ok").and_then(|x| x.as_bool()).unwrap_or(false);
    let has_marker = v.get("breeze_ready").is_some()
        || v.get("github_repo").is_some()
        || v.get("sfx_ready").is_some();
    ok && has_marker
}

fn check_sonora_health(port: u16) -> bool {
    http_get_json(port, "/api/health", Duration::from_millis(1200))
        .map(|v| is_sonora_health(&v))
        .unwrap_or(false)
}

#[cfg(unix)]
fn find_listener_pid(port: u16) -> Option<u32> {
    let out = Command::new("lsof")
        .args(["-nP", &format!("-iTCP:{port}"), "-sTCP:LISTEN", "-t"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .find_map(|line| line.trim().parse::<u32>().ok())
        .filter(|&pid| pid > 0)
}

#[cfg(not(unix))]
fn find_listener_pid(_port: u16) -> Option<u32> {
    None
}

fn probe_backend_identity(port: u16) -> Option<(u32, u64)> {
    let v = http_get_json(port, "/api/health", Duration::from_millis(1200))?;
    if !is_sonora_health(&v) {
        return None;
    }
    let pid = v
        .get("pid")
        .and_then(|x| x.as_u64())
        .filter(|&p| p > 0 && p <= u32::MAX as u64)
        .map(|p| p as u32)
        .or_else(|| find_listener_pid(port))
        .unwrap_or(0);
    let launcher_pid = v.get("launcher_pid").and_then(|x| x.as_u64()).unwrap_or(0);
    Some((pid, launcher_pid))
}

fn addons_task_active(port: u16) -> Option<bool> {
    if let Some(v) = http_get_json(
        port,
        "/api/local/inference/status",
        Duration::from_millis(1200),
    ) {
        let flash_busy = v
            .get("flash")
            .and_then(|x| x.get("busy"))
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        let addons_busy = v
            .get("addons")
            .and_then(|x| x.get("busy"))
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        let addons_task = v
            .get("addons")
            .and_then(|x| x.get("task"))
            .and_then(|x| x.get("active"))
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        let breeze_busy = v
            .get("breeze")
            .and_then(|x| x.get("busy"))
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        let sfx_busy = v
            .get("sfx")
            .and_then(|x| x.get("busy"))
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        let local_llm_busy = v
            .get("local_llm")
            .and_then(|x| x.get("busy"))
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        return Some(
            flash_busy || addons_busy || addons_task || breeze_busy || sfx_busy || local_llm_busy,
        );
    }
    let v = http_get_json(
        port,
        "/api/local/addons/task-status",
        Duration::from_millis(1200),
    )?;
    v.get("active").and_then(|x| x.as_bool())
}

#[cfg(unix)]
fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    Command::new("/bin/kill")
        .args(["-0", &pid.to_string()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(target_os = "windows")]
fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    Command::new("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/NH"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).contains(&pid.to_string()))
        .unwrap_or(false)
}

#[cfg(all(not(unix), not(target_os = "windows")))]
fn is_pid_alive(_pid: u32) -> bool {
    false
}

#[cfg(unix)]
fn terminate_pid(pid: u32) {
    if pid == 0 || pid == std::process::id() {
        return;
    }
    // Sidecars are spawned in their own process group (process_group(0)); prefer signaling
    // `-pid` so child ffmpeg/audiocpp/llama-server processes also receive SIGTERM, falling
    // back to the individual `pid` if the target is not a process-group leader.
    let group = format!("-{pid}");
    let signaled_group = Command::new("/bin/kill")
        .args(["-TERM", &group])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !signaled_group {
        let _ = Command::new("/bin/kill")
            .args(["-TERM", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

#[cfg(target_os = "windows")]
fn terminate_pid(pid: u32) {
    if pid == 0 || pid == std::process::id() {
        return;
    }
    let _ = Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status();
}

#[cfg(all(not(unix), not(target_os = "windows")))]
fn terminate_pid(_pid: u32) {}

fn wait_port_released(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)) {
            drop(listener);
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn allocate_ephemeral_port() -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("无法分配本地端口: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("无法读取本地端口: {e}"))?
        .port();
    drop(listener);
    Ok(port)
}

/// Probe the bounded fallback range `8788..=8797` declared in `capabilities/default.json`
/// so Tauri 2 window capabilities (startDragging / toggleMaximize) remain granted even when
/// `DEFAULT_PORT` is occupied. Falls back to an ephemeral port only if all 10 are busy.
fn allocate_fallback_port(skip_default: bool) -> Result<u16, String> {
    let start = if skip_default {
        DEFAULT_PORT + 1
    } else {
        DEFAULT_PORT
    };
    for port in start..=FALLBACK_PORT_END {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)) {
            drop(listener);
            return Ok(port);
        }
    }
    allocate_ephemeral_port()
}

fn pick_port() -> Result<(u16, bool), String> {
    if let Some((pid, launcher_pid)) = probe_backend_identity(DEFAULT_PORT) {
        let self_pid = std::process::id();
        let launcher_alive = launcher_pid > 0
            && launcher_pid != self_pid as u64
            && launcher_pid <= u32::MAX as u64
            && is_pid_alive(launcher_pid as u32);
        let task_active = addons_task_active(DEFAULT_PORT);
        match decide_existing_backend(launcher_pid, self_pid, launcher_alive, task_active) {
            ExistingBackendDecision::Adopt => return Ok((DEFAULT_PORT, true)),
            ExistingBackendDecision::AvoidBusyOrphan => {
                // Never kill a backend mid-generation (or of unknown task state): leave it
                // untouched and run our own fresh backend on a bounded fallback local port.
                return Ok((allocate_fallback_port(true)?, false));
            }
            ExistingBackendDecision::ReplaceOrphanIdle => {
                // Stale/orphan backend (e.g. started outside the app or from an older build):
                // terminate gracefully, then reclaim the preferred port for a fresh backend.
                terminate_pid(pid);
                if wait_port_released(DEFAULT_PORT, Duration::from_secs(3)) {
                    return Ok((DEFAULT_PORT, false));
                }
                return Ok((allocate_fallback_port(true)?, false));
            }
        }
    }

    if let Ok(listener) = TcpListener::bind(("127.0.0.1", DEFAULT_PORT)) {
        drop(listener);
        return Ok((DEFAULT_PORT, false));
    }

    Ok((allocate_fallback_port(true)?, false))
}

fn is_real_binary(path: &Path) -> bool {
    path.is_file() && fs::metadata(path).map(|m| m.len() > 1024).unwrap_or(false)
}

fn resolve_data_dir(app: &tauri::AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("Sonora"));
    let _ = fs::create_dir_all(&dir);
    dir
}

fn resolve_bundled_ffmpeg(app: &tauri::AppHandle) -> Option<PathBuf> {
    let bin_name = if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };

    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join(bin_name));
        }
    }
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join(bin_name));
        candidates.push(res_dir.join("resources").join(bin_name));
    }

    candidates.into_iter().find(|p| is_real_binary(p))
}

#[cfg(debug_assertions)]
fn find_dev_project_root() -> Option<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd.clone());
        if let Some(parent) = cwd.parent() {
            roots.push(parent.to_path_buf());
        }
    }
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    if let Some(parent) = manifest_dir.parent() {
        roots.push(parent.to_path_buf());
    }
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors().take(6) {
            roots.push(ancestor.to_path_buf());
        }
    }

    roots.into_iter().find(|dir| dir.join("server.py").is_file())
}

fn build_sidecar_command(
    port: u16,
    data_dir: &Path,
    ffmpeg_bin: Option<&Path>,
) -> Result<(Command, PathBuf), String> {
    let logs_dir = data_dir.join("logs");
    let _ = fs::create_dir_all(&logs_dir);
    let log_path = logs_dir.join("sonora-backend.log");

    let sidecar_name = if cfg!(target_os = "windows") {
        "sonora-backend.exe"
    } else {
        "sonora-backend"
    };

    #[cfg(debug_assertions)]
    let force_dev_python = std::env::var("SONORA_USE_DEV_PYTHON")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    #[cfg(not(debug_assertions))]
    let force_dev_python = false;

    let (mut cmd, using_dev_python) = if !force_dev_python {
        let exe_sibling = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|dir| dir.join(sidecar_name)))
            .filter(|p| is_real_binary(p));

        if let Some(bin_path) = exe_sibling {
            let mut c = Command::new(bin_path);
            c.current_dir(data_dir);
            (c, false)
        } else {
            #[cfg(debug_assertions)]
            {
                if let Some(root) = find_dev_project_root() {
                    (build_python_dev_command(&root), true)
                } else {
                    return Err(format!(
                        "未找到后端可执行文件 ({sidecar_name}) 或源码 server.py，请重新安装 Sonora。"
                    ));
                }
            }
            #[cfg(not(debug_assertions))]
            {
                return Err(format!(
                    "未找到后端可执行文件 ({sidecar_name})，请重新安装 Sonora。"
                ));
            }
        }
    } else {
        #[cfg(debug_assertions)]
        {
            if let Some(root) = find_dev_project_root() {
                (build_python_dev_command(&root), true)
            } else {
                return Err("SONORA_USE_DEV_PYTHON=1 已设置，但未找到 server.py。".to_string());
            }
        }
        #[cfg(not(debug_assertions))]
        {
            unreachable!()
        }
    };

    cmd.env("HOST", "127.0.0.1")
        .env("PORT", port.to_string())
        .env("SONORA_LAUNCHER_PID", std::process::id().to_string())
        .env("PYTHONUNBUFFERED", "1")
        .stdin(Stdio::null());

    if !using_dev_python {
        cmd.env("SONORA_DATA_DIR", data_dir);
    }

    #[cfg(unix)]
    {
        let current_path = std::env::var("PATH").unwrap_or_default();
        let mut parts: Vec<String> = Vec::new();
        for dir in ["/opt/homebrew/bin", "/usr/local/bin"] {
            if !current_path.split(':').any(|p| p == dir) {
                parts.push(dir.to_string());
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            let local_bin = format!("{home}/.local/bin");
            if !current_path.split(':').any(|p| p == local_bin) {
                parts.push(local_bin);
            }
        }
        if !parts.is_empty() {
            if !current_path.is_empty() {
                parts.push(current_path);
            }
            cmd.env("PATH", parts.join(":"));
        }
    }

    if let Some(ffmpeg) = ffmpeg_bin {
        cmd.env("SONORA_FFMPEG_BIN", ffmpeg);
    }

    if let Ok(log_file) = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&log_path)
    {
        if let Ok(err_file) = log_file.try_clone() {
            cmd.stdout(Stdio::from(log_file));
            cmd.stderr(Stdio::from(err_file));
        } else {
            cmd.stdout(Stdio::null());
            cmd.stderr(Stdio::null());
        }
    } else {
        cmd.stdout(Stdio::null());
        cmd.stderr(Stdio::null());
    }

    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // Put the backend (and every engine / ffmpeg it spawns) in its own process group so the
        // desktop shell can terminate the whole tree on quit without touching unrelated processes.
        cmd.process_group(0);
    }

    Ok((cmd, log_path))
}

#[cfg(debug_assertions)]
fn build_python_dev_command(project_root: &Path) -> Command {
    let venv_python = if cfg!(target_os = "windows") {
        project_root.join(".venv").join("Scripts").join("python.exe")
    } else {
        project_root.join(".venv").join("bin").join("python")
    };

    let python_exe = if venv_python.is_file() {
        venv_python
    } else if cfg!(target_os = "windows") {
        PathBuf::from("python")
    } else {
        PathBuf::from("python3")
    };

    let mut cmd = Command::new(python_exe);
    cmd.arg(project_root.join("server.py"))
        .current_dir(project_root);
    cmd
}

fn show_splash_error(app: &tauri::AppHandle, title: &str, detail: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let title_js = serde_json::to_string(title).unwrap_or_else(|_| "\"启动失败\"".to_string());
        let detail_js = serde_json::to_string(detail).unwrap_or_else(|_| "\"\"".to_string());
        let script = format!(
            "if (window.__sonoraShowError) {{ window.__sonoraShowError({title_js}, {detail_js}); }}"
        );
        let _ = window.eval(&script);
    }
}

fn launch_backend_and_navigate(app: tauri::AppHandle, sidecar_state: SidecarState) {
    let (port, already_running) = match pick_port() {
        Ok(res) => res,
        Err(err) => {
            show_splash_error(&app, "Sonora 端口初始化失败", &err);
            return;
        }
    };

    sidecar_state.app_port.store(port, Ordering::SeqCst);
    let app_url_str = format!("http://127.0.0.1:{port}/?desktop=1");

    if already_running {
        if let (Some(window), Ok(url)) = (app.get_webview_window("main"), Url::parse(&app_url_str))
        {
            let _ = window.navigate(url);
        }
        return;
    }

    let data_dir = resolve_data_dir(&app);
    let ffmpeg_bin = resolve_bundled_ffmpeg(&app);

    let (mut cmd, log_path) = match build_sidecar_command(
        port,
        &data_dir,
        ffmpeg_bin.as_deref(),
    ) {
        Ok(pair) => pair,
        Err(err) => {
            show_splash_error(&app, "Sonora 后端未就绪", &err);
            return;
        }
    };

    match cmd.spawn() {
        Ok(child) => sidecar_state.set(child),
        Err(err) => {
            show_splash_error(
                &app,
                "无法启动 Sonora 后端进程",
                &format!("{err}\n日志路径: {}", log_path.display()),
            );
            return;
        }
    }

    let deadline = Instant::now() + Duration::from_secs(HEALTH_POLL_TIMEOUT_SECS);
    while Instant::now() < deadline {
        if check_sonora_health(port) {
            if let (Some(window), Ok(url)) =
                (app.get_webview_window("main"), Url::parse(&app_url_str))
            {
                let _ = window.eval("window.__sonoraBeginExit && window.__sonoraBeginExit()");
                std::thread::sleep(Duration::from_millis(260));
                let _ = window.navigate(url);
            }
            return;
        }

        if let Ok(mut guard) = sidecar_state.child.lock() {
            if let Some(child) = guard.as_mut() {
                if let Ok(Some(status)) = child.try_wait() {
                    show_splash_error(
                        &app,
                        "Sonora 后端进程提前退出",
                        &format!(
                            "退出状态: {status}\n请查看日志: {}",
                            log_path.display()
                        ),
                    );
                    return;
                }
            }
        }

        std::thread::sleep(Duration::from_millis(HEALTH_POLL_INTERVAL_MS));
    }

    show_splash_error(
        &app,
        "Sonora 后端启动超时",
        &format!(
            "在 {HEALTH_POLL_TIMEOUT_SECS} 秒内未收到 http://127.0.0.1:{port}/api/health 响应。\n请查看日志: {}",
            log_path.display()
        ),
    );
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sidecar_state = SidecarState::default();
    let setup_sidecar = sidecar_state.clone();
    let exit_sidecar = sidecar_state.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(sidecar_state)
        .setup(move |app| {
            let nav_handle = app.handle().clone();
            let new_win_handle = app.handle().clone();
            let nav_port = setup_sidecar.app_port.clone();
            let new_win_port = setup_sidecar.app_port.clone();

            let mut builder = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::App("index.html".into()),
            )
            .title("Sonora")
            .inner_size(1380.0, 880.0)
            // Supersedes f1ead3c (1340x780) so 13" MacBook default 1280x800 fits onscreen;
            // all 19 views/drawers verified zero clipping/overflow at 1024x680 on 2026-12-22.
            .min_inner_size(1024.0, 680.0)
            .center()
            .background_color(Color(20, 17, 13, 255))
            .on_navigation(move |url| {
                let allowed_port = nav_port.load(Ordering::SeqCst);
                if is_local_url_for_port(url, allowed_port) {
                    return true;
                }
                if matches!(url.scheme(), "http" | "https") {
                    let _ = nav_handle.opener().open_url(url.as_str(), None::<&str>);
                }
                // Never let the webview navigate to other local ports or unknown custom schemes.
                false
            })
            .on_new_window(move |url, _features| {
                let allowed_port = new_win_port.load(Ordering::SeqCst);
                if matches!(url.scheme(), "http" | "https") && !is_local_url_for_port(&url, allowed_port) {
                    let _ = new_win_handle.opener().open_url(url.as_str(), None::<&str>);
                }
                NewWindowResponse::Deny
            });

            #[cfg(target_os = "macos")]
            {
                builder = builder
                    .title_bar_style(TitleBarStyle::Overlay)
                    .hidden_title(true)
                    .theme(Some(Theme::Dark));
            }

            #[cfg(not(target_os = "macos"))]
            {
                builder = builder.decorations(true).theme(Some(Theme::Dark));
            }

            let window = builder.build()?;
            let close_sidecar = setup_sidecar.clone();
            window.on_window_event(move |event| {
                if matches!(event, WindowEvent::Destroyed) {
                    close_sidecar.stop();
                }
            });

            let boot_handle = app.handle().clone();
            let boot_sidecar = setup_sidecar.clone();
            std::thread::spawn(move || {
                launch_backend_and_navigate(boot_handle, boot_sidecar);
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Sonora Tauri application");

    app.run(move |_app_handle, event| {
        if matches!(event, RunEvent::Exit) {
            exit_sidecar.stop();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_local_url() {
        let local_urls = [
            "http://127.0.0.1:8788/?desktop=1",
            "http://localhost:8788/api/health",
            "tauri://localhost/index.html",
            "about:blank",
            "blob:http://127.0.0.1:8788/abc",
        ];
        for raw in local_urls {
            let url = Url::parse(raw).expect("valid url");
            assert!(is_local_url_for_port(&url, DEFAULT_PORT), "expected local URL: {raw}");
        }

        let external_urls = [
            "https://github.com/muee91/sonora",
            "https://aistudio.google.com/apikey",
            "http://example.com/",
            // Other localhost ports and unknown schemes must not be treated as the app origin.
            "http://127.0.0.1:9999/",
            "http://localhost:3000/",
            "file:///etc/passwd",
            "custom-scheme://evil/",
        ];
        for raw in external_urls {
            let url = Url::parse(raw).expect("valid url");
            assert!(!is_local_url_for_port(&url, DEFAULT_PORT), "expected external URL: {raw}");
        }
        let url = Url::parse("http://127.0.0.1:9001/").expect("valid url");
        assert!(is_local_url_for_port(&url, 9001));
        assert!(!is_local_url_for_port(&url, 8788));
    }

    #[test]
    fn test_decide_existing_backend_policy() {
        // Live sibling app launcher owns the backend -> share it.
        assert_eq!(
            decide_existing_backend(4242, 9999, true, Some(true)),
            ExistingBackendDecision::Adopt
        );
        // Idle orphan -> replace gracefully.
        assert_eq!(
            decide_existing_backend(4242, 9999, false, Some(false)),
            ExistingBackendDecision::ReplaceOrphanIdle
        );
        // Busy orphan -> never kill; use another port.
        assert_eq!(
            decide_existing_backend(4242, 9999, false, Some(true)),
            ExistingBackendDecision::AvoidBusyOrphan
        );
        // Unknown task state fails safe (no kill).
        assert_eq!(
            decide_existing_backend(4242, 9999, false, None),
            ExistingBackendDecision::AvoidBusyOrphan
        );
        // Backend with no launcher metadata (standalone/old build) is never adopted.
        assert_eq!(
            decide_existing_backend(0, 9999, true, Some(false)),
            ExistingBackendDecision::ReplaceOrphanIdle
        );
        // A launcher PID equal to ourselves is never treated as a sibling.
        assert_eq!(
            decide_existing_backend(9999, 9999, true, Some(true)),
            ExistingBackendDecision::AvoidBusyOrphan
        );
    }

    #[test]
    fn test_http_get_json_reads_local_health_payload() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind fake backend");
        let port = listener.local_addr().expect("addr").port();
        let server = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut req = [0u8; 1024];
                let _ = stream.read(&mut req);
                let body = r#"{"ok":true,"breeze_ready":false,"pid":4321,"launcher_pid":8765}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });
        let v = http_get_json(port, "/api/health", Duration::from_secs(2)).expect("health json");
        assert!(is_sonora_health(&v));
        assert_eq!(v.get("pid").and_then(|x| x.as_u64()), Some(4321));
        assert_eq!(v.get("launcher_pid").and_then(|x| x.as_u64()), Some(8765));
        server.join().expect("fake server thread");
    }

    #[test]
    fn test_allocate_ephemeral_port_returns_nonzero_port() {
        let port = allocate_ephemeral_port().expect("ephemeral port");
        assert!(port > 0);
    }

    #[test]
    fn test_allocate_fallback_port_uses_capability_range() {
        let port = allocate_fallback_port(true).expect("fallback port");
        assert!(
            (DEFAULT_PORT + 1..=FALLBACK_PORT_END).contains(&port),
            "expected port in {}..={}, got {port}",
            DEFAULT_PORT + 1,
            FALLBACK_PORT_END
        );
    }
}

