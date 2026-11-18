/** Public user interactions for the contextual Application picker. */
export const applicationTrigger=p=>p.getByRole('button',{name:'Application',exact:true});
export async function openApplicationActions(p,jobTitle){
 const title=jobTitle??await applicationTrigger(p).innerText();if(await applicationTrigger(p).getAttribute('aria-expanded')==='true'){await applicationTrigger(p).click();await p.locator('[data-slot=dropdown-menu-content]').waitFor({state:'hidden'});}await applicationTrigger(p).click();const row=p.getByRole('menuitem',{name:title,exact:true});await row.hover();await p.getByRole('menuitem',{name:'Edit '+title,exact:true}).click();await p.getByRole('menu',{name:title+' actions',exact:true}).waitFor();return row;
}
export async function chooseApplicationStage(p,value,jobTitle){await openApplicationActions(p,jobTitle);await p.getByRole('menuitem',{name:/^Stage/}).hover();await p.getByRole('menu',{name:'Change application stage',exact:true}).getByRole('menuitemradio',{name:value,exact:true}).click();}
export async function chooseApplicationChannel(p,path,jobTitle,{keyboard=false}={}){
 await openApplicationActions(p,jobTitle);await p.getByRole('menuitem',{name:/^Channel source/}).hover();let menu=p.getByRole('menu',{name:'Change application channel source',exact:true});await menu.waitFor();const parts=path.split(' / ');
 for(let i=0;i<parts.length-1;i++){await menu.getByRole('menuitem',{name:parts[i],exact:true}).hover();menu=p.getByRole('menu',{name:parts.slice(0,i+1).join(' / '),exact:true});await menu.waitFor();}
 const option=menu.getByRole('menuitemradio',{name:parts.at(-1),exact:true});if(keyboard){await option.focus();await p.keyboard.press('Enter');}else await option.click();
}
export async function selectApplication(p,title){await applicationTrigger(p).click();await p.getByRole('menuitem',{name:title,exact:true}).click();await applicationTrigger(p).filter({hasText:title}).waitFor();}
export async function openAddToJob(p){await applicationTrigger(p).click();await p.getByRole('menuitem',{name:'Add to job',exact:true}).click();await p.getByRole('dialog',{name:'Add to job',exact:true}).waitFor();}
