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
  lastCandleBull: boolean;
  candleClosePos: number; // 0.0 (closed at low) to 1.0 (closed at high)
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

  let regime = 'Consolidating';
  if (smc.liquiditySweep === 'BULL_SWEEP') regime = 'Bullish Liq Sweep';
  else if (smc.liquiditySweep === 'BEAR_SWEEP') regime = 'Bearish Liq Sweep';
  else if (smc.orderBlockSignal === 'BULL_OB_RETEST') regime = 'Bull Order Block';
  else if (smc.orderBlockSignal === 'BEAR_OB_RETEST') regime = 'Bear Order Block';
  else if (Math.abs(vwapDistPct) <= 0.35 && trendBias === 'bullish') regime = 'VWAP Pullback Up';
  else if (Math.abs(vwapDistPct) <= 0.35 && trendBias === 'bearish') regime = 'VWAP Reject Down';
  else if (atrPct > 1.2) regime = 'High Volatility';
  else if (trendBias === 'bullish' && volumeRatio >= 1.1) regime = 'Bullish Impulse';
  else if (trendBias === 'bearish' && volumeRatio >= 1.1) regime = 'Bearish Impulse';
  else if (rsi14 < 34) regime = 'Oversold Zone';
  else if (rsi14 > 66) regime = 'Overbought Exhaustion';
  else if (trendBias === 'bullish') regime = 'Trend Up';
  else if (trendBias === 'bearish') regime = 'Trend Down';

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
    lastCandleBull,
    candleClosePos,
    trendBias,
    regime,
    smc,
  };
}

export const BASE_AGENT_DEFS: Array<Omit<AgentNodeState, 'signal' | 'confidence' | 'score' | 'note' | 'active' | 'lastFiredAt'>> = [
  { id: 'momentum', name: 'Momentum Vector', shortLabel: 'MOM', category: 'technical', color: '#0EA96B' },
  { id: 'ema_ribbon', name: 'EMA Ribbon', shortLabel: 'EMA', category: 'technical', color: '#10B981' },
  { id: 'rsi_reversion', name: 'RSI Reversion', shortLabel: 'RSI', category: 'technical', color: '#6366F1' },
  { id: 'macd_impulse', name: 'MACD Impulse', shortLabel: 'MACD', category: 'technical', color: '#0891B2' },
  { id: 'bollinger', name: 'Order Block & FVG', shortLabel: 'OB', category: 'technical', color: '#8B5CF6' },
  { id: 'volume_profile', name: 'VWAP & POC', shortLabel: 'VWAP', category: 'flow', color: '#F59E0B' },
  { id: 'orderbook', name: 'L2 Orderbook Walls', shortLabel: 'OBD', category: 'flow', color: '#0EA5E9' },
  { id: 'whale_flow', name: 'Taker CVD Delta', shortLabel: 'CVD', category: 'flow', color: '#D97706' },
  { id: 'spread_guard', name: 'Spread Guard', shortLabel: 'SPR', category: 'risk', color: '#14B8A6' },
  { id: 'volatility_shield', name: 'ATR Volatility', shortLabel: 'ATR', category: 'risk', color: '#F97316' },
  { id: 'drawdown_shield', name: 'Drawdown Shield', shortLabel: 'DDS', category: 'risk', color: '#E11D48' },
  { id: 'kelly_sizer', name: 'Kelly Sizer', shortLabel: 'KLY', category: 'risk', color: '#4F46E5' },
  { id: 'regime_ai', name: 'Liquidity Map', shortLabel: 'MAP', category: 'technical', color: '#7C3AED' },
  { id: 'correlation', name: 'Funding & OI', shortLabel: 'FND', category: 'flow', color: '#059669' },
  { id: 'liquidation', name: 'Liquidity Sweep', shortLabel: 'SWP', category: 'risk', color: '#DB2777' },
  { id: 'okx_executor', name: 'OKX Router', shortLabel: 'OKX', category: 'execution', color: '#0C1210' },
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
  const emaScore = clamp(((tech.ema9 - tech.ema21) / (tech.price || 1)) * 18000, -100, 100);
  const macroEmaScore = clamp(((tech.price - tech.ema50) / (tech.price || 1)) * 12000, -100, 100);
  const momScore = clamp(tech.momentum5 * 55 + tech.momentum15 * 22, -100, 100);
  const macdScore = clamp((tech.macdHist / (tech.price || 1)) * 45000, -100, 100);

  let vwapScore = 0;
  if (tech.vwapDistPct >= -0.45 && tech.vwapDistPct <= 0.45 && tech.candleClosePos >= 0.58) {
    vwapScore = 50;
  } else if (tech.vwapDistPct >= -0.45 && tech.vwapDistPct <= 0.45 && tech.candleClosePos <= 0.42) {
    vwapScore = -50;
  } else if (tech.vwapDistPct > 0.8) {
    vwapScore = -35;
  } else if (tech.vwapDistPct < -0.8) {
    vwapScore = 35;
  } else {
    vwapScore = tech.price >= tech.vwap ? 22 : -22;
  }

  const rsiScore =
    tech.rsi14 >= 38 && tech.rsi14 <= 60
      ? clamp((tech.rsi14 - 46) * 2.8, -20, 45)
      : tech.rsi14 > 64
        ? -clamp((tech.rsi14 - 62) * 4, 20, 90)
        : tech.rsi14 < 36
          ? clamp((38 - tech.rsi14) * 3.5, 20, 90)
          : 0;

  const sweepScore =
    smc.liquiditySweep === 'BULL_SWEEP' ? 80 : smc.liquiditySweep === 'BEAR_SWEEP' ? -80 : 0;
  const obScore =
    (smc.orderBlockSignal === 'BULL_OB_RETEST' ? 60 : smc.orderBlockSignal === 'BEAR_OB_RETEST' ? -60 : 0) +
    (smc.fvgSignal === 'BULL_FVG' ? 28 : smc.fvgSignal === 'BEAR_FVG' ? -28 : 0);
  const mapScore =
    smc.heatmapBias === 'UPSIDE_MAGNET' ? 35 : smc.heatmapBias === 'DOWNSIDE_MAGNET' ? -35 : 0;

  // L2 Wall proximity & Orderflow dominance
  const bidWallNear = Boolean(
    micro &&
      micro.nearestBidWallPx > 0 &&
      Math.abs(tech.price - micro.nearestBidWallPx) / tech.price <= 0.0055 &&
      micro.nearestBidWallUsd >= micro.nearestAskWallUsd * 1.15
  );
  const askWallNear = Boolean(
    micro &&
      micro.nearestAskWallPx > 0 &&
      Math.abs(micro.nearestAskWallPx - tech.price) / tech.price <= 0.0055 &&
      micro.nearestAskWallUsd >= micro.nearestBidWallUsd * 1.15
  );

  const obdScore = micro
    ? clamp(micro.orderbookImbalancePct * 1.5 + (bidWallNear ? 25 : askWallNear ? -25 : 0), -90, 90)
    : 0;
  const cvdScore = micro ? clamp(micro.takerDeltaPct * 1.5, -90, 90) : 0;
  const fundingScore =
    micro?.fundingRatePct !== null && micro?.fundingRatePct !== undefined
      ? micro.fundingRatePct < -0.015
        ? 35
        : micro.fundingRatePct > 0.035
          ? -35
          : 0
      : 0;

  const techComposite = emaScore * 0.22 + macroEmaScore * 0.14 + macdScore * 0.18 + momScore * 0.14 + vwapScore * 0.32;
  const smcComposite = sweepScore * 0.32 + obScore * 0.23 + obdScore * 0.22 + cvdScore * 0.23;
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
        score = momScore;
        note = `5-bar ${tech.momentum5 >= 0 ? '+' : ''}${tech.momentum5.toFixed(2)}%`;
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
        note = `MACD hist ${tech.macdHist >= 0 ? '+' : '-'}`;
        break;
      case 'bollinger':
        score = obScore;
        note =
          smc.orderBlockSignal !== 'NONE'
            ? `${smc.orderBlockSignal} (${smc.obZone})`
            : smc.fvgSignal !== 'NONE'
              ? `${smc.fvgSignal} zone`
              : 'No active OB/FVG retest';
        break;
      case 'volume_profile':
        score = vwapScore;
        note = `VWAP ${tech.vwapDistPct >= 0 ? '+' : ''}${tech.vwapDistPct.toFixed(2)}% · Close ${(tech.candleClosePos * 100).toFixed(0)}%`;
        break;
      case 'orderbook':
        score = obdScore;
        note = micro
          ? `Book ${micro.orderbookImbalancePct >= 0 ? '+' : ''}${micro.orderbookImbalancePct}%${bidWallNear ? ' [BidWall]' : askWallNear ? ' [AskWall]' : ''}`
          : 'Awaiting L2 depth';
        break;
      case 'whale_flow':
        score = cvdScore;
        note = micro
          ? `Taker CVD ${micro.takerDeltaPct >= 0 ? '+' : ''}${micro.takerDeltaPct}%`
          : 'Awaiting taker tape';
        break;
      case 'spread_guard':
        score = 0;
        note = spreadBps > 10 ? `Veto: wide spread ${spreadBps.toFixed(1)} bps` : `Spread ${spreadBps.toFixed(1)} bps OK`;
        break;
      case 'volatility_shield':
        score = 0;
        note = `ATR ${tech.atrPct.toFixed(2)}%`;
        break;
      case 'drawdown_shield':
        score = 0;
        note = `DD ${drawdownPct.toFixed(2)}% / ${maxDrawdownPct.toFixed(1)}%`;
        break;
      case 'kelly_sizer':
        score = Math.abs(composite) >= 18 ? (composite >= 0 ? 25 : -25) : 0;
        note = Math.abs(composite) >= 18 ? 'Asymmetric edge active' : 'Waiting for edge';
        break;
      case 'regime_ai':
        score = mapScore;
        note = `Magnet: ${smc.heatmapBias} (BSL ${smc.bslPool.toPrecision(4)} / SSL ${smc.sslPool.toPrecision(4)})`;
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
            : 'No stop-hunt sweep';
        break;
      case 'okx_executor':
        score = 0;
        note = 'OKX SWAP 5x route armed';
        break;
    }
    const signal = toSignal(score);
    const confidence = Math.round(clamp(48 + Math.abs(score) * 0.48, 38, 95));
    return { id: def.id, signal, confidence, score: Math.round(score), note };
  });

  const bullCount = agentVotes.filter((v) => v.signal === 'BUY').length;
  const bearCount = agentVotes.filter((v) => v.signal === 'SELL').length;

  // Institutional Sniper Orderflow Confirmation:
  // Buyers must lead on Taker Tape (+4% CVD) AND L2 Book (+2%) with strong candle close (>= 58%)
  const orderflowBullOk = !micro || (micro.takerDeltaPct >= 4 && micro.orderbookImbalancePct >= 2);
  const orderflowBearOk = !micro || (micro.takerDeltaPct <= -4 && micro.orderbookImbalancePct <= -2);

  // Sniper Entry Zone (never chase late moves far from VWAP)
  const sniperLongZone =
    tech.vwapDistPct >= -0.5 &&
    tech.vwapDistPct <= 0.55 &&
    tech.rsi14 >= 35 &&
    tech.rsi14 <= 60 &&
    tech.candleClosePos >= 0.58 &&
    tech.momentum5 <= 1.1;

  const sniperShortZone =
    tech.vwapDistPct >= -0.55 &&
    tech.vwapDistPct <= 0.5 &&
    tech.rsi14 >= 40 &&
    tech.rsi14 <= 65 &&
    tech.candleClosePos <= 0.42 &&
    tech.momentum5 >= -1.1;

  // 4 Sniper Triggers (purely coin-specific, independent of BTC)
  const bullSweepSniper =
    smc.liquiditySweep === 'BULL_SWEEP' &&
    sniperLongZone &&
    bullCount > bearCount &&
    orderflowBullOk;

  const bearSweepSniper =
    smc.liquiditySweep === 'BEAR_SWEEP' &&
    sniperShortZone &&
    bearCount > bullCount &&
    orderflowBearOk;

  const bullObSniper =
    (smc.orderBlockSignal === 'BULL_OB_RETEST' || smc.fvgSignal === 'BULL_FVG') &&
    sniperLongZone &&
    bullCount >= 3 &&
    bullCount > bearCount &&
    orderflowBullOk;

  const bearObSniper =
    (smc.orderBlockSignal === 'BEAR_OB_RETEST' || smc.fvgSignal === 'BEAR_FVG') &&
    sniperShortZone &&
    bearCount >= 3 &&
    bearCount > bullCount &&
    orderflowBearOk;

  const bullWallOrVwapSniper =
    (bidWallNear || (tech.ema9 > tech.ema21 && tech.macdHist > 0)) &&
    sniperLongZone &&
    tech.volumeRatio >= 0.8 &&
    bullCount >= 4 &&
    bullCount > bearCount &&
    orderflowBullOk;

  const bearWallOrVwapSniper =
    (askWallNear || (tech.ema9 < tech.ema21 && tech.macdHist < 0)) &&
    sniperShortZone &&
    tech.volumeRatio >= 0.8 &&
    bearCount >= 4 &&
    bearCount > bullCount &&
    orderflowBearOk;

  let action: TradeSide = 'SKIP';
  let confidence = Math.round(clamp(48 + Math.abs(composite) * 0.35, 40, 64));
  let reason = `${tech.regime} — VWAP ${tech.vwapDistPct >= 0 ? '+' : ''}${tech.vwapDistPct.toFixed(2)}% (${bullCount}B/${bearCount}S).`;

  if (drawdownPct >= maxDrawdownPct * 0.9) {
    action = 'SKIP';
    confidence = 90;
    reason = `Drawdown shield active (${drawdownPct.toFixed(2)}% / ${maxDrawdownPct.toFixed(1)}%).`;
  } else if (spreadBps > 10) {
    action = 'SKIP';
    confidence = 82;
    reason = `Spread wide (${spreadBps.toFixed(1)} bps) — avoiding slippage.`;
  } else if (bullSweepSniper || bullObSniper || bullWallOrVwapSniper) {
    action = 'BUY';
    confidence = Math.round(
      clamp(72 + Math.abs(composite) * 0.25 + (bullSweepSniper ? 7 : 0), 72, 95)
    );
    const tag = bullSweepSniper
      ? 'SNIPER BULL_SWEEP'
      : bullObSniper
        ? `SNIPER ${smc.orderBlockSignal !== 'NONE' ? smc.orderBlockSignal : smc.fvgSignal}`
        : bidWallNear
          ? 'SNIPER BID_WALL+VWAP'
          : 'SNIPER VWAP_FLIP';
    reason = `${tag} (${tech.vwapDistPct >= 0 ? '+' : ''}${tech.vwapDistPct.toFixed(2)}% VWAP): CVD ${micro?.takerDeltaPct ?? 0}%, Book ${micro?.orderbookImbalancePct ?? 0}%, Close ${(tech.candleClosePos * 100).toFixed(0)}%.`;
  } else if (bearSweepSniper || bearObSniper || bearWallOrVwapSniper) {
    if (params.hasOpenPosition || allowShorts) {
      action = 'SELL';
      confidence = Math.round(
        clamp(72 + Math.abs(composite) * 0.25 + (bearSweepSniper ? 7 : 0), 72, 95)
      );
      const tag = bearSweepSniper
        ? 'SNIPER BEAR_SWEEP'
        : bearObSniper
          ? `SNIPER ${smc.orderBlockSignal !== 'NONE' ? smc.orderBlockSignal : smc.fvgSignal}`
          : askWallNear
            ? 'SNIPER ASK_WALL+VWAP'
            : 'SNIPER VWAP_REJECT';
      reason = `${tag} (${tech.vwapDistPct >= 0 ? '+' : ''}${tech.vwapDistPct.toFixed(2)}% VWAP): CVD ${micro?.takerDeltaPct ?? 0}%, Book ${micro?.orderbookImbalancePct ?? 0}%, Close ${(tech.candleClosePos * 100).toFixed(0)}%.`;
    } else {
      action = 'SKIP';
      confidence = 60;
      reason = `Bearish Sniper setup (${bearCount}S) — flat with shorts disabled.`;
    }
  }

  const stopLossPct = Number(clamp(Math.max(baseSlPct, tech.atrPct * 1.8, 0.95), 0.9, 2.5).toFixed(2));
  const takeProfitPct = Number(clamp(Math.max(baseTpPct, stopLossPct * 1.9), 1.8, 5.0).toFixed(2));

  return {
    action,
    confidence,
    stopLossPct,
    takeProfitPct,
    riskMultiplier: confidence >= 82 ? 1.1 : confidence >= 74 ? 1.0 : 0.85,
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
    ? 'You are an institutional crypto exit manager protecting peak profits on 5x leverage. Return ONLY valid JSON with keys: action ("BUY"|"SELL"|"SKIP"), confidence (0-100), stopLossPct (number), takeProfitPct (number), riskMultiplier (number), reason (string). If holding a profitable LONG and Taker CVD turns negative OR RSI >= 62 OR Ask Wall/BSL rejects price OR Bearish OB/Sweep appears, return SELL (confidence >= 72) to lock peak profit. If holding a profitable SHORT and Taker CVD turns positive OR RSI <= 38 OR Bid Wall/SSL bounces OR Bullish OB/Sweep appears, return BUY (confidence >= 72). If orderflow still favors the trade, return SKIP to HOLD.'
    : 'You are an institutional Sniper Orderflow crypto trader on 5x futures. Return ONLY valid JSON with keys: action ("BUY"|"SELL"|"SKIP"), confidence (0-100), stopLossPct (number), takeProfitPct (number), riskMultiplier (number), reason (string). RULES: (1) Evaluate each coin strictly on its OWN VWAP, Orderflow (CVD + L2 Walls), and SMC Sweep/OB (do NOT assume it must follow BTC). (2) Never enter late: skip LONG if > +0.60% above VWAP or RSI > 60; skip SHORT if < -0.60% below VWAP or RSI < 40. (3) Approve BUY/SELL (confidence >= 72) when Sweep/OB/VWAP Reclaim + Taker CVD + L2 Orderbook + Candle Close absorption confirm the turn. (4) Keep stopLossPct 0.9%–2.2% and takeProfitPct 1.8%–4.2%.';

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
          temperature: 0.15,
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

  const isExitCheck = params.hasOpenPosition && (params.openPositionRoePct ?? 0) >= 4.0;
  const { smc } = params.tech;
  const m = params.micro;
  const prompt = [
    `Pair: ${params.instId} on OKX 5x Futures (5m candles) | Price: ${params.tech.price}`,
    `Regime: ${params.tech.regime} | Trend Bias: ${params.tech.trendBias} | Candle Close Pos: ${(params.tech.candleClosePos * 100).toFixed(0)}% (100%=high, 0%=low)`,
    params.hasOpenPosition
      ? `ACTIVE POSITION: ${params.openPositionSide ?? 'OPEN'} | Current 5x ROE: ${(params.openPositionRoePct ?? 0).toFixed(2)}% (Decide TAKE-PROFIT EXIT vs HOLD)`
      : `MODE: Sniper Orderflow Entry Evaluation`,
    `--- VWAP, SMART MONEY & LIQUIDITY MAP ---`,
    `VWAP: ${params.tech.vwap.toPrecision(6)} (Distance from VWAP: ${params.tech.vwapDistPct >= 0 ? '+' : ''}${params.tech.vwapDistPct.toFixed(2)}%)`,
    `Liquidity Sweep: ${smc.liquiditySweep} (Level: ${smc.sweepLevel || 'n/a'})`,
    `Order Block: ${smc.orderBlockSignal} (Zone: ${smc.obZone}) | FVG: ${smc.fvgSignal}`,
    `Volume Profile POC: ${smc.pocPrice.toPrecision(6)} | BSL Pool: ${smc.bslPool.toPrecision(6)} | SSL Pool: ${smc.sslPool.toPrecision(6)} | Magnet: ${smc.heatmapBias}`,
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
    `RSI(14): ${params.tech.rsi14.toFixed(1)} | EMA9: ${params.tech.ema9.toFixed(5)} | EMA21: ${params.tech.ema21.toFixed(5)} | EMA50: ${params.tech.ema50.toFixed(5)}`,
    `MACD Hist: ${params.tech.macdHist.toFixed(6)} | ATR%: ${params.tech.atrPct.toFixed(3)}% | Vol Ratio: ${params.tech.volumeRatio.toFixed(2)}x | Spread: ${params.spreadBps.toFixed(1)} bps`,
    `Account Equity: $${params.equity.toFixed(2)} | DD: ${params.drawdownPct.toFixed(2)}% / Cap ${params.maxDrawdownPct}% | WinRate: ${params.winRatePct.toFixed(1)}%`,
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
      stopLossPct: Number(clamp(Number(parsed.stopLossPct ?? quantBaseline.stopLossPct), 0.9, 2.5).toFixed(2)),
      takeProfitPct: Number(clamp(Number(parsed.takeProfitPct ?? quantBaseline.takeProfitPct), 1.8, 5.0).toFixed(2)),
      riskMultiplier: Number(clamp(Number(parsed.riskMultiplier ?? 1), 0.5, 1.25).toFixed(2)),
      reason: String(parsed.reason || 'Groq AI Sniper decision').slice(0, 140),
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
