export const SABASABA_ANONYMOUS_BATCH=false;
export type StartMode="normal"|"endless";
export type AnonymousBatchPayload={p_producer_id:string;p_game_slug:string;p_from:number;p_ids:string[];p_days:string[]};
type Ingress={id:string;mode:StartMode;startedAt:number};
type Row=Ingress&{seq:number;day:string};
type Cursor={producer:string;last:number;ack:number;due:number;failures:number;owner?:string;lease:number;lastAcceptedAt?:number;partialHold?:boolean;terminal?:boolean};
type Claim={owner:string;producer:string;first:number;rows:Row[]};
type Reply={status?:string;reason?:string;accepted_through?:number;retry_after_seconds?:number};
const prefix="sabasaba-anonymous-start-v1:";
const marker=prefix+"used";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const modes:StartMode[]=["normal","endless"];
const req=<T>(r:IDBRequest<T>)=>new Promise<T>((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error);});
const JST=(t:number)=>new Date(t+32400000).toISOString().slice(0,10);

export function isAcceptedStartCoolingDown(lastAcceptedAt:number|undefined,now:number) {
 return lastAcceptedAt!==undefined&&now<lastAcceptedAt+60000;
}

function requestedHoldMs(seconds:unknown) {
 const n=Number(seconds);
 return Number.isFinite(n)?Math.max(0,Math.min(3600,n))*1000:0;
}

export function acceptedStartTiming(progressed:boolean,partial:boolean,failures:number,seconds?:number){
 if(!partial)return {failures:0,delay:60000,hold:false};
 const next=progressed?0:failures+1;
 const interval=Math.min(900000,60000*2**Math.max(0,Math.min(4,next-1)));
 return {failures:next,delay:Math.max(interval,requestedHoldMs(seconds)),hold:true};
}

function modeStore(win:Window,mode:StartMode,makeId:()=>string) {
 let opening:Promise<IDBDatabase>|undefined;
 async function db() {
  if(!opening){
   const r=win.indexedDB.open(prefix+mode,1);
   r.onupgradeneeded=()=>{
    r.result.createObjectStore("state");
    r.result.createObjectStore("starts",{keyPath:"seq"}).createIndex("id","id",{unique:true});
   };
   opening=req(r).catch(e=>{opening=undefined;throw e;});
  }
  return opening;
 }
 async function tx<T>(work:(state:IDBObjectStore,starts:IDBObjectStore)=>Promise<T>):Promise<T>{
  const transaction=(await db()).transaction(["state","starts"],"readwrite");
  const done=new Promise<void>((ok,fail)=>{
   transaction.oncomplete=()=>ok();
   transaction.onabort=()=>fail(transaction.error??new Error("start transaction aborted"));
  });
  const a=work(transaction.objectStore("state"),transaction.objectStore("starts")).catch(e=>{
   try{transaction.abort();}catch{}
   throw e;
  });
  return (await Promise.all([a,done]))[0];
 }
 return {
  append(item:Ingress){
   return tx(async (state,starts)=>{
    if(await req(starts.index("id").get(item.id)))return;
    const c=(await req(state.get("c")) as Cursor|undefined)??{
      producer:makeId(),last:0,ack:0,due:0,failures:0,lease:0};
    if(!uuid.test(c.producer)||c.last>=2147483647)throw new Error("start stream unavailable");
    if(c.last===c.ack)c.due=item.startedAt+60000;
    const row:Row={...item,seq:++c.last,day:JST(item.startedAt)};
    await req(starts.add(row));
    await req(state.put(c,"c"));
   });
  },
  claim(now:number,urgent:boolean):Promise<Claim|null>{
   return tx(async(state,starts)=>{
    const c=await req(state.get("c")) as Cursor|undefined;
    if(!c||c.terminal||c.ack>=c.last||c.lease>now || (c.due>now&&(!urgent||c.failures>0||c.partialHold===true)))return null;
    // Once the receiver advances a cursor, even a different closing tab waits.
    if(isAcceptedStartCoolingDown(c.lastAcceptedAt,now))return null;
    const rows=await req(starts.getAll(IDBKeyRange.lowerBound(c.ack+1),30)) as Row[];
    if(!rows.length||rows.some((row,i)=>row.seq!==c.ack+1+i))throw new Error("start stream prefix missing");
    c.owner=makeId();c.lease=now+20000;
    await req(state.put(c,"c"));
    return {owner:c.owner,producer:c.producer,first:c.ack+1,rows};
   });
  },
  settle(claim:Claim,reply:Reply,now:number){
   return tx(async state=>{
    const c=await req(state.get("c")) as Cursor|undefined;
    if(!c||c.owner!==claim.owner)return;
    c.owner=undefined;c.lease=0;
    const last=claim.rows[claim.rows.length-1].seq;
    const ack=reply.accepted_through;
    if(reply.status==="accepted"&&typeof ack==="number"&&Number.isSafeInteger(ack)&&ack>=c.ack&&ack<=c.last){
     const nextAck=Math.min(last,ack);
     const progressed=nextAck>c.ack;
     const timing=acceptedStartTiming(progressed,nextAck<last,c.partialHold===true?0:c.failures,reply.retry_after_seconds);
     if(progressed)c.lastAcceptedAt=now;
     c.ack=nextAck;
     // Older tabs check failures rather than partialHold to honor the receiver's delay.
     c.partialHold=progressed&&timing.hold;
     c.failures=c.partialHold?1:timing.failures;
     c.due=c.ack===c.last?0:now+timing.delay;
    }else if(reply.status==="invalid"){c.terminal=true;}
    else{
     c.failures=(c.partialHold===true?0:c.failures)+1;
     c.partialHold=false;
     c.due=now+Math.max(Math.min(900000,15000*2**Math.min(c.failures,6)),
       requestedHoldMs(reply.retry_after_seconds));
    }
    await req(state.put(c,"c"));
   });
  }
 };
}

// Without database enumeration (or if the call fails), check only our two exact
// names. Abort the implicit creation transaction for a name that never existed.
function hasStoredStartDatabase(factory:IDBFactory,name:string):Promise<boolean>{
 return new Promise(resolve=>{
  let request:IDBOpenDBRequest;
  try { request=factory.open(name); } catch { resolve(false);return; }
  request.onupgradeneeded=()=>{request.transaction?.abort();};
  request.onblocked=()=>resolve(false);
  request.onerror=()=>resolve(false);
  request.onsuccess=()=>{
   const db=request.result;
   const known=db.objectStoreNames.contains("state")&&db.objectStoreNames.contains("starts");
   db.close();resolve(known);
  };
 });
}

export function createAnonymousStartBatch(win:Window,rpc:(p:AnonymousBatchPayload)=>Promise<unknown>,now=Date.now,createStore=modeStore){
 const isCanonical=()=>(win.location.origin === "https://chameleonjp-lab.github.io" || win.location.origin === "https://chameleonjp.com")&&
   ["/sabasaba/","/sabasaba/index.html"].includes(win.location.pathname);
 const secure=()=>globalThis.crypto?.randomUUID?.()??"";
 const warn=(code:string)=>win.dispatchEvent(new CustomEvent("sabasaba-start-warning",{detail:{code}}));
 const stores=new Map(modes.map(m=>[m,createStore(win,m,secure)]));
 const memory=new Map<string,Ingress>();
 let busy:Promise<void>|undefined;
 let hasDatabase=false;
 function recover(){
  try{
   for(let i=0;i<win.localStorage.length;i++){
    const key=win.localStorage.key(i);
    if(!key?.startsWith(prefix)||key===marker||memory.has(key))continue;
    try{
     const x=JSON.parse(win.localStorage.getItem(key)??"null") as Ingress|null;
     if(x&&key===prefix+x.id&&uuid.test(x.id)&&modes.includes(x.mode)&&Number.isSafeInteger(x.startedAt)&&x.startedAt>=0)memory.set(key,x);
    }catch{warn("start_record_preserved_unreadable");}
   }
  }catch{warn("start_storage_unavailable");}
 }
 function flush(urgent=false){
  if(busy||!isCanonical())return busy;
  busy=(async()=>{
   recover();
   for(const [key,item] of Array.from(memory.entries())){
    try{
     await stores.get(item.mode)!.append(item);
    }catch{
     // Keep this receipt and allow independent records/modes to proceed.
     warn("start_batch_ingress_deferred");
     continue;
    }
    hasDatabase=true;
    try{
     // Mark retained IndexedDB ownership before deleting its ingress copy.
     win.localStorage.setItem(marker,"1");
     if(win.localStorage.getItem(key)===JSON.stringify(item))win.localStorage.removeItem(key);
     memory.delete(key);
    }catch{warn("start_storage_unavailable");}
   }
   let recovered=false;
   try{recovered=win.localStorage.getItem(marker)==="1";}catch{}
   if(win.navigator.onLine===false||(!recovered&&!memory.size&&!hasDatabase))return;
   const drained=await Promise.allSettled(modes.map(async mode=>{
    const store=stores.get(mode)!;
    const claim=await store.claim(now(),urgent);
    if(!claim)return;
    let reply:Reply;
    try{
     const value=await rpc({p_producer_id:claim.producer,p_game_slug:"sabasaba_"+mode,p_from:claim.first,
       p_ids:claim.rows.map(r=>r.id),p_days:claim.rows.map(r=>r.day)});
     reply=value&&typeof value==="object"?value as Reply:{status:"retry"};
    }catch{reply={status:"retry"};}
    await store.settle(claim,reply,now());
    if(reply.status==="invalid")warn("start_batch_retained_after_rejection");
   }));
   if(drained.some(result=>result.status==="rejected"))warn("start_batch_deferred");
  })().catch(()=>{warn("start_batch_deferred");}).finally(()=>{busy=undefined;});
  return busy;
 }
 function record(mode:StartMode,startedAt:number){
  if(!isCanonical()||!modes.includes(mode)||!Number.isSafeInteger(startedAt)||startedAt<0)return false;
  const id=secure();
  if(!uuid.test(id))return false; // No new owner without secure identity.
  const key=prefix+id,item:Ingress={id,mode,startedAt},raw=JSON.stringify(item);
  memory.set(key,item);
  try{
   win.localStorage.setItem(key,raw);
   if(win.localStorage.getItem(key)!==raw)warn("start_storage_write_failed");
  }catch{warn("start_storage_write_failed");}
  void flush();
  return true; // Ownership chosen, not a database acknowledgment; never fall back.
 }
 function hasPrior(){
  try{
   if(win.localStorage.getItem(marker)==="1")return true;
   for(let i=0;i<win.localStorage.length;i++)if(win.localStorage.key(i)?.startsWith(prefix))return true;
  }catch{}
  return false;
 }
 function watch(){
  if(!isCanonical())return ()=>{};
  const open=()=>{void flush();}, close=()=>{void flush(true);};
  let stopped=false, timer:number|undefined, probing=false, probeAgain=false;
  const attach=()=>{
   if(stopped||timer!==undefined)return;
   timer=win.setInterval(open,5000);
    open();
  };
  const discover=()=>{
   if(stopped)return;
   if(timer!==undefined){open();return;}
   if(SABASABA_ANONYMOUS_BATCH||hasPrior()){attach();return;}
   if(!win.indexedDB)return;
   if(probing){probeAgain=true;return;}
   probing=true;
   void (async()=>{
    const factory=win.indexedDB;
    if(typeof factory.databases==="function"){
     try {
      const entries=await factory.databases();
      return entries.some(e=>modes.some(m=>e.name===prefix+m));
     }catch{}
    }
    return (await Promise.all(modes.map(m=>hasStoredStartDatabase(factory,prefix+m)))).some(Boolean);
   })().then(found=>{if(found&&!stopped){hasDatabase=true;attach();}}).catch(()=>{}).finally(()=>{
    probing=false;
    if(probeAgain){probeAgain=false;if(timer===undefined)discover();}
   });
  };
  const wakeVisibility=()=>{if(win.document.hidden){if(timer!==undefined)close();}else discover();};
  const wakeClose=()=>{if(timer!==undefined)close();};
  const wakeStorage=(event:StorageEvent)=>{if(event.key===marker||event.key?.startsWith(prefix))discover();};
  win.addEventListener("online",discover);win.addEventListener("pageshow",discover);
  win.addEventListener("pagehide",wakeClose);win.addEventListener("storage",wakeStorage);
  win.document.addEventListener("visibilitychange",wakeVisibility);
  discover();
  return ()=>{
   stopped=true;if(timer!==undefined)win.clearInterval(timer);
   win.removeEventListener("online",discover);win.removeEventListener("pageshow",discover);
   win.removeEventListener("pagehide",wakeClose);win.removeEventListener("storage",wakeStorage);
   win.document.removeEventListener("visibilitychange",wakeVisibility);
  };
 }
 return {record,flush,watch};
}
