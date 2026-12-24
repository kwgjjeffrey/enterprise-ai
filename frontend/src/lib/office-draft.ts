import { useLayoutEffect, useSyncExternalStore } from "react";

// Only presence is shared. The draft itself stays in the editor.
const editors = new Set<symbol>();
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
export function useOfficeDraft(unsaved: boolean) {
  useLayoutEffect(() => {
    if (!unsaved) return;
    const token = Symbol();
    editors.add(token);
    changed();
    return () => {
      editors.delete(token);
      changed();
    };
  }, [unsaved]);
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
