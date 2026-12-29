import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, request } from "@/lib/api";

// Coalesce bursts, with at most one read in flight and one catch-up queued.
// Keep the current snapshot during a refresh, except when access has ended.
export function useOfficeResource<T>(path: string | null, owner?: string, debounceMs = 75) {
  const [state, setState] = useState<{
    path: string;
    owner?: string;
    data?: T;
    error?: string;
    denied?: boolean;
  }>();
  const run = useRef<() => void>(undefined);
  const refresh = useCallback(() => run.current?.(), []);
  useEffect(() => {
    if (!path) {
      setState(undefined);
      return;
    }
    const controller = new AbortController();
    let timer: number | undefined,
      running = false,
      queued = false;
    function schedule() {
      if (running) {
        queued = true;
        return;
      }
      if (timer === undefined) timer = window.setTimeout(load, debounceMs);
    }
    async function load() {
      if (!path) return;
      timer = undefined;
      queued = false;
      running = true;
      try {
        const data = await request<T>(path, { signal: controller.signal });
        if (!controller.signal.aborted) setState({ path, owner, data });
      } catch (error) {
        if (controller.signal.aborted) return;
        const denied = error instanceof ApiError && [401, 403, 404].includes(error.status);
        setState((previous) => ({
          path,
          owner,
          denied,
          data: !denied && previous?.path === path && previous.owner === owner ? previous.data : undefined,
          error: error instanceof Error ? error.message : "Could not refresh this page.",
        }));
      } finally {
        running = false;
        if (queued && !controller.signal.aborted) schedule();
      }
    }
    run.current = schedule;
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      run.current = undefined;
    };
  }, [path, owner, debounceMs]);
  const active = path && state?.path === path && state.owner === owner ? state : undefined;
  return { data: active?.data, error: active?.error, denied: active?.denied, refresh };
}
