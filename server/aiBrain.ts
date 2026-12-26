import type { AgentNodeState, Candle, DecisionSource, TradeSide } from '../src/types.ts';
import type { OkxMicrostructure } from './okx.ts';

export interface SmartMoneyMetrics {
  liquiditySweep: 'BULL_SWEEP' | 'BEAR_SWEEP' | 'NONE';
  sweepLevel: number;
  orderBlockSignal: 'BULL_OB_RETEST' | 'BEAR_OB_RETEST' | 'NONE';
  obZone: string;
  fvgSignal: 'BULL_FVG' | 'BEAR_FVG' | 'NONE';
  pocPrice: number;
  bslPool: number;
  sslPool: number;
  heatmapBias: 'UPSIDE_MAGNET' | 'DOWNSIDE_MAGNET' | 'BALANCED';
}

export interface TechnicalMetrics {
  price: number;
  rsi14: number;
  ema9: number;
  ema21: number;
  ema50: number;
  vwap: number;
  vwapDistPct: number;
  macdHist: number;
  atrPct: number;
  volumeRatio: number;
  bbPercentB: number;
  momentum5: number;
  momentum15: number;
  efficiencyRatio: number; // 0 (pure chop) to 1 (clean trend)
  trend15m: 'bullish' | 'bearish' | 'neutral';
  rsi15m: number;
  lastCandleBull: boolean;
  candleClosePos: number;
  trendBias: 'bullish' | 'bearish' | 'neutral';
  regime: string;
  smc: SmartMoneyMetrics;
}

export interface AiDecisionResult {
  action: TradeSide;
  confidence: number;
  stopLossPct: number;
  takeProfitPct: number;
  riskMultiplier: number;
  reason: string;
  source: DecisionSource;
  agentVotes: Array<{ id: string; signal: TradeSide; confidence: number; score: number; note: string }>;
  error?: string;
}

function getGroqApiKey(): string {
  return (process.env.GROQ_API_KEY || process.env['okx-api-key'] || '').trim();
}

export function hasGroqApiKey(): boolean {
  return getGroqApiKey().length > 0;
}

export function hasGeminiApiKey(): boolean {
  return hasGroqApiKey();
}

function calcEma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function calcRsi(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return 99;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

// Synthesize 15m candles from 5m candles to enforce Higher-Timeframe Trend Alignment
function synthesize15m(candles5m: Candle[]): {
  trend15m: 'bullish' | 'bearish' | 'neutral';
  rsi15m: number;
} {
  const bars15m: Candle[] = [];
  for (let i = 0; i + 2 < candles5m.length; i += 3) {
    const a = candles5m[i];
    const b = candles5m[i + 1];
    const c = candles5m[i + 2];
    bars15m.push({
      time: a.time,
      open: a.open,
      high: Math.max(a.high, b.high, c.high),
      low: Math.min(a.low, b.low, c.low),
      close: c.close,
      volume: a.volume + b.volume + c.volume,
    });
  }
  if (bars15m.length < 10) {
    return { trend15m: 'neutral', rsi15m: 50 };
  }
  const closes = bars15m.map((c) => c.close);
  const last = closes[closes.length - 1];
  const ema8 = calcEma(closes, 8);
  const ema18 = calcEma(closes, Math.min(18, closes.length));
  const rsi15m = calcRsi(closes, Math.min(10, closes.length - 1));

  let trend15m: 'bullish' | 'bearish' | 'neutral' = 'neutral';
  if (ema8 > ema18 && last > ema18 && rsi15m >= 48) trend15m = 'bullish';
  else if (ema8 < ema18 && last < ema18 && rsi15m <= 52) trend15m = 'bearish';

  return { trend15m, rsi15m };
}

function computeSmartMoney(candles: Candle[], atr: number, price: number): SmartMoneyMetrics {
  const n = candles.length;
  const empty: SmartMoneyMetrics = {
    liquiditySweep: 'NONE',
    sweepLevel: 0,
    orderBlockSignal: 'NONE',
    obZone: 'None',
    fvgSignal: 'NONE',
    pocPrice: price,
    bslPool: price,
    sslPool: price,
    heatmapBias: 'BALANCED',
  };
  if (n < 20) return empty;

  const lookback = candles.slice(Math.max(0, n - 30), n - 3);
  const bslPool = Math.max(...lookback.map((c) => c.high));
  const sslPool = Math.min(...lookback.map((c) => c.low));

  const recent3 = candles.slice(-3);
  const last = candles[n - 1];
  let liquiditySweep: SmartMoneyMetrics['liquiditySweep'] = 'NONE';
  let sweepLevel = 0;

  const sweptLow = recent3.some((c) => c.low < sslPool);
  const sweptHigh = recent3.some((c) => c.high > bslPool);
  if (sweptLow && last.close > sslPool && last.close >= last.open) {
    liquiditySweep = 'BULL_SWEEP';
    sweepLevel = sslPool;
  } else if (sweptHigh && last.close < bslPool && last.close <= last.open) {
    liquiditySweep = 'BEAR_SWEEP';
    sweepLevel = bslPool;
  }

  let orderBlockSignal: SmartMoneyMetrics['orderBlockSignal'] = 'NONE';
  let obZone = 'None';
  for (let i = n - 3; i >= Math.max(1, n - 25); i--) {
    const ob = candles[i];
    const disp = candles[i + 1];
    const isBullOb = ob.open > ob.close && disp.close - disp.open >= atr * 1.15 && disp.close > ob.high;
    const isBearOb = ob.close > ob.open && disp.open - disp.close >= atr * 1.15 && disp.close < ob.low;

    if (isBullOb && price >= ob.low * 0.996 && price <= ob.high * 1.005 && last.close > last.open) {
      orderBlockSignal = 'BULL_OB_RETEST';
      obZone = `${ob.low.toPrecision(5)}-${ob.high.toPrecision(5)}`;
      break;
    }
    if (isBearOb && price >= ob.low * 0.995 && price <= ob.high * 1.004 && last.close < last.open) {
      orderBlockSignal = 'BEAR_OB_RETEST';
      obZone = `${ob.low.toPrecision(5)}-${ob.high.toPrecision(5)}`;
      break;
    }
  }

  let fvgSignal: SmartMoneyMetrics['fvgSignal'] = 'NONE';
  for (let i = n - 1; i >= Math.max(2, n - 16); i--) {
    const c2 = candles[i - 2];
    const c0 = candles[i];
    if (c0.low > c2.high && price >= c2.high * 0.998 && price <= c0.low * 1.006 && last.close > last.open) {
      fvgSignal = 'BULL_FVG';
      break;
    }
    if (c0.high < c2.low && price >= c0.high * 0.994 && price <= c2.low * 1.002 && last.close < last.open) {
      fvgSignal = 'BEAR_FVG';
      break;
    }
  }

  const minLow = Math.min(...candles.map((c) => c.low));
  const maxHigh = Math.max(...candles.map((c) => c.high));
  const bins = 16;
  const step = Math.max((maxHigh - minLow) / bins, price * 0.0001);
  const volBins = new Array<number>(bins).fill(0);
  for (const c of candles) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((c.close - minLow) / step)));
    volBins[idx] += c.volume;
  }
  let maxBin = 0;
  for (let i = 1; i < bins; i++) {
    if (volBins[i] > volBins[maxBin]) maxBin = i;
  }
  const pocPrice = minLow + (maxBin + 0.5) * step;

  const distBsl = Math.abs(bslPool - price) / price;
  const distSsl = Math.abs(price - sslPool) / price;
  let heatmapBias: SmartMoneyMetrics['heatmapBias'] = 'BALANCED';
  if (liquiditySweep === 'BULL_SWEEP' || distBsl < distSsl * 0.75) {
    heatmapBias = 'UPSIDE_MAGNET';
  } else if (liquiditySweep === 'BEAR_SWEEP' || distSsl < distBsl * 0.75) {
    heatmapBias = 'DOWNSIDE_MAGNET';
  }

  return {
    liquiditySweep,
    sweepLevel,
    orderBlockSignal,
    obZone,
    fvgSignal,
    pocPrice,
    bslPool,
    sslPool,
    heatmapBias,
  };
}

export function computeTechnicals(candles: Candle[]): TechnicalMetrics {
  const closes = candles.map((c) => c.close);
  const price = closes[closes.length - 1] ?? 1;
  const lastCandle = candles[candles.length - 1];
  const lastCandleBull = lastCandle ? lastCandle.close >= lastCandle.open : true;
  const lastRange = lastCandle ? Math.max(lastCandle.high - lastCandle.low, price * 1e-6) : 1;
  const candleClosePos = lastCandle
    ? Math.max(0, Math.min(1, (lastCandle.close - lastCandle.low) / lastRange))
    : 0.5;

  const ema9 = calcEma(closes.slice(-30), 9);
  const ema21 = calcEma(closes.slice(-45), 21);
  const ema50 = calcEma(closes, Math.min(50, closes.length));
  const rsi14 = calcRsi(closes, 14);
  const { trend15m, rsi15m } = synthesize15m(candles);

  // Kaufman Efficiency Ratio (last 15 bars): separates clean trends from choppy noise
  const erSlice = closes.slice(-16);
  let sumDiff = 0;
  for (let i = 1; i < erSlice.length; i++) {
    sumDiff += Math.abs(erSlice[i] - erSlice[i - 1]);
  }
  const netMove = erSlice.length > 1 ? Math.abs(erSlice[erSlice.length - 1] - erSlice[0]) : 0;
  const efficiencyRatio = sumDiff > 0 ? Number((netMove / sumDiff).toFixed(2)) : 0;

  let tpVolSum = 0;
  let volSum = 0;
  for (const c of candles) {
    const typical = (c.high + c.low + c.close) / 3;
    tpVolSum += typical * c.volume;
    volSum += c.volume;
  }
  const vwap = volSum > 0 ? tpVolSum / volSum : price;
  const vwapDistPct = vwap > 0 ? ((price - vwap) / vwap) * 100 : 0;

  const macdSeries: number[] = [];
  for (let i = Math.max(0, closes.length - 15); i < closes.length; i++) {
    const slice = closes.slice(0, i + 1);
    macdSeries.push(calcEma(slice.slice(-26), 12) - calcEma(slice.slice(-34), 26));
  }
  const macdVal = macdSeries[macdSeries.length - 1] ?? 0;
  const macdSig = calcEma(macdSeries, 9);
  const macdHist = macdVal - macdSig;

  const recent = candles.slice(-15);
  let trSum = 0;
  for (let i = 1; i < recent.length; i++) {
    const curr = recent[i];
    const prev = recent[i - 1];
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
    trSum += tr;
  }
  const atr = recent.length > 1 ? trSum / (recent.length - 1) : price * 0.004;
  const atrPct = Math.max(0.05, (atr / price) * 100);

  const vols = candles.slice(-22).map((c) => c.volume);
  const currentVol = vols[vols.length - 1] ?? 1;
  const prevCompletedVol = vols[vols.length - 2] ?? currentVol;
  const baseVols = vols.slice(0, -2);
  const avgVol =
    baseVols.length > 0 ? baseVols.reduce((a, b) => a + b, 0) / baseVols.length : 1;
  const activeVol = Math.max(currentVol, prevCompletedVol);
  const volumeRatio = avgVol > 0 ? Math.min(5, activeVol / avgVol) : 1;

  const bbCloses = closes.slice(-20);
  const mean = bbCloses.reduce((a, b) => a + b, 0) / (bbCloses.length || 1);
  const variance =
    bbCloses.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (bbCloses.length || 1);
  const std = Math.sqrt(variance) || price * 0.003;
  const upper = mean + 2 * std;
  const lower = mean - 2 * std;
  const bbPercentB = upper > lower ? (price - lower) / (upper - lower) : 0.5;

  const p5 = closes[Math.max(0, closes.length - 6)] ?? price;
  const p15 = closes[Math.max(0, closes.length - 16)] ?? price;
  const momentum5 = ((price - p5) / p5) * 100;
  const momentum15 = ((price - p15) / p15) * 100;

  const smc = computeSmartMoney(candles, atr, price);

  let trendBias: 'bullish' | 'bearish' | 'neutral' = 'neutral';
  if (ema9 > ema21 && price >= vwap && macdHist >= 0) trendBias = 'bullish';
  else if (ema9 < ema21 && price <= vwap && macdHist <= 0) trendBias = 'bearish';

  let regime = 'Chop / Range';
  if (atrPct < 0.14) regime = 'Dead Low Vol';
  else if (smc.liquiditySweep === 'BULL_SWEEP') regime = 'Bullish Liq Sweep';
  else if (smc.liquiditySweep === 'BEAR_SWEEP') regime = 'Bearish Liq Sweep';
  else if (smc.orderBlockSignal === 'BULL_OB_RETEST') regime = 'Bull Order Block';
  else if (smc.orderBlockSignal === 'BEAR_OB_RETEST') regime = 'Bear Order Block';
  else if (Math.abs(vwapDistPct) <= 0.4 && trend15m === 'bullish') regime = '15m Bull + VWAP';
  else if (Math.abs(vwapDistPct) <= 0.4 && trend15m === 'bearish') regime = '15m Bear + VWAP';
  else if (trendBias === 'bullish' && efficiencyRatio >= 0.28) regime = 'Clean Uptrend';
  else if (trendBias === 'bearish' && efficiencyRatio >= 0.28) regime = 'Clean Downtrend';
  else if (rsi14 < 34) regime = 'Oversold Zone';
  else if (rsi14 > 66) regime = 'Overbought Zone';

  return {
    price,
    rsi14,
    ema9,
    ema21,
    ema50,
    vwap,
    vwapDistPct,
    macdHist,
    atrPct,
    volumeRatio,
    bbPercentB,
    momentum5,
    momentum15,
    efficiencyRatio,
    trend15m,
    rsi15m,
    lastCandleBull,
    candleClosePos,
    trendBias,
    regime,
    smc,
  };
}

export const BASE_AGENT_DEFS: Array<Omit<AgentNodeState, 'signal' | 'confidence' | 'score' | 'note' | 'active' | 'lastFiredAt'>> = [
  { id: 'momentum', name: '15m HTF Trend', shortLabel: '15M', category: 'technical', color: '#0EA96B' },
  { id: 'ema_ribbon', name: 'EMA Ribbon', shortLabel: 'EMA', category: 'technical', color: '#10B981' },
  { id: 'rsi_reversion', name: 'RSI Momentum', shortLabel: 'RSI', category: 'technical', color: '#6366F1' },
  { id: 'macd_impulse', name: 'MACD Impulse', shortLabel: 'MACD', category: 'technical', color: '#0891B2' },
  { id: 'bollinger', name: 'Order Block & FVG', shortLabel: 'OB', category: 'technical', color: '#8B5CF6' },
  { id: 'volume_profile', name: 'VWAP Value Zone', shortLabel: 'VWAP', category: 'flow', color: '#F59E0B' },
  { id: 'orderbook', name: 'L2 Orderbook Walls', shortLabel: 'OBD', category: 'flow', color: '#0EA5E9' },
  { id: 'whale_flow', name: 'Taker CVD Delta', shortLabel: 'CVD', category: 'flow', color: '#D97706' },
  { id: 'spread_guard', name: 'Spread Guard', shortLabel: 'SPR', category: 'risk', color: '#14B8A6' },
  { id: 'volatility_shield', name: 'ATR & Chop Filter', shortLabel: 'CHP', category: 'risk', color: '#F97316' },
  { id: 'drawdown_shield', name: 'Drawdown Shield', shortLabel: 'DDS', category: 'risk', color: '#E11D48' },
  { id: 'kelly_sizer', name: 'Kelly Sizer', shortLabel: 'KLY', category: 'risk', color: '#4F46E5' },
  { id: 'regime_ai', name: 'Liquidity Map', shortLabel: 'MAP', category: 'technical', color: '#7C3AED' },
  { id: 'correlation', name: 'Funding Squeeze', shortLabel: 'FND', category: 'flow', color: '#059669' },
  { id: 'liquidation', name: 'Liquidity Sweep', shortLabel: 'SWP', category: 'risk', color: '#DB2777' },
  { id: 'okx_executor', name: 'OKX 5x Futures', shortLabel: 'OKX', category: 'execution', color: '#0C1210' },
];

export function evaluateQuantDecision(params: {
  instId: string;
  tech: TechnicalMetrics;
  micro?: OkxMicrostructure | null;
  spreadBps: number;
  drawdownPct: number;
  maxDrawdownPct: number;
  hasOpenPosition: boolean;
  allowShorts: boolean;
  baseSlPct: number;
  baseTpPct: number;
}): AiDecisionResult {
  const { tech, micro, spreadBps, drawdownPct, maxDrawdownPct, allowShorts, baseSlPct, baseTpPct } = params;
  const { smc } = tech;

  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const htfScore = tech.trend15m === 'bullish' ? 65 : tech.trend15m === 'bearish' ? -65 : 0;
  const emaScore = clamp(((tech.ema9 - tech.ema21) / (tech.price || 1)) * 18000, -100, 100);
  const macdScore = clamp((tech.macdHist / (tech.price || 1)) * 45000, -100, 100);

  let vwapScore = 0;
  if (tech.vwapDistPct >= -0.4 && tech.vwapDistPct <= 0.4 && tech.candleClosePos >= 0.6) {
    vwapScore = 55;
  } else if (tech.vwapDistPct >= -0.4 && tech.vwapDistPct <= 0.4 && tech.candleClosePos <= 0.4) {
    vwapScore = -55;
  } else if (tech.vwapDistPct > 0.75) {
    vwapScore = -30;
  } else if (tech.vwapDistPct < -0.75) {
    vwapScore = 30;
  } else {
    vwapScore = tech.price >= tech.vwap ? 20 : -20;
  }

  const rsiScore =
    tech.rsi14 >= 38 && tech.rsi14 <= 58
      ? clamp((tech.rsi14 - 45) * 3.0, -20, 45)
      : tech.rsi14 > 63
        ? -clamp((tech.rsi14 - 61) * 4, 20, 90)
        : tech.rsi14 < 37
          ? clamp((39 - tech.rsi14) * 3.5, 20, 90)
          : 0;

  const sweepScore =
    smc.liquiditySweep === 'BULL_SWEEP' ? 85 : smc.liquiditySweep === 'BEAR_SWEEP' ? -85 : 0;
  const obScore =
    (smc.orderBlockSignal === 'BULL_OB_RETEST' ? 60 : smc.orderBlockSignal === 'BEAR_OB_RETEST' ? -60 : 0) +
    (smc.fvgSignal === 'BULL_FVG' ? 28 : smc.fvgSignal === 'BEAR_FVG' ? -28 : 0);
  const mapScore =
    smc.heatmapBias === 'UPSIDE_MAGNET' ? 35 : smc.heatmapBias === 'DOWNSIDE_MAGNET' ? -35 : 0;

  const bidWallNear = Boolean(
    micro &&
      micro.nearestBidWallPx > 0 &&
      Math.abs(tech.price - micro.nearestBidWallPx) / tech.price <= 0.0055 &&
      micro.nearestBidWallUsd >= micro.nearestAskWallUsd * 1.2
  );
  const askWallNear = Boolean(
    micro &&
      micro.nearestAskWallPx > 0 &&
      Math.abs(micro.nearestAskWallPx - tech.price) / tech.price <= 0.0055 &&
      micro.nearestAskWallUsd >= micro.nearestBidWallUsd * 1.2
  );

  const obdScore = micro
    ? clamp(micro.orderbookImbalancePct * 1.6 + (bidWallNear ? 28 : askWallNear ? -28 : 0), -95, 95)
    : 0;
  const cvdScore = micro ? clamp(micro.takerDeltaPct * 1.6, -95, 95) : 0;
  const fundingScore =
    micro?.fundingRatePct !== null && micro?.fundingRatePct !== undefined
      ? micro.fundingRatePct < -0.012
        ? 40
        : micro.fundingRatePct > 0.03
          ? -40
          : 0
      : 0;

  const techComposite = htfScore * 0.3 + emaScore * 0.22 + macdScore * 0.18 + vwapScore * 0.3;
  const smcComposite = sweepScore * 0.3 + obScore * 0.2 + obdScore * 0.25 + cvdScore * 0.25;
  const composite = techComposite * 0.45 + smcComposite * 0.55;

  const toSignal = (score: number): TradeSide => {
    if (score >= 22) return 'BUY';
    if (score <= -22) return 'SELL';
    return 'SKIP';
  };

  const agentVotes = BASE_AGENT_DEFS.map((def) => {
    let score = 0;
    let note = 'Neutral';
    switch (def.id) {
      case 'momentum':
        score = htfScore;
        note = `15m ${tech.trend15m.toUpperCase()} (RSI15m ${tech.rsi15m.toFixed(0)})`;
        break;
      case 'ema_ribbon':
        score = emaScore;
        note = `EMA9 ${tech.ema9 >= tech.ema21 ? '>' : '<'} EMA21`;
        break;
      case 'rsi_reversion':
        score = rsiScore;
        note = `RSI(14) ${tech.rsi14.toFixed(1)}`;
        break;
      case 'macd_impulse':
        score = macdScore;
        note = `MACD ${tech.macdHist >= 0 ? '+' : '-'}`;
        break;
      case 'bollinger':
        score = obScore;
        note =
          smc.orderBlockSignal !== 'NONE'
            ? `${smc.orderBlockSignal} (${smc.obZone})`
            : smc.fvgSignal !== 'NONE'
              ? `${smc.fvgSignal} zone`
              : 'No active OB/FVG';
        break;
      case 'volume_profile':
        score = vwapScore;
        note = `VWAP ${tech.vwapDistPct >= 0 ? '+' : ''}${tech.vwapDistPct.toFixed(2)}% · Close ${(tech.candleClosePos * 100).toFixed(0)}%`;
        break;
      case 'orderbook':
        score = obdScore;
        note = micro
          ? `Book ${micro.orderbookImbalancePct >= 0 ? '+' : ''}${micro.orderbookImbalancePct}%${bidWallNear ? ' [BidWall]' : askWallNear ? ' [AskWall]' : ''}`
          : 'Awaiting L2';
        break;
      case 'whale_flow':
        score = cvdScore;
        note = micro
          ? `Taker CVD ${micro.takerDeltaPct >= 0 ? '+' : ''}${micro.takerDeltaPct}%`
          : 'Awaiting tape';
        break;
      case 'spread_guard':
        score = 0;
        note = spreadBps > 8 ? `Wide spread ${spreadBps.toFixed(1)} bps` : `Spread ${spreadBps.toFixed(1)} bps`;
        break;
      case 'volatility_shield':
        score = 0;
        note = `ATR ${tech.atrPct.toFixed(2)}% · ER ${tech.efficiencyRatio.toFixed(2)}`;
        break;
      case 'drawdown_shield':
        score = 0;
        note = `DD ${drawdownPct.toFixed(2)}% / ${maxDrawdownPct.toFixed(1)}%`;
        break;
      case 'kelly_sizer':
        score = Math.abs(composite) >= 20 ? (composite >= 0 ? 25 : -25) : 0;
        note = Math.abs(composite) >= 20 ? 'Edge active' : 'No edge';
        break;
      case 'regime_ai':
        score = mapScore;
        note = `${smc.heatmapBias} (BSL ${smc.bslPool.toPrecision(4)} / SSL ${smc.sslPool.toPrecision(4)})`;
        break;
      case 'correlation':
        score = fundingScore;
        note =
          micro?.fundingRatePct !== null && micro?.fundingRatePct !== undefined
            ? `Funding ${micro.fundingRatePct >= 0 ? '+' : ''}${micro.fundingRatePct}%`
            : 'Spot only';
        break;
      case 'liquidation':
        score = sweepScore;
        note =
          smc.liquiditySweep !== 'NONE'
            ? `${smc.liquiditySweep} @ ${smc.sweepLevel.toPrecision(5)}`
            : 'No sweep';
        break;
      case 'okx_executor':
        score = 0;
        note = 'OKX 5x Futures armed';
        break;
    }
    const signal = toSignal(score);
    const confidence = Math.round(clamp(48 + Math.abs(score) * 0.48, 38, 95));
    return { id: def.id, signal, confidence, score: Math.round(score), note };
  });

  const bullCount = agentVotes.filter((v) => v.signal === 'BUY').length;
  const bearCount = agentVotes.filter((v) => v.signal === 'SELL').length;

  // Pillar 1: Minimum Volatility + Non-Chop Gate
  const tradableVol = tech.atrPct >= 0.14 && spreadBps <= 8;
  const cleanTrendOrSweep = tech.efficiencyRatio >= 0.24 || smc.liquiditySweep !== 'NONE';

  // Pillar 2: Strict Real OKX Orderflow Confirmation (must have strong Taker CVD + Book tilt)
  const strongLongFlow = !micro || (micro.takerDeltaPct >= 8 && micro.orderbookImbalancePct >= 5);
  const strongShortFlow = !micro || (micro.takerDeltaPct <= -8 && micro.orderbookImbalancePct <= -5);

  // Pillar 3: Institutional Entry Timing (15m aligned OR verified Sweep Reclaim, in VWAP value zone)
  const longValueZone =
    tech.vwapDistPct >= -0.45 &&
    tech.vwapDistPct <= 0.45 &&
    tech.rsi14 >= 36 &&
    tech.rsi14 <= 59 &&
    tech.candleClosePos >= 0.6 &&
    tech.momentum5 <= 1.0;

  const shortValueZone =
    tech.vwapDistPct >= -0.45 &&
    tech.vwapDistPct <= 0.45 &&
    tech.rsi14 >= 41 &&
    tech.rsi14 <= 64 &&
    tech.candleClosePos <= 0.4 &&
    tech.momentum5 >= -1.0;

  // Setup A: Confirmed Liquidity Sweep Reclaim (can reverse against 15m only if sweep + strong flow!)
  const bullSweepSniper =
    tradableVol &&
    smc.liquiditySweep === 'BULL_SWEEP' &&
    longValueZone &&
    strongLongFlow &&
    bullCount > bearCount;

  const bearSweepSniper =
    tradableVol &&
    smc.liquiditySweep === 'BEAR_SWEEP' &&
    shortValueZone &&
    strongShortFlow &&
    bearCount > bullCount;

  // Setup B: 15m Trend + VWAP/OB Pullback + Strong Orderflow
  const bullTrendPullback =
    tradableVol &&
    cleanTrendOrSweep &&
    tech.trend15m === 'bullish' &&
    (smc.orderBlockSignal === 'BULL_OB_RETEST' || smc.fvgSignal === 'BULL_FVG' || (tech.ema9 > tech.ema21 && tech.macdHist > 0)) &&
    longValueZone &&
    tech.volumeRatio >= 0.85 &&
    strongLongFlow &&
    bullCount >= 5 &&
    bullCount > bearCount + 1;

  const bearTrendPullback =
    tradableVol &&
    cleanTrendOrSweep &&
    tech.trend15m === 'bearish' &&
    (smc.orderBlockSignal === 'BEAR_OB_RETEST' || smc.fvgSignal === 'BEAR_FVG' || (tech.ema9 < tech.ema21 && tech.macdHist < 0)) &&
    shortValueZone &&
    tech.volumeRatio >= 0.85 &&
    strongShortFlow &&
    bearCount >= 5 &&
    bearCount > bullCount + 1;

  let action: TradeSide = 'SKIP';
  let confidence = Math.round(clamp(46 + Math.abs(composite) * 0.3, 40, 62));
  let reason = `${tech.regime} (15m ${tech.trend15m}, ER ${tech.efficiencyRatio}) — awaiting 3-pillar alignment.`;

  if (drawdownPct >= maxDrawdownPct * 0.9) {
    action = 'SKIP';
    confidence = 90;
    reason = `Drawdown shield active (${drawdownPct.toFixed(2)}% / ${maxDrawdownPct.toFixed(1)}%).`;
  } else if (tech.atrPct < 0.14) {
    action = 'SKIP';
    confidence = 45;
    reason = `Low volatility (${tech.atrPct.toFixed(2)}% ATR) — skipping fee-bleed chop.`;
  } else if (spreadBps > 8) {
    action = 'SKIP';
    confidence = 45;
    reason = `Spread ${spreadBps.toFixed(1)} bps > 8 — avoiding slippage.`;
  } else if (bullSweepSniper || bullTrendPullback) {
    action = 'BUY';
    confidence = Math.round(
      clamp(74 + Math.abs(composite) * 0.22 + (bullSweepSniper ? 6 : 0), 74, 96)
    );
    const tag = bullSweepSniper ? 'INSTITUTIONAL BULL_SWEEP' : '15m_BULL+VWAP+FLOW';
    reason = `${tag}: ER ${tech.efficiencyRatio}, CVD ${micro?.takerDeltaPct ?? 0}%, Book ${micro?.orderbookImbalancePct ?? 0}%, VWAP ${tech.vwapDistPct >= 0 ? '+' : ''}${tech.vwapDistPct.toFixed(2)}%.`;
  } else if (bearSweepSniper || bearTrendPullback) {
    if (params.hasOpenPosition || allowShorts) {
      action = 'SELL';
      confidence = Math.round(
        clamp(74 + Math.abs(composite) * 0.22 + (bearSweepSniper ? 6 : 0), 74, 96)
      );
      const tag = bearSweepSniper ? 'INSTITUTIONAL BEAR_SWEEP' : '15m_BEAR+VWAP+FLOW';
      reason = `${tag}: ER ${tech.efficiencyRatio}, CVD ${micro?.takerDeltaPct ?? 0}%, Book ${micro?.orderbookImbalancePct ?? 0}%, VWAP ${tech.vwapDistPct >= 0 ? '+' : ''}${tech.vwapDistPct.toFixed(2)}%.`;
    } else {
      action = 'SKIP';
      confidence = 60;
      reason = `Bearish 3-pillar setup (${bearCount}S) — flat with shorts disabled.`;
    }
  }

  // Structure-aware SL & TP for 5x leverage:
  // SL 0.90%–1.80% (-4.5% to -9.0% ROE), TP 2.0x SL = 1.90%–3.60% (+9.5% to +18.0% ROE)
  const stopLossPct = Number(clamp(Math.max(baseSlPct, tech.atrPct * 2.0, 0.95), 0.9, 1.8).toFixed(2));
  const takeProfitPct = Number(clamp(Math.max(baseTpPct, stopLossPct * 2.0), 1.9, 3.8).toFixed(2));

  return {
    action,
    confidence,
    stopLossPct,
    takeProfitPct,
    riskMultiplier: confidence >= 84 ? 1.1 : confidence >= 76 ? 1.0 : 0.85,
    reason,
    source: 'Quant Engine',
    agentVotes,
  };
}

const GROQ_MODELS = [
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'moonshotai/kimi-k2-instruct-0905',
];
let groqModelIndex = 0;

async function callGroqSignalAgent(prompt: string, isExitCheck = false): Promise<string> {
  const apiKey = getGroqApiKey();
  if (!apiKey) throw new Error('GROQ_API_KEY is not set');

  const systemPrompt = isExitCheck
    ? 'You are an institutional crypto exit manager on 5x futures. Return ONLY valid JSON with keys: action ("BUY"|"SELL"|"SKIP"), confidence (0-100), stopLossPct (number), takeProfitPct (number), riskMultiplier (number), reason (string). If holding a profitable LONG (+6% ROE+) and Taker CVD turns negative OR RSI >= 63 OR Ask Wall/BSL rejects price OR Bearish Sweep appears, return SELL (confidence >= 74) to lock peak profit. Mirror for SHORT. Otherwise return SKIP to HOLD.'
    : 'You are an institutional 5x futures risk gatekeeper. Return ONLY valid JSON with keys: action ("BUY"|"SELL"|"SKIP"), confidence (0-100), stopLossPct (number), takeProfitPct (number), riskMultiplier (number), reason (string). RULES: (1) Evaluate each coin independently on its 15m trend, Efficiency Ratio (ER >= 0.24 unless Sweep), VWAP Value Zone (±0.45%), Taker CVD, and L2 Book. (2) Reject choppy/late setups (return SKIP if chasing > ±0.45% from VWAP or weak CVD). (3) Approve BUY/SELL (confidence >= 74) ONLY when all 3 pillars clearly confirm. Keep stopLossPct 0.9–1.8 and takeProfitPct 1.9–3.8.';

  const errors: string[] = [];
  for (let attempt = 0; attempt < GROQ_MODELS.length; attempt++) {
    const model = GROQ_MODELS[(groqModelIndex + attempt) % GROQ_MODELS.length];
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt },
          ],
          temperature: 0.12,
          max_tokens: 350,
          ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`${model} ${res.status}: ${text.slice(0, 120)}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content?.trim() ?? '';
      if (!content) {
        throw new Error(`${model} returned empty content`);
      }
      groqModelIndex = (groqModelIndex + attempt + 1) % GROQ_MODELS.length;
      return content;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  throw new Error(errors.join(' | ').slice(0, 220) || 'Groq AI call failed');
}

function parseAiJson(raw: string): {
  action?: string;
  confidence?: number;
  stopLossPct?: number;
  takeProfitPct?: number;
  riskMultiplier?: number;
  reason?: string;
} {
  const cleaned = raw.replace(/```json|```/gi, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error('Groq returned non-JSON decision payload.');
  }
  return JSON.parse(match[0]) as {
    action?: string;
    confidence?: number;
    stopLossPct?: number;
    takeProfitPct?: number;
    riskMultiplier?: number;
    reason?: string;
  };
}

export async function evaluateWithGeminiBrain(params: {
  instId: string;
  tech: TechnicalMetrics;
  micro?: OkxMicrostructure | null;
  spreadBps: number;
  drawdownPct: number;
  maxDrawdownPct: number;
  equity: number;
  winRatePct: number;
  recentTradesSummary: string;
  hasOpenPosition: boolean;
  openPositionSide?: 'LONG' | 'SHORT';
  openPositionRoePct?: number;
  allowShorts: boolean;
  baseSlPct: number;
  baseTpPct: number;
}): Promise<AiDecisionResult> {
  const quantBaseline = evaluateQuantDecision(params);

  if (!hasGroqApiKey()) {
    return {
      ...quantBaseline,
      error: 'GROQ_API_KEY is not configured in environment.',
    };
  }

  const isExitCheck = params.hasOpenPosition && (params.openPositionRoePct ?? 0) >= 6.0;
  const { smc } = params.tech;
  const m = params.micro;
  const prompt = [
    `Pair: ${params.instId} on OKX 5x Futures (5m + synthesized 15m) | Price: ${params.tech.price}`,
    `15m HTF Trend: ${params.tech.trend15m} (15m RSI: ${params.tech.rsi15m.toFixed(1)}) | Efficiency Ratio: ${params.tech.efficiencyRatio} | Regime: ${params.tech.regime}`,
    `Candle Close Pos: ${(params.tech.candleClosePos * 100).toFixed(0)}% (100%=high, 0%=low)`,
    params.hasOpenPosition
      ? `ACTIVE POSITION: ${params.openPositionSide ?? 'OPEN'} | Current 5x ROE: ${(params.openPositionRoePct ?? 0).toFixed(2)}% (Decide TAKE-PROFIT EXIT vs HOLD)`
      : `MODE: 3-Pillar Institutional Entry`,
    `--- VWAP, SMART MONEY & LIQUIDITY MAP ---`,
    `VWAP: ${params.tech.vwap.toPrecision(6)} (Distance from VWAP: ${params.tech.vwapDistPct >= 0 ? '+' : ''}${params.tech.vwapDistPct.toFixed(2)}%)`,
    `Liquidity Sweep: ${smc.liquiditySweep} (Level: ${smc.sweepLevel || 'n/a'})`,
    `Order Block: ${smc.orderBlockSignal} (Zone: ${smc.obZone}) | FVG: ${smc.fvgSignal}`,
    `Volume Profile POC: ${smc.pocPrice.toPrecision(6)} | BSL: ${smc.bslPool.toPrecision(6)} | SSL: ${smc.sslPool.toPrecision(6)} | Magnet: ${smc.heatmapBias}`,
    `--- LIVE OKX ORDERFLOW & DERIVATIVES ---`,
    m
      ? `L2 Orderbook Imbalance: ${m.orderbookImbalancePct}% (BidWall ${m.nearestBidWallPx} [$${m.nearestBidWallUsd}] | AskWall ${m.nearestAskWallPx} [$${m.nearestAskWallUsd}])`
      : `L2 Orderbook: unavailable`,
    m
      ? `Taker CVD Delta (100 trades): ${m.takerDeltaPct}% (Buy $${m.takerBuyUsd} vs Sell $${m.takerSellUsd})`
      : `Taker CVD: unavailable`,
    m && m.fundingRatePct !== null
      ? `Perp Funding Rate: ${m.fundingRatePct}% | Open Interest: $${m.openInterestUsd ?? 'n/a'}`
      : `Perp Funding/OI: n/a`,
    `--- TECHNICALS & RISK ---`,
    `5m RSI(14): ${params.tech.rsi14.toFixed(1)} | EMA9: ${params.tech.ema9.toFixed(5)} | EMA21: ${params.tech.ema21.toFixed(5)} | EMA50: ${params.tech.ema50.toFixed(5)}`,
    `MACD Hist: ${params.tech.macdHist.toFixed(6)} | ATR%: ${params.tech.atrPct.toFixed(3)}% | Vol Ratio: ${params.tech.volumeRatio.toFixed(2)}x | Spread: ${params.spreadBps.toFixed(1)} bps`,
    `Equity: $${params.equity.toFixed(2)} | DD: ${params.drawdownPct.toFixed(2)}% / Cap ${params.maxDrawdownPct}% | WinRate: ${params.winRatePct.toFixed(1)}%`,
    `Allow Shorts: ${params.allowShorts} | Suggested SL/TP: ${quantBaseline.stopLossPct}% / ${quantBaseline.takeProfitPct}%`,
    `Pre-Filter: ${quantBaseline.action} (${quantBaseline.confidence}% conf) - ${quantBaseline.reason}`,
  ].join('\n');

  try {
    const groqRaw = await callGroqSignalAgent(prompt, isExitCheck);
    const parsed = parseAiJson(groqRaw);

    const action: TradeSide =
      parsed.action === 'BUY' || parsed.action === 'SELL' || parsed.action === 'SKIP'
        ? parsed.action
        : 'SKIP';

    const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
    const rawConf = Number(parsed.confidence ?? 65);
    const normalizedConf = Number.isFinite(rawConf) ? (rawConf <= 1 ? rawConf * 100 : rawConf) : 65;

    return {
      action: action === 'SELL' && !params.hasOpenPosition && !params.allowShorts ? 'SKIP' : action,
      confidence: Math.round(clamp(normalizedConf, 35, 97)),
      stopLossPct: Number(clamp(Number(parsed.stopLossPct ?? quantBaseline.stopLossPct), 0.9, 1.8).toFixed(2)),
      takeProfitPct: Number(clamp(Number(parsed.takeProfitPct ?? quantBaseline.takeProfitPct), 1.9, 3.8).toFixed(2)),
      riskMultiplier: Number(clamp(Number(parsed.riskMultiplier ?? 1), 0.5, 1.2).toFixed(2)),
      reason: String(parsed.reason || 'Groq AI Institutional decision').slice(0, 140),
      source: 'Groq AI',
      agentVotes: quantBaseline.agentVotes,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Groq AI call failed';
    console.error('Groq AI error:', message);
    return {
      ...quantBaseline,
      error: message,
    };
  }
}
