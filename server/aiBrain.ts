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
  macdHist: number;
  atrPct: number;
  volumeRatio: number;
  bbPercentB: number;
  momentum5: number;
  momentum15: number;
  efficiencyRatio: number;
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

function computeSmartMoney(candles: Candle[], price: number): SmartMoneyMetrics {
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

  const recent2 = candles.slice(-2);
  const last = candles[n - 1];
  let liquiditySweep: SmartMoneyMetrics['liquiditySweep'] = 'NONE';
  let sweepLevel = 0;

  const sweptLow = recent2.some((c) => c.low < sslPool);
  const sweptHigh = recent2.some((c) => c.high > bslPool);
  if (sweptLow && last.close > sslPool && last.close >= last.open) {
    liquiditySweep = 'BULL_SWEEP';
    sweepLevel = sslPool;
  } else if (sweptHigh && last.close < bslPool && last.close <= last.open) {
    liquiditySweep = 'BEAR_SWEEP';
    sweepLevel = bslPool;
  }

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
    orderBlockSignal: 'NONE',
    obZone: 'None',
    fvgSignal: 'NONE',
    pocPrice: price,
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

  const p5 = closes[Math.max(0, closes.length - 6)] ?? price;
  const p15 = closes[Math.max(0, closes.length - 16)] ?? price;
  const momentum5 = ((price - p5) / p5) * 100;
  const momentum15 = ((price - p15) / p15) * 100;

  const erSlice = closes.slice(-16);
  let sumDiff = 0;
  for (let i = 1; i < erSlice.length; i++) {
    sumDiff += Math.abs(erSlice[i] - erSlice[i - 1]);
  }
  const netMove = erSlice.length > 1 ? Math.abs(erSlice[erSlice.length - 1] - erSlice[0]) : 0;
  const efficiencyRatio = sumDiff > 0 ? Number((netMove / sumDiff).toFixed(2)) : 0;

  const smc = computeSmartMoney(candles, price);

  let trendBias: 'bullish' | 'bearish' | 'neutral' = 'neutral';
  if (ema9 > ema21 && macdHist >= 0) trendBias = 'bullish';
  else if (ema9 < ema21 && macdHist <= 0) trendBias = 'bearish';

  let regime = 'Consolidating';
  if (atrPct < 0.08) regime = 'Dead Low Vol';
  else if (smc.liquiditySweep === 'BULL_SWEEP') regime = 'Bullish Sweep';
  else if (smc.liquiditySweep === 'BEAR_SWEEP') regime = 'Bearish Sweep';
  else if (trendBias === 'bullish') regime = 'Uptrend';
  else if (trendBias === 'bearish') regime = 'Downtrend';

  return {
    price,
    rsi14,
    ema9,
    ema21,
    ema50,
    macdHist,
    atrPct,
    volumeRatio,
    bbPercentB: 0.5,
    momentum5,
    momentum15,
    efficiencyRatio,
    lastCandleBull,
    candleClosePos,
    trendBias,
    regime,
    smc,
  };
}

export const BASE_AGENT_DEFS: Array<Omit<AgentNodeState, 'signal' | 'confidence' | 'score' | 'note' | 'active' | 'lastFiredAt'>> = [
  { id: 'momentum', name: 'Momentum', shortLabel: 'MOM', category: 'technical', color: '#0EA96B' },
  { id: 'ema_ribbon', name: 'EMA 9/21 Cross', shortLabel: 'EMA', category: 'technical', color: '#10B981' },
  { id: 'rsi_reversion', name: 'RSI Filter', shortLabel: 'RSI', category: 'technical', color: '#6366F1' },
  { id: 'macd_impulse', name: 'MACD Impulse', shortLabel: 'MACD', category: 'technical', color: '#0891B2' },
  { id: 'bollinger', name: 'Candle Body', shortLabel: 'CDL', category: 'technical', color: '#8B5CF6' },
  { id: 'volume_profile', name: 'Volume Surge', shortLabel: 'VOL', category: 'flow', color: '#F59E0B' },
  { id: 'orderbook', name: 'L2 Orderbook', shortLabel: 'OBD', category: 'flow', color: '#0EA5E9' },
  { id: 'whale_flow', name: 'Taker CVD', shortLabel: 'CVD', category: 'flow', color: '#D97706' },
  { id: 'spread_guard', name: 'Spread Guard', shortLabel: 'SPR', category: 'risk', color: '#14B8A6' },
  { id: 'volatility_shield', name: 'ATR Filter', shortLabel: 'ATR', category: 'risk', color: '#F97316' },
  { id: 'drawdown_shield', name: 'Drawdown Guard', shortLabel: 'DDS', category: 'risk', color: '#E11D48' },
  { id: 'kelly_sizer', name: 'Position Sizer', shortLabel: 'SIZ', category: 'risk', color: '#4F46E5' },
  { id: 'regime_ai', name: 'Regime Bias', shortLabel: 'REG', category: 'technical', color: '#7C3AED' },
  { id: 'correlation', name: 'EMA50 Filter', shortLabel: 'E50', category: 'flow', color: '#059669' },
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
  const emaScore = clamp(((tech.ema9 - tech.ema21) / (tech.price || 1)) * 18000, -100, 100);
  const ema50Score = clamp(((tech.price - tech.ema50) / (tech.price || 1)) * 10000, -100, 100);
  const momScore = clamp(tech.momentum5 * 50, -100, 100);
  const macdScore = clamp((tech.macdHist / (tech.price || 1)) * 45000, -100, 100);
  const rsiScore =
    tech.rsi14 >= 45 && tech.rsi14 <= 66
      ? 40
      : tech.rsi14 >= 34 && tech.rsi14 <= 55
        ? -40
        : 0;
  const cdlScore = tech.lastCandleBull ? 40 : -40;
  const volScore = tech.volumeRatio >= 0.6 ? (tech.lastCandleBull ? 35 : -35) : 0;
  const sweepScore = smc.liquiditySweep === 'BULL_SWEEP' ? 75 : smc.liquiditySweep === 'BEAR_SWEEP' ? -75 : 0;
  const cvdScore = micro ? clamp(micro.takerDeltaPct * 1.6, -90, 90) : 0;
  const obdScore = micro ? clamp(micro.orderbookImbalancePct * 1.4, -90, 90) : 0;

  const composite = emaScore * 0.3 + cvdScore * 0.3 + momScore * 0.2 + macdScore * 0.1 + sweepScore * 0.1;

  const toSignal = (score: number): TradeSide => {
    if (score >= 18) return 'BUY';
    if (score <= -18) return 'SELL';
    return 'SKIP';
  };

  const agentVotes = BASE_AGENT_DEFS.map((def) => {
    let score = 0;
    let note = 'Neutral';
    switch (def.id) {
      case 'momentum':
        score = momScore;
        note = `5m move ${tech.momentum5 >= 0 ? '+' : ''}${tech.momentum5.toFixed(2)}%`;
        break;
      case 'ema_ribbon':
        score = emaScore;
        note = `EMA9 ${tech.ema9 >= tech.ema21 ? '>' : '<'} EMA21`;
        break;
      case 'rsi_reversion':
        score = rsiScore;
        note = `RSI ${tech.rsi14.toFixed(1)}`;
        break;
      case 'macd_impulse':
        score = macdScore;
        note = `MACD ${tech.macdHist >= 0 ? '+' : '-'}`;
        break;
      case 'bollinger':
        score = cdlScore;
        note = tech.lastCandleBull ? 'Green 5m candle' : 'Red 5m candle';
        break;
      case 'volume_profile':
        score = volScore;
        note = `Vol ${tech.volumeRatio.toFixed(2)}x`;
        break;
      case 'orderbook':
        score = obdScore;
        note = micro ? `Book ${micro.orderbookImbalancePct}%` : 'Awaiting L2';
        break;
      case 'whale_flow':
        score = cvdScore;
        note = micro ? `CVD ${micro.takerDeltaPct}%` : 'Awaiting tape';
        break;
      case 'spread_guard':
        score = 0;
        note = `Spread ${spreadBps.toFixed(1)} bps`;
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
        note = 'Fixed 31.5% 5x sizing';
        break;
      case 'regime_ai':
        score = tech.trendBias === 'bullish' ? 35 : tech.trendBias === 'bearish' ? -35 : 0;
        note = tech.regime;
        break;
      case 'correlation':
        score = ema50Score;
        note = `Price ${tech.price >= tech.ema50 ? '>' : '<'} EMA50`;
        break;
      case 'liquidation':
        score = sweepScore;
        note = smc.liquiditySweep !== 'NONE' ? smc.liquiditySweep : 'No sweep';
        break;
      case 'okx_executor':
        score = 0;
        note = 'OKX 5x Futures ready';
        break;
    }
    const signal = toSignal(score);
    const confidence = Math.round(clamp(48 + Math.abs(score) * 0.45, 40, 95));
    return { id: def.id, signal, confidence, score: Math.round(score), note };
  });

  // SIMPLE, EFFECTIVE 3-RULE STRATEGY (NO VWAP)
  const safeMarket = drawdownPct < maxDrawdownPct * 0.9 && tech.atrPct >= 0.08 && spreadBps <= 8;
  const cvdBull = !micro || micro.takerDeltaPct > 0;
  const cvdBear = !micro || micro.takerDeltaPct < 0;

  const simpleLong =
    safeMarket &&
    tech.lastCandleBull &&
    tech.volumeRatio >= 0.6 &&
    cvdBull &&
    ((tech.ema9 > tech.ema21 && tech.rsi14 >= 45 && tech.rsi14 <= 66) ||
      (smc.liquiditySweep === 'BULL_SWEEP' && tech.rsi14 <= 62));

  const simpleShort =
    safeMarket &&
    !tech.lastCandleBull &&
    tech.volumeRatio >= 0.6 &&
    cvdBear &&
    ((tech.ema9 < tech.ema21 && tech.rsi14 >= 34 && tech.rsi14 <= 55) ||
      (smc.liquiditySweep === 'BEAR_SWEEP' && tech.rsi14 >= 38));

  let action: TradeSide = 'SKIP';
  let confidence = Math.round(clamp(48 + Math.abs(composite) * 0.3, 45, 65));
  let reason = `${tech.regime} — waiting for EMA9/21 + Vol + CVD alignment.`;

  if (drawdownPct >= maxDrawdownPct * 0.9) {
    reason = `Drawdown cap reached (${drawdownPct.toFixed(2)}%).`;
  } else if (tech.atrPct < 0.08) {
    reason = `Low ATR (${tech.atrPct.toFixed(2)}%) — skipping flat market.`;
  } else if (spreadBps > 8) {
    reason = `Wide spread (${spreadBps.toFixed(1)} bps) — skipping.`;
  } else if (simpleLong && !simpleShort) {
    action = 'BUY';
    confidence = Math.round(
      clamp(75 + (micro?.takerDeltaPct ?? 5) * 0.35 + (smc.liquiditySweep === 'BULL_SWEEP' ? 6 : 0), 75, 95)
    );
    reason = `${smc.liquiditySweep === 'BULL_SWEEP' ? 'SWEEP' : 'EMA9>21'} LONG · RSI ${tech.rsi14.toFixed(0)} · CVD ${micro?.takerDeltaPct ?? 0}%`;
  } else if (simpleShort && !simpleLong) {
    if (params.hasOpenPosition || allowShorts) {
      action = 'SELL';
      confidence = Math.round(
        clamp(75 + Math.abs(micro?.takerDeltaPct ?? -5) * 0.35 + (smc.liquiditySweep === 'BEAR_SWEEP' ? 6 : 0), 75, 95)
      );
      reason = `${smc.liquiditySweep === 'BEAR_SWEEP' ? 'SWEEP' : 'EMA9<21'} SHORT · RSI ${tech.rsi14.toFixed(0)} · CVD ${micro?.takerDeltaPct ?? 0}%`;
    } else {
      reason = 'Bearish setup — flat with shorts disabled.';
    }
  }

  const stopLossPct = Number(clamp(Math.max(baseSlPct, tech.atrPct * 1.5, 0.95), 0.9, 1.15).toFixed(2));
  const takeProfitPct = Number(clamp(Math.max(baseTpPct, stopLossPct * 2.0), 2.0, 2.4).toFixed(2));

  return {
    action,
    confidence,
    stopLossPct,
    takeProfitPct,
    riskMultiplier: 1.0,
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

async function callGroqSignalAgent(prompt: string): Promise<string> {
  const apiKey = getGroqApiKey();
  if (!apiKey) throw new Error('GROQ_API_KEY is not set');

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
            {
              role: 'system',
              content:
                'Return ONLY valid JSON with keys: action ("BUY"|"SELL"|"SKIP"), confidence (0-100), stopLossPct (number), takeProfitPct (number), riskMultiplier (number), reason (string). You are a risk filter for a 1H trend breakout. Return the Quant Signal action unless there is a clear reason to SKIP.',
            },
            { role: 'user', content: prompt },
          ],
          temperature: 0.15,
          max_tokens: 300,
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
      if (!content) throw new Error(`${model} empty`);
      groqModelIndex = (groqModelIndex + attempt + 1) % GROQ_MODELS.length;
      return content;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  throw new Error(errors.join(' | ').slice(0, 220) || 'Groq AI call failed');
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
  baseline?: AiDecisionResult;
}): Promise<AiDecisionResult> {
  const quantBaseline = params.baseline ?? evaluateQuantDecision(params);
  if (!hasGroqApiKey()) return quantBaseline;

  const m = params.micro;
  const prompt = [
    `Pair: ${params.instId} | Price: ${params.tech.price} | Regime: ${params.tech.regime}`,
    `EMA9: ${params.tech.ema9.toFixed(5)} | EMA21: ${params.tech.ema21.toFixed(5)} | Vol: ${params.tech.volumeRatio.toFixed(2)}x`,
    `RSI: ${params.tech.rsi14.toFixed(1)} | ATR: ${params.tech.atrPct.toFixed(2)}% | Spread: ${params.spreadBps.toFixed(1)} bps`,
    m ? `Book: ${m.orderbookImbalancePct}% | CVD: ${m.takerDeltaPct}%` : `Orderflow: n/a`,
    `Quant Signal: ${quantBaseline.action} (${quantBaseline.confidence}%) - ${quantBaseline.reason}`,
  ].join('\n');

  try {
    const raw = await callGroqSignalAgent(prompt);
    const cleaned = raw.replace(/```json|```/gi, '').trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('Non-JSON response');
    const parsed = JSON.parse(match[0]) as {
      action?: string;
      confidence?: number;
      stopLossPct?: number;
      takeProfitPct?: number;
      reason?: string;
    };
    const action: TradeSide =
      parsed.action === 'BUY' || parsed.action === 'SELL' || parsed.action === 'SKIP'
        ? parsed.action
        : 'SKIP';
    const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
    const rawConf = Number(parsed.confidence ?? 65);
    const conf = Number.isFinite(rawConf) ? (rawConf <= 1 ? rawConf * 100 : rawConf) : 65;

    return {
      action: action === 'SELL' && !params.hasOpenPosition && !params.allowShorts ? 'SKIP' : action,
      confidence: Math.round(clamp(conf, 35, 97)),
      stopLossPct: Number(clamp(Number(parsed.stopLossPct ?? quantBaseline.stopLossPct), 0.9, 1.15).toFixed(2)),
      takeProfitPct: Number(clamp(Number(parsed.takeProfitPct ?? quantBaseline.takeProfitPct), 2.0, 2.4).toFixed(2)),
      riskMultiplier: 1.0,
      reason: String(parsed.reason || quantBaseline.reason).slice(0, 140),
      source: 'Groq AI',
      agentVotes: quantBaseline.agentVotes,
    };
  } catch (err) {
    return {
      ...quantBaseline,
      error: err instanceof Error ? err.message : 'Groq AI failed',
    };
  }
}
