import {hierarchyOptions,departmentChoices,type Departments,type Department} from "./department-source";
export const CHANNEL_SOURCE="ats-channel-sources";
export type ChannelSources=Omit<Departments,"nodes">&{nodes:(Department&{systemKey:string|null;label:string})[]};
export type ChannelSourceRef={id:string;name:string;label:string;fullPath:string[]};
export const channelSourceChoices=departmentChoices;
export const channelSources=(params:Record<string,string>)=>hierarchyOptions("/api/config/channel-sources",params);
export const defaultChannelSource=(config:ChannelSources|undefined,fromApplication=false)=>config?.nodes.find(n=>n.systemKey===(fromApplication?"other_job":"talent_pool"))?.id??null;
