import { useEffect, useRef, useState, type FormEvent } from "react";
import { FileText, ListFilter, Radar, ShieldAlert, ShieldCheck } from "lucide-react";
import { errorMessage, post, type PoolDecision, type ScoutResult } from "./api";
import { ActionButton, CitationTags, CitedText, EmptyState, ErrorBox, JsonPanel, ModeBadge, PageHeading, PanelHeader, formatNumber, formatUsd, type OnCitation } from "./components";

const rules = [
  { key: "minLiquidityUsd", label: "Minimum liquidity", min: 0, max: 250000, step: 5000, format: formatUsd },
  { key: "minVolume24hUsd", label: "Minimum 24h volume", min: 0, max: 250000, step: 5000, format: formatUsd },
  { key: "maxPriceShockPct", label: "Maximum price shock", min: 1, max: 100, step: 1, format: (number: number) => formatNumber(number) + "%" },
] as const;

const defaults = { minLiquidityUsd: 50000, minVolume24hUsd: 25000, maxPriceShockPct: 35 };

export function Scout({ onCitation }: { onCitation: OnCitation }) {
  const [policy, setPolicy] = useState(defaults);
  const [feed, setFeed] = useState<"new" | "trending">("new");
  const [result, setResult] = useState<ScoutResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);

  async function run(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setResult(undefined);
    const controller = new AbortController();
    request.current = controller;
    try {
      setResult(await post<ScoutResult>("/api/agent/scout", { feed, policy }, controller.signal));
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div className="view-stack">
    <PageHeading title="Autonomous pool scout" description="Screen new or trending Solana pools against a safety policy and review each logged decision." icon={Radar} />
    <section className="panel">
      <PanelHeader title="Screening policy" icon={<ListFilter size={18} />} />
      <form onSubmit={run} className="panel-content scout-form">
        <label className="field feed-field"><span>Pool feed</span>
          <select value={feed} onChange={event => setFeed(event.target.value as "new" | "trending")}>
            <option value="new">New Solana pools</option><option value="trending">Trending Solana pools</option>
          </select>
        </label>
        <div className="sliders">
          {rules.map(rule => <label className="slider-control" key={rule.key}>
            <span>{rule.label}<output>{rule.format(policy[rule.key])}</output></span>
            <input type="range" min={rule.min} max={rule.max} step={rule.step} value={policy[rule.key]} aria-valuetext={rule.format(policy[rule.key])} onChange={event => {
              setPolicy(previous => ({ ...previous, [rule.key]: Number(event.target.value) }));
            }} />
          </label>)}
        </div>
        <div className="form-actions"><ActionButton type="submit" busy={busy}>{busy ? "Screening pools" : <><Radar size={17} /> Run scout</>}</ActionButton></div>
      </form>
    </section>
    {error && <ErrorBox>{error}</ErrorBox>}
    {result ? <ScoutBrief result={result} onCitation={onCitation} /> : <section className="panel" aria-busy={busy}><EmptyState title={busy ? "Screening the pool feed" : "No scout run yet"} description={busy ? "Applying your policy and recording pool decisions." : "Run the scout to see which pools pass and why others are blocked."} /></section>}
  </div>;
}

function ScoutBrief({ result, onCitation }: { result: ScoutResult; onCitation: OnCitation }) {
  return <>
    <section className="panel">
      <PanelHeader title="Scout brief" icon={<Radar size={18} />} aside={<ModeBadge mode={result.mode} />} />
      <p className="scout-summary"><CitedText text={result.brief} citations={result.citations} onCitation={onCitation} /></p>
      {result.status === "COMPLETE" && <div className="pool-grid">
        <PoolList title="Accepted pools" accepted pools={result.accepted} result={result} onCitation={onCitation} />
        <PoolList title="Blocked pools" pools={result.rejected} result={result} onCitation={onCitation} />
      </div>}
    </section>
    <section className="panel">
      <PanelHeader title="Decision audit log" icon={<FileText size={18} />} />
      <div className="panel-content">
        {!result.auditLog.length && <p className="muted-note">No pool decisions were logged for this run.</p>}
        <ul className="audit-list">{result.auditLog.map((entry, index) => <li key={index}>
          <span className={"risk-badge risk-" + (entry.decision === "ACCEPT" ? "low" : "high")}>{entry.decision}</span>
          <span>{entry.name}</span>
          <time className="mono audit-address" dateTime={entry.loggedAt}>{entry.loggedAt}</time>
          <CitationTags ids={entry.grounding.riskScore?.slice(-1)} citations={result.citations} onCitation={onCitation} />
        </li>)}</ul>
        <details className="raw-audit"><summary>View audit JSON</summary><JsonPanel title="Audit entries" value={result.auditLog} /></details>
      </div>
    </section>
  </>;
}

function PoolList({ title, accepted, pools, result, onCitation }: {
  title: string;
  accepted?: boolean;
  pools: PoolDecision[];
  result: ScoutResult;
  onCitation: OnCitation;
}) {
  return <section className="pool-group">
    <h3 className={accepted ? "pool-accepted" : "pool-blocked"}>{accepted ? <ShieldCheck size={17} /> : <ShieldAlert size={17} />}{title}</h3>
    {pools.length ? <ul className="pool-list">{pools.map(pool => <li key={pool.address} className="pool-card">
      <h4>{pool.name}</h4><code title={pool.address}>{pool.address}</code>
      <dl>
        <dt>Liquidity</dt><dd>{pool.liquidityUsd === null ? "Unavailable" : formatUsd(pool.liquidityUsd)} <CitationTags ids={pool.grounding.liquidityUsd} citations={result.citations} onCitation={onCitation} /></dd>
        <dt>24h volume</dt><dd>{pool.volume24hUsd === null ? "Unavailable" : formatUsd(pool.volume24hUsd)} <CitationTags ids={pool.grounding.volume24hUsd} citations={result.citations} onCitation={onCitation} /></dd>
        <dt>Price shock</dt><dd>{pool.priceShockPct === null ? "Unavailable" : formatNumber(pool.priceShockPct) + "%"} <CitationTags ids={pool.grounding.priceShockPct} citations={result.citations} onCitation={onCitation} /></dd>
        <dt>Risk score</dt><dd>{formatNumber(pool.riskScore)} <CitationTags ids={pool.grounding.riskScore?.slice(-1)} citations={result.citations} onCitation={onCitation} /></dd>
      </dl>
      {!!pool.reasons.length && <ul className="pool-reasons">{pool.reasons.map(reason => <li key={reason.code}>
        <code className="rule-pill">{reason.code}</code>
        <p><CitedText text={reason.message} citations={result.citations} onCitation={onCitation} /></p>
      </li>)}</ul>}
    </li>)}</ul> : <p className="muted-note empty-pools">No {accepted ? "accepted" : "blocked"} pools in this run.</p>}
  </section>;
}

