# GeckoGuard MCP hackathon demo

**Runtime 2m45s.** Record at [geckoguard.sicbot.cn](https://geckoguard.sicbot.cn) with `LIVE_PRO` and **Remote MCP Online** visible. Rehearse each live call before recording. Read the values returned on the recording day and trim idle network waits to the timecodes.

## 0:00–0:12 · Hook

**Screen** Open the live console. Hold on the `LIVE_PRO` badge and CoinGecko attribution.

**Say** “Would you let your Solana agent sign this swap? GeckoGuard gives it a policy verdict before it signs and lets you inspect the evidence behind that verdict.”

## 0:12–0:50 · Due diligence and citation provenance

**Screen** Click the **JUP** preset in **Due diligence**. Show the execution trace, then open a price or pool-liquidity `[cg_*]` citation in the grounded memo. Pause on **Citation provenance** and the raw JSON excerpt. Close the drawer and open an `[rpc_*]` mint citation.

**Say** “Let’s look up Jupiter. The trace shows GeckoGuard pulling market data from the CoinGecko Analyst API and checking mint controls on Solana. Here’s the market figure in the memo. One click opens its source endpoint, fetch time, JSON path, and the raw value. Now I’ll open a Solana RPC citation to check the mint record. The evidence stays attached to the finding your agent reads.”

## 0:50–1:27 · Pre-swap guardrail BLOCK

**Screen** Open **Swap guardrail** and click **8% bad slippage quote**. Hold on `BLOCK`, **Quote deviation**, and the **Quote deviation** policy trigger. Open the deviation calculation citation if time permits.

**Say** “Now suppose the agent offers one SOL for JUP. This simulator takes the live market reference and gives the agent an offer about eight percent short. GeckoGuard returns BLOCK. The quote is off by [read the shown value] basis points against a default limit of three hundred. We can see the rule that fired and trace the calculation back to the prices. The agent gets that decision before it submits a transaction.”

## 1:27–2:05 · Autonomous pool scout

**Screen** Open **Pool scout**. Select **Trending Solana pools**, set at least **$50,000** liquidity and **$25,000** in 24-hour volume, and cap price shock at **35%**. Click **Run scout**. Show the accepted and blocked columns, point at one actual block reason, then scroll to the **Decision audit log**.

**Say** “The same idea works for discovery. I’ll scan trending Solana pools for liquidity, daily volume, and price shock. Every pool goes through those rules. Here’s one that made the cut, and here’s one GeckoGuard blocked. [Read its main reason.] Each decision goes into a timestamped audit log with the evidence an agent can use to explain what it kept or skipped.”

## 2:05–2:37 · Connect Remote MCP

**Screen** Open **Connect MCP**. Show **Remote HTTP** and the live endpoint, then click **List tools**. Select `geckoguard_token_dd`, enter `{"token":"JUP"}`, and click **Call tool**. Hold on the returned citations and tool response.

**Say** “To plug this into an agent, copy the Streamable HTTP endpoint into your MCP client. The inspector is calling that same endpoint. It discovers four tools. I’ll call token due diligence with JUP, and there’s the structured response with its citations. Your agent can run the same checks you just saw in the console.”

## 2:37–2:45 · Close

**Screen** End with the console and MCP URLs on screen. [Live console](https://geckoguard.sicbot.cn) · [Remote MCP](https://geckoguard.sicbot.cn/mcp)

**Say** “Investigate the token, check the quote, and keep the evidence. Try GeckoGuard at geckoguard.sicbot.cn.”
