export const USECASE = {name: 'assessment integration migration compatibility', description: 'Exercise assessment through real authenticated API calls, validate typed persistence, errors, ownership and applicable concurrent completion; clean all case-owned records.'};
export const META = {
  "id": "ats.recruiting.assessment.integration",
  "module": "recruiting/assessment",
  "surface": "integration",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "affectedPaths": [
    "server/src/assessment",
    "server/src/activity"
  ],
  "statusReason": "Reviewed run 20261116T065901Z-e584cb38: actual API responses, committed domain IDs, GUI persistence and cleanup assertions verified."
};
export const REQUIREMENTS = {api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
import {apiScenario} from '../../support/scenarios.mjs';
export async function run(ctx){await apiScenario(ctx,'assessment');}
