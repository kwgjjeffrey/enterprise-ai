// These bundled portraits belong only to the three reserved non-login
// contacts. Real employees always use the workspace profile or initials.
const portraits = import.meta.glob<string>("./portraits/*.jpg", {
  eager: true,
  import: "default",
  query: "?url&no-inline",
});
export function avatarFor(id?: string | null, src?: string | null) {
  return src || (id && portraits["./portraits/" + id + ".jpg"]) || undefined;
}
