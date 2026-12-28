import {formView,object,text} from "@/lib/pages/fields";
import {departmentField,departmentConfiguration} from "@/features/settings/department.schema";
export const surface=formView(
  "Manage a shared department hierarchy. Select an existing department to edit or clear that selection to add one. Save explicitly. Moves update descendant and job paths atomically. Deletion rejects child departments and job references. Reload on concurrent edits.",
  "/recruitment/settings/departments",{
    id:departmentField("Department to edit"),name:text("Department name",120),parentId:departmentField("Parent department"),
  },["name"],{
    actions:{
      save:{label:"Save department",description:"Create or update the visible department. Empty id creates a node; parentId null makes a root. The current loaded revision is checked; stale editors must reload.",returns:object("Saved department.",{id:{type:"string",description:"Saved department UUID."},configuration:departmentConfiguration})},
      remove:{label:"Delete department",description:"Delete the selected node only if it has no children and no jobs reference it. Uses the loaded revision.",returns:object("Saved configuration.",{configuration:departmentConfiguration})},
    },
    returns:object("Loaded configuration and current draft.",{configuration:departmentConfiguration}),
  });
