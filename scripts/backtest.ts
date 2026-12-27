// Usage: npx tsx scripts/backtest.ts   (about 1 year of OKX 1H data)
import { breakoutSignal, trailStop, HOUR } from '../server/strategy.ts';
import type { Candle } from '../src/types.ts';

const COST = 0.0015; // round trip fees + slippage (funding not included)

async function load(id: string): Promise<Candle[]> {
  const out: Candle[] = [];
  let after = '';
  while (out.length < 8760) {
    const res = await fetch(`https://www.okx.com/api/v5/market/history-candles?instId=${id}&bar=1H&limit=100${after}`);
    const j: any = await res.json();
    if (j.code !== '0') throw new Error(j.msg);
    if (!j.data.length) break;
    for (const r of j.data) out.push({ time: +r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[7] });
    after = `&after=${j.data[j.data.length - 1][0]}`;
    await new Promise((f) => setTimeout(f, 150));
  }
  return out.reverse();
}

export function run(c: Candle[]): number[] {
  const results: number[] = [];
  for (let i = 250; i < c.length - 1; i++) {
    const s = breakoutSignal(c.slice(i - 250, i + 1), true, c[i].time + HOUR);
    if (s.action === 'SKIP') continue;
    const dir = s.action === 'BUY' ? 1 : -1;
    const side = dir === 1 ? 'LONG' : 'SHORT';
    const entry = c[i + 1].open;
    const risk = (entry * s.slPct) / 100;
    let sl = entry - dir * risk;
    const tp = entry + dir * risk * 3;
    let best = entry;
    for (let j = i + 1; j < c.length; j++) {
      const k = c[j];
      let exit = 0;
      // stop checked first: the pessimistic assumption inside one candle
      if (dir === 1 ? k.low <= sl : k.high >= sl) exit = dir === 1 ? Math.min(sl, k.open) : Math.max(sl, k.open);
      else if (dir === 1 ? k.high >= tp : k.low <= tp) exit = tp;
      if (exit) {
        results.push(((exit - entry) * dir - entry * COST) / risk);
        i = j;
        break;
      }
      best = dir === 1 ? Math.max(best, k.high) : Math.min(best, k.low);
      sl = trailStop(side, entry, best, sl, tp);
    }
  }
  return results;
}

for (const id of ['BTC-USDT-SWAP', 'ETH-USDT-SWAP', 'SOL-USDT-SWAP']) {
  const r = run(await load(id));
  let eq = 0, peak = 0, dd = 0;
  for (const x of r) { eq += x; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  console.log(`${id}: trades ${r.length} | win ${((100 * r.filter((x) => x > 0).length) / (r.length || 1)).toFixed(0)}% | total ${eq.toFixed(1)}R | avg ${(eq / (r.length || 1)).toFixed(2)}R | max drawdown ${dd.toFixed(1)}R`);
}
