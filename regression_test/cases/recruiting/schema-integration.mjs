export const USECASE={name:'Independent recruiting physical schema',description:'Inspect the migrated real database: no physical activities table, five independent typed domain tables, native timestamptz interview instants and renamed evaluation task storage.'};
export const META={
  "id": "ats.recruiting.migration.schema",
  "module": "recruiting/migration",
  "surface": "integration",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "read-only",
  "locks": [
    "read:database-schema"
  ],
  "cost": "fast",
  "affectedPaths": [
    "server/migrations"
  ],
  "statusReason": "Reviewed run 20261116T065901Z-e584cb38: actual API responses, committed domain IDs, GUI persistence and cleanup assertions verified."
};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
import {apiScenario} from '../../support/scenarios.mjs';
export async function run(ctx){await apiScenario(ctx,'schema');}
