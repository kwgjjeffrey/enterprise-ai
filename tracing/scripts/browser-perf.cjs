const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright'),fs=require('fs');
(async()=>{const b=await chromium.launch({headless:true,args:['--no-proxy-server'],executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const c=await b.newContext({viewport:{width:1440,height:900}});const origin=process.env.ATS_ORIGIN||'https://recruitment.zhiyuanwangluo.online';
if(process.env.ATS_PERF_SESSION_FILE)await c.addCookies([{name:'__Host-ats-session',value:JSON.parse(fs.readFileSync(process.env.ATS_PERF_SESSION_FILE)).token,domain:new URL(origin).hostname,path:'/',httpOnly:true,secure:true,sameSite:'Lax'}]);
const p=await c.newPage();const requests=[];p.on('requestfinished',r=>{const t=r.timing();if(r.url().startsWith(origin))requests.push({path:new URL(r.url()).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi,':id'),start:Math.round(t.startTime),ms:Math.round(t.responseEnd),ttfb:Math.round(t.responseStart),bytes:r.sizes().then(s=>s.responseBodySize).catch(()=>null)});});
const operations=[];async function sample(name,act,wait){const offset=requests.length,t=Date.now();await act();await wait();await p.waitForTimeout(80);operations.push({name,ms:Date.now()-t,requests:requests.slice(offset)});await p.waitForTimeout(60);}
await sample('cold applications',()=>p.goto(origin+'/applications',{waitUntil:'domcontentloaded',timeout:120000}),()=>p.locator('tbody tr').first().waitFor());
for(let i=0;i<3;i++){
 await sample('application detail',()=>p.locator('tbody a.candidate-name').first().click(),()=>p.locator('.profile-stage-control [role=combobox]:not([disabled])').waitFor());
 await p.waitForTimeout(700);
 await sample('application return',()=>p.getByRole('navigation',{name:'Breadcrumb'}).getByRole('link',{name:'Applications',exact:true}).click(),()=>p.locator('tbody tr').first().waitFor());
 await sample('talent list',()=>p.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Talent Pool',exact:true}).click(),()=>p.locator('.candidate-table a.candidate-name').first().waitFor());
 await sample('talent profile',()=>p.locator('tbody a.candidate-name').first().click(),()=>p.locator('.profile-application-select:not([disabled])').waitFor());
 await p.waitForTimeout(700);
 await sample('applications list',()=>p.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Applications',exact:true}).click(),()=>p.locator('tbody tr').first().waitFor());
}
const navigation=await p.evaluate(()=>performance.getEntriesByType('navigation').map(e=>e.toJSON()));
for(const op of operations)for(const r of op.requests)r.bytes=await r.bytes;
const pageRoots=await p.evaluate(()=>window.atsPerformance?.recent()??[]);
const result={when:new Date().toISOString(),origin,measurement:'Bounded browser samples, includes a fixed 80ms settling allowance; not population percentiles',operations,navigation,pageRoots};fs.writeFileSync(process.env.ATS_OUT||'/tmp/ats-page-performance.json',JSON.stringify(result,null,2));console.log(JSON.stringify(operations.map(o=>({name:o.name,ms:o.ms,api:o.requests.filter(r=>r.path.startsWith('/api/')).map(r=>({path:r.path,ms:r.ms}))})),null,2));await b.close()})().catch(e=>{console.error(e);process.exit(1)});
