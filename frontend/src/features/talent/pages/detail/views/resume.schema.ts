import type {PageView} from "@/lib/pages/schema";
import {object,identifier,savedResult} from "@/lib/pages/fields";
import {talentResumeRecord} from "@/features/talent/resume.schema";
import {channelSourceField} from "@/features/settings/channel-source.schema";
import {applicationOption,applicationRecord,archiveReasonsField} from "@/features/application/record.schema";
export const surface = {
  screen:"talent-profile",
  description:"Candidate resume and selected Application. Active stages run from Screening through Hired. Archive with preset or custom reasons; restore to resume the retained stage.",
  route:"/talent/:id",aliases:["/applications/:applicationId/talent/:id","/talent/:id/applications/:applicationId"],query:["applicationId"],mode:"form",
  params:object("Application location, stage selection and archive draft.",{
    id:identifier("Talent identifier","recruitment/talent/detail"),applicationId:identifier("Application identifier","recruitment/applications/detail"),
    channelSourceId:channelSourceField(),
    stage:{...applicationRecord.properties.stage,ui:{...applicationRecord.properties.stage.ui,label:"Application stage"}},archiveReasons:archiveReasonsField,
  },["id"]),
  returns:object("Actual candidate and selected recruiting flow.",{
    record:talentResumeRecord,application:{...applicationRecord,type:["object","null"]},
    applications:{type:"array",description:"Jobs and statuses in the Application selector.",items:applicationOption},
  }),
  actions:{
    change_channel_source:{requires:["applicationId","channelSourceId"],label:"Change channel source",description:"Update the selected Application channel source using a configured stable ID; optimistic concurrency protects other edits.",returns:savedResult},
    change_stage:{requires:["applicationId","stage"],label:"Change stage",description:"Change the active application's stage with optimistic concurrency.",returns:savedResult},
    archive:{requires:["applicationId","archiveReasons"],label:"Archive application",description:"Archive the selected application with at least one preset or custom reason. Retains the current stage.",returns:savedResult},
    restore:{requires:["applicationId"],label:"Restore application",description:"Restore the archived application to Active at its retained stage. Current archive reasons clear; archive history is retained.",returns:savedResult},
  },
} satisfies PageView;
