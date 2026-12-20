import {chromium} from 'playwright-core';
import {setTimeout as delay} from 'node:timers/promises';
import {local,disk,fixture,url,metrics,log,article,ms,finish,bootMs} from './audit-base.mjs';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
log('env',{version:browser.version(),bootMs});
let clients=[],saved=0,failed=0;
async function open(data,opts={}){
 if(data)await local(data);
 const ctx=await browser.newContext({viewport:{width:opts.width||1366,height:768},serviceWorkers:'block'});
 clients.push(ctx);
 const page=await ctx.newPage();
 page.setDefaultTimeout(6500);
 page.on('pageerror',e=>log('pageerror',{msg:e.message.slice(0,120)}));
 await page.route('**/*',async route=>{
 const r=route.request(),u=new URL(r.url()),path=u.pathname;
 if(u.origin!==url)return route.abort();
 if(path==='/api/reminders/status'&&opts.noStatus){opts.refused=true;return route.fulfill({status:500,json:{message:'fixture'}})}
 if(path.startsWith('/api/reminders/'))return route.fulfill({json:{version:1,config:{enabled:false},credentialConfigured:false,tested:false}});
 if(path==='/api/search'&&opts.add){
 const name=u.searchParams.get('q'),num=name==='First'?81:82;
 return route.fulfill({json:{results:[{label:name,value:'A'+num,openAlexIds:['A'+num],candidateId:'openalex:A'+num,institution:'Institution '+num,trackingStatus:'verified',sources:['OpenAlex'],representativeWorks:[]}]}});
 }
 if(path==='/api/local-data' && r.method()==='GET'&&opts.readError){opts.readError=false;return route.fulfill({status:500,json:{message:'fixture'}})}
 if(path==='/api/local-data'&&r.method()==='PATCH'&&opts.writeError){failed++;return route.fulfill({status:500,json:{message:'fixture'}})}
 if(path==='/api/feed'&&opts.hold&&r.postDataJSON().subscriptions.scholar.length===1){
 const response=await route.fetch();opts.waiting=true;await opts.hold;return route.fulfill({response})
 }
 return route.continue()
 });
 page.on('response',r=>{if(r.url().endsWith('/api/local-data')&&r.request().method()==='PATCH'&&r.ok())saved++});
 const t=performance.now();await page.goto(url,{waitUntil:'domcontentloaded'});
 if(opts.expectError)await page.getByText(/无法读取文件夹内的本地数据/).waitFor();
 else if(data?.subscriptions.scholar.length)await page.locator('.scholar-card').first().waitFor();
 else await page.waitForFunction(()=>document.querySelector('button.refresh-button')?.disabled===false);
 page.elapsed=ms(t);return page
}
async function until(f){for(let i=0;i<300;i++){if(await f())return;await delay(25)}throw Error('wait timeout')}
async function action(fn){const n=saved;await fn();await until(()=>saved>n);await delay(80)}
async function close(){for(const c of clients)await c.close();clients=[]}
const refresh=p=>p.locator('.refresh-button').first().click();
const journals=p=>p.locator('.filter-nav button').nth(1).click();
const visible=(p,s)=>p.getByText(s,{exact:false}).first().isVisible();
async function run(id,fn){
 try{await fn()}catch(e){log('error',{case:id,error:String(e).slice(0,360),body:await clients.at(-1)?.pages()[0]?.locator('body').innerText({timeout:800}).then(x=>x.slice(-370)).catch(()=>'-')});process.exitCode=1}
 finally{await close()}
}
const selected=process.argv.slice(2);
const test=async(id,fn)=>{if(!selected.length||selected.includes(id))await run(id,fn)};
try{
await test('A',async()=>{
 for(const [n,j,k] of [[10,0,0],[30,20,30],[31,21,31],[60,25,40],[100,30,50],[300,60,90]]){
 const data=fixture(n,j,k);
 data.states.p1={saved:true,read:true};data.articleArchive.p1=article(1);data.translations.p1='保留';
 data.subscriptions.scholar[0].aliases=Array.from({length:17},(_,i)=>'Alias '+i);
 const page=await open(data);const before=await disk();const count=await page.locator('.subscription-name').count();
 const dom=await page.locator('*').count();
 metrics.reset();const t=performance.now();const at=saved;await refresh(page);await until(()=>saved>at);const elapsed=ms(t);
 const d=await disk(),read=await local(),a=d.subscriptions;
 const result={n,j,k,count,dom,loadMs:page.elapsed,updateMs:elapsed,calls:metrics.calls,peak:metrics.peak,coverage:d.feed.coverage.length,after:[a.scholar.length,a.journal.length,a.keyword.length],reread:read.subscriptions.scholar.length,aliases:[before.subscriptions.scholar[0].aliases.length,a.scholar[0].aliases.length],saved:d.states.p1?.saved,archive:!!d.articleArchive.p1,translation:d.translations.p1,summary:await page.locator('.update-details').last().textContent()};
 if(n===60){await page.reload({waitUntil:'domcontentloaded'});await page.locator('.scholar-card').first().waitFor();result.reloaded=await page.locator('.scholar-card').count()}
 log('A',result);await close()
 }
});
await test('boot',async()=>{
 const d=fixture(31);d.feed.updatedAt='2022-10-10T00:00:00Z';const n=saved;
 await open(d);await until(()=>saved>n);log('auto',{n:(await disk()).subscriptions.scholar.length})
});
await test('read',async()=>{
 const d=fixture(2,1,1);d.states.p1={saved:true};d.articleArchive.p1=article(1);d.translations.p1='保留';
 const p=await open(d,{readError:true,expectError:true});
 await action(()=>refresh(p));const r=await local();
 log('read',{after:r.subscriptions,states:r.states,archive:Object.keys(r.articleArchive),translations:r.translations})
});
await test('E',async()=>{
 const d=fixture(1,2);d.subscriptions.journal.forEach(j=>j.label='同名刊物');
 const p=await open(d);const btn=p.getByRole('button',{name:'取消关注 同名刊物'});assert.equal(await btn.count(),2);
 await action(()=>btn.first().press('Enter'));log('E',{left:(await disk()).subscriptions.journal})
});
await test('D',async()=>{
 const d=fixture(2);d.subscriptions.scholar.forEach(s=>s.label='Same Name');d.feed.items=[article(1)];d.feed.items[0].matches[0]={...d.feed.items[0].matches[0],label:'Same Name'};
 const p=await open(d);const cards=p.locator('.scholar-card'),both=await cards.allInnerTexts();
 const buttons=cards.locator('button').filter({hasText:'全部标为已读'});const n=await buttons.count();
 if(n===2)await action(()=>buttons.nth(1).click());
 log('D',{hits:both.map(x=>x.includes('Fieldwork 1')),buttons:n,states:(await disk()).states})
});
await test('B',async()=>{
 let release;const opts={add:true,hold:new Promise(r=>release=r)};
 try{
 const page=await open(fixture(0),opts);
 for(const name of ['First','Second']){
 await page.getByRole('button',{name:'添加关注项'}).click();
 await page.locator('.add-search input').fill(name);
 await page.locator('.scholar-result-actions .primary-button').first().click();
 if(name==='First')await until(()=>opts.waiting)
 }
 await until(async()=> (await disk()).feed.coverage.length===2);
 const labels=async()=>(await disk()).subscriptions.scholar.map(x=>x.label);
 const before=await labels();await action(()=>release());log('B',{before,after:await labels()})
 }finally{release()}
});
function journalData(){
 const d=fixture(1,1);d.feed.items=[article(1),article(2)].map(a=>({...a,matches:[{kind:'journal',label:'Journal 1',subscriptionId:'1000-0001'}]}));return d
}
await test('C',async()=>{
 const p=await open(journalData()),q=await open();await journals(p);await journals(q);
 await action(()=>p.getByText('♡ 收藏',{exact:true}).first().click());
 const before=(await disk()).states;
 await action(()=>q.getByText('✓ 标为已读',{exact:true}).last().click());
 const after=await local();log('C',{before,after:after.states,archive:Object.keys(after.articleArchive)})
});
await test('fault',async()=>{
 const p=await open(journalData(),{writeError:true});await journals(p);await p.getByText('♡ 收藏',{exact:true}).first().click();await until(()=>failed>0);await delay(200);
 log('fault',{ui:await visible(p,'♥ 已收藏'),error:await visible(p,'本地文件保存失败'),disk:(await disk()).states})
});
await test('flow',async()=>{
 const p=await open(journalData());await journals(p);
 await action(()=>p.getByText('♡ 收藏',{exact:true}).first().click());
 await action(()=>p.getByText('× 忽略',{exact:true}).first().click());
 const mid=(await disk()).states;
 await p.locator('.filter-nav button').last().click();
 await action(()=>p.getByText('↶ 恢复',{exact:true}).first().click());
 log('flow',{mid,after:(await disk()).states})
});
await test('cross',async()=>{
 const d=fixture(1,1);d.subscriptions.scholar[0].followedAt='2026-10-01T00:00:00Z';
 const a=article(1);a.matches.push({kind:'journal',subscriptionId:'1000-0001',label:'Journal 1'});d.feed.items=[a];
 const p=await open(d);log('cross',{newButtons:await p.locator('.scholar-card button').filter({hasText:'全部标为已读'}).count()})
});
await test('degrade',async()=>{
 const d=journalData();const p=await open(d);metrics.reset('fail');await refresh(p);
 await p.getByText(/暂时无法更新，正在显示上次保存的内容/).first().waitFor();
 log('degrade',{before:2,after:(await disk()).feed.items.length,error:true});
 metrics.reset('partial');await action(()=>refresh(p));log('mixed',{coverage:(await disk()).feed.coverage.map(c=>c.status),items:(await disk()).feed.items.length});metrics.reset()
});
await test('status',async()=>{
 const opts={noStatus:true};const p=await open(fixture(1),opts);await until(()=>opts.refused);await delay(250);
 const button=p.locator('button[title*="设置每日"]');log('noStatus',{buttons:await button.count()});
 opts.noStatus=false;await p.reload({waitUntil:'domcontentloaded'});await button.waitFor();
 await button.click();await p.getByRole('dialog').waitFor();await p.keyboard.press('Escape');await delay(200);
 log('reminder',{buttons:await button.count(),back:await button.evaluate(e=>document.activeElement===e)})
});
await test('profile',async()=>{
 const d=fixture(1);Object.assign(d.subscriptions.scholar[0],{label:'Alex Lee',subscriptionId:'openalex:A123',openAlexIds:['A123'],orcid:'0000-0002-1825-0097'});
 const page=await open(d);const original=(await disk()).subscriptions.scholar[0];await action(()=>page.locator('.scholar-card-actions button').click());
 await delay(350);const after=(await disk()).subscriptions.scholar[0];log('profile',{before:original.orcid,after:after.orcid,id:after.subscriptionId,review:after.identityNeedsReview})
});
await test('add',async()=>{
 const page=await open(fixture(0));const add=page.getByRole('button',{name:'添加关注项'});await add.click();
 await page.locator('.add-tabs button').nth(1).click();await page.locator('.add-search input').fill('合成测试期刊');
 await action(()=>page.locator('.search-result').first().click());await delay(250);
 await add.click();await page.locator('.add-tabs button').nth(2).click();await page.locator('.add-search input').fill('ethnography');
 await action(()=>page.locator('.add-search input').press('Enter'));await delay(250);const d=await local();log('add',{journals:d.subscriptions.journal.length,keywords:d.subscriptions.keyword.length,checked:d.feed.coverage.length})
});
await test('render',async()=>{
 for(const n of [10,30,60,100,300]){
 const d=fixture(n,10,10);for(let i=1;i<=120;i++){const a=article(i);const who=d.subscriptions.scholar[(i-1)%n];a.matches=[{kind:'scholar',subscriptionId:who.subscriptionId,label:who.label}];d.feed.items.push(a)}
 const page=await open(d);const field=page.getByLabel('搜索文章',{exact:true});const times=[];
 for(let i=0;i<3;i++){
 const t=performance.now();await field.fill('Fieldwork 120');await page.waitForFunction(()=>document.querySelectorAll('.scholar-card').length===1);times.push(ms(t));await field.fill('');await page.waitForFunction(n=>document.querySelectorAll('.scholar-card').length===n,n)
 }
 log('render',{n,ms:times,dom:await page.locator('*').count()});await close()
 }
});
await test('small',async()=>{
 const p=await open(fixture(60,20,20),{width:360});
 for(const width of [360,320,640,1280]){
 await p.setViewportSize({width,height:720});await delay(100);
 const result=await p.evaluate(()=>({doc:document.documentElement.scrollWidth,top:Math.round(document.querySelector('.scholar-card').getBoundingClientRect().top+scrollY),focusable:[...document.querySelectorAll('aside button')].filter(e=>e.tabIndex>=0&&e.getClientRects().length).length}));
 log('small',{width,...result})
 }
 const b=p.getByRole('button',{name:'添加关注项'});await b.press('Enter');await p.locator('.add-search input').waitFor();
 const focus=await p.locator('.add-search input').evaluate(e=>e===document.activeElement);
 await p.keyboard.press('Escape');await delay(150);log('kb',{focus,return:await b.evaluate(e=>e===document.activeElement)})
});
}finally{await browser.close();finish()}
