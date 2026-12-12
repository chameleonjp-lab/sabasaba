import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const require=createRequire(import.meta.url);
const {chromium,webkit}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const engine=process.env.BROWSER_ENGINE==='webkit'?webkit:chromium;
const root=resolve(process.env.GAME_PACKAGE||resolve(dirname(fileURLToPath(import.meta.url)),'../dist/public'));
const origins=['https://chameleonjp-lab.github.io','https://chameleonjp.com'], base='/sabasaba/';
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.jpg':'image/jpeg','.woff2':'font/woff2'};
const browser=await engine.launch(engine===chromium?{
  executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
}:{});
async function waitFor(read,expected){
 for(let tries=0;tries<100;tries++){
   const value=await read();
   if(expected(value))return value;
   await new Promise(r=>setTimeout(r,40));
 }
 assert.fail('fixture transition did not complete');
}
try {
 for(const origin of origins) for(const mode of ['normal','endless']){
   const slug='sabasaba_'+mode,backup='chameleonjp-lab:pre-client-start-backup:v1:'+slug;
   const context=await browser.newContext({viewport:{width:402,height:700},locale:'ja-JP',serviceWorkers:'block'});
   const received=[],unexpected=[],errors=[];
   let onlineModule=false,failedImports=0,allowRecovery;
   const recoveryGate=new Promise(resolve=>{allowRecovery=resolve;});
   await context.routeWebSocket('**/*',socket=>socket.close());
   await context.exposeFunction('fixtureCapture',(slug,options)=>{received.push({slug,...options});return true;});
   await context.addInitScript(()=>{
     localStorage.setItem('sabasaba-tutorial-complete-v2','1');
     const set=Storage.prototype.setItem;
     Storage.prototype.setItem=function(k,v){
       if(String(k).startsWith('chameleonjp-lab:pre-client-start:'))throw new DOMException('fixture quota','QuotaExceededError');
       return set.call(this,k,v);
     };
   });
   await context.route('**/*',async route=>{
     const request=route.request(),u=new URL(request.url());
     if(u.origin!==origin){
       if(request.method()==='POST')unexpected.push(u.origin);
       return route.abort();
     }
     if(u.pathname==='/chameleonjp_lab/play-start.js'){
       if(!onlineModule){failedImports++;return route.abort();}
       await recoveryGate;
       return route.fulfill({contentType:'text/javascript',body:'export const recordPlayStart=Object.assign(fixtureCapture,{batchOnlyProtocol:1,durable:fixtureCapture});'});
     }
     if(!u.pathname.startsWith(base))return route.abort();
     const path=resolve(root,u.pathname.slice(base.length)||'index.html');
     if(!path.startsWith(root+sep))return route.abort();
     const body=await readFile(path).catch(()=>null);
     if(!body)return route.fulfill({status:404});
     return route.fulfill({body,contentType:types[extname(path)]||'application/octet-stream'});
   });
   const load=async()=>{
     const p=await context.newPage();
     p.on('pageerror',e=>errors.push(e.message));
     await p.goto(origin+base,{waitUntil:'domcontentloaded'});
     await p.getByTestId('start-run').waitFor();
     return p;
   };
   const countDown=async p=>{
     await p.getByTestId('mode-'+mode).click();
     assert.equal(await p.getByTestId('home-experiment-lab').getAttribute('href'),
       origin+'/chameleonjp_lab/ranking.html?game='+slug);
     await p.getByTestId('start-run').click();
     await p.getByTestId('run-countdown').waitFor();
   };
   const stored=p=>p.evaluate(backupName=>new Promise((resolve,reject)=>{
     const request=indexedDB.open(backupName);
     request.onupgradeneeded=()=>request.transaction.abort();
     request.onerror=()=>{if(request.error?.name==='AbortError')resolve([]);else reject(request.error);};
     request.onsuccess=()=>{
       const q=request.result.transaction('receipts').objectStore('receipts').getAll();
       q.onerror=()=>{request.result.close();reject(q.error);};
       q.onsuccess=()=>{request.result.close();resolve(q.result.map(value=>JSON.parse(value)));};
     };
   }),backup);
   const early=await load();
   await countDown(early);
   assert.equal(received.length,0);assert.deepEqual(await stored(early),[]);
   await early.close();
   const play=await load();
   await countDown(play);
   await play.getByTestId('touch-surface').waitFor({timeout:25000});
   await waitFor(()=>failedImports,n=>n>=1);
   const [original]=await waitFor(()=>stored(play),rows=>rows.length===1);
   assert.equal(original.slug,slug); assert.match(original.id,/^[a-f0-9-]{36}$/);
   assert.ok(Number.isSafeInteger(original.startedAt));
   assert.equal(received.length,0);
   await play.close();
   onlineModule=true;
   const opened=await load();
   const otherMode=mode==='normal'?'endless':'normal';
   const otherButton=opened.getByTestId('mode-'+otherMode);
   await otherButton.click();
   assert.equal(await otherButton.getAttribute('aria-checked'),'true');
   assert.equal(received.length,0,'the mock has not acknowledged anything yet');
   allowRecovery();
   await waitFor(()=>received.length,n=>n>=1);
   assert.deepEqual(received,[{...original,legacyOwned:true}]);
   await waitFor(()=>stored(opened),rows=>rows.length===0);
   await opened.reload();
   await opened.getByTestId('start-run').waitFor();
   await opened.waitForTimeout(200);
   assert.equal(received.length,1);
   await opened.goto(origin+base+'?result&mode='+mode,{waitUntil:'domcontentloaded'});
   assert.equal(await opened.getByTestId('result-experiment-lab').getAttribute('href'),
     origin+'/chameleonjp_lab/ranking.html?game='+slug);
   assert.equal(received.length,1,'result preview must not count another play');
   assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
   console.log(engine.name()+' '+origin+' '+mode+': actual packaged battle, countdown 0; one original receipt recovered with the other mode selected, without replay');
   await context.close();
 }
}finally{await browser.close();}
