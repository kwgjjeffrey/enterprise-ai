import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { ReferencePreviews } from "@/components/office-references/preview";
import { useLocation } from "react-router-dom";
import { assetObject, type SemanticObject } from "./semantic-objects";
import { pageAssetAt } from "../pages/agent-prompts";

type Reader = () => SemanticObject | null;
const ObjectContext = createContext<Set<Reader> | null>(null);

/** Register suppliers, not rendered values. Reading the active selection must
 * not subscribe the assistant or the workspace to every keystroke or cell. */
export function SemanticObjectScope({ children }: { children: ReactNode }) {
  const readers = useRef(new Set<Reader>());
  return <ObjectContext.Provider value={readers.current}><ReferencePreviews>{children}</ReferencePreviews></ObjectContext.Provider>;
}

export function useSemanticObject(read: Reader, active = true) {
  const readers = useContext(ObjectContext);
  const latest = useRef(read);
  useLayoutEffect(() => {
    latest.current = read;
  });
  useLayoutEffect(() => {
    if (!active || !readers) return;
    const current = () => latest.current();
    readers.add(current);
    return () => {
      readers.delete(current);
    };
  }, [readers, active]);
  return read;
}

export function pageObject(asset: string): SemanticObject {
  const label = asset.split("/").slice(-2).join(" · ").replaceAll("_", " ");
  return assetObject({ asset_path: asset, display_name: label, type: "page" });
}

export function useCurrentObject(): Reader {
  const readers = useContext(ObjectContext);
  const { pathname, search } = useLocation();
  return () => {
    const read = readers && Array.from(readers).at(-1);
    if (read) return read();
    const asset = pageAssetAt(pathname, search);
    return asset ? pageObject(asset) : null;
  };
}
