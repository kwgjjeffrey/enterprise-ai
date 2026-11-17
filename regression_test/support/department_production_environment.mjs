import fs from 'node:fs';
import path from 'node:path';
export async function resolve({parameters}){
 const file=path.join(parameters.privateDirectory,'bindings.json');
 const data=JSON.parse(fs.readFileSync(file,'utf8'));
 if(data.origin!=='https://recruitment.zhiyuanwangluo.online')throw Error('Use established production origin');
 return {production:{origin:data.origin,actorId:data.id,marker:data.marker,privateDirectory:parameters.privateDirectory}};
}
export async function check({resources}){return [{ready:Boolean(resources.production?.actorId),reason:'Owned short-lived acceptance identity prepared; no existing job roles'}];}

/** Cookie setup belongs to this shared authentication adapter, never the case. */
export async function authorize(page,resource){
 const data=JSON.parse(fs.readFileSync(path.join(resource.privateDirectory,'bindings.json'),'utf8'));
 await page.context().addCookies([{name:'__Host-ats-session',value:data.token,url:resource.origin,secure:true,httpOnly:true,sameSite:'Lax'}]);
}
