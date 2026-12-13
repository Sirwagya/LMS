import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type WifiPermission = "available" | "requestable" | "unavailable";

export function useContestWifiPermission(ready: boolean) {
  const [permission, setPermission] = useState<WifiPermission | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ready) return;
    let disposed = false;
    let timer: number | undefined;
    const started = performance.now();
    async function check(request: boolean) {
      try {
        const status = await invoke<WifiPermission>("lms_contest_wifi_permission", { request });
        if (disposed) return;
        setPermission(status);
        if (requesting && status === "requestable" && performance.now() - started < 15_000) {
          timer = window.setTimeout(() => void check(false), 500);
          return;
        }
        if (requesting && status === "requestable") setError("macOS has not confirmed Wi-Fi discovery permission.");
      } catch {
        if (!disposed) setError("Could not check Wi-Fi discovery permission.");
      }
      if (!disposed) setRequesting(false);
    }
    void check(requesting);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [ready, requesting]);

  return {
    permission, requesting, error,
    request: () => { setError(""); setRequesting(true); },
    openSettings: () => {
      setError("");
      void invoke("lms_contest_wifi_open_location_settings")
        .catch(() => setError("Could not open Location Services settings."));
    },
  };
}
