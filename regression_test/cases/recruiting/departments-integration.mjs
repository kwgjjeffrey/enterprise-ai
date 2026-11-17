export const USECASE={name:'Stable department paths and indexed job membership',description:'Use isolated real API/database writes to verify department hierarchy, migration, exact ID containment, rename/move snapshot repair, deletion protection, stale revision and concurrent job writes. Inspect an actual representative EXPLAIN plan with the real GIN index. Clean owned fixtures.'};
export const META={id:'ats.recruiting.departments.integration',module:'recruiting/departments',surface:'integration',priority:'critical',origin:'requirement',status:'trial',effects:'isolated-write',locks:['write:departments'],cost:'normal',affectedPaths:['server/src/department','server/src/job','server/migrations/0030_departments.sql']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
export async function run(ctx){
 const result=await ctx.command('Department API, migration and index checks','python3',['regression_test/support/department_checks.py','--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory]);
 const output=JSON.parse(result.stdout);for(const c of output.checks??[])ctx.assert(c.name,c.actual,c.expected);ctx.assert(output.error??'Owned department checks and cleanup completed',result.code,0);
}
