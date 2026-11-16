export const USECASE = {name: 'offer gui migration compatibility', description: 'Create and edit offer through the unchanged frontend; reload and verify the committed typed record at desktop and narrow widths. Own and clean a disposable application.'};
export const META = {
  "id": "ats.recruiting.offer.gui",
  "module": "recruiting/offer",
  "surface": "gui",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "affectedPaths": [
    "server/src/offer",
    "server/src/activity"
  ],
  "statusReason": "Reviewed Run 20261116T072501Z-8d2255a7: bound environment, actual commits, GUI persistence and cleanup verified."
};
export const REQUIREMENTS = {api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
import {guiScenario} from '../../support/scenarios.mjs';
export async function run(ctx){await guiScenario(ctx,'offer');}
