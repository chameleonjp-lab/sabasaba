import {makeStartHandoff} from "../client/src/hooks/start-handoff.mjs";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFile} from "node:fs/promises";
const {chromium,webkit}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PACKAGE||"playwright");
const engine=process.env.BROWSER_ENGINE==="webkit"?webkit:chromium;
const origin="https://chameleonjp-lab.github.io", same=origin+"/sabasaba/";
const slug=process.env.GAME_SLUG||"sabasaba_normal";
const keyPrefix="chameleonjp-lab:pre-client-start:v1:"+slug+":";
const databaseName="chameleonjp-lab:pre-client-start-backup:v1:"+slug;
const expected=1796914799000;
const sourceFiles=new Set(["start-capture.mjs","start-handoff.mjs","start-backup.mjs"]);
const browser=await engine.launch(engine===chromium&&process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:["--no-sandbox"]}:{executablePath:process.env.WEBKIT_PATH});
try {
 const context=await browser.newContext({serviceWorkers:"block"});
 const seen=[];
 let up=false, accept=false, blockedImports=0;
 await context.route("**/*",async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin)return route.abort();
   if(url.pathname==="/chameleonjp_lab/play-start.js"){
    if(!up){blockedImports++;return route.abort();}
    return route.fulfill({contentType:"text/javascript",body:`
      export const recordPlayStart=Object.assign(()=>{throw Error("Expected async ownership");},{
        batchOnlyProtocol:1,durable:(slug,o)=>globalThis.receive({slug,...o})
      });`});
   }
   if(url.pathname==="/sabasaba/"||url.pathname==="/not-sabasaba/")return route.fulfill({
     contentType:"text/html",body:`<script type="module">import {createSabasabaLegacyStartCapture} from "/sabasaba/start-capture.mjs";window.capture=createSabasabaLegacyStartCapture({slug:${JSON.stringify(slug)}});</script>`
   });
   const filename=url.pathname.split("/").at(-1);
   if(url.pathname==="/sabasaba/"+filename&&sourceFiles.has(filename))return route.fulfill({contentType:"text/javascript",body:await readFile(new URL("../client/src/hooks/"+filename,import.meta.url))});
   return route.abort();
 });
 await context.exposeFunction("receive",x=>{seen.push(x);return accept;});
 await context.addInitScript(now=>{
   Date.now=()=>now;
   const set=Storage.prototype.setItem;
   Storage.prototype.setItem=function(k,v){
    if(!window.allowRecoveredLocalStart&&k.startsWith("chameleonjp-lab:pre-client-start:"))throw new DOMException("Test quota","QuotaExceededError");
    return set.call(this,k,v);
   };
 },expected);
 const foreign=await context.newPage();
 await foreign.goto(origin+"/not-sabasaba/");await foreign.waitForFunction(()=>window.capture);
 assert.equal(await foreign.evaluate(()=>window.capture.enabled),false);
 await foreign.close();
 const home=await context.newPage();
 await home.goto(same);await home.waitForFunction(()=>window.capture);
 const existed=await home.evaluate(name=>new Promise((resolve,reject)=>{
   let absent=false;
   const req=indexedDB.open(name,1);
   req.onupgradeneeded=()=>{absent=true;req.transaction.abort();};
   req.onerror=()=>absent?resolve(false):reject(req.error);
   req.onsuccess=()=>{req.result.close();resolve(true);};
 }),databaseName);
 assert.equal(existed,false,'a visit without starting a game must not create a receipt database');
 assert.equal(seen.length,0);
 assert.equal(blockedImports,0,'an empty home does not load the shared collector');
 await home.close();
 const first=await context.newPage();await first.goto(same);
 await first.waitForFunction(()=>window.capture);
 assert.equal(await first.evaluate(()=>window.capture.enabled),true,"published page should preserve a start before the shared module loads");
 await first.evaluate(()=>window.capture.recordStart());
 await first.waitForFunction(async ({prefix,databaseName})=>{
   const result=await new Promise((resolve,reject)=>{
    const open=indexedDB.open(databaseName);
    open.onupgradeneeded=()=>open.transaction.abort();
    open.onerror=()=>resolve(false);
    open.onsuccess=()=>{
     const r=open.result.transaction("receipts").objectStore("receipts").getAllKeys();
     r.onerror=()=>{open.result.close();reject(r.error)};
     r.onsuccess=()=>{open.result.close();resolve(r.result.length===1&&r.result[0].startsWith(prefix));};
    };
   });
   return result;
 },{prefix:keyPrefix,databaseName});
 const saved=await first.evaluate(async databaseName=>{
   const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open(databaseName);
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
   });
   try {
    return await new Promise((resolve,reject)=>{
     const read=db.transaction("receipts").objectStore("receipts").getAll();
     read.onsuccess=()=>resolve(read.result.map(raw=>JSON.parse(raw)));read.onerror=()=>reject(read.error);
    });
   } finally {db.close();}
 },databaseName);
 assert.equal(saved.length,1);
 assert.deepEqual(saved[0],{slug,id:saved[0].id,startedAt:expected});
 for(let i=0;i<100&&!blockedImports;i++)await new Promise(r=>setTimeout(r,20));
 assert.equal(blockedImports,1,"shared module must actually fail before the tab is closed");
 await first.close();
 up=true;
 const second=await context.newPage();await second.goto(same);await second.waitForFunction(()=>window.capture);
 for(let i=0;i<100&&seen.length===0;i++)await new Promise(r=>setTimeout(r,20));
 assert.ok(seen.length>=1);
 assert.deepEqual(seen[0],{slug,id:saved[0].id,startedAt:expected,legacyOwned:true});
 assert.match(seen[0].id,/^[0-9a-f-]{36}$/);
 // Treat the first handoff as uncertain. A fresh tab must hand over the exact
 // same receipt, not mint a second start or discard the unacknowledged one.
 await second.close();
 const before=seen.length;
 accept=true;
 const third=await context.newPage();await third.goto(same);await third.waitForFunction(()=>window.capture);
 for(let i=0;i<100&&seen.length<=before;i++)await new Promise(r=>setTimeout(r,20));
 assert.ok(seen.length>before,"the unacknowledged start must be retried");
 for(const received of seen)assert.deepEqual(received,seen[0],"any lifecycle retry must carry the same original identity");
 await third.waitForFunction(async databaseName=>{
   const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open(databaseName);
    open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
   });
   try {return await new Promise((resolve,reject)=>{
    const count=db.transaction("receipts").objectStore("receipts").count();
    count.onsuccess=()=>resolve(count.result===0);count.onerror=()=>reject(count.error);
   });}finally{db.close();}
 },databaseName);
 const afterAck=seen.length;
 await third.reload();await third.waitForFunction(()=>window.capture);
 await third.evaluate(()=>window.dispatchEvent(new Event("online")));
 await third.waitForTimeout(150);
 assert.equal(seen.length,afterAck,"the acknowledged start must not be handed off again after reload");
 console.log(engine.name()+": failed import + blocked local journal + close/reopen, original one legacy start recovered");
 await third.close();
 up=false;
 const failedBefore=blockedImports;
 const samePage=await context.newPage();
 await samePage.clock.install();
 await samePage.addInitScript(()=>{
   const native=window.setTimeout.bind(window);
   window.startRetryScheduled=0;
   window.setTimeout=(fn,ms,...args)=>{
     if(ms===15000) window.startRetryScheduled++;
     return native(fn,ms,...args);
   };
 });
 await samePage.goto(same);
 await samePage.waitForFunction(()=>window.capture);
 const [startFloor,startCeiling]=await samePage.evaluate(()=>{
   const lower=Date.now(); window.capture.recordStart(); return [lower,Date.now()];
 });
 for(let i=0;i<100&&blockedImports===failedBefore;i++)await new Promise(r=>setTimeout(r,20));
 assert.equal(blockedImports,failedBefore+1);
 await samePage.waitForFunction(()=>window.startRetryScheduled===1,null,{timeout:2800});
 up=true;
 assert.equal(seen.length,afterAck);
 await samePage.clock.runFor(15000);
 for(let i=0;i<100&&seen.length===afterAck;i++)await new Promise(r=>setTimeout(r,20));
 assert.equal(seen.length,afterAck+1,"transient import recovers in the same open tab without lifecycle events");
 assert.ok(seen[afterAck].startedAt>=startFloor && seen[afterAck].startedAt<=startCeiling);
 assert.equal(seen[afterAck].legacyOwned,true);
 assert.equal(seen[afterAck].slug,slug);
 assert.notEqual(seen[0].id,seen[afterAck].id);
 await samePage.clock.runFor(60000);
 assert.equal(seen.length,afterAck+1);
 console.log(engine.name()+": separate open-tab start recovered after 15s with no page reopen or network event");
 await samePage.close();
 up=false;
 const beforeStorage=blockedImports, prior=seen.length;
 const withReceipt=await context.newPage();await withReceipt.goto(same);await withReceipt.waitForFunction(()=>window.capture);
 await withReceipt.evaluate(at=>{Date.now=()=>at;window.capture.recordStart();},expected);
 for(let i=0;i<100&&blockedImports===beforeStorage;i++)await new Promise(r=>setTimeout(r,20));
 assert.equal(blockedImports,beforeStorage+1);
 const originalId=await withReceipt.evaluate(async databaseName=>{
   const open=indexedDB.open(databaseName);
   const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
   try {
     const rows=await new Promise((resolve,reject)=>{
       const r=db.transaction('receipts').objectStore('receipts').getAll();
       r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
     });
     return JSON.parse(rows[0]).id;
   }finally{db.close();}
 },databaseName);
 await withReceipt.close();up=true;
 const fault=await context.newPage();
 await fault.addInitScript(()=>{
   const original=window.indexedDB;let allow=false;
   Object.defineProperty(window,'indexedDB',{configurable:true,get(){
     if(!allow)throw new DOMException('temporary read denial','SecurityError');
     return original;
   }});
   window.restoreIndexedDB=()=>{allow=true;};
   const native=window.setTimeout.bind(window);
   window.setTimeout=(fn,ms,...args)=>{
     if(ms===15000&&!window.runStartStorageRetry){window.runStartStorageRetry=()=>fn(...args);return 0;}
     return native(fn,ms,...args);
   };
 });
 await fault.goto(same);await fault.waitForFunction(()=>window.capture);
 await fault.waitForFunction(()=>typeof window.runStartStorageRetry==='function',null,{timeout:3500});
 await fault.evaluate(()=>{window.restoreIndexedDB();window.dispatchEvent(new Event('online'));});
 await fault.waitForTimeout(100);
 assert.equal(seen.length,prior,'recovering storage or going online cannot bypass the current retry');
 await fault.evaluate(()=>window.runStartStorageRetry());
 for(let i=0;i<100&&seen.length===prior;i++)await new Promise(r=>setTimeout(r,20));
 assert.equal(seen.length,prior+1);
 assert.deepEqual(seen[prior],{slug,id:originalId,startedAt:expected,legacyOwned:true});
 await fault.reload();await fault.waitForFunction(()=>window.capture);
 await fault.evaluate(()=>{window.restoreIndexedDB();window.runStartStorageRetry?.();});
 await fault.waitForTimeout(150);
 assert.equal(seen.length,prior+1);
 console.log(engine.name()+': temporary IndexedDB read denial on a cold reopen retries without minting IDs or losing the prior day');
 const recoveryId='d8d6e138-6b3c-409b-af7a-ae7a89da49d2';
 const offlineStart=await context.newPage();
 await offlineStart.addInitScript(id=>{
   Object.defineProperty(navigator,"onLine",{configurable:true,value:false});
   Object.defineProperty(window,"indexedDB",{configurable:true,get(){throw new DOMException("Temporary database denial","SecurityError");}});
   Object.defineProperty(crypto,"randomUUID",{configurable:true,value:()=>id});
   const set=window.setTimeout.bind(window);
   window.setTimeout=(fn,ms,...args)=>{
     if(ms===1000&&!window.runVolatileStorageRetry){window.runVolatileStorageRetry=()=>fn(...args);return 0;}
     return set(fn,ms,...args);
   };
 },recoveryId);
 await offlineStart.goto(same);await offlineStart.waitForFunction(()=>window.capture);
 const priorCalls=seen.length, priorImports=blockedImports;
 // The earlier page.clock installation can also affect new pages sharing
 // the context. Set the intended instant at the actual start boundary.
 const observedStart=await offlineStart.evaluate(at=>{
   Date.now=()=>at;
   const recordedAt=Date.now();
   window.capture.recordStart();
   return recordedAt;
 },expected);
 assert.equal(observedStart,expected);
 await offlineStart.waitForFunction(()=>typeof window.runVolatileStorageRetry==="function",null,{timeout:3500});
 const got=await offlineStart.evaluate(({key,expected})=>{
   window.allowRecoveredLocalStart=true;
   Date.now=()=>expected+30000;
   window.runVolatileStorageRetry();
   return JSON.parse(localStorage.getItem(key));
 },{key:keyPrefix+recoveryId,expected});
 assert.deepEqual(got,{slug,id:recoveryId,startedAt:expected});
 await offlineStart.close();
 const reloaded=await context.newPage();
 await reloaded.addInitScript(()=>Object.defineProperty(navigator,"onLine",{configurable:true,value:false}));
 await reloaded.goto(same);await reloaded.waitForFunction(()=>window.capture);
 assert.deepEqual(await reloaded.evaluate(key=>JSON.parse(localStorage.getItem(key)),keyPrefix+recoveryId),got);
 assert.equal(seen.length,priorCalls,'durability recovery cannot contact the collector while offline');
 assert.equal(blockedImports,priorImports);
 await reloaded.close();
 console.log(engine.name()+': offline '+slug+' receipt persists on local recovery without network resume or new ID');

} finally {await browser.close();}

async function verifyConcurrentRecovery() {
 const slug = "sabasaba_normal", startedAt = 1796828399000, id = '33333333-3333-4333-8333-333333333333';
 const key='chameleonjp-lab:pre-client-start:v1:'+slug+':'+id;
 for(const changed of [false,true]){
  const data=new Map([[key,JSON.stringify({id,slug,startedAt})]]),seen=[],checks=[];
  const backup={
   async list(prefix){return [...data].filter(([k])=>k.startsWith(prefix)).map(([key,raw])=>({key,raw}));},
   async removeIfEqual(key,raw){if(data.get(key)===raw)data.delete(key);},
  };
  const denied={get length(){throw Error('fixture denies LocalStorage');},getItem(){throw Error('fixture denies LocalStorage');}};
  const host={location:{origin:'https://chameleonjp-lab.github.io'},navigator:{onLine:true,locks:{
   async request(key,options,run){checks.push(key);return run({name:key});},
  }}};
  let release,atImport;
  const gate=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{atImport=resolve;});
  const sender=who=>({recordPlayStart:Object.assign(()=>false,{batchOnlyProtocol:1,durable:async(slug,record)=>{
    seen.push({who,slug,...record});return true;
  }})});
  const create=load=>makeStartHandoff({slug,host,storage:denied,backup,enabled:true,legacyOnly:true,load});
  const later=create(async()=>{atImport();await gate;return sender('later');});
  const wait=later.resume();await entered;
  try{
   await create(()=>sender('first')).resume();
   assert.equal(data.has(key),false);
   if(changed)data.set(key,JSON.stringify({id,slug,startedAt:startedAt+1000}));
  }finally{release();}
  await wait;
  assert.deepEqual(checks,[key,key]);
  assert.deepEqual(seen,[{who:'first',slug,id,startedAt,legacyOwned:true}]);
  assert.equal(data.has(key),changed);
  if(changed)assert.equal(JSON.parse(data.get(key)).startedAt,startedAt+1000);
 }
}

await verifyConcurrentRecovery();
console.log('Legacy IndexedDB stale-tab snapshot: one handoff, changed record retained.');

async function verifyStorageOnlyRetry() {
 for (const scenario of ['local','backup','collision','dispose','denied']) {
  const id='f4e90183-372c-40dd-98ac-d32212f583b6';
  const key=keyPrefix+id, original=JSON.stringify({id,slug,startedAt:expected});
  const local=new Map(), database=new Map(), callbacks=new Map();
  let readable=false, databaseUp=false, now=expected, imports=0, ticket=0;
  const storage={
   getItem(key){if(!readable)throw Error('blocked');return local.get(key)??null;},
   setItem(key,raw){if(!readable)throw Error('blocked');local.set(key,raw);},
  };
  const backup={put(key,raw){if(!databaseUp)throw Error('blocked');database.set(key,raw);}};
  const host={
   location:{origin},navigator:{onLine:false},
   setTimeout(fn,ms){callbacks.set(++ticket,{fn,ms});return ticket;},
   clearTimeout(id){callbacks.delete(id);},
  };
  const helper=makeStartHandoff({
   slug,host,storage,backup,enabled:true,newId:()=>id,now:()=>now,
   load(){++imports;throw Error('unexpected network while offline');},
  });
  assert.equal(helper.recordStart(),null);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(callbacks.size,1);
  const [[handle,retry]]=[...callbacks];
  assert.equal(retry.ms,1000);
  if(scenario==='dispose')helper.dispose();
  readable=scenario==='local'||scenario==='collision'||scenario==='dispose';
  databaseUp=scenario==='backup';
  if(scenario==='collision')local.set(key,'different existing record');
  now+=30_000;
  if(callbacks.delete(handle))retry.fn();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(imports,0);
  assert.equal(local.get(key),scenario==='local'?original:scenario==='collision'?'different existing record':undefined);
  assert.equal(database.get(key),scenario==='backup'?original:undefined);
  assert.equal(callbacks.size,scenario==='denied'?1:0);
  if(scenario==='denied')assert.equal([...callbacks.values()][0].ms,2000);
  helper.dispose();
 }
}
await verifyStorageOnlyRetry();
console.log('Storage-only retry: local / backup recovery, conflicts, disposal and throttled retries.');
