# GeckoGuard MCP

GeckoGuard gives Solana trading agents a pre-swap safety verdict and a way to trace it to market and onchain evidence. It also runs token due diligence, scouts pools, and checks tokenized equity parity. The browser console, JSON API, and MCP tools run the same deterministic workflows.

- **Live Console** [https://geckoguard.sicbot.cn](https://geckoguard.sicbot.cn)
- **Live Remote MCP Endpoint** [https://geckoguard.sicbot.cn/mcp](https://geckoguard.sicbot.cn/mcp) (Streamable HTTP)

The live service runs in `LIVE_PRO` mode with the CoinGecko Analyst API and Solana RPC.

[Data powered by CoinGecko API](https://www.coingecko.com/en/api) · [CoinGecko × Superteam Long Tail Hackathon](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data)

## Run locally

Use Node.js 22.13 or newer with npm.

```bash
npm install
npm test
npm run build
npm start
```

Open [the console](http://localhost:4102). For frontend development, run `npm run dev:api` and `npm run dev:web` in separate terminals. Rerun the server build after editing backend TypeScript.

| Mode | Select it | Evidence |
| --- | --- | --- |
| `LIVE_PUBLIC` | Default when no Pro key is set | GeckoTerminal, public CoinGecko, and Solana RPC |
| `LIVE_PRO` | Set `COINGECKO_API_KEY` | CoinGecko Pro onchain and market API, plus Solana RPC |
| `SNAPSHOT` | Set `GECKOGUARD_DATA_MODE=SNAPSHOT` | Labeled fixtures for offline demos and tests |

Use `.env.example` for local configuration. Environment variables can also be supplied by the process manager. Live runs preserve their selected mode when providers are unavailable. Safety checks block when required live evidence is missing. Snapshot verdicts describe fixtures and must never be used to approve a live trade.

```powershell
$env:GECKOGUARD_DATA_MODE = 'SNAPSHOT'
npm.cmd start
```

## Demo walkthrough

1. Open **Due diligence** and run JUP. Watch the five tool steps and open a `[cg_…]` or `[rpc_…]` citation to see the endpoint, fetch time, JSON path, and raw evidence.
2. Open **Swap guardrail** and evaluate the adverse quote scenario. Review the verdict, the deviation in basis points, and the evidence behind the policy decision.
3. Open **Pool scout**, set minimum liquidity, minimum volume, and maximum price shock, then scan new or trending Solana pools. Compare the accepted and blocked pools and inspect their JSONL decision evidence.
4. Open **Connect MCP**, copy the remote HTTP configuration, and inspect the live tool list.

[2m45s hackathon demo script](docs/demo-script.md)

### Screenshots

Captured on the live console in `LIVE_PRO` mode.

![Live token due diligence with clickable market and Solana RPC citations](docs/screenshots/agent-console.png)

![Live pre-swap guardrail verdict with quote deviation in basis points](docs/screenshots/guardrail.png)

![Live Solana pool scout results with accepted and blocked pools](docs/screenshots/pool-scout.png)

## Architecture

```mermaid
flowchart LR
  Browser["React agent console"] --> API["Express API and NDJSON"]
  Remote["Remote MCP clients"] --> HTTP["Streamable HTTP /mcp"]
  Local["Local MCP clients"] --> STDIO["stdio CLI"]
  HTTP --> MCP["MCP SDK server"]
  STDIO --> MCP
  API --> Core["Grounded policy and workflows"]
  MCP --> Core
  Core --> CG["CoinGecko and GeckoTerminal"]
  Core --> RPC["Solana RPC"]
  Core --> Equity["Equity reference"]
  Core --> Audit["Pool scout JSONL"]
```

| Workspace | Responsibility |
| --- | --- |
| `packages/core` | Data modes, provenance, input validation, and deterministic workflows |
| `packages/mcp-server` | Four Zod-validated SDK tools and the stdio entry point |
| `apps/api` | Express routes, Streamable HTTP transport, and static production serving |
| `apps/web` | React console, citation drawer, and MCP inspector |
| `tests` | Policy, citation, provider, HTTP, and protocol verification |

## How CoinGecko API is used

GeckoGuard fetches token prices and metadata, top liquidity pools, pool OHLCV, and new or trending Solana pools. Pro calls use `https://pro-api.coingecko.com/api/v3` with the key in the `x-cg-pro-api-key` header. Public mode uses `https://api.geckoterminal.com/api/v2` and `https://api.coingecko.com/api/v3`. Each run collects its own citation map. Market records use `cg_*` IDs, and chain records use `rpc_*` IDs. Calculations carry their formula and input IDs. Policy, request, issuer and equity evidence have separate namespaces so their figures can be traced to the appropriate source.

Pool liquidity impact is a trade-size-to-pool-liquidity ratio. It approximates capacity. A routing or transaction simulator can supply execution estimates independently. Pool scout flags high volume relative to liquidity as a heuristic for further review. RWA parity compares the onchain token price against the Yahoo Finance regular-session USD equity reference adjusted by the registered issuer ratio. The tool checks reference age and reports when it uses the last available regular session.

## How Solana is used

`@solana/web3.js` queries parsed SPL mint accounts for decimals, exact base-unit supply, and mint and freeze authority. It reads the largest token accounts and aggregates balances by owner to estimate concentration against minted supply. The estimate covers the sampled accounts and may include program or custody accounts. For verified tokenized equities, an active authority qualifies for exemption only when the exact mint and the observed authority match registry entries. GeckoGuard returns policy decisions and evidence without wallet keys or transaction execution.

## HTTP API

| Method | Path | Inputs or behavior |
| --- | --- | --- |
| GET | `/api/health` | Service status, data mode, presets, and attribution |
| POST | `/api/agent/dd` | `{ "token": "JUP" }`. Send `Accept: application/x-ndjson` for step and result events. |
| POST | `/api/agent/check-swap` | `inputMint`, `outputMint`, `amountIn`, `quotedAmountOut`, and optional `policy`. Amounts use human token units. |
| POST | `/api/agent/scout` | Optional `feed`, `limit`, and `policy`. Appends a decision log to `GECKOGUARD_LOG_PATH`. |
| POST | `/api/agent/rwa-check` | `{ "token": "NVDAx" }` |
| GET | `/api/guardrail/scenarios` | Market-derived simulator quote inputs |
| GET | `/api/mcp/config` | Client-specific config snippets in a JSON envelope |
| POST | `/mcp` | Stateless MCP Streamable HTTP |

For an offline smoke call, start in snapshot mode and run the following.

```bash
curl http://localhost:4102/api/health
curl http://localhost:4102/api/agent/check-swap \
  -H 'Content-Type: application/json' \
  -d '{"inputMint":"SOL","outputMint":"JUP","amountIn":1,"quotedAmountOut":176.47058823529412}'
```

## MCP setup

The official MCP SDK serves `geckoguard_check_swap`, `geckoguard_token_dd`, `geckoguard_scout_pools`, and `geckoguard_rwa_check`. Use **Connect MCP** for stdio and HTTP snippets, or configure manually below.

**Claude Code** · Remote HTTP

```bash
# Hosted LIVE_PRO service
claude mcp add --transport http geckoguard https://geckoguard.sicbot.cn/mcp

# Local server
claude mcp add --transport http geckoguard-local http://localhost:4102/mcp
```

**Claude Code and Cursor** · stdio JSON

Use the JSON in Claude Code's `.mcp.json` or Cursor's `.cursor/mcp.json`. Substitute the absolute path to your built checkout. For Cursor remote HTTP, set the entry to `{"url":"https://geckoguard.sicbot.cn/mcp"}`. For a local HTTP server, use `http://localhost:4102/mcp`.

```json
{
  "mcpServers": {
    "geckoguard": {
      "command": "node",
      "args": ["/absolute/path/to/geckoguard/bin/geckoguard-mcp.js"]
    }
  }
}
```

**Codex CLI** · `~/.codex/config.toml`

```toml
[mcp_servers.geckoguard]
url = "https://geckoguard.sicbot.cn/mcp"
```

For a local HTTP server, set `url = "http://localhost:4102/mcp"`. For stdio, set `command = "node"` and `args = ["/absolute/path/to/geckoguard/bin/geckoguard-mcp.js"]` in the table in place of the URL.

## Deploy on banwa

On the VPS, build from your checkout and run Node under a service manager. Keep the audit log in a writable persistent directory. Set the externally visible HTTPS origin so the MCP transport can validate browser origins and the UI can generate remote configs.

```bash
npm ci
npm run build
HOST=127.0.0.1 PORT=4102 NODE_ENV=production \
  GECKOGUARD_PUBLIC_URL=https://guard.example.com \
  GECKOGUARD_LOG_PATH=/var/lib/geckoguard/audit-log.jsonl npm start
```

Route HTTPS to the local process with a reverse proxy. Preserve `Origin` and disable buffering for the DD stream. Apply access control and request quotas at the proxy before sharing a commercial endpoint. The Round 1 application provides one shared policy service and audit file. Tenant isolation, billing, and subscriber identity are deployment extensions.

