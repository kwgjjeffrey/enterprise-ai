/** Package public frontend reference source outside the web root. No backend/config/private files. */
import {readFileSync,readdirSync,mkdirSync,writeFileSync,copyFileSync} from 'node:fs';
import {resolve,relative,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pages} from '../src/lib/pages/catalog';
import {publicTargets} from '../src/lib/pages/publication';
const root=resolve(import.meta.dirname,'../..'), output=resolve(process.argv[2]??resolve(root,'dist/page-sources'));
const scan=(path:string):string[]=>readdirSync(path,{withFileTypes:true}).flatMap(e=>e.isDirectory()?scan(resolve(path,e.name)):e.isFile()?[resolve(path,e.name)]:[]);
const paths=[...scan(resolve(root,'frontend/src')),...scan(resolve(root,'page-runtime/contracts')),...['package.json','package-lock.json','tsconfig.json','vite.config.js'].map(name=>resolve(root,'frontend',name))];
const files=paths.filter(path=>/\.(?:ts|tsx|js|jsx|mjs|json|css|html|svg)$/.test(path)).map(path=>{
 const name=relative(root,path),bytes=readFileSync(path),target=resolve(output,'files',name);
 mkdirSync(dirname(target),{recursive:true});copyFileSync(path,target);
 return {path:name,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
});
mkdirSync(output,{recursive:true});
writeFileSync(resolve(output,'index.json'),JSON.stringify({schemaVersion:1,version:process.env.ATS_SOURCE_COMMIT??execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),assets:pages.filter(p=>!p.browser_only).flatMap(p=>publicTargets(p).map(t=>t.asset)),files}));
console.log(`Packaged ${files.length} frontend reference files outside the public web root.`);
