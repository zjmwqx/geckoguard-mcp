import type { Pool } from './coingecko.js';
import type { DataContext } from './data.js';
import { ProviderError, type Grounded } from './evidence.js';
import type { TokenIdentity } from './tokens.js';

export const formatNumber = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 8 }).format;

export function cite(ids: readonly string[]): string {
  return [...new Set(ids)].map((id) => '[' + id + ']').join(' ');
}

export function lineage(...evidence: Array<{ citationIds: string[] } | null | undefined>): string[] {
  return [...new Set(evidence.flatMap((item) => item?.citationIds ?? []))];
}

export function finite(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

export function exceedsLimit(value: number, limit: number, scale = 1): boolean {
  const tolerance = Number.EPSILON * Math.max(scale, Math.abs(value), Math.abs(limit)) * 8;
  return value - limit > tolerance;
}

export function calculate<T>(
  context: DataContext,
  workflow: string,
  field: string,
  formula: string,
  value: T,
  inputs: string[],
  operands?: object,
): Grounded<T> {
  const id = context.evidence.record({
    source: 'GeckoGuard Calculation',
    endpoint: 'geckoguard://calculations/' + workflow,
    jsonPath: '$.value',
    rawExcerpt: { field, value, formula, inputCitationIds: inputs, ...(operands ? { operands } : {}) },
  });
  return { value, citationIds: [...new Set([...inputs, id])] };
}

export function localPolicy<T extends object>(context: DataContext, name: string, defaults: T, overrides?: Partial<T>): Grounded<T> {
  const supplied = Object.fromEntries(Object.entries(overrides ?? {}).filter(([, value]) => value !== undefined));
  const rawExcerpt = { defaults, overrides: supplied, effective: { ...defaults, ...supplied } };
  const id = context.evidence.record({
    source: 'GeckoGuard Policy',
    endpoint: 'geckoguard://policy/' + name,
    jsonPath: '$.effective',
    rawExcerpt,
  });
  return { value: rawExcerpt.effective, citationIds: [id] };
}

export function issuerEvidence(context: DataContext, token: TokenIdentity): Grounded<NonNullable<TokenIdentity['issuer']>> | null {
  if (!token.issuer) return null;
  const issuer = token.issuer;
  const officialAddress = context.evidence.record({
    source: 'Issuer registry',
    endpoint: issuer.sourceUrl,
    fetchedAt: issuer.sourceCheckedAt,
    jsonPath: issuer.sourceJsonPath,
    rawExcerpt: token.mint,
  });
  const localProfile = context.evidence.record({
    source: 'GeckoGuard Policy',
    endpoint: 'geckoguard://registry/rwa',
    jsonPath: '$.entry',
    rawExcerpt: {
      entry: {
        mint: token.mint,
        issuer: issuer.name,
        underlyingSymbol: issuer.underlyingSymbol,
        underlyingUnitsPerToken: issuer.underlyingUnitsPerToken,
        mintAuthority: issuer.mintAuthority,
        freezeAuthority: issuer.freezeAuthority,
      },
      sourceBackingText: issuer.sourceBackingText,
      officialMintCitationId: officialAddress,
    },
  });
  return { value: issuer, citationIds: [officialAddress, localProfile] };
}

export function mostLiquidPool(pools: Pool[] | undefined): Pool | null {
  return pools?.reduce<Pool | null>((best, candidate) => (
    best === null || (candidate.liquidityUsd ?? -1) > (best.liquidityUsd ?? -1) ? candidate : best
  ), null) ?? null;
}

export function poolAgeHours(createdAt: string | null, asOf: Date): number | null {
  if (!createdAt) return null;
  const hours = (asOf.getTime() - Date.parse(createdAt)) / 3_600_000;
  return hours >= 0 ? finite(hours) : null;
}

export async function available<T>(request: () => Promise<Grounded<T>>, onUnavailable?: (citationIds: string[]) => void): Promise<Grounded<T> | null> {
  try {
    return await request();
  } catch (error) {
    onUnavailable?.(error instanceof ProviderError ? error.citationIds : []);
    return null;
  }
}

