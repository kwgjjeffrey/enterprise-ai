export const USECASE={name:'Typed recruiting domain access and revocation',description:'Use distinct authenticated accounts and an owned Application. Verify collaborator access, unrelated account rejection through every native domain API and scoped SQL/CTE, removal of the old activity SQL relation, evaluation assignment access and revocation. Clean all owned records.'};
export const META={
  "id": "ats.recruiting.access.integration",
  "module": "recruiting/access",
  "surface": "integration",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "affectedPaths": [
    "server/src/auth",
    "server/src/sql",
    "server/migrations/0023_retire_activity_storage.sql"
  ],
  "statusReason": "Reviewed Run 20261116T072501Z-8d2255a7: bound environment, actual commits, GUI persistence and cleanup verified."
};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
import {apiScenario} from '../../support/scenarios.mjs';
export async function run(ctx){await apiScenario(ctx,'access');}
