import { CoinGeckoClient } from './coingecko.js';
import { EvidenceBook, type DataMode } from './evidence.js';
import { DEFAULT_SOLANA_RPC_URL, SolanaRpcClient } from './solanaRpc.js';
import { SNAPSHOT_OBSERVED_AT } from './snapshot.js';

export interface DataOptions {
  mode?: DataMode;
  apiKey?: string;
  rpcUrl?: string;
  fetch?: typeof globalThis.fetch;
  now?: () => Date;
}

export interface DataContext {
  mode: DataMode;
  evidence: EvidenceBook;
  coinGecko: CoinGeckoClient;
  solana: SolanaRpcClient;
  now: () => Date;
}

export function createDataContext(options: DataOptions = {}): DataContext {
  const apiKey = (options.apiKey ?? process.env.COINGECKO_API_KEY)?.trim();
  const mode = getDataMode(options.mode, apiKey);
  const now = options.now ?? (mode === 'SNAPSHOT' ? () => new Date(SNAPSHOT_OBSERVED_AT) : () => new Date());
  const evidence = new EvidenceBook(mode, now);
  const fetch = options.fetch ?? globalThis.fetch;
  const rpcUrl = (options.rpcUrl ?? process.env.SOLANA_RPC_URL)?.trim() || DEFAULT_SOLANA_RPC_URL;
  return {
    mode, evidence, now,
    coinGecko: new CoinGeckoClient({ mode, apiKey, fetch, evidence, now }),
    solana: new SolanaRpcClient({ mode, rpcUrl, fetch, evidence }),
  };
}

export function getDataMode(requested?: DataMode, apiKey = process.env.COINGECKO_API_KEY?.trim()): DataMode {
  const mode = requested ?? (process.env.GECKOGUARD_DATA_MODE?.trim() || (apiKey ? 'LIVE_PRO' : 'LIVE_PUBLIC'));
  if (mode !== 'LIVE_PRO' && mode !== 'LIVE_PUBLIC' && mode !== 'SNAPSHOT') {
    throw new Error('GECKOGUARD_DATA_MODE must be LIVE_PRO, LIVE_PUBLIC, or SNAPSHOT.');
  }
  if (mode === 'LIVE_PRO' && !apiKey) throw new Error('LIVE_PRO requires COINGECKO_API_KEY.');
  return mode;
}

export type { CitationRecord, DataMode, Grounded } from './evidence.js';
