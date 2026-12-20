// Run from a clean built copy of the tagged source, Node 24. No personal data.
import {cp,mkdir,mkdtemp,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
export const seq=(n,f)=>Array.from({length:n},(_,i)=>f(i+1));
export const iso='2024-03-02T00:00:00.000Z';
export const match={kind:'scholar',subscriptionId:'openalex:A1',label:'Person 1'};
export function article(n) {return {id:'p'+n,title:'Fieldwork '+n,publishedAt:'2026-05-01',authors:[{name:'Person 1'}],venue:'Journal 1',url:'https://example.invalid/'+n,type:'article',matches:[match]}}
export function fixture(n,j=0,k=0){
 const scholar=seq(n,i=>({subscriptionId:'openalex:A'+i,openAlexIds:['A'+i],semanticScholarIds:[],label:'Person '+i,followedAt:iso,trackingStatus:'verified',institution:'Sample University'}));
 const journal=seq(j,i=>({label:'Journal '+i,issn:'1000-'+String(i).padStart(4,'0'),followedAt:iso}));
 const keyword=seq(k,i=>({root:'fieldword'+i,variants:['fieldword'+i],followedAt:iso}));
 return {version:8,revision:1,subscriptions:{scholar,journal,keyword},states:{},articleArchive:{},translations:{},scholarProfiles:{},feed:{items:[],updatedAt:new Date().toISOString(),source:'live',scholars:scholar,coverage:[],warnings:[]}};
}
export const metrics={mode:'empty',calls:0,peak:0,active:0,reset(mode='empty'){this.mode=mode; this.calls=this.peak=0}};
const nativeFetch=globalThis.fetch;
delete process.env.OPENALEX_API_KEY;
delete process.env.SEMANTIC_SCHOLAR_API_KEY;
globalThis.fetch=async input=>{
 const u=new URL(input.url||input),q=u.searchParams,mode=metrics.mode;
 metrics.calls++;metrics.peak=Math.max(metrics.peak,++metrics.active);
 try{
 await delay(2);
 if(mode==='conflict'){
  if(u.host!=='api.crossref.org')return Response.json({},{status:429});
  return Response.json({message:{items:['0000-0001-5109-3700','0000-0002-1825-0097'].map((orcid,i)=>({DOI:'10.1234/field'+i,title:['Anthropology '+i],subject:['Anthropology'],published:{'date-parts':[[2025]]},author:[{given:'Alex',family:'Lin',ORCID:'https://orcid.org/'+orcid}]}))}});
 }
 if(mode==='fail'||mode==='partial'&&u.host!=='api.openalex.org')return Response.json({}, {status:429});
 if(u.host==='api.mymemory.translated.net')return Response.json({responseData:{translatedText:q.get('q')},responseStatus:200});
 if(u.pathname==='/sources')return Response.json({results:[{display_name:q.get('search'),issn_l:'1222-3333'}]});
 if(u.host==='api.crossref.org')return Response.json({message:{items:[]}});
 if(u.pathname==='/authors/A123')return Response.json({id:'https://openalex.org/A123',display_name:'Alex Lee',orcid:'https://orcid.org/0000-0001-5109-3700',works_count:1});
 if(u.host==='api.semanticscholar.org')return Response.json({data:mode==='date'?[{paperId:'ss7',title:'Method',externalIds:{DOI:'10.1234/date'},publicationDate:'2026-10-01',year:2026}]:[]});
 if(u.pathname==='/works'){
 const who=/author.id:A(\d+)/.exec(q.get('filter'))?.[1];
 const results=mode==='date'?[{id:'W7',title:'Method',doi:'10.1234/date',publication_year:2026}]:
 mode==='many'&&who?seq(10,i=>({id:'W'+who+'-'+i,title:'Method '+who+' '+i+' fieldword30 fieldword31',publication_date:'2026-06-01'})):[];
 return Response.json({results})
 }
 return Response.json({results:[],data:[]});
 }finally{metrics.active--}
};
export const log=(id,row)=>console.log(JSON.stringify({id,...row}));
export const ms=t=>+(performance.now()-t).toFixed(1);
export const start=performance.now();
await mkdir('outputs',{recursive:true});
export const sandbox=await mkdtemp(resolve('outputs','offline-'));
export const root=join(sandbox,'current');
await mkdir(root);
for(const f of ['portable-server.mjs','reminder-utils.mjs','reminder-worker.mjs','reminder-scheduler.mjs','reminder-mail.mjs','dist'])await cp(f,join(root,f),{recursive:true});
const load=f=>import(pathToFileURL(join(root,f)));
const before=performance.now();
export const api=await load('portable-server.mjs');
export const server=api.createAnthropologyServer();
server.listen(0,'127.0.0.1');await once(server,'listening');
server.unref();
export const url='http://127.0.0.1:'+server.address().port;
export const bootMs=ms(before);
const token=(await (await nativeFetch(url+'/api/runtime-status')).json()).sessionToken;
assert(token);
export const request=(path,method='GET',body)=>nativeFetch(url+path,{method,headers:{'x-anthropology-canteen-session':token,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
export async function local(value,method=value?'PUT':'GET'){
 const r=await request('/api/local-data',method,value);assert.equal(r.status,200);return r.json()
}
export const primary=join(root,'data','anthropology-canteen-data.json');
export const disk=async(file=primary)=>JSON.parse(await readFile(file,'utf8'));
export const feed=async(s,h,force=true)=>{const r=await request('/api/feed'+(force?'?refresh=1':''),'POST',{subscriptions:s,historyScholar:h});return {...await r.json(),http:r.status}};
export const utils=await load('reminder-utils.mjs');
export const {reconcileReminderState:reconcile}=await load('reminder-worker.mjs');
export const finish=()=>{server.close();server.closeAllConnections()};
