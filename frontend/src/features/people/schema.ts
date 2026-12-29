import { choice, formView, integer, list, object, strings, text } from "@/lib/pages/fields";
import { departmentConfiguration, departmentField } from "@/features/settings/department.schema";
import { personField } from "@/lib/pages/people";
import type { FieldSchema, PageSchema } from "@/lib/pages/schema";

const string = (description: string): FieldSchema => ({ type: "string", description });
const nullable = (description: string): FieldSchema => ({ type: ["string", "null"], description });
const canEdit: FieldSchema = {
  type: "boolean",
  description: "Whether the signed-in user can maintain personnel records.",
};
const person = object("Registered employee and their primary assignment.", {
  id: string("Immutable account identifier."),
  displayName: string("Verified display name."),
  email: string("Verified work email."),
  avatarUrl: nullable("Profile image, if available."),
  departmentId: nullable("Assigned department UUID, or null."),
  managerId: nullable("Direct manager's account ID, or null."),
  title: string("Job title."),
  location: string("Work location."),
  employeeNumber: string("Staff identifier."),
  revision: integer("Last saved profile revision, zero before the first assignment."),
});
const scope = choice("Show", { all: "Everyone", team: "My team", unassigned: "No department" }, "all");
const description =
  "Find people by name, email, staff number, title or work location. Filter by department to include its descendants, or by the current user's reporting tree.";
const directory = "recruitment/people/directory";
export const peoplePage: PageSchema = {
  asset_path: directory,
  display_name: "Directory",
  default_view: "main",
  screen: "people",
  description,
  invocation: { kind: "page", target: "recruitment", route: "/people", handler: directory },
  views: {
    main: {
      description,
      params: object(
        "Directory filters.",
        {
          q: text("Search people", 160, {
            ui: { widget: "text", label: "Search people", placeholder: "Search name, title or email" },
          }),
          scope,
          departmentId: departmentField(),
          page: { ...integer("Page of up to 60 people."), default: 1, minimum: 1, maximum: 100000 },
        },
        [],
      ),
      resetOnChange: ["page"],
      returns: object("Matched directory.", {
        items: list("People shown on this page.", person),
        total: integer("Number of matching people."),
        canEdit,
        departments: departmentConfiguration,
        options: { type: "object", description: "Department choices.", additionalProperties: true },
      }),
    },
  },
};
const profile = "recruitment/people/profile";
const profileDescription =
  "Read a person's reporting chain, direct and indirect reports and department hierarchy. Workspace administrators may explicitly save assignment changes. Identity and sign-in come from the existing verified account.";
export const personPage: PageSchema = {
  asset_path: profile,
  display_name: "Employee profile",
  default_view: "main",
  screen: "people",
  description: profileDescription,
  invocation: { kind: "page", target: "recruitment", route: "/people/:personId", handler: profile },
  views: {
    main: formView(
      profileDescription,
      "/people/:personId",
      {
        personId: text("Employee account ID", 48, {
          ui: { label: "Employee", widget: "hidden" },
          pattern: "^$|^[a-z0-9][a-z0-9._-]{0,47}$",
        }),
        title: text("Job title", 120),
        departmentId: departmentField(),
        managerId: personField("Reports to", "Registered manager account. Null clears the reporting assignment."),
        employeeNumber: text("Employee number", 64),
        location: text("Work location", 120),
      },
      ["personId"],
      {
        returns: object("Current profile and hierarchy.", {
          person,
          canEdit,
          departmentPath: strings("Department IDs from top level to the employee's own department."),
          managerChain: strings("Manager IDs from the immediate manager to the most senior manager."),
          directReports: strings("Direct report IDs."),
          allReports: strings("All direct and indirect report IDs, nearest first."),
        }),
        actions: {
          save: {
            label: "Save changes",
            description:
              "Save the visible fields if the record has not changed. Use null to unassign a manager or department.",
            returns: object("Updated assignment.", {
              id: string("Account ID."),
              revision: integer("New revision."),
            }),
          },
        },
      },
    ),
  },
};
