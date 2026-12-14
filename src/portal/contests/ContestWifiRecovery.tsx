import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";

type WifiNetwork = { name: string; saved: boolean; open: boolean };
type WifiScan = { connected: string | null; networks: WifiNetwork[] };
type CaptivePortalStatus = { required: boolean; url: string | null; gateway: string | null };

function subscribeToNetwork(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function browserOnline() {
  return navigator.onLine;
}

type RecoveryProps = {
  serverReachable: boolean | null;
  checkingConnection: boolean;
  reconnect: () => void;
  restricted: boolean;
  portalOpen: boolean;
  onPortalOpenChange: (open: boolean) => void;
};

export function ContestWifiRecovery({
  serverReachable,
  checkingConnection,
  reconnect,
  restricted,
  portalOpen,
  onPortalOpenChange,
}: RecoveryProps) {
  const online = useSyncExternalStore(subscribeToNetwork, browserOnline);
  const disconnected = !online || serverReachable === false;
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState<"scan" | "join" | null>(null);
  const [scan, setScan] = useState<WifiScan | null>(null);
  const [selected, setSelected] = useState<WifiNetwork | null>(null);
  const [joined, setJoined] = useState(false);
  const [hadOutage, setHadOutage] = useState(false);
  const [dismissedForOutage, setDismissedForOutage] = useState(false);
  const [portalStatus, setPortalStatus] = useState<CaptivePortalStatus | null>(null);
  const [portalInput, setPortalInput] = useState("");
  const [error, setError] = useState("");
  const autoOpenedOutage = useRef(false);
  const mounted = useRef(true);
  const button = useRef<HTMLButtonElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void invoke("lms_contest_wifi_close_portal").catch(() => {});
      onPortalOpenChange(false);
    };
  }, [onPortalOpenChange]);

  const closePortal = useCallback(async () => {
    try {
      await invoke("lms_contest_wifi_close_portal");
    } finally {
      if (mounted.current) onPortalOpenChange(false);
    }
  }, [onPortalOpenChange]);

  const openPortal = useCallback(async (url?: string | null) => {
    setError("");
    try {
      await invoke("lms_contest_wifi_open_portal", { url: url ?? null });
      if (mounted.current) onPortalOpenChange(true);
    } catch (e) {
      if (mounted.current) {
        setError(typeof e === "string" ? e : "Could not open the network login window.");
      }
    }
  }, [onPortalOpenChange]);

  const checkCaptivePortal = useCallback(async () => {
    try {
      const result = await invoke<CaptivePortalStatus>("lms_contest_wifi_check_portal");
      if (mounted.current) setPortalStatus(result);
      return result;
    } catch {
      const fallback: CaptivePortalStatus = { required: false, url: null, gateway: null };
      if (mounted.current) setPortalStatus(fallback);
      return fallback;
    }
  }, []);

  const scanNetworks = useCallback(async () => {
    setBusy("scan");
    setScan(null);
    setSelected(null);
    setJoined(false);
    setError("");
    try {
      const result = await invoke<WifiScan>("lms_contest_wifi_scan");
      if (!mounted.current) return;
      setScan(result);
      if (result.connected) void checkCaptivePortal();
    } catch (e) {
      if (mounted.current) {
        setError(typeof e === "string" ? e : "Could not scan for Wi-Fi networks.");
      }
    } finally {
      if (mounted.current) setBusy(null);
    }
  }, [checkCaptivePortal]);

  useEffect(() => {
    if (!disconnected || restricted) return;
    const frame = window.requestAnimationFrame(() => {
      setHadOutage(true);
      if (!autoOpenedOutage.current && !dismissedForOutage && !expanded) {
        autoOpenedOutage.current = true;
        setExpanded(true);
        void scanNetworks();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [disconnected, dismissedForOutage, expanded, restricted, scanNetworks]);

  useEffect(() => {
    if (!portalOpen) return;
    const timer = window.setInterval(() => reconnect(), 2500);
    return () => window.clearInterval(timer);
  }, [portalOpen, reconnect]);

  useEffect(() => {
    if (disconnected || !online || serverReachable !== true || checkingConnection) return;
    if (!hadOutage && !joined && !portalOpen && !dismissedForOutage && !autoOpenedOutage.current) return;
    const frame = window.requestAnimationFrame(() => {
      autoOpenedOutage.current = false;
      setDismissedForOutage(false);
      if (portalOpen) void closePortal();
      if (hadOutage || joined || portalOpen) {
        if (options.current?.contains(document.activeElement)) button.current?.focus();
        setExpanded(false);
        setJoined(false);
        setHadOutage(false);
        setPortalStatus(null);
        setPortalInput("");
        setSelected(null);
        setScan(null);
        setError("");
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    checkingConnection,
    closePortal,
    disconnected,
    dismissedForOutage,
    hadOutage,
    joined,
    online,
    portalOpen,
    serverReachable,
  ]);

  async function joinNetwork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy || restricted) return;
    const target = selected;
    const password = passwordInput.current?.value ?? "";
    if (passwordInput.current) passwordInput.current.value = "";
    setBusy("join");
    setError("");
    setPortalStatus(null);
    try {
      await invoke("lms_contest_wifi_join", {
        name: target.name,
        password: target.open ? null : password || null,
      });
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
      if (!mounted.current) return;
      const portal = await checkCaptivePortal();
      if (!mounted.current) return;
      reconnect();
      setJoined(true);
      setSelected(null);
      setScan({ connected: target.name, networks: scan?.networks ?? [] });
      if (portal.required) {
        await openPortal(portal.url);
      }
    } catch (e) {
      if (mounted.current) {
        setError(typeof e === "string" ? e : "Could not join this Wi-Fi network.");
        passwordInput.current?.focus();
      }
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  const visible = disconnected || hadOutage || joined || portalOpen || busy !== null;
  if (!visible) return null;

  const status = portalOpen ? "Complete network login (LSID) in the login window. You will return to the test automatically."
    : portalStatus?.required ? "Network sign-in (LSID) required before LMS access works."
    : checkingConnection ? "Checking the LMS connection…"
    : joined && serverReachable !== true ? "Wi-Fi joined. Checking LMS connection or network sign-in…"
    : !online ? "This Mac reports no network connection."
    : serverReachable === false ? "The LMS server is unreachable." : "";

  const defaultPortalUrl = portalStatus?.url ?? portalStatus?.gateway ?? null;
  const showPortalButton = !!portalStatus?.required || !!portalStatus?.gateway || !!scan?.connected || joined || portalOpen;

  return (
    <div className={expanded ? "contest-banner contest-wifi" : "contest-wifi"} inert={restricted}>
      <div className="contest-proctor-actions">
        <button
          ref={button}
          type="button"
          className="btn btn-secondary"
          aria-expanded={expanded}
          aria-controls={expanded ? "contest-wifi-options" : undefined}
          disabled={!!busy}
          onClick={() => {
            const nextExpanded = !expanded;
            setExpanded(nextExpanded);
            if (nextExpanded) {
              setDismissedForOutage(false);
              void scanNetworks();
            } else {
              if (disconnected) setDismissedForOutage(true);
              setSelected(null);
              setScan(null);
              setJoined(false);
              setError("");
            }
          }}
        >
          {expanded ? "Collapse network options" : "Show network options"}
        </button>
        {!expanded && showPortalButton && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={!!busy}
            onClick={() => void (portalOpen ? closePortal() : openPortal(defaultPortalUrl))}
          >
            {portalOpen ? "Close login window" : "Open network login (LSID)"}
          </button>
        )}
        {status && <span role="status">{status}</span>}
      </div>
      {expanded && (
        <div ref={options} id="contest-wifi-options" className="contest-wifi-options">
          <p>
            Reconnect to your Wi-Fi or phone hotspot here, then sign in with your college LSID (local 192.x.x.x portal) if required. Your contest timer keeps running.
          </p>
          {scan && <p>Current Wi-Fi {scan.connected ? <bdi>{scan.connected}</bdi> : "unavailable"}</p>}
          {portalStatus?.gateway && (
            <p className="muted">
              Detected local gateway: <bdi>{portalStatus.gateway.replace(/^https?:\/\//, "")}</bdi>
            </p>
          )}
          {busy && <p role="status">{busy === "scan" ? "Scanning for Wi-Fi networks…" : "Joining Wi-Fi…"}</p>}
          {portalStatus?.required && (
            <p role="status">
              This network requires browser sign-in (such as college LSID login) before internet access works.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {scan && scan.networks.length === 0 && <p>No compatible networks found. Make the Wi-Fi or hotspot visible and scan again.</p>}
          {scan && scan.networks.length > 0 && (
            <fieldset className="contest-choices contest-wifi-networks" disabled={!!busy}>
              <legend>Nearby Wi-Fi networks</legend>
              <div>
                {scan.networks.map((network) => (
                  <label key={network.name}>
                    <input
                      type="radio"
                      name="contest-wifi-network"
                      checked={selected?.name === network.name}
                      onChange={() => {
                        setSelected(network);
                        setError("");
                      }}
                    />
                    <span>
                      <bdi>{network.name}</bdi>
                      {network.open ? " (open — login page may be required)" : network.saved ? " (saved)" : ""}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {selected && (
            <form className="contest-wifi-options" key={selected.name} onSubmit={(event) => void joinNetwork(event)} autoComplete="off">
              {!selected.open && (
                <label className="contest-wifi-field">
                  {selected.saved ? "Wi-Fi password (leave blank to try the saved password)" : "Type the Wi-Fi password"}
                  <input
                    ref={passwordInput}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    required={!selected.saved}
                    maxLength={64}
                    disabled={!!busy}
                    data-contest-wifi-password
                    onContextMenu={(event) => event.preventDefault()}
                  />
                </label>
              )}
              <button type="submit" className="btn btn-primary" disabled={!!busy}>
                {selected.open ? "Join open Wi-Fi" : "Join Wi-Fi"}
              </button>
            </form>
          )}
          {showPortalButton && !portalOpen && (
            <form
              className="contest-wifi-options"
              autoComplete="off"
              onSubmit={(event) => {
                event.preventDefault();
                void openPortal(portalInput.trim() || defaultPortalUrl);
              }}
            >
              <label className="contest-wifi-field">
                LSID portal address (optional, local 192.x.x.x or LAN)
                <input
                  type="text"
                  value={portalInput}
                  onChange={(event) => setPortalInput(event.target.value)}
                  placeholder={portalStatus?.gateway ? portalStatus.gateway.replace(/^https?:\/\//, "") : "e.g. 192.168.1.1:8090"}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!!busy}
                  onContextMenu={(event) => event.preventDefault()}
                />
              </label>
              <div className="contest-proctor-actions">
                <button type="submit" className="btn btn-primary" disabled={!!busy}>
                  Open network login (LSID)
                </button>
              </div>
            </form>
          )}
          <div className="contest-proctor-actions">
            <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => void scanNetworks()}>
              Scan again
            </button>
            {portalOpen && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!busy}
                onClick={() => void closePortal()}
              >
                Close login window
              </button>
            )}
            {(joined || disconnected) && (
              <button type="button" className="btn btn-secondary" disabled={checkingConnection} onClick={reconnect}>
                Check LMS connection
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
