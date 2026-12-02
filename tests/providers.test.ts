import { PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import { createDataContext, JUP_MINT, SOL_MINT } from "@geckoguard/core";

describe("CoinGecko and Solana adapters", () => {
  it("uses the Pro onchain endpoint and keeps the auth header out of provenance", async () => {
    const placeholder = "test-only-placeholder";
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({
      data: { attributes: { address: JUP_MINT, symbol: "JUP", price_usd: "0.85" } },
    }));
    const ctx = createDataContext({ mode: "LIVE_PRO", apiKey: placeholder, fetch: fetcher });
    const market = await ctx.coinGecko.fetchTokenMarket("JUP");
    const record = ctx.evidence.map()[market.citationIds[0]!]!;
    expect(market.value.priceUsd).toBe(0.85);
    expect(fetcher.mock.calls[0]![0]).toBe(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${JUP_MINT}`);
    expect(new Headers(fetcher.mock.calls[0]![1]?.headers).get("x-cg-pro-api-key")).toBe(placeholder);
    expect(record).toMatchObject({
      id: "cg_1", mode: "LIVE_PRO", jsonPath: "$.data.attributes", rawExcerpt: { price_usd: "0.85" },
    });
    expect(JSON.stringify(record)).not.toContain(placeholder);
  });

  it("uses both public market hosts and never sends a Pro header", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => String(input).startsWith("https://api.geckoterminal.com/")
      ? new Response(null, { status: 429 })
      : Response.json({ solana: { usd: 150 } }));
    const ctx = createDataContext({ mode: "LIVE_PUBLIC", apiKey: "ignored", fetch: fetcher });
    const market = await ctx.coinGecko.fetchTokenMarket("SOL");
    expect(market.value.priceUsd).toBe(150);
    expect(fetcher.mock.calls.map(([input]) => new URL(String(input)).hostname)).toEqual([
      "api.geckoterminal.com", "api.coingecko.com",
    ]);
    expect(fetcher.mock.calls.every(([, init]) => !new Headers(init?.headers).has("x-cg-pro-api-key"))).toBe(true);
    expect(ctx.evidence.map()).toHaveProperty("cg_2");
  });

  it("records live failure without fetching snapshot data", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 429 }));
    const ctx = createDataContext({ mode: "LIVE_PUBLIC", fetch: fetcher });
    await expect(ctx.coinGecko.fetchTokenMarket("JUP")).rejects.toThrow();
    const records = Object.values(ctx.evidence.map());
    expect(records.length).toBeGreaterThan(0);
    expect(records.every(({ endpoint, mode }) => endpoint.startsWith("https://") && mode === "LIVE_PUBLIC")).toBe(true);
  });

  it("decodes an SPL mint through web3.js and redacts the private RPC endpoint path", async () => {
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
      const request = JSON.parse(String(init?.body));
      expect(request.method).toBe("getAccountInfo");
      expect(request.params[0]).toBe(SOL_MINT);
      expect(request.params[1].encoding).toBe("jsonParsed");
      return Response.json({
        jsonrpc: "2.0", id: request.id,
        result: {
          context: { slot: 100 },
          value: {
            executable: false, lamports: 1, owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", rentEpoch: 0,
            data: {
              program: "spl-token", space: 82,
              parsed: { type: "mint", info: { decimals: 9, supply: "9007199254740993", mintAuthority: null, freezeAuthority: null, isInitialized: true } },
            },
          },
        },
      });
    });
    const ctx = createDataContext({ mode: "LIVE_PUBLIC", rpcUrl: "https://rpc.example/private-endpoint?key=fixture", fetch: fetcher });
    const mint = await ctx.solana.fetchMint("SOL");
    expect(mint.value).toMatchObject({ decimals: 9, supply: "9007199254740993", mintAuthority: null, freezeAuthority: null });
    expect(mint.citationIds).toContain("rpc_1");
    expect(ctx.evidence.map().rpc_1?.endpoint).toMatch(/^https:\/\/rpc\.example\b/);
    expect(JSON.stringify(ctx.evidence.map())).not.toMatch(/private-endpoint|key=fixture/);
  });
});

it("aggregates multiple sampled token accounts from the same verified holder", async () => {
  const accounts = Array.from({ length: 11 }, (_, index) => {
    const bytes = Buffer.alloc(32);
    bytes.writeUInt32BE(index + 1);
    return new PublicKey(bytes).toBase58();
  });
  const program = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const tokenAmount = { amount: "50", decimals: 0, uiAmount: 50, uiAmountString: "50" };
  const parsedAccount = (type: string, info: object) => ({
    executable: false, lamports: 1, owner: program, rentEpoch: 0,
    data: { program: "spl-token", space: 165, parsed: { type, info } },
  });
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    let value: unknown;
    if (request.method === "getAccountInfo") {
      value = parsedAccount("mint", { decimals: 0, supply: "1000", mintAuthority: null, freezeAuthority: null, isInitialized: true });
    } else if (request.method === "getTokenLargestAccounts") {
      value = accounts.map((address) => ({ address, ...tokenAmount }));
    } else {
      expect(request.method).toBe("getMultipleAccounts");
      expect(request.params[0]).toEqual(accounts);
      expect(request.params[1].minContextSlot).toBe(100);
      value = accounts.map(() => parsedAccount("account", { mint: JUP_MINT, owner: SOL_MINT, tokenAmount }));
    }
    return Response.json({ jsonrpc: "2.0", id: request.id, result: { context: { slot: 100 }, value } });
  });
  const ctx = createDataContext({ mode: "LIVE_PUBLIC", fetch: fetcher });
  const holder = await ctx.solana.fetchHolderConcentration("JUP");
  expect(holder.value).toMatchObject({ top10Pct: 55, sampleSize: 11 });
  expect(fetcher).toHaveBeenCalledTimes(3);
  const records = ctx.evidence.map();
  expect(holder.citationIds.some((id) => records[id]?.source === "GeckoGuard Calculation")).toBe(true);
});
