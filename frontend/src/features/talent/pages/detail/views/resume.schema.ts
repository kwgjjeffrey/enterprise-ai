import type {PageView} from "@/lib/pages/schema";
import {object,identifier,savedResult} from "@/lib/pages/fields";
import {talentResumeRecord} from "@/features/talent/resume.schema";
import {channelSourceField} from "@/features/settings/channel-source.schema";
import {applicationOption,applicationRecord,archiveReasonsField,activityCountsRecord} from "@/features/application/record.schema";
export const surface = {
  screen:"talent-profile",
  description:"Candidate resume and selected Application. Active stages run from Screening through Hired. Archive with preset or custom reasons; restore to resume the retained stage.",
  route:"/recruitment/talent/:id",aliases:["/recruitment/applications/:applicationId/talent/:id","/recruitment/talent/:id/applications/:applicationId"],query:["applicationId"],mode:"form",
  params:object("Application location, stage selection and archive draft.",{
    id:identifier("Talent identifier","recruitment/talent/detail"),applicationId:identifier("Application identifier","recruitment/applications/detail"),
    editApplicationId:{...identifier("Application being edited in the job menu","recruitment/applications/detail"),description:"UUID of the Application whose open menu is being edited; read state.applications for IDs. Defaults to the selected Application. Editing another menu item does not change the selected page.",ui:{label:"Application to edit",widget:"hidden"}},
    channelSourceId:channelSourceField(),
    stage:{...applicationRecord.properties.stage,ui:{...applicationRecord.properties.stage.ui,label:"Application stage"}},archiveReasons:archiveReasonsField,
  },["id"]),
  returns:object("Actual candidate and selected recruiting flow.",{
    editingApplication:{...applicationRecord,type:["object","null"]},activityCounts:{...activityCountsRecord,type:["object","null"]},activityCountError:{type:"string",description:"Visible activity-count API error; empty when no error. Null counts are loading/unavailable and never imply zero."},
    record:talentResumeRecord,application:{...applicationRecord,type:["object","null"]},
    applications:{type:"array",description:"Jobs and statuses in the Application selector.",items:applicationOption},
  }),
  actions:{
    change_channel_source:{requires:["editApplicationId","channelSourceId"],label:"Change channel source",description:"Update the menu-target Application channel source using a configured stable ID; optimistic concurrency protects other edits.",returns:savedResult},
    change_stage:{requires:["editApplicationId","stage"],label:"Change stage",description:"Change the menu-target application's stage with optimistic concurrency.",returns:savedResult},
    archive:{requires:["editApplicationId","archiveReasons"],label:"Archive application",description:"Archive the selected application with at least one preset or custom reason. Retains the current stage.",returns:savedResult},
    restore:{requires:["editApplicationId"],label:"Restore application",description:"Restore the archived application to Active at its retained stage. Current archive reasons clear; archive history is retained.",returns:savedResult},
  },
} satisfies PageView;
