import type { FieldSchema } from "./schema";
export const personField=(label:string,description=label+"."):FieldSchema=>({type:["string","null"],description,default:null,ui:{label,widget:"person",optionsFrom:"people"}});
export const peopleField=(label:string,description=label+".",optionsFrom="people"):FieldSchema=>({type:"array",description,default:[],uniqueItems:true,maxItems:100,items:{type:"string",description:"Registered user identifier."},ui:{label,widget:"person",optionsFrom}});
export const saveToJob:FieldSchema={type:"boolean",description:"Append the selected people to this job’s defaults when saving. Unchecked leaves the job unchanged.",default:false,ui:{label:"Save to job",widget:"checkbox"}};

export const savePeopleToJob=(field:string):FieldSchema=>({...saveToJob,ui:{...saveToJob.ui!,attachTo:field}});
