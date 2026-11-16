export const USECASE={name:'Formal precompiled user MF publication',description:'Use one locally compiled MF build with two real authenticated owners. Publish the same name/version, verify separate namespace/binding/file identities, idempotent ready publication and independent activation. Reject uncompiled source and conflicting compiled contracts; clean owned fixtures and projections.'};
export const META={id:'ats.pages.mf.formal',module:'pages/mf',surface:'integration',priority:'critical',origin:'requirement',status:'trial',effects:'isolated-write',locks:['write:mf-fixture'],cost:'normal',affectedPaths:['server/src/pages','skill/recruitment-superpower/builder','page-runtime']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const result=await ctx.command('Verify compiled artifacts and two owner namespaces','python3',['regression_test/support/mf_formal_checks.py','--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory,'--semantics-database-url',ctx.parameters.semanticsDatabaseUrl]);
 ctx.assert('Formal publication and fixture cleanup succeed',result.code,0);for(const check of JSON.parse(result.stdout).checks)ctx.assert(check.name,check.actual,check.expected);
}
