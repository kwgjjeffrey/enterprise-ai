import { choice, formView, identifier, integer, list, object, text } from "@/lib/pages/fields";
import type { FieldSchema, PageSchema } from "@/lib/pages/schema";
import { personField } from "@/lib/pages/people";

const value = (description: string): FieldSchema => ({ type: "string", description });
const flag = (description: string): FieldSchema => ({ type: "boolean", description });
const id = identifier("Workbook ID");
const revision = integer("Version shared by the sheets and collaborators of this workbook.");
const summary = {
  id,
  title: value("Workbook title."),
  ownerId: value("Owner account ID."),
  ownerName: value("Owner name."),
  role: value("Your role in this workbook, owner, editor or viewer."),
  updatedBy: value("Account that last changed this workbook."),
  updatedAt: integer("Last change, in Unix milliseconds."),
  cellCount: integer("Number of cells with data or formatting across all sheets."),
  archived: flag("In the owner’s trash."),
  revision,
};
const saved = object("Workbook saved on the server.", {
  id,
  revision,
  tabId: { type: ["string", "null"], description: "Worksheet affected, or null for workbook changes." },
});
const action = (label: string, description: string, requires?: string[]) => ({
  label,
  description,
  requires,
  returns: saved,
});

export const libraryFields = {
  search: text("Search spreadsheets", 180, {
    ui: { widget: "search", label: "Search spreadsheets", placeholder: "Search spreadsheets" },
  }),
  scope: {
    ...choice(
      "Collection",
      { all: "All files", owned: "Owned by me", shared: "Shared with me", trash: "Trash" },
      "all",
    ),
    ui: {
      label: "Collection",
      widget: "tabs",
      labels: { all: "All files", owned: "Owned by me", shared: "Shared with me", trash: "Trash" },
    },
  } as FieldSchema,
  offset: { ...integer("First workbook to display. Increase by 50 for the next page."), minimum: 0, default: 0 },
  title: text("Workbook title", 180, { ui: { label: "Workbook title", placeholder: "Untitled spreadsheet" } }),
  template: choice(
    "Template",
    { blank: "Blank spreadsheet", budget: "Team budget", tracker: "Project tracker", pipeline: "Hiring plan" },
    "blank",
  ),
  workbookId: identifier("Workbook to restore from trash"),
};

export const sheetsPage: PageSchema = {
  asset_path: "recruitment/sheets/list",
  display_name: "Sheets",
  screen: "sheets",
  description:
    "Browse and search accessible spreadsheets, create a private workbook or restore one you own. Open recruitment/sheets/workbook with an id to read or change cells.",
  default_view: "main",
  invocation: { kind: "page", target: "recruitment", route: "/sheets", handler: "recruitment/sheets/list" },
  views: {
    main: formView("Spreadsheet library.", "/sheets", libraryFields, [], {
      actions: {
        create: action(
          "Create spreadsheet",
          "Create and open a workbook using the selected template and optional title.",
        ),
        restore: action(
          "Restore",
          "Return the selected workbook from your trash to the library with its previous collaborators.",
          ["workbookId"],
        ),
      },
      resetOnChange: ["offset"],
      returns: object("Current library page.", {
        items: list("Workbooks in the current collection.", object("Accessible workbook.", summary)),
        hasMore: flag("At least one more workbook exists on the next page."),
      }),
    }),
  },
};

const style = object(
  "Formatting applied to this cell.",
  {
    bold: flag("Bold."),
    italic: flag("Italic."),
    underline: flag("Underline."),
    strike: flag("Strikethrough."),
    color: value("Text RGB color."),
    fill: value("Cell background RGB color."),
    align: value("Horizontal alignment."),
    format: value("Number format."),
  },
  [],
);
const resultCell = object("A cell in the selection.", {
  address: value("Worksheet-local A1 address."),
  input: value("Raw input, including the leading = for formulas."),
  display: value("Calculated and formatted display text."),
  type: value("Blank, text, number, logical, error or pending."),
  style,
  spill: flag("This display comes from an array formula in another cell."),
});

export const bookFields = {
  id,
  tabId: text("Worksheet", 36, {
    description: "Worksheet ID. Omit to keep the active tab.",
    ui: { label: "Worksheet", widget: "select", optionsFrom: "tabs" },
  }),
  range: text("Cell or range", 21, {
    default: "A1",
    description: "A1 or top-left:bottom-right range, e.g. B2:E12. Use up to 10,000 cells, through AMJ100000.",
  }),
  input: text("Cell input", 32767, {
    description:
      "Formula bar draft for the first selected cell. Start a formula with =, or prefix literal text with an apostrophe.",
  }),
  pasteText: text("Paste values", 2_000_000, {
    description:
      "Paste tab-separated rows at the top-left of the selection. Separate rows by newlines, and include = for formulas.",
    ui: { label: "Paste values", widget: "textarea", placeholder: "Paste rows from another spreadsheet" },
  }),
  format: choice(
    "Format",
    {
      bold: "Bold",
      italic: "Italic",
      underline: "Underline",
      strike: "Strikethrough",
      left: "Align left",
      center: "Center",
      right: "Align right",
      general: "Automatic",
      number: "Number",
      currency: "Currency",
      percent: "Percent",
      date: "Date",
      decimal: "Two decimals",
      integer: "Integer",
      color: "Text color",
      fill: "Fill color",
      clear: "Clear formatting",
    },
    "general",
  ),
  color: text("Color", 7, { default: "#24583F", description: "Hex RGB value for color or fill, e.g. #24583F." }),
  name: text("New name", 180, {
    description: "New workbook title or worksheet name. A sheet name may contain at most 31 characters.",
  }),
  userId: personField(
    "Collaborator",
    "Account to grant, change or remove access for. The owner can manage all sheets together.",
  ),
  role: choice("Access", { viewer: "Viewer", editor: "Editor", remove: "Remove access" }, "viewer"),
};

export const workbookPage: PageSchema = {
  asset_path: "recruitment/sheets/workbook",
  display_name: "Spreadsheet",
  screen: "sheets",
  description:
    "Read and edit a shared spreadsheet. Set tabId and range to select cells and inspect their inputs and calculated displays. Changes require an explicit action. Check the returned revision and read again to see recalculation.",
  default_view: "main",
  invocation: { kind: "page", target: "recruitment", route: "/sheets/:id", handler: "recruitment/sheets/workbook" },
  views: {
    main: formView("Workbook editor.", "/sheets/:id", bookFields, ["id"], {
      actions: {
        save: action(
          "Apply cell",
          "Save input into the first selected cell, preserving formatting. Empty input clears its contents.",
        ),
        paste: action(
          "Paste",
          "Paste pasteText at the selection’s upper-left, up to 10,000 cells. The entire paste succeeds or fails together.",
          ["pasteText"],
        ),
        clear: action("Clear contents", "Clear the selected cells, keeping styles."),
        fill: action(
          "Fill down",
          "Copy the first selected row through the rest of the range, adjusting relative formula references.",
        ),
        style: action(
          "Format cells",
          "Apply format to the selection. Bold, italic, underline and strikethrough toggle. Text color and fill use the color parameter.",
          ["format"],
        ),
        sortAscending: action(
          "Sort A to Z",
          "Sort the selected rows by the first selected column, ascending. Exclude any header from your range.",
        ),
        sortDescending: action(
          "Sort Z to A",
          "Sort the selected rows by the first selected column, descending. Exclude any header from your range.",
        ),
        rename: action("Rename spreadsheet", "Rename this workbook using name.", ["name"]),
        addTab: action("Add worksheet", "Append and open a new worksheet using name.", ["name"]),
        renameTab: action("Rename worksheet", "Rename the active worksheet and update direct formula references.", [
          "name",
        ]),
        deleteTab: action(
          "Delete worksheet",
          "Permanently delete the active worksheet. The last sheet and sheets referenced by formulas cannot be removed.",
        ),
        share: action(
          "Update access",
          "As owner, set role for userId on the entire workbook. Use remove to revoke access.",
          ["userId", "role"],
        ),
        archive: action(
          "Move to trash",
          "As owner, move this workbook to trash and suspend shared access until restored.",
        ),
      },
      returns: object("Visible workbook and selection.", {
        workbook: object("Current workbook.", summary),
        sheets: list(
          "Worksheets in tab order.",
          object("Worksheet.", { id: value("Worksheet ID."), name: value("Tab name.") }),
        ),
        members: list(
          "Collaborators, excluding the owner.",
          object("Collaborator.", {
            id: value("Account ID."),
            name: value("Display name."),
            role: value("Viewer or editor."),
          }),
        ),
        participants: list(
          "Other active editors and their latest selections. A cursor does not lock cells. Empty for viewers.",
          object("Active editor.", {
            userId: value("Account ID."),
            name: value("Display name."),
            tabId: value("Worksheet ID."),
            range: value("Selected A1 range."),
          }),
        ),
        cells: list("Selected cells in row order, including blanks, capped at 1,000 per observation.", resultCell),
        truncated: flag("Select a smaller rectangle to inspect all cells."),
        sync: value("Current save or connection state. A pending or conflicting edit is not yet confirmed."),
        calculationError: value("Calculation failure, or empty for a healthy workbook."),
      }),
    }),
  },
};
