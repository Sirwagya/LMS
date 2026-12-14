import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

const MAX_WARNINGS = 3;
const LEFT_INCIDENT_COOLDOWN_MS = 6000;
const STABLE_RETURN_MS = 2000;
const PASTE_DEBOUNCE_MS = 1500;

export type WarningReason = "left_contest" | "paste_blocked";
export type ActiveLockdownWarning = { count: number; reason: WarningReason };

export function useContestLockdown(
  enabled: boolean,
  active: boolean,
  serverWarnings: number,
  warn: (reason: WarningReason) => void,
  externalAppOpen = false,
  onEnforcedReturn?: () => void,
  portalOpen = false,
) {
  const [localWarnings, setLocalWarnings] = useState(serverWarnings);
  const [notice, setNotice] = useState("");
  const [activeWarning, setActiveWarning] = useState<ActiveLockdownWarning | null>(null);
  const [busy, setBusy] = useState(false);
  const count = useRef(serverWarnings);
  const warnRef = useRef(warn);
  const externalAppOpenRef = useRef(externalAppOpen);
  const onEnforcedReturnRef = useRef(onEnforcedReturn);
  const portalOpenRef = useRef(portalOpen);
  const prepared = useRef(false);
  const enabling = useRef(false);
  const enforcing = useRef(false);
  const generation = useRef(0);
  const lastLeftIncidentAt = useRef(0);
  const lastPasteAt = useRef(0);
  const stableReturnSince = useRef<number | null>(null);

  useEffect(() => { warnRef.current = warn; }, [warn]);
  useEffect(() => { externalAppOpenRef.current = externalAppOpen; }, [externalAppOpen]);
  useEffect(() => { onEnforcedReturnRef.current = onEnforcedReturn; }, [onEnforcedReturn]);
  useEffect(() => { portalOpenRef.current = portalOpen; }, [portalOpen]);
  useEffect(() => {
    count.current = Math.max(serverWarnings, count.current);
  }, [serverWarnings]);

  const enforceReturn = useCallback(async () => {
    if (!enabled || enforcing.current) return;
    enforcing.current = true;
    try {
      await invoke<boolean>("lms_proctor_enforce_return");
      onEnforcedReturnRef.current?.();
    } catch {
      // Best-effort snap-back; fallback lockdown dialog prompts manually if macOS blocks activation.
    } finally {
      enforcing.current = false;
    }
  }, [enabled]);

  const prepare = useCallback(async (clearClipboard: boolean) => {
    if (!enabled) return true;
    if (enabling.current) return false;
    enabling.current = true;
    const currentGeneration = generation.current;
    setBusy(true);
    try {
      await invoke("lms_proctor_lockdown", { enabled: true, clearClipboard });
      if (currentGeneration !== generation.current) {
        void invoke("lms_proctor_lockdown", { enabled: false, clearClipboard: false }).catch(() => {});
        return false;
      }
      prepared.current = true;
      setNotice("");
      return true;
    } catch {
      setNotice("Could not apply macOS contest lockdown. Reopen fullscreen and try again.");
      return false;
    } finally {
      enabling.current = false;
      setBusy(false);
    }
  }, [enabled]);

  const release = useCallback(() => {
    generation.current++;
    if (!prepared.current) return;
    prepared.current = false;
    setActiveWarning(null);
    void invoke("lms_proctor_lockdown", { enabled: false, clearClipboard: false }).catch(() => {});
  }, []);

  const dismissWarning = useCallback(() => {
    setActiveWarning(null);
    void enforceReturn();
  }, [enforceReturn]);

  useEffect(() => () => release(), [release]);

  useEffect(() => {
    if (!enabled || !active || !externalAppOpen) return;
    void enforceReturn();
  }, [active, enabled, enforceReturn, externalAppOpen]);

  useEffect(() => {
    if (!enabled || !active) return;
    if (!prepared.current) void prepare(true);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let away = false;
    let checking = false;
    let restore: number | undefined;
    const issue = (reason: WarningReason) => {
      if (count.current >= MAX_WARNINGS) return;
      count.current++;
      setLocalWarnings(count.current);
      setNotice(reason === "paste_blocked" ? "Paste is blocked during this contest." : "Do not switch screens or open other apps during the contest.");
      setActiveWarning({ count: count.current, reason });
      warnRef.current(reason);
    };
    const leave = () => {
      if (disposed) return;
      const now = Date.now();
      stableReturnSince.current = null;
      if (!away && now - lastLeftIncidentAt.current >= LEFT_INCIDENT_COOLDOWN_MS) {
        away = true;
        lastLeftIncidentAt.current = now;
        issue("left_contest");
      }
      if (count.current < MAX_WARNINGS) {
        void enforceReturn();
      }
    };
    const inspect = async () => {
      if (checking || disposed) return;
      checking = true;
      try {
        const [rawFocused, fullscreen] = await Promise.all([
          getCurrentWindow().isFocused(),
          invoke<boolean>("lms_proctor_get_fullscreen"),
        ]);
        if (disposed) return;
        let focused = rawFocused;
        if (!focused && portalOpenRef.current) {
          focused = await invoke<boolean>("lms_contest_wifi_portal_focused").catch(() => false);
          if (disposed) return;
        }
        const violating = !focused || !fullscreen || externalAppOpenRef.current;
        if (violating) {
          leave();
        } else if (away) {
          const now = Date.now();
          if (stableReturnSince.current === null) {
            stableReturnSince.current = now;
          } else if (now - stableReturnSince.current >= STABLE_RETURN_MS) {
            away = false;
            stableReturnSince.current = null;
            void prepare(false);
          }
        }
      } catch {
        // A desktop API failure alone is not evidence of a rule violation.
      } finally {
        checking = false;
      }
    };
    void getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      window.clearTimeout(restore);
      if (!focused) {
        restore = window.setTimeout(() => {
          if (portalOpenRef.current) {
            void invoke<boolean>("lms_contest_wifi_portal_focused")
              .then((portalFocused) => {
                if (!portalFocused) leave();
              })
              .catch(() => leave());
          } else {
            leave();
          }
        }, 350);
      } else {
        void inspect();
      }
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch(() => {});
    const timer = window.setInterval(() => void inspect(), 1000);

    const blockPaste = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.target instanceof HTMLInputElement && event.target.hasAttribute("data-contest-wifi-password")) return;
      const now = Date.now();
      if (now - lastPasteAt.current < PASTE_DEBOUNCE_MS) return;
      lastPasteAt.current = now;
      issue("paste_blocked");
    };
    const blockKeyboardPaste = (event: KeyboardEvent) => {
      if (((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "v") ||
          (event.shiftKey && event.key === "Insert")) {
        if (!event.repeat) blockPaste(event);
        else event.preventDefault();
      }
    };
    window.addEventListener("keydown", blockKeyboardPaste, true);
    window.addEventListener("paste", blockPaste, true);
    window.addEventListener("drop", blockPaste, true);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.clearTimeout(restore);
      unlisten?.();
      window.removeEventListener("keydown", blockKeyboardPaste, true);
      window.removeEventListener("paste", blockPaste, true);
      window.removeEventListener("drop", blockPaste, true);
      release();
    };
  }, [active, enabled, enforceReturn, prepare, release]);

  const warnings = Math.max(serverWarnings, localWarnings);
  return {
    warnings,
    closing: warnings >= MAX_WARNINGS,
    notice,
    activeWarning,
    dismissWarning,
    busy,
    prepare,
    release,
  };
}
