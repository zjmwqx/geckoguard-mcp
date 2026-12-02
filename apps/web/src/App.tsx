import { useEffect, useState } from "react";
import { Activity, ArrowUpRight, Cable, FileSearch, Radar, Shield, ShieldCheck, Waypoints, type LucideIcon } from "lucide-react";
import { get, type Health } from "./api";
import { Attribution, CitationDrawer, ModeBadge, type CitationSelection } from "./components";
import { Connect } from "./Connect";
import { DueDiligence } from "./DueDiligence";
import { Guardrail } from "./Guardrail";
import { Scout } from "./Scout";

const tabs = {
  "due-diligence": { label: "Due diligence", icon: FileSearch },
  guardrail: { label: "Swap guardrail", icon: ShieldCheck },
  scout: { label: "Pool scout", icon: Radar },
  mcp: { label: "Connect MCP", icon: Cable },
} satisfies Record<string, { label: string; icon: LucideIcon }>;

type Tab = keyof typeof tabs;
const navigation = Object.keys(tabs) as Tab[];

function currentTab(): Tab | undefined {
  const tab = window.location.hash.slice(1);
  return navigation.includes(tab as Tab) ? tab as Tab : undefined;
}

export function App() {
  const [active, setActive] = useState<Tab>(() => currentTab() ?? "due-diligence");
  const [visited, setVisited] = useState(() => new Set<Tab>([currentTab() ?? "due-diligence"]));
  const [health, setHealth] = useState<Health>();
  const [healthError, setHealthError] = useState(false);
  const [citation, setCitation] = useState<CitationSelection | null>(null);

  useEffect(() => {
    function navigate() {
      const tab = currentTab();
      if (!tab) return;
      setActive(tab);
      setVisited(previous => new Set([...previous, tab]));
    }
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    get<Health>("/api/health", controller.signal).then(setHealth).catch(() => {
      if (!controller.signal.aborted) setHealthError(true);
    });
    return () => controller.abort();
  }, []);

  const mcpOnline = health?.mcp.status === "online";

  return <div className="shell">
    <a className="skip-link" href="#main-content">Skip to console</a>
    <header className="topbar">
      <a className="brand" href="#due-diligence" aria-label="GeckoGuard MCP home">
        <span className="brand-mark"><Shield size={26} /><i /></span>
        <span>GeckoGuard <span className="brand-protocol">MCP</span></span>
      </a>
      <div className="topbar-status">
        <ModeBadge mode={health?.mode} />
        <a className={"endpoint " + (mcpOnline ? "endpoint-online" : "")} href="#mcp">
          <span className="status-dot" />
          <span>Remote MCP</span>
          <span className="endpoint-state">{mcpOnline ? "Online" : healthError ? "Unavailable" : "Connecting"}</span>
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
        <Attribution />
      </div>
    </header>
    <aside className="rail">
      <nav aria-label="Console tools">
        <div className="rail-label">Console</div>
        {navigation.map(tab => {
          const { label, icon: Icon } = tabs[tab];
          return <a key={tab} href={"#" + tab} className="nav-item" aria-current={tab === active ? "page" : undefined}>
            <Icon size={18} strokeWidth={1.8} />
            <span>{label}</span>
          </a>;
        })}
      </nav>
      <div className="rail-network"><Waypoints size={18} /><span><strong>Solana</strong><small>Mainnet network</small></span></div>
    </aside>
    <main className="main" id="main-content" tabIndex={-1}>
      <div className="workspace">
        {health?.mode === "SNAPSHOT" && <div className="snapshot-notice" role="status">
          <Activity size={15} />
          <span>Snapshot mode · Offline fixture data for testing and demos.</span>
        </div>}
        {healthError && <div className="error-box" role="alert">The GeckoGuard API is unreachable.</div>}
        {visited.has("due-diligence") && <div hidden={active !== "due-diligence"}><DueDiligence presets={health?.presets} onCitation={setCitation} /></div>}
        {visited.has("guardrail") && <div hidden={active !== "guardrail"}><Guardrail onCitation={setCitation} /></div>}
        {visited.has("scout") && <div hidden={active !== "scout"}><Scout onCitation={setCitation} /></div>}
        {visited.has("mcp") && <div hidden={active !== "mcp"}><Connect path={health?.mcp.path ?? "/mcp"} onCitation={setCitation} /></div>}
      </div>
    </main>
    <CitationDrawer selection={citation} onCitation={setCitation} onClose={() => setCitation(null)} />
  </div>;
}


