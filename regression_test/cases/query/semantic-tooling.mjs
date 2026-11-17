export const USECASE = {name:'Generate semantic tables from real schemas and check publication prerequisites',description:'Read actual PostgreSQL columns and reviewed descriptions, verify deterministic generation, reject schema drift, incomplete meaning and missing access views/grants/barriers. Use and remove one owned isolated view. Production metadata-only publication and no-op replay have separate delivery receipts.'};
export const META = {id:'ats.query.semantics.tooling',module:'query/semantics/tooling',surface:'integration',priority:'critical',origin:'bug',status:'active',statusReason:'Reviewed Run 20261117T155944Z-64d47429 round 2 (20261117T160028Z-67e4900d): 25 actual database/CLI assertions, deliberate rejection paths and owned-view cleanup verified. Initial URL parsing failure retained.',effects:'isolated-write',locks:[],cost:'fast',affectedPaths:['deploy/aliyun/semantics.py','semantic-assets/AGENTS.md','deploy/AGENTS.md']};
export const REQUIREMENTS = {database:{state:'migrated'}};
export async function run(ctx) {
 const result = await ctx.command('Generate and check table assets against the real isolated database','python3',['regression_test/support/semantic_tooling_checks.py','--database-url',ctx.parameters.databaseUrl]);
 const output = JSON.parse(result.stdout);
 for (const check of output.checks ?? []) ctx.assert(check.name,check.actual,check.expected);
 ctx.assert(output.error || 'Schema checks and owned-view cleanup completed',result.code,0);
}
