import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
export async function resolve({parameters}) {
  const url=new URL(parameters.databaseUrl);
  if(url.password||!['localhost','127.0.0.1'].includes(url.hostname)||!url.pathname.startsWith('/ats_domain_'))throw Error('An isolated local domain regression database is required');
  const file=path.join(parameters.fixtureDirectory,'bindings.json');
  let roles=[];if(fs.existsSync(file))roles=Object.keys(JSON.parse(fs.readFileSync(file)).people||{});
  return {api:{origin:parameters.apiOrigin},database:{name:url.pathname.slice(1)},fixtures:{roles,directory:parameters.fixtureDirectory}};
}
export async function check({resources,parameters,requirements}) {
 const checks=[];
 for(const kind of Object.keys(requirements)) {
  if(kind==='api') {try{const response=await fetch(resources.api.origin+'/api/health',{signal:AbortSignal.timeout(3000)});checks.push({ready:response.ok,reason:'Real migrated API health'});}catch{checks.push({ready:false,reason:'Start the isolated ATS server on port 4620'});}}
  else if(kind==='database'){try{const n=execFileSync('psql',[parameters.databaseUrl,'-XAtq','-c',"SELECT count(*) FROM _sqlx_migrations WHERE version=23 AND success"],{encoding:'utf8'}).trim();checks.push({ready:n==='1',reason:'Domain migrations applied through version 23'});}catch{checks.push({ready:false,reason:'Isolated migrated database unavailable'});}}
  else if(kind==='fixtures'){let ready=resources.fixtures.roles.length===5;try{ready=ready&&(await fetch(parameters.fixtureOrigin+'/health',{signal:AbortSignal.timeout(3000)})).ok;}catch{ready=false;}checks.push({ready,reason:'Bootstrap the five disposable accounts and loopback login helper'});}
  else if(kind==='semantics'){try{const response=await fetch(parameters.semanticsOrigin+'/health',{signal:AbortSignal.timeout(3000)});checks.push({ready:response.ok,reason:'Independent persisted Semantics service'});}catch{checks.push({ready:false,reason:'Start the isolated Semantics service'});}}
  else checks.push({ready:false,reason:'Unsupported prerequisite '+kind});
 }
 return checks;
}
