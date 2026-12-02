import { SNAPSHOT_TRAP_MINT, resolveToken } from "@geckoguard/core";
import type { AgentServices } from "@geckoguard/mcp-server";

export async function loadScenarios(services: AgentServices) {
  const ctx = services.context();
  const inputMint = resolveToken("SOL").mint;
  const outputMint = resolveToken("JUP").mint;
  const amountIn = 1;
  const adverseQuoteMultiplier = 0.92;
  const policyId = ctx.evidence.record({
    source: "GeckoGuard Policy",
    endpoint: "geckoguard://policy/simulator",
    jsonPath: "$",
    rawExcerpt: { amountIn, adverseQuoteMultiplier },
  });

  const [inputMarket, outputMarket, trapMarket] = await Promise.all([
    ctx.coinGecko.fetchTokenMarket(inputMint),
    ctx.coinGecko.fetchTokenMarket(outputMint),
    ctx.mode === "SNAPSHOT" ? ctx.coinGecko.fetchTokenMarket(SNAPSHOT_TRAP_MINT) : null,
  ]);
  const solPrice = inputMarket.value.priceUsd;
  const outputPrice = outputMarket.value.priceUsd;
  if (solPrice === null || outputPrice === null || solPrice <= 0 || outputPrice <= 0) {
    throw new Error("Market prices unavailable");
  }

  const quote = (
    id: string, label: string, destination: string, price: number, multiplier: number, marketIds: string[],
  ) => {
    const quotedAmountOut = amountIn * solPrice / price * multiplier;
    if (!Number.isFinite(quotedAmountOut) || quotedAmountOut <= 0) throw new Error("Invalid reference quote");
    const operands = [policyId, ...inputMarket.citationIds, ...marketIds];
    const calcId = ctx.evidence.record({
      source: "GeckoGuard Calculation",
      endpoint: `geckoguard://calculation/simulator/${id}`,
      jsonPath: "$.quotedAmountOut",
      rawExcerpt: {
        quotedAmountOut,
        formula: "amountIn × inputPriceUsd ÷ outputPriceUsd × scenario multiplier",
        operands: { amountIn, inputPriceUsd: solPrice, outputPriceUsd: price, multiplier },
        citationIds: operands,
      },
    });
    const citations = ctx.evidence.map();
    const linked = [calcId, ...operands];
    return {
      id, label,
      input: { inputMint, outputMint: destination, amountIn, quotedAmountOut },
      grounding: { amountIn: [policyId], quotedAmountOut: linked },
      citations: Object.fromEntries(linked.map((citationId) => [citationId, citations[citationId]])),
    };
  };

  const scenarios = [
    quote("normal", "Market-aligned quote", outputMint, outputPrice, 1, outputMarket.citationIds),
    quote("bad-quote", "Adverse quote", outputMint, outputPrice, adverseQuoteMultiplier, outputMarket.citationIds),
  ];
  const trapPrice = trapMarket?.value.priceUsd;
  if (trapMarket && trapPrice != null && trapPrice > 0) {
    scenarios.push(quote("trap", "Thin-liquidity authority trap", SNAPSHOT_TRAP_MINT, trapPrice, 1, trapMarket.citationIds));
  }
  return { mode: ctx.mode, scenarios };
}
