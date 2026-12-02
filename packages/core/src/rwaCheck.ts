import type { DataContext } from './data.js';
import type { CitationRecord, Grounded } from './evidence.js';
import type { TriggeredRule, Verdict } from './guardrail.js';
import { available, calculate, cite, exceedsLimit, finite, formatNumber, issuerEvidence, lineage, localPolicy, mostLiquidPool } from './policyEvidence.js';
import { rwaInputSchema, type RwaInput } from './schemas.js';
import { resolveToken } from './tokens.js';

const RWA_POLICY = {
  warnAbsoluteParityDeviationPct: 2,
  maxAbsoluteParityDeviationPct: 5,
  minLiquidityUsd: 25_000,
  warnLiquidityUsd: 100_000,
  maxReferenceAgeHours: 96,
};

export interface RwaCheckResult {
  mode: DataContext['mode'];
  verdict: Verdict;
  token: { mint: string; symbol?: string };
  issuer: string | null;
  underlyingSymbol: string | null;
  issuerExemption: boolean;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  onchainPriceUsd: number | null;
  referencePriceUsd: number | null;
  expectedTokenPriceUsd: number | null;
  referenceAsOf: string | null;
  referenceMarketState: string | null;
  parityDeviationPct: number | null;
  topPoolLiquidityUsd: number | null;
  volume24hUsd: number | null;
  triggeredRules: TriggeredRule[];
  grounding: Record<string, string[]>;
  citations: Record<string, CitationRecord>;
}

export async function evaluateRwaToken(request: RwaInput, context: DataContext): Promise<RwaCheckResult> {
  const token = resolveToken(rwaInputSchema.parse(request).token);
  const issuer = issuerEvidence(context, token);
  const policy = localPolicy(context, 'rwa', RWA_POLICY);
  const requestId = context.evidence.record({
    source: 'GeckoGuard Request',
    endpoint: 'geckoguard://request/rwa-check',
    jsonPath: '$.token',
    rawExcerpt: { token: request.token, resolvedMint: token.mint },
  });
  const requestEvidence = { citationIds: [requestId] };
  const errors = new Map<string, { citationIds: string[] }>();
  const load = <T>(field: string, fetchData: () => Promise<Grounded<T>>) =>
    available(fetchData, (citationIds) => { errors.set(field, { citationIds }); });
  const [mint, market, pools, reference] = issuer ? await Promise.all([
    load('mint', () => context.solana.fetchMint(token.mint)),
    load('market', () => context.coinGecko.fetchTokenMarket(token.mint)),
    load('pool', () => context.coinGecko.fetchTopPools(token.mint)),
    load('reference', () => context.coinGecko.fetchEquityReference(issuer.value.underlyingSymbol)),
  ]) : [null, null, null, null];
  const topPool = mostLiquidPool(pools?.value);
  const poolEvidence = topPool ?? pools ?? errors.get('pool');
  const expected = calculate(context, 'rwa', 'expectedTokenPriceUsd', 'referencePriceUsd × registered underlyingUnitsPerToken',
    reference?.value.priceUsd != null && reference.value.priceUsd > 0 && issuer
      ? finite(reference.value.priceUsd * issuer.value.underlyingUnitsPerToken) : null, lineage(reference, issuer, errors.get('reference')));
  const onchainPrice = market?.value.priceUsd ?? null;
  const deviation = calculate(context, 'rwa', 'parityDeviationPct',
    '(onchainPriceUsd − expectedTokenPriceUsd) ÷ expectedTokenPriceUsd × 100',
    onchainPrice !== null && onchainPrice > 0 && expected.value !== null && expected.value > 0
      ? finite((onchainPrice / expected.value - 1) * 100) : null, lineage(market, expected, errors.get('market')));
  const asOf = context.now();
  const referenceAge = calculate(context, 'rwa', 'referenceAgeHours',
    '(evaluation time − reference timestamp) ÷ milliseconds per hour',
    reference?.value.asOf ? finite((asOf.getTime() - Date.parse(reference.value.asOf)) / 3_600_000) : null,
    lineage(reference, errors.get('reference')), { asOf: asOf.toISOString() });
  const liquidity = topPool?.liquidityUsd ?? null;

  const rules: TriggeredRule[] = [];
  const add = (code: string, severity: TriggeredRule['severity'], message: string, bases: Array<Grounded<unknown> | { citationIds: string[] } | null | undefined>) => {
    const citationIds = lineage(policy, ...bases);
    rules.push({ code, severity, message: message + ' ' + cite(citationIds), citationIds });
  };
  let issuerExemption = false;
  if (!issuer) {
    add('UNVERIFIED_ISSUER', 'BLOCK', 'The exact Solana mint is absent from the verified tokenized asset registry.', [requestEvidence]);
  } else {
    if (!mint) {
      add('MINT_UNAVAILABLE', 'BLOCK', 'Solana mint controls could not be verified.', [issuer, errors.get('mint')]);
    } else {
      const { mintAuthority, freezeAuthority } = mint.value;
      const mismatch = (mintAuthority !== null && mintAuthority !== issuer.value.mintAuthority)
        || (freezeAuthority !== null && freezeAuthority !== issuer.value.freezeAuthority);
      if (mismatch) {
        add('ISSUER_CONTROL_CHANGED', 'BLOCK', 'An active onchain authority differs from the registered issuer control.', [mint, issuer]);
      } else {
        issuerExemption = mintAuthority !== null || freezeAuthority !== null;
      }
    }
    if (deviation.value === null) {
      add('PARITY_UNAVAILABLE', 'BLOCK', 'A comparable token or equity price was unavailable.', [deviation]);
    } else {
      const absoluteDeviation = Math.abs(deviation.value);
      const outsideMax = exceedsLimit(absoluteDeviation, RWA_POLICY.maxAbsoluteParityDeviationPct, 100);
      const limit = outsideMax ? RWA_POLICY.maxAbsoluteParityDeviationPct : RWA_POLICY.warnAbsoluteParityDeviationPct;
      if (exceedsLimit(absoluteDeviation, limit, 100)) {
        add('PARITY_DEVIATION', outsideMax ? 'BLOCK' : 'WARN',
          'Absolute parity deviation of ' + formatNumber(absoluteDeviation) + '% exceeds ' + formatNumber(limit) + '%.', [deviation]);
      }
    }
    if (referenceAge.value === null || referenceAge.value < 0) {
      add('REFERENCE_TIME_UNVERIFIED', 'BLOCK', 'The equity reference timestamp could not be verified.', [referenceAge]);
    } else if (referenceAge.value > RWA_POLICY.maxReferenceAgeHours) {
      add('STALE_REFERENCE', 'BLOCK', 'The equity reference is ' + formatNumber(referenceAge.value)
        + ' hours old and exceeds ' + formatNumber(RWA_POLICY.maxReferenceAgeHours) + ' hours.', [referenceAge]);
    } else if (reference?.value.marketState !== 'REGULAR') {
      add('EQUITY_SESSION_CLOSED', 'WARN', 'Parity uses the last available regular-session equity price.', [reference]);
    }
    if (liquidity === null) {
      add('LIQUIDITY_UNAVAILABLE', 'BLOCK', 'Onchain pool liquidity could not be verified.', [poolEvidence]);
    } else if (liquidity < RWA_POLICY.warnLiquidityUsd) {
      const severity = liquidity < RWA_POLICY.minLiquidityUsd ? 'BLOCK' : 'WARN';
      const limit = severity === 'BLOCK' ? RWA_POLICY.minLiquidityUsd : RWA_POLICY.warnLiquidityUsd;
      add('THIN_LIQUIDITY', severity, 'Top pool liquidity of $' + formatNumber(liquidity) + ' falls below $'
        + formatNumber(limit) + '.', [poolEvidence]);
    }
  }

  return {
    mode: context.mode,
    verdict: rules.some((rule) => rule.severity === 'BLOCK') ? 'BLOCK' : rules.length ? 'WARN' : 'ALLOW',
    token: { mint: token.mint, symbol: market?.value.symbol ?? token.symbol },
    issuer: issuer?.value.name ?? null,
    underlyingSymbol: issuer?.value.underlyingSymbol ?? null,
    issuerExemption,
    mintAuthority: mint?.value.mintAuthority ?? null,
    freezeAuthority: mint?.value.freezeAuthority ?? null,
    onchainPriceUsd: onchainPrice,
    referencePriceUsd: reference?.value.priceUsd ?? null,
    expectedTokenPriceUsd: expected.value,
    referenceAsOf: reference?.value.asOf ?? null,
    referenceMarketState: reference?.value.marketState ?? null,
    parityDeviationPct: deviation.value,
    topPoolLiquidityUsd: liquidity,
    volume24hUsd: topPool?.volume24hUsd ?? null,
    triggeredRules: rules,
    grounding: {
      issuer: lineage(issuer),
      issuerExemption: lineage(mint, issuer, policy),
      mintAuthority: lineage(mint),
      freezeAuthority: lineage(mint),
      onchainPriceUsd: lineage(market),
      referencePriceUsd: lineage(reference),
      expectedTokenPriceUsd: expected.citationIds,
      referenceAsOf: lineage(reference),
      referenceMarketState: lineage(reference),
      parityDeviationPct: deviation.citationIds,
      topPoolLiquidityUsd: lineage(poolEvidence),
      volume24hUsd: lineage(poolEvidence),
    },
    citations: context.evidence.map(),
  };
}

