import { useEffect } from "react";

/** Keeps the phone's screen on while someone recites: when it locks, the microphone stops. */
export function useScreenAwake(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const request = async () => {
      if (done || document.visibilityState !== "visible" || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (done) void next.release().catch(() => {});
        else lock = next;
      } catch { /* Low battery or an old browser: the screen follows the phone's own setting. */ }
    };
    // The browser drops the lock whenever the page is hidden.
    document.addEventListener("visibilitychange", request);
    void request();
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}
