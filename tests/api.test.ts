import { mkdtemp, readFile, rmdir, unlink } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../apps/api/src/app.js";
import { expectCitationsResolve } from "./citations.js";

const makeApp = () => createApp({ data: { mode: "SNAPSHOT" }, publicUrl: "https://guard.example", webRoot: false });
const swap = { inputMint: "SOL", outputMint: "JUP", amountIn: 1, quotedAmountOut: 150 / 0.85 };

describe("Express integration", () => {
  it("reports mode, attribution, presets and both transport configs", async () => {
    const app = makeApp();
    const health = await request(app).get("/api/health").expect(200);
    expect(health.body).toMatchObject({
      status: "ok", mode: "SNAPSHOT", mcp: { path: "/mcp" },
      attribution: { text: "Data powered by CoinGecko API", url: "https://www.coingecko.com/en/api" },
    });
    expect(health.body.presets.map(({ symbol }: { symbol: string }) => symbol)).toContain("SOL");
    const config = await request(app).get("/api/mcp/config").expect(200);
    expect(config.body.url).toBe("https://guard.example/mcp");
    expect(JSON.parse(config.body.remote.claude).mcpServers.geckoguard.type).toBe("http");
    expect(JSON.parse(config.body.stdio.cursor).mcpServers.geckoguard.command).toBe("node");
    expect(config.body.remote.codex).toContain("[mcp_servers.geckoguard]");
  });

  it("evaluates swaps, serves scenarios and strictly validates input", async () => {
    const app = makeApp();
    const result = await request(app).post("/api/agent/check-swap").send(swap).expect(200);
    expect(result.body.verdict).toBe("ALLOW");
    expectCitationsResolve(result.body, result.body.citations);
    const scenarios = await request(app).get("/api/guardrail/scenarios").expect(200);
    expect(scenarios.body.scenarios.map(({ id }: { id: string }) => id)).toEqual(["normal", "bad-quote", "trap"]);
    await request(app).post("/api/agent/check-swap").send({ ...swap, amountIn: 0 }).expect(400);
    await request(app).post("/api/agent/check-swap").send({ ...swap, extra: true }).expect(400);
    await request(app).post("/api/agent/dd").set("Content-Type", "application/json").send("{").expect(400);
  });

  it("streams ordered DD events and supports regular DD and RWA JSON", async () => {
    const app = makeApp();
    const stream = await request(app).post("/api/agent/dd").set("Accept", "application/x-ndjson")
      .send({ token: "JUP" }).expect(200).expect("Content-Type", /application\/x-ndjson/);
    const events = stream.text.trim().split("\n").map((line) => JSON.parse(line));
    expect(events[0]).toMatchObject({ type: "step", step: { step: "fetch_onchain_mint", status: "running" } });
    expect(events.at(-1)).toMatchObject({ type: "result", result: { mode: "SNAPSHOT" } });
    const json = await request(app).post("/api/agent/dd").send({ token: "JUP" }).expect(200);
    expect(json.body.memo).toBeDefined();
    const rwa = await request(app).post("/api/agent/rwa-check").send({ token: "NVDAx" }).expect(200);
    expectCitationsResolve(rwa.body, rwa.body.citations);
  });

  it("scouts pools and writes parseable decision audit lines", async () => {
    const directory = await mkdtemp(join(tmpdir(), "geckoguard-api-"));
    const logPath = join(directory, "test-audit.jsonl");
    try {
      const app = createApp({ data: { mode: "SNAPSHOT" }, logPath, webRoot: false });
      const response = await request(app).post("/api/agent/scout").send({ feed: "new" }).expect(200);
      expect(response.body.accepted.length).toBeGreaterThan(0);
      expect(response.body.rejected.length).toBeGreaterThan(0);
      const rejected = response.body.rejected.flatMap(({ rejectionCodes }: { rejectionCodes: string[] }) => rejectionCodes);
      expect(rejected).toContain("THIN_LIQUIDITY");
      expect(rejected).toContain("UNVERIFIED_MINT_AUTHORITY");
      const lines = (await readFile(logPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
      expect(lines).toHaveLength(response.body.auditLog.length);
    } finally {
      await unlink(logPath).catch(() => undefined);
      await rmdir(directory);
    }
  });

  it("accepts SDK Streamable HTTP traffic and rejects a foreign browser origin", async () => {
    const app = makeApp();
    await request(app).post("/mcp").set("Origin", "https://foreign.example")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" }).expect(403);
    await request(app).get("/mcp").expect(405);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind.");
    const client = new Client({ name: "geckoguard-http-test", version: "1.0.0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${address.port}/mcp`)));
      const tools = await client.listTools();
      expect(tools.tools).toHaveLength(4);
      const result = await client.callTool({ name: "geckoguard_check_swap", arguments: swap });
      expect(result.structuredContent).toMatchObject({ verdict: "ALLOW", mode: "SNAPSHOT" });
    } finally {
      await client.close();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
});
