export type DataMode = 'LIVE_PRO' | 'LIVE_PUBLIC' | 'SNAPSHOT';

export type CitationSource =
  | 'CoinGecko API'
  | 'GeckoTerminal API'
  | 'Solana RPC'
  | 'Yahoo Finance'
  | 'GeckoGuard Policy'
  | 'GeckoGuard Request'
  | 'GeckoGuard Calculation'
  | 'Issuer registry';

export interface CitationRecord {
  id: string;
  source: CitationSource;
  endpoint: string;
  fetchedAt: string;
  mode: DataMode;
  jsonPath: string;
  rawExcerpt: unknown;
}

export interface Grounded<T> {
  value: T;
  citationIds: string[];
}

const namespaces: Record<CitationSource, string> = {
  'CoinGecko API': 'cg',
  'GeckoTerminal API': 'cg',
  'Solana RPC': 'rpc',
  'Yahoo Finance': 'equity',
  'GeckoGuard Policy': 'policy',
  'GeckoGuard Request': 'req',
  'GeckoGuard Calculation': 'calc',
  'Issuer registry': 'issuer',
};

type CitationInput = Omit<CitationRecord, 'id' | 'fetchedAt' | 'mode'> &
  Partial<Pick<CitationRecord, 'fetchedAt' | 'mode'>>;

export class EvidenceBook {
  private readonly records = new Map<string, CitationRecord>();
  private readonly counts = new Map<string, number>();

  constructor(private readonly mode: DataMode, private readonly now: () => Date) {}

  record(input: CitationInput): string {
    const namespace = namespaces[input.source];
    const next = (this.counts.get(namespace) ?? 0) + 1;
    const id = namespace + '_' + next;
    this.counts.set(namespace, next);
    this.records.set(id, {
      ...input,
      id,
      mode: input.mode ?? this.mode,
      fetchedAt: input.fetchedAt ?? this.now().toISOString(),
      rawExcerpt: structuredClone(input.rawExcerpt),
    });
    return id;
  }

  map(): Record<string, CitationRecord> {
    return Object.fromEntries(this.records);
  }
}

export class ProviderError extends Error {
  constructor(message: string, readonly citationIds: string[] = []) {
    super(message);
    this.name = 'ProviderError';
  }
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

export function finiteNumber(value: unknown): number | null {
  if (typeof value === 'string' && value.trim() !== '') value = Number(value);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function nonnegativeNumber(value: unknown): number | null {
  const parsed = finiteNumber(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

export function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
