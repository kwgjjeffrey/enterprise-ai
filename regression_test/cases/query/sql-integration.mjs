export const USECASE={name:'Semantic SQL values, projections and authorization',description:'Use the real isolated API and disposable accounts. Verify SELECTs, joins, CTEs, windows, exact numeric and duplicate/empty columns, source-name denial, column boundaries, row permissions and revocation, truncation and error semantics. Remove owned recruiting fixtures.'};
export const META={
  "id": "ats.query.sql.integration",
  "module": "query/sql",
  "surface": "integration",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": ["read:semantics-service"],
  "cost": "normal",
  "affectedPaths": [
    "query-core",
    "server/src/sql",
    "server/src/auth",
    "semantics/src/invocation",
    "server/migrations/0024_sql_query_boundary.sql",
    "server/migrations/0029_application_history_sql.sql",
    "semantic-assets/recruitment/tables/application_stage_changes.yaml",
    "semantic-assets/recruitment/tables/application_status_changes.yaml",
    "deploy/aliyun/configure-sql-reader.sql"
  ],
  "statusReason": "Reviewed Run 20261116T102135Z-dea43fe6 round 5: 48 real API assertions, output-wrapper label collisions, permissions and fixture cleanup verified; installed production CLI/DataFrame acceptance also passed."
};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const result=await ctx.command('Verify SQL through the authenticated API','python3',['regression_test/support/sql_checks.py','--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory]);
 const output=JSON.parse(result.stdout);
 for(const check of output.checks||[])ctx.assert(check.name,check.actual,check.expected);
 ctx.assert(output.error||'SQL checks and cleanup completed',result.code,0);
}
