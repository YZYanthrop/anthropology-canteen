import {stat,writeFile} from 'node:fs/promises';
import {fixture,seq,article,metrics,bootMs,log,feed,local,ms,request,primary,finish} from './audit-base.mjs';
const mb=x=>+(x/1048576).toFixed(2);
const heap=()=>{global.gc?.();return mb(process.memoryUsage().heapUsed)};
const test=async(fn,n=3)=>{const times=[];for(let i=0;i<n;i++){let t=performance.now();await fn();times.push(ms(t))}return times};
try{
 const t=performance.now();const home=await request('/');await home.text();
 log('startup',{bootMs,home:home.status,homeMs:ms(t),node:process.version,heap:heap()});
 const subject=fixture(1).subscriptions;
 for(const force of [true,false,true]){metrics.reset();const t=performance.now();await feed(subject,'openalex:A1',force);log('single',{force,elapsed:ms(t),calls:metrics.calls})}
 for(const [n,j,k] of [[10,0,0],[30,20,30],[60,25,40],[100,30,50],[300,60,90]]){
 const d=fixture(n,j,k);await local(d);metrics.reset('many');let f;
 const full=await test(async()=>{f=await feed(d.subscriptions)});
 log('full',{n,j,k,full,providers:metrics.calls/3,peak:metrics.peak,coverage:f.coverage.length,hits:f.items.length});
 metrics.reset('many');await feed(d.subscriptions,undefined,false);log('repeat',{n,providers:metrics.calls});
 }
 const search=async i=>{const r=await request('/api/search?kind=journal&q=SyntheticUnique'+i);await r.json()};
 for(const [start,n] of [[0,20],[20,200],[20,200],[220,200]]){
 metrics.reset();const h=heap();const t=performance.now();
 for(let i=start;i<start+n;i++)await search(i);
 log('search',{start,n,elapsed:ms(t),calls:metrics.calls,heapBefore:h,after:heap()})
 }
 for(const count of [100,2000,10000]){
 const d=fixture(60,20,30);d.feed.items=seq(120,article);
 for(let i=1;i<=count;i++){
 const item=article(i);
 const state={read:true,saved:i%5===0,ignored:i%7===0};d.states[item.id]=state;
 if(state.saved||state.ignored)d.articleArchive[item.id]={...item,abstract:'x'.repeat(1024)};
 if(i%4===0)d.translations[item.id]='译'.repeat(200);
 }
 await local(d);const size=mb((await stat(primary)).size);const heap0=heap();
 const get=await test(()=>local());
 const payload={patch:{states:d.states,articleArchive:d.articleArchive}};
 const stringify=await test(()=>JSON.stringify(payload));
 const patch=await test(()=>local(payload,'PATCH'));
 log('scale',{count,archive:Object.keys(d.articleArchive).length,trans:Object.keys(d.translations).length,file:size,body:mb(Buffer.byteLength(JSON.stringify(payload))),get,stringify,patch,heapBefore:heap0,after:heap(),rss:mb(process.memoryUsage().rss)})
 }
 const d=fixture(1);
 for(let i=1;i<=3000;i++){
 const a=article(i);d.states[a.id]={saved:true};d.articleArchive[a.id]={...a,abstract:'x'.repeat(11800)}
 }
 await writeFile(primary,JSON.stringify(d));const bytes=(await stat(primary)).size;
 const huge={patch:{articleArchive:d.articleArchive,states:d.states}};
 const code=(await request('/api/local-data','PATCH',huge)).status;
 log('cap',{body:mb(Buffer.byteLength(JSON.stringify(huge))),code,unchangedSize:bytes===(await stat(primary)).size})
}finally{finish()}
