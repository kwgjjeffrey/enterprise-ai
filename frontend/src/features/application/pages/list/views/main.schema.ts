import type {PageView} from "@/lib/pages/schema";
import {object,identifier,choice,text,list} from "@/lib/pages/fields";
import {stages} from "@/features/application/api";
import {applicationListRecord,jobPipelineRecord,pipelineCounts} from "@/features/application/record.schema";
export const surface = {
  description:"Choose a job from the left list and use the pipeline counts to filter candidates. All Active includes every active stage through Hired. Archived lists archived candidates and their reasons. Counts ignore search and stage filters.",
  query:["q","status","stage","talentId","jobId"],
  params:object("Shareable job, status, stage and candidate search filters.",{
    q:text("Search candidates",120,{ui:{label:"Search candidates",widget:"search",placeholder:"Search candidates, companies, skills…"}}),
    status:{...choice("Application status",{active:"Active",archived:"Archived"},"active"),ui:{label:"Status",widget:"hidden"}},
    stage:{type:["string","null"],description:"Current stage. Null shows all stages for the selected status.",default:null,enum:[null,...stages.map(item=>item.value)],ui:{label:"Stage",widget:"hidden"}},
    talentId:identifier("Talent filter","recruitment/talent/detail"),jobId:identifier("Job filter; empty selects all jobs","recruitment/jobs/detail"),
  },[]),
  returns:object("The actual candidate decision list, job choices and pipeline counts.",{
    items:list("Currently displayed candidate applications",applicationListRecord),
    total:{type:"integer",description:"Number of matching applications"},visibleCount:{type:"integer",description:"Displayed applications"},
    jobs:list("Jobs in the left list, including jobs with no applications",jobPipelineRecord),pipeline:pipelineCounts,
  }),
} satisfies PageView;
