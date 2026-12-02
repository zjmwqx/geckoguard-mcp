import { describe, expect, it } from "vitest";
import {
  createDataContext,
  evaluateRwaToken,
  evaluateSwapGuardrail,
  runTokenDueDiligence,
  SNAPSHOT_TRAP_MINT,
} from "@geckoguard/core";
import { expectCitationsResolve } from "./citations.js";

const data = () => createDataContext({ mode: "SNAPSHOT" });
const aligned = { inputMint: "SOL", outputMint: "JUP", amountIn: 1, quotedAmountOut: 150 / 0.85 };

describe("deterministic swap policy", () => {
  it.each([
    [1, "ALLOW"],
    [0.98, "WARN"],
    [0.92, "BLOCK"],
  ])("at reference quote multiplier %s returns %s", async (multiplier, verdict) => {
    const result = await evaluateSwapGuardrail({ ...aligned, quotedAmountOut: aligned.quotedAmountOut * multiplier }, data());
    expect(result.verdict).toBe(verdict);
    expect(result.mode).toBe("SNAPSHOT");
    expect(result.quoteDeviationBps).toBeCloseTo((1 - multiplier) * 10_000);
    expect(result.riskScore).toBeGreaterThanOrEqual(0);
    expect(result.riskScore).toBeLessThanOrEqual(100);
    expectCitationsResolve(result, result.citations);

    for (const [key, value] of Object.entries(result)) {
      if (typeof value === "number") {
        const ids = result.grounding[key];
        expect(ids?.length).toBeGreaterThan(0);
        for (const id of ids ?? []) expect(result.citations[id]).toBeDefined();
      }
    }
  });

  it("blocks the thin-liquidity and authority fixture and recommends no trade", async () => {
    const result = await evaluateSwapGuardrail({ ...aligned, outputMint: SNAPSHOT_TRAP_MINT, quotedAmountOut: 3_000 }, data());
    expect(result.verdict).toBe("BLOCK");
    expect(result.recommendedMaxSafeTradeUsd).toBe(0);
    expect(result.triggeredRules.map(({ code }) => code).join(" ")).toMatch(/MINT_AUTHORITY/);
  });

  it("blocks a genuine zero-liquidity measurement", async () => {
    const context = data();
    const underlying = context.coinGecko.fetchTopPools.bind(context.coinGecko);
    context.coinGecko.fetchTopPools = async (mint: string) => {
      const original = await underlying(mint);
      return { ...original, value: original.value.map((pool) => ({ ...pool, liquidityUsd: 0 })) };
    };
    const result = await evaluateSwapGuardrail(aligned, context);
    expect(result.topPoolLiquidityUsd).toBe(0);
    expect(result.verdict).toBe("BLOCK");
    expect(result.recommendedMaxSafeTradeUsd).toBe(0);
  });

  it("fails closed on market data errors", async () => {
    const context = data();
    context.coinGecko.fetchTokenMarket = async () => { throw new Error("rate limited"); };
    const result = await evaluateSwapGuardrail(aligned, context);
    expect(result.verdict).toBe("BLOCK");
    expect(result.quoteDeviationBps).toBeNull();
    expect(result.recommendedMaxSafeTradeUsd).toBe(0);
  });

  it("applies mint-specific RWA exemption to verified NVDAx", async () => {
    const result = await evaluateSwapGuardrail({ ...aligned, outputMint: "NVDAx", quotedAmountOut: 1 }, data());
    expect(result.rwaIssuerExemption).toBeTruthy();
    expect(result.triggeredRules.some(({ code }) => /MINT_AUTHORITY|FREEZE_AUTHORITY/.test(code))).toBe(false);
    const rwa = await evaluateRwaToken({ token: "NVDAx" }, data());
    expectCitationsResolve(rwa, rwa.citations);
  });
});

describe("grounded due diligence", () => {
  it("walks the expected tool trace and resolves every claim citation", async () => {
    const events: string[] = [];
    const result = await runTokenDueDiligence({ token: "JUP" }, data(), ({ step, status }) => {
      events.push(step + "/" + status);
    });
    expect(result.trace.map(({ step }) => step)).toEqual([
      "fetch_onchain_mint",
      "fetch_token_market",
      "fetch_top_pools",
      "fetch_ohlcv_volatility",
      "synthesize_grounded_memo",
    ]);
    expect(events).toHaveLength(10);
    const memo = JSON.stringify(result.memo);
    expect(memo).toMatch(/\[cg_\d+\]/);
    expect(memo).toMatch(/\[rpc_\d+\]/);
    for (const finding of result.memo.findings) {
      if (/\d/.test(finding.replace(/\[[a-z]+_\d+\]/g, ""))) expect(finding).toMatch(/\[[a-z]+_\d+\]/);
    }
    expectCitationsResolve(result, result.citations);
  });
});
