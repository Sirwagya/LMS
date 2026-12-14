use crate::proctor::{contest_kiosk_active, contest_lockdown_active};
use objc2::rc::{Retained, autoreleasepool};
use objc2_core_location::{CLAuthorizationStatus, CLLocationManager};
use objc2_core_wlan::{CWConfiguration, CWInterface, CWNetwork, CWSecurity, CWWiFiClient};
use objc2_foundation::NSString;
use serde::Serialize;
use std::{
    cell::OnceCell,
    collections::{BTreeMap, BTreeSet},
    net::Ipv4Addr,
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tokio::sync::oneshot;

const KIOSK_REQUIRED: &str = "Wi-Fi recovery requires an active contest in fullscreen.";
const LOCATION_REQUIRED: &str =
    "Wi-Fi discovery needs Location Services permission. Allow it before starting a contest.";
const WIFI_PORTAL_LABEL: &str = "wifi-portal";
const CAPTIVE_PROBE_URL: &str = "http://captive.apple.com/hotspot-detect.html";
const PORTAL_HOST_ERR: &str =
    "Only local network login addresses (such as 192.x.x.x) or detected captive portals are allowed.";
const PERSONAL_SECURITY: [CWSecurity; 3] = [
    CWSecurity::WPA2Personal,
    CWSecurity::WPA3Personal,
    CWSecurity::WPA3Transition,
];

// CoreWLAN calls below block. Serialize recovery calls on background workers.
static WIFI_OPERATION: Mutex<()> = Mutex::new(());
static DETECTED_PORTAL_HOST: Mutex<Option<String>> = Mutex::new(None);

thread_local! {
    // Keep the manager on the main run loop for the lifetime of the permission prompt.
    static LOCATION: OnceCell<Retained<CLLocationManager>> = const { OnceCell::new() };
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum WifiPermission {
    Available,
    Requestable,
    Unavailable,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WifiNetwork {
    name: String,
    saved: bool,
    open: bool,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CaptivePortalStatus {
    required: bool,
    url: Option<String>,
    gateway: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WifiScan {
    connected: Option<String>,
    networks: Vec<WifiNetwork>,
}

fn location_status() -> CLAuthorizationStatus {
    LOCATION.with(|manager| {
        // SAFETY: Called on the main run loop. The manager never requests location updates.
        unsafe {
            manager
                .get_or_init(|| CLLocationManager::new())
                .authorizationStatus()
        }
    })
}

fn location_allowed(status: CLAuthorizationStatus) -> bool {
    matches!(
        status,
        CLAuthorizationStatus::AuthorizedAlways | CLAuthorizationStatus::AuthorizedWhenInUse
    )
}

fn check_kiosk(app: &AppHandle) -> Result<oneshot::Receiver<Result<(), String>>, String> {
    let (reply, result) = oneshot::channel();
    app.run_on_main_thread(move || {
        let result = if !contest_kiosk_active() {
            Err(KIOSK_REQUIRED.into())
        } else if !location_allowed(location_status()) {
            Err(LOCATION_REQUIRED.into())
        } else {
            Ok(())
        };
        let _ = reply.send(result);
    })
    .map_err(|_| KIOSK_REQUIRED.to_string())?;
    Ok(result)
}

fn wifi_interface() -> Result<Retained<CWInterface>, String> {
    // SAFETY: CoreWLAN provides a shared client and vends objects for the default interface.
    let interface = unsafe { CWWiFiClient::sharedWiFiClient().interface() }
        .ok_or("This Mac has no Wi-Fi interface.")?;
    if !unsafe { interface.powerOn() } {
        let admin_for_power = unsafe { interface.configuration() }
            .is_some_and(|config| unsafe { config.requireAdministratorForPower() });
        if !admin_for_power {
            // SAFETY: Turning on the default Wi-Fi interface avoids failing when radio was toggled off.
            let _ = unsafe { interface.setPower_error(true) };
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
        if !unsafe { interface.powerOn() } {
            return Err("Wi-Fi is turned off on this Mac.".into());
        }
    }
    Ok(interface)
}

fn supports_personal(network: &CWNetwork) -> bool {
    PERSONAL_SECURITY
        .iter()
        .any(|&security| unsafe { network.supportsSecurity(security) })
}

fn supports_open(network: &CWNetwork) -> bool {
    unsafe { network.supportsSecurity(CWSecurity::None) }
}

fn is_saved_personal_security(security: CWSecurity) -> bool {
    security == CWSecurity::Personal
        || security == CWSecurity::WPAPersonalMixed
        || PERSONAL_SECURITY.contains(&security)
}

fn validate_join_input(name: &str, password: Option<&str>) -> Result<(), &'static str> {
    if name.is_empty() || name.len() > 32 || password.is_some_and(|value| value.len() > 64) {
        return Err("Check the Wi-Fi network name or password and try again.");
    }
    Ok(())
}

fn build_wifi_networks(
    scanned: impl IntoIterator<Item = (String, bool)>,
    saved: &BTreeSet<String>,
) -> Vec<WifiNetwork> {
    let mut by_name: BTreeMap<String, bool> = BTreeMap::new();
    for (name, open) in scanned {
        if name.is_empty() {
            continue;
        }
        // Prefer personal security if any AP for the same SSID advertises WPA2/WPA3.
        by_name
            .entry(name)
            .and_modify(|existing_open| *existing_open &= open)
            .or_insert(open);
    }
    by_name
        .into_iter()
        .map(|(name, open)| WifiNetwork {
            saved: !open && saved.contains(&name),
            name,
            open,
        })
        .collect()
}

fn is_local_portal_ipv4(ip: Ipv4Addr) -> bool {
    ip.is_private() || ip.is_link_local() || ip.octets()[0] == 192
}

fn normalized_host(host: &str) -> String {
    host.trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase()
}

fn detected_portal_host() -> Option<String> {
    DETECTED_PORTAL_HOST
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
}

fn set_detected_portal_url(url: Option<&str>) {
    let next = url
        .and_then(|raw| Url::parse(raw).ok())
        .and_then(|parsed| parsed.host_str().map(normalized_host))
        .filter(|host| !host.is_empty());
    if let Ok(mut guard) = DETECTED_PORTAL_HOST.lock() {
        *guard = next;
    }
}

fn is_allowed_portal_host(host: &str, detected_host: Option<&str>) -> bool {
    let host = normalized_host(host);
    if host.is_empty() {
        return false;
    }
    host == "captive.apple.com"
        || host.parse::<Ipv4Addr>().is_ok_and(is_local_portal_ipv4)
        || detected_host.is_some_and(|allowed| host == normalized_host(allowed))
}

fn parse_http_url_candidate(raw: &str) -> Result<Url, String> {
    let trimmed = raw.trim();
    let candidate = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        let before_slash = trimmed.split('/').next().unwrap_or(trimmed);
        let has_scheme = before_slash
            .split_once(':')
            .is_some_and(|(_, after)| !after.bytes().all(|b| b.is_ascii_digit()));
        if has_scheme {
            trimmed.to_string()
        } else {
            format!("http://{trimmed}")
        }
    };
    let parsed = Url::parse(&candidate).map_err(|_| "Invalid network login URL.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Network login only supports http or https URLs.".to_string());
    }
    Ok(parsed)
}

fn portal_navigation_allowed(url: &Url, detected_host: Option<&str>) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    url.host_str()
        .is_some_and(|host| is_allowed_portal_host(host, detected_host))
}

fn validate_portal_url(raw: Option<&str>, detected_host: Option<&str>) -> Result<Url, String> {
    let candidate = raw
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(CAPTIVE_PROBE_URL);
    let parsed = parse_http_url_candidate(candidate)?;
    if !portal_navigation_allowed(&parsed, detected_host) {
        return Err(PORTAL_HOST_ERR.to_string());
    }
    Ok(parsed)
}

fn parse_default_gateway_ip(route_output: &str) -> Option<String> {
    for line in route_output.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("gateway:") {
            let candidate = rest.trim();
            if let Ok(ip) = candidate.parse::<Ipv4Addr>()
                && is_local_portal_ipv4(ip)
            {
                return Some(ip.to_string());
            }
        }
    }
    None
}

async fn detect_local_gateway_url() -> Option<String> {
    let mut cmd = tokio::process::Command::new("/sbin/route");
    cmd.args(["-n", "get", "default"]).kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(2), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_default_gateway_ip(&stdout).map(|ip| format!("http://{ip}"))
}

fn extract_meta_refresh_url(body: &str) -> Option<String> {
    let lower = body.to_ascii_lowercase();
    let meta_pos = lower.find("http-equiv")?;
    let tail = &body[meta_pos..];
    let tail_lower = &lower[meta_pos..];
    if !tail_lower[..tail_lower.len().min(120)].contains("refresh") {
        return None;
    }
    let url_idx = tail_lower.find("url=")?;
    let after_url = tail[url_idx + 4..].trim_start_matches([' ', '\t', '"', '\'']);
    let end = after_url
        .find(['"', '\'', '>', ' ', '\r', '\n'])
        .unwrap_or(after_url.len());
    let extracted = after_url[..end].trim();
    let parsed = parse_http_url_candidate(extracted).ok()?;
    Some(parsed.to_string())
}

fn parse_captive_portal_response(
    status_code: u16,
    location: Option<&str>,
    body: &str,
) -> CaptivePortalStatus {
    if (300..400).contains(&status_code) {
        let redirect_url = location
            .and_then(|loc| parse_http_url_candidate(loc).ok().map(|u| u.to_string()))
            .unwrap_or_else(|| CAPTIVE_PROBE_URL.to_string());
        return CaptivePortalStatus {
            required: true,
            url: Some(redirect_url),
            gateway: None,
        };
    }
    if status_code == 200 {
        if body.contains("Success") {
            return CaptivePortalStatus {
                required: false,
                url: None,
                gateway: None,
            };
        }
        return CaptivePortalStatus {
            required: true,
            url: extract_meta_refresh_url(body).or_else(|| Some(CAPTIVE_PROBE_URL.to_string())),
            gateway: None,
        };
    }
    CaptivePortalStatus {
        required: false,
        url: None,
        gateway: None,
    }
}

fn saved_networks(config: Option<&CWConfiguration>) -> BTreeSet<String> {
    let Some(config) = config else {
        return BTreeSet::new();
    };
    // SAFETY: The preferred profile set is an immutable snapshot from CoreWLAN.
    unsafe {
        let profiles = config.networkProfiles();
        (0..profiles.count())
            .filter_map(|index| {
                let profile = profiles.objectAtIndex(index);
                if is_saved_personal_security(profile.security()) {
                    profile.ssid().map(|name| name.to_string())
                } else {
                    None
                }
            })
            .collect()
    }
}

#[tauri::command]
pub(crate) async fn lms_contest_wifi_permission(
    app: AppHandle,
    window: WebviewWindow,
    request: bool,
) -> Result<WifiPermission, String> {
    if window.label() != "main" {
        return Err("Open Wi-Fi setup in the contest window.".into());
    }
    let (reply, result) = oneshot::channel();
    app.run_on_main_thread(move || {
        let status = location_status();
        let permission = if location_allowed(status) {
            WifiPermission::Available
        } else if status == CLAuthorizationStatus::NotDetermined {
            if request && !contest_lockdown_active() {
                LOCATION.with(|manager| {
                    // SAFETY: The manager was initialized above on the main run loop.
                    unsafe { manager.get().unwrap().requestWhenInUseAuthorization() };
                });
            }
            WifiPermission::Requestable
        } else {
            WifiPermission::Unavailable
        };
        let _ = reply.send(permission);
    })
    .map_err(|_| "Could not check Wi-Fi discovery permission.".to_string())?;
    result
        .await
        .map_err(|_| "Could not check Wi-Fi discovery permission.".into())
}

#[tauri::command]
pub(crate) async fn lms_contest_wifi_open_location_settings(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Open Wi-Fi setup in the contest window.".into());
    }
    let (reply, result) = oneshot::channel();
    app.run_on_main_thread(move || {
        let allowed = !contest_lockdown_active();
        let _ = reply.send(allowed);
    })
    .map_err(|_| "Could not check contest lockdown state.".to_string())?;
    let allowed = result
        .await
        .map_err(|_| "Could not check contest lockdown state.".to_string())?;
    if !allowed {
        return Err("Location settings cannot be opened during an active contest.".into());
    }
    let status = tokio::process::Command::new("/usr/bin/open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices")
        .status()
        .await
        .map_err(|e| format!("Failed to open System Settings: {e}"))?;
    if !status.success() {
        return Err("Unable to open System Settings -> Location Services.".into());
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn lms_contest_wifi_scan(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<WifiScan, String> {
    if window.label() != "main" {
        return Err(KIOSK_REQUIRED.into());
    }
    check_kiosk(&app)?
        .await
        .map_err(|_| KIOSK_REQUIRED.to_string())??;
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = WIFI_OPERATION
            .try_lock()
            .map_err(|_| "Wi-Fi recovery is busy.")?;
        autoreleasepool(|_| {
            let interface = wifi_interface()?;
            // SAFETY: The interface and all scan objects stay on this worker.
            let scan = unsafe { interface.scanForNetworksWithName_error(None) }
                .map_err(|_| "Could not scan for nearby Wi-Fi networks. Try scanning again.")?;
            let connected = unsafe { interface.ssid() }.map(|name| name.to_string());
            let saved = saved_networks(unsafe { interface.configuration() }.as_deref());
            let networks = build_wifi_networks(
                scan.iter()
                    .filter(|network| supports_personal(network) || supports_open(network))
                    .filter_map(|network| {
                        let ssid = unsafe { network.ssid() }?.to_string();
                        Some((ssid, !supports_personal(&network)))
                    }),
                &saved,
            );
            Ok(WifiScan {
                connected,
                networks,
            })
        })
    })
    .await
    .map_err(|_| "Could not scan for nearby Wi-Fi networks.".to_string())?
}

#[tauri::command]
pub(crate) async fn lms_contest_wifi_join(
    app: AppHandle,
    window: WebviewWindow,
    name: String,
    password: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err(KIOSK_REQUIRED.into());
    }
    validate_join_input(&name, password.as_deref()).map_err(str::to_string)?;
    check_kiosk(&app)?
        .await
        .map_err(|_| KIOSK_REQUIRED.to_string())??;
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = WIFI_OPERATION.try_lock().map_err(|_| "Wi-Fi recovery is busy.")?;
        autoreleasepool(|_| {
            let interface = wifi_interface()?;
            let config = unsafe { interface.configuration() }
                .ok_or("macOS could not verify this Mac’s Wi-Fi settings.")?;
            // The SDK warns that this policy can produce an admin password prompt.
            if unsafe { config.requireAdministratorForAssociation() } {
                return Err("This Mac requires administrator approval to switch Wi-Fi networks.".into());
            }

            let ssid = NSString::from_str(&name);
            // Recheck the network and security against a fresh scan before passing a credential to CoreWLAN.
            let scan = unsafe { interface.scanForNetworksWithName_error(Some(&ssid)) }
                .map_err(|_| "Could not find this Wi-Fi network. Scan again and retry.")?;
            let network = scan
                .iter()
                .filter(|network| {
                    (supports_personal(network) || supports_open(network))
                        && unsafe { network.ssid() }.as_deref() == Some(&*ssid)
                })
                .max_by_key(|network| unsafe { network.rssiValue() })
                .ok_or("This Wi-Fi network is no longer available. Scan again and retry.")?;

            let is_open = !supports_personal(&network) && supports_open(&network);
            let password = if is_open {
                None
            } else {
                let candidate = password.filter(|value| !value.is_empty());
                if candidate.is_none() && !saved_networks(Some(&config)).contains(&name) {
                    return Err("Enter the password for this Wi-Fi network.".into());
                }
                candidate
            };

            check_kiosk(&app)?.blocking_recv().map_err(|_| KIOSK_REQUIRED.to_string())??;
            let secret = password.as_deref().map(NSString::from_str);
            // SAFETY: CoreWLAN uses the selected scan result and the transient password on this worker.
            unsafe { interface.associateToNetwork_password_error(&network, secret.as_deref()) }
                .map_err(|_| {
                    if !is_open && secret.is_none() {
                        "macOS could not use a saved password. Enter the Wi-Fi password and try again.".into()
                    } else if is_open {
                        "Could not join this open Wi-Fi network. Try scanning again.".into()
                    } else {
                        "Could not join this Wi-Fi network. Check the password or try scanning again.".into()
                    }
                })
        })
    })
    .await
    .map_err(|_| "Could not join the Wi-Fi network.".to_string())?
}

#[tauri::command]
pub(crate) async fn lms_contest_wifi_check_portal(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<CaptivePortalStatus, String> {
    if window.label() != "main" {
        return Err(KIOSK_REQUIRED.into());
    }
    check_kiosk(&app)?
        .await
        .map_err(|_| KIOSK_REQUIRED.to_string())??;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|_| "Could not check network login requirement.".to_string())?;
    let (gateway, probe) = tokio::join!(detect_local_gateway_url(), client.get(CAPTIVE_PROBE_URL).send());
    let Ok(response) = probe else {
        set_detected_portal_url(None);
        return Ok(CaptivePortalStatus {
            required: false,
            url: None,
            gateway,
        });
    };
    let status_code = response.status().as_u16();
    let location = response
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let body = response.text().await.unwrap_or_default();
    let mut parsed = parse_captive_portal_response(status_code, location.as_deref(), &body);
    parsed.gateway = gateway;
    if parsed.required {
        set_detected_portal_url(parsed.url.as_deref());
    } else {
        set_detected_portal_url(None);
    }
    Ok(parsed)
}

#[tauri::command]
pub(crate) async fn lms_contest_wifi_open_portal(
    app: AppHandle,
    window: WebviewWindow,
    url: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err(KIOSK_REQUIRED.into());
    }
    check_kiosk(&app)?
        .await
        .map_err(|_| KIOSK_REQUIRED.to_string())??;
    let detected = detected_portal_host();
    let parsed = validate_portal_url(url.as_deref(), detected.as_deref())?;

    if let Some(existing) = app.get_webview_window(WIFI_PORTAL_LABEL) {
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let portal = WebviewWindowBuilder::new(&app, WIFI_PORTAL_LABEL, WebviewUrl::External(parsed))
        .title("Network Login (LSID) — Vedam LMS")
        .inner_size(880.0, 640.0)
        .center()
        .always_on_top(true)
        .minimizable(false)
        .maximizable(false)
        .devtools(false)
        .on_navigation(move |nav_url| portal_navigation_allowed(nav_url, detected_portal_host().as_deref()))
        .build()
        .map_err(|e| format!("Could not open network login window: {e}"))?;

    let app_handle = app.clone();
    portal.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            set_detected_portal_url(None);
            if let Some(main) = app_handle.get_webview_window("main") {
                let _ = main.set_focus();
            }
        }
    });
    let _ = portal.set_focus();
    Ok(())
}

#[tauri::command]
pub(crate) async fn lms_contest_wifi_close_portal(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err(KIOSK_REQUIRED.into());
    }
    set_detected_portal_url(None);
    if let Some(portal) = app.get_webview_window(WIFI_PORTAL_LABEL) {
        let _ = portal.close();
    }
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
pub(crate) async fn lms_contest_wifi_portal_focused(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err(KIOSK_REQUIRED.into());
    }
    Ok(app
        .get_webview_window(WIFI_PORTAL_LABEL)
        .is_some_and(|portal| portal.is_focused().unwrap_or(false)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn location_allowed_matches_authorized_statuses() {
        assert!(location_allowed(CLAuthorizationStatus::AuthorizedAlways));
        #[allow(deprecated)]
        {
            assert!(location_allowed(CLAuthorizationStatus::Authorized));
        }
        assert!(location_allowed(CLAuthorizationStatus::AuthorizedWhenInUse));
        assert!(!location_allowed(CLAuthorizationStatus::NotDetermined));
        assert!(!location_allowed(CLAuthorizationStatus::Restricted));
        assert!(!location_allowed(CLAuthorizationStatus::Denied));
    }

    #[test]
    fn is_saved_personal_security_filters_personal_profiles_only() {
        assert!(is_saved_personal_security(CWSecurity::Personal));
        assert!(is_saved_personal_security(CWSecurity::WPAPersonalMixed));
        assert!(is_saved_personal_security(CWSecurity::WPA2Personal));
        assert!(is_saved_personal_security(CWSecurity::WPA3Personal));
        assert!(is_saved_personal_security(CWSecurity::WPA3Transition));

        assert!(!is_saved_personal_security(CWSecurity::None));
        assert!(!is_saved_personal_security(CWSecurity::WEP));
        assert!(!is_saved_personal_security(CWSecurity::WPA2Enterprise));
        assert!(!is_saved_personal_security(CWSecurity::Unknown));
    }

    #[test]
    fn validate_join_input_enforces_ssid_and_password_bounds() {
        assert!(validate_join_input("CampusHotspot", None).is_ok());
        assert!(validate_join_input("A", Some("")).is_ok());
        assert!(validate_join_input(&"a".repeat(32), Some(&"p".repeat(64))).is_ok());

        assert!(validate_join_input("", Some("password")).is_err());
        assert!(validate_join_input(&"a".repeat(33), Some("password")).is_err());
        assert!(validate_join_input("CampusHotspot", Some(&"p".repeat(65))).is_err());
    }

    #[test]
    fn build_wifi_networks_deduplicates_sorts_and_marks_saved() {
        let saved = BTreeSet::from(["iPhone".to_string(), "HomeNet".to_string(), "CampusOpen".to_string()]);
        let networks = build_wifi_networks(
            vec![
                ("".to_string(), false),
                ("Zebra".to_string(), false),
                ("iPhone".to_string(), false),
                ("Alpha".to_string(), false),
                ("iPhone".to_string(), false),
            ],
            &saved,
        );
        assert_eq!(
            networks,
            vec![
                WifiNetwork {
                    name: "Alpha".to_string(),
                    saved: false,
                    open: false,
                },
                WifiNetwork {
                    name: "Zebra".to_string(),
                    saved: false,
                    open: false,
                },
                WifiNetwork {
                    name: "iPhone".to_string(),
                    saved: true,
                    open: false,
                },
            ]
        );
    }

    #[test]
    fn build_wifi_networks_supports_open_and_prefers_personal_on_duplicate_ssid() {
        let saved = BTreeSet::from(["CampusWifi".to_string()]);
        let networks = build_wifi_networks(
            vec![
                ("CampusOpen".to_string(), true),
                ("CampusWifi".to_string(), true),
                ("CampusWifi".to_string(), false),
            ],
            &saved,
        );
        assert_eq!(
            networks,
            vec![
                WifiNetwork {
                    name: "CampusOpen".to_string(),
                    saved: false,
                    open: true,
                },
                WifiNetwork {
                    name: "CampusWifi".to_string(),
                    saved: true,
                    open: false,
                },
            ]
        );
    }

    #[test]
    fn parse_captive_portal_response_detects_redirects_and_login_pages() {
        assert_eq!(
            parse_captive_portal_response(
                200,
                None,
                "<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>",
            ),
            CaptivePortalStatus {
                required: false,
                url: None,
                gateway: None,
            }
        );
        assert_eq!(
            parse_captive_portal_response(
                302,
                Some("https://lsid.college.edu/login?dst=test"),
                "",
            ),
            CaptivePortalStatus {
                required: true,
                url: Some("https://lsid.college.edu/login?dst=test".to_string()),
                gateway: None,
            }
        );
        assert_eq!(
            parse_captive_portal_response(
                200,
                None,
                "<meta http-equiv=\"refresh\" content=\"0; url='http://10.0.0.1/lsid'\">",
            ),
            CaptivePortalStatus {
                required: true,
                url: Some("http://10.0.0.1/lsid".to_string()),
                gateway: None,
            }
        );
        assert_eq!(
            parse_captive_portal_response(200, None, "<html>Please log in via LSID</html>"),
            CaptivePortalStatus {
                required: true,
                url: Some(CAPTIVE_PROBE_URL.to_string()),
                gateway: None,
            }
        );
    }

    #[test]
    fn validate_portal_url_and_navigation_guard() {
        let default = validate_portal_url(None, None).unwrap();
        assert_eq!(default.as_str(), CAPTIVE_PROBE_URL);
        assert!(portal_navigation_allowed(&default, None));

        // 192.* and RFC1918/link-local addresses are allowed, with or without scheme.
        assert_eq!(
            validate_portal_url(Some("192.168.1.1"), None).unwrap().as_str(),
            "http://192.168.1.1/"
        );
        assert!(validate_portal_url(Some("http://192.168.10.1:8090/httpclient.html"), None).is_ok());
        assert!(validate_portal_url(Some("http://192.20.1.5/lsid"), None).is_ok());
        assert!(validate_portal_url(Some("http://10.0.0.1/login"), None).is_ok());
        assert!(validate_portal_url(Some("http://169.254.1.1/login"), None).is_ok());

        // Detected captive-portal host is explicitly permitted, while arbitrary public hosts are rejected.
        assert!(validate_portal_url(Some("https://lsid.college.edu/login"), Some("lsid.college.edu")).is_ok());
        assert!(validate_portal_url(Some("https://google.com/"), None).is_err());
        assert!(validate_portal_url(Some("https://chatgpt.com/"), None).is_err());
        assert!(validate_portal_url(Some("https://example.com/"), None).is_err());
        assert!(validate_portal_url(Some("https://wikipedia.org/"), Some("lsid.college.edu")).is_err());
        assert!(validate_portal_url(Some("file:///etc/passwd"), None).is_err());
        assert!(validate_portal_url(Some("javascript:alert(1)"), None).is_err());

        assert!(!portal_navigation_allowed(
            &Url::parse("https://www.google.com/").unwrap(),
            None
        ));
        assert!(!portal_navigation_allowed(
            &Url::parse("https://example.com/").unwrap(),
            Some("192.168.1.1")
        ));
    }

    #[test]
    fn parse_default_gateway_ip_extracts_local_192_gateway() {
        let route_ok = "\
   route to: default
destination: default
       mask: default
    gateway: 192.168.1.1
  interface: en0
";
        assert_eq!(
            parse_default_gateway_ip(route_ok),
            Some("192.168.1.1".to_string())
        );

        let route_192_campus = "\
   route to: default
    gateway: 192.10.24.1
";
        assert_eq!(
            parse_default_gateway_ip(route_192_campus),
            Some("192.10.24.1".to_string())
        );

        let route_public = "\
   route to: default
    gateway: 8.8.8.8
";
        assert_eq!(parse_default_gateway_ip(route_public), None);
    }

    #[test]
    fn corewlan_shared_client_query_does_not_trap() {
        autoreleasepool(|_| {
            // SAFETY: Non-destructive read-only CoreWLAN interface query.
            let interface = unsafe { CWWiFiClient::sharedWiFiClient().interface() };
            if let Some(interface) = interface {
                let _name = unsafe { interface.interfaceName() }.map(|s| s.to_string());
                let _power = unsafe { interface.powerOn() };
            }
        });
    }
}
