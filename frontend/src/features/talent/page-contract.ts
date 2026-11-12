import pageAssets from "../../generated/page-assets.json";
const semantics = pageAssets["recruitment/talent"];

// Generated from the same YAML catalog used by Semantics. The URL remains the source of page state.
export const talentPage = {
  id: "talent",
  views: {
    list: semantics.views.list,
    detail: {
      route: "/talent/:id",
      params: { id: { type: "string", format: "uuid" } },
      returns: { type: "object", properties: { id: { type: "string", format: "uuid" } } },
    },
  },
} as const;

const params = talentPage.views.list.params;

export const availabilityLabel = {
  open: "Open to work",
  in_conversation: "In conversation",
  unavailable: "Unavailable",
} as const;
export type Availability = keyof typeof availabilityLabel;
export const availabilityValues = params.availability.enum.filter(
  (value): value is Availability => Object.hasOwn(availabilityLabel, value),
);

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
    availability: availabilityValues.find((value) => value === status) ?? "",
    minExperience: integer(search.get("minExperience"), params.minExperience.minimum, params.minExperience.maximum),
    page: integer(search.get("page"), params.page.minimum, params.page.maximum) ?? 1,
  };
}

export function patchListQuery(current: ReturnType<typeof readListParams>, patch: Record<string, unknown>) {
  const query = listQuery(current);
  if (Object.keys(patch).some((name) => name !== "page")) query.delete("page");

  for (const [name, value] of Object.entries(patch)) {
    const schema = Object.hasOwn(params, name) ? params[name as keyof typeof params] : undefined;
    if (!schema) throw new Error(`Unknown Talent filter "${name}".`);
    if (value === null || value === "") {
      query.delete(name);
      continue;
    }
    if ("maximum" in schema) {
      if (typeof value !== "number" || !Number.isInteger(value) || value < schema.minimum || value > schema.maximum)
        throw new Error(`Invalid Talent filter "${name}".`);
    } else if (typeof value !== "string" ||
      ("enum" in schema ? !schema.enum.includes(value) : value.length > schema.maxLength)) {
      throw new Error(`Invalid Talent filter "${name}".`);
    }
    query.set(name, String(value));
  }
  return listQuery(readListParams(query));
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
