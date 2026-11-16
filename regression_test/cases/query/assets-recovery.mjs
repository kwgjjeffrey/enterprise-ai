export const USECASE={name:'Runtime asset recovery and delegated credential scope',description:'Stop and restart only the case-owned isolated Semantics process. Verify pending table registration and idempotent recovery, persistence across restart, exact-path native credential scope, denial of caller-supplied SQL bindings, parent-session revocation and cleanup.'};
export const META={id:'ats.query.assets.recovery',module:'query/assets',surface:'integration',priority:'critical',origin:'requirement',status:'active',statusReason:'Reviewed Run 20261116T125925Z-e3728d6d round 20261116T131454Z-95d98510: actual typed table commits, scoped queries, ownership/recovery assertions and complete fixture cleanup verified.',effects:'isolated-write',locks:['write:semantics-service'],cost:'normal',affectedPaths:['server/src/auth','server/src/assets','server/src/user_tables','semantics/src/metadata']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const result=await ctx.command('Verify service restart, recovery and delegated scopes','python3',['regression_test/support/assets_recovery.py','--database-url',ctx.parameters.databaseUrl,'--semantics-database-url',ctx.parameters.semanticsDatabaseUrl,'--semantics-origin',ctx.parameters.semanticsOrigin,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory]);
 const output=JSON.parse(result.stdout);
 for(const check of output.checks||[])ctx.assert(check.name,check.actual,check.expected);
 ctx.assert(output.error||'Recovery checks and cleanup completed',result.code,0);
}
