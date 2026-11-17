import fs from 'node:fs';
import path from 'node:path';
/** Read only publication identity; authentication stays in Chrome and the installed daemon. */
export async function resolve({parameters}) {
  const project=parameters.productionVisualizationProject;
  if(typeof project!=='string')throw new Error('Provide the published production visualization project.');
  const published=JSON.parse(fs.readFileSync(path.join(project,'.recruitment/publication.json'),'utf8'));
  const url=new URL(published.url);
  if(url.origin!=='https://recruitment.zhiyuanwangluo.online')throw new Error('Use the established HTTPS production publication.');
  return {publication:{assetPath:published.assetPath,buildId:published.buildId,url:published.url,workspaceUrl:published.workspaceUrl}};
}
