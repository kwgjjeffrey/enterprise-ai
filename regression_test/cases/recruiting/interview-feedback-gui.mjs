export const USECASE = {name: 'interview-feedback gui migration compatibility', description: 'Create and edit interview-feedback through the unchanged frontend; reload and verify the committed typed record at desktop and narrow widths. Own and clean a disposable application.'};
export const META = {
  "id": "ats.recruiting.interview_feedback.gui",
  "module": "recruiting/interview-feedback",
  "surface": "gui",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "affectedPaths": [
    "server/src/interview_feedback",
    "server/src/activity"
  ],
  "statusReason": "Reviewed run 20261116T065901Z-e584cb38: actual API responses, committed domain IDs, GUI persistence and cleanup assertions verified."
};
export const REQUIREMENTS = {api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
import {guiScenario} from '../../support/scenarios.mjs';
export async function run(ctx){await guiScenario(ctx,'interview-feedback');}
