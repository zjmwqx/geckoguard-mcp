import { fileURLToPath } from "node:url";

const cliPath = fileURLToPath(new URL("../../../bin/geckoguard-mcp.js", import.meta.url));

function renderJson(server: Record<string, unknown>): string {
  return JSON.stringify({ mcpServers: { geckoguard: server } }, null, 2);
}

export function makeMcpConfig(origin: string, hosted = false) {
  const url = new URL("/mcp", origin).href;
  const args = [hosted ? "/absolute/path/to/geckoguard/bin/geckoguard-mcp.js" : cliPath];
  const stdio = { command: "node", args };
  return {
    url,
    stdio: {
      claude: renderJson({ type: "stdio", ...stdio }),
      codex: [
        "[mcp_servers.geckoguard]",
        'command = "node"',
        `args = ${JSON.stringify(args)}`,
      ].join("\n"),
      cursor: renderJson(stdio),
    },
    remote: {
      claude: renderJson({ type: "http", url }),
      codex: ["[mcp_servers.geckoguard]", `url = ${JSON.stringify(url)}`].join("\n"),
      cursor: renderJson({ url }),
    },
  };
}
