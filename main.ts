// Slow-trend long-only cbBTC bot for make.fun's btc-race-24h-20261130-0200.
// Written fresh from prose for this competition; no earlier bot code was used.
//
// Method:
//   - Track EMA(120) of the 1-minute closes of CBBTC. The EMA starts at the
//     first close seen, then moves 2/121 of the way to each new close (float64,
//     IEEE 754: the same bars give the same orders, run after run).
//   - A bar counts as "above" when its close sits above the EMA after that
//     close has been folded in, and "below" when under it; a close exactly on
//     the EMA resets both streaks.
//   - Flat: buy 100% of cash once 90 consecutive closes have been above the
//     EMA. The fill lands at the next bar's open.
//   - Long: sell the whole position once 90 consecutive closes have been below
//     the EMA, or once the close falls to 96% of the highest close seen since
//     entry (a 4% trailing stop).
//   - No orders during warm-up batches: the replay would reject them.
//   - Long only, no leverage, no shorts. No clock, no environment, no
//     randomness, no network, no files outside this repository.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const EMA_SPAN = 120;
const STREAK_BARS = 90;
/** Trailing stop: exit when the close is at or under 96% of the peak close since entry. */
const TRAIL_NUM = 96n;
const TRAIL_DEN = 100n;
const MAX_SLIPPAGE_BPS = 100;

let ema: number | null = null;
let above = 0;
let below = 0;
/** Highest close seen while holding, in raw price units; null while flat. */
let peak: bigint | null = null;

await runBars({
  onBatch(state: BarsState, _batch: Batch): OrderInput[] {
    if (state.warmingUp) return [];
    const close = state.close(SYMBOL);
    if (close === null) return [];

    // Fold this bar's close into the EMA, then compare the close with it.
    const closeNum = Number(close);
    if (ema === null) {
      ema = closeNum;
    } else {
      ema += (2 / (EMA_SPAN + 1)) * (closeNum - ema);
    }
    if (closeNum > ema) {
      above += 1;
      below = 0;
    } else if (closeNum < ema) {
      below += 1;
      above = 0;
    } else {
      above = 0;
      below = 0;
    }

    const held = state.positions.get(SYMBOL)?.qty ?? 0n;
    if (held > 0n) {
      // Long: keep the trailing peak, exit on a trend break or the stop.
      peak = peak === null || close > peak ? close : peak;
      if (below >= STREAK_BARS || close * TRAIL_DEN <= peak * TRAIL_NUM) {
        peak = null;
        return [{ side: 'sell', symbol: SYMBOL, qty: held, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Flat: enter 100% long once the uptrend has held for STREAK_BARS bars.
    peak = null;
    if (above >= STREAK_BARS && state.cash > 0n) {
      peak = close;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    return [];
  },
});
