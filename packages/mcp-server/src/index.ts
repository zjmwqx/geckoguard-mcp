import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  ddInputSchema,
  rwaInputSchema,
  scoutInputSchema,
  swapInputSchema,
} from "@geckoguard/core";
import { createAgentServices } from "./services.js";
import type { AgentServices } from "./services.js";

export { createAgentServices } from "./services.js";
export type { AgentServices, ServiceOptions } from "./services.js";

export const MCP_SERVER_INFO = { name: "geckoguard-mcp", version: "1.0.0" };

async function toolResult(run: () => Promise<Record<string, unknown>>): Promise<CallToolResult> {
  try {
    const result = await run();
    return {
      structuredContent: result,
      content: [{ type: "text", text: JSON.stringify(result) }],
    };
  } catch {
    return {
      isError: true,
      content: [{ type: "text", text: "GeckoGuard could not complete this evaluation. Check the token input, data mode, and service availability." }],
    };
  }
}

export function createMcpServer(services: AgentServices = createAgentServices()): McpServer {
  const server = new McpServer(MCP_SERVER_INFO, {
    instructions: "Evaluate Solana tokens with market and onchain evidence. Preserve citation IDs when quoting figures. SNAPSHOT data is offline evidence. Verdicts are advisory and no transactions are executed.",
  });

  server.registerTool("geckoguard_check_swap", {
    title: "Check a proposed Solana swap",
    description: "Evaluate a quote for two SPL mints or supported tickers. Amounts use human token units. Returns a deterministic safety verdict with source citations.",
    inputSchema: swapInputSchema,
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, (input) => toolResult(async () => ({ ...await services.checkSwap(input) })));

  server.registerTool("geckoguard_token_dd", {
    title: "Run grounded token due diligence",
    description: "Collect Solana mint, holder, token market, pool and OHLCV evidence for a Solana mint or supported ticker. Returns a cited memo and tool trace.",
    inputSchema: ddInputSchema,
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, (input) => toolResult(async () => ({ ...await services.tokenDueDiligence(input) })));

  server.registerTool("geckoguard_scout_pools", {
    title: "Scout new or trending Solana pools",
    description: "Screen Solana pool candidates with a safety policy and append an audit record. Returns accepted and rejected pools, policy reasons, and source citations.",
    inputSchema: scoutInputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, (input) => toolResult(async () => ({ ...await services.scoutPools(input) })));

  server.registerTool("geckoguard_rwa_check", {
    title: "Check a Solana tokenized asset",
    description: "Verify issuer identity by mint and evaluate tokenized asset liquidity and underlying parity where an independent benchmark is available.",
    inputSchema: rwaInputSchema,
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, (input) => toolResult(async () => ({ ...await services.checkRwa(input) })));

  return server;
}
