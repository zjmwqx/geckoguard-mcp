import { PublicKey } from '@solana/web3.js';

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const BONK_MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
export const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
export const WIF_MINT = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
export const NVDAX_MINT = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
export const SNAPSHOT_TRAP_MINT = '11111111111111111111111111111112';

export interface TokenIssuer {
  name: string;
  underlyingSymbol: string;
  underlyingUnitsPerToken: number;
  sourceUrl: string;
  sourceJsonPath: string;
  sourceBackingText: string;
  sourceCheckedAt: string;
  mintAuthority: string;
  freezeAuthority: string;
}

export interface TokenIdentity {
  mint: string;
  symbol?: string;
  name?: string;
  coinGeckoId?: string;
  issuer?: TokenIssuer;
}

const nvdaIssuer: TokenIssuer = Object.freeze({
  name: 'xStocks',
  underlyingSymbol: 'NVDA',
  underlyingUnitsPerToken: 1,
  sourceUrl: 'https://xstocks.com/products',
  sourceJsonPath: '$.props.pageProps.products[?(@.slug == "nvidia-xstock")].addresses.solana',
  sourceBackingText: 'View our full range of xStocks tokenized equities and ETFs. 1:1 backed, compliant, and DeFi-ready.',
  sourceCheckedAt: '2026-12-02T12:43:42.477Z',
  // Pinned Solana authorities for the exact mint in the official xStocks catalog.
  mintAuthority: '7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj',
  freezeAuthority: 'JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs',
});

export const TOKEN_PRESETS: readonly TokenIdentity[] = Object.freeze([
  { mint: SOL_MINT, symbol: 'SOL', name: 'Solana', coinGeckoId: 'solana' },
  { mint: BONK_MINT, symbol: 'BONK', name: 'Bonk', coinGeckoId: 'bonk' },
  { mint: JUP_MINT, symbol: 'JUP', name: 'Jupiter', coinGeckoId: 'jupiter-exchange-solana' },
  { mint: WIF_MINT, symbol: 'WIF', name: 'dogwifhat', coinGeckoId: 'dogwifcoin' },
  { mint: NVDAX_MINT, symbol: 'NVDAx', name: 'NVIDIA xStock', coinGeckoId: 'nvidia-xstock', issuer: nvdaIssuer },
  { mint: USDC_MINT, symbol: 'USDC', name: 'USD Coin', coinGeckoId: 'usd-coin' },
].map(token => Object.freeze(token)));

const snapshotTrap: TokenIdentity = Object.freeze({
  mint: SNAPSHOT_TRAP_MINT, symbol: 'TRAP', name: 'Snapshot Trap',
});

export function resolveToken(input: string): TokenIdentity {
  const candidate = input.trim();
  const normalized = candidate.toLowerCase();
  const preset = TOKEN_PRESETS.find(token => token.mint === candidate || token.symbol?.toLowerCase() === normalized);
  if (preset) return preset;
  if (candidate === snapshotTrap.mint || normalized === 'trap') return snapshotTrap;

  try {
    const mint = new PublicKey(candidate).toBase58();
    if (mint === candidate) return { mint };
  } catch {
    // Return a single validation message regardless of the malformed address.
  }
  throw new Error('Enter a Solana mint address or a supported ticker.');
}
