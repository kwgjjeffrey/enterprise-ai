// Start the real, authorized file read on navigation intent, in parallel with
// page access and the lazy editor import. Never cache a file for later visits.
export function initialOfficeRead<T>(load: (id: string, actor: string, signal: AbortSignal) => Promise<T>) {
  let pending:
    { id: string; actor: string; ticket: string; request: Promise<T>; control: AbortController } | undefined;
  return {
    start(id: string, actor: string) {
      pending?.control.abort();
      const ticket = crypto.randomUUID();
      const control = new AbortController();
      const request = load(id, actor, control.signal);
      void request.catch(() => {}); // The destination owns the error if it mounts.
      pending = { id, actor, ticket, request, control };
      window.setTimeout(() => {
        if (pending?.ticket === ticket) {
          control.abort();
          pending = undefined;
        }
      }, 12000);
      return ticket;
    },
    take(ticket: unknown, id: string, actor: string, signal: AbortSignal) {
      const entry = pending;
      if (!entry || entry.id !== id || entry.actor !== actor || entry.ticket !== ticket) return;
      pending = undefined;
      const { control } = entry;
      signal.addEventListener("abort", () => control.abort(), { once: true });
      return entry.request;
    },
  };
}
