export const USECASE={name:'Application funnel counts and drilldown share actual SQL facts',description:'Own up to 58 Applications in 28 groups and cross-month/repeated activities. Verify 15 metrics, cohort/activity time, round numbering before dates, positive results, unknown completion, distinct counts vs evidence, pagination and current-owner/authorization/revocation. Remove all owned records.'};
export const META={id:'ats.query.application-funnel',module:'query/application-funnel',surface:'integration',priority:'critical',origin:'requirement',status:'active',statusReason:'Reviewed Run 20261118T060013Z-8854e4e5: 86 SQL checks passed, including all metric facts, 28-group global sorting, complete heat scales, permissions and owned cleanup.',effects:'isolated-write',locks:['write:funnel-fixture'],cost:'normal',affectedPaths:['server/migrations/0031_application_funnel.sql','server/src/assessment','skill/recruitment-superpower/builder/page/components/src/viz/metric-query.ts']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const args=['--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory];
 const created=await ctx.command('Create owned funnel facts','python3',['regression_test/support/funnel_fixture.py','create',...args]);ctx.assert('Owned facts created',created.code,0);
 try{
  for(const check of JSON.parse(created.stdout).checks||[])ctx.assert(check.name,check.actual,check.expected);
  const result=await ctx.command('Compare actual semantic SQL counts, members and evidence',ctx.parameters.funnelProjectDirectory+'/node_modules/.bin/tsx',['regression_test/support/funnel_checks.mts',ctx.parameters.funnelProjectDirectory,ctx.resources.fixtures.directory]);
  const output=JSON.parse(result.stdout);for(const check of output.checks||[])ctx.assert(check.name,check.actual,check.expected);ctx.assert(output.error||'All SQL checks passed',result.code,0);
  const expanded=await ctx.command('Add owned groups beyond one matrix page','python3',['regression_test/support/funnel_fixture.py','groups',...args]);ctx.assert('Owned group fixture created',expanded.code,0);
  const matrix=await ctx.command('Verify global sorting and heatmap scales across pages',ctx.parameters.funnelProjectDirectory+'/node_modules/.bin/tsx',['regression_test/support/funnel_matrix_checks.mts',ctx.parameters.funnelProjectDirectory,ctx.resources.fixtures.directory]);
  const compared=JSON.parse(matrix.stdout);for(const check of compared.checks||[])ctx.assert(check.name,check.actual,check.expected);ctx.assert(compared.error||'All global matrix checks passed',matrix.code,0);
 }finally{const cleanup=await ctx.command('Remove owned funnel facts','python3',['regression_test/support/funnel_fixture.py','cleanup',...args]);ctx.assert('Owned fixtures removed',cleanup.code,0);}
}
