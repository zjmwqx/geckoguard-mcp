import { useEffect, useRef, useState, type FormEvent } from "react";
import { Braces, Cable, Cloud, PlugZap, Terminal } from "lucide-react";
import { errorMessage, get, mcpRequest, type Citations, type ClientName, type McpConfig, type McpTool, type McpToolResult, type TransportName } from "./api";
import { ActionButton, CitationTags, CopyButton, EmptyState, ErrorBox, JsonPanel, PageHeading, PanelHeader, type OnCitation } from "./components";

const clients = { claude: "Claude Code", codex: "Codex CLI", cursor: "Cursor" } as const;
const examples: Record<string, object> = {
  geckoguard_token_dd: { token: "SOL" },
  geckoguard_check_swap: { inputMint: "SOL", outputMint: "USDC", amountIn: 1, quotedAmountOut: 100 },
  geckoguard_scout_pools: { feed: "trending" },
  geckoguard_rwa_check: { token: "NVDAx" },
};

export function Connect({ path, onCitation }: { path: string; onCitation: OnCitation }) {
  const [client, setClient] = useState<ClientName>("claude");
  const [transport, setTransport] = useState<TransportName>("remote");
  const [config, setConfig] = useState<McpConfig>();
  const [configError, setConfigError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    get<McpConfig>("/api/mcp/config", controller.signal).then(setConfig).catch(error => {
      if (!controller.signal.aborted) setConfigError(errorMessage(error));
    });
    return () => controller.abort();
  }, []);

  const endpoint = config?.url ?? new URL(path, window.location.origin).href;

  return <div className="view-stack">
    <PageHeading title="Connect MCP" description="Connect your agent over remote HTTP or use the local stdio server." icon={Cable} />
    <section className="panel">
      <PanelHeader title="Connection config" icon={<PlugZap size={18} />} />
      <div className="panel-content">
        <div className="endpoint-box"><Cloud size={20} /><div><strong>Streamable HTTP endpoint</strong><code>{endpoint}</code></div><CopyButton value={endpoint} label="Copy URL" /></div>
        <div className="config-selectors">
          <div className="button-group" role="group" aria-label="MCP client">
            {(Object.keys(clients) as ClientName[]).map(key => <button type="button" key={key} aria-pressed={key === client} onClick={() => setClient(key)}>{clients[key]}</button>)}
          </div>
          <div className="button-group" role="group" aria-label="MCP transport">
            <button type="button" aria-pressed={transport === "remote"} onClick={() => setTransport("remote")}>Remote HTTP</button>
            <button type="button" aria-pressed={transport === "stdio"} onClick={() => setTransport("stdio")}>Local stdio</button>
          </div>
        </div>
        {configError && <ErrorBox>{configError}</ErrorBox>}
        {config ? <JsonPanel key={transport + client} title={clients[client] + " config"} snippet={config[transport][client]} /> : !configError && <p className="muted-note">Loading client configurations…</p>}
      </div>
    </section>
    <Inspector path={path} onCitation={onCitation} />
  </div>;
}

function Inspector({ path, onCitation }: { path: string; onCitation: OnCitation }) {
  const [tools, setTools] = useState<McpTool[]>();
  const [selected, setSelected] = useState("");
  const [input, setInput] = useState("{}");
  const [result, setResult] = useState<McpToolResult>();
  const [busy, setBusy] = useState<"list" | "call" | null>(null);
  const [error, setError] = useState("");
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);

  function select(name: string) {
    setSelected(name);
    setResult(undefined);
    setInput(JSON.stringify(examples[name] ?? {}, null, 2));
  }

  async function listTools() {
    setBusy("list");
    setError("");
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await mcpRequest<{ tools: McpTool[] }>(path, "tools/list", undefined, controller.signal);
      setTools(response.tools);
      select(response.tools[0]?.name ?? "");
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  async function callTool(event: FormEvent) {
    event.preventDefault();
    let args: unknown;
    try {
      args = JSON.parse(input);
      if (!args || Array.isArray(args) || typeof args !== "object") throw new Error("Invalid arguments");
    } catch {
      setError("Enter the tool arguments as a JSON object.");
      return;
    }
    setError("");
    setBusy("call");
    setResult(undefined);
    const controller = new AbortController();
    request.current = controller;
    try {
      setResult(await mcpRequest<McpToolResult>(path, "tools/call", { name: selected, arguments: args }, controller.signal));
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  const tool = tools?.find(item => item.name === selected);
  const output = result?.structuredContent ?? result?.content;
  const citations = result?.structuredContent && typeof result.structuredContent === "object" && "citations" in result.structuredContent
    ? result.structuredContent.citations as Citations
    : undefined;

  return <section className="panel">
    <PanelHeader title="MCP tool inspector" icon={<Terminal size={18} />} aside={<ActionButton busy={busy === "list"} disabled={busy === "call"} onClick={() => void listTools()}>
      {busy === "list" ? "Listing tools" : <><Braces size={16} /> List tools</>}
    </ActionButton>} />
    <div className="panel-content inspector-content">
      {error && <ErrorBox>{error}</ErrorBox>}
      {!tools && <EmptyState title="Inspect the remote server" description="List the advertised MCP tools, then call a tool with JSON arguments." />}
      {tools && <div className="inspector-grid">
        <nav className="tool-list" aria-label="Remote tools">
          {tools.map(item => <button key={item.name} type="button" className={item.name === selected ? "tool-selected" : ""} aria-pressed={item.name === selected} disabled={busy !== null} onClick={() => select(item.name)}>{item.name}</button>)}
          {!tools.length && <p className="muted-note">The server did not advertise any tools.</p>}
        </nav>
        {tool && <form onSubmit={callTool} className="tool-form">
          {tool.description && <p>{tool.description}</p>}
          <details><summary>Input schema</summary><JsonPanel title="JSON schema" value={tool.inputSchema} /></details>
          <label className="field"><span>Tool arguments</span><textarea rows={6} spellCheck={false} value={input} onChange={event => setInput(event.target.value)} /></label>
          <div className="form-actions"><ActionButton type="submit" busy={busy === "call"} disabled={busy === "list"}>{busy === "call" ? "Calling tool" : "Call tool"}</ActionButton></div>
        </form>}
      </div>}
      {result && <>
        {result.isError && <ErrorBox>The server returned an MCP tool error.</ErrorBox>}
        {citations && <div className="inspector-citations"><CitationTags ids={Object.keys(citations)} citations={citations} onCitation={onCitation} /></div>}
        <JsonPanel title="Tool response" value={output} />
      </>}
    </div>
  </section>;
}

