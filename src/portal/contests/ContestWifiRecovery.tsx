import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";

type WifiNetwork = { name: string; saved: boolean };
type WifiScan = { connected: string | null; networks: WifiNetwork[] };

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
};

export function ContestWifiRecovery({ serverReachable, checkingConnection, reconnect, restricted }: RecoveryProps) {
  const online = useSyncExternalStore(subscribeToNetwork, browserOnline);
  const disconnected = !online || serverReachable === false;
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState<"scan" | "join" | null>(null);
  const [scan, setScan] = useState<WifiScan | null>(null);
  const [selected, setSelected] = useState<WifiNetwork | null>(null);
  const [joined, setJoined] = useState(false);
  const [hadOutage, setHadOutage] = useState(false);
  const [dismissedForOutage, setDismissedForOutage] = useState(false);
  const [error, setError] = useState("");
  const autoOpenedOutage = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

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
  }, [disconnected, dismissedForOutage, expanded, restricted]);

  useEffect(() => {
    if (disconnected || !online || serverReachable !== true || checkingConnection) return;
    if (!hadOutage && !joined && !dismissedForOutage && !autoOpenedOutage.current) return;
    const frame = window.requestAnimationFrame(() => {
      autoOpenedOutage.current = false;
      setDismissedForOutage(false);
      if (hadOutage || joined) {
        if (options.current?.contains(document.activeElement)) button.current?.focus();
        setExpanded(false);
        setJoined(false);
        setHadOutage(false);
        setSelected(null);
        setScan(null);
        setError("");
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [checkingConnection, disconnected, dismissedForOutage, hadOutage, joined, online, serverReachable]);

  async function scanNetworks() {
    setBusy("scan");
    setScan(null);
    setSelected(null);
    setJoined(false);
    setError("");
    try {
      setScan(await invoke<WifiScan>("lms_contest_wifi_scan"));
    } catch (e) {
      setError(typeof e === "string" ? e : "Could not scan for Wi-Fi networks.");
    } finally {
      setBusy(null);
    }
  }

  async function joinNetwork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy || restricted) return;
    const password = passwordInput.current?.value ?? "";
    if (passwordInput.current) passwordInput.current.value = "";
    setBusy("join");
    setError("");
    try {
      await invoke("lms_contest_wifi_join", { name: selected.name, password: password || null });
      reconnect();
      setJoined(true);
      setSelected(null);
      setScan(null);
    } catch (e) {
      setError(typeof e === "string" ? e : "Could not join this Wi-Fi network.");
      passwordInput.current?.focus();
    } finally {
      setBusy(null);
    }
  }

  const status = checkingConnection ? "Checking the LMS connection…"
    : joined && serverReachable !== true ? "Wi-Fi joined. The LMS has yet to respond."
    : !online ? "This Mac reports no network connection."
    : serverReachable === false ? "The LMS server is unreachable." : "";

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
          {expanded ? "Close Wi-Fi recovery" : "Reconnect Wi-Fi"}
        </button>
        {status && <span role="status">{status}</span>}
      </div>
      {expanded && (
        <div ref={options} id="contest-wifi-options" className="contest-wifi-options">
          <p>Turn on your phone’s Wi-Fi hotspot to find it here. Your contest timer keeps running.</p>
          {scan && <p>Current Wi-Fi {scan.connected ? <bdi>{scan.connected}</bdi> : "unavailable"}</p>}
          {busy && <p role="status">{busy === "scan" ? "Scanning for Wi-Fi networks…" : "Joining Wi-Fi…"}</p>}
          {error && <p role="alert">{error}</p>}
          {scan && scan.networks.length === 0 && <p>No compatible networks found. Make the hotspot visible and scan again.</p>}
          {scan && scan.networks.length > 0 && (
            <fieldset className="contest-choices contest-wifi-networks" disabled={!!busy}>
              <legend>Nearby personal Wi-Fi networks</legend>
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
                    <span><bdi>{network.name}</bdi>{network.saved && " (saved)"}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {selected && (
            <form className="contest-wifi-options" key={selected.name} onSubmit={(event) => void joinNetwork(event)} autoComplete="off">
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
              <button type="submit" className="btn btn-primary" disabled={!!busy}>Join Wi-Fi</button>
            </form>
          )}
          <div className="contest-proctor-actions">
            <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => void scanNetworks()}>
              Scan again
            </button>
            {joined && (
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
