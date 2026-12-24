import { choice, formView, identifier, integer, list, object, text } from "@/lib/pages/fields";
import { personField } from "@/lib/pages/people";
import type { FieldSchema, PageSchema } from "@/lib/pages/schema";

const string = (description: string): FieldSchema => ({ type: "string", description });
const flag = (description: string): FieldSchema => ({ type: "boolean", description });
const title = text("Document title", 180);
const body = text("Text", 1_048_576, {
  description:
    "Plain text to insert or replace, with line breaks for paragraphs. Filling the draft alone never modifies a document.",
  ui: { label: "Text", widget: "textarea" },
});
const id = identifier("Document UUID");
const revision = integer("Persisted document revision.");
const receipt = object("Saved document.", {
  id,
  revision,
  generation: integer("Editing generation after this change."),
});
const role = string("Your document access level, owner, editor or viewer.");
const snippet = object("Document available to this account.", {
  id,
  title,
  ownerId: string("Owner account ID."),
  ownerName: string("Owner name."),
  role,
  updatedAt: integer("Last edit time in Unix milliseconds."),
  revision,
  archived: flag("Whether this document is archived."),
  excerpt: string("Opening text."),
});
const member = object("Account with document access.", {
  userId: string("Registered account ID."),
  name: string("Display name."),
  role: string("Current access level."),
});
const members = list("People who can access this document.", member);
const version = integer("Revision to preview or restore.");
const accessRevision = integer("Revision of this document's sharing list.");
const commentId = string("Document comment UUID.");
const creation =
  "Search Docs by title or body, open a document by its ID, or create a private document with a title and optional initial text.";
const editing =
  "Read or edit the open collaborative Docs document. Read document.text and selection before editing. Changes apply to the same document and named access list used by the editor. Use append or replaceText for a targeted change. A full replacement removes all formatting, while restoration preserves historical formatting.";

export const docsPage: PageSchema = {
  asset_path: "recruitment/docs/list",
  display_name: "Docs",
  description: creation,
  default_view: "main",
  screen: "docs",
  invocation: { kind: "page", target: "recruitment", route: "/docs", handler: "recruitment/docs/list" },
  views: {
    main: formView(
      creation,
      "/docs",
      {
        q: text("Search documents", 160),
        scope: {
          ...choice(
            "Documents",
            { all: "All", mine: "Owned by me", shared: "Shared with me", archived: "Archive" },
            "all",
          ),
          ui: {
            label: "Documents",
            widget: "tabs",
            labels: { all: "All", mine: "Owned by me", shared: "Shared with me", archived: "Archive" },
          },
        },
        page: {
          ...integer("Current result page, starting at 1."),
          default: 1,
          minimum: 1,
          maximum: 20_000,
          ui: { label: "Page", widget: "hidden" },
        },
        title,
        text: body,
        template: choice(
          "Template",
          { blank: "Blank document", meeting: "Meeting notes", brief: "Project brief" },
          "blank",
        ),
      },
      [],
      {
        actions: {
          create: {
            label: "Create document",
            requires: ["title"],
            description: "Create and open a private document. Optionally include text.",
            returns: receipt,
          },
        },
        returns: object("Current documents and search results.", {
          items: list("Up to 50 documents, most recently edited first.", snippet),
          more: flag("Another page is available."),
        }),
      },
    ),
  },
};

export const docPage: PageSchema = {
  asset_path: "recruitment/docs/document",
  display_name: "Document",
  description: editing,
  default_view: "main",
  screen: "docs",
  invocation: { kind: "page", target: "recruitment", route: "/docs/:id", handler: "recruitment/docs/document" },
  views: {
    main: formView(
      editing,
      "/docs/:id",
      {
        id,
        title,
        text: body,
        find: text("Exact phrase", 4096, {
          description: "An exact phrase occurring once in one line. Include enough text to disambiguate it.",
        }),
        personId: personField("Person", "Account to share with or remove."),
        role: choice("Access", { viewer: "Can view", editor: "Can edit", remove: "Remove access" }, "editor"),
        version: { ...version, default: 0, minimum: 0, ui: { widget: "hidden", label: "Version" } },
        comment: text("Comment", 4000, { ui: { label: "Comment", widget: "textarea" } }),
        url: text("Link URL", 4096, { description: "HTTP, HTTPS, email or telephone URL for the selected text." }),
      },
      ["id"],
      {
        actions: {
          rename: { label: "Rename", requires: ["title"], description: "Change the title only.", returns: receipt },
          append: {
            label: "Append",
            requires: ["text"],
            description: "Append new paragraphs, preserving existing rich content.",
            returns: receipt,
          },
          replaceText: {
            label: "Replace phrase",
            requires: ["find", "text"],
            description:
              "Replace the unique phrase in find with text. Empty text removes the phrase. Retains surrounding formatting.",
            returns: receipt,
          },
          replaceSelection: {
            label: "Replace selection",
            requires: ["text"],
            description: "Replace only the current nonempty editor selection with plain text.",
            returns: receipt,
          },
          replace: {
            label: "Replace document",
            requires: ["text"],
            description:
              "Replace the entire body with plain text. Removes existing rich formatting and starts a new editing generation.",
            returns: receipt,
          },
          bold: { label: "Bold", description: "Toggle bold on the current selection.", returns: receipt },
          heading: {
            label: "Heading",
            description: "Toggle the current paragraph between a level-two heading and body text.",
            returns: receipt,
          },
          link: {
            label: "Add link",
            requires: ["url"],
            description: "Turn the selected text into a link, or insert the URL when there is no selection.",
            returns: receipt,
          },
          share: {
            label: "Update access",
            requires: ["personId", "role"],
            description: "Owner only. Share with a named account, change its role, or revoke its access.",
            returns: object("Updated audience.", { id, accessRevision, members }),
          },
          comment: {
            label: "Post comment",
            requires: ["comment"],
            description: "Add a comment as the current account. Quotes up to 1000 characters of the selection.",
            returns: object("Posted comment.", { id: commentId }),
          },
          restore: {
            label: "Restore version",
            requires: ["version"],
            description:
              "Restore a previous revision's title and rich content as a new version. Existing history is retained.",
            returns: receipt,
          },
          archive: {
            label: "Archive",
            description: "Owner only. Archive this document and suspend collaborator access.",
            returns: receipt,
          },
          reopen: {
            label: "Reopen",
            description: "Owner only. Reopen an archived document with the same access list.",
            returns: receipt,
          },
        },
        returns: object("Document displayed by the editor and its current selection.", {
          document: object("Active collaborative document.", {
            id,
            title,
            role,
            revision,
            accessRevision,
            members,
            archived: flag("Whether this document is archived."),
            text: string("Live editor text with block boundaries, including local changes."),
            synced: flag("All local edits have been acknowledged by the server."),
            commentCount: integer("Number of open comments."),
            headings: list(
              "Current document outline.",
              object("A heading.", {
                level: integer("Heading level."),
                text: string("Heading text."),
                position: integer("Position in the editor."),
              }),
            ),
          }),
          selection: object("Current editor selection.", {
            from: integer("Start position."),
            to: integer("End position."),
            text: string("Selected text."),
          }),
          comments: list(
            "Loaded comment panel, if open.",
            object("Visible comment.", {
              id: commentId,
              name: string("Comment author."),
              quote: string("Quoted selection."),
              body: string("Comment text."),
              resolved: flag("Whether this comment is resolved."),
            }),
          ),
          versions: list(
            "Loaded history panel, if open.",
            object("Previous edit.", {
              revision,
              kind: string("Change type."),
              title,
              name: string("Editor."),
              changedAt: integer("Edit time in Unix milliseconds."),
            }),
          ),
        }),
      },
    ),
  },
};
