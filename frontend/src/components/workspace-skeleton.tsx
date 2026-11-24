import { Skeleton } from "@/components/ui/skeleton";

// Omni PageShell supplies layout; reuse the installed shadcn loading primitive.
export function WorkspaceSkeleton({ label, variant = "page" }: {
  label: string;
  variant?: "page" | "list" | "table" | "form";
}) {
  const compact = variant === "list";
  return <div role="status" aria-label={label} className={compact ? "grid gap-3 py-3" : "grid gap-4 p-5"}>
    <div aria-hidden="true" className="grid gap-3">
      {!compact && <Skeleton className="h-6 w-1/4 motion-reduce:animate-none"/>}
      {[0, 1, 2, 3].map(row => variant === "table" ? (
        <div key={row} className="grid grid-cols-3 gap-4 border-b pb-3">
          <Skeleton className="h-4 w-4/5 motion-reduce:animate-none"/>
          <Skeleton className="h-4 w-3/5 motion-reduce:animate-none"/>
          <Skeleton className="h-4 w-2/3 motion-reduce:animate-none"/>
        </div>
      ) : <Skeleton key={row} className={`${compact ? "h-7" : "h-12"} ${row % 2 ? "w-4/5" : "w-full"} motion-reduce:animate-none`}/>)}
    </div>
  </div>;
}
