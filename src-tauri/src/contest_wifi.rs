use crate::proctor::{contest_kiosk_active, contest_lockdown_active};
use objc2::rc::{Retained, autoreleasepool};
use objc2_core_location::{CLAuthorizationStatus, CLLocationManager};
use objc2_core_wlan::{CWConfiguration, CWInterface, CWNetwork, CWSecurity, CWWiFiClient};
use objc2_foundation::NSString;
use serde::Serialize;
use std::{cell::OnceCell, collections::BTreeSet, sync::Mutex};
use tauri::{AppHandle, WebviewWindow};
use tokio::sync::oneshot;

const KIOSK_REQUIRED: &str = "Wi-Fi recovery requires an active contest in fullscreen.";
const LOCATION_REQUIRED: &str =
    "Wi-Fi discovery needs Location Services permission. Allow it before starting a contest.";
const PERSONAL_SECURITY: [CWSecurity; 3] = [
    CWSecurity::WPA2Personal,
    CWSecurity::WPA3Personal,
    CWSecurity::WPA3Transition,
];

// CoreWLAN calls below block. Serialize recovery calls on background workers.
static WIFI_OPERATION: Mutex<()> = Mutex::new(());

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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WifiNetwork {
    name: String,
    saved: bool,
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
        return Err("Wi-Fi is turned off on this Mac.".into());
    }
    Ok(interface)
}

fn supports_personal(network: &CWNetwork) -> bool {
    PERSONAL_SECURITY
        .iter()
        .any(|&security| unsafe { network.supportsSecurity(security) })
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
                let security = profile.security();
                if security == CWSecurity::Personal || PERSONAL_SECURITY.contains(&security) {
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
            let names: BTreeSet<_> = scan
                .iter()
                .filter(|network| supports_personal(network))
                .filter_map(|network| unsafe { network.ssid() })
                .map(|name| name.to_string())
                .filter(|name| !name.is_empty())
                .collect();
            let networks = names
                .into_iter()
                .map(|name| WifiNetwork {
                    saved: saved.contains(&name),
                    name,
                })
                .collect();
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
    if name.is_empty() || name.len() > 32 || password.as_ref().is_some_and(|value| value.len() > 64)
    {
        return Err("Check the Wi-Fi network name or password and try again.".into());
    }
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
            let password = password.filter(|value| !value.is_empty());
            if password.is_none() && !saved_networks(Some(&config)).contains(&name) {
                return Err("Enter the password for this Wi-Fi network.".into());
            }

            let ssid = NSString::from_str(&name);
            // Recheck the network and security against a fresh scan before passing a credential to CoreWLAN.
            let scan = unsafe { interface.scanForNetworksWithName_error(Some(&ssid)) }
                .map_err(|_| "Could not find this Wi-Fi network. Scan again and retry.")?;
            let network = scan
                .iter()
                .filter(|network| supports_personal(network) && unsafe { network.ssid() }.as_deref() == Some(&*ssid))
                .max_by_key(|network| unsafe { network.rssiValue() })
                .ok_or("This Wi-Fi network is no longer available. Scan again and retry.")?;

            check_kiosk(&app)?.blocking_recv().map_err(|_| KIOSK_REQUIRED.to_string())??;
            let secret = password.as_deref().map(NSString::from_str);
            // SAFETY: CoreWLAN uses the selected scan result and the transient password on this worker.
            unsafe { interface.associateToNetwork_password_error(&network, secret.as_deref()) }
                .map_err(|_| {
                    if secret.is_none() {
                        "macOS could not use a saved password. Enter the Wi-Fi password and try again.".into()
                    } else {
                        "Could not join this Wi-Fi network. Check the password or try scanning again.".into()
                    }
                })
        })
    })
    .await
    .map_err(|_| "Could not join the Wi-Fi network.".to_string())?
}
