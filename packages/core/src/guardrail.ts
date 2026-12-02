import type { DataContext } from './data.js';
import type { CitationRecord, Grounded } from './evidence.js';
import { available, calculate, cite, exceedsLimit, finite, formatNumber, issuerEvidence, lineage, localPolicy, mostLiquidPool, poolAgeHours } from './policyEvidence.js';
import { swapInputSchema, type SwapInput } from './schemas.js';
import { resolveToken, SOL_MINT } from './tokens.js';

export const DEFAULT_SWAP_POLICY = {
  warnQuoteDeviationBps: 100,
  maxQuoteDeviationBps: 300,
  warnLiquidityImpactPct: 0.5,
  maxLiquidityImpactPct: 2,
  minPoolAgeHours: 1,
  warnPoolAgeHours: 24,
  minVolume24hUsd: 5_000,
  warnVolume24hUsd: 25_000,
  warnTopHolderConcentrationPct: 40,
  maxTopHolderConcentrationPct: 65,
};

const RISK_WEIGHTS = { WARN: 20, BLOCK: 70 };
type Severity = keyof typeof RISK_WEIGHTS;
export type Verdict = 'ALLOW' | Severity;

export interface TriggeredRule {
  code: string;
  severity: Severity;
  message: string;
  citationIds: string[];
}

export interface SwapGuardrailResult {
  mode: DataContext['mode'];
  verdict: Verdict;
  riskScore: number;
  quoteDeviationBps: number | null;
  liquidityImpactPct: number | null;
  recommendedMaxSafeTradeUsd: number;
  tradeSizeUsd: number | null;
  topPoolLiquidityUsd: number | null;
  inputPriceUsd: number | null;
  outputPriceUsd: number | null;
  expectedAmountOut: number | null;
  poolAgeHours: number | null;
  volume24hUsd: number | null;
  topHolderConcentrationPct: number | null;
  rwaIssuerExemption: string | null;
  triggeredRules: TriggeredRule[];
  grounding: Record<string, string[]>;
  citations: Record<string, CitationRecord>;
}

export async function evaluateSwapGuardrail(request: SwapInput, context: DataContext): Promise<SwapGuardrailResult> {
  const input = swapInputSchema.parse(request);
  const inputToken = resolveToken(input.inputMint);
  const outputToken = resolveToken(input.outputMint);
  const policy = localPolicy(context, 'swap', { ...DEFAULT_SWAP_POLICY, riskWeights: RISK_WEIGHTS, maxRiskScore: 100 }, input.policy);
  const thresholds = policy.value;
  const requestId = context.evidence.record({
    source: 'GeckoGuard Request',
    endpoint: 'geckoguard://request/check-swap',
    jsonPath: '$',
    rawExcerpt: input,
  });
  const quoteEvidence = { citationIds: [requestId] };
  const errors = new Map<string, { citationIds: string[] }>();
  const load = <T>(field: string, fetchData: () => Promise<Grounded<T>>) =>
    available(fetchData, (citationIds) => { errors.set(field, { citationIds }); });
  const [inputMarket, outputMarket, outputPools, inputMint, outputMint] = await Promise.all([
    load('inputMarket', () => context.coinGecko.fetchTokenMarket(inputToken.mint)),
    load('outputMarket', () => context.coinGecko.fetchTokenMarket(outputToken.mint)),
    load('pool', () => context.coinGecko.fetchTopPools(outputToken.mint)),
    load('inputMint', () => context.solana.fetchMint(inputToken.mint)),
    load('outputMint', () => context.solana.fetchMint(outputToken.mint)),
  ]);
  const holders = outputMint && outputToken.mint !== SOL_MINT
    ? await load('holders', () => context.solana.fetchHolderConcentration(outputToken.mint, outputMint)) : null;

  const topPool = mostLiquidPool(outputPools?.value);
  const poolEvidence = topPool ?? outputPools ?? errors.get('pool');
  const asOf = context.now();
  const issuer = issuerEvidence(context, outputToken);

  const inputPriceUsd = inputMarket?.value.priceUsd ?? null;
  const outputPriceUsd = outputMarket?.value.priceUsd ?? null;
  const tradeSize = calculate(context, 'swap', 'tradeSizeUsd', 'amountIn × inputPriceUsd',
    inputPriceUsd !== null && inputPriceUsd > 0 ? finite(input.amountIn * inputPriceUsd) : null,
    lineage(quoteEvidence, inputMarket, errors.get('inputMarket')));
  const expectedAmount = calculate(context, 'swap', 'expectedAmountOut', 'tradeSizeUsd ÷ outputPriceUsd',
    tradeSize.value !== null && outputPriceUsd !== null && outputPriceUsd > 0
      ? finite(tradeSize.value / outputPriceUsd) : null, lineage(tradeSize, outputMarket, errors.get('outputMarket')));
  const quoteDeviation = calculate(context, 'swap', 'quoteDeviationBps',
    '(expectedAmountOut − quotedAmountOut) ÷ expectedAmountOut × 10000',
    expectedAmount.value !== null && expectedAmount.value > 0
      ? finite((expectedAmount.value - input.quotedAmountOut) / expectedAmount.value * 10_000) : null,
    lineage(expectedAmount, quoteEvidence));
  const liquidityUsd = topPool?.liquidityUsd ?? null;
  const liquidityImpact = calculate(context, 'swap', 'liquidityImpactPct', 'tradeSizeUsd ÷ topPoolLiquidityUsd × 100',
    tradeSize.value !== null && liquidityUsd !== null && liquidityUsd > 0
      ? finite(tradeSize.value / liquidityUsd * 100) : null, lineage(tradeSize, poolEvidence));
  const age = calculate(context, 'swap', 'poolAgeHours', '(evaluation time − pool creation time) ÷ milliseconds per hour',
    poolAgeHours(topPool?.createdAt ?? null, asOf), lineage(poolEvidence), { asOf: asOf.toISOString() });
  const volume = topPool?.volume24hUsd ?? null;
  const concentration = holders?.value.top10Pct ?? null;

  const rules: TriggeredRule[] = [];
  const add = (code: string, severity: Severity, message: string, ids: string[]) => {
    rules.push({ code, severity, message: message + ' ' + cite(ids), citationIds: ids });
  };
  const band = (
    code: string,
    label: string,
    measure: Grounded<number | null>,
    direction: 'maximum' | 'minimum',
    warn: number,
    block: number,
    unit: string,
  ) => {
    const ids = lineage(measure, policy);
    if (measure.value === null) {
      add(code + '_UNAVAILABLE', 'BLOCK', label + ' could not be verified.', ids);
      return;
    }
    const observed = measure.value;
    const unitScale = unit === ' bps' ? 10_000 : 1;
    const exceeds = (limit: number): boolean => direction === 'maximum'
      ? exceedsLimit(observed, limit, unitScale) : exceedsLimit(limit, observed, unitScale);
    const warnLimit = direction === 'maximum' ? Math.min(warn, block) : Math.max(warn, block);
    const severity = exceeds(block) ? 'BLOCK' : exceeds(warnLimit) ? 'WARN' : null;
    if (severity) {
      const limit = severity === 'BLOCK' ? block : warnLimit;
      add(code, severity, label + ' is ' + formatNumber(measure.value) + unit + ' against the ' +
        severity.toLowerCase() + ' ' + direction + ' of ' + formatNumber(limit) + unit + '.', ids);
    }
  };
  if (inputToken.mint === outputToken.mint) {
    add('IDENTICAL_MINTS', 'BLOCK', 'The input and output resolve to the same mint.', lineage(quoteEvidence));
  }
  const magnitude = calculate(context, 'swap', 'absoluteQuoteDeviationBps', 'absolute value of quoteDeviationBps',
    quoteDeviation.value === null ? null : Math.abs(quoteDeviation.value), lineage(quoteDeviation));
  band('QUOTE_DEVIATION', 'Absolute quote deviation', magnitude, 'maximum',
    thresholds.warnQuoteDeviationBps, thresholds.maxQuoteDeviationBps, ' bps');

  if (liquidityUsd === 0) {
    add('ZERO_LIQUIDITY', 'BLOCK', 'The most liquid observed output pool has zero reported liquidity.', lineage(poolEvidence, policy));
  } else {
    band('LIQUIDITY_IMPACT', 'Trade size as a share of pool liquidity', liquidityImpact, 'maximum',
      thresholds.warnLiquidityImpactPct, thresholds.maxLiquidityImpactPct, '%');
  }
  band('POOL_AGE', 'Top pool age', age, 'minimum', thresholds.warnPoolAgeHours, thresholds.minPoolAgeHours, ' hours');
  band('LOW_VOLUME', 'Top pool daily volume', { value: volume, citationIds: lineage(poolEvidence) }, 'minimum',
    thresholds.warnVolume24hUsd, thresholds.minVolume24hUsd, ' USD');
  if (outputToken.mint !== SOL_MINT) {
    band('HOLDER_CONCENTRATION', 'Sampled owner concentration',
      { value: concentration, citationIds: lineage(holders, outputMint, errors.get('holders')) },
      'maximum', thresholds.warnTopHolderConcentrationPct, thresholds.maxTopHolderConcentrationPct, '%');
  }
  if (!inputMint) add('INPUT_MINT_UNAVAILABLE', 'BLOCK', 'The input mint could not be verified on Solana.', lineage(quoteEvidence, policy, errors.get('inputMint')));
  let rwaIssuerExemption: string | null = null;
  if (!outputMint) {
    add('OUTPUT_MINT_UNAVAILABLE', 'BLOCK', 'The output mint could not be verified on Solana.', lineage(quoteEvidence, policy, errors.get('outputMint')));
  } else {
    let hasVerifiedAuthority = false;
    let hasUnverifiedAuthority = false;
    for (const [field, name, code] of [
      ['mintAuthority', 'mint', 'UNVERIFIED_MINT_AUTHORITY'],
      ['freezeAuthority', 'freeze', 'UNVERIFIED_FREEZE_AUTHORITY'],
    ] as const) {
      const authority = outputMint.value[field];
      if (authority === null) continue;
      if (issuer && authority === issuer.value[field]) {
        hasVerifiedAuthority = true;
      } else {
        hasUnverifiedAuthority = true;
        add(code, 'BLOCK', 'The output mint has an active ' + name + ' authority without a matching verified issuer control.',
          lineage(outputMint, issuer, policy));
      }
    }
    if (hasVerifiedAuthority && !hasUnverifiedAuthority) rwaIssuerExemption = issuer?.value.name ?? null;
  }

  const verdict = rules.some((rule) => rule.severity === 'BLOCK') ? 'BLOCK' : rules.length ? 'WARN' : 'ALLOW';
  const observations = lineage(inputMarket, outputMarket, inputMint, outputMint, outputPools, holders, issuer, quoteEvidence, policy, ...errors.values());
  const ruleIds = rules.flatMap((rule) => rule.citationIds);
  const riskScore = calculate(context, 'swap', 'riskScore', 'sum of rule severity weights, capped by maxRiskScore',
    Math.min(thresholds.maxRiskScore, rules.reduce((total, rule) => total + thresholds.riskWeights[rule.severity], 0)),
    [...new Set([...observations, ...ruleIds])], { firedRules: rules.map(({ code, severity }) => ({ code, severity })) });
  const recommendedMax = calculate(context, 'swap', 'recommendedMaxSafeTradeUsd',
    'zero under BLOCK, otherwise output pool liquidity × the lower liquidity threshold ÷ 100, rounded down to USD cents',
    verdict === 'BLOCK' || liquidityUsd === null ? 0
      : Math.floor(liquidityUsd * Math.min(thresholds.warnLiquidityImpactPct, thresholds.maxLiquidityImpactPct)) / 100,
    lineage(riskScore, poolEvidence, policy), { verdict });

  return {
    mode: context.mode,
    verdict,
    riskScore: riskScore.value,
    quoteDeviationBps: quoteDeviation.value,
    liquidityImpactPct: liquidityImpact.value,
    recommendedMaxSafeTradeUsd: recommendedMax.value,
    tradeSizeUsd: tradeSize.value,
    topPoolLiquidityUsd: liquidityUsd,
    inputPriceUsd,
    outputPriceUsd,
    expectedAmountOut: expectedAmount.value,
    poolAgeHours: age.value,
    volume24hUsd: volume,
    topHolderConcentrationPct: concentration,
    rwaIssuerExemption,
    triggeredRules: rules,
    grounding: {
      riskScore: riskScore.citationIds,
      quoteDeviationBps: quoteDeviation.citationIds,
      liquidityImpactPct: liquidityImpact.citationIds,
      recommendedMaxSafeTradeUsd: recommendedMax.citationIds,
      tradeSizeUsd: tradeSize.citationIds,
      topPoolLiquidityUsd: lineage(poolEvidence),
      inputPriceUsd: lineage(inputMarket),
      outputPriceUsd: lineage(outputMarket),
      expectedAmountOut: expectedAmount.citationIds,
      poolAgeHours: age.citationIds,
      volume24hUsd: lineage(poolEvidence),
      topHolderConcentrationPct: lineage(holders, outputMint, errors.get('holders')),
      rwaIssuerExemption: lineage(issuer, outputMint),
    },
    citations: context.evidence.map(),
  };
}

