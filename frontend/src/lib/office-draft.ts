import { useLayoutEffect, useSyncExternalStore } from "react";

// Only presence is shared. The draft itself stays in the editor.
type KeepsDraft = (pathname: string) => boolean;
const editors = new Map<symbol, KeepsDraft | undefined>();
const listeners = new Set<() => void>();
function beforeUnload(event: BeforeUnloadEvent) {
  if (!editors.size) return;
  event.preventDefault();
  event.returnValue = true;
}
function changed() {
  if (editors.size) window.addEventListener("beforeunload", beforeUnload);
  else window.removeEventListener("beforeunload", beforeUnload);
  listeners.forEach((listener) => listener());
}
export function blocksDraftNavigation(pathname: string) {
  for (const keeps of editors.values()) if (!keeps?.(pathname)) return true;
  return false;
}
export function useOfficeDraft(unsaved: boolean, keeps?: KeepsDraft) {
  useLayoutEffect(() => {
    if (!unsaved) return;
    const token = Symbol();
    editors.set(token, keeps);
    changed();
    return () => {
      editors.delete(token);
      changed();
    };
  }, [unsaved, keeps]);
}

export function usePendingDrafts() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => editors.size > 0,
  );
}
