import https from 'node:https';
import {resolve as baseResolve,check,authorize as cookie} from './department_production_environment.mjs';
export {check};
export async function resolve(input){const r=await baseResolve(input);r.production.tunnelPort=input.parameters.httpsTunnelPort;return r;}
export async function authorize(page,r){
 await cookie(page,r);
 if(!r.tunnelPort)return;
 // Transport-only SSH forwarding: keep the real origin, SNI, certificate
 // verification, cookies, request bytes and actual production responses.
 const origin=new URL(r.origin);
 await page.route(r.origin+'/**',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==origin.origin)throw Error('Unexpected tunnel origin');
  const reply=await new Promise((resolve,reject)=>{
   const upstream=https.request({hostname:'127.0.0.1',port:r.tunnelPort,servername:origin.hostname,path:url.pathname+url.search,method:request.method(),headers:{...request.headers(),host:origin.host}},response=>{
    const chunks=[];response.on('data',c=>chunks.push(c));response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(chunks)}));response.on('error',reject);
   });upstream.on('error',reject);upstream.end(request.postDataBuffer());
  });
  const headers=Object.fromEntries(Object.entries(reply.headers).filter(([k])=>!['transfer-encoding','connection'].includes(k)).map(([k,v])=>[k,Array.isArray(v)?v.join('\n'):String(v)]));
  await route.fulfill({status:reply.status,headers,body:reply.body});
 });
}
