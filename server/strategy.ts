// 1H trend breakout. Uses CLOSED candles only. Shared by the live engine and the backtest.
import type { Candle } from '../src/types.ts';

export const HOUR = 3_600_000;

function ema(v: number[], p: number): number {
  const k = 2 / (p + 1);
  return v.reduce((a, x) => x * k + a * (1 - k), v[0]);
}

export function breakoutSignal(all: Candle[], allowShorts: boolean, now = Date.now()) {
  const c = all.filter((x) => x.time + HOUR <= now);
  const skip = (reason: string) => ({ action: 'SKIP' as 'BUY' | 'SELL' | 'SKIP', slPct: 1.5, tpPct: 4.5, reason });
  if (c.length < 210) return skip('Need 210 closed 1H candles');
  const last = c[c.length - 1];
  if (now - (last.time + HOUR) > 10 * 60_000) return skip('Waiting for next 1H close');

  const closes = c.map((x) => x.close);
  const e20 = ema(closes, 20), e50 = ema(closes, 50), e200 = ema(closes, 200);
  const atr = c.slice(-14).reduce((s, x, i) => {
    const prev = c[c.length - 15 + i].close;
    return s + Math.max(x.high - x.low, Math.abs(x.high - prev), Math.abs(x.low - prev));
  }, 0) / 14;
  const atrPct = (atr / last.close) * 100;
  if (atrPct < 0.3 || atrPct > 3) return skip(`ATR ${atrPct.toFixed(2)}% out of range`);

  const prior = c.slice(-21, -1);
  const hi = Math.max(...prior.map((x) => x.high));
  const lo = Math.min(...prior.map((x) => x.low));
  const stretched = Math.abs(last.close - e20) > 2.5 * atr;
  const slPct = Math.min(3, Math.max(0.8, 1.5 * atrPct));
  const out = (action: 'BUY' | 'SELL') => ({
    action, slPct, tpPct: slPct * 3, reason: `1H ${action === 'BUY' ? 'up' : 'down'} breakout with trend`,
  });
  if (!stretched && last.close > hi && e50 > e200 && last.close > e50) return out('BUY');
  if (allowShorts && !stretched && last.close < lo && e50 < e200 && last.close < e50) return out('SELL');
  return skip('No breakout with trend');
}

// R = initial risk (take profit sits at 3R). After +1R, trail 1.5R behind the best price.
export function trailStop(side: 'LONG' | 'SHORT', entry: number, best: number, sl: number, tp: number) {
  const r = Math.abs(tp - entry) / 3;
  const dir = side === 'LONG' ? 1 : -1;
  if ((best - entry) * dir < r) return sl;
  const next = best - dir * 1.5 * r;
  return side === 'LONG' ? Math.max(sl, next) : Math.min(sl, next);
}
