/** Old interview and assistant links can carry a private fragment. Keep the
 * rewrite in the browser and leave both search and hash bytes untouched. */
export function canonicalRecruitmentPath(path: string, search: string) {
  if (/^\/recruitment\/?$/.test(path)) return "/recruitment/talent";
  if (/^\/(talent|applications|jobs|leads|settings|interviews)(?:\/|$)/.test(path)) return "/recruitment" + path;
  const query = new URLSearchParams(search);
  if (/^\/tasks\/?$/.test(path) && ["task", "type", "status"].some(key => query.has(key))) return "/recruitment/tasks";
  return null;
}
