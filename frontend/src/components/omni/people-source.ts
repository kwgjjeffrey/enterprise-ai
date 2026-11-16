/** ATS identity/data adapter for the Omni PersonSelect mother component. */
export const PEOPLE_SOURCE = "ats-registered-people";
export type RegisteredPerson = { id: string; displayName: string; email: string; avatarUrl?: string | null };
export function personOptions(people: RegisteredPerson[], params: Record<string, string> = {}) {
  const query = (params.q ?? "").trim().toLocaleLowerCase();
  const ids = params.usernames === undefined ? null : new Set(params.usernames.split(","));
  return people.filter(person => ids ? ids.has(person.id) : !query || `${person.displayName} ${person.email}`.toLocaleLowerCase().includes(query))
    .map(person => ({ value: person.id, label: person.displayName, meta: { username: person.email, avatar: person.avatarUrl ?? "" } }));
}
export async function registeredPeople(params: Record<string, string>) {
  const { request } = await import("@/lib/api");
  return { ok: true, options: personOptions(await request<RegisteredPerson[]>("/api/evaluators"), params) };
}
