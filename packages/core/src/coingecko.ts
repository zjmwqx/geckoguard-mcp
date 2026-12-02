import {
  asRecord, finiteNumber, nonnegativeNumber, nullableString, ProviderError,
  type CitationSource, type DataMode, type EvidenceBook, type Grounded,
} from './evidence.js';
import {
  fixtureDiscovery, fixtureEquity, fixtureMarket, fixtureOhlcv, fixtureTopPools,
  SNAPSHOT_OBSERVED_AT,
} from './snapshot.js';
import { resolveToken } from './tokens.js';

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
const PUBLIC_BASE = 'https://api.coingecko.com/api/v3';
const TERMINAL_BASE = 'https://api.geckoterminal.com/api/v2';
const EQUITY_BASE = 'https://query1.finance.yahoo.com/v8/finance/chart';
const ONCHAIN_SNAPSHOT = 'snapshot://coingecko/onchain';
const EQUITY_SNAPSHOT = 'snapshot://equity/chart';

export interface TokenMarket {
  mint: string;
  symbol: string | null;
  name: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
}

export interface Pool {
  address: string;
  name: string;
  baseMint: string | null;
  quoteMint: string | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  createdAt: string | null;
  buys24h: number | null;
  sells24h: number | null;
  citationIds: string[];
}

export interface OhlcvCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface EquityReference {
  symbol: string;
  priceUsd: number | null;
  asOf: string | null;
  marketState: 'REGULAR' | 'PRE' | 'POST' | 'CLOSED' | null;
}

interface Options {
  mode: DataMode;
  apiKey?: string;
  fetch: typeof globalThis.fetch;
  evidence: EvidenceBook;
  now: () => Date;
}

interface ResponseExcerpt {
  value: unknown;
  cite: (jsonPath: string, rawExcerpt: unknown) => string;
}

export class CoinGeckoClient {
  private readonly requests = new Map<string, Promise<ResponseExcerpt>>();

  constructor(private readonly options: Options) {}

  async fetchTokenMarket(mint: string): Promise<Grounded<TokenMarket>> {
    const identity = resolveToken(mint);
    mint = identity.mint;
    const path = '/networks/solana/tokens/' + encodeURIComponent(mint);
    let onchainCitationIds: string[] = [];

    try {
      const response = await this.onchain(path, () => fixtureMarket(mint));
      const data = asRecord(asRecord(response.value)?.data);
      const attributes = asRecord(data?.attributes);
      onchainCitationIds = attributes
        ? [response.cite('$.data.attributes', attributes)]
        : [response.cite('$.data', data ?? null)];

      const priceUsd = nonnegativeNumber(attributes?.price_usd);
      if (attributes?.address === mint && priceUsd !== null && priceUsd > 0) {
        return {
          value: {
            mint,
            symbol: nullableString(attributes.symbol) ?? identity.symbol ?? null,
            name: nullableString(attributes.name) ?? identity.name ?? null,
            priceUsd,
            marketCapUsd: nonnegativeNumber(attributes.market_cap_usd),
            fdvUsd: nonnegativeNumber(attributes.fdv_usd),
            volume24hUsd: nonnegativeNumber(asRecord(attributes.volume_usd)?.h24),
          },
          citationIds: onchainCitationIds,
        };
      }

      if (this.options.mode === 'SNAPSHOT' || !identity.coinGeckoId) {
        throw new ProviderError('Token market price unavailable for this mint.', onchainCitationIds);
      }
    } catch (error) {
      if (this.options.mode === 'SNAPSHOT' || !identity.coinGeckoId) throw error;
      if (error instanceof ProviderError) onchainCitationIds = error.citationIds;
    }

    const id = identity.coinGeckoId;
    if (!id) throw new ProviderError('Token market price unavailable for this mint.', onchainCitationIds);
    const query = new URLSearchParams({
      ids: id, vs_currencies: 'usd', include_market_cap: 'true', include_24hr_vol: 'true',
    });
    const base = this.options.mode === 'LIVE_PRO' ? PRO_BASE : PUBLIC_BASE;
    try {
      const response = await this.request(base + '/simple/price?' + query, 'CoinGecko API');
      const asset = asRecord(response.value)?.[id];
      const citationIds = [response.cite('$[' + JSON.stringify(id) + ']', asset ?? null)];
      const details = asRecord(asset);
      const priceUsd = nonnegativeNumber(details?.usd);
      if (priceUsd === null || priceUsd === 0) {
        throw new ProviderError('Token market price unavailable for this mint.', citationIds);
      }
      return {
        value: {
          mint,
          symbol: identity.symbol ?? null,
          name: identity.name ?? null,
          priceUsd,
          marketCapUsd: nonnegativeNumber(details?.usd_market_cap),
          fdvUsd: null,
          volume24hUsd: nonnegativeNumber(details?.usd_24h_vol),
        },
        citationIds,
      };
    } catch (error) {
      if (error instanceof ProviderError) {
        throw new ProviderError(error.message, [...onchainCitationIds, ...error.citationIds]);
      }
      throw error;
    }
  }

  async fetchTopPools(mint: string): Promise<Grounded<Pool[]>> {
    mint = resolveToken(mint).mint;
    const path = '/networks/solana/tokens/' + encodeURIComponent(mint) + '/pools?page=1';
    const response = await this.onchain(path, () => fixtureTopPools(mint));
    const pools = this.parsePools(response);
    return { ...pools, value: pools.value.filter(pool => pool.baseMint === mint || pool.quoteMint === mint) };
  }

  async fetchPools(kind: 'new' | 'trending'): Promise<Grounded<Pool[]>> {
    const path = '/networks/solana/' + kind + '_pools?page=1';
    return this.parsePools(await this.onchain(path, () => fixtureDiscovery(kind)));
  }

  async fetchOhlcv(poolAddress: string, tokenMint?: string): Promise<Grounded<OhlcvCandle[]>> {
    const query = new URLSearchParams({
      aggregate: '1', limit: '24', currency: 'usd', token: tokenMint ? resolveToken(tokenMint).mint : 'base',
    });
    const path = '/networks/solana/pools/' + encodeURIComponent(poolAddress) + '/ohlcv/hour?' + query;
    const response = await this.onchain(path, () => fixtureOhlcv(poolAddress, tokenMint));
    const attributes = asRecord(asRecord(asRecord(response.value)?.data)?.attributes);
    const values = attributes?.ohlcv_list;
    const citationIds = [response.cite('$.data.attributes.ohlcv_list', values ?? null)];
    if (!Array.isArray(values)) throw new ProviderError('Pool OHLCV data unavailable.', citationIds);

    const candles = new Map<number, OhlcvCandle>();
    for (const row of values) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const timestamp = nonnegativeNumber(row[0]);
      const open = nonnegativeNumber(row[1]);
      const high = nonnegativeNumber(row[2]);
      const low = nonnegativeNumber(row[3]);
      const close = nonnegativeNumber(row[4]);
      const volume = nonnegativeNumber(row[5]);
      if (
        timestamp === null || !Number.isSafeInteger(timestamp) || open === null || open === 0 ||
        high === null || low === null || close === null || close === 0 || volume === null ||
        high < Math.max(open, close) || low > Math.min(open, close)
      ) continue;
      candles.set(timestamp, { timestamp, open, high, low, close, volume });
    }
    return { value: [...candles.values()].sort((first, second) => first.timestamp - second.timestamp), citationIds };
  }

  async fetchEquityReference(symbol: string): Promise<Grounded<EquityReference>> {
    if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) throw new ProviderError('Unsupported equity symbol.');
    const path = '/' + encodeURIComponent(symbol) + '?interval=1d&range=5d';
    const response = this.options.mode === 'SNAPSHOT'
      ? this.snapshot(EQUITY_SNAPSHOT + path, 'Yahoo Finance', fixtureEquity(symbol))
      : await this.request(EQUITY_BASE + path, 'Yahoo Finance');

    const result = asRecord(asRecord(response.value)?.chart)?.result;
    const meta = asRecord(asRecord(Array.isArray(result) ? result[0] : undefined)?.meta);
    const citationIds = [response.cite('$.chart.result[0].meta', meta ?? null)];
    if (meta?.symbol !== symbol || meta.currency !== 'USD') {
      throw new ProviderError('Independent USD equity reference unavailable.', citationIds);
    }

    const priceUsd = nonnegativeNumber(meta.regularMarketPrice);
    const unixTime = nonnegativeNumber(meta.regularMarketTime);
    const date = unixTime === null ? null : new Date(unixTime * 1000);
    const asOf = date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
    const periods = asRecord(meta.currentTradingPeriod);
    const observed = this.options.mode === 'SNAPSHOT'
      ? Date.parse(SNAPSHOT_OBSERVED_AT) / 1000
      : this.options.now().getTime() / 1000;
    let marketState: EquityReference['marketState'] = periods ? 'CLOSED' : null;
    for (const [name, state] of [['regular', 'REGULAR'], ['pre', 'PRE'], ['post', 'POST']] as const) {
      const period = asRecord(periods?.[name]);
      const start = nonnegativeNumber(period?.start);
      const end = nonnegativeNumber(period?.end);
      if (start !== null && end !== null && observed >= start && observed < end) marketState = state;
    }

    return { value: { symbol, priceUsd, asOf, marketState }, citationIds };
  }

  private parsePools(response: ResponseExcerpt): Grounded<Pool[]> {
    const rows = asRecord(response.value)?.data;
    if (!Array.isArray(rows)) {
      const citationIds = [response.cite('$.data', rows ?? null)];
      throw new ProviderError('Pool data unavailable.', citationIds);
    }
    const pools: Pool[] = [];
    const citationIds = rows.length === 0 ? [response.cite('$.data', rows)] : [];
    for (const [index, row] of rows.entries()) {
      const citationId = response.cite('$.data[' + index + ']', row);
      citationIds.push(citationId);
      const pool = asRecord(row);
      const attributes = asRecord(pool?.attributes);
      const address = nullableString(attributes?.address);
      if (!attributes || !address) continue;
      const relationships = asRecord(pool?.relationships);
      const trades = asRecord(asRecord(attributes.transactions)?.h24);
      const createdAt = nullableString(attributes.pool_created_at);
      pools.push({
        address,
        name: nullableString(attributes.name) ?? address,
        baseMint: this.relationshipMint(relationships?.base_token),
        quoteMint: this.relationshipMint(relationships?.quote_token),
        liquidityUsd: nonnegativeNumber(attributes.reserve_in_usd),
        volume24hUsd: nonnegativeNumber(asRecord(attributes.volume_usd)?.h24),
        priceChange24hPct: finiteNumber(asRecord(attributes.price_change_percentage)?.h24),
        createdAt: createdAt && Number.isFinite(Date.parse(createdAt)) ? createdAt : null,
        buys24h: nonnegativeNumber(trades?.buys),
        sells24h: nonnegativeNumber(trades?.sells),
        citationIds: [citationId],
      });
    }
    return { value: pools, citationIds };
  }

  private relationshipMint(value: unknown): string | null {
    const id = nullableString(asRecord(asRecord(value)?.data)?.id);
    return id?.startsWith('solana_') ? id.slice('solana_'.length) : null;
  }

  private async onchain(path: string, fixture: () => unknown): Promise<ResponseExcerpt> {
    if (this.options.mode === 'SNAPSHOT') {
      return this.snapshot(ONCHAIN_SNAPSHOT + path, 'CoinGecko API', fixture());
    }
    if (this.options.mode === 'LIVE_PRO') {
      return this.request(PRO_BASE + '/onchain' + path, 'CoinGecko API');
    }
    return this.request(TERMINAL_BASE + path, 'GeckoTerminal API');
  }

  private snapshot(endpoint: string, source: CitationSource, value: unknown): ResponseExcerpt {
    return {
      value,
      cite: (jsonPath, rawExcerpt) => this.options.evidence.record({
        source, endpoint, jsonPath, rawExcerpt, fetchedAt: SNAPSHOT_OBSERVED_AT,
      }),
    };
  }

  private request(endpoint: string, source: CitationSource): Promise<ResponseExcerpt> {
    const cached = this.requests.get(endpoint);
    if (cached) return cached;
    const pending = this.fetchJson(endpoint, source);
    this.requests.set(endpoint, pending);
    return pending;
  }

  private async fetchJson(endpoint: string, source: CitationSource): Promise<ResponseExcerpt> {
    const headers = new Headers({ accept: 'application/json' });
    if (endpoint.startsWith(PRO_BASE + '/') && this.options.apiKey) {
      headers.set('x-cg-pro-api-key', this.options.apiKey);
    }
    let response: Response;
    try {
      response = await this.options.fetch(endpoint, { headers, signal: AbortSignal.timeout(6500), redirect: 'error' });
    } catch {
      const id = this.options.evidence.record({ source, endpoint, jsonPath: '$', rawExcerpt: null });
      throw new ProviderError(source + ' is unreachable.', [id]);
    }

    let value: unknown;
    try {
      value = await response.json();
    } catch {
      const id = this.options.evidence.record({ source, endpoint, jsonPath: '$', rawExcerpt: null });
      throw new ProviderError(source + ' returned an unreadable response.', [id]);
    }

    const fetchedAt = this.options.now().toISOString();
    const cite = (jsonPath: string, rawExcerpt: unknown) => this.options.evidence.record({
      source, endpoint, fetchedAt, jsonPath, rawExcerpt,
    });
    if (!response.ok) {
      const status = asRecord(asRecord(value)?.status);
      const code = nonnegativeNumber(status?.error_code);
      // A provider error message can echo credentials. Only retain a numeric error code.
      const id = code !== null && typeof status?.error_code === 'number'
        ? cite('$.status.error_code', status.error_code)
        : cite('$', null);
      const message = response.status === 429 ? ' rate limit reached.' : ' returned an error.';
      throw new ProviderError(source + message, [id]);
    }

    return { value, cite };
  }
}
