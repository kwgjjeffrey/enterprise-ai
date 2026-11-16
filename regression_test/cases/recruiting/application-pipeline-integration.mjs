export const USECASE={name:'Application status, archive reasons and pipeline counts',description:'Create isolated jobs and candidates, then verify Screening defaults, stage concurrency, normalized preset/custom archive reasons, archive/restore persistence and history, Hired counts, candidate decision data and permission-scoped statistics. Always clean owned records.'};
export const META={id:'ats.recruiting.application.pipeline.integration',module:'recruiting/application',surface:'integration',priority:'critical',origin:'requirement',status:'trial',effects:'isolated-write',locks:[],cost:'fast',affectedPaths:['server/src/application','server/migrations/0025_application_status.sql','server/src/auth/api.rs']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
export async function run(ctx){
 const result=await ctx.command('Verify application lifecycle and permissions','python3',['regression_test/support/application_pipeline.py','scenario','--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory]);
 const output=JSON.parse(result.stdout);for(const c of output.checks||[])ctx.assert(c.name,c.actual,c.expected);ctx.assert(output.error||'Scenario completed and owned data cleaned',result.code,0);
}
