// First-run setup — TradeClip AI "full" install.
//
// The v0.1.0 installer only contains the app shell + the bundled
// ffmpeg.exe. Everything heavy is fetched ONCE, automatically, the first
// time the app runs (or on demand from the setup screen) — the user never
// runs a manual install command:
//
//   1. Python 3.12 embeddable runtime (python.org, ~10.6 MB zip) into
//      <app-data>/python-runtime/, then get-pip.py, then pip install of
//      the MINIMAL package set (python/requirements-runtime*.txt).
//   2. FFmpeg, only if the bundled ffmpeg.exe is missing (dev builds).
//   3. TTS / whisper models from Hugging Face, per python/setup_manifest.json
//      (verified file names + sizes, 2026-11-29). VieNeu int8 + codec are
//      required; faster-whisper base is default-selected; Korva and VieNeu
//      fp32 are opt-in.
//
// Progress is reported to the frontend through the `setup-progress` event:
//   { stage, label, file, done_bytes, total_bytes, percent, done }
//
// Sizes / checksums: model files are verified by exact size (Hugging
// Face publishes no per-file SHA-256 through the endpoints used — see the
// manifest notes). The Python embeddable zip and the FFmpeg zip DO have
// SHA-256 pins, measured from the real downloads on 2026-11-29.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

use crate::{app_data_dir, find_bridge_file, find_ffmpeg, find_python_runtime, models_dir};

/// The verified download manifest (python/setup_manifest.json), embedded
/// at compile time so the setup works from the installed app without
/// depending on a resource file being present.
pub const MANIFEST_JSON: &str = include_str!("../../python/setup_manifest.json");

/// The pip requirements files, embedded at compile time.
/// FIX 2026-11-30: the setup used to look for requirements-runtime.txt
/// as a bundled resource file (resource_dir/python/...), but on a real
/// installed Windows build that path does not exist — Tauri lays bundled
/// resources out differently than the code assumed — so the first-run
/// setup failed at "Đang cài pip" with "Không tìm thấy file
/// requirements-runtime.txt trong bản cài". Embedding the (tiny) files
/// removes the runtime path dependency entirely.
const REQUIREMENTS_TXT: &str = include_str!("../../python/requirements-runtime.txt");
const REQUIREMENTS_NODEPS_TXT: &str = include_str!("../../python/requirements-runtime-nodeps.txt");

const PACKAGES_MARKER: &str = ".tradeclip-packages-installed";

// ---------------------------------------------------------------------------
// Manifest types (must match python/setup_manifest.json)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct AssetSpec {
    pub url: String,
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct PythonSpec {
    pub version: String,
    pub embeddable: AssetSpec,
    pub get_pip: AssetSpec,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct PipSpec {
    pub requirements: String,
    pub requirements_no_deps: String,
    #[serde(default)]
    pub estimated_download_bytes: u64,
    #[serde(default)]
    pub estimated_installed_bytes: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct FfmpegSpec {
    pub label: String,
    pub url: String,
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub sha256: Option<String>,
    pub exe: ExeSpec,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct ExeSpec {
    pub name: String,
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct FileSpec {
    pub name: String,
    #[serde(default)]
    pub subpath: String,
    pub dest: String,
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct ModelGroup {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub default_selected: bool,
    #[serde(default)]
    pub via: Option<String>,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub dest_dir: Option<String>,
    #[serde(default)]
    pub files: Vec<FileSpec>,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct Manifest {
    pub version: u32,
    pub python: PythonSpec,
    pub pip: PipSpec,
    pub ffmpeg: FfmpegSpec,
    #[serde(default)]
    pub models: Vec<ModelGroup>,
}

pub fn load_manifest() -> Result<Manifest, String> {
    serde_json::from_str(MANIFEST_JSON).map_err(|e| format!("Manifest setup lỗi: {}", e))
}

// ---------------------------------------------------------------------------
// Progress events
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct SetupProgress {
    pub stage: String,
    pub label: String,
    #[serde(default)]
    pub file: String,
    pub done_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    #[serde(default)]
    pub done: bool,
}

fn emit(app: &AppHandle, p: SetupProgress) {
    let _ = app.emit("setup-progress", p);
}

fn emit_stage(app: &AppHandle, stage: &str, label: &str, done: bool) {
    emit(
        app,
        SetupProgress {
            stage: stage.to_string(),
            label: label.to_string(),
            file: String::new(),
            done_bytes: if done { 1 } else { 0 },
            total_bytes: 1,
            percent: if done { 100.0 } else { 0.0 },
            done,
        },
    );
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

fn file_size_ok(path: &Path, expected: Option<u64>) -> bool {
    match (fs::metadata(path), expected) {
        (Ok(m), Some(n)) => m.len() == n,
        (Ok(m), None) => m.len() > 0,
        _ => false,
    }
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut f, &mut hasher).map_err(|e| e.to_string())?;
    Ok(hex_encode(hasher.finalize()))
}

fn hex_encode(bytes: impl AsRef<[u8]>) -> String {
    bytes
        .as_ref()
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect()
}

/// Download a URL to `dest` (via a .part file + atomic rename), verifying
/// size and SHA-256 when the manifest pins them. Emits progress events.
/// Skips the download when the destination already exists and verifies.
async fn download_file(
    client: &reqwest::Client,
    app: &AppHandle,
    stage: &str,
    url: &str,
    dest: &Path,
    expected_size: Option<u64>,
    expected_sha256: Option<&str>,
) -> Result<(), String> {
    if dest.is_file() && file_size_ok(dest, expected_size) {
        if let Some(want) = expected_sha256 {
            if sha256_file(dest).map(|h| h == want).unwrap_or(false) {
                return Ok(());
            }
        } else {
            return Ok(());
        }
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let part = dest.with_extension("part");
    let label = dest
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| url.to_string());
    let total = expected_size.unwrap_or(0);

    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Không tải được {}: {}", url, e))?;
    if !resp.status().is_success() {
        return Err(format!("Tải {} thất bại: HTTP {}", url, resp.status()));
    }
    let total = resp
        .content_length()
        .or(Some(total))
        .filter(|n| *n > 0)
        .unwrap_or(total);

    let mut file = fs::File::create(&part).map_err(|e| e.to_string())?;
    // chunk() needs no extra reqwest feature (unlike bytes_stream()).
    let mut done: u64 = 0;
    let mut last_emit: u64 = 0;
    loop {
        let chunk = resp
            .chunk()
            .await
            .map_err(|e| format!("Lỗi khi tải {}: {}", url, e))?;
        let Some(chunk) = chunk else { break };
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        if done - last_emit >= 262_144 || done == total {
            last_emit = done;
            emit(
                app,
                SetupProgress {
                    stage: stage.to_string(),
                    label: label.clone(),
                    file: label.clone(),
                    done_bytes: done,
                    total_bytes: total,
                    percent: if total > 0 {
                        (done as f64 / total as f64) * 100.0
                    } else {
                        0.0
                    },
                    done: false,
                },
            );
        }
    }
    drop(file);

    if let Some(n) = expected_size {
        let actual = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        if actual != n {
            let _ = fs::remove_file(&part);
            return Err(format!(
                "File {} tải về sai kích thước (được {} byte, cần {} byte) — thử lại sau.",
                label, actual, n
            ));
        }
    }
    if let Some(want) = expected_sha256 {
        let actual = sha256_file(&part)?;
        if actual != want {
            let _ = fs::remove_file(&part);
            return Err(format!(
                "File {} sai mã kiểm tra (SHA-256 không khớp) — file tải về có thể đã bị thay đổi, đã xóa và dừng lại.",
                label
            ));
        }
    }
    fs::rename(&part, dest).map_err(|e| e.to_string())?;
    emit(
        app,
        SetupProgress {
            stage: stage.to_string(),
            label: label.clone(),
            file: label,
            done_bytes: total,
            total_bytes: total,
            percent: 100.0,
            done: false,
        },
    );
    Ok(())
}

/// Extract a zip archive, refusing entries that would escape `dest`
/// (zip-slip protection).
fn extract_zip(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let file = fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let dest_canon = dest
        .canonicalize()
        .unwrap_or_else(|_| dest.to_path_buf());
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().to_string();
        // Lexically resolve `.` / `..` BEFORE the containment check: a
        // path that does not exist yet cannot be canonicalized, and a
        // raw "dest/../../evil" join still starts_with dest lexically.
        let target = lexical_normalize(&dest_canon.join(&name));
        if !target.starts_with(&dest_canon) {
            return Err(format!("File zip chứa đường dẫn không an toàn: {}", name));
        }
        if entry.is_dir() {
            fs::create_dir_all(&target).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out = fs::File::create(&target).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Lexically normalise a path (resolve `.` and `..` without touching
/// the filesystem) so a zip-slip check works on not-yet-existing paths.
fn lexical_normalize(path: &Path) -> PathBuf {
    use std::path::Component;
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

async fn run_command(
    program: &Path,
    args: &[String],
    envs: &[(&str, String)],
) -> Result<String, String> {
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args);
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let out = cmd
        .output()
        .await
        .map_err(|e| format!("Không chạy được {}: {}", program.display(), e))?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    if !out.status.success() {
        let tail: String = format!("{}{}", stdout, stderr)
            .lines()
            .rev()
            .take(5)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect::<Vec<_>>()
            .join("\n");
        return Err(format!(
            "Lệnh thất bại (mã {}): {}",
            out.status.code().unwrap_or(-1),
            if tail.trim().is_empty() {
                "không có thông báo lỗi".to_string()
            } else {
                tail
            }
        ));
    }
    Ok(stdout)
}

// ---------------------------------------------------------------------------
// Status: what is still missing
// ---------------------------------------------------------------------------

fn python_exe_name() -> &'static str {
    if cfg!(windows) {
        "python.exe"
    } else {
        "bin/python3"
    }
}

fn python_runtime_dir(app: &AppHandle) -> Option<PathBuf> {
    app_data_dir(app).map(|d| d.join("python-runtime"))
}

fn packages_marker(app: &AppHandle) -> Option<PathBuf> {
    python_runtime_dir(app).map(|d| d.join(PACKAGES_MARKER))
}

fn packages_installed(app: &AppHandle) -> bool {
    packages_marker(app)
        .map(|p| p.is_file())
        .unwrap_or(false)
}

fn codec_present(models: &Path) -> bool {
    // The MOSS codec lives in the HF cache (HF_HOME=<models>/hf-cache).
    let cache = models.join("hf-cache");
    if !cache.is_dir() {
        return false;
    }
    // Walk a bounded depth looking for the codec's largest marker file.
    fn walk(dir: &Path, depth: u8) -> bool {
        if depth == 0 {
            return false;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return false;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                if walk(&p, depth - 1) {
                    return true;
                }
            } else if p.file_name().map(|n| n == "moss_audio_tokenizer_decode_full.onnx")
                .unwrap_or(false)
            {
                return true;
            }
        }
        false
    }
    walk(&cache, 6)
}

fn group_present(models: &Path, group: &ModelGroup) -> (bool, u64, u64) {
    // Returns (present, present_bytes, total_bytes).
    if group.via.as_deref() == Some("hf_hub") {
        let total: u64 = group.files.iter().filter_map(|f| f.size_bytes).sum();
        let present = codec_present(models);
        return (present, if present { total } else { 0 }, total);
    }
    let mut present_bytes: u64 = 0;
    let mut total_bytes: u64 = 0;
    let mut all = true;
    for f in &group.files {
        let n = f.size_bytes.unwrap_or(0);
        total_bytes += n;
        let dest = models.join(&f.dest);
        if file_size_ok(&dest, f.size_bytes) {
            present_bytes += n;
        } else {
            all = false;
        }
    }
    (all, present_bytes, total_bytes)
}

#[tauri::command]
pub async fn setup_status(app: AppHandle) -> Result<serde_json::Value, String> {
    let manifest = load_manifest()?;
    let models = models_dir(&app);
    let ffmpeg = find_ffmpeg(&app);
    let python = find_python_runtime(&app);
    let pkgs = packages_installed(&app);

    let mut stages: Vec<serde_json::Value> = Vec::new();
    let mut remaining: u64 = 0;
    let mut needs_setup = false;

    // Stage: Python runtime + packages.
    let py_missing = python.is_none();
    let py_bytes = if py_missing {
        manifest
            .python
            .embeddable
            .size_bytes
            .unwrap_or(0)
            + manifest.python.get_pip.size_bytes.unwrap_or(0)
            + if pkgs {
                0
            } else {
                manifest.pip.estimated_download_bytes
            }
    } else if !pkgs {
        manifest.pip.estimated_download_bytes
    } else {
        0
    };
    if py_missing || !pkgs {
        needs_setup = true;
        remaining += py_bytes;
    }
    stages.push(serde_json::json!({
        "id": "python",
        "label": format!("Python {} + thư viện (onnxruntime, faster-whisper, VieNeu, Korva)", manifest.python.version),
        "required": true,
        "bytes": py_bytes,
        "done": !py_missing && pkgs,
    }));

    // Stage: FFmpeg (bundled in the installer; download only if missing).
    let ff_missing = ffmpeg.is_none();
    let ff_bytes = if ff_missing {
        manifest.ffmpeg.size_bytes.unwrap_or(0)
    } else {
        0
    };
    if ff_missing {
        needs_setup = true;
        remaining += ff_bytes;
    }
    stages.push(serde_json::json!({
        "id": "ffmpeg",
        "label": "FFmpeg (cắt/ghép video)",
        "required": true,
        "bytes": ff_bytes,
        "done": !ff_missing,
    }));

    // Stages: model groups.
    let mut model_status = serde_json::Map::new();
    for group in &manifest.models {
        let (present, present_bytes, total_bytes) = group_present(&models, group);
        let wanted = group.required || group.default_selected;
        if wanted && !present {
            needs_setup = true;
            remaining += total_bytes.saturating_sub(present_bytes);
        }
        model_status.insert(
            group.id.clone(),
            serde_json::json!({
                "label": group.label,
                "required": group.required,
                "default_selected": group.default_selected,
                "present": present,
                "present_bytes": present_bytes,
                "total_bytes": total_bytes,
            }),
        );
        stages.push(serde_json::json!({
            "id": group.id,
            "label": group.label,
            "required": group.required,
            "bytes": total_bytes.saturating_sub(present_bytes),
            "done": present,
        }));
    }

    Ok(serde_json::json!({
        "needs_setup": needs_setup,
        "ffmpeg": {
            "present": ffmpeg.is_some(),
            "path": ffmpeg.map(|p| p.to_string_lossy().into_owned()),
        },
        "python_runtime": {
            "present": python.is_some(),
            "path": python.map(|p| p.to_string_lossy().into_owned()),
        },
        "packages": { "installed": pkgs },
        "models": model_status,
        "models_dir": models.to_string_lossy(),
        "remaining_download_bytes": remaining,
        "stages": stages,
    }))
}

// ---------------------------------------------------------------------------
// Run: download + install the requested stages
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn setup_run(app: AppHandle, stages: Vec<String>) -> Result<serde_json::Value, String> {
    let manifest = load_manifest()?;
    let client = reqwest::Client::builder()
        .user_agent("TradeClip-AI-Setup/1.0")
        .build()
        .map_err(|e| e.to_string())?;
    let models = models_dir(&app);
    let app_data = app_data_dir(&app)
        .ok_or_else(|| "Không xác định được thư mục dữ liệu của app.".to_string())?;

    // If the caller sends no stage list, take the missing required /
    // default-selected stages (in dependency order).
    let wanted: Vec<String> = if stages.is_empty() {
        let status = setup_status(app.clone()).await?;
        let mut v: Vec<String> = Vec::new();
        if let Some(list) = status.get("stages").and_then(|s| s.as_array()) {
            for s in list {
                let done = s.get("done").and_then(|d| d.as_bool()).unwrap_or(false);
                let required = s
                    .get("required")
                    .and_then(|d| d.as_bool())
                    .unwrap_or(false);
                let id = s
                    .get("id")
                    .and_then(|i| i.as_str())
                    .unwrap_or("")
                    .to_string();
                if !done && (required || id == "whisper_base") {
                    v.push(id);
                }
            }
        }
        v
    } else {
        stages
    };

    let mut done_stages: Vec<String> = Vec::new();
    // Fixed dependency order: python first, then ffmpeg, then models.
    let order = [
        "python",
        "ffmpeg",
        "vienu_int8",
        "vienu_codec",
        "whisper_base",
        "korva",
        "vienu_fp32",
    ];
    for stage in order {
        if !wanted.iter().any(|w| w == stage) {
            continue;
        }
        match stage {
            "python" => {
                install_python(&client, &app, &manifest, &app_data).await?;
            }
            "ffmpeg" => {
                install_ffmpeg(&client, &app, &manifest, &app_data).await?;
            }
            _ => {
                let group = manifest
                    .models
                    .iter()
                    .find(|g| g.id == stage)
                    .ok_or_else(|| format!("Không rõ bước cài đặt: {}", stage))?;
                install_model_group(&client, &app, &manifest, group, &models).await?;
            }
        }
        done_stages.push(stage.to_string());
        emit_stage(&app, stage, &format!("Đã xong: {}", stage), true);
    }

    // Final self-check: run the bundled bridge --check with the new runtime.
    let mut bridge_check = serde_json::Value::Null;
    if let (Some(py), Some(bridge)) =
        (find_python_runtime(&app), find_bridge_file(&app, "tts_bridge.py"))
    {
        let envs: Vec<(&str, String)> = vec![
            ("TRADECLIP_MODEL_DIR", models.to_string_lossy().into_owned()),
            (
                "HF_HOME",
                models.join("hf-cache").to_string_lossy().into_owned(),
            ),
            ("HF_HUB_OFFLINE", "1".to_string()),
        ];
        let args = vec![
            bridge.to_string_lossy().into_owned(),
            "--check".to_string(),
        ];
        if let Ok(out) = run_command(&py, &args, &envs).await {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&out) {
                bridge_check = v;
            }
        }
    }

    let status = setup_status(app.clone()).await?;
    Ok(serde_json::json!({
        "ok": true,
        "stages_done": done_stages,
        "bridge_check": bridge_check,
        "status": status,
    }))
}

// --- stage: Python embeddable + pip packages -------------------------------

async fn install_python(
    client: &reqwest::Client,
    app: &AppHandle,
    manifest: &Manifest,
    app_data: &Path,
) -> Result<(), String> {
    let runtime = app_data.join("python-runtime");
    let exe = runtime.join(python_exe_name());
    let cache = app_data.join("cache");
    fs::create_dir_all(&cache).map_err(|e| e.to_string())?;

    if !exe.is_file() {
        emit_stage(app, "python", "Đang tải Python 3.12 (embeddable, ~10,6 MB)…", false);
        let zip = cache.join("python-embed.zip");
        download_file(
            client,
            app,
            "python",
            &manifest.python.embeddable.url,
            &zip,
            manifest.python.embeddable.size_bytes,
            manifest.python.embeddable.sha256.as_deref(),
        )
        .await?;
        emit_stage(app, "python", "Đang giải nén Python…", false);
        if runtime.is_dir() {
            let _ = fs::remove_dir_all(&runtime);
        }
        extract_zip(&zip, &runtime)?;
        let _ = fs::remove_file(&zip);
        // Enable `site` so pip-installed packages are importable:
        // the embeddable distribution ships python312._pth with
        // "#import site" commented out.
        let pth = runtime.join("python312._pth");
        if pth.is_file() {
            let text = fs::read_to_string(&pth).map_err(|e| e.to_string())?;
            if text.contains("#import site") {
                let fixed = text.replace("#import site", "import site");
                fs::write(&pth, fixed).map_err(|e| e.to_string())?;
            }
        }
        if !exe.is_file() {
            return Err("Giải nén Python xong nhưng không thấy python.exe.".into());
        }
    }

    // get-pip + pip install (only when the marker is missing).
    if !packages_installed(app) {
        emit_stage(app, "python", "Đang tải get-pip.py…", false);
        let get_pip = cache.join("get-pip.py");
        download_file(
            client,
            app,
            "python",
            &manifest.python.get_pip.url,
            &get_pip,
            manifest.python.get_pip.size_bytes,
            manifest.python.get_pip.sha256.as_deref(),
        )
        .await?;
        emit_stage(
            app,
            "python",
            "Đang cài pip (lần đầu, có thể mất 1–2 phút)…",
            false,
        );
        run_command(
            &exe,
            &[get_pip.to_string_lossy().into_owned()],
            &[],
        )
        .await
        .map_err(|e| format!("Cài pip thất bại: {}", e))?;

        // FIX 2026-11-30: requirements are embedded in the binary (see
        // REQUIREMENTS_TXT above) instead of read from the bundled
        // python/ folder — on the installed Windows build that folder is
        // not where the old code looked, so setup failed here with
        // "Không tìm thấy file requirements-runtime.txt trong bản cài".
        // Write the embedded files to app-data and install from there.
        let req_dir = app_data_dir(app)
            .ok_or_else(|| "Không xác định được thư mục dữ liệu của app.".to_string())?
            .join("setup");
        fs::create_dir_all(&req_dir).map_err(|e| e.to_string())?;
        fs::write(req_dir.join("requirements-runtime.txt"), REQUIREMENTS_TXT)
            .map_err(|e| e.to_string())?;
        fs::write(
            req_dir.join("requirements-runtime-nodeps.txt"),
            REQUIREMENTS_NODEPS_TXT,
        )
        .map_err(|e| e.to_string())?;
        emit_stage(
            app,
            "python",
            "Đang cài thư viện (onnxruntime, faster-whisper, Pillow…) — ~117 MB…",
            false,
        );
        let req = req_dir.join("requirements-runtime.txt");
        run_command(
            &exe,
            &[
                "-m".to_string(),
                "pip".to_string(),
                "install".to_string(),
                "--disable-pip-version-check".to_string(),
                "-r".to_string(),
                req.to_string_lossy().into_owned(),
            ],
            &[],
        )
        .await
        .map_err(|e| format!("Cài thư viện Python thất bại: {}", e))?;
        emit_stage(
            app,
            "python",
            "Đang cài VieNeu / Korva / faster-whisper (không kéo thêm phụ thuộc)…",
            false,
        );
        let req_nd = req_dir.join("requirements-runtime-nodeps.txt");
        run_command(
            &exe,
            &[
                "-m".to_string(),
                "pip".to_string(),
                "install".to_string(),
                "--disable-pip-version-check".to_string(),
                "--no-deps".to_string(),
                "-r".to_string(),
                req_nd.to_string_lossy().into_owned(),
            ],
            &[],
        )
        .await
        .map_err(|e| format!("Cài SDK giọng đọc thất bại: {}", e))?;

        fs::write(runtime.join(PACKAGES_MARKER), "1").map_err(|e| e.to_string())?;
    }
    Ok(())
}

// --- stage: FFmpeg (only when the bundled copy is missing) -----------------

async fn install_ffmpeg(
    client: &reqwest::Client,
    app: &AppHandle,
    manifest: &Manifest,
    app_data: &Path,
) -> Result<(), String> {
    if find_ffmpeg(app).is_some() {
        return Ok(());
    }
    let bin = app_data.join("bin");
    fs::create_dir_all(&bin).map_err(|e| e.to_string())?;
    let cache = app_data.join("cache");
    fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    emit_stage(app, "ffmpeg", "Đang tải FFmpeg (LGPL, ~114 MB)…", false);
    let zip = cache.join("ffmpeg-essentials.zip");
    download_file(
        client,
        app,
        "ffmpeg",
        &manifest.ffmpeg.url,
        &zip,
        manifest.ffmpeg.size_bytes,
        manifest.ffmpeg.sha256.as_deref(),
    )
    .await?;
    emit_stage(app, "ffmpeg", "Đang giải nén ffmpeg.exe…", false);
    let tmp = cache.join("ffmpeg-extract");
    if tmp.is_dir() {
        let _ = fs::remove_dir_all(&tmp);
    }
    extract_zip(&zip, &tmp)?;
    // The archive contains ffmpeg-*/bin/ffmpeg.exe (versioned top folder).
    let mut found: Option<PathBuf> = None;
    fn walk(dir: &Path, depth: u8, out: &mut Option<PathBuf>) {
        if depth == 0 || out.is_some() {
            return;
        }
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() {
                    walk(&p, depth - 1, out);
                } else if p.file_name().map(|n| n == "ffmpeg.exe").unwrap_or(false) {
                    *out = Some(p);
                    return;
                }
            }
        }
    }
    walk(&tmp, 4, &mut found);
    let src = found.ok_or_else(|| "Không thấy ffmpeg.exe trong bản tải về.".to_string())?;
    let dest = bin.join("ffmpeg.exe");
    fs::copy(&src, &dest).map_err(|e| e.to_string())?;
    let _ = fs::remove_dir_all(&tmp);
    let _ = fs::remove_file(&zip);
    if !file_size_ok(&dest, manifest.ffmpeg.exe.size_bytes) {
        let _ = fs::remove_file(&dest);
        return Err("ffmpeg.exe tải về sai kích thước — đã xóa, thử lại sau.".into());
    }
    if let Some(want) = manifest.ffmpeg.exe.sha256.as_deref() {
        if sha256_file(&dest)? != want {
            let _ = fs::remove_file(&dest);
            return Err("ffmpeg.exe sai mã kiểm tra (SHA-256) — đã xóa, thử lại sau.".into());
        }
    }
    Ok(())
}

// --- stage: one model group ------------------------------------------------

async fn install_model_group(
    client: &reqwest::Client,
    app: &AppHandle,
    manifest: &Manifest,
    group: &ModelGroup,
    models: &Path,
) -> Result<(), String> {
    if group.via.as_deref() == Some("hf_hub") {
        return install_codec_via_hf_hub(client, app, manifest, group, models).await;
    }
    let base = group
        .base_url
        .as_deref()
        .ok_or_else(|| format!("Nhóm model {} thiếu base_url.", group.id))?;
    for f in &group.files {
        let url = if f.subpath.is_empty() {
            format!("{}/{}", base.trim_end_matches('/'), f.name)
        } else {
            format!(
                "{}/{}/{}",
                base.trim_end_matches('/'),
                f.subpath.trim_matches('/'),
                f.name
            )
        };
        let dest = models.join(&f.dest);
        download_file(
            client,
            app,
            &group.id,
            &url,
            &dest,
            f.size_bytes,
            f.sha256.as_deref(),
        )
        .await?;
    }
    Ok(())
}

/// The MOSS codec cannot be downloaded as plain files: the vieneu SDK
/// only finds it through hf_hub_download, so the setup pre-seeds it into
/// the HF cache with the embedded Python (huggingface_hub is a direct
/// dependency of the vieneu SDK, so it is present in the runtime).
async fn install_codec_via_hf_hub(
    client: &reqwest::Client,
    app: &AppHandle,
    manifest: &Manifest,
    group: &ModelGroup,
    models: &Path,
) -> Result<(), String> {
    let _ = client;
    let _ = manifest;
    if codec_present(models) {
        return Ok(());
    }
    let Some(python) = find_python_runtime(app) else {
        return Err("Chưa có Python runtime — cài Python trước rồi mới tải codec giọng đọc.".into());
    };
    let hf_home = models.join("hf-cache");
    let repo = group
        .base_url
        .as_deref()
        .unwrap_or("OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano-ONNX");
    let mut files = String::new();
    for f in &group.files {
        // Emit plain Python literals: ('name', 123) or ('name', None).
        let size = f
            .size_bytes
            .map(|n| n.to_string())
            .unwrap_or_else(|| "None".to_string());
        files.push_str(&format!("    ({:?}, {}),\n", f.name, size));
    }
    // A tiny inline script (no file written): download each codec file
    // into the HF cache, then verify sizes.
    let script = format!(
        "import os, sys\n\
         from huggingface_hub import hf_hub_download\n\
         files = [\n{files}]\n\
         for name, size in files:\n\
         \x20   p = hf_hub_download(repo_id={repo:?}, filename=name)\n\
         \x20   if size is not None and os.path.getsize(p) != size:\n\
         \x20       print('SIZE MISMATCH', name, os.path.getsize(p), size, file=sys.stderr)\n\
         \x20       sys.exit(3)\n\
         print('codec ok')\n"
    );
    emit_stage(app, &group.id, "Đang tải codec giọng đọc (MOSS, ~86 MB)…", false);
    run_command(
        &python,
        &["-c".to_string(), script],
        &[
            ("HF_HOME", hf_home.to_string_lossy().into_owned()),
            ("HF_HUB_OFFLINE", "0".to_string()),
        ],
    )
    .await
    .map_err(|e| format!("Tải codec giọng đọc thất bại: {}", e))?;
    if !codec_present(models) {
        return Err("Tải codec xong nhưng không thấy file trong HF cache.".into());
    }
    Ok(())
}
