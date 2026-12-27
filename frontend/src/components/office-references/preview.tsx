import { createContext, lazy, Suspense, useContext, useState, type ReactNode } from "react";
import { isReference, type Reference } from "./model";

const PreviewDialog = lazy(() => import("./PreviewDialog"));
export type Preview = Reference & { trigger: HTMLElement };
const OpenReference = createContext<(target: Preview) => void>(() => {});
export const useOpenReference = () => useContext(OpenReference);

// No reads on mount, hover, receipt, paste or collaborative updates.
export function ReferencePreviews({ children }: { children: ReactNode }) {
  const [current, open] = useState<Preview | null>(null);
  return (
    <OpenReference.Provider value={open}>
      {children}
      {current && isReference(current) && (
        <Suspense fallback={null}>
          <PreviewDialog key={current.path} target={current} close={() => open(null)} />
        </Suspense>
      )}
    </OpenReference.Provider>
  );
}
