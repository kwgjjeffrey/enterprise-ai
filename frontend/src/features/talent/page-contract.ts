// The routed page owns these parameters and results. A future semantic adapter
// can consume this contract without creating a second source of page state.
export const talentPage = {
  id: "talent",
  views: {
    list: {
      route: "/talent",
      params: {
        q: { type: "string", maxLength: 120 },
        location: { type: "string", maxLength: 100 },
        availability: { type: "string", enum: ["open", "in_conversation", "unavailable"] },
        minExperience: { type: "integer", minimum: 0, maximum: 60 },
        page: { type: "integer", minimum: 1, maximum: 10000 },
      },
      returns: { type: "object", properties: { total: { type: "integer" }, page: { type: "integer" } } },
    },
    detail: {
      route: "/talent/:id",
      params: { id: { type: "string", format: "uuid" } },
      returns: { type: "object", properties: { id: { type: "string", format: "uuid" } } },
    },
  },
} as const;

const params = talentPage.views.list.params;
export type Availability = typeof params.availability.enum[number];

export const availabilityLabel: Record<Availability, string> = {
  open: "Open to work",
  in_conversation: "In conversation",
  unavailable: "Unavailable",
};

function integer(value: string | null, minimum: number, maximum: number) {
  if (value === null || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return number >= minimum && number <= maximum ? number : null;
}

export function readListParams(search: URLSearchParams) {
  const status = search.get("availability");
  return {
    q: (search.get("q") ?? "").trim().slice(0, params.q.maxLength),
    location: (search.get("location") ?? "").slice(0, params.location.maxLength),
    availability: params.availability.enum.find((value) => value === status) ?? "",
    minExperience: integer(search.get("minExperience"), params.minExperience.minimum, params.minExperience.maximum),
    page: integer(search.get("page"), params.page.minimum, params.page.maximum) ?? 1,
  };
}

export function listQuery(filters: ReturnType<typeof readListParams>) {
  const query = new URLSearchParams();
  if (filters.q) query.set("q", filters.q);
  if (filters.location) query.set("location", filters.location);
  if (filters.availability) query.set("availability", filters.availability);
  if (filters.minExperience !== null) query.set("minExperience", String(filters.minExperience));
  if (filters.page !== 1) query.set("page", String(filters.page));
  return query;
}
