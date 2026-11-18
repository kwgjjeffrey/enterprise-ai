import { request } from "@/lib/api";
export const DEPARTMENT_SOURCE = "ats-departments";
export type Department = {id:string;name:string;parentId:string|null;fullPath:string[]};
export type Departments = {revision:number;nodes:Department[]};

/** Labels are presentation only; identity and membership use stored UUID paths. */
export function departmentChoices(config?:Departments) {
  const names=new Map(config?.nodes.map(n=>[n.id,n.name]));
  return (config?.nodes??[]).map(n=>({value:n.id,label:n.fullPath.map(id=>names.get(id)??id).join(" / ")}));
}

/** Adapts the authenticated API into Omni whole-tree options; no shadow state. */
export async function departments(params:Record<string,string>) {return hierarchyOptions("/api/config/departments",params);}
export async function hierarchyOptions(url:string,params:Record<string,string>) {
  const config=await request<Departments>(url);
  const labels=new Map(departmentChoices(config).map(n=>[n.value,n.label]));
  const term=(params.q??"").trim().toLowerCase();
  if(term)return {options:config.nodes.filter(n=>labels.get(n.id)!.toLowerCase().includes(term)).map(n=>({value:n.id,label:labels.get(n.id)!,isLeaf:true}))};
  type Option={value:string;label:string;isLeaf:boolean;children:Option[]};
  const byId=new Map(config.nodes.map(n=>[n.id,{value:n.id,label:n.name,isLeaf:true,children:[]} as Option]));
  const roots:Option[]=[];
  for(const n of config.nodes) {
    const item=byId.get(n.id)!;
    const parent=n.parentId?byId.get(n.parentId):undefined;
    if(parent){parent.children.push(item);parent.isLeaf=false;}else roots.push(item);
  }
  return {options:roots};
}
