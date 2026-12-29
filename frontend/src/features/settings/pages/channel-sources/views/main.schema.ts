import {formView,object,text} from "@/lib/pages/fields";
import {channelSourceField,channelSourceConfiguration} from "@/features/settings/channel-source.schema";
export const surface=formView(
  "Manage a shared channel source hierarchy. Select an existing channel source to edit or clear that selection to add one. Save explicitly. Moves update descendant and Application paths atomically. Deletion rejects child channel-sources and Application references. Reload on concurrent edits.",
  "/recruitment/settings/channel-sources",{
    id:channelSourceField("Channel source to edit"),name:text("Channel source name",120),parentId:channelSourceField("Parent channel source"),
  },["name"],{
    actions:{
      save:{label:"Save channel source",description:"Create or update the visible channel source. Empty id creates a node; parentId null makes a root. The current loaded revision is checked; stale editors must reload.",returns:object("Saved channel source.",{id:{type:"string",description:"Saved channel source UUID."},configuration:channelSourceConfiguration})},
      remove:{label:"Delete channel source",description:"Delete the selected node only if it has no children and no Applications reference it. Uses the loaded revision.",returns:object("Saved configuration.",{configuration:channelSourceConfiguration})},
    },
    returns:object("Loaded configuration and current draft.",{configuration:channelSourceConfiguration}),
  });
