import { mkdtemp, readFile, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it } from "vitest";
import { createAgentServices, createMcpServer } from "@geckoguard/mcp-server";
import { expectCitationsResolve } from "./citations.js";

it("lists and calls all four real MCP tools through the SDK protocol", async () => {
  const directory = await mkdtemp(join(tmpdir(), "geckoguard-mcp-"));
  const logPath = join(directory, "test-audit.jsonl");
  const server = createMcpServer(createAgentServices({ data: { mode: "SNAPSHOT" }, logPath }));
  const client = new Client({ name: "geckoguard-protocol-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  const inputs = {
    geckoguard_check_swap: { inputMint: "SOL", outputMint: "JUP", amountIn: 1, quotedAmountOut: 150 / 0.85 },
    geckoguard_token_dd: { token: "JUP" },
    geckoguard_scout_pools: { feed: "new" },
    geckoguard_rwa_check: { token: "NVDAx" },
  };
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name).sort()).toEqual(Object.keys(inputs).sort());
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema.additionalProperties).toBe(false);
      const result = await client.callTool({ name: tool.name, arguments: inputs[tool.name as keyof typeof inputs] });
      expect(result.isError, JSON.stringify(result)).not.toBe(true);
      const structured = result.structuredContent as { mode: string; citations: Parameters<typeof expectCitationsResolve>[1] };
      expect(structured.mode).toBe("SNAPSHOT");
      expect(Object.keys(structured.citations).length).toBeGreaterThan(0);
      expectCitationsResolve(structured, structured.citations);
    }
    const invalid = await client.callTool({ name: "geckoguard_token_dd", arguments: { token: "JUP", surprise: true } });
    expect(invalid.isError).toBe(true);
    const audit = await readFile(logPath, "utf8");
    expect(audit.trim().split("\n").map((line) => JSON.parse(line))).not.toHaveLength(0);
  } finally {
    await client.close();
    await server.close();
    await unlink(logPath).catch(() => undefined);
    await rmdir(directory);
  }
});
