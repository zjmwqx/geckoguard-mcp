import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Pool } from './coingecko.js';
import type { DataContext } from './data.js';
import type { CitationRecord, Grounded } from './evidence.js';
import { available, calculate, cite, finite, formatNumber, issuerEvidence, lineage, localPolicy, poolAgeHours } from './policyEvidence.js';
import { scoutInputSchema, type PoolScoutInput } from './schemas.js';
import type { MintInfo } from './solanaRpc.js';
import { resolveToken } from './tokens.js';

export const DEFAULT_SCOUT_POLICY = {
  minLiquidityUsd: 50_000,
  minVolume24hUsd: 15_000,
  maxPriceShockPct: 45,
  minPoolAgeHours: 2,
  maxWashRatio: 20,
  maxSellSharePct: 95,
  minTradesForPressure: 20,
  riskPointsPerRejection: 25,
  maxRiskScore: 100,
};

type RejectionCode = 'THIN_LIQUIDITY' | 'LOW_VOLUME' | 'UNVERIFIED_MINT_AUTHORITY' | 'UNVERIFIED_FREEZE_AUTHORITY'
  | 'EXTREME_VOLATILITY' | 'WASH_RATIO' | 'POOL_TOO_NEW' | 'SELL_PRESSURE' | 'DATA_UNAVAILABLE';

interface RejectionReason {
  code: RejectionCode;
  message: string;
  citationIds: string[];
}

export interface PoolDecision {
  runId: string;
  loggedAt: string;
  address: string;
  name: string;
  baseMint: string | null;
  decision: 'ACCEPT' | 'REJECT';
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceShockPct: number | null;
  ageHours: number | null;
  washRatio: number | null;
  sellSharePct: number | null;
  riskScore: number;
  rejectionCodes: RejectionCode[];
  reasons: RejectionReason[];
  citationIds: string[];
  grounding: Record<string, string[]>;
}

export interface PoolScoutResult {
  mode: DataContext['mode'];
  status: 'COMPLETE' | 'UNAVAILABLE';
  feed: NonNullable<PoolScoutInput['feed']>;
  brief: string;
  accepted: PoolDecision[];
  rejected: PoolDecision[];
  auditLog: PoolDecision[];
  citations: Record<string, CitationRecord>;
  grounding: Record<string, string[]>;
}

const pendingAppends = new Map<string, Promise<void>>();

async function appendAudit(path: string, batch: string): Promise<void> {
  const fullPath = resolve(path);
  const previous = pendingAppends.get(fullPath) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    await mkdir(dirname(fullPath), { recursive: true });
    await appendFile(fullPath, batch, { encoding: 'utf8', mode: 0o600 });
  });
  pendingAppends.set(fullPath, next);
  try {
    await next;
  } finally {
    if (pendingAppends.get(fullPath) === next) pendingAppends.delete(fullPath);
  }
}

export async function runPoolScout(
  request: PoolScoutInput,
  context: DataContext,
  options: { logPath?: string } = {},
): Promise<PoolScoutResult> {
  const { feed = 'new', limit = 10, policy: overrides } = scoutInputSchema.parse(request);
  const policy = localPolicy(context, 'scout', DEFAULT_SCOUT_POLICY, overrides);
  const thresholds = policy.value;
  const requestId = context.evidence.record({
    source: 'GeckoGuard Request',
    endpoint: 'geckoguard://request/scout',
    jsonPath: '$',
    rawExcerpt: { feed, limit, policy: overrides ?? {} },
  });
  let feedErrors: string[] = [];
  const poolFeed = await available(() => context.coinGecko.fetchPools(feed), (ids) => { feedErrors = ids; });
  if (!poolFeed) {
    return {
      mode: context.mode, status: 'UNAVAILABLE', feed,
      brief: 'The upstream pool feed was unavailable. No candidate was accepted.' + (feedErrors.length ? ' ' + cite(feedErrors) : ''),
      accepted: [], rejected: [], auditLog: [], citations: context.evidence.map(), grounding: {},
    };
  }

  const runId = randomUUID();
  const asOf = context.now();
  const loggedAt = asOf.toISOString();
  const candidates = [...new Map(poolFeed.value.map((pool) => [pool.address, pool])).values()].slice(0, limit);
  const mintRequests = new Map<string, Promise<Grounded<MintInfo> | null>>();
  const mintErrors = new Map<string, { citationIds: string[] }>();

  const evaluate = async (pool: Pool): Promise<PoolDecision> => {
    const baseMint = pool.baseMint;
    let mintPromise = baseMint ? mintRequests.get(baseMint) : undefined;
    if (baseMint && !mintPromise) {
      mintPromise = available(() => context.solana.fetchMint(baseMint), (citationIds) => { mintErrors.set(baseMint, { citationIds }); });
      mintRequests.set(baseMint, mintPromise);
    }
    const mint = mintPromise ? await mintPromise : null;
    const issuer = mint ? issuerEvidence(context, resolveToken(mint.value.mint)) : null;
    const mintEvidence = mint ?? (baseMint ? mintErrors.get(baseMint) : undefined);
    const reasons: RejectionReason[] = [];
    const liquidity = pool.liquidityUsd;
    const volume = pool.volume24hUsd;
    const shock = calculate(context, 'scout', 'priceShockPct', 'absolute value of reported daily price change',
      pool.priceChange24hPct === null ? null : Math.abs(pool.priceChange24hPct), lineage(pool));
    const age = calculate(context, 'scout', 'ageHours', '(evaluation time − pool creation time) ÷ milliseconds per hour',
      poolAgeHours(pool.createdAt, asOf), lineage(pool), { asOf: loggedAt });
    const turnover = calculate(context, 'scout', 'washRatio', 'daily volume USD ÷ reported pool liquidity USD',
      liquidity !== null && liquidity > 0 && volume !== null ? finite(volume / liquidity) : null, lineage(pool));

    const tradeCount = pool.buys24h !== null && pool.sells24h !== null
      ? finite(pool.buys24h + pool.sells24h) : null;
    const sellShare = calculate(context, 'scout', 'sellSharePct', 'daily sell trades ÷ all daily buy and sell trades × 100',
      tradeCount !== null && tradeCount > 0 && pool.sells24h !== null
        ? finite(pool.sells24h / tradeCount * 100) : null, lineage(pool));

    const reject = (code: RejectionCode, message: string, citationIds: string[]) => {
      reasons.push({ code, message: message + ' ' + cite(citationIds), citationIds });
    };
    const inputs = lineage(pool, policy);
    if (liquidity !== null && (liquidity <= 0 || liquidity < thresholds.minLiquidityUsd)) {
      reject('THIN_LIQUIDITY', 'Reported liquidity of $' + formatNumber(liquidity) + ' fails the $'
        + formatNumber(thresholds.minLiquidityUsd) + ' liquidity minimum or the positive-liquidity requirement.', inputs);
    }
    if (volume !== null && volume < thresholds.minVolume24hUsd) {
      reject('LOW_VOLUME', 'Reported daily volume of $' + formatNumber(volume) + ' falls below $'
        + formatNumber(thresholds.minVolume24hUsd) + '.', inputs);
    }
    if (shock.value !== null && shock.value > thresholds.maxPriceShockPct) {
      reject('EXTREME_VOLATILITY', 'Absolute daily price change of ' + formatNumber(shock.value) + '% exceeds '
        + formatNumber(thresholds.maxPriceShockPct) + '%.', lineage(shock, policy));
    }
    if (age.value !== null && age.value < thresholds.minPoolAgeHours) {
      reject('POOL_TOO_NEW', 'Pool age of ' + formatNumber(age.value) + ' hours falls below '
        + formatNumber(thresholds.minPoolAgeHours) + ' hours.', lineage(age, policy));
    }
    if (turnover.value !== null && turnover.value > thresholds.maxWashRatio) {
      reject('WASH_RATIO', 'Volume-to-liquidity ratio of ' + formatNumber(turnover.value) + ' exceeds '
        + formatNumber(thresholds.maxWashRatio) + '. This is a turnover proxy.', lineage(turnover, policy));
    }
    if (sellShare.value !== null && tradeCount !== null && tradeCount >= thresholds.minTradesForPressure
      && sellShare.value > thresholds.maxSellSharePct) {
      reject('SELL_PRESSURE', 'Sells represent ' + formatNumber(sellShare.value) + '% of reported daily trades and exceed '
        + formatNumber(thresholds.maxSellSharePct) + '%.', lineage(sellShare, policy));
    }
    if (!mint || liquidity === null || volume === null || shock.value === null || age.value === null || tradeCount === null
      || (turnover.value === null && liquidity !== 0)) {
      reject('DATA_UNAVAILABLE', 'A required market or Solana safety check could not be verified.', lineage(pool, mintEvidence, policy));
    }
    if (mint?.value.mintAuthority != null && mint.value.mintAuthority !== issuer?.value.mintAuthority) {
      reject('UNVERIFIED_MINT_AUTHORITY', 'The base mint has an active mint authority without a matching issuer control.', lineage(mint, issuer, policy));
    }
    if (mint?.value.freezeAuthority != null && mint.value.freezeAuthority !== issuer?.value.freezeAuthority) {
      reject('UNVERIFIED_FREEZE_AUTHORITY', 'The base mint has an active freeze authority without a matching issuer control.', lineage(mint, issuer, policy));
    }
    const allInputs = lineage(pool, policy, mintEvidence, issuer, shock, age, turnover, sellShare);
    const riskScore = calculate(context, 'scout', 'riskScore',
      'rejection count × riskPointsPerRejection, capped by maxRiskScore',
      Math.min(thresholds.maxRiskScore, reasons.length * thresholds.riskPointsPerRejection), allInputs,
      { rejectionCodes: reasons.map((reason) => reason.code) });
    return {
      runId, loggedAt, address: pool.address, name: pool.name, baseMint: pool.baseMint,
      decision: reasons.length ? 'REJECT' : 'ACCEPT',
      liquidityUsd: liquidity, volume24hUsd: volume, priceShockPct: shock.value, ageHours: age.value,
      washRatio: turnover.value, sellSharePct: sellShare.value, riskScore: riskScore.value,
      rejectionCodes: reasons.map((reason) => reason.code), reasons, citationIds: riskScore.citationIds,
      grounding: {
        liquidityUsd: lineage(pool), volume24hUsd: lineage(pool), priceShockPct: shock.citationIds,
        ageHours: age.citationIds, washRatio: turnover.citationIds, sellSharePct: sellShare.citationIds, riskScore: riskScore.citationIds,
      },
    };
  };

  const decisions: PoolDecision[] = [];
  const batchSize = 4;
  for (let start = 0; start < candidates.length; start += batchSize) {
    decisions.push(...await Promise.all(candidates.slice(start, start + batchSize).map(evaluate)));
  }
  const accepted = decisions.filter(({ decision }) => decision === 'ACCEPT');
  const rejected = decisions.filter(({ decision }) => decision === 'REJECT');
  const summary = calculate(context, 'scout', 'briefCounts', 'count of decisions matching ACCEPT and REJECT',
    { accepted: accepted.length, rejected: rejected.length },
    lineage(poolFeed, policy, { citationIds: [requestId] }, ...decisions),
    { decisions: decisions.map(({ address, decision }) => ({ address, decision })) });
  const citations = context.evidence.map();
  if (decisions.length) {
    const audit = decisions.map((decision) => JSON.stringify({
      event: 'pool_scout_decision', mode: context.mode, feed, ...decision,
      citations: Object.fromEntries(decision.citationIds.map((id) => [id, citations[id]])),
    })).join('\n');
    await appendAudit(options.logPath ?? process.env.GECKOGUARD_LOG_PATH ?? './data/audit-log.jsonl', audit + '\n');
  }

  return {
    mode: context.mode, status: 'COMPLETE', feed,
    brief: 'Accepted ' + formatNumber(accepted.length) + ' and rejected ' + formatNumber(rejected.length)
      + ' candidate pools. ' + cite([...poolFeed.citationIds.slice(0, 1), ...summary.citationIds.slice(-1)]),
    accepted, rejected, auditLog: decisions, citations, grounding: { briefCounts: summary.citationIds },
  };
}

