import type { PageSchema } from "@/lib/pages/schema";
import { identifier, object, text } from "@/lib/pages/fields";

/** Invitations stay out of page metadata; the API checks room access. */
export const videoPage: PageSchema = {
  browser_only:"The standalone video route has no conversation connection or observed page binding.",
  asset_path: "recruitment/interviews", display_name: "Video interview",
  description: "Join the browser video room for a scheduled remote interview.",
  default_view: "room", screen: "video-interview",
  invocation: { kind: "page", target: "recruitment", route: "/recruitment/interviews/:id", handler: "recruitment/interviews" },
  views: { room: { description: "Preview devices and join a one-to-one video interview.", query: [],
    params: object("Interview room location.", { id: identifier("Interview room identifier") }),
    returns: object("Visible room state.", { status: text("Call status") }),
  } },
};
