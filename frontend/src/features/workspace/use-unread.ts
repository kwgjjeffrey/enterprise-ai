import { useOfficeEvents } from "@/lib/office-events";
import { useOfficeResource } from "@/lib/office-resource";

export function useUnread(userId?: string) {
  // A burst must never cancel a slower response. The resource queues a single
  // trailing read while keeping the current badge until a new value arrives.
  const { data, refresh } = useOfficeResource<{ count: number }>(
    userId ? "/api/messages/unread" : null,
    userId,
    200,
  );
  useOfficeEvents("messages", refresh, Boolean(userId));
  return data?.count ?? 0;
}
