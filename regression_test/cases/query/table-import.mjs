export const USECASE={name:'Local file scaffolding imports a personal table in bounded API batches',description:'Inspect a synthetic CSV with leading-zero identifiers and exact decimals, import 10,001 rows through the real authenticated create/append APIs using the Builder scaffold, verify SQL count and values, ensure another account cannot discover it, and remove only owned fixtures.'};
export const META={id:'ats.query.assets.import',module:'query/assets/import',surface:'integration',priority:'critical',origin:'requirement',status:'trial',effects:'isolated-write',locks:['read:semantics-service'],cost:'normal',affectedPaths:['skill/recruitment-superpower/builder/import_table.py','frontend/src/features/semantics']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const result=await ctx.command('Import a source file through authenticated APIs','python3',['regression_test/support/table_import_checks.py','--database-url',ctx.parameters.databaseUrl,'--semantics-database-url',ctx.parameters.semanticsDatabaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory]);
 const output=JSON.parse(result.stdout);
 for(const check of output.checks||[])ctx.assert(check.name,check.actual,check.expected);
 ctx.assert(output.error||'File import checks and cleanup completed',result.code,0);
}
