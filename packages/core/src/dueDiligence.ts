import type { DataContext } from './data.js';
import type { CitationRecord, Grounded } from './evidence.js';
import { available, calculate, cite, finite, formatNumber, issuerEvidence, lineage, localPolicy, mostLiquidPool, poolAgeHours } from './policyEvidence.js';
import { ddInputSchema, type TokenDueDiligenceInput } from './schemas.js';
import { resolveToken, SOL_MINT } from './tokens.js';

export type DueDiligenceStep = 'fetch_onchain_mint' | 'fetch_token_market' | 'fetch_top_pools'
  | 'fetch_ohlcv_volatility' | 'synthesize_grounded_memo';

export interface DueDiligenceStepEvent {
  step: DueDiligenceStep;
  status: 'running' | 'complete' | 'unavailable';
  citationIds: string[];
  message?: string;
}

type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN' | 'NOT_APPLICABLE';

interface RiskEntry {
  factor: string;
  level: RiskLevel;
  finding: string;
  citationIds: string[];
}

export interface TokenDueDiligenceResult {
  mode: DataContext['mode'];
  token: { mint: string; symbol?: string; name?: string };
  memo: { title: string; summary: string; findings: string[] };
  riskMatrix: RiskEntry[];
  trace: DueDiligenceStepEvent[];
  citations: Record<string, CitationRecord>;
}

const DD_THRESHOLDS = {
  thinLiquidityUsd: 25_000,
  lowLiquidityUsd: 100_000,
  concentratedPct: 40,
  highlyConcentratedPct: 65,
  elevatedHourlyVolatilityPct: 5,
  extremeHourlyVolatilityPct: 15,
};

export async function runTokenDueDiligence(
  request: TokenDueDiligenceInput,
  context: DataContext,
  onStep?: (event: DueDiligenceStepEvent) => void,
): Promise<TokenDueDiligenceResult> {
  const { token: identifier } = ddInputSchema.parse(request);
  const token = resolveToken(identifier);
  const trace: DueDiligenceStepEvent[] = [];
  const complete = (step: DueDiligenceStep, status: 'complete' | 'unavailable', citationIds: string[], message?: string) => {
    const event = { step, status, citationIds, message };
    trace.push(event);
    onStep?.(event);
  };
  const begin = (step: DueDiligenceStep) => onStep?.({ step, status: 'running', citationIds: [] });
  const load = async <T>(step: DueDiligenceStep, fetchData: () => Promise<Grounded<T>>, unavailableMessage: string) => {
    begin(step);
    let errors: string[] = [];
    const data = await available(fetchData, (ids) => { errors = ids; });
    complete(step, data ? 'complete' : 'unavailable', data?.citationIds ?? errors, data ? undefined : unavailableMessage);
    return data;
  };

  begin('fetch_onchain_mint');
  const mintErrors: string[] = [];
  const onRpcError = (ids: string[]) => mintErrors.push(...ids);
  const mint = await available(() => context.solana.fetchMint(token.mint), onRpcError);
  const holders = mint && token.mint !== SOL_MINT
    ? await available(() => context.solana.fetchHolderConcentration(token.mint, mint), onRpcError) : null;
  complete('fetch_onchain_mint', mint ? 'complete' : 'unavailable', lineage(mint, holders, { citationIds: mintErrors }), !mint
    ? 'Solana mint data was unavailable.' : !holders && token.mint !== SOL_MINT ? 'Mint verified. Holder concentration was unavailable.' : undefined);
  const market = await load('fetch_token_market', () => context.coinGecko.fetchTokenMarket(token.mint),
    'CoinGecko token market data was unavailable.');
  const pools = await load('fetch_top_pools', () => context.coinGecko.fetchTopPools(token.mint),
    'CoinGecko pool data was unavailable.');
  const topPool = mostLiquidPool(pools?.value);
  const poolEvidence = topPool ?? pools;
  begin('fetch_ohlcv_volatility');
  let candleErrors: string[] = [];
  const candles = topPool
    ? await available(() => context.coinGecko.fetchOhlcv(topPool.address, token.mint), (ids) => { candleErrors = ids; }) : null;
  const sorted = [...(candles?.value ?? [])].sort((left, right) => left.timestamp - right.timestamp);
  const returns = sorted.slice(1).flatMap((candle, index) => {
    const prior = sorted[index];
    if (!prior || candle.timestamp - prior.timestamp !== 3600 || candle.close <= 0 || prior.close <= 0) return [];
    return [Math.log(candle.close / prior.close) * 100];
  });
  let volatilityValue: number | null = null;
  if (returns.length > 1) {
    const average = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const variance = returns.reduce((sum, value) => sum + (value - average) ** 2, 0) / (returns.length - 1);
    volatilityValue = finite(Math.sqrt(variance));
  }
  const volatility = calculate(context, 'due-diligence', 'hourlyVolatilityPct',
    'sample standard deviation of hourly close-to-close log returns, expressed as percentage points',
    volatilityValue, lineage(candles, poolEvidence, { citationIds: candleErrors }));
  complete('fetch_ohlcv_volatility', volatilityValue === null ? 'unavailable' : 'complete', lineage(volatility),
    volatilityValue === null ? 'There were too few consecutive hourly prices to calculate volatility.' : undefined);

  begin('synthesize_grounded_memo');
  const policy = localPolicy(context, 'due-diligence', DD_THRESHOLDS);
  const issuer = issuerEvidence(context, token);
  const findings: string[] = [];
  const riskMatrix: RiskEntry[] = [];
  const add = (factor: string, level: RiskLevel, message: string, citationIds: string[]) => {
    const finding = citationIds.length ? message + ' ' + cite(citationIds) : message;
    riskMatrix.push({ factor, level, finding, citationIds });
  };
  const fact = (text: string, ids: string[]) => findings.push(text + ' ' + cite(ids));

  if (mint) {
    fact('Mint precision is ' + formatNumber(mint.value.decimals) + ' decimals and reported raw SPL supply is ' +
      BigInt(mint.value.supply).toLocaleString('en-US') + ' base units.', mint.citationIds);
    const { mintAuthority, freezeAuthority } = mint.value;
    if (mintAuthority === null && freezeAuthority === null) {
      add('Onchain mint and freeze controls', 'LOW', 'Solana reports revoked mint and freeze authorities.', lineage(mint));
    } else if (issuer && (mintAuthority === null || mintAuthority === issuer.value.mintAuthority)
      && (freezeAuthority === null || freezeAuthority === issuer.value.freezeAuthority)) {
      add('Onchain mint and freeze controls', 'MEDIUM', 'Active controls match the registered issuer authority addresses.', lineage(mint, issuer));
    } else {
      add('Onchain mint and freeze controls', 'HIGH', 'At least one active authority lacks a matching registered issuer control.', lineage(mint, issuer));
    }
  } else {
    add('Onchain mint and freeze controls', 'UNKNOWN', 'Solana mint and freeze controls could not be verified.', mintErrors);
  }
  if (market) {
    for (const [label, value] of [
      ['Market price', market.value.priceUsd], ['Market capitalization', market.value.marketCapUsd],
      ['Fully diluted valuation', market.value.fdvUsd], ['Reported daily token volume', market.value.volume24hUsd],
    ] as const) {
      if (value !== null) fact(label + ' is $' + formatNumber(value) + '.', market.citationIds);
    }
  }
  if (topPool) {
    const asOf = context.now();
    const age = calculate(context, 'due-diligence', 'poolAgeHours', '(evaluation time − pool creation time) ÷ milliseconds per hour',
      poolAgeHours(topPool.createdAt, asOf), lineage(topPool), { asOf: asOf.toISOString() });
    if (topPool.volume24hUsd !== null) {
      fact('The most liquid observed pool reports $' + formatNumber(topPool.volume24hUsd) + ' in daily volume.', topPool.citationIds);
    }
    if (age.value !== null) fact('The most liquid observed pool is ' + formatNumber(age.value) + ' hours old.', age.citationIds);
  }
  const liquidity = topPool?.liquidityUsd ?? null;
  add('Pool liquidity', liquidity === null ? 'UNKNOWN'
    : liquidity < DD_THRESHOLDS.thinLiquidityUsd ? 'HIGH' : liquidity < DD_THRESHOLDS.lowLiquidityUsd ? 'MEDIUM' : 'LOW',
  liquidity === null ? 'Pool liquidity could not be verified.'
    : 'The most liquid observed pool reports $' + formatNumber(liquidity) + ' in liquidity.', lineage(poolEvidence, policy));
  const concentration = holders?.value.top10Pct ?? null;
  add('Sampled owner concentration', token.mint === SOL_MINT ? 'NOT_APPLICABLE' : concentration === null ? 'UNKNOWN'
    : concentration > DD_THRESHOLDS.highlyConcentratedPct ? 'HIGH'
      : concentration > DD_THRESHOLDS.concentratedPct ? 'MEDIUM' : 'LOW',
  concentration === null ? (token.mint === SOL_MINT
    ? 'Wrapped SOL is the native mint. SPL supply concentration does not apply.' : 'Owner concentration could not be estimated from the available token accounts.')
    : 'The largest observed owners hold at least ' + formatNumber(concentration) + '% of reported supply based on the sampled token accounts.',
  lineage(holders, mint, policy));
  add('Hourly return volatility', volatilityValue === null ? 'UNKNOWN'
    : volatilityValue > DD_THRESHOLDS.extremeHourlyVolatilityPct ? 'HIGH'
      : volatilityValue > DD_THRESHOLDS.elevatedHourlyVolatilityPct ? 'MEDIUM' : 'LOW',
  volatilityValue === null ? 'Consecutive hourly prices were unavailable.'
    : 'Observed hourly return volatility is ' + formatNumber(volatilityValue) + '%.', lineage(volatility, policy));
  if (issuer) add('Issuer classification', 'MEDIUM', 'The verified issuer registry classifies this mint as a tokenized equity.', lineage(issuer));

  const summary = riskMatrix.some((entry) => entry.level === 'HIGH')
    ? 'The collected evidence identifies material risks. Review the risk matrix and underlying records.'
    : riskMatrix.some((entry) => entry.level === 'UNKNOWN')
      ? 'Some risk checks lack sufficient evidence. Review the unavailable checks before relying on this memo.'
      : 'The workflow completed. Review the risk matrix and source records for each observation.';
  complete('synthesize_grounded_memo', 'complete', lineage(market, mint, holders, poolEvidence, volatility, issuer, policy));
  return {
    mode: context.mode,
    token: { mint: token.mint, symbol: market?.value.symbol ?? token.symbol, name: market?.value.name ?? token.name },
    memo: { title: 'Grounded token due diligence', summary, findings },
    riskMatrix,
    trace,
    citations: context.evidence.map(),
  };
}

