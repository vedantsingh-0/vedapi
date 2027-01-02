import { useEffect, useState } from "react";

// A display hint, not a clinical event. Never infer an arrival or a cause.
export const awaitingSession = (status: string) =>
  status === "ACCEPTED" || status === "ON_THE_WAY";

export function isRunningLate(status: string, start: string, now: number) {
  return awaitingSession(status) && now > Date.parse(start);
}

export function useRunningLate(status: string, start: string, home: boolean) {
  return usePastStart(start, home && awaitingSession(status));
}

export function usePastStart(start: string, enabled: boolean) {
  const [, refresh] = useState(0);
  const late = enabled && Date.now() > Date.parse(start);
  useEffect(() => {
    if (!enabled || late) return;
    const at = Date.parse(start);
    if (!Number.isFinite(at)) return;
    // Refresh at the scheduled instant, including when a detail dialog is open.
    let timer: number;
    function schedule() {
      const remaining = at - Date.now() + 1;
      if (remaining <= 0) refresh((n) => n + 1);
      else timer = window.setTimeout(schedule, Math.min(remaining, 2147483647));
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [enabled, late, start]);
  return late;
}
