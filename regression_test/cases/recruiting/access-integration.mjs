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
  "statusReason": "Reviewed run 20261116T065901Z-e584cb38: actual API responses, committed domain IDs, GUI persistence and cleanup assertions verified."
};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
import {apiScenario} from '../../support/scenarios.mjs';
export async function run(ctx){await apiScenario(ctx,'access');}
