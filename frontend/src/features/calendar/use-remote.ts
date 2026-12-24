import { useEffect, useMemo, useRef, useState } from "react";
import { request } from "@/lib/api";

type Resource = { path: string };
type Snapshot<T> = { resource: Resource; version: number; data?: T; error?: string };

/**
 * A new date range, filter, or selection cancels outstanding work. A burst of
 * live changes to the same selection queues at most one follow-up request.
 * While revalidating we keep the old grid visible, but never pass its data
 * to a page action that requires the current version.
 */
export function useRemote<T>(path: string | null, version: number, wait = 0) {
  const resource = useMemo(() => (path ? { path } : null), [path]);
  const [snapshot, setSnapshot] = useState<Snapshot<T>>();
  const refresh = useRef<(target: number) => void>(undefined);
  useEffect(() => {
    if (!resource) {
      setSnapshot(undefined);
      return;
    }
    const controller = new AbortController();
    let target: number | undefined;
    let timer: number | undefined;
    let running = false;
    const load = async () => {
      timer = undefined;
      if (target === undefined || controller.signal.aborted) return;
      running = true;
      const requested = target;
      try {
        const data = await request<T>(resource.path, { signal: controller.signal });
        if (!controller.signal.aborted) setSnapshot({ resource, version: requested, data });
      } catch (error) {
        if (!controller.signal.aborted)
          setSnapshot({
            resource,
            version: requested,
            error: error instanceof Error ? error.message : "Calendar unavailable.",
          });
      } finally {
        running = false;
        if (!controller.signal.aborted && target !== requested) timer = window.setTimeout(load, 75);
      }
    };
    refresh.current = (next) => {
      if (target === next) return;
      const delay = target === undefined ? wait : 75;
      target = next;
      if (running || timer !== undefined) return;
      if (delay) timer = window.setTimeout(load, delay);
      else void load();
    };
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      refresh.current = undefined;
    };
  }, [resource, wait]);
  useEffect(() => {
    refresh.current?.(version);
  }, [resource, version, wait]);
  const active = snapshot?.resource === resource ? snapshot : undefined;
  const pending = Boolean(resource && active?.version !== version);
  return { data: active?.data, pending, error: pending ? undefined : active?.error };
}
