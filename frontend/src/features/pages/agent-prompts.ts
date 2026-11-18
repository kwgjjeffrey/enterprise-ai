import type { JSONContent } from "@tiptap/core";
import { matchView } from "@/lib/pages/routes";
import { pages } from "@/lib/pages/catalog";
import { surface } from "@/lib/pages/schema";
import { publicTargets } from "@/lib/pages/publication";

const entry = '${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}';
const python = '"${RECRUITMENT_PYTHON:-python3}"';
const reference = (id:string, label:string, value:string):JSONContent => ({type:"promptField",attrs:{id,kind:"reference",label,value,placeholder:label}});
const instruction = ():JSONContent => ({type:"promptField",attrs:{id:"instruction",kind:"input",label:"User instruction",placeholder:"Describe what you want the Agent to do",value:""}});
const line = (...parts:(string|JSONContent)[]):JSONContent => ({type:"paragraph",content:parts.map(value=>typeof value==="string"?{type:"text",text:value}:value)});

/** Resolve the public page/form identity from the same schema and routes as Agent invocation. */
export function pageAssetAt(pathname:string, search:string):string|undefined {
  if(pathname.startsWith("/mf/")) return decodeURIComponent(pathname.slice(4));
  const query = new URLSearchParams(search);
  const candidates:{asset:string;score:number}[]=[];
  for(const page of pages) {
    if(page.browser_only) continue;
    for(const target of publicTargets(page)) for(const section of target.sections) {
      const name=target.form??section, route=matchView(page,name,pathname,search);
      if(!route || target.requires?.some(key=>!route[key]&&!query.get(key))) continue;
      const score=Number(Boolean(target.form))*100+Object.keys(surface(page,name).navigation??{}).length*10+(target.requires?.length??0);
      candidates.push({asset:target.asset,score});
    }
  }
  return candidates.sort((a,b)=>b.score-a.score)[0]?.asset;
}
export function pageAgentPrompt(mode:"operate"|"build", asset:string, url:string):JSONContent {
  const context = [line("Page semantics: ",reference("asset","Page semantics",asset)),line("Page URL: ",reference("url","Page URL",url))];
  return {type:"doc",content:mode==="operate" ? [
    line("Use Recruitment Superpower to operate this page."),...context,
    line(`Read the contract: ${python} "${entry}/semantics/view_semantics_asset.py" "${asset}" --show full`),
    line(`Use ${entry}/action/invoke_a_page.py with this exact asset path and the contract's parameters/actions. Use the page URL to identify the current record and filters.`),
    line("User instruction: ",instruction()),
  ] : [
    line("Build and publish a new private page based on this page."),...context,
    line(`Read ${entry}/builder/page/SKILL.md, section "Build another page".`),
    line(`Get the source: ${python} "${entry}/builder/page/build_page.py" fork "${asset}" "<new project directory>"`),
    line("Develop according to the instruction below. Use the Builder's check, build, publish and verify commands. Keep the original page unchanged and return the new page URL."),
    line("User instruction: ",instruction()),
  ]};
}
