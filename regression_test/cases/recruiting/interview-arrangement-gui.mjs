export const USECASE = {name: 'interview-arrangement gui migration compatibility', description: 'Create and edit interview-arrangement through the unchanged frontend; reload and verify the committed typed record at desktop and narrow widths. Own and clean a disposable application.'};
export const META = {
  "id": "ats.recruiting.interview_arrangement.gui",
  "module": "recruiting/interview-arrangement",
  "surface": "gui",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "affectedPaths": [
    "server/src/interview_arrangement",
    "server/src/activity"
  ],
  "statusReason": "Reviewed run 20261116T065901Z-e584cb38: actual API responses, committed domain IDs, GUI persistence and cleanup assertions verified."
};
export const REQUIREMENTS = {api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
import {guiScenario} from '../../support/scenarios.mjs';
export async function run(ctx){await guiScenario(ctx,'interview-arrangement');}
