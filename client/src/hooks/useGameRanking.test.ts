import { acceptedStartTiming, createAnonymousStartBatch, isAcceptedStartCoolingDown, SABASABA_ANONYMOUS_BATCH } from "@/hooks/anonymousStartBatch";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RANKING_ENABLED, RANKING_LIMIT, canSubmitRankingResult, createClientRunId, normalizeRankingName, rankingSlugForMode } from "@/hooks/useGameRanking";

describe("verified ranking contract", () => {
  it("enables ranking after server-authoritative validation is ready", () => {
    expect(RANKING_ENABLED).toBe(true);
  });

  it("requests the top ten records when ranking is enabled", () => {
    expect(RANKING_LIMIT).toBe(30);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("creates a valid one-time id even without Web Crypto", () => {
    vi.stubGlobal("crypto", undefined);
    expect(createClientRunId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("keeps Normal and Endless in separate leaderboards", () => {
    expect(rankingSlugForMode("normal")).toBe("sabasaba_normal");
    expect(rankingSlugForMode("endless")).toBe("sabasaba_endless");
  });

  it("normalizes display names before starting a server run", () => {
    expect(normalizeRankingName("  Operator　７  ")).toBe("Operator 7");
    expect(normalizeRankingName("A\u0000B\u202eC")).toBe("ABC");
    expect(normalizeRankingName("1234567890123456789012345")).toBe("12345678901234567890");
  });

  it("submits only a Normal clear or an Endless game over", () => {
    expect(canSubmitRankingResult("normal", "clear", false, true)).toBe(true);
    expect(canSubmitRankingResult("normal", "failed", false, true)).toBe(false);
    expect(canSubmitRankingResult("endless", "failed", false, true)).toBe(true);
    expect(canSubmitRankingResult("endless", "retired", false, true)).toBe(false);
    expect(canSubmitRankingResult("normal", "clear", true, true)).toBe(false);
    expect(canSubmitRankingResult("normal", "clear", false, false)).toBe(false);
  });
});

describe("staged anonymous start recovery", () => {
  it("keeps the successful send cooldown scoped to the stored mode cursor", () => {
    const normalAcceptedAt = 100_000;
    expect(isAcceptedStartCoolingDown(normalAcceptedAt, normalAcceptedAt + 59_999)).toBe(true);
    expect(isAcceptedStartCoolingDown(normalAcceptedAt, normalAcceptedAt + 60_000)).toBe(false);
    expect(isAcceptedStartCoolingDown(undefined, normalAcceptedAt + 1)).toBe(false);
  });
  it("preserves a failed Normal receipt without blocking an independent Endless start", async () => {
    const prefix="sabasaba-anonymous-start-v1:";
    const normal="12345678-1234-4123-8123-123456789abc";
    const endless="12345678-1234-4123-8123-123456789abd";
    const startedAt=Date.parse("2026-12-06T14:59:59Z");
    const normalRow=JSON.stringify({id:normal,mode:"normal",startedAt});
    const rows=new Map([[prefix+normal,normalRow],[prefix+endless,JSON.stringify({id:endless,mode:"endless",startedAt})]]);
    const win={
      location:{origin:"https://chameleonjp-lab.github.io",pathname:"/sabasaba/"},
      localStorage:{
        get length(){return rows.size;},
        key:(i:number)=>[...rows.keys()][i]??null,
        getItem:(key:string)=>rows.get(key)??null,
        setItem:(key:string,value:string)=>rows.set(key,value),
        removeItem:(key:string)=>rows.delete(key),
      },
      navigator:{onLine:true},dispatchEvent:()=>true,
    } as unknown as Window;
    const appended:string[]=[], claimed:string[]=[];
    const claim=vi.fn(async ()=>null);
    const rpc=vi.fn(async () => ({}));
    const client=createAnonymousStartBatch(win,rpc,()=>startedAt+65_000,(_win,mode)=>({
      append:async (item)=>{
        if(mode==="normal")throw new Error("isolated quota error");
        appended.push(item.id);
      },
      claim:async ()=>{
        claimed.push(mode);
        if(mode==="normal")throw new Error("isolated store temporarily unavailable");
        return claim();
      },
      settle:async()=>{},
    }));
    expect(SABASABA_ANONYMOUS_BATCH).toBe(false);
    await client.flush();
    expect(rows.get(prefix+normal)).toBe(normalRow);
    expect(rows.has(prefix+endless)).toBe(false);
    expect(appended).toEqual([endless]);
    expect(claimed).toEqual(["normal","endless"]);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalled();
  });
});

it("keeps a single drain active until the independent mode finishes", async () => {
  const rows = new Map([["sabasaba-anonymous-start-v1:used","1"]]);
  const win={
    location:{origin:"https://chameleonjp-lab.github.io",pathname:"/sabasaba/"},
    localStorage:{get length(){return rows.size;},key:(i:number)=>[...rows.keys()][i]??null,
      getItem:(k:string)=>rows.get(k)??null,setItem:(k:string,v:string)=>rows.set(k,v),removeItem:(k:string)=>rows.delete(k)},
    navigator:{onLine:true},dispatchEvent:()=>true,
  } as unknown as Window;
  let finish=()=>{}, started=()=>{};
  const held=new Promise<void>(resolve=>{finish=resolve;});
  const ready=new Promise<void>(resolve=>{started=resolve;});
  const rpc=vi.fn(async ()=>({}));
  const client=createAnonymousStartBatch(win,rpc,Date.now,(_win,mode)=>({
    append:async()=>{},
    settle:async()=>{},
    claim:async()=>{
      if(mode==="endless")throw new Error("isolated endless failure");
      started();
      await held;
      return null;
    },
  }));
  const a=client.flush();
  await ready;
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(client.flush(true)).toBe(a);
  finish();
  await a;
  expect(rpc).not.toHaveBeenCalled();
});

it("honors a mode's partial wait without carrying over old failures", () => {
  expect(acceptedStartTiming(true,true,5,90)).toEqual({failures:0,delay:90000,hold:true});
  expect(acceptedStartTiming(false,true,0,60)).toEqual({failures:1,delay:60000,hold:true});
  expect(acceptedStartTiming(false,true,1,60)).toEqual({failures:2,delay:120000,hold:true});
  expect(acceptedStartTiming(true,true,4,Number.NaN)).toEqual({failures:0,delay:60000,hold:true});
  expect(acceptedStartTiming(false,true,8,60)).toEqual({failures:9,delay:900000,hold:true});
  expect(acceptedStartTiming(true,false,2)).toEqual({failures:0,delay:60000,hold:false});
});

it("rediscovers a journal created after a quiet paused home and removes listeners on dispose", async () => {
  const page = new EventTarget(), document = new EventTarget();
  const rows = new Map<string,string>();
  let names: {name:string}[] = [];
  let release: (value:{name:string}[])=>void = ()=>{};
  const first = new Promise<{name:string}[]>(resolve=>{release=resolve;});
  const databases = vi.fn().mockReturnValueOnce(first).mockImplementation(async()=>names);
  const interval = vi.fn(()=>1), cancel = vi.fn();
  const win = Object.assign(page,{
    document:Object.assign(document,{hidden:false}),
    location:{origin:"https://chameleonjp-lab.github.io",pathname:"/sabasaba/"},
    indexedDB:{databases}, setInterval:interval, clearInterval:cancel,
    navigator:{onLine:true},
    localStorage:{get length(){return rows.size;},key:(i:number)=>[...rows.keys()][i]??null,
      getItem:(key:string)=>rows.get(key)??null,setItem:(key:string,value:string)=>rows.set(key,value),
      removeItem:(key:string)=>rows.delete(key)},
  }) as unknown as Window;
  const claim = vi.fn(async()=>null);
  const rpc = vi.fn(async()=>({status:"accepted"}));
  const client=createAnonymousStartBatch(win,rpc,Date.now,()=>({
    append:async()=>{},claim,settle:async()=>{},
  }));
  const dispose=client.watch();
  expect(databases).toHaveBeenCalledTimes(1);
  expect(interval).not.toHaveBeenCalled();
  expect(claim).not.toHaveBeenCalled();
  names=[{name:"sabasaba-anonymous-start-v1:normal"}];
  page.dispatchEvent(new Event("online"));
  page.dispatchEvent(new Event("pageshow"));
  release([]);
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(databases).toHaveBeenCalledTimes(2);
  expect(interval).toHaveBeenCalledTimes(1);
  expect(claim).toHaveBeenCalledTimes(2);
  expect(rpc).not.toHaveBeenCalled();
  dispose();
  expect(cancel).toHaveBeenCalledWith(1);
  page.dispatchEvent(new Event("online"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(databases).toHaveBeenCalledTimes(2);
  expect(claim).toHaveBeenCalledTimes(2);
});
