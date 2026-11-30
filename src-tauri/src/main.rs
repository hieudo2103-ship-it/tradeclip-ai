// TradeClip AI — Rust backend (Tauri 2).
//
// Commands exposed to the frontend (src/):
//   app_version, get_hardware_id,
//   licence_activate, licence_status, licence_logout, licence_deactivate,
//   store_secret, get_secret, delete_secret,
//   tts_synthesize, render_video,
//   api_detect, open_export_folder,
//   setup_status, setup_run (first-run setup: Python + FFmpeg + models).
//
// Rules carried over from the spec (SPEC.md, CHECKLIST.md, docs/):
//   * 1 licence key = 1 machine. The licence server is the source of
//     truth; the client sends hardware_id on every check.
//   * No real key / secret is ever stored in this repo or logged.
//   * TTS / render delegate to the Python bridges (python/tts_bridge.py,
//     python/render.py, owned by another workstream). If a bridge or a
//     model is missing, commands return a clear error — never fake audio
//     or a fake video presented as real.
//   * API detection follows docs/api-detection.md (long prefixes first;
//     generic `sk-` is NOT always ChatGPT; Veo has no pasteable key).

use std::path::PathBuf;
use std::time::Duration;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_store::StoreExt;

mod setup;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// App identifier — also the keyring service name, so secrets survive
/// app updates on both platforms (Windows Credential Manager / macOS
/// Keychain). See docs/platforms.md §4.
const KEYRING_SERVICE: &str = "com.tradeclip.app";
const LICENCE_KEYRING_ACCOUNT: &str = "licence-key";
const LICENCE_STORE_FILE: &str = "licence.json";
const LICENCE_STORE_KEY: &str = "licence";

/// Offline grace (SPEC.md §3): the app works offline up to 30 days after
/// the last successful licence check, then locks until re-checked.
const OFFLINE_GRACE_DAYS: i64 = 30;
/// A fresh online check is expected every 7 days; older than that, the
/// stored status is still valid but flagged as offline grace.
const ONLINE_CHECK_INTERVAL_DAYS: i64 = 7;

/// Licence server base URL, configured at runtime only — never in source.
/// Set env `LICENCE_SERVER_URL` (e.g. https://licence.tradeclip.example).
/// No server is built yet (CHECKLIST.md §5); without it the app runs in
/// clearly-marked stub mode and activation always fails closed.
fn licence_server_url() -> Option<String> {
    std::env::var("LICENCE_SERVER_URL")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
struct LicenceStatus {
    activated: bool,
    status: String,
    package: Option<String>,
    expiry: Option<String>,
    videos_used: Option<u32>,
    videos_remaining: Option<u32>,
    machine_count: Option<u32>,
    #[serde(default)]
    offline_grace: bool,
    #[serde(default)]
    last_check: Option<String>,
    message: String,
}

impl LicenceStatus {
    fn not_activated(message: &str) -> Self {
        Self {
            activated: false,
            status: "not_activated".to_string(),
            package: None,
            expiry: None,
            videos_used: None,
            videos_remaining: None,
            machine_count: None,
            offline_grace: false,
            last_check: None,
            message: message.to_string(),
        }
    }

    fn stub() -> Self {
        Self {
            activated: false,
            status: "stub".to_string(),
            package: None,
            expiry: None,
            videos_used: None,
            videos_remaining: None,
            machine_count: None,
            offline_grace: false,
            last_check: None,
            message: "Chưa có server cấp key thật — đây là chế độ thử nghiệm (stub). Hiếu cần dựng server licence thật.".to_string(),
        }
    }
}

/// Response shape of the real licence server (`server/`, Node + SQLite).
///
/// Verified 2026-11-28 against `server/src/server.js`: endpoints live
/// under `/api/v1/` (`/api/v1/activate`, `/check`, `/usage`, `/deactivate`)
/// and a successful activation returns
/// `{ ok, package, package_label, status, expires_at, videos_used,
///   videos_limit, videos_left, machines_quota, machine_registered,
///   online_check_every_days, offline_grace_days }`.
/// Errors return `{ error, message }` with a Vietnamese message.
/// The legacy field names (`expiry`, `videos_remaining`, `activated`,
/// `machine_count`) are kept as fallbacks so an older/alternate server
/// still parses.
#[derive(Debug, Deserialize)]
struct LicenceServerResponse {
    #[serde(default)]
    ok: Option<bool>,
    #[serde(default)]
    activated: Option<bool>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    package: Option<String>,
    #[serde(default)]
    expiry: Option<String>,
    #[serde(default, alias = "expires_at")]
    expires_at: Option<String>,
    #[serde(default)]
    videos_used: Option<u32>,
    #[serde(default)]
    videos_remaining: Option<u32>,
    #[serde(default, alias = "videos_left")]
    videos_left: Option<u32>,
    #[serde(default)]
    videos_limit: Option<u32>,
    #[serde(default)]
    machine_count: Option<u32>,
    #[serde(default)]
    machines_quota: Option<u32>,
    #[serde(default)]
    message: Option<String>,
    // `error` is the server's machine-readable code (e.g. "invalid_key");
    // the UI shows `message`, so this field is parsed but intentionally
    // not read here.
    #[allow(dead_code)]
    #[serde(default)]
    error: Option<String>,
}

// ---------------------------------------------------------------------------
// Helpers — hardware ID
// ---------------------------------------------------------------------------

/// Stable hashed machine id.
///
/// Only the SHA-256 hash is ever returned or sent to the server — never
/// the raw identifiers. Inputs, in order:
///   1. OS-provided machine-id files when readable
///      (/etc/machine-id, /var/lib/dbus/machine-id on Linux; the macOS /
///      Windows equivalents are NOT readable this way — see below).
///   2. OS + CPU arch + hostname (env HOSTNAME / COMPUTERNAME).
///
/// WARNING — must be verified on real hardware before release
/// (CHECKLIST.md §5/§7/§8): the identifier set above is stable on Linux
/// but has NOT been verified on Windows or macOS. On Windows the stable
/// id is expected to come from the machine GUID in the registry; on
/// macOS from IOPlatformUUID. Until that verification lands, two risks
/// remain: (a) the id may change after an OS reinstall / hostname
/// change, forcing a re-activation; (b) two machines could in theory
/// collide if they share OS+arch+hostname and no machine-id file.
/// The licence server remains the source of truth for machine quota.
fn compute_hardware_id() -> String {
    let mut parts: Vec<String> = Vec::new();
    parts.push(std::env::consts::OS.to_string());
    parts.push(std::env::consts::ARCH.to_string());

    // OS-provided stable machine id files (Linux). Missing files are
    // simply skipped — never an error.
    for path in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
        if let Ok(id) = std::fs::read_to_string(path) {
            let id = id.trim().to_string();
            if !id.is_empty() {
                parts.push(id);
            }
        }
    }

    // Hostname: no std API, so read the platform env vars.
    if let Ok(host) = std::env::var("HOSTNAME") {
        if !host.trim().is_empty() {
            parts.push(host.trim().to_string());
        }
    } else if let Ok(host) = std::env::var("COMPUTERNAME") {
        if !host.trim().is_empty() {
            parts.push(host.trim().to_string());
        }
    }

    let joined = parts.join("|");
    let mut hasher = Sha256::new();
    hasher.update(joined.as_bytes());
    hex_encode(hasher.finalize())
}

fn hex_encode(bytes: impl AsRef<[u8]>) -> String {
    bytes
        .as_ref()
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect()
}

/// Per-user seed (SPEC.md §10): hash(licence key + date + pair).
/// Kept here for the frontend/backend boundary; the frontend passes the
/// seed into script generation so users do not get identical videos.
#[allow(dead_code)]
fn user_seed(licence_key: &str, date: &str, pair: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(format!("{}|{}|{}", licence_key, date, pair).as_bytes());
    hex_encode(hasher.finalize())
}

// ---------------------------------------------------------------------------
// Helpers — licence store (tauri-plugin-store)
// ---------------------------------------------------------------------------

fn load_stored_licence(app: &tauri::AppHandle) -> Option<LicenceStatus> {
    let store = app.store(LICENCE_STORE_FILE).ok()?;
    let value = store.get(LICENCE_STORE_KEY)?;
    serde_json::from_value(value).ok()
}

fn save_stored_licence(app: &tauri::AppHandle, status: &LicenceStatus) -> Result<(), String> {
    let store = app
        .store(LICENCE_STORE_FILE)
        .map_err(|e| format!("Không mở được kho lưu trữ licence: {}", e))?;
    store.set(
        LICENCE_STORE_KEY,
        serde_json::to_value(status).map_err(|e| e.to_string())?,
    );
    store
        .save()
        .map_err(|e| format!("Không lưu được trạng thái licence: {}", e))?;
    Ok(())
}

fn clear_stored_licence(app: &tauri::AppHandle) -> Result<(), String> {
    if let Ok(store) = app.store(LICENCE_STORE_FILE) {
        store.delete(LICENCE_STORE_KEY);
        let _ = store.save();
    }
    Ok(())
}

fn days_since(rfc3339: &str) -> Option<i64> {
    let parsed = DateTime::parse_from_rfc3339(rfc3339).ok()?;
    let dt: DateTime<Utc> = parsed.with_timezone(&Utc);
    Some(Utc::now().signed_duration_since(dt).num_days())
}

// ---------------------------------------------------------------------------
// Commands — app info / hardware id
// ---------------------------------------------------------------------------

#[tauri::command]
fn app_version() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "name": "TradeClip AI",
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
    }))
}

#[tauri::command]
fn get_hardware_id() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "hardware_id": compute_hardware_id() }))
}

// ---------------------------------------------------------------------------
// Commands — licence (key IS the account; gate blocks entry when inactive)
// ---------------------------------------------------------------------------

fn validate_key_format(key: &str) -> Result<String, String> {
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err("Key trống — hãy nhập key do Hiếu cấp.".to_string());
    }
    if key.len() < 8 {
        return Err("Key không hợp lệ — key quá ngắn (tối thiểu 8 ký tự).".to_string());
    }
    if !key
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Key không hợp lệ — key chỉ gồm chữ, số, dấu '-' và '_'.".to_string());
    }
    Ok(key)
}

#[tauri::command]
async fn licence_activate(
    app: tauri::AppHandle,
    key: String,
) -> Result<serde_json::Value, String> {
    let key = validate_key_format(&key)?;
    let hardware_id = compute_hardware_id();

    let Some(base_url) = licence_server_url() else {
        // No real server configured — fail closed, clearly marked stub.
        return Ok(serde_json::to_value(LicenceStatus::stub()).map_err(|e| e.to_string())?);
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Không tạo được HTTP client: {}", e))?;

    // Server contract — VERIFIED 2026-11-28 against server/src/server.js:
    //   POST {LICENCE_SERVER_URL}/api/v1/activate  { key, hardware_id }
    //   -> 200 { ok, package, package_label, status, expires_at,
    //        videos_used, videos_limit, videos_left, machines_quota,
    //        machine_registered, online_check_every_days,
    //        offline_grace_days }
    //   -> error { error, message } (Vietnamese message, e.g. "Key không
    //        đúng.", "Key đã bị khóa. Liên hệ Hiếu.")
    // LICENCE_SERVER_URL is the server origin WITHOUT the /api/v1 prefix
    // (e.g. https://licence.tradeclip.example); the prefix is added here
    // so the same env value also works for the Cloudflare Worker version.
    let api = {
        let b = base_url.trim_end_matches('/');
        if b.ends_with("/api/v1") {
            b.to_string()
        } else {
            format!("{}/api/v1", b)
        }
    };
    let url = format!("{}/activate", api);
    let resp = client
        .post(&url)
        .json(&serde_json::json!({ "key": key, "hardware_id": hardware_id }))
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "Hết thời gian chờ server licence (10 giây) — kiểm tra mạng rồi thử lại.".to_string()
            } else if e.is_connect() {
                "Không kết nối được server licence — kiểm tra mạng hoặc server đang tắt.".to_string()
            } else {
                format!("Lỗi khi gọi server licence: {}", e)
            }
        })?;

    let http_status = resp.status();
    if !http_status.is_success() {
        // Prefer the server's own Vietnamese message ({error, message}).
        let server_message = resp
            .json::<serde_json::Value>()
            .await
            .ok()
            .and_then(|v| v.get("message").and_then(|m| m.as_str()).map(|s| s.to_string()));
        let message = server_message.unwrap_or_else(|| match http_status.as_u16() {
            400 | 401 => "Key không đúng — kiểm tra lại key do Hiếu cấp.".to_string(),
            403 => "Key đã bị khóa hoặc đã hết lượt kích hoạt trên máy khác (1 key = 1 máy).".to_string(),
            404 => "Key không tồn tại trên server licence.".to_string(),
            410 => "Key đã hết hạn — liên hệ Hiếu để gia hạn.".to_string(),
            409 => "Key đã được kích hoạt trên máy khác — cần hủy kích hoạt máy cũ trước (tối đa 1–2 lần chuyển máy/năm).".to_string(),
            429 => "Server licence đang giới hạn yêu cầu — thử lại sau ít phút.".to_string(),
            500..=599 => "Server licence đang lỗi — thử lại sau.".to_string(),
            _ => format!("Server licence trả về lỗi HTTP {}.", http_status.as_u16()),
        });
        return Ok(serde_json::to_value(LicenceStatus::not_activated(&message))
            .map_err(|e| e.to_string())?);
    }

    let body: LicenceServerResponse = resp
        .json()
        .await
        .map_err(|e| format!("Server licence trả về dữ liệu không đọc được: {}", e))?;

    // The real server returns ok:true + status "active" on success
    // (no `activated` field); fall back to the legacy field names.
    let activated = body
        .activated
        .or(body.ok)
        .unwrap_or_else(|| matches!(body.status.as_deref(), Some("active") | Some("activated")));
    if !activated {
        let message = body
            .message
            .unwrap_or_else(|| "Key không được kích hoạt — kiểm tra lại key.".to_string());
        return Ok(
            serde_json::to_value(LicenceStatus::not_activated(&message))
                .map_err(|e| e.to_string())?,
        );
    }

    // Map the real server's field names: expires_at -> expiry,
    // videos_left (or videos_limit - videos_used) -> videos_remaining,
    // machines_quota -> machine_count.
    let videos_remaining = body.videos_remaining.or(body.videos_left).or_else(|| {
        match (body.videos_limit, body.videos_used) {
            (Some(limit), Some(used)) => Some(limit.saturating_sub(used)),
            _ => None,
        }
    });

    let status = LicenceStatus {
        activated: true,
        status: body.status.unwrap_or_else(|| "active".to_string()),
        package: body.package,
        expiry: body.expiry.or(body.expires_at),
        videos_used: body.videos_used,
        videos_remaining,
        machine_count: body.machine_count.or(body.machines_quota),
        offline_grace: false,
        last_check: Some(Utc::now().to_rfc3339()),
        message: body
            .message
            .unwrap_or_else(|| "Kích hoạt thành công.".to_string()),
    };

    // Persist: licence status in the store, the key itself only in the
    // OS credential store (never in a plain-text file, never in logs).
    save_stored_licence(&app, &status)?;
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, LICENCE_KEYRING_ACCOUNT) {
        // Best-effort: a keyring failure must not block an activation the
        // server already accepted; the stored status is the gate.
        let _ = entry.set_password(&key);
    }

    Ok(serde_json::to_value(status).map_err(|e| e.to_string())?)
}

#[tauri::command]
fn licence_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let Some(mut status) = load_stored_licence(&app) else {
        return Ok(serde_json::to_value(LicenceStatus::not_activated(
            "Chưa kích hoạt — nhập key do Hiếu cấp để vào app.",
        ))
        .map_err(|e| e.to_string())?);
    };

    if !status.activated {
        return Ok(serde_json::to_value(status).map_err(|e| e.to_string())?);
    }

    match status.last_check.as_deref().and_then(days_since) {
        Some(days) if days > OFFLINE_GRACE_DAYS => {
            // Offline grace expired: lock until a fresh online check.
            status.activated = false;
            status.status = "grace_expired".to_string();
            status.offline_grace = false;
            status.message = format!(
                "Đã quá {} ngày kể từ lần kiểm tra key gần nhất — cần mạng để kiểm tra lại key rồi mới vào app.",
                OFFLINE_GRACE_DAYS
            );
        }
        Some(days) if days > ONLINE_CHECK_INTERVAL_DAYS => {
            // Still valid, but flag it: last check is stale.
            status.offline_grace = true;
            status.message = format!(
                "Đang dùng key ngoại tuyến (lần kiểm tra gần nhất cách đây {} ngày). Kết nối mạng để kiểm tra lại khi có thể.",
                days
            );
        }
        _ => {
            status.offline_grace = false;
        }
    }

    Ok(serde_json::json!({
        "activated": status.activated,
        "status": status.status,
        "package": status.package,
        "expiry": status.expiry,
        "videos_used": status.videos_used,
        "videos_remaining": status.videos_remaining,
        "machine_count": status.machine_count,
        "offline_grace": status.offline_grace,
        "last_check": status.last_check,
        "message": status.message,
    }))
}

fn licence_clear(app: &tauri::AppHandle) -> Result<serde_json::Value, String> {
    clear_stored_licence(app)?;
    // Remove the key from the OS credential store (best-effort: the entry
    // may already be gone — that is not an error).
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, LICENCE_KEYRING_ACCOUNT) {
        let _ = entry.delete_credential();
    }
    Ok(serde_json::json!({
        "activated": false,
        "status": "logged_out",
        "message": "Đã đăng xuất — nhập key để vào lại app.",
    }))
}

#[tauri::command]
fn licence_logout(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    licence_clear(&app)
}

#[tauri::command]
fn licence_deactivate(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    // v1: deactivation is local (clear stored licence + keyring entry).
    // The server-side "free this machine" step needs the licence server
    // (CHECKLIST.md §5); until then the admin panel frees the machine.
    licence_clear(&app)
}

// ---------------------------------------------------------------------------
// Commands — OS credential store (keyring) for BYOK API keys + licence key
// ---------------------------------------------------------------------------

fn keyring_entry(service: &str, account: &str) -> Result<keyring::Entry, String> {
    if service.trim().is_empty() || account.trim().is_empty() {
        return Err("Thiếu tên dịch vụ hoặc tài khoản.".to_string());
    }
    keyring::Entry::new(service.trim(), account.trim())
        .map_err(|e| format!("Không mở được kho khóa hệ thống: {}", e))
}

#[tauri::command]
fn store_secret(service: String, account: String, secret: String) -> Result<serde_json::Value, String> {
    if secret.is_empty() {
        return Err("Không lưu khóa trống.".to_string());
    }
    let entry = keyring_entry(&service, &account)?;
    // Never log the secret (not even masked) — only success/failure.
    entry
        .set_password(&secret)
        .map_err(|e| format!("Không lưu được khóa vào kho hệ thống: {}", e))?;
    Ok(serde_json::json!({ "saved": true }))
}

#[tauri::command]
fn get_secret(service: String, account: String) -> Result<serde_json::Value, String> {
    let entry = keyring_entry(&service, &account)?;
    match entry.get_password() {
        Ok(secret) => Ok(serde_json::json!({ "found": true, "secret": secret })),
        Err(keyring::Error::NoEntry) => Ok(serde_json::json!({ "found": false })),
        Err(e) => Err(format!("Không đọc được khóa từ kho hệ thống: {}", e)),
    }
}

#[tauri::command]
fn delete_secret(service: String, account: String) -> Result<serde_json::Value, String> {
    let entry = keyring_entry(&service, &account)?;
    match entry.delete_credential() {
        Ok(()) => Ok(serde_json::json!({ "deleted": true })),
        Err(keyring::Error::NoEntry) => Ok(serde_json::json!({ "deleted": false })),
        Err(e) => Err(format!("Không xóa được khóa khỏi kho hệ thống: {}", e)),
    }
}

// ---------------------------------------------------------------------------
// Commands — Python bridges (TTS / render). Bridges owned by another
// workstream; this backend only spawns them and parses their JSON stdout.
// ---------------------------------------------------------------------------

/// Per-user writable data dir (Tauri app_data_dir, e.g.
/// %APPDATA%/com.tradeclip.app on Windows). The first-run setup stores
/// the Python runtime, downloaded FFmpeg and all models here.
pub fn app_data_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok()
}

/// Model root: $TRADECLIP_MODEL_DIR when set (dev), else
/// <app-data>/models. The first-run setup downloads into this dir.
pub fn models_dir(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(dir) = std::env::var("TRADECLIP_MODEL_DIR") {
        if !dir.is_empty() {
            return PathBuf::from(dir);
        }
    }
    match app_data_dir(app) {
        Some(d) => d.join("models"),
        None => PathBuf::from("models"),
    }
}

/// Bundled ffmpeg.exe (Tauri resource in the "full" installer) or the
/// copy the first-run setup downloaded into app-data/bin — else None
/// (the bridge then falls back to ffmpeg on PATH).
pub fn find_ffmpeg(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Ok(res) = app.path().resource_dir() {
        for cand in [res.join("ffmpeg.exe"), res.join("bin").join("ffmpeg.exe")] {
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            for cand in [d.join("resources").join("ffmpeg.exe"), d.join("ffmpeg.exe")] {
                if cand.is_file() {
                    return Some(cand);
                }
            }
        }
    }
    if let Some(data) = app_data_dir(app) {
        let cand = data.join("bin").join("ffmpeg.exe");
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

/// The Python runtime: the first-run setup's embeddable copy in app-data.
/// (A bundled python/ folder is not shipped in v0.2 — see HANDOVER.md.)
pub fn find_python_runtime(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Some(data) = app_data_dir(app) {
        let cand = if cfg!(windows) {
            data.join("python-runtime").join("python.exe")
        } else {
            data.join("python-runtime").join("bin").join("python3")
        };
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

/// System Python (dev machines only). The installed app never relies on
/// this: the first-run setup provides its own runtime.
fn find_system_python() -> Option<String> {
    for cand in ["python3", "python"] {
        if which_cmd(cand) {
            return Some(cand.to_string());
        }
    }
    None
}

fn which_cmd(cmd: &str) -> bool {
    // Minimal PATH lookup without a new dependency.
    if let Ok(path) = std::env::var("PATH") {
        let sep = if cfg!(windows) { ';' } else { ':' };
        for dir in path.split(sep) {
            if dir.is_empty() {
                continue;
            }
            let p = PathBuf::from(dir).join(cmd);
            if p.is_file() {
                return true;
            }
            if cfg!(windows) && p.with_extension("exe").is_file() {
                return true;
            }
        }
    }
    false
}

/// Environment passed to every Python bridge process.
fn python_env(app: &tauri::AppHandle) -> Vec<(String, String)> {
    let models = models_dir(app);
    let mut env: Vec<(String, String)> = vec![
        (
            "TRADECLIP_MODEL_DIR".into(),
            models.to_string_lossy().into_owned(),
        ),
        (
            "HF_HOME".into(),
            models.join("hf-cache").to_string_lossy().into_owned(),
        ),
        // Never let a bridge silently download a model mid-synthesis:
        // the first-run setup is the only place downloads happen.
        ("HF_HUB_OFFLINE".into(), "1".into()),
    ];
    if let Some(ff) = find_ffmpeg(app) {
        env.push((
            "TRADECLIP_FFMPEG".into(),
            ff.to_string_lossy().into_owned(),
        ));
    }
    env
}

/// Locate a Python bridge script. Search order:
///   1. env override (TRADECLIP_TTS_BRIDGE / TRADECLIP_RENDER_SCRIPT)
///   2. <resource_dir>/python/<script>  (bundled app)
///   2b. <resource_dir>/<script> (bundled app, flattened layout — Tauri
///       may lay a directory resource out without the folder name, so
///       the same file is also tried bare under the resource dir)
///   3. <current_dir>/python/<script>   (dev run from project root)
///   4. <exe_dir>/../../../python/<script> (dev run from src-tauri/target/*)
///   5. <exe_dir>/resources/python/<script> (installed app, extra safety)
///   6. <repo>/python/<script> via CARGO_MANIFEST_DIR (cargo tauri dev)
fn find_bridge(app: &tauri::AppHandle, env_var: &str, script: &str) -> Option<PathBuf> {
    if let Ok(p) = std::env::var(env_var) {
        let p = PathBuf::from(p.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("python").join(script));
        candidates.push(res.join(script));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("python").join(script));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("../../../python").join(script));
            candidates.push(dir.join("resources").join("python").join(script));
            candidates.push(dir.join("resources").join(script));
            candidates.push(dir.join("python").join(script));
            candidates.push(dir.join(script));
        }
    }
    if let Some(manifest_dir) = option_env!("CARGO_MANIFEST_DIR") {
        candidates.push(
            PathBuf::from(manifest_dir)
                .join("..")
                .join("python")
                .join(script),
        );
    }
    candidates.into_iter().find(|p| p.is_file())
}

/// Same as find_bridge, without an env override (for setup.rs).
pub fn find_bridge_file(app: &tauri::AppHandle, script: &str) -> Option<PathBuf> {
    find_bridge(app, "", script)
}

/// Run a Python bridge and parse the JSON object it prints on stdout.
/// Contract (see src-tauri/README.md): the bridge prints exactly one
/// JSON object on stdout; progress/logs go to stderr.
///
/// Python resolution: the first-run setup's embeddable runtime first,
/// then system Python (dev machines only). The bridge always runs with
/// TRADECLIP_MODEL_DIR / HF_HOME / HF_HUB_OFFLINE=1 and TRADECLIP_FFMPEG
/// (bundled ffmpeg.exe) set, so it finds the installed runtime pieces
/// without depending on the customer's PATH.
async fn run_bridge(
    app: &tauri::AppHandle,
    script: PathBuf,
    args: &[String],
) -> Result<serde_json::Value, String> {
    use tokio::process::Command as TokioCommand;

    let python = find_python_runtime(app)
        .map(|p| p.to_string_lossy().into_owned())
        .or_else(find_system_python)
        .ok_or_else(|| {
            "Chưa có Python để chạy giọng đọc / dựng video. Mở màn hình \"Cài đặt lần đầu\" để app tự tải Python, thư viện và model giọng đọc (chỉ cần làm 1 lần).".to_string()
        })?;
    let output = TokioCommand::new(&python)
        .arg(&script)
        .args(args)
        .envs(python_env(app))
        .output()
        .await
        .map_err(|e| format!("Không chạy được Python ({}): {}", python, e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let snippet: String = stderr.trim().chars().take(500).collect();
        return Err(format!(
            "Bridge Python lỗi (mã {}): {}",
            output.status.code().unwrap_or(-1),
            if snippet.is_empty() {
                "không có thông báo lỗi".to_string()
            } else {
                snippet
            }
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    // Parse the whole stdout; fall back to its last non-empty line
    // (some bridges print progress lines before the final JSON).
    let last_line = stdout
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("");
    let parsed = serde_json::from_str::<serde_json::Value>(stdout.trim())
        .or_else(|_| serde_json::from_str::<serde_json::Value>(last_line.trim()));
    parsed.map_err(|e| {
        format!(
            "Bridge Python trả về dữ liệu không đọc được: {} (stdout: {})",
            e,
            stdout.trim().chars().take(300).collect::<String>()
        )
    })
}

#[tauri::command]
async fn tts_synthesize(
    app: tauri::AppHandle,
    text: String,
    voice: String,
    speed: f64,
    engine: String,
) -> Result<serde_json::Value, String> {
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("Chưa có nội dung để đọc — nhập kịch bản trước.".to_string());
    }
    if !(0.5..=2.0).contains(&speed) {
        return Err("Tốc độ đọc phải từ 0.5x đến 2.0x.".to_string());
    }
    let engine = if engine.trim().is_empty() {
        "vieneu".to_string()
    } else {
        engine.trim().to_string()
    };

    let Some(script) = find_bridge(&app, "TRADECLIP_TTS_BRIDGE", "tts_bridge.py") else {
        return Err(
            "Chưa có cầu nối TTS (python/tts_bridge.py) trong bản cài — \
             cài đặt lại app hoặc chạy lại bước cài đặt lần đầu. App không tạo giọng giả để thay thế."
                .to_string(),
        );
    };

    // Contract fix 2026-11-28: tts_bridge.py requires --out (it errors
    // without it) and the frontend needs real per-word timing, so pass
    // --timestamps too. Voiceover goes to the OS temp dir; the render
    // step reads it back via the audio_path in the returned JSON.
    let out_path = std::env::temp_dir().join("tradeclip-voiceover.wav");
    let args = vec![
        "--text".to_string(),
        text,
        "--voice".to_string(),
        voice,
        "--speed".to_string(),
        speed.to_string(),
        "--engine".to_string(),
        engine.clone(),
        "--timestamps".to_string(),
        "--out".to_string(),
        out_path.to_string_lossy().into_owned(),
    ];
    let result = tokio::time::timeout(Duration::from_secs(300), run_bridge(&app, script, &args))
        .await
        .map_err(|_| "Tạo giọng đọc quá lâu (hết 5 phút) — thử đoạn ngắn hơn hoặc kiểm tra model TTS.".to_string())??;

    let audio_path = result
        .get("audio_path")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Bridge TTS không trả về audio_path.".to_string())?
        .to_string();
    Ok(serde_json::json!({
        "audio_path": audio_path,
        "duration_ms": result.get("duration_ms").cloned().unwrap_or(serde_json::Value::Null),
        "engine": result.get("engine").and_then(|v| v.as_str()).unwrap_or(&engine),
        "voice": result.get("voice").and_then(|v| v.as_str()).unwrap_or(""),
        // Real per-word timestamps from faster-whisper (null until the
        // whisper model is installed); the frontend uses them to align
        // captions to the finished voice audio, CapCut-style.
        "timestamps": result.get("timestamps").cloned().unwrap_or(serde_json::Value::Null),
        "timestamps_note": result.get("timestamps_note").cloned().unwrap_or(serde_json::Value::Null),
        "simulated": false,
    }))
}

#[tauri::command]
async fn render_video(
    app: tauri::AppHandle,
    project_json: String,
) -> Result<serde_json::Value, String> {
    let project: serde_json::Value = serde_json::from_str(&project_json)
        .map_err(|e| format!("Project JSON không hợp lệ: {}", e))?;
    let duration = project
        .get("duration_s")
        .or_else(|| project.get("duration"))
        .and_then(|v| v.as_f64())
        .ok_or_else(|| "Thiếu thời lượng video (duration_s, 15–90 giây).".to_string())?;
    if !(15.0..=90.0).contains(&duration) {
        return Err(format!(
            "Thời lượng video phải từ 15 đến 90 giây (đang là {} giây).",
            duration
        ));
    }

    let Some(script) = find_bridge(&app, "TRADECLIP_RENDER_SCRIPT", "render.py") else {
        return Err(
            "Chưa có cầu nối render (python/render.py) trong bản cài — \
             cài đặt lại app hoặc chạy lại bước cài đặt lần đầu. App không tạo video giả để thay thế."
                .to_string(),
        );
    };

    let args = vec!["--project-json".to_string(), project_json];
    let result = tokio::time::timeout(Duration::from_secs(600), run_bridge(&app, script, &args))
        .await
        .map_err(|_| "Render quá lâu (hết 10 phút) — thử video ngắn hơn hoặc kiểm tra FFmpeg.".to_string())??;

    let video_path = result
        .get("video_path")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Bridge render không trả về video_path.".to_string())?
        .to_string();
    Ok(serde_json::json!({
        "video_path": video_path,
        "duration_s": result.get("duration_s").and_then(|v| v.as_f64()).unwrap_or(duration),
        "width": result.get("width").and_then(|v| v.as_u64()).unwrap_or(1080),
        "height": result.get("height").and_then(|v| v.as_u64()).unwrap_or(1920),
    }))
}

// ---------------------------------------------------------------------------
// Commands — API auto-detect (docs/api-detection.md, corrected 2026-11-28)
// Long prefixes first. Generic `sk-` is NEVER hard-locked to ChatGPT.
// Veo has NO pasteable key and is never listed as a key type.
// ---------------------------------------------------------------------------

fn is_hex(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_hexdigit())
}

#[tauri::command]
fn api_detect(key: String) -> Result<serde_json::Value, String> {
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err("Chưa nhập key.".to_string());
    }

    // (provider, label, confidence, reason, needs_region)
    let (provider, label, confidence, reason, needs_region): (
        &str,
        &str,
        &str,
        String,
        bool,
    ) = if key.starts_with("sk-ant-api03-") || key.starts_with("sk-ant-admin01-") {
        (
            "claude",
            "Claude",
            "high",
            "Key bắt đầu bằng sk-ant-api03- / sk-ant-admin01- — định dạng của Anthropic Claude.".to_string(),
            false,
        )
    } else if key.starts_with("sk_") && key.len() == 3 + 48 && is_hex(&key[3..]) {
        (
            "elevenlabs",
            "ElevenLabs",
            "high",
            "Key dạng sk_ + 48 ký tự hex — định dạng của ElevenLabs.".to_string(),
            false,
        )
    } else if key.starts_with("AIza") && (35..=43).contains(&key.len()) {
        (
            "gemini",
            "Gemini",
            "high",
            "Key bắt đầu bằng AIza, dài ~39 ký tự — key AI Studio cũ của Gemini. Lưu ý: key Gemini mới có thể không bắt đầu bằng AIza, hãy bấm Kiểm tra để chắc chắn.".to_string(),
            false,
        )
    } else if key.starts_with("sk-proj-")
        || key.starts_with("sk-svcacct-")
        || key.starts_with("sk-admin-")
    {
        (
            "openai",
            "OpenAI (ChatGPT)",
            "high",
            "Key bắt đầu bằng sk-proj- / sk-svcacct- / sk-admin- — định dạng của OpenAI.".to_string(),
            false,
        )
    } else if key.starts_with("gsk_") {
        (
            "groq",
            "Groq",
            "high",
            "Key bắt đầu bằng gsk_ — định dạng của Groq.".to_string(),
            false,
        )
    } else if key.starts_with("sk-or-") {
        (
            "openrouter",
            "OpenRouter",
            "high",
            "Key bắt đầu bằng sk-or- — định dạng của OpenRouter.".to_string(),
            false,
        )
    } else if key.starts_with("pplx-") {
        (
            "perplexity",
            "Perplexity",
            "high",
            "Key bắt đầu bằng pplx- — định dạng của Perplexity.".to_string(),
            false,
        )
    } else if key.starts_with("xai-") {
        (
            "grok",
            "Grok (xAI)",
            "high",
            "Key bắt đầu bằng xai- — định dạng của Grok (xAI).".to_string(),
            false,
        )
    } else if key.starts_with("r8_") {
        (
            "replicate",
            "Replicate",
            "high",
            "Key bắt đầu bằng r8_ — định dạng của Replicate.".to_string(),
            false,
        )
    } else if key.starts_with("sk-bp-") {
        (
            "maybe_modelark",
            "Có thể là BytePlus ModelArk (Seedance)",
            "medium",
            "Key bắt đầu bằng sk-bp- — thường là cổng trung gian của BytePlus ModelArk (Seedance). Hãy xác nhận nhà cung cấp Seedance và vùng (region), rồi bấm Kiểm tra.".to_string(),
            true,
        )
    } else if key.starts_with("sk-") {
        (
            "maybe_openai_deepseek",
            "Có thể là ChatGPT / DeepSeek / khác",
            "medium",
            "Key sk- chung chung — OpenAI cũ, DeepSeek và nhiều nhà cung cấp khác đều dùng sk-. Không tự kết luận là ChatGPT; hãy chọn tay nếu biết rõ, rồi bấm Kiểm tra.".to_string(),
            false,
        )
    } else if key.starts_with("ark") {
        (
            "maybe_modelark",
            "Có thể là BytePlus ModelArk (Seedance)",
            "medium",
            "Key bắt đầu bằng ark — thường là key mới của BytePlus ModelArk (Seedance). Hãy xác nhận nhà cung cấp Seedance và vùng (region), rồi bấm Kiểm tra.".to_string(),
            true,
        )
    } else {
        (
            "unknown",
            "Không nhận diện được — chọn tay",
            "none",
            "Không nhận ra định dạng key này. Key vẫn thêm được (API khác / tự đặt tên) — hãy chọn loại API tay rồi bấm Kiểm tra.".to_string(),
            false,
        )
    };

    Ok(serde_json::json!({
        "provider": provider,
        "label": label,
        "confidence": confidence,
        "reason": reason,
        "needs_region": needs_region,
    }))
}

// ---------------------------------------------------------------------------
// Commands — files
// ---------------------------------------------------------------------------

#[tauri::command]
async fn open_export_folder(app: tauri::AppHandle, path: String) -> Result<serde_json::Value, String> {
    if path.trim().is_empty() {
        return Err("Chưa có đường dẫn thư mục để mở.".to_string());
    }
    app.opener()
        .open_path(path.trim(), None::<&str>)
        .map_err(|e| format!("Không mở được thư mục: {}", e))?;
    Ok(serde_json::json!({ "opened": true }))
}

// ---------------------------------------------------------------------------
// App entry
// ---------------------------------------------------------------------------

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            app_version,
            get_hardware_id,
            licence_activate,
            licence_status,
            licence_logout,
            licence_deactivate,
            store_secret,
            get_secret,
            delete_secret,
            tts_synthesize,
            render_video,
            api_detect,
            open_export_folder,
            setup::setup_status,
            setup::setup_run
        ])
        .run(tauri::generate_context!())
        .expect("error while running TradeClip AI");
}

// ---------------------------------------------------------------------------
// Tests — API detection rules (docs/api-detection.md). Run with:
//   cargo test -p tradeclip-ai
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn provider_of(key: &str) -> (String, String) {
        let v = api_detect(key.to_string()).expect("api_detect must not fail");
        (
            v["provider"].as_str().unwrap().to_string(),
            v["confidence"].as_str().unwrap().to_string(),
        )
    }

    #[test]
    fn detect_claude_before_generic_sk() {
        assert_eq!(
            provider_of("sk-ant-api03-abcdefghij1234567890"),
            ("claude".to_string(), "high".to_string())
        );
        assert_eq!(
            provider_of("sk-ant-admin01-abcdefghij1234567890"),
            ("claude".to_string(), "high".to_string())
        );
    }

    #[test]
    fn detect_elevenlabs_48_hex() {
        let key = format!("sk_{}", "a1".repeat(24)); // 48 hex chars
        assert_eq!(provider_of(&key), ("elevenlabs".to_string(), "high".to_string()));
        // sk_ + 48 chars that are NOT hex must not be ElevenLabs.
        let not_hex = format!("sk_{}", "z".repeat(48));
        assert_ne!(provider_of(&not_hex).0, "elevenlabs");
    }

    #[test]
    fn detect_gemini_legacy_aiza() {
        let key = format!("AIza{}", "A".repeat(35)); // total 39
        assert_eq!(provider_of(&key), ("gemini".to_string(), "high".to_string()));
    }

    #[test]
    fn detect_openai_long_prefixes() {
        for prefix in ["sk-proj-", "sk-svcacct-", "sk-admin-"] {
            let key = format!("{}abcdefghij1234567890", prefix);
            assert_eq!(
                provider_of(&key),
                ("openai".to_string(), "high".to_string()),
                "prefix {}",
                prefix
            );
        }
    }

    #[test]
    fn detect_other_providers() {
        assert_eq!(provider_of("gsk_abc123").0, "groq");
        assert_eq!(provider_of("sk-or-abc123").0, "openrouter");
        assert_eq!(provider_of("pplx-abc123").0, "perplexity");
        assert_eq!(provider_of("xai-abc123").0, "grok");
        assert_eq!(provider_of("r8_abc123").0, "replicate");
    }

    #[test]
    fn generic_sk_is_never_hard_locked_to_chatgpt() {
        let (provider, confidence) = provider_of("sk-abcdefghij1234567890");
        assert_eq!(provider, "maybe_openai_deepseek");
        assert_eq!(confidence, "medium");
    }

    #[test]
    fn ark_is_maybe_modelark_with_region() {
        let v = api_detect("ark-abc123".to_string()).unwrap();
        assert_eq!(v["provider"].as_str().unwrap(), "maybe_modelark");
        assert_eq!(v["needs_region"].as_bool().unwrap(), true);
    }

    #[test]
    fn unknown_key_is_not_blocked() {
        let (provider, _) = provider_of("totally-random-key-123");
        assert_eq!(provider, "unknown");
    }

    #[test]
    fn licence_server_response_maps_real_server_fields() {
        // Exact shape returned by server/src/server.js keyPayload()
        // (verified 2026-11-28): ok + expires_at + videos_left +
        // machines_quota, no `activated` / `expiry` / `videos_remaining`.
        let raw = r#"{
            "ok": true, "package": "pro_1m", "package_label": "Pro 1 tháng",
            "status": "active", "expires_at": "2026-12-28T00:00:00.000Z",
            "videos_used": 3, "videos_limit": 30, "videos_left": 27,
            "machines_quota": 1, "machine_registered": true,
            "online_check_every_days": 7, "offline_grace_days": 30
        }"#;
        let body: LicenceServerResponse = serde_json::from_str(raw).unwrap();
        assert_eq!(body.ok, Some(true));
        assert_eq!(body.status.as_deref(), Some("active"));
        let activated = body
            .activated
            .or(body.ok)
            .unwrap_or_else(|| matches!(body.status.as_deref(), Some("active")));
        assert!(activated);
        let expiry = body.expiry.clone().or(body.expires_at.clone());
        assert_eq!(expiry.as_deref(), Some("2026-12-28T00:00:00.000Z"));
        let remaining = body.videos_remaining.or(body.videos_left).or_else(|| {
            match (body.videos_limit, body.videos_used) {
                (Some(limit), Some(used)) => Some(limit.saturating_sub(used)),
                _ => None,
            }
        });
        assert_eq!(remaining, Some(27));
        assert_eq!(body.machine_count.or(body.machines_quota), Some(1));
    }

    #[test]
    fn hardware_id_is_a_stable_hash_not_raw_data() {
        let id = compute_hardware_id();
        assert_eq!(id.len(), 64, "SHA-256 hex");
        assert!(id.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(id, compute_hardware_id(), "stable within one run");
    }

    #[test]
    fn key_format_validation() {
        assert!(validate_key_format("").is_err());
        assert!(validate_key_format("short").is_err());
        assert!(validate_key_format("key with spaces!").is_err());
        assert_eq!(
            validate_key_format("  TRADECLIP-2026-ABCD1234  ").unwrap(),
            "TRADECLIP-2026-ABCD1234"
        );
    }
}
