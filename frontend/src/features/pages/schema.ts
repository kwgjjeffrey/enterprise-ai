import type { FieldSchema, PageSchema } from "@/lib/pages/schema";
import { identifier, integer, list, object, strings, text } from "@/lib/pages/fields";

const asset = "recruitment/agent-apps";
const nullable = (description: string): FieldSchema => ({ type: ["string", "null"], description });
const entry = object("A published app visible to the signed-in user.", {
  id: nullable("Release ID, if issued."),
  title: { type: "string", description: "Title shown in the launcher." },
  publisher: { type: "string", description: "Publishing account." },
  version: { type: "string", description: "Pinned app or Page version." },
  components: strings("Included components from page, skill and local. Older releases may list daemon."),
  assetPath: nullable("The user's Page asset, if included. Invoke it through its own contract."),
});

export const agentAppsPage: PageSchema = {
  asset_path: asset,
  display_name: "Agent Apps",
  description: "Find installed and published Agent Apps by name or publisher and inspect their components.",
  default_view: "main",
  screen: "agent-apps",
  invocation: { kind: "page", target: "recruitment", route: "/agent-apps", handler: asset },
  views: {
    main: {
      aliases: ["/custom-pages"],
      description:
        "Filter your apps or open a release by ID. Page contents are available from their individual contracts.",
      params: object(
        "App launch parameters.",
        {
          q: text("Search apps", 160),
          page: { ...integer("Page of up to 40 apps."), minimum: 1, maximum: 100000, default: 1 },
          app: identifier("Release ID for the component overview. Clear to return to the directory."),
        },
        [],
      ),
      resetOnChange: ["page"],
      returns: object("Current app or filtered directory.", {
        items: list("Apps on this page.", entry),
        total: integer("Total matching apps."),
      }),
    },
  },
};
