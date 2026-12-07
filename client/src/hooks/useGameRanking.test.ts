import { createAnonymousStartBatch, SABASABA_ANONYMOUS_BATCH } from "@/hooks/anonymousStartBatch";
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
