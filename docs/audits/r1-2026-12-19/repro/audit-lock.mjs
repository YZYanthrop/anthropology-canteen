import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {once} from 'node:events';
import {fixture,local,log,disk,root,finish} from './audit-base.mjs';
async function run(a,b){
 const before=await local(fixture(1));
 const jobs=[a,b].map(patch=>{
 const child=spawn(process.execPath,['--input-type=module','-e',
 `import {patchLocalDataFile} from ${JSON.stringify(pathToFileURL(join(root,'portable-server.mjs')).href)};
 console.log("ready");process.stdin.once('data',async()=>{await patchLocalDataFile(${JSON.stringify(patch)});process.exit(0)})`],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 return {child,ready:once(child.stdout,'data'),done:once(child,'exit')}
 });
 await Promise.all(jobs.map(j=>j.ready));
 for(const {child} of jobs)child.stdin.end('go');
 const codes=await Promise.all(jobs.map(j=>j.done));const d=await disk();
 log('process',{codes,delta:d.revision-before.revision,states:Object.keys(d.states),translations:Object.keys(d.translations)})
}
try{
 await run({states:{p1:{saved:true}}},{translations:{p2:'test'}});
 await run({states:{p1:{saved:true}}},{states:{p2:{read:true}}});
}finally{finish()}
