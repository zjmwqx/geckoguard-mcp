import { useEffect, useRef, useState, type FormEvent } from "react";
import { Activity, ArrowDownUp, CircleAlert, Gauge, ListChecks, Shield, ShieldAlert, ShieldCheck, Zap } from "lucide-react";
import { errorMessage, get, post, type Scenario, type SwapInput, type SwapResult } from "./api";
import { ActionButton, CitationTags, CitedText, EmptyState, ErrorBox, JsonPanel, ModeBadge, PageHeading, PanelHeader, formatNumber, formatUsd, humanize, type OnCitation } from "./components";

interface QuoteFields {
  inputMint: string;
  outputMint: string;
  amountIn: string;
  quotedAmountOut: string;
}

const startingQuote: QuoteFields = { inputMint: "SOL", outputMint: "USDC", amountIn: "", quotedAmountOut: "" };

const labels = {
  inputMint: "Input mint or ticker",
  outputMint: "Output mint or ticker",
  amountIn: "Amount in (token units)",
  quotedAmountOut: "Quoted amount out (token units)",
};

const examples = [
  { id: "normal", label: "Normal quote", icon: ShieldCheck },
  { id: "bad-quote", label: "8% bad slippage quote", icon: Activity },
  { id: "trap", label: "Thin-liquidity trap", icon: ShieldAlert },
] as const;

const verdictDetails = {
  ALLOW: { icon: ShieldCheck, description: "The quote passed the configured safety policy." },
  WARN: { icon: CircleAlert, description: "The quote triggered advisory policy rules." },
  BLOCK: { icon: ShieldAlert, description: "The configured safety policy blocked this quote." },
};

export function Guardrail({ onCitation }: { onCitation: OnCitation }) {
  const [quote, setQuote] = useState<QuoteFields>(startingQuote);
  const [scenarios, setScenarios] = useState<Scenario[]>();
  const [scenarioError, setScenarioError] = useState("");
  const [activeScenario, setActiveScenario] = useState<Scenario>();
  const [result, setResult] = useState<SwapResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    get<{ scenarios: Scenario[] }>("/api/guardrail/scenarios", controller.signal)
      .then(body => setScenarios(body.scenarios))
      .catch(() => { if (!controller.signal.aborted) setScenarioError("Example quotes are currently unavailable. You can enter a quote below."); });
    return () => {
      controller.abort();
      request.current?.abort();
    };
  }, []);

  async function run(input: SwapInput) {
    if (busy) return;
    setBusy(true);
    setResult(undefined);
    setError("");
    const controller = new AbortController();
    request.current = controller;
    try {
      setResult(await post<SwapResult>("/api/agent/check-swap", input, controller.signal));
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function simulate(scenario: Scenario) {
    const { inputMint, outputMint, amountIn, quotedAmountOut } = scenario.input;
    setQuote({ inputMint, outputMint, amountIn: String(amountIn), quotedAmountOut: String(quotedAmountOut) });
    setActiveScenario(scenario);
    void run(scenario.input);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!quote.inputMint.trim() || !quote.outputMint.trim() || Number(quote.amountIn) <= 0 || Number(quote.quotedAmountOut) <= 0) {
      setError("Enter a mint or ticker and a positive amount for both sides of the quote.");
      return;
    }
    void run({
      inputMint: quote.inputMint.trim(),
      outputMint: quote.outputMint.trim(),
      amountIn: Number(quote.amountIn),
      quotedAmountOut: Number(quote.quotedAmountOut),
    });
  }

  return <div className="view-stack">
    <PageHeading title="Pre-swap guardrail" description="Evaluate a Solana swap quote against market prices, liquidity, and mint authority checks." icon={ShieldCheck} />
    <section className="panel">
      <PanelHeader title="Swap quote simulator" icon={<ArrowDownUp size={18} />} />
      <div className="panel-content">
        <div className="scenario-list" aria-label="Example swaps">
          {examples.map(({ id, label, icon: Icon }) => {
            const scenario = scenarios?.find(item => item.id === id);
            return <button type="button" className={"scenario-button " + (activeScenario?.id === id ? "scenario-active" : "")} key={id} disabled={!scenario || busy} onClick={() => { if (scenario) simulate(scenario); }}>
              <Icon size={17} /><span>{label}</span>
              {id === "trap" && scenarios && !scenario && <small>Snapshot mode only</small>}
            </button>;
          })}
        </div>
        {scenarioError && <p className="muted-note">{scenarioError}</p>}
        <form onSubmit={submit} className="quote-form">
          <div className="field-grid">
            {(Object.keys(labels) as (keyof QuoteFields)[]).map(key => {
              const numeric = key === "amountIn" || key === "quotedAmountOut";
              return <label className="field" key={key}>
                <span>{labels[key]}</span>
                <input type={numeric ? "number" : "text"} min={numeric ? "0" : undefined} step={numeric ? "any" : undefined} value={quote[key]} required autoComplete="off" onChange={event => {
                  setActiveScenario(undefined);
                  setQuote(previous => ({ ...previous, [key]: event.target.value }));
                }} />
                {activeScenario && <CitationTags ids={activeScenario.grounding[key]} citations={activeScenario.citations} onCitation={onCitation} />}
              </label>;
            })}
          </div>
          <div className="form-actions"><ActionButton type="submit" busy={busy}>{busy ? "Evaluating quote" : <><Zap size={16} /> Evaluate quote</>}</ActionButton></div>
        </form>
      </div>
    </section>
    {error && <ErrorBox>{error}</ErrorBox>}
    {result ? <GuardrailResult result={result} onCitation={onCitation} /> : <section className="panel" aria-busy={busy}>
      <EmptyState title={busy ? "Evaluating swap safety" : "No verdict yet"} description={busy ? "Checking market data and onchain account evidence." : "Run a scenario or enter your own quote to see the policy verdict."} />
    </section>}
  </div>;
}

function GuardrailResult({ result, onCitation }: { result: SwapResult; onCitation: OnCitation }) {
  const { verdict, citations, grounding } = result;
  const { icon: VerdictIcon, description } = verdictDetails[verdict];
  const score = result.riskScore;
  const metricRows = [
    { key: "quoteDeviationBps", label: "Quote deviation", value: result.quoteDeviationBps, format: (number: number) => formatNumber(number) + " bps" },
    { key: "liquidityImpactPct", label: "Trade / pool liquidity", value: result.liquidityImpactPct, format: (number: number) => formatNumber(number) + "%" },
    { key: "recommendedMaxSafeTradeUsd", label: "Recommended trade cap", value: result.recommendedMaxSafeTradeUsd, format: formatUsd },
  ];

  return <>
    <section className={"panel verdict-panel verdict-" + verdict.toLowerCase()}>
      <PanelHeader title="Policy verdict" icon={<Shield size={18} />} aside={<ModeBadge mode={result.mode} />} />
      <div className="panel-content">
        <div className="verdict-summary">
          <div className="verdict-icon"><VerdictIcon size={28} /></div>
          <div><h3>{verdict}</h3><p>{description}</p></div>
          <div className="risk-score"><Gauge size={18} /><span>Risk score</span><strong>{formatNumber(score)}</strong><CitationTags ids={grounding.riskScore?.slice(-1)} citations={citations} onCitation={onCitation} /></div>
        </div>
        <div className="metric-grid">
          {metricRows.map(metric => <div className="metric" key={metric.key}>
            <span>{metric.label}</span>
            <strong className="mono">{metric.value === null ? "Unavailable" : metric.format(metric.value)}</strong>
            {metric.key === "quoteDeviationBps" && metric.value !== null && <div className="deviation-track" aria-hidden="true"><span style={{ width: Math.min(100, Math.abs(metric.value) / 10) + "%" }} /></div>}
            <div className="metric-sources"><CitationTags ids={grounding[metric.key]?.slice(-1)} citations={citations} onCitation={onCitation} /></div>
          </div>)}
        </div>
      </div>
    </section>
    <section className="panel">
      <PanelHeader title="Policy triggers" icon={<ListChecks size={18} />} />
      <div className="panel-content">
        {result.triggeredRules.length ? <ul className="rule-list">{result.triggeredRules.map(rule => <li key={rule.code}>
          <span className={"risk-badge risk-" + (rule.severity === "BLOCK" ? "high" : "medium")}>{rule.severity}</span>
          <div><strong>{humanize(rule.code)}</strong><p><CitedText text={rule.message} citations={citations} onCitation={onCitation} /> <CitationTags ids={rule.citationIds.filter(id => !rule.message.includes("[" + id + "]"))} citations={citations} onCitation={onCitation} /></p></div>
        </li>)}</ul> : <p className="muted-note"><ShieldCheck size={16} /> No policy triggers.</p>}
      </div>
    </section>
    <JsonPanel title="Machine-readable verdict" value={result} />
  </>;
}

