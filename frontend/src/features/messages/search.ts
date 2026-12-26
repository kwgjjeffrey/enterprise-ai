import type { RegisteredPerson } from "@/components/omni/people-source";

export type Pronunciation = { full: string; initials: string };
export type NameIndex = Map<string, Pronunciation>;
export const han = /\p{Script=Han}/u;

// Match a username exactly before trying separator-free names and initials.
// Keep an umlaut equivalent for names such as 吕 (lü, lv and lu).
export const fold = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/u\u0308/g, "v")
    .replace(/\p{Mark}/gu, "")
    .trim();
const join = (text: string) => fold(text).replace(/[\s.'’_·-]+/g, "");

export function searchNames<T>(
  records: T[],
  name: (record: T) => string,
  index: NameIndex,
  identity?: (record: T) => string[],
) {
  const entries = records.map((item) => {
    const label = name(item);
    const keys = [fold(label), join(label), ...(identity?.(item).map(fold) ?? [])];
    const alias = index.get(label);
    if (alias) keys.push(alias.full, alias.full.replaceAll("v", "u"), alias.initials);
    return { item, keys };
  });
  return (input: string) => {
    const query = fold(input).replace(/^@/, "");
    if (!query) return records;
    const compact = join(query);
    const exact: T[] = [],
      prefix: T[] = [],
      partial: T[] = [];
    for (const { item, keys } of entries) {
      let score = 3;
      for (const key of keys) {
        if (key === query || (compact && key === compact)) {
          score = 0;
          break;
        }
        if (key.startsWith(query) || (compact && key.startsWith(compact))) score = 1;
        else if (score > 1 && (key.includes(query) || (compact && key.includes(compact)))) score = 2;
      }
      if (score < 3) (score === 0 ? exact : score === 1 ? prefix : partial).push(item);
    }
    return [...exact, ...prefix, ...partial];
  };
}

export function contactSearch(people: RegisteredPerson[], index: NameIndex) {
  return searchNames(
    people,
    (person) => person.displayName,
    index,
    (person) => [person.id, person.email, person.email.split("@")[0]],
  );
}
