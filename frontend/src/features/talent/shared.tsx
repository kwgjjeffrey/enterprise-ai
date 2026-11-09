import { AlertCircle } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { availabilityLabel, type Availability } from "./page-contract";

export function CandidateAvatar({ name, large = false }: { name: string; large?: boolean }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("");
  const palette = Array.from(name).reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 6;
  return (
    <Avatar className={large ? "candidate-avatar size-20" : "candidate-avatar size-10"} aria-hidden="true">
      <AvatarFallback data-palette={palette} className={large ? "text-2xl font-semibold" : "text-xs font-semibold"}>
        {initials}
      </AvatarFallback>
    </Avatar>
  );
}

export function AvailabilityBadge({ value }: { value: Availability }) {
  return <Badge variant="outline" data-availability={value} className="availability-badge">
    <span aria-hidden="true" />{availabilityLabel[value]}
  </Badge>;
}

export function PageError({ message, retry }: { message: string; retry: () => void }) {
  return <div className="state-panel" role="alert">
    <span className="state-icon"><AlertCircle size={19} aria-hidden="true" /></span>
    <strong>Unable to load</strong>
    <p>{message}</p>
    <Button variant="outline" onClick={retry}>Try again</Button>
  </div>;
}
