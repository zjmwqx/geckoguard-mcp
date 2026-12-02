import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Braces, FileSearch, ListChecks, ScanLine, Search, Terminal } from "lucide-react";
import { STEPS, errorMessage, streamDueDiligence, type DueDiligenceResult, type Health, type Step, type StepId } from "./api";
import { ActionButton, CitationTags, CitedText, EmptyState, ErrorBox, ModeBadge, PageHeading, PanelHeader, StatusIcon, humanize, type OnCitation } from "./components";

const fallbackPresets = ["SOL", "BONK", "JUP", "WIF", "NVDAx"];

export function DueDiligence({ presets, onCitation }: { presets?: Health["presets"]; onCitation: OnCitation }) {
  const [token, setToken] = useState("SOL");
  const [result, setResult] = useState<DueDiligenceResult>();
  const [steps, setSteps] = useState<Partial<Record<StepId, Step>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController>();

  useEffect(() => () => request.current?.abort(), []);

  async function run(value: string) {
    if (busy || !value.trim()) return;
    setToken(value);
    setBusy(true);
    setError("");
    setResult(undefined);
    setSteps({});
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await streamDueDiligence(value.trim(), step => {
        setSteps(previous => ({ ...previous, [step.step]: step }));
      }, controller.signal);
      setResult(response);
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(token);
  }

  const tokenTitle = result?.token.name && result.token.symbol
    ? result.token.name + " (" + result.token.symbol + ")"
    : result?.token.name ?? result?.token.symbol ?? result?.memo.title;
  const tickers = presets?.map(preset => typeof preset === "string" ? preset : preset.symbol).filter((ticker): ticker is string => Boolean(ticker));

  return <div className="view-stack">
    <PageHeading title="Token due diligence" description="Cross-check onchain mint controls, market activity, and pool depth before a Solana trade." icon={FileSearch} />
    <section className="panel operation-panel">
      <div className="operation-body">
        <form onSubmit={submit} className="investigation-form">
          <label htmlFor="mint-input">Solana mint or ticker</label>
          <div className="search-row">
            <div className="input-with-icon"><Search size={18} aria-hidden="true" /><input autoComplete="off" spellCheck={false} required id="mint-input" value={token} onChange={event => setToken(event.target.value)} placeholder="Enter a mint address or ticker" /></div>
            <ActionButton type="submit" busy={busy} disabled={!token.trim()}>
              {busy ? "Investigating" : <><span>Run investigation</span><ArrowRight size={17} /></>}
            </ActionButton>
          </div>
          <div className="presets" aria-label="Investigation presets">
            <span>Quick presets</span>
            {(tickers?.length ? tickers : fallbackPresets).map(ticker => <button key={ticker} type="button" className={"preset " + (token.toLowerCase() === ticker.toLowerCase() ? "preset-selected" : "")} onClick={() => void run(ticker)} disabled={busy}>{ticker}</button>)}
          </div>
        </form>
      </div>
      <div className="radar-art" aria-hidden="true"><div className="radar-disc"><i /><i /><i /><b /><span /><ScanLine size={36} strokeWidth={1.1} /></div></div>
    </section>
    {error && <ErrorBox>{error}</ErrorBox>}
    <div className="dd-grid">
      <section className="panel memo-panel" aria-busy={busy}>
        <PanelHeader title="Grounded memo" icon={<Braces size={18} />} aside={result && <ModeBadge mode={result.mode} />} />
        {result ? <div className="memo-body">
          <header className="memo-heading"><h3>{tokenTitle}</h3><code title={result.token.mint}>{result.token.mint}</code></header>
          <p className="memo-summary"><CitedText text={result.memo.summary} citations={result.citations} onCitation={onCitation} /></p>
          {!!result.memo.findings.length && <ul className="memo-findings">{result.memo.findings.map((finding, index) => <li key={index}><CitedText text={finding} citations={result.citations} onCitation={onCitation} /></li>)}</ul>}
        </div> : <EmptyState title={busy ? "Building your memo" : "Start with a Solana token"} description={busy ? "Follow each provider call in the execution trace." : "Run an investigation to see market data, onchain authority checks, and clickable source records."} />}
      </section>
      <section className="panel trace-panel">
        <PanelHeader title="Execution trace" icon={<Terminal size={18} />} aside={busy && <span className="running-indicator"><span className="status-dot" />Running</span>} />
        <ol className="timeline" aria-live="polite">
          {STEPS.map(([id, label, source]) => {
            const step = steps[id] ?? result?.trace.find(item => item.step === id);
            return <li key={id} className={"timeline-row is-" + (step?.status ?? "waiting")}>
              <span className="timeline-icon"><StatusIcon status={step?.status} /></span>
              <span className="sr-only">{step?.status ?? "waiting"}</span>
              <div className="timeline-content">
                <strong>{label}</strong><span>{source}</span>
                {step?.message && <p>{step.message}</p>}
                {result && <CitationTags ids={step?.citationIds} citations={result.citations} onCitation={onCitation} />}
              </div>
            </li>;
          })}
        </ol>
      </section>
    </div>
    {result && <section className="panel">
      <PanelHeader title="Risk matrix" icon={<ListChecks size={18} />} />
      <div className="table-scroll"><table className="data-table">
        <thead><tr><th>Factor</th><th>Risk</th><th>Finding</th></tr></thead>
        <tbody>{result.riskMatrix.map((row, index) => <tr key={index}>
          <th scope="row">{row.factor}</th>
          <td><span className={"risk-badge risk-" + row.level.toLowerCase()}>{humanize(row.level)}</span></td>
          <td><CitedText text={row.finding} citations={result.citations} onCitation={onCitation} /> <CitationTags ids={row.citationIds.filter(id => !row.finding.includes("[" + id + "]"))} citations={result.citations} onCitation={onCitation} /></td>
        </tr>)}</tbody>
      </table></div>
    </section>}
  </div>;
}

