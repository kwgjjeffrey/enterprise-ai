import { useCurrentObject } from "@/features/chat/object-context";
import { assetObject, type SemanticObject } from "@/features/chat/semantic-objects";
import { useRef, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Popover } from "@base-ui/react/popover";
import { useApi } from "@/lib/api";
import { filterAssets, type AssetEntry } from "@/features/semantics/tree";
import { Button } from "@/components/ui/button";

/** The existing authorized catalog supplies identities; Base UI owns selection/focus. */
export function SemanticMentionPicker({
  anchor,
  onSelect,
  onClose,
}: {
  anchor: HTMLElement;
  onSelect: (object: SemanticObject) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const catalog = useApi<{ assets: AssetEntry[] }>("/api/semantics/catalog");
  const current = useCurrentObject();
  const [source] = useState(current);
  const pinned: AssetEntry | null = source && {
    asset_path: source.path,
    display_name: source.name,
    type: source.type,
    description: "Current " + source.type,
  };
  const items = filterAssets(
    pinned ? [pinned, ...(catalog.data?.assets ?? [])] : (catalog.data?.assets ?? []),
    query,
  ).slice(0, 100);
  const isCurrent = (asset: AssetEntry) => Boolean(source && asset.asset_path === source.path);
  return (
    <Popover.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} side="top" align="start" sideOffset={8} className="z-50">
          <Popover.Popup
            initialFocus={input}
            finalFocus={() => anchor}
            aria-label="Mention a semantic asset"
            className="w-[min(26rem,calc(100vw-2rem))] rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg"
          >
            <Combobox.Root
              inline
              open
              autoHighlight
              items={items}
              filteredItems={items}
              value={null}
              inputValue={query}
              onInputValueChange={setQuery}
              itemToStringLabel={(asset: AssetEntry) => asset.display_name || asset.asset_path}
              onValueChange={(asset) => {
                if (asset) onSelect(source && isCurrent(asset) ? source : assetObject(asset));
              }}
            >
              <Combobox.Input
                ref={input}
                aria-label="Search semantic assets"
                placeholder="Search objects and assets"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              {catalog.loading && !source ? (
                <p role="status" className="p-3 text-sm">
                  Loading assets…
                </p>
              ) : catalog.error && !source ? (
                <div role="alert" className="p-3 text-sm">
                  <p>{catalog.error}</p>
                  <Button size="sm" variant="outline" onClick={catalog.retry}>
                    Retry
                  </Button>
                </div>
              ) : (
                <>
                  {!items.length && (
                    <p role="status" className="p-3 text-sm text-muted-foreground">
                      No matching assets.
                    </p>
                  )}
                  <Combobox.List className="mt-2 max-h-64 overflow-y-auto">
                    {(asset: AssetEntry) => (
                      <Combobox.Item
                        key={asset.asset_path}
                        value={asset}
                        className="cursor-default rounded-md p-2 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                      >
                        <span className="block font-medium">
                          {asset.display_name || asset.asset_path.split("/").at(-1)}
                        </span>
                        <span className="block break-all text-xs text-muted-foreground">
                          {isCurrent(asset) ? "Current " + asset.type : asset.type + " · " + asset.asset_path}
                        </span>
                      </Combobox.Item>
                    )}
                  </Combobox.List>
                </>
              )}
            </Combobox.Root>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
