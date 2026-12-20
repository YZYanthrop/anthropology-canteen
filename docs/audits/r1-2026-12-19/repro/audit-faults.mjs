// Only simulated task state, fake secret status, no system commands or mail.
import {registerHooks} from 'node:module';
import {writeFile,mkdir,stat,readdir} from 'node:fs/promises';
import {join,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
assert.equal(process.platform,'win32');
globalThis.auditState={installed:true,fail:false,mail:0};
const simulated=globalThis.auditState;
registerHooks({resolve(spec,ctx,next){
 const parent=ctx.parentURL||'';
 if(parent.endsWith('/portable-server.mjs')||parent.endsWith('/reminder-worker.mjs')){
 if(['./reminder-utils.mjs','./reminder-scheduler.mjs','./reminder-mail.mjs'].includes(spec)){
 const source=JSON.stringify(new URL(spec,parent).href);
 const body=spec.endsWith('scheduler.mjs')?`
 export const getSchedulerStatus=async()=>({installed:state.installed,status:state.installed?'current':'missing'});
 export const uninstallScheduler=async()=>{state.installed=false};
 export const schedulerRecoveryPending=async()=>false;
 export const withSchedulerTransaction=()=>{throw Error("not exercised")};
 export const WINDOWS_SCHEDULER_PERMISSION_MESSAGE="mock";
 `:spec.endsWith('utils.mjs')?`
 export * from ${source};
 import {writeJsonAtomic as original} from ${source};
 export const inspectReminderSecret=async()=>({status:'configured'});
 export const readReminderSecret=async()=>{throw Error('blocked')};
 export const saveReminderSecret=async()=>{throw Error('blocked')};
 export const writeJsonAtomic=async(f,v)=>{if(state.fail&&f.endsWith('-settings.json'))throw Object.assign(Error('synthetic write failure'),{code:'ENOSPC'});return original(f,v)};
 `:`export const renderDigest=()=>({});export const sendMail=()=>{state.mail++;throw Error('blocked')}`;
 return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent('const state=globalThis.auditState;'+body)}
 }
 }
 return next(spec,ctx)
}});
const {local,fixture,disk,log,request,root,primary,utils,metrics,finish,sandbox,api}=await import('./audit-base.mjs');
const worker=await import(pathToFileURL(join(root,'reminder-worker.mjs')));
const data=join(root,'data');
const settings=join(data,'anthropology-canteen-settings.json');
const config={version:3,reminders:utils.cleanReminderConfig({enabled:true,sender:'a@example.invalid',recipient:'b@example.invalid'})};
const cipher={version:1,ciphertext:'SYNTHETIC'};
const secret=utils.reminderSecretFile(root);
const put=(file,value)=>writeFile(file,JSON.stringify(value));
try{
 await local(fixture(1));
 await put(settings,config);
 metrics.reset('fail');
 const ledger=utils.emptyReminderState();ledger.lastAttemptAt='2023-01-01T00:00:00Z';ledger.lastResult='no-updates';
 await utils.writeReminderState(root,ledger);
 const r=await worker.runReminderOnce({force:true}).catch(e=>e.message);
 const after=await utils.readReminderState(root);log('outage',{result:r,attempt:after.lastAttemptAt,lastResult:after.lastResult});
 const transport=globalThis.fetch;
 let release,arrived;
 const hold=new Promise(r=>release=r),waiting=new Promise(r=>arrived=r);
 metrics.reset();globalThis.fetch=async(...args)=>{arrived();await hold;return transport(...args)};
 const check=worker.runReminderOnce({force:true});
 await Promise.race([waiting,check.then(()=>{throw Error('unexpected early completion')})]);
 await api.patchLocalDataFile({subscriptions:fixture(2).subscriptions,states:{p1:{saved:true}}});release();await check;globalThis.fetch=transport;
 const now=await disk();const savedState=await utils.readReminderState(root);
 log('staleWorker',{saved:now.states.p1.saved,subscriptions:now.subscriptions.scholar.length,coverage:now.feed.coverage.length,secondReady:savedState.baselines['scholar:openalex:A2']?.ready});
 simulated.fail=true;
 const off=await request('/api/reminders/disable','POST');assert.equal(simulated.installed,false);
 log('disable',{http:off.status,installed:simulated.installed,enabled:(await disk(settings)).reminders.enabled});
 simulated.fail=false;
 await put(secret,cipher);await put(secret+'.backup',cipher);
 const older=join(sandbox,'older','data');await mkdir(older,{recursive:true});
 for(const [file,value] of [[primary,fixture(1)],[settings,config],[secret,cipher]])await put(join(older,basename(file)),value);
 const disabled=await request('/api/reminders/disable','POST');const remove=await request('/api/reminders/credential','DELETE');
 log('delete',{disable:disabled.status,remove:remove.status,primary:await stat(secret).then(()=>true,()=>false),backup:await stat(secret+'.backup').then(()=>true,()=>false),enabled:(await disk(settings)).reminders.enabled,mail:simulated.mail});
 const foo=join(data,'trial.json');await put(foo,{x:1});await mkdir(foo+'.backup');
 await utils.writeJsonAtomic(foo,{x:2});log('backupError',{saved:(await disk(foo)).x,backupIsDirectory:(await stat(foo+'.backup')).isDirectory()});
 const bad=join(data,'occupied.json');await mkdir(bad);const err=await utils.writeJsonAtomic(bad,{}).catch(e=>e.code);
 log('renameError',{code:err,temp:(await readdir(data)).filter(p=>p.startsWith('occupied.json.tmp-')).length});
}finally{finish()}
