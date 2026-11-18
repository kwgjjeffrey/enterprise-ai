/** Release archives have no .git; development builds must use the primary checkout. */
import {existsSync,lstatSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const marker=fileURLToPath(new URL('../../.git',import.meta.url));
if(existsSync(marker)&&!lstatSync(marker).isDirectory()) throw new Error('ATS worktrees are forbidden. Build from the primary ATS checkout.');
