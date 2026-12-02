import type { CitationRecord, DataMode, DueDiligenceStepEvent, PoolScoutResult, SwapGuardrailResult, TokenDueDiligenceResult, SwapInput } from "../../../packages/core/src/index.js";

export type { CitationRecord, DataMode, PoolDecision, SwapInput } from "../../../packages/core/src/index.js";
export type Step = DueDiligenceStepEvent;
export type ScoutResult = PoolScoutResult;
export type SwapResult = SwapGuardrailResult;
export type DueDiligenceResult = TokenDueDiligenceResult;

export type Citations = Record<string, CitationRecord>;
export type Grounding = Record<string, string[]>;

export interface Health {
  status: string;
  mode: DataMode;
  presets?: ReadonlyArray<string | { symbol?: string; mint: string }>;
  mcp: { status: string; path: string };
  attribution: { text: string; url: string };
}

export const STEPS = [
  ["fetch_onchain_mint", "Verify onchain mint", "Solana RPC"],
  ["fetch_token_market", "Resolve token market", "CoinGecko"],
  ["fetch_top_pools", "Inspect top liquidity pools", "CoinGecko"],
  ["fetch_ohlcv_volatility", "Calculate recent price shock", "CoinGecko OHLCV"],
  ["synthesize_grounded_memo", "Synthesize grounded memo", "Policy engine"],
] as const;

export type StepId = typeof STEPS[number][0];

export interface Scenario {
  id: "normal" | "bad-quote" | "trap";
  label: string;
  input: SwapInput;
  citations: Citations;
  grounding: Grounding;
}

export type ClientName = "claude" | "codex" | "cursor";
export type TransportName = "remote" | "stdio";

export interface McpConfig {
  url: string;
  stdio: Record<ClientName, string>;
  remote: Record<ClientName, string>;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema: unknown;
}

export interface McpToolResult {
  isError?: boolean;
  content?: { type: string; text?: string }[];
  structuredContent?: unknown;
}

export async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: unknown; message?: unknown } | null;
    const reason = body?.message ?? body?.error;
    throw new Error(typeof reason === "string" ? reason : "Request failed (HTTP " + response.status + ").");
  }

  return response.json() as Promise<T>;
}

export function get<T>(path: string, signal?: AbortSignal) {
  return fetch(path, { signal }).then(readJson<T>);
}

export function post<T>(path: string, body: unknown, signal?: AbortSignal) {
  return fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).then(readJson<T>);
}

type DueDiligenceEvent =
  | { type: "step"; step: Step }
  | { type: "result"; result: DueDiligenceResult }
  | { type: "error"; error: string };

export async function streamDueDiligence(token: string, onStep: (step: Step) => void, signal: AbortSignal) {
  const response = await fetch("/api/agent/dd", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify({ token }),
    signal,
  });
  if (!response.ok) return readJson<DueDiligenceResult>(response);
  if (!response.body) throw new Error("The due-diligence stream is unavailable.");

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  let result: DueDiligenceResult | undefined;

  function receive(line: string) {
    if (!line.trim()) return;
    const event = JSON.parse(line) as DueDiligenceEvent;
    if (event.type === "error") throw new Error(event.error);
    if (event.type === "step") onStep(event.step);
    if (event.type === "result") result = event.result;
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (pending + value).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) receive(line);
    }
    receive(pending);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  if (!result) throw new Error("The run ended before the memo arrived.");
  return result;
}

export async function mcpRequest<T>(path: string, method: string, params?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID?.() ?? String(Date.now()), method, params }),
    signal,
  });
  const envelope = await readJson<{ result?: T; error?: { message?: string } }>(response);
  if (envelope.error) throw new Error(envelope.error.message ?? "MCP returned an error.");
  if (envelope.result === undefined) throw new Error("MCP returned an empty result.");
  return envelope.result;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request failed.";
}

