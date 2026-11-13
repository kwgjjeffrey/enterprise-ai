import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from "./ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { Separator } from "./ui/separator";

const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Shared month-precision date control. A null end date is selected here as Present. */
export function MonthPicker({ id, label, value, onChange, allowPresent = false, disabled = false }: {
  id?: string; label: string; value: string | null; onChange: (value: string | null) => void; allowPresent?: boolean; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(new Date().getFullYear());
  const match = value?.match(/^(\d{4})(?:-(\d{2}))?/);
  const selectedYear = match ? Number(match[1]) : undefined;
  const selectedMonth = match?.[2] && Number(match[2]) >= 1 && Number(match[2]) <= 12 ? match[2] : undefined;
  const display = value === null && allowPresent ? "Present" : selectedMonth ? `${months[Number(selectedMonth) - 1]} ${selectedYear}` : value || "Select month";
  const firstYear = Math.min(1900, selectedYear ?? 1900, year);
  const lastYear = Math.max(new Date().getFullYear() + 10, selectedYear ?? 0, year);
  function select(next: string | null) { onChange(next); setOpen(false); }
  return <Popover open={open} onOpenChange={next => { if (next) setYear(selectedYear ?? new Date().getFullYear()); setOpen(next); }}>
    <PopoverTrigger render={<Button id={id} type="button" variant="outline" disabled={disabled} className="w-full justify-between" aria-label={`${label}: ${display}`} />}>
      <span>{display}</span><CalendarDays data-icon="inline-end" aria-hidden="true" />
    </PopoverTrigger>
    <PopoverContent align="start" className="max-w-[calc(100vw-2rem)] gap-3 p-3">
      <PopoverHeader><PopoverTitle>{label}</PopoverTitle></PopoverHeader>
      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Previous year" onClick={() => setYear(year - 1)}><ChevronLeft aria-hidden="true" /></Button>
        <Select value={String(year)} onValueChange={next => { if (next) setYear(Number(next)); }}>
          <SelectTrigger aria-label="Year" className="flex-1"><SelectValue>{year}</SelectValue></SelectTrigger>
          <SelectContent alignItemWithTrigger={false}><SelectGroup>{Array.from({ length: lastYear - firstYear + 1 }, (_, index) => lastYear - index).map(option => <SelectItem key={option} value={String(option)}>{option}</SelectItem>)}</SelectGroup></SelectContent>
        </Select>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Next year" onClick={() => setYear(year + 1)}><ChevronRight aria-hidden="true" /></Button>
      </div>
      <ToggleGroup className="grid w-full grid-cols-3" value={selectedYear === year && selectedMonth ? [selectedMonth] : []} aria-label={`Month in ${year}`}>
        {months.map((month, index) => <ToggleGroupItem key={month} value={String(index + 1).padStart(2, "0")} aria-label={`${month} ${year}`} onClick={() => select(`${String(year).padStart(4, "0")}-${String(index + 1).padStart(2, "0")}`)}>{month.slice(0, 3)}</ToggleGroupItem>)}
      </ToggleGroup>
      <Separator />
      <div className="flex items-center justify-between gap-2">
        {allowPresent ? <Button type="button" variant={value === null ? "secondary" : "outline"} size="sm" onClick={() => select(null)}>Present</Button> : <Button type="button" variant="ghost" size="sm" onClick={() => select("")}>Clear</Button>}
        <Button type="button" variant="ghost" size="sm" onClick={() => { const date = new Date(); select(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`); }}>This month</Button>
      </div>
    </PopoverContent>
  </Popover>;
}
