import { choice, formView, identifier, integer, list, object, text } from "@/lib/pages/fields";
import { personField } from "@/lib/pages/people";
import type { FieldSchema, PageSchema } from "@/lib/pages/schema";
import { libraryView, libraryDescription } from "../docs/schema";

export const taskListsPage: PageSchema = {
  asset_path: "recruitment/task-lists/list",
  display_name: "Task lists",
  screen: "task-lists",
  description: libraryDescription,
  default_view: "main",
  invocation: {
    kind: "page",
    target: "recruitment",
    route: "/tasks",
    handler: "recruitment/task-lists/list",
  },
  views: { main: libraryView(false, true) },
};
const id = identifier("Task list UUID");
const revision = integer("Revision of the task list when read.");
const receipt = object("Saved change.", {
  id,
  revision,
  taskId: { type: ["string", "null"], description: "Changed task ID or null." },
});
const map = (description: string): FieldSchema => ({
  type: "object",
  description,
  additionalProperties: true,
});
const string = (description: string): FieldSchema => ({ type: "string", description });
const key = (label: string) => text(label, 100, { pattern: "^[A-Za-z0-9_-]{0,100}$" });
export const fieldTypes = {
  text: "Text",
  number: "Number",
  boolean: "Checkbox",
  date: "Date",
  single_select: "Single select",
  multi_select: "Multi-select",
  identity: "Person or agent",
};
const field = object(
  "Column definition.",
  {
    id: key("Stable field ID"),
    name: text("Field name"),
    type: choice("Field type", fieldTypes, "text"),
    required: { type: "boolean", description: "Nonempty value required for every task." },
    options: list(
      "Ordered choices.",
      object(
        "Choice.",
        { id: key("Option ID"), name: text("Option name"), color: text("Background color in #RRGGBB", 7) },
        ["id", "name"],
      ),
    ),
    accepts: list("Allowed identity types.", string("member or agent.")),
    dataSource: map("Directory lookup capability and its host method."),
  },
  ["id", "name", "type"],
);
const cells = map(
  "Values keyed by field ID. Use option IDs for single_select, an array of IDs for multi_select, YYYY-MM-DD for date and a field-search value for identity.",
);
const description =
  "Edit one task list. Read the current revision, roles, field IDs and task values before saving. Use edit with a single entry per action. Assignment records a reference and never runs an agent.";
const action = (label: string, description: string, requires = ["edit", "expectedRevision"]) => ({
  label,
  description,
  requires,
  returns: receipt,
});
export const taskListPage: PageSchema = {
  asset_path: "recruitment/task-lists/editor",
  display_name: "Task list",
  screen: "task-lists",
  description,
  default_view: "main",
  invocation: {
    kind: "page",
    target: "recruitment",
    route: "/tasks/:id",
    handler: "recruitment/task-lists/editor",
  },
  views: {
    main: formView(
      description,
      "/tasks/:id",
      {
        id,
        taskId: key("Highlighted task ID"),
        q: text("Search tasks", 180, {
          ui: { widget: "search", label: "Search tasks", placeholder: "Search tasks" },
        }),
        filter: key("Status option ID"),
        group: key("Field ID to group by"),
        sort: key("Field ID to sort by"),
        direction: choice("Sort order", { asc: "Ascending", desc: "Descending" }, "asc"),
        expectedRevision: { ...revision, default: 0, minimum: 0 },
        edit: {
          ...list(
            "One complete change. Supply the values required by the chosen action.",
            object(
              "Proposed edit.",
              {
                taskId: key("Task ID"),
                fieldId: key("Field ID"),
                values: cells,
                changes: map("Only changed values or field properties."),
                expected: map("Original values or complete original field from the read."),
                field,
                title: text("New title"),
                previousTitle: text("Current title"),
              },
              [],
            ),
          ),
          default: [],
          maxItems: 1,
        },
        personId: personField("Person", "Registered account for sharing."),
        role: choice("Access", { viewer: "Can view", editor: "Can edit", remove: "Remove access" }, "editor"),
        fieldId: key("Identity field for directory search"),
        query: text("Find people", 200, {
          ui: { widget: "search", label: "Find people", placeholder: "Find people" },
        }),
      },
      ["id"],
      {
        query: ["taskId"],
        actions: {
          add_task: action(
            "Add task",
            "Supply values using field IDs and optionally taskId. Include required fields.",
          ),
          update_task: action(
            "Edit task",
            "Supply taskId, changes and expected. Each changed field must have its old value in expected, or null if unset.",
          ),
          remove_task: action(
            "Remove task",
            "Supply taskId and the entire prior values object in expected. This retires that ID.",
          ),
          add_field: action(
            "Add field",
            "Supply field with id, name, type, optional required, options or accepts. Use stable option IDs.",
          ),
          update_field: action(
            "Edit field",
            "Supply fieldId, complete original field in expected and changes. Referenced options must remain available.",
          ),
          rename_list: action("Rename", "Supply title and previousTitle."),
          share: action(
            "Update access",
            "Owner only. Grant or remove access for personId at the chosen role.",
            ["expectedRevision", "personId", "role"],
          ),
          archive: action("Archive", "Owner only. Suspend shared access.", ["expectedRevision"]),
          restore: action("Restore", "Owner only. Reopen an archived list.", ["expectedRevision"]),
          field_search: {
            label: "Find people",
            description:
              "Find people for the given identity field. Copy the returned value into task values without granting access.",
            requires: ["fieldId", "query"],
            returns: object("Search results.", {
              items: list("Matching identities.", map("Label, username and typed identity value.")),
            }),
          },
        },
        returns: object("Task list, access and current view.", {
          list: object("Complete version 1 task list.", {
            id,
            version: integer("Format version."),
            title: text("Task list title"),
            roles: map("Title, status and assignee role bindings to field IDs."),
            fields: list("Columns in display order.", field),
            items: list(
              "Live tasks in insertion order.",
              object("Task.", { id: key("Task ID"), values: cells }),
            ),
          }),
          visibleIds: list("Task IDs after searching, sorting, filtering and grouping.", key("Task ID")),
          revision,
          role: string("Your current access."),
          ownerId: string("Owner account."),
          members: list(
            "People with access.",
            object("Member.", { userId: string("Account."), name: string("Name."), role: string("Access.") }),
          ),
          archived: { type: "boolean", description: "Archived by the owner." },
        }),
      },
    ),
  },
};
