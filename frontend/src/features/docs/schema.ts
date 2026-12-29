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
const fileKind = {
  ...string(
    "Editor type. Use recruitment/docs/document for document, recruitment/sheets/workbook for spreadsheet or recruitment/task-lists/editor for taskList.",
  ),
  enum: ["document", "spreadsheet", "taskList"],
};
const snippet = object("Accessible file in the Docs library.", {
  kind: fileKind,
  folderId: { type: ["string", "null"], description: "Folder UUID for this account, or null at the root." },
  updatedBy: string("Account that last changed the file."),
  cellCount: integer("Number of populated or styled cells. Zero for text documents."),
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
export const libraryDescription =
  "Personal folder tree for collaborative documents, spreadsheets and task lists. Use folderId to list direct children and create files there. Omit it to search the whole library. Filing does not change file access. Search all titles and document bodies, then use kind and id to open the appropriate editor. Creating a file opens it immediately. The title is optional.";
const sheetTitle = object("Saved spreadsheet.", {
  id,
  revision,
  tabId: { type: ["string", "null"], description: "Active worksheet, or null for a workbook change." },
});
const documentTemplate = choice(
  "Document template",
  { blank: "Blank document", meeting: "Meeting notes", brief: "Project brief" },
  "blank",
);
const sheetTemplate = choice(
  "Spreadsheet template",
  { blank: "Blank spreadsheet", budget: "Team budget", tracker: "Project tracker", pipeline: "Hiring plan" },
  "blank",
);
const search = text("Search documents", 180);
const collection = (labels: Record<string, string>): FieldSchema => ({
  ...choice("Collection", labels, "all"),
  ui: { label: "Collection", widget: "tabs", labels },
});
const fileId = identifier("File to open or restore");

// Existing /sheets bookmarks and signed invocations keep their parameter
// names. Both routes render this single library and the same typed results.
export function libraryView(legacy: boolean, tasks = false) {
  const taskAction = {
    label: "New task list",
    description:
      "Create a private task list in folderId with an optional title. To import one version 1 list, supply its definition in taskLists.",
    returns: object("Created task list.", {
      id,
      revision,
      taskId: { type: ["string", "null"], description: "Empty for list creation." },
    }),
  };
  const docAction = {
    label: "Create document",
    description:
      "Open a private text document. Optionally provide title, text and " +
      (legacy ? "documentTemplate" : "template") +
      ".",
    returns: receipt,
  };
  const sheetAction = {
    label: "Create spreadsheet",
    description:
      "Open a private spreadsheet. Optionally provide title and " +
      (legacy ? "template" : "sheetTemplate") +
      ".",
    returns: sheetTitle,
  };
  const fields: Record<string, FieldSchema> = legacy
    ? {
        search,
        scope: collection({ all: "All", owned: "Owned by me", shared: "Shared with me", trash: "Archive" }),
        offset: { ...integer("Skip this many results."), minimum: 0, maximum: 999950, default: 0 },
        template: sheetTemplate,
        documentTemplate,
        workbookId: fileId,
      }
    : {
        q: search,
        scope: collection({ all: "All", mine: "Owned by me", shared: "Shared with me", archived: "Archive" }),
        page: {
          ...integer("Current result page, starting at 1."),
          default: 1,
          minimum: 1,
          maximum: 20_000,
          ui: { label: "Page", widget: "hidden" },
        },
        template: documentTemplate,
        sheetTemplate,
        fileId,
      };
  const target = legacy ? "workbookId" : "fileId";
  const filed = object("Organized folder or file.", { id: identifier("Folder or file UUID") });
  return formView(
    libraryDescription,
    tasks ? "/tasks" : legacy ? "/sheets" : "/docs",
    {
      ...fields,
      folderId: identifier("Current folder UUID for browsing and creation, empty for all files"),
      taskLists: {
        ...list(
          "Optional single version 1 list with title, fields, roles and items to import as a new file.",
          { type: "object", additionalProperties: true, description: "Task list definition." },
        ),
        default: [],
        maxItems: 1,
      },
      folderName: text("Folder name", 120, {
        ui: { label: "Folder name", widget: "text", placeholder: "Folder name" },
      }),
      destination: text("Destination", 36, {
        default: "root",
        description: "Folder UUID from folders, or root to remove a file or folder from its parent.",
        ui: { label: "Destination", widget: "select" },
      }),
      fileKind: choice(
        "File to move",
        { document: "Document", spreadsheet: "Spreadsheet", taskList: "Task list" },
        "document",
      ),
      title,
      text: body,
      kind: choice(
        "File type",
        { all: "All types", document: "Documents", spreadsheet: "Spreadsheets", taskList: "Task lists" },
        tasks ? "taskList" : "all",
      ),
    },
    [],
    {
      actions: {
        createFolder: {
          label: "New folder",
          description: "Create a folder named folderName under folderId, or at the root if empty.",
          requires: ["folderName"],
          returns: filed,
        },
        renameFolder: {
          label: "Rename folder",
          description: "Rename folderId to folderName.",
          requires: ["folderId", "folderName"],
          returns: filed,
        },
        moveFolder: {
          label: "Move folder",
          description: "Move folderId to destination without changing file permissions.",
          requires: ["folderId", "destination"],
          returns: filed,
        },
        removeFolder: {
          label: "Remove folder",
          description: "Remove folderId. Its files return to the root. Move subfolders out first.",
          requires: ["folderId"],
          returns: filed,
        },
        moveFile: {
          label: "Move file",
          description:
            "File the specified " + target + " and fileKind under destination in your own library.",
          requires: [target, "fileKind", "destination"],
          returns: filed,
        },
        create: tasks ? taskAction : legacy ? sheetAction : docAction,
        [tasks ? "createDocument" : "createTaskList"]: tasks ? docAction : taskAction,
        [legacy ? "createDocument" : "createSpreadsheet"]: legacy ? docAction : sheetAction,
        open: {
          label: "Open file",
          requires: [target],
          description: "Open a visible file in its native editor using " + target + ".",
          returns: object("Opened file.", { id, kind: fileKind }),
        },
        restore: {
          label: "Restore",
          requires: [target],
          description: "Restore and open an archived file you own using " + target + ".",
          returns: object(
            "Restored file.",
            { id, revision, tabId: sheetTitle.properties.tabId, generation: receipt.properties.generation },
            ["id", "revision"],
          ),
        },
      },
      returns: object("Current Docs library.", {
        folders: list(
          "Personal folder tree, including empty folders.",
          object("Folder.", {
            id: identifier("Folder UUID"),
            name: string("Folder name."),
            parentId: { type: ["string", "null"], description: "Parent UUID or null for the root." },
          }),
        ),
        items: list("Up to 50 files ordered by last edit.", snippet),
        types: list("Visible file types.", fileKind),
        creatable: list("Creatable file types.", fileKind),
        [legacy ? "hasMore" : "more"]: flag("Another page is available."),
      }),
    },
  );
}
export const blockKinds = {
  taskList: "Task list",
  spreadsheet: "Spreadsheet",
  document: "Document",
  conversation: "Conversation",
  codex: "Codex",
  myflicker: "MyFlicker",
  workbuddy: "WorkBuddy",
  orca: "Orca",
};
export const textStyles = {
  paragraph: "Text",
  h1: "Heading 1",
  h2: "Heading 2",
  h3: "Heading 3",
  h4: "Heading 4",
  bulletList: "Bulleted list",
  orderedList: "Numbered list",
  checklist: "To-do list",
  blockquote: "Quote",
  codeBlock: "Code block",
  horizontalRule: "Divider",
  table: "Table",
  bold: "Bold",
  italic: "Italic",
  underline: "Underline",
  strike: "Strikethrough",
  code: "Inline code",
  clear: "Clear formatting",
};
const blockTarget = ["blockKind", "sourceId", "blockPosition"];
const blockId = text("Source ID", 200, {
  description: "File or conversation UUID, or the native thread ID of a local agent session.",
});
const sourceResult = object("Linked editor result.", {
  sourceId: blockId,
  data: {
    type: "object",
    additionalProperties: true,
    description: "Native workbook or task list observation for a read, or the action receipt for a write.",
  },
});
const editing =
  "Read or edit the open collaborative Docs document. Read document.text, document.blocks and selection before editing. Use readBlock and editBlock directly on a spreadsheet or task list in document.blocks. No manual Open step or navigation is needed. Each linked file controls its own access. Use append or replaceText for a targeted change. A full replacement removes all formatting, while restoration preserves historical formatting.";

export const docsPage: PageSchema = {
  asset_path: "recruitment/docs/list",
  display_name: "Docs",
  description: libraryDescription,
  default_view: "main",
  screen: "docs",
  invocation: { kind: "page", target: "recruitment", route: "/docs", handler: "recruitment/docs/list" },
  views: { main: libraryView(false) },
};

export const docPage: PageSchema = {
  asset_path: "recruitment/docs/document",
  display_name: "Document",
  description: editing,
  default_view: "main",
  screen: "docs",
  invocation: {
    kind: "page",
    target: "recruitment",
    route: "/docs/:id",
    handler: "recruitment/docs/document",
  },
  views: {
    main: formView(
      editing,
      "/docs/:id",
      {
        id,
        title,
        text: body,
        blockKind: choice("Block source", blockKinds, "spreadsheet"),
        sourceId: blockId,
        blockTitle: text("New file name", 180, {
          ui: { widget: "text", label: "New file name", placeholder: "New file name" },
        }),
        blockParams: {
          ...list(
            "One parameter object for the linked editor. Use the same field names and action as recruitment/sheets/workbook or recruitment/task-lists/editor. Omit id. For a read, omit action.",
            {
              type: "object",
              additionalProperties: true,
              description: "Parameters for the native source editor.",
            },
          ),
          maxItems: 1,
          default: [],
        },
        textStyle: choice("Text style", textStyles, "paragraph"),
        styleTarget: text("Text to format", 4096, {
          description:
            "Optional unique plain text within one line. Omit to format the current paragraph or selection.",
        }),
        blockSearch: text("Search sources", 180, {
          ui: { label: "Search sources", widget: "text", placeholder: "Search sources" },
        }),
        blockPosition: {
          ...integer("Position of a preview in document.blocks. Read again after an edit."),
          default: 0,
          minimum: 0,
        },
        find: text("Exact phrase", 4096, {
          description: "An exact phrase occurring once in one line. Include enough text to disambiguate it.",
        }),
        personId: personField("Person", "Account to share with or remove."),
        role: choice("Access", { viewer: "Can view", editor: "Can edit", remove: "Remove access" }, "editor"),
        version: { ...version, default: 0, minimum: 0, ui: { widget: "hidden", label: "Version" } },
        comment: text("Comment", 4000, { ui: { label: "Comment", widget: "textarea" } }),
        url: text("Link URL", 4096, {
          description: "HTTP, HTTPS, email or telephone URL for the selected text.",
        }),
      },
      ["id"],
      {
        actions: {
          insertBlock: {
            label: "Insert block",
            description:
              "Insert a linked preview at the caret using blockKind and sourceId. The source must be accessible to the current user. Readers need independent access.",
            requires: ["blockKind", "sourceId"],
            returns: receipt,
          },
          createBlock: {
            label: "Create and insert",
            description:
              "Create a new private spreadsheet or taskList using blockTitle, insert a reference at the caret and return its sourceId.",
            requires: ["blockKind", "blockTitle"],
            returns: object("Inserted source.", { sourceId: blockId, revision }),
          },
          readBlock: {
            label: "Read block",
            description:
              "Read the original file directly from Docs, including when the preview is collapsed. Supply blockKind, sourceId and blockPosition from document.blocks. Returns native workbook, sheets and cells for optional blockParams [{range, tabId}] or the complete task list, fields, items and revision. Omit blockParams to read the current selection.",
            requires: blockTarget,
            returns: sourceResult,
          },
          editBlock: {
            label: "Edit block",
            description:
              "Edit the original accessible file directly from Docs. Resupply the three block locators and one blockParams entry. For spreadsheets use save with range and input, paste, clear, style, fill, sortAscending, sortDescending, rename, addTab, renameTab or deleteTab. Use tabId to target a sheet. For task lists use add_task, update_task, remove_task, add_field, update_field or rename_list with expectedRevision and one edit entry, or field_search with fieldId and query. For add_task supply edit [{values}]. For update_task supply edit [{taskId, expected, changes}] using field IDs and prior values in expected. Read again after saving.",
            requires: [...blockTarget, "blockParams"],
            returns: sourceResult,
          },
          closeBlock: {
            label: "Release block",
            description: "Optionally release the current background file selection. An editor opened by the user stays open.",
            returns: object("Released selection.", { id: identifier("Released source ID, empty if none") }),
          },
          formatBlock: {
            label: "Format text",
            description:
              "Use textStyle to set a heading, paragraph or list, insert a divider or table, or toggle an inline mark. Include styleTarget to select a unique phrase first.",
            requires: ["textStyle"],
            returns: receipt,
          },
          removeBlock: {
            label: "Remove block",
            description:
              "Remove only the preview matching blockPosition, blockKind and sourceId from the current document.",
            requires: ["blockKind", "sourceId", "blockPosition"],
            returns: receipt,
          },
          rename: {
            label: "Rename",
            requires: ["title"],
            description: "Change the title only.",
            returns: receipt,
          },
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
            description:
              "Add a comment as the current account. Follows the selection across concurrent edits and quotes up to 1000 characters.",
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
            blocks: list(
              "Linked sources in document order. Use readBlock with kind as blockKind, sourceId and position as blockPosition. Original file permissions apply.",
              object("Inline preview.", {
                kind: { ...string("Source type."), enum: Object.keys(blockKinds) },
                sourceId: blockId,
                position: integer("Current blockPosition for readBlock, editBlock or removeBlock."),
              }),
            ),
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
            styles: list("Active paragraph and text formatting at this selection.", string("Style name.")),
          }),
          comments: list(
            "Loaded comments, including active review marks on the document.",
            object("Visible comment.", {
              id: commentId,
              name: string("Comment author."),
              quote: string("Quoted selection."),
              located: flag("Whether this open comment still points to text in the current document."),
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
