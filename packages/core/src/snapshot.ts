import {
  BONK_MINT, JUP_MINT, NVDAX_MINT, SNAPSHOT_TRAP_MINT, SOL_MINT, TOKEN_PRESETS, USDC_MINT, WIF_MINT,
  resolveToken,
} from './tokens.js';

export const SNAPSHOT_OBSERVED_AT = '2026-12-01T20:00:00.000Z';

interface AssetFixture {
  decimals: number;
  supply: string;
  price: number;
  cap: number;
  volume: number;
  concentrationPct: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
}

const usdCoinAuthorities = {
  mintAuthority: 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG',
  freezeAuthority: '7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar',
};
const noAuthorities = { mintAuthority: null, freezeAuthority: null };
const nvidiaIssuer = TOKEN_PRESETS.find(token => token.mint === NVDAX_MINT)!.issuer!;

const assets: Record<string, AssetFixture> = {
  [SOL_MINT]: { decimals: 9, supply: '0', price: 150, cap: 78_000_000_000, volume: 850_000_000, concentrationPct: 0, ...noAuthorities },
  [USDC_MINT]: { decimals: 6, supply: '4500000000000000', price: 1, cap: 45_000_000_000, volume: 450_000_000, concentrationPct: 21, ...usdCoinAuthorities },
  [BONK_MINT]: { decimals: 5, supply: '7890000000000000000', price: 0.000018, cap: 1_420_200_000, volume: 28_500_000, concentrationPct: 31, ...noAuthorities },
  [JUP_MINT]: { decimals: 6, supply: '7000000000000000', price: 0.85, cap: 1_615_000_000, volume: 32_000_000, concentrationPct: 20, ...noAuthorities },
  [WIF_MINT]: { decimals: 6, supply: '998900000000000', price: 1.42, cap: 1_418_438_000, volume: 16_800_000, concentrationPct: 24, ...noAuthorities },
  [NVDAX_MINT]: {
    decimals: 8, supply: '42000000000000', price: 144.72, cap: 60_782_400, volume: 1_810_000, concentrationPct: 24,
    mintAuthority: nvidiaIssuer.mintAuthority, freezeAuthority: nvidiaIssuer.freezeAuthority,
  },
  [SNAPSHOT_TRAP_MINT]: {
    decimals: 6, supply: '1000000000000000', price: 0.05, cap: 50_000_000, volume: 85, concentrationPct: 92,
    mintAuthority: '11111111111111111111111111111111', freezeAuthority: '11111111111111111111111111111111',
  },
};

interface PoolFixture {
  address: string;
  baseMint: string;
  quoteMint: string;
  reserve: number;
  volume: number;
  change: number;
  createdAt: string;
  buys: number;
  sells: number;
}

const pools = [
  { address: '11111111111111111111111111111113', baseMint: SOL_MINT, quoteMint: USDC_MINT, reserve: 32_400_000, volume: 54_100_000, change: -1.53, createdAt: '2024-04-12T09:21:00Z', buys: 9_482, sells: 9_085 },
  { address: '11111111111111111111111111111114', baseMint: JUP_MINT, quoteMint: SOL_MINT, reserve: 8_400_000, volume: 2_342_000, change: 2.05, createdAt: '2024-06-15T12:00:00Z', buys: 1_024, sells: 987 },
  { address: '11111111111111111111111111111115', baseMint: BONK_MINT, quoteMint: SOL_MINT, reserve: 3_800_000, volume: 1_150_000, change: 7.35, createdAt: '2025-07-16T04:55:00Z', buys: 2_400, sells: 1_920 },
  { address: '11111111111111111111111111111116', baseMint: WIF_MINT, quoteMint: USDC_MINT, reserve: 1_230_000, volume: 880_000, change: -8.15, createdAt: '2026-11-28T15:35:00Z', buys: 457, sells: 529 },
  { address: '11111111111111111111111111111117', baseMint: NVDAX_MINT, quoteMint: USDC_MINT, reserve: 1_780_000, volume: 910_000, change: 1.23, createdAt: '2025-11-07T11:05:00Z', buys: 385, sells: 341 },
  { address: '11111111111111111111111111111118', baseMint: SNAPSHOT_TRAP_MINT, quoteMint: SOL_MINT, reserve: 76, volume: 85, change: 281.5, createdAt: '2026-12-01T19:50:00Z', buys: 84, sells: 1 },
] as const satisfies readonly PoolFixture[];

export function fixtureMarket(mint: string) {
  const asset = assets[mint];
  if (!asset) return { data: null };
  const token = resolveToken(mint);
  return {
    data: {
      attributes: {
        address: mint, name: token.name, symbol: token.symbol, decimals: asset.decimals,
        price_usd: String(asset.price), market_cap_usd: String(asset.cap),
        fdv_usd: asset.supply === '0' ? null : String(asset.price * Number(asset.supply) / 10 ** asset.decimals),
        volume_usd: { h24: String(asset.volume) },
      },
    },
  };
}

function fixturePool(pool: PoolFixture) {
  const base = resolveToken(pool.baseMint);
  const quote = resolveToken(pool.quoteMint);
  return {
    id: 'solana_' + pool.address,
    type: 'pool',
    attributes: {
      address: pool.address,
      name: base.symbol + ' / ' + quote.symbol,
      reserve_in_usd: String(pool.reserve),
      pool_created_at: pool.createdAt,
      price_change_percentage: { h24: String(pool.change) },
      volume_usd: { h24: String(pool.volume) },
      transactions: { h24: { buys: pool.buys, sells: pool.sells } },
    },
    relationships: {
      base_token: { data: { id: 'solana_' + pool.baseMint, type: 'token' } },
      quote_token: { data: { id: 'solana_' + pool.quoteMint, type: 'token' } },
    },
  };
}

export function fixtureTopPools(mint: string) {
  return { data: pools.filter(pool => pool.baseMint === mint || pool.quoteMint === mint).map(fixturePool) };
}

export function fixtureDiscovery(kind: 'new' | 'trending') {
  const ordered = kind === 'new' ? [pools[3], pools[5], pools[4], pools[2]] : [pools[2], pools[1], pools[5], pools[4]];
  return { data: ordered.map(fixturePool) };
}

export function fixtureOhlcv(address: string, tokenMint?: string) {
  const pool = pools.find(candidate => candidate.address === address);
  const token = pool && (tokenMint === pool.quoteMint ? pool.quoteMint : pool.baseMint);
  const price = token ? assets[token]?.price : undefined;
  const closeFactors = [1, 0.988, 1.004, 0.979, 0.995, 0.981, 1.008, 0.998];
  const data = price === undefined ? [] : closeFactors.map((factor, index) => {
    const close = Number((price * factor).toPrecision(11));
    const open = Number((price * (closeFactors[index + 1] ?? factor)).toPrecision(11));
    return [
      Date.parse(SNAPSHOT_OBSERVED_AT) / 1000 - (index + 1) * 3600,
      open, Math.max(open, close) * 1.002, Math.min(open, close) * 0.998, close, 21000 + 950 * index,
    ];
  });
  return { data: { attributes: { ohlcv_list: data } } };
}

export function fixtureMint(mint: string) {
  const asset = assets[mint];
  if (!asset) return null;
  return {
    mintAuthority: asset.mintAuthority,
    freezeAuthority: asset.freezeAuthority,
    decimals: asset.decimals,
    supply: asset.supply,
    isInitialized: true,
  };
}

export function fixtureLargestAccounts(mint: string) {
  const asset = assets[mint];
  if (!asset) return [];
  const balance = BigInt(asset.supply) * BigInt(asset.concentrationPct) / 1000n;
  return Array.from({ length: 10 }, (_, index) => ({
    address: 'snapshot-account-' + (index + 1),
    amount: balance.toString(),
    decimals: asset.decimals,
  }));
}

export function fixtureAccountOwners(
  mint: string, accounts: { amount: string; decimals: number }[],
): Record<string, unknown>[] {
  const keys = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  return accounts.map((account, index) => ({
    mint,
    owner: '1'.repeat(31) + keys[index % keys.length],
    tokenAmount: { amount: account.amount, decimals: account.decimals },
  }));
}

export function fixtureEquity(symbol: string) {
  return {
    chart: {
      result: symbol === 'NVDA' ? [{
        meta: {
          symbol,
          currency: 'USD',
          regularMarketPrice: 145,
          regularMarketTime: Date.parse(SNAPSHOT_OBSERVED_AT) / 1000 - 60,
          currentTradingPeriod: {
            regular: { start: Date.parse(SNAPSHOT_OBSERVED_AT) / 1000 - 3600, end: Date.parse(SNAPSHOT_OBSERVED_AT) / 1000 + 3600 },
          },
        },
      }] : [],
    },
  };
}
