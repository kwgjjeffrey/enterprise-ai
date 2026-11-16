export const USECASE={name:'User MF upload integrity and rollback',description:'Publish through the daemon credential, verify server-derived ownership, idempotent begin/chunks, immutable versions, path rejection, incomplete/invalid MF rejection, foreign upload denial and actual version rollback. Remove owned invalid-build fixtures.'};
export const META={
  "id": "ats.pages.mf.integration",
  "module": "pages/mf",
  "surface": "integration",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:mf-fixture"
  ],
  "cost": "normal",
  "affectedPaths": [
    "server/src/pages",
    "skill/recruitment-superpower/builder"
  ],
  "statusReason": "Reviewed Run 20261116T144527Z-2397f932 round 20261116T151224Z-181ccc9e: 12 protocol assertions with real daemon identity, immutable chunks/versions, foreign-owner rejection, manifest rejection, activation/rollback and owned fixture cleanup."
};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){const result=await ctx.command('Verify authenticated MF publication protocol','python3',['regression_test/support/mf_checks.py','--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory]);ctx.assert('Protocol check and fixture cleanup succeeded',result.code,0);const output=JSON.parse(result.stdout);for(const check of output.checks)ctx.assert(check.name,check.actual,check.expected)}
