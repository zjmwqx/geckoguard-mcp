import { z } from 'zod';
import { resolveToken } from './tokens.js';

const tokenIdentifier = z.string().trim().min(1).max(64).refine((value) => {
  try {
    resolveToken(value);
    return true;
  } catch {
    return false;
  }
}, 'Enter a Solana mint address or a supported ticker.').describe('Solana mint address or supported ticker');
const amount = z.number().finite().positive().max(Number.MAX_SAFE_INTEGER).describe('Amount in human-readable token units');
const usd = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER);
const pct = z.number().finite().nonnegative().max(100);
const bps = z.number().finite().nonnegative().max(10_000);
const hours = z.number().finite().nonnegative().max(24 * 365 * 10);

export const swapPolicySchema = z.object({
  warnQuoteDeviationBps: bps.optional(),
  maxQuoteDeviationBps: bps.optional(),
  warnLiquidityImpactPct: pct.optional(),
  maxLiquidityImpactPct: pct.optional(),
  minPoolAgeHours: hours.optional(),
  warnPoolAgeHours: hours.optional(),
  minVolume24hUsd: usd.optional(),
  warnVolume24hUsd: usd.optional(),
  warnTopHolderConcentrationPct: pct.optional(),
  maxTopHolderConcentrationPct: pct.optional(),
}).strict();

export const swapInputSchema = z.object({
  inputMint: tokenIdentifier,
  outputMint: tokenIdentifier,
  amountIn: amount,
  quotedAmountOut: amount,
  policy: swapPolicySchema.optional(),
}).strict();

export const ddInputSchema = z.object({ token: tokenIdentifier }).strict();

export const scoutPolicySchema = z.object({
  minLiquidityUsd: usd.optional(),
  minVolume24hUsd: usd.optional(),
  maxPriceShockPct: z.number().finite().nonnegative().max(100_000).optional(),
  minPoolAgeHours: hours.optional(),
  maxWashRatio: z.number().finite().positive().max(100_000).optional(),
  maxSellSharePct: pct.optional(),
  minTradesForPressure: z.number().int().min(1).max(100_000).optional(),
}).strict();

export const scoutInputSchema = z.object({
  feed: z.enum(['new', 'trending']).optional(),
  limit: z.number().int().min(1).max(20).optional(),
  policy: scoutPolicySchema.optional(),
}).strict();

export const rwaInputSchema = z.object({ token: tokenIdentifier }).strict();

export type SwapInput = z.infer<typeof swapInputSchema>;
export type TokenDueDiligenceInput = z.infer<typeof ddInputSchema>;
export type PoolScoutInput = z.infer<typeof scoutInputSchema>;
export type RwaInput = z.infer<typeof rwaInputSchema>;

