# P02 SPEC — GeckoGuard MCP（Long Tail Hackathon：AI Agents 赛道 + 商业化种子）

- **目标赛事**：CoinGecko × Superteam Long Tail Hackathon — [AI Agents](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data)
- **奖池**：1st **\$3,000 USDC** / 2nd **\$2,000 USDC** / 3rd **\$1,250 USDC**（+ 1 年 CoinGecko Lite API 套餐）
- **截止时间**：2026-12-15 23:59 UTC（开奖：2026-12-22）
- **核心评委标准**：`Does it act reliably on its own, and are its answers grounded in data?`（能否可靠自主运行、每个数字是否 100% 溯源到真实 CoinGecko 数据、非官方 24/7 market-agent 换皮）。
- **长期复利价值**：赛后直接部署在 `banwa` VPS 作为 **Hosted Remote MCP 安全风控网关**，向 AI 交易 Agent 开发者按月/按次收费（支柱 4 种子产品）。

---

## 一、产品定位（完全独立于 P01，切入 Agent 交易安全与可溯源尽调刚需）

**GeckoGuard MCP** 是一套面向 Solana 自主交易 Agent 与研究员的**可溯源尽调与交易前风控护栏系统**，包含两大核心形态：

1. **Dual-Transport MCP Server（`packages/mcp-server`，同时支持本地 `stdio` 与远程 Streamable HTTP）**
   直接给 Claude Code / Codex / Cursor / Solana Agent Kit 提供 4 个确定性、带完整数据引用溯源的 MCP 工具：
   - `geckoguard_check_swap`：输入 `inputMint`、`outputMint`、`amountIn`、`quotedAmountOut`（如来自 Jupiter/DEX 的模拟报价）与风控策略阈值 → 调 CoinGecko 链上价格、顶级流动性池深度与安全属性 → 计算报价偏离 bps、流动性冲击比、安全硬红线（Mint/Freeze Authority、Top-10 持仓集中度）→ 返回机器可读的 **`ALLOW` / `WARN` / `BLOCK`** 裁决 + 触发规则列表 + 完整 CoinGecko 调用引用。
   - `geckoguard_token_dd`：输入任意 Solana Token Mint 或 Symbol → 自动编排多步工具调用（Token Info + Security Flags + Top Pools + Top Holders + OHLCV 波动率 + 分类对比）→ 生成结构化**可溯源尽调备忘录（Grounded Due-Diligence Memo）**，**文中每一个数值都绑定 `[cg_call_N]` 引用 ID**，零幻觉编造。
   - `geckoguard_scout_pools`：自主扫描 Solana 新池/异动池（通过 CoinGecko Megafilter / GeckoTerminal 新池端点）→ 按用户自定义策略自动剔除高危盘（流动性不足、Mint 未弃权、极短池龄、异常单边抛压）→ 输出可直接推送至 Webhook/Console 的结构化自主巡检简报与策略审计日志（JSONL）。
   - `geckoguard_rwa_check`：针对 Solana 代币化股票/大宗/美债（xStocks/Ondo 等）校验链上流动性、脱锚风险与发行方特例规则（避免误杀发行方合规 Mint/Freeze 权限）。
2. **Interactive Grounded Agent Console（`apps/web` + `apps/api`）**
   - 提供暗色专业控制台 UI，评委无需先配本地 MCP 即可在浏览器直接体验：
     - **Token Due-Diligence Agent**：输入任意 Solana Mint 一键执行多步自主尽调，实时展示 Agent 思考/工具调用轨迹，点击报告里的任意数字展开 **Provenance Citation Drawer（数据源抽屉）** 查看对应的 CoinGecko Endpoint、时间戳与原始字段；
     - **Pre-Swap Guardrail Simulator**：模拟交易 Agent 发起 Swap 报价（支持正常报价与恶意滑点/蜜罐代币一键对比），直观展示 `ALLOW` / `WARN` / `BLOCK` 拦截决策与 Solana 钱包/交易模拟校验；
     - **Autonomous Pool Scout Runner**：一键运行一轮自主新池巡检，查看被拒绝池子的拦截原因与通过池子的风险评分，并支持复制 Claude/Codex/Cursor 一键接入的 MCP 配置片段。
   - 无需强制填写第三方 LLM Key 也能 100% 稳定运行确定性 Grounded Agent 引擎；同时可选接入用户自填的 OpenAI/Anthropic/Gemini Key 进行自然语言追问（严格限制仅引用已采集的工具结果）。

---

## 二、技术架构与硬性要求

- **技术栈**：TypeScript Monorepo（`packages/core` 数据客户端 + 风控裁决 + 溯源引擎、`packages/mcp-server` 正式 `@modelcontextprotocol/sdk` MCP 服务、`apps/api` Express API + Streamable HTTP MCP 挂载、`apps/web` React + Vite + Tailwind 控制台）+ Vitest 完整测试覆盖。
- **数据模式与安全**：
  - 支持 `LIVE_PRO`（`COINGECKO_API_KEY` → `pro-api.coingecko.com/api/v3`）、`LIVE_PUBLIC`（`api.geckoterminal.com/api/v2` + `api.coingecko.com/api/v3` 实时公开链上数据，无 Key 立即可跑真实 Solana 数据）、`SNAPSHOT`（单测/离线验证专用，明确标记不伪装实时）。
  - 严格遵守 CoinGecko Attribution 规范；严禁硬编码或提交任何 API Key。
- **Solana 集成**：
  - 使用 `@solana/web3.js` 实时校验 Token Mint 链上账户信息（Mint Authority、Freeze Authority、Decimals、Supply），与 CoinGecko 市场/流动性数据交叉验证，实现真正的“链上 RPC + CoinGecko 市场双源核验”。

---

## 三、交付与验收清单

- [ ] `packages/core` + `packages/mcp-server` + `apps/api` + `apps/web` 全量构建与 Vitest 单元测试 100% 通过
- [ ] MCP Server 通过真实 MCP Client 协议联调测试（`tools/list`、`tools/call` 全工具验证）
- [ ] 密钥零泄露检查 + `.env.example` + 完整 `README.md`（含 MCP 配置示例、`How CoinGecko API is used`、`How Solana is used`、截图）
- [ ] 部署至 `banwa` 公网运行（Web Console + Remote HTTP MCP Endpoint）
- [ ] 公开 GitHub 仓库（`zjmwqx/geckoguard-mcp`）+ ≤ 3 分钟演示视频 + Superteam Earn 正式提交
