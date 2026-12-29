import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown, Globe2 } from "lucide-react";
import { usePortalRoot } from "@/components/omni/portal";
import { localZone } from "./time";

const supported =
  typeof Intl.supportedValuesOf === "function"
    ? Intl.supportedValuesOf("timeZone")
    : ["Asia/Shanghai", "Asia/Singapore", "Asia/Tokyo", "Europe/London", "America/Los_Angeles", "America/New_York"];
const zones = [...new Set([localZone, "UTC", ...supported])];

// The static Omni Select does not provide text search over the IANA database.
// Both page fields use this same Base UI combobox. The open search term never
// becomes calendar state, only a selected canonical zone is accepted.
export function ZoneField({
  label,
  value,
  change,
  disabled,
}: {
  label: string;
  value: string;
  change: (zone: string) => void;
  disabled?: boolean;
}) {
  const portal = usePortalRoot();
  return (
    <Combobox.Root
      items={zones}
      value={value}
      disabled={disabled}
      filter={(zone, term) =>
        zone.toLowerCase().replaceAll("_", " ").includes(term.trim().toLowerCase().replaceAll("_", " "))
      }
      onValueChange={(next) => {
        if (next) change(next);
      }}
    >
      <Combobox.Trigger aria-label={label} className="cal-zone">
        <Globe2 aria-hidden="true" size={14} />
        <span>{value.replaceAll("_", " ")}</span>
        <ChevronDown aria-hidden="true" size={14} />
      </Combobox.Trigger>
      <Combobox.Portal container={portal}>
        <Combobox.Positioner className="cal-zones" sideOffset={4} align="start">
          <Combobox.Popup className="cal-zone-popup">
            <Combobox.Input aria-label="Search time zones" placeholder="Search by city or region" />
            <Combobox.Empty>No matching time zone</Combobox.Empty>
            <Combobox.List>
              {(zone: string) => (
                <Combobox.Item key={zone} value={zone}>
                  {zone.replaceAll("_", " ")}
                  <Combobox.ItemIndicator>
                    <Check aria-hidden="true" size={14} />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
