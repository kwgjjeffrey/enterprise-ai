import type { JSONContent } from "@tiptap/core";
import { matchView } from "@/lib/pages/routes";
import { pages } from "@/lib/pages/catalog";
import { surface } from "@/lib/pages/schema";
import { publicTargets } from "@/lib/pages/publication";

const builder = "$HOME/.agents/skills/agent-app-builder";
const create = 'python3 "' + builder + '/project/scripts/manage_agent_app.py" new ./my-app --name my-app';
const maker = "https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest";
export type ComponentName = "page" | "skill" | "local";
const reference = (id: string, label: string, value: string): JSONContent => ({
  type: "promptField",
  attrs: { id, kind: "reference", label, value, placeholder: label },
});
const instruction = (): JSONContent => ({
  type: "promptField",
  attrs: {
    id: "instruction",
    kind: "input",
    label: "User instruction",
    placeholder: "Describe what you want the Agent to do",
    value: "",
  },
});
const line = (...parts: (string | JSONContent)[]): JSONContent => ({
  type: "paragraph",
  content: parts.map((value) => (typeof value === "string" ? { type: "text", text: value } : value)),
});

/** Resolve the public page/form identity from the same schema and routes as Agent invocation. */
export function pageAssetAt(pathname: string, search: string): string | undefined {
  if (pathname.startsWith("/mf/")) return decodeURIComponent(pathname.slice(4));
  const query = new URLSearchParams(search);
  const candidates: { asset: string; score: number }[] = [];
  for (const page of pages) {
    if (page.browser_only) continue;
    for (const target of publicTargets(page))
      for (const section of target.sections) {
        const name = target.form ?? section,
          route = matchView(page, name, pathname, search);
        if (!route || target.requires?.some((key) => !route[key] && !query.get(key))) continue;
        const score =
          Number(Boolean(target.form)) * 100 +
          Object.keys(surface(page, name).navigation ?? {}).length * 10 +
          (target.requires?.length ?? 0);
        candidates.push({ asset: target.asset, score });
      }
  }
  return candidates.sort((a, b) => b.score - a.score)[0]?.asset;
}
function builderHelp(origin: string, parts: ComponentName[]) {
  return [
    line(
      "Use a unique project name in place of my-app. Use Agent App Builder at " +
        builder +
        "/SKILL.md. If missing, use " +
        origin +
        "/api/agent-apps/builder/install.txt.",
    ),
    line("Use the installed Superpower connector for asset discovery and calls. Bind permitted functions or tables with --asset alias=path. For tables select --columns alias=id,field with a stable key first."),
    ...(parts.includes("local")
      ? [line("Run the Builder's doctor command first. Use local/ for the database schema, named queries and jobs on the shared daemon. Leave schedules off until requested.")]
      : []),
    ...(parts.includes("skill")
      ? [line("Use the installed awesome-skill-maker. Install from " + maker + " if needed. Do not vendor it.")]
      : []),
  ];
}

export function appPrompt(origin: string, parts: ComponentName[], description: string): JSONContent {
  return {
    type: "doc",
    content: [
      line("Build a private Agent App with " + parts.join(" + ") + "."),
      description.trim() ? line(description.trim()) : line("Requirements: ", instruction()),
      ...builderHelp(origin, parts),
      line(create + " --components " + parts.join(",")),
      line(
        "Customize the project, check the selected components, commit the reviewed source, build and publish. Verify the release and return the app link.",
      ),
    ],
  };
}

export function pageAgentPrompt(_mode: "build", asset: string, url: string): JSONContent {
  return {
    type: "doc",
    content: [
      line(
        "Build a new private Agent App from ",
        reference("asset", "Page semantics", asset),
        " at ",
        reference("url", "Page URL", url),
        ".",
      ),
      ...builderHelp(new URL(url).origin, ["page"]),
      line(create + " --components page --fork " + JSON.stringify(asset)),
      line(
        "Keep the original page unchanged. Follow the connector's builder/page/SKILL.md, customize the new page, check, commit, build, publish and verify it. Return its URL.",
      ),
      line("User instruction: ", instruction()),
    ],
  };
}
