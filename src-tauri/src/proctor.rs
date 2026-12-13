use serde::{Deserialize, Serialize};

#[cfg(target_os = "macos")]
use std::{
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RunningApp {
    pub name: String,
    pub bundle_id: String,
    pub pid: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuitAppsResult {
    pub requested: Vec<String>,
    pub remaining: Vec<RunningApp>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScreenCaptureResult {
    pub content_type: String,
    pub data_base64: String,
    pub byte_size: usize,
}

const BASE64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Encode raw bytes into standard RFC 4648 base64 without external crate dependencies.
pub fn encode_base64(input: &[u8]) -> String {
    if input.is_empty() {
        return String::new();
    }
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(BASE64_TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(BASE64_TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(BASE64_TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(BASE64_TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

const ALLOWED_SYSTEM_APP_NAMES: &[&str] = &[
    "vedam lms",
    "vedam-lms-desktop",
    "finder",
    "dock",
    "systemuiserver",
    "windowmanager",
    "controlcenter",
    "notificationcenter",
    "spotlight",
    "loginwindow",
    "coreservicesuiagent",
    "usernotificationcenter",
    "securityagent",
    "osduihelper",
    "textinputmenuagent",
    "universalaccessauthwarn",
    "talagent",
    "airplayuiagent",
    "screencaptureui",
];

const ALLOWED_SYSTEM_BUNDLE_IDS: &[&str] = &[
    "com.vedam.lms",
    "com.apple.finder",
    "com.apple.dock",
    "com.apple.systemuiserver",
    "com.apple.windowmanager",
    "com.apple.controlcenter",
    "com.apple.notificationcenterui",
    "com.apple.spotlight",
    "com.apple.loginwindow",
    "com.apple.coreservicesuiagent",
    "com.apple.usernotificationcenter",
    "com.apple.securityagent",
];

fn matches_bundle_prefix(bundle_lower: &str, prefix: &str) -> bool {
    bundle_lower == prefix
        || bundle_lower
            .strip_prefix(prefix)
            .is_some_and(|rest| rest.starts_with('.'))
}

fn is_allowed_process(app: &RunningApp, self_pid: u32) -> bool {
    if app.pid == self_pid {
        return true;
    }
    let name_lower = app.name.trim().to_ascii_lowercase();
    if ALLOWED_SYSTEM_APP_NAMES.contains(&name_lower.as_str()) {
        return true;
    }
    let bundle_lower = app.bundle_id.trim().to_ascii_lowercase();
    if bundle_lower.is_empty() {
        return false;
    }
    ALLOWED_SYSTEM_BUNDLE_IDS
        .iter()
        .any(|prefix| matches_bundle_prefix(&bundle_lower, prefix))
}

fn is_extra_allowed(app: &RunningApp, extra_allowlist: &[String]) -> bool {
    if extra_allowlist.is_empty() {
        return false;
    }
    let name_lower = app.name.trim().to_ascii_lowercase();
    let bundle_lower = app.bundle_id.trim().to_ascii_lowercase();
    extra_allowlist.iter().any(|raw| {
        let entry = raw.trim().to_ascii_lowercase();
        !entry.is_empty()
            && (name_lower == entry
                || (!bundle_lower.is_empty() && matches_bundle_prefix(&bundle_lower, &entry)))
    })
}

/// Filter out Vedam LMS itself, essential macOS system/shell UI processes, and any explicit dev allowlist entries.
pub fn filter_disallowed_apps_with_allowlist(
    apps: Vec<RunningApp>,
    self_pid: u32,
    extra_allowlist: &[String],
) -> Vec<RunningApp> {
    apps.into_iter()
        .filter(|app| !is_allowed_process(app, self_pid) && !is_extra_allowed(app, extra_allowlist))
        .collect()
}

/// Filter out Vedam LMS itself and essential macOS system/shell UI processes.
pub fn filter_disallowed_apps(apps: Vec<RunningApp>, self_pid: u32) -> Vec<RunningApp> {
    filter_disallowed_apps_with_allowlist(apps, self_pid, &[])
}

#[cfg(target_os = "macos")]
fn configured_dev_allowlist() -> Vec<String> {
    let mut entries = Vec::new();
    if cfg!(debug_assertions) {
        entries.push("com.google.antigravity-ide".to_string());
    }
    if matches!(std::env::var("APP_ENV").as_deref(), Ok("production")) {
        return entries;
    }
    if let Ok(raw) = std::env::var("LMS_PROCTOR_DEV_ALLOW_APPS") {
        for item in raw.split(',') {
            let trimmed = item.trim();
            if !trimmed.is_empty() {
                entries.push(trimmed.to_string());
            }
        }
    }
    entries
}

/// Parse tab-delimited `name\tbundle_id\tpid` lines emitted by System Events AppleScript.
pub fn parse_process_lines(raw: &str) -> Vec<RunningApp> {
    raw.lines()
        .filter_map(|line| {
            let trimmed = line.trim_end_matches('\r');
            if trimmed.trim().is_empty() {
                return None;
            }
            let mut parts = trimmed.split('\t');
            let name = parts.next()?.trim();
            let bundle_id = parts.next().unwrap_or("").trim();
            let pid_str = parts.next()?.trim();
            if name.is_empty() {
                return None;
            }
            let pid = pid_str.parse::<u32>().ok().filter(|&p| p > 0)?;
            Some(RunningApp {
                name: name.to_string(),
                bundle_id: bundle_id.to_string(),
                pid,
            })
        })
        .collect()
}

#[cfg(any(target_os = "macos", test))]
fn escape_applescript_string(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '\r' | '\n' => escaped.push(' '),
            _ => escaped.push(ch),
        }
    }
    escaped
}

#[cfg(target_os = "macos")]
async fn list_apps_macos() -> Result<Vec<RunningApp>, String> {
    let script = r#"tell application "System Events"
    set output to ""
    repeat with proc in (every application process whose background only is false)
        set procName to ""
        try
            set procName to (name of proc as text)
        end try
        set procBid to ""
        try
            set rawBid to bundle identifier of proc
            if rawBid is not missing value then
                set procBid to (rawBid as text)
            end if
        end try
        set procPid to "0"
        try
            set procPid to ((unix id of proc) as text)
        end try
        if procName is not "" then
            set output to output & procName & tab & procBid & tab & procPid & linefeed
        end if
    end repeat
    return output
end tell"#;

    let mut cmd = tokio::process::Command::new("osascript");
    cmd.arg("-e").arg(script).kill_on_drop(true);

    let output = tokio::time::timeout(Duration::from_secs(4), cmd.output())
        .await
        .map_err(|_| "Timed out while inspecting running macOS applications.".to_string())?
        .map_err(|e| format!("Failed to inspect running applications: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if stderr.is_empty() {
            return Err("Failed to inspect running applications.".to_string());
        }
        return Err(format!("Failed to inspect running applications: {stderr}"));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let parsed = parse_process_lines(&stdout);
    let allowlist = configured_dev_allowlist();
    Ok(filter_disallowed_apps_with_allowlist(
        parsed,
        std::process::id(),
        &allowlist,
    ))
}

#[cfg(target_os = "macos")]
async fn quit_app_macos(app: &RunningApp) {
    let script = if !app.bundle_id.trim().is_empty() {
        format!(
            "tell application id \"{}\" to quit",
            escape_applescript_string(app.bundle_id.trim())
        )
    } else {
        format!(
            "tell application \"{}\" to quit",
            escape_applescript_string(app.name.trim())
        )
    };

    let mut cmd = tokio::process::Command::new("osascript");
    cmd.arg("-e").arg(script).kill_on_drop(true);
    let _ = tokio::time::timeout(Duration::from_secs(2), cmd.output()).await;
}

#[cfg(target_os = "macos")]
struct TempCaptureFile(PathBuf);

#[cfg(target_os = "macos")]
impl TempCaptureFile {
    fn new_jpg() -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(1);
        let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!(
            "vedam-proctor-{}-{}-{}.jpg",
            std::process::id(),
            ts,
            seq
        ))
    }
}

#[cfg(target_os = "macos")]
impl Drop for TempCaptureFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

#[tauri::command]
pub async fn lms_proctor_list_apps() -> Result<Vec<RunningApp>, String> {
    #[cfg(target_os = "macos")]
    {
        list_apps_macos().await
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn lms_proctor_quit_other_apps() -> Result<QuitAppsResult, String> {
    #[cfg(target_os = "macos")]
    {
        let apps = list_apps_macos().await?;
        let requested: Vec<String> = apps.iter().map(|app| app.name.clone()).collect();
        for app in &apps {
            quit_app_macos(app).await;
        }
        if !apps.is_empty() {
            tokio::time::sleep(Duration::from_millis(650)).await;
        }
        let remaining = list_apps_macos().await?;
        Ok(QuitAppsResult {
            requested,
            remaining,
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(QuitAppsResult {
            requested: Vec::new(),
            remaining: Vec::new(),
        })
    }
}

#[tauri::command]
pub async fn lms_proctor_set_fullscreen(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        if enabled {
            if window.is_fullscreen().unwrap_or(false) {
                let _ = window.set_fullscreen(false);
                tokio::time::sleep(Duration::from_millis(550)).await;
            }
            apply_kiosk_fullscreen(&app, &window, true).await
        } else {
            let result = apply_kiosk_fullscreen(&app, &window, false).await;
            if window.is_fullscreen().unwrap_or(false) {
                let _ = window.set_fullscreen(false);
            }
            result
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        window
            .set_fullscreen(enabled)
            .map_err(|e| format!("Failed to update fullscreen state: {e}"))?;
        window.is_fullscreen().map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub async fn lms_proctor_get_fullscreen(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let kiosk = query_kiosk_fullscreen(&app, &window).await.unwrap_or(false);
        Ok(kiosk || window.is_fullscreen().unwrap_or(false))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        window.is_fullscreen().map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

#[tauri::command]
pub async fn lms_proctor_open_screen_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let status = tokio::process::Command::new("/usr/bin/open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
            .status()
            .await
            .map_err(|e| format!("Failed to open System Settings: {e}"))?;
        if !status.success() {
            return Err("Unable to open System Settings -> Screen Recording.".to_string());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Screen recording settings shortcut is supported only on macOS.".to_string())
    }
}

#[tauri::command]
pub async fn lms_proctor_capture_screen() -> Result<ScreenCaptureResult, String> {
    #[cfg(target_os = "macos")]
    {
        const CAPTURE_ERR: &str = "Screen capture failed. Allow Screen Recording for Vedam LMS in macOS System Settings -> Privacy & Security -> Screen & System Audio Recording (if already toggled ON, toggle it OFF and back ON, then click Verify screen capture).";

        let temp_file = TempCaptureFile(TempCaptureFile::new_jpg());
        let mut cmd = tokio::process::Command::new("/usr/sbin/screencapture");
        cmd.arg("-m")
            .arg("-x")
            .arg("-t")
            .arg("jpg")
            .arg(&temp_file.0)
            .kill_on_drop(true);

        let output = tokio::time::timeout(Duration::from_secs(5), cmd.output()).await;
        let captured = match output {
            Ok(Ok(out)) if out.status.success() => {
                tokio::fs::read(&temp_file.0).await.unwrap_or_default()
            }
            _ => Vec::new(),
        };
        let _ = tokio::fs::remove_file(&temp_file.0).await;

        if captured.is_empty() {
            let _ = tokio::task::spawn_blocking(|| unsafe {
                if !CGPreflightScreenCaptureAccess() {
                    let _ = CGRequestScreenCaptureAccess();
                }
            })
            .await;
            return Err(CAPTURE_ERR.to_string());
        }

        Ok(ScreenCaptureResult {
            content_type: "image/jpeg".to_string(),
            data_base64: encode_base64(&captured),
            byte_size: captured.len(),
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Native screen capture is supported only on macOS.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_base64_matches_rfc4648_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foob"), "Zm9vYg==");
        assert_eq!(encode_base64(b"fooba"), "Zm9vYmE=");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(encode_base64(&[0xff, 0x00, 0xfe]), "/wD+");
    }

    #[test]
    fn filter_disallowed_apps_keeps_only_disallowed_user_apps() {
        let apps = vec![
            RunningApp {
                name: "SelfApp".into(),
                bundle_id: "com.example.self".into(),
                pid: 4242,
            },
            RunningApp {
                name: "Vedam LMS".into(),
                bundle_id: "com.vedam.lms".into(),
                pid: 100,
            },
            RunningApp {
                name: "vedam-lms-desktop".into(),
                bundle_id: "".into(),
                pid: 101,
            },
            RunningApp {
                name: "Custom Helper".into(),
                bundle_id: "COM.VEDAM.LMS.helper".into(),
                pid: 102,
            },
            RunningApp {
                name: "Finder".into(),
                bundle_id: "com.apple.finder".into(),
                pid: 103,
            },
            RunningApp {
                name: "Dock".into(),
                bundle_id: "com.apple.dock".into(),
                pid: 104,
            },
            RunningApp {
                name: "SystemUIServer".into(),
                bundle_id: "com.apple.systemuiserver".into(),
                pid: 105,
            },
            RunningApp {
                name: "WindowManager".into(),
                bundle_id: "com.apple.WindowManager".into(),
                pid: 106,
            },
            RunningApp {
                name: "ControlCenter".into(),
                bundle_id: "com.apple.controlcenter".into(),
                pid: 107,
            },
            RunningApp {
                name: "NotificationCenter".into(),
                bundle_id: "com.apple.notificationcenterui".into(),
                pid: 108,
            },
            RunningApp {
                name: "Spotlight".into(),
                bundle_id: "com.apple.Spotlight".into(),
                pid: 109,
            },
            RunningApp {
                name: "loginwindow".into(),
                bundle_id: "com.apple.loginwindow".into(),
                pid: 110,
            },
            RunningApp {
                name: "CoreServicesUIAgent".into(),
                bundle_id: "com.apple.CoreServicesUIAgent".into(),
                pid: 111,
            },
            RunningApp {
                name: "UserNotificationCenter".into(),
                bundle_id: "".into(),
                pid: 112,
            },
            RunningApp {
                name: "SecurityAgent".into(),
                bundle_id: "com.apple.SecurityAgent".into(),
                pid: 113,
            },
            RunningApp {
                name: "OSDUIHelper".into(),
                bundle_id: "".into(),
                pid: 114,
            },
            RunningApp {
                name: "TextInputMenuAgent".into(),
                bundle_id: "".into(),
                pid: 115,
            },
            RunningApp {
                name: "universalAccessAuthWarn".into(),
                bundle_id: "".into(),
                pid: 116,
            },
            RunningApp {
                name: "talagent".into(),
                bundle_id: "".into(),
                pid: 117,
            },
            RunningApp {
                name: "AirPlayUIAgent".into(),
                bundle_id: "".into(),
                pid: 118,
            },
            RunningApp {
                name: "screencaptureui".into(),
                bundle_id: "".into(),
                pid: 119,
            },
            RunningApp {
                name: "Google Chrome".into(),
                bundle_id: "com.google.Chrome".into(),
                pid: 200,
            },
            RunningApp {
                name: "Safari".into(),
                bundle_id: "com.apple.Safari".into(),
                pid: 201,
            },
            RunningApp {
                name: "Slack".into(),
                bundle_id: "com.tinyspeck.slackmacgap".into(),
                pid: 202,
            },
        ];

        let remaining = filter_disallowed_apps(apps, 4242);
        assert_eq!(
            remaining,
            vec![
                RunningApp {
                    name: "Google Chrome".into(),
                    bundle_id: "com.google.Chrome".into(),
                    pid: 200,
                },
                RunningApp {
                    name: "Safari".into(),
                    bundle_id: "com.apple.Safari".into(),
                    pid: 201,
                },
                RunningApp {
                    name: "Slack".into(),
                    bundle_id: "com.tinyspeck.slackmacgap".into(),
                    pid: 202,
                },
            ]
        );
    }

    #[test]
    fn parse_process_lines_handles_valid_and_malformed_rows() {
        let raw = concat!(
            "Google Chrome\tcom.google.Chrome\t512\n",
            "CLI Helper\t\t777\r\n",
            "\n",
            "   \n",
            "\tcom.missing.name\t123\n",
            "ZeroPid\tcom.zero.pid\t0\n",
            "BadPid\tcom.bad.pid\tabc\n",
            "MissingPid\tcom.no.pid\n",
            "Visual Studio Code\tcom.microsoft.VSCode\t9001\n",
        );

        let parsed = parse_process_lines(raw);
        assert_eq!(
            parsed,
            vec![
                RunningApp {
                    name: "Google Chrome".into(),
                    bundle_id: "com.google.Chrome".into(),
                    pid: 512,
                },
                RunningApp {
                    name: "CLI Helper".into(),
                    bundle_id: "".into(),
                    pid: 777,
                },
                RunningApp {
                    name: "Visual Studio Code".into(),
                    bundle_id: "com.microsoft.VSCode".into(),
                    pid: 9001,
                },
            ]
        );
    }

    #[test]
    fn escape_applescript_string_escapes_quotes_and_backslashes() {
        assert_eq!(
            escape_applescript_string("App \"One\"\\Two\nThree"),
            "App \\\"One\\\"\\\\Two Three"
        );
    }

    #[test]
    fn dev_allowlist_bypasses_antigravity_bundle_without_allowing_other_electron_apps() {
        let apps = vec![
            RunningApp {
                name: "Electron".into(),
                bundle_id: "com.google.antigravity-ide".into(),
                pid: 500,
            },
            RunningApp {
                name: "Electron".into(),
                bundle_id: "com.tinyspeck.slackmacgap".into(),
                pid: 501,
            },
            RunningApp {
                name: "Safari".into(),
                bundle_id: "com.apple.Safari".into(),
                pid: 502,
            },
        ];

        let remaining = filter_disallowed_apps_with_allowlist(
            apps,
            4242,
            &["com.google.antigravity-ide".to_string()],
        );
        assert_eq!(
            remaining,
            vec![
                RunningApp {
                    name: "Electron".into(),
                    bundle_id: "com.tinyspeck.slackmacgap".into(),
                    pid: 501,
                },
                RunningApp {
                    name: "Safari".into(),
                    bundle_id: "com.apple.Safari".into(),
                    pid: 502,
                },
            ]
        );
    }
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy)]
struct SavedKioskWindowState {
    frame: objc2_foundation::NSRect,
    style_mask: objc2_app_kit::NSWindowStyleMask,
    collection_behavior: objc2_app_kit::NSWindowCollectionBehavior,
    movable: bool,
}

#[cfg(target_os = "macos")]
thread_local! {
    static ORIGINAL_PRESENTATION: std::cell::Cell<Option<objc2_app_kit::NSApplicationPresentationOptions>> =
        const { std::cell::Cell::new(None) };
    static LOCKDOWN_ACTIVE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static KIOSK_WINDOW_SAVED: std::cell::Cell<Option<SavedKioskWindowState>> =
        const { std::cell::Cell::new(None) };
}

#[cfg(target_os = "macos")]
pub(crate) fn contest_lockdown_active() -> bool {
    LOCKDOWN_ACTIVE.with(|cell| cell.get())
}

#[cfg(target_os = "macos")]
pub(crate) fn contest_kiosk_active() -> bool {
    contest_lockdown_active() && KIOSK_WINDOW_SAVED.with(|cell| cell.get().is_some())
}

#[cfg(target_os = "macos")]
fn sync_presentation_options(ns_app: &objc2_app_kit::NSApplication) {
    use objc2_app_kit::NSApplicationPresentationOptions as Options;

    let kiosk_on = KIOSK_WINDOW_SAVED.with(|cell| cell.get().is_some());
    let lockdown_on = LOCKDOWN_ACTIVE.with(|cell| cell.get());

    ORIGINAL_PRESENTATION.with(|previous| {
        if kiosk_on || lockdown_on {
            if previous.get().is_none() {
                previous.set(Some(ns_app.presentationOptions()));
            }
            let base = previous.get().unwrap_or_else(|| ns_app.presentationOptions());
            let mut options = base;
            options.remove(Options::AutoHideDock | Options::AutoHideMenuBar);
            options.insert(Options::HideDock | Options::HideMenuBar);
            if lockdown_on {
                options.insert(Options::DisableProcessSwitching);
            } else {
                options.remove(Options::DisableProcessSwitching);
            }
            ns_app.setPresentationOptions(options);
        } else if let Some(original) = previous.take() {
            ns_app.setPresentationOptions(original);
        }
    });
}

#[cfg(target_os = "macos")]
fn set_traffic_lights_hidden(ns_window: &objc2_app_kit::NSWindow, hidden: bool) {
    use objc2_app_kit::NSWindowButton;

    for button in [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ] {
        if let Some(view) = ns_window.standardWindowButton(button) {
            view.setHidden(hidden);
        }
    }
}

#[cfg(target_os = "macos")]
async fn apply_kiosk_fullscreen(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
    enabled: bool,
) -> Result<bool, String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSApplication, NSScreen, NSWindow, NSWindowCollectionBehavior as Behavior,
        NSWindowStyleMask as Style,
    };

    let raw_win = window
        .ns_window()
        .map_err(|e| format!("Failed to access native window: {e}"))? as usize;
    let (reply, result) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let Some(main) = MainThreadMarker::new() else {
            let _ = reply.send(Err("Unable to configure fullscreen on main thread.".to_string()));
            return;
        };
        let ptr = raw_win as *const NSWindow;
        if ptr.is_null() {
            let _ = reply.send(Err("Native window handle is unavailable.".to_string()));
            return;
        }
        // SAFETY: Valid NSWindow pointer owned by Tauri's WebviewWindow, accessed on the main thread.
        let ns_window = unsafe { &*ptr };
        let ns_app = NSApplication::sharedApplication(main);

        if enabled {
            KIOSK_WINDOW_SAVED.with(|saved| {
                if saved.get().is_none() {
                    saved.set(Some(SavedKioskWindowState {
                        frame: ns_window.frame(),
                        style_mask: ns_window.styleMask(),
                        collection_behavior: ns_window.collectionBehavior(),
                        movable: ns_window.isMovable(),
                    }));
                }
            });

            sync_presentation_options(&ns_app);
            set_traffic_lights_hidden(ns_window, true);

            let mut mask = ns_window.styleMask();
            mask.remove(Style::Resizable | Style::Miniaturizable | Style::Closable);
            ns_window.setStyleMask(mask);
            ns_window.setMovable(false);
            ns_window.setCollectionBehavior(Behavior::CanJoinAllSpaces | Behavior::FullScreenAuxiliary);

            if let Some(screen) = ns_window.screen().or_else(|| NSScreen::mainScreen(main)) {
                ns_window.setFrame_display(screen.frame(), true);
            }

            #[allow(deprecated)]
            ns_app.activateIgnoringOtherApps(true);
            ns_app.activate();
            ns_window.orderFrontRegardless();
            ns_window.makeKeyAndOrderFront(None);

            let active = ns_window.isVisible() && !ns_window.isMiniaturized();
            let _ = reply.send(Ok(active));
        } else {
            if let Some(saved) = KIOSK_WINDOW_SAVED.with(|cell| cell.take()) {
                ns_window.setCollectionBehavior(saved.collection_behavior);
                ns_window.setStyleMask(saved.style_mask);
                ns_window.setMovable(saved.movable);
                set_traffic_lights_hidden(ns_window, false);
                ns_window.setFrame_display(saved.frame, true);
            }
            sync_presentation_options(&ns_app);
            let _ = reply.send(Ok(false));
        }
    })
    .map_err(|e| e.to_string())?;

    result
        .await
        .map_err(|_| "Failed to update kiosk fullscreen state.".to_string())?
}

#[cfg(target_os = "macos")]
async fn query_kiosk_fullscreen(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
) -> Result<bool, String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSWindow;

    let raw_win = window
        .ns_window()
        .map_err(|e| format!("Failed to access native window: {e}"))? as usize;
    let (reply, result) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        if MainThreadMarker::new().is_none() || raw_win == 0 {
            let _ = reply.send(false);
            return;
        }
        // SAFETY: Valid NSWindow pointer owned by Tauri's WebviewWindow, accessed on the main thread.
        let ns_window = unsafe { &*(raw_win as *const NSWindow) };
        let kiosk_on = KIOSK_WINDOW_SAVED.with(|cell| cell.get().is_some());
        let _ = reply.send(kiosk_on && ns_window.isVisible() && !ns_window.isMiniaturized());
    })
    .map_err(|e| e.to_string())?;

    result
        .await
        .map_err(|_| "Failed to inspect kiosk fullscreen state.".to_string())
}

#[cfg(target_os = "macos")]
async fn apply_lockdown_presentation(
    app: &tauri::AppHandle,
    enabled: bool,
    clear_clipboard: bool,
) -> Result<(), String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSPasteboard};

    let (reply, result) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let Some(main) = MainThreadMarker::new() else {
            let _ = reply.send(Err("Unable to configure contest lockdown.".to_string()));
            return;
        };
        let ns_app = NSApplication::sharedApplication(main);
        LOCKDOWN_ACTIVE.with(|cell| cell.set(enabled));
        sync_presentation_options(&ns_app);
        if enabled && clear_clipboard {
            NSPasteboard::generalPasteboard().clearContents();
        }
        let _ = reply.send(Ok(()));
    })
    .map_err(|e| e.to_string())?;
    result
        .await
        .map_err(|_| "Unable to configure contest lockdown.".to_string())?
}

#[tauri::command]
pub async fn lms_proctor_lockdown(
    app: tauri::AppHandle,
    enabled: bool,
    clear_clipboard: bool,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        apply_lockdown_presentation(&app, enabled, clear_clipboard).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, enabled, clear_clipboard);
        Err("Contest lockdown requires macOS.".to_string())
    }
}

#[tauri::command]
pub async fn lms_proctor_enforce_return(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        // Lift DisableProcessSwitching briefly so WindowServer permits immediate re-activation.
        let _ = apply_lockdown_presentation(&app, false, false).await;

        if let Ok(external_apps) = list_apps_macos().await
            && !external_apps.is_empty()
        {
            for ext in &external_apps {
                quit_app_macos(ext).await;
            }
            tokio::time::sleep(Duration::from_millis(350)).await;
        }

        let mut activate = tokio::process::Command::new("osascript");
        activate
            .arg("-e")
            .arg("tell application id \"com.vedam.lms\" to activate")
            .kill_on_drop(true);
        let _ = tokio::time::timeout(Duration::from_secs(2), activate.output()).await;

        let _ = window.unminimize();
        let _ = window.show();
        let fs_active = apply_kiosk_fullscreen(&app, &window, true)
            .await
            .unwrap_or(false);
        let _ = window.set_focus();
        let _ = apply_lockdown_presentation(&app, true, false).await;

        Ok(fs_active)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, window);
        Ok(true)
    }
}
