export const USECASE={name:'Personal table registration, discovery and SQL previews',description:'Create independently typed user tables through the real API, discover schema and query data through the common SQL endpoint, join online data, verify cross-account metadata/write/database boundaries, exact values, empty results, invalid imports and cleanup.'};
export const META={id:'ats.query.assets.integration',module:'query/assets',surface:'integration',priority:'critical',origin:'requirement',status:'active',statusReason:'Reviewed Run 20261116T125925Z-e3728d6d round 20261116T131454Z-95d98510: actual typed table commits, scoped queries, ownership/recovery assertions and complete fixture cleanup verified.',effects:'isolated-write',locks:['read:semantics-service'],cost:'normal',affectedPaths:['server/src/assets','server/src/user_tables','server/src/sql','semantics/src/metadata','frontend/src/features/semantics']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const result=await ctx.command('Verify personal assets through authenticated real services','python3',['regression_test/support/assets_checks.py','--database-url',ctx.parameters.databaseUrl,'--semantics-database-url',ctx.parameters.semanticsDatabaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory]);
 const output=JSON.parse(result.stdout);
 for(const check of output.checks||[])ctx.assert(check.name,check.actual,check.expected);
 ctx.assert(output.error||'Asset checks and cleanup completed',result.code,0);
}
