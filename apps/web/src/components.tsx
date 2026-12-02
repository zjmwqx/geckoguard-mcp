import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ArrowUpRight, Check, Circle, Clipboard, FileJson2, Link2, LoaderCircle, Radio, X, type LucideIcon } from "lucide-react";
import type { CitationRecord, Citations, DataMode } from "./api";

export type CitationSelection = { record: CitationRecord; citations: Citations };
export type OnCitation = (selection: CitationSelection) => void;

export function PageHeading({ title, description, icon: Icon }: {
  title: string; description: string; icon: LucideIcon;
}) {
  return <header className="page-heading">
    <div className="heading-icon"><Icon size={24} strokeWidth={1.7} /></div>
    <div><h1>{title}</h1><p>{description}</p></div>
  </header>;
}

export function ModeBadge({ mode }: { mode?: DataMode }) {
  return <span className={"mode-badge " + (mode === "SNAPSHOT" ? "mode-snapshot" : "")}>
    <span className="status-dot" />
    {mode ?? "MODE UNKNOWN"}
  </span>;
}

export function ActionButton({ children, busy, disabled, type = "button", onClick }: {
  children: ReactNode; busy?: boolean; disabled?: boolean; type?: "button" | "submit"; onClick?: () => void;
}) {
  return <button className="action-button" type={type} onClick={onClick} disabled={busy || disabled}>
    {busy && <LoaderCircle size={16} className="spinning" />}
    {children}
  </button>;
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return <div className="error-box" role="alert"><AlertCircle size={17} /> <span>{children}</span></div>;
}

function CitationPill({ record, citations, onCitation }: CitationSelection & { onCitation: OnCitation }) {
  return <button className="citation-pill" type="button" onClick={() => onCitation({ record, citations })} title={record.source + " evidence"} aria-label={"Open citation " + record.id}>
    <Link2 size={12} aria-hidden="true" />[{record.id}]
  </button>;
}

export function CitationTags({ ids, citations, onCitation }: {
  ids?: string[]; citations: Citations; onCitation: OnCitation;
}) {
  return <>{[...new Set(ids)].map(id => {
    const record = citations[id];
    return record ? <CitationPill key={id} record={record} citations={citations} onCitation={onCitation} /> : null;
  })}</>;
}

export function CitedText({ text, citations, onCitation }: {
  text: string; citations: Citations; onCitation: OnCitation;
}) {
  return <>{text.split(/(\[[a-z][a-z_]*_\d+\])/gi).map((part, index) => {
    const record = citations[part.slice(1, -1)];
    return record ? <CitationPill key={index} record={record} citations={citations} onCitation={onCitation} /> : part;
  })}</>;
}

export function CitationDrawer({ selection, onCitation, onClose }: { selection: CitationSelection | null; onCitation: OnCitation; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const record = selection?.record;
  const excerpt = record?.rawExcerpt;
  const provenance = excerpt && typeof excerpt === "object" ? excerpt as Record<string, unknown> : {};
  const rawLinks = provenance.inputCitationIds ?? provenance.citationIds;
  const linkedIds = Array.isArray(rawLinks) ? rawLinks.filter((id): id is string => typeof id === "string" && !!selection?.citations[id]) : [];

  useEffect(() => {
    const element = dialog.current;
    if (record && !element?.open) element?.showModal();
    if (record) element?.scrollTo({ top: 0 });
    if (!record && element?.open) element.close();
  }, [record]);

  return <dialog ref={dialog} className="drawer" aria-labelledby="provenance-title" onClose={onClose} onClick={event => {
    if (event.target === event.currentTarget) onClose();
  }}>
    {record && <article className="drawer-body">
      <div className="drawer-top">
        <span className="icon-tile"><Link2 size={20} /></span>
        <button className="icon-button" type="button" aria-label="Close provenance" onClick={onClose}><X size={20} /></button>
      </div>
      <h2 id="provenance-title">Citation provenance</h2>
      <div className="drawer-status"><span className="mono citation-id">[{record.id}]</span><ModeBadge mode={record.mode} /></div>
      <dl className="provenance-fields">
        <dt>Source</dt><dd>{record.source}</dd>
        <dt>Endpoint</dt><dd className="mono">{record.endpoint}</dd>
        <dt>Fetched at</dt><dd><time dateTime={record.fetchedAt} className="mono">{record.fetchedAt}</time></dd>
        <dt>JSON path</dt><dd className="mono">{record.jsonPath}</dd>
      </dl>
      {selection && !!linkedIds.length && <div className="drawer-links"><strong>Supporting evidence</strong><div><CitationTags ids={linkedIds} citations={selection.citations} onCitation={onCitation} /></div></div>}
      <JsonPanel title="Raw JSON excerpt" value={record.rawExcerpt} />
    </article>}
  </dialog>;
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  const timeout = useRef<number>();
  useEffect(() => () => window.clearTimeout(timeout.current), []);

  async function copy() {
    window.clearTimeout(timeout.current);
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(value);
      } else {
        const field = document.createElement("textarea");
        Object.assign(field.style, { position: "fixed", inset: "0", opacity: "0" });
        field.value = value;
        const active = document.activeElement;
        (active?.closest("dialog") ?? document.body).append(field);
        try {
          field.select();
          if (!document.execCommand("copy")) throw new Error("Clipboard access is unavailable.");
        } finally {
          field.remove();
          if (active instanceof HTMLElement) active.focus();
        }
      }
      setStatus("copied");
    } catch {
      setStatus("error");
    }
    timeout.current = window.setTimeout(() => setStatus("idle"), 2200);
  }

  return <button className="small-button" type="button" onClick={copy} aria-live="polite">
    {status === "copied" ? <Check size={14} /> : <Clipboard size={14} />}
    {status === "copied" ? "Copied" : status === "error" ? "Copy unavailable" : label}
  </button>;
}

export function JsonPanel({ value, snippet, title = "JSON response" }: { value?: unknown; snippet?: string; title?: string }) {
  const code = snippet ?? JSON.stringify(value ?? null, null, 2);
  return <section className="json-panel" aria-label={title}>
    <div className="json-header"><span><FileJson2 size={15} /> {title}</span><CopyButton value={code} /></div>
    <pre><code>{code}</code></pre>
  </section>;
}

export function EmptyState({ title, description }: { title: string; description: string }) {
  return <div className="empty-state">
    <div className="empty-icon"><Radio size={29} /></div>
    <h3>{title}</h3>
    <p>{description}</p>
  </div>;
}

export function PanelHeader({ title, icon, aside }: { title: string; icon: ReactNode; aside?: ReactNode }) {
  return <div className="panel-heading"><h2>{icon}{title}</h2>{aside}</div>;
}

export function StatusIcon({ status }: { status?: string }) {
  if (status === "running") return <LoaderCircle size={15} className="spinning" />;
  if (status === "complete") return <Check size={15} />;
  if (status === "unavailable") return <AlertCircle size={15} />;
  return <Circle size={11} />;
}

export function Attribution() {
  return <a className="attribution" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
    <span className="gecko-icon" aria-hidden="true" />
    <span>Data powered by CoinGecko API</span>
    <ArrowUpRight size={13} aria-hidden="true" />
  </a>;
}

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const smallNumber = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 });

export function formatUsd(value: number) {
  return dollars.format(value);
}

export function formatNumber(value: number) {
  return value !== 0 && Math.abs(value) < 0.01 ? smallNumber.format(value) : number.format(value);
}

export function humanize(value: string) {
  return value.toLowerCase().replaceAll("_", " ").replace(/^\w/, initial => initial.toUpperCase());
}

