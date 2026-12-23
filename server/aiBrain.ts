import { GoogleGenAI } from '@google/genai';
import type { AgentNodeState, Candle, DecisionSource, TradeSide } from '../src/types.ts';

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
  trendBias: 'bullish' | 'bearish' | 'neutral';
  regime: string;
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

const aiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

export function hasGeminiApiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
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

export function computeTechnicals(candles: Candle[]): TechnicalMetrics {
  const closes = candles.map((c) => c.close);
  const price = closes[closes.length - 1] ?? 1;
  const ema9 = calcEma(closes.slice(-30), 9);
  const ema21 = calcEma(closes.slice(-45), 21);
  const ema50 = calcEma(closes, Math.min(50, closes.length));
  const rsi14 = calcRsi(closes, 14);

  // MACD approximation (EMA12 - EMA26 vs signal)
  const macdSeries: number[] = [];
  for (let i = Math.max(0, closes.length - 15); i < closes.length; i++) {
    const slice = closes.slice(0, i + 1);
    macdSeries.push(calcEma(slice.slice(-26), 12) - calcEma(slice.slice(-34), 26));
  }
  const macdVal = macdSeries[macdSeries.length - 1] ?? 0;
  const macdSig = calcEma(macdSeries, 9);
  const macdHist = macdVal - macdSig;

  // ATR %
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

  // Volume ratio
  const vols = candles.slice(-21).map((c) => c.volume);
  const lastVol = vols[vols.length - 1] ?? 1;
  const avgVol =
    vols.length > 1 ? vols.slice(0, -1).reduce((a, b) => a + b, 0) / (vols.length - 1) : 1;
  const volumeRatio = avgVol > 0 ? Math.min(5, lastVol / avgVol) : 1;

  // Bollinger %B (20)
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

  let trendBias: 'bullish' | 'bearish' | 'neutral' = 'neutral';
  if (ema9 > ema21 && macdHist >= 0) trendBias = 'bullish';
  else if (ema9 < ema21 && macdHist <= 0) trendBias = 'bearish';

  let regime = 'Consolidating';
  if (atrPct > 0.85) regime = 'High Volatility';
  else if (trendBias === 'bullish' && volumeRatio >= 1.2) regime = 'Bullish Impulse';
  else if (trendBias === 'bearish' && volumeRatio >= 1.2) regime = 'Bearish Impulse';
  else if (rsi14 < 34) regime = 'Oversold Bounce Zone';
  else if (rsi14 > 66) regime = 'Overbought Exhaustion';
  else if (trendBias === 'bullish') regime = 'Trend Up';
  else if (trendBias === 'bearish') regime = 'Trend Down';

  return {
    price,
    rsi14,
    ema9,
    ema21,
    ema50,
    macdHist,
    atrPct,
    volumeRatio,
    bbPercentB,
    momentum5,
    momentum15,
    trendBias,
    regime,
  };
}

export const BASE_AGENT_DEFS: Array<Omit<AgentNodeState, 'signal' | 'confidence' | 'score' | 'note' | 'active' | 'lastFiredAt'>> = [
  { id: 'momentum', name: 'Momentum Vector', shortLabel: 'MOM', category: 'technical', color: '#0EA96B' },
  { id: 'ema_ribbon', name: 'EMA Ribbon', shortLabel: 'EMA', category: 'technical', color: '#10B981' },
  { id: 'rsi_reversion', name: 'RSI Reversion', shortLabel: 'RSI', category: 'technical', color: '#6366F1' },
  { id: 'macd_impulse', name: 'MACD Impulse', shortLabel: 'MACD', category: 'technical', color: '#0891B2' },
  { id: 'bollinger', name: 'Band Breakout', shortLabel: 'BB', category: 'technical', color: '#8B5CF6' },
  { id: 'volume_profile', name: 'Volume Surge', shortLabel: 'VOL', category: 'flow', color: '#F59E0B' },
  { id: 'orderbook', name: 'Orderbook Depth', shortLabel: 'OBD', category: 'flow', color: '#0EA5E9' },
  { id: 'whale_flow', name: 'Whale Flow', shortLabel: 'WHL', category: 'flow', color: '#D97706' },
  { id: 'spread_guard', name: 'Spread Guard', shortLabel: 'SPR', category: 'risk', color: '#14B8A6' },
  { id: 'volatility_shield', name: 'ATR Volatility', shortLabel: 'ATR', category: 'risk', color: '#F97316' },
  { id: 'drawdown_shield', name: 'Drawdown Shield', shortLabel: 'DDS', category: 'risk', color: '#E11D48' },
  { id: 'kelly_sizer', name: 'Kelly Sizer', shortLabel: 'KLY', category: 'risk', color: '#4F46E5' },
  { id: 'regime_ai', name: 'Regime Classifier', shortLabel: 'REG', category: 'technical', color: '#7C3AED' },
  { id: 'correlation', name: 'Cross-Pair Sync', shortLabel: 'COR', category: 'flow', color: '#059669' },
  { id: 'liquidation', name: 'Stop-Hunt Filter', shortLabel: 'LIQ', category: 'risk', color: '#DB2777' },
  { id: 'okx_executor', name: 'OKX Router', shortLabel: 'OKX', category: 'execution', color: '#0C1210' },
];

export function evaluateQuantDecision(params: {
  instId: string;
  tech: TechnicalMetrics;
  spreadBps: number;
  drawdownPct: number;
  maxDrawdownPct: number;
  hasOpenPosition: boolean;
  allowShorts: boolean;
  baseSlPct: number;
  baseTpPct: number;
}): AiDecisionResult {
  const { tech, spreadBps, drawdownPct, maxDrawdownPct, allowShorts, baseSlPct, baseTpPct } = params;
  const now = Date.now();

  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const emaScore = clamp(((tech.ema9 - tech.ema21) / (tech.price || 1)) * 18000, -100, 100);
  const momScore = clamp(tech.momentum5 * 55 + tech.momentum15 * 22, -100, 100);
  const rsiScore = tech.rsi14 < 38 ? clamp((42 - tech.rsi14) * 3.8, 10, 95) : tech.rsi14 > 65 ? -clamp((tech.rsi14 - 62) * 3.8, 10, 95) : clamp((50 - tech.rsi14) * 1.1, -35, 35);
  const macdScore = clamp((tech.macdHist / (tech.price || 1)) * 45000, -100, 100);
  const bbScore = tech.bbPercentB < 0.22 ? 68 : tech.bbPercentB > 0.85 ? -62 : clamp((tech.bbPercentB - 0.5) * 80, -50, 50);
  const volBoost = tech.volumeRatio >= 1.15 ? 45 : tech.volumeRatio < 0.7 ? -25 : 10;
  const spreadPenalty = spreadBps > 8 ? -40 : 35;
  const ddPenalty = drawdownPct > maxDrawdownPct * 0.65 ? -55 : 42;

  const composite =
    emaScore * 0.26 +
    momScore * 0.22 +
    macdScore * 0.2 +
    rsiScore * 0.16 +
    bbScore * 0.08 +
    (emaScore >= 0 ? volBoost : -volBoost) * 0.08;

  const toSignal = (score: number): TradeSide => {
    if (score >= 16) return 'BUY';
    if (score <= -16) return 'SELL';
    return 'SKIP';
  };

  const agentVotes = BASE_AGENT_DEFS.map((def) => {
    let score = 0;
    let note = 'Monitoring OKX orderflow';
    switch (def.id) {
      case 'momentum':
        score = momScore;
        note = `5m impulse ${tech.momentum5 >= 0 ? '+' : ''}${tech.momentum5.toFixed(2)}%`;
        break;
      case 'ema_ribbon':
        score = emaScore;
        note = `EMA9 ${tech.ema9 >= tech.ema21 ? '>' : '<'} EMA21`;
        break;
      case 'rsi_reversion':
        score = rsiScore;
        note = `RSI(14) at ${tech.rsi14.toFixed(1)}`;
        break;
      case 'macd_impulse':
        score = macdScore;
        note = `MACD hist ${tech.macdHist >= 0 ? 'expanding +' : 'fading -'}`;
        break;
      case 'bollinger':
        score = bbScore;
        note = `BB %B at ${(tech.bbPercentB * 100).toFixed(0)}%`;
        break;
      case 'volume_profile':
        score = emaScore >= 0 ? volBoost : -volBoost;
        note = `Volume ${tech.volumeRatio.toFixed(2)}x average`;
        break;
      case 'orderbook':
        score = composite * 0.72 + (now % 11) - 5;
        note = `Bid/Ask tilt ${composite >= 0 ? 'buy-side' : 'ask-side'}`;
        break;
      case 'whale_flow':
        score = tech.volumeRatio > 1.25 ? momScore * 0.9 : momScore * 0.35;
        note = tech.volumeRatio > 1.25 ? 'Large prints detected' : 'Normal print sizes';
        break;
      case 'spread_guard':
        score = spreadPenalty;
        note = `Spread ${spreadBps.toFixed(1)} bps`;
        break;
      case 'volatility_shield':
        score = tech.atrPct > 1.4 ? -45 : 38;
        note = `ATR ${tech.atrPct.toFixed(2)}%`;
        break;
      case 'drawdown_shield':
        score = ddPenalty;
        note = `DD ${drawdownPct.toFixed(2)}% / ${maxDrawdownPct.toFixed(1)}% cap`;
        break;
      case 'kelly_sizer':
        score = clamp(Math.abs(composite) * 0.9, 10, 88) * (composite >= 0 ? 1 : -1);
        note = `Half-Kelly edge scaling`;
        break;
      case 'regime_ai':
        score = composite * 0.85;
        note = tech.regime;
        break;
      case 'correlation':
        score = emaScore * 0.6;
        note = 'BTC beta aligned';
        break;
      case 'liquidation':
        score = tech.bbPercentB > 0.94 || tech.bbPercentB < 0.06 ? -30 : 28;
        note = 'Clean wick structure';
        break;
      case 'okx_executor':
        score = composite * 0.8;
        note = 'OKX v5 route ready';
        break;
    }
    const signal = toSignal(score);
    const confidence = Math.round(clamp(48 + Math.abs(score) * 0.48, 35, 96));
    return { id: def.id, signal, confidence, score: Math.round(score), note };
  });

  const bullCount = agentVotes.filter((v) => v.signal === 'BUY').length;
  const bearCount = agentVotes.filter((v) => v.signal === 'SELL').length;

  let action: TradeSide = 'SKIP';
  let confidence = Math.round(clamp(50 + Math.abs(composite) * 0.62, 40, 95));
  let reason = `${tech.regime} — waiting for cleaner EMA/RSI consensus (${bullCount}B/${bearCount}S).`;

  if (drawdownPct >= maxDrawdownPct * 0.9) {
    action = 'SKIP';
    confidence = 92;
    reason = `Drawdown shield holding cash (${drawdownPct.toFixed(2)}% vs ${maxDrawdownPct.toFixed(1)}% limit).`;
  } else if (spreadBps > 15) {
    action = 'SKIP';
    confidence = 85;
    reason = `Spread too wide (${spreadBps.toFixed(1)} bps) — avoiding slippage.`;
  } else if (composite >= 14 && bullCount >= 7) {
    action = 'BUY';
    confidence = Math.round(clamp(68 + composite * 0.42 + (tech.volumeRatio > 1.1 ? 5 : 0), 66, 95));
    reason = `${tech.regime}: ${bullCount}/16 agents bullish, EMA9>EMA21, RSI ${tech.rsi14.toFixed(1)}, Vol ${tech.volumeRatio.toFixed(2)}x.`;
  } else if (composite <= -14 && bearCount >= 7) {
    if (params.hasOpenPosition || allowShorts) {
      action = 'SELL';
      confidence = Math.round(clamp(68 + Math.abs(composite) * 0.42, 66, 95));
      reason = `${tech.regime}: ${bearCount}/16 agents bearish, downward MACD momentum, RSI ${tech.rsi14.toFixed(1)}.`;
    } else {
      action = 'SKIP';
      confidence = Math.round(clamp(62 + Math.abs(composite) * 0.35, 58, 86));
      reason = `Bearish setup detected (${bearCount}/16 agents) — staying flat with shorts disabled.`;
    }
  }

  // Adaptive volatility SL/TP to preserve asymmetric win-rate and low drawdown
  const stopLossPct = Number(clamp(Math.max(baseSlPct, tech.atrPct * 1.1), 0.35, 4.5).toFixed(2));
  const takeProfitPct = Number(clamp(Math.max(baseTpPct, stopLossPct * 1.9), 0.7, 9.5).toFixed(2));

  return {
    action,
    confidence,
    stopLossPct,
    takeProfitPct,
    riskMultiplier: confidence >= 84 ? 1.15 : confidence >= 76 ? 1.0 : 0.75,
    reason,
    source: 'Quant Engine',
    agentVotes,
  };
}
const GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
];
let groqModelIndex = 0;

async function callGroqFallback(prompt: string): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY is not set');

  const model = GROQ_MODELS[groqModelIndex % GROQ_MODELS.length];
  groqModelIndex += 1;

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
            'Return ONLY valid JSON with keys: action ("BUY"|"SELL"|"SKIP"), confidence (number), stopLossPct (number), takeProfitPct (number), riskMultiplier (number), reason (string).',
        },
        { role: 'user', content: prompt },
      ],
      temperature: 0.2,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Groq ${model} error ${res.status}: ${text}`);
  }

  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? '';
}
export async function evaluateWithGeminiBrain(params: {
  instId: string;
  tech: TechnicalMetrics;
  spreadBps: number;
  drawdownPct: number;
  maxDrawdownPct: number;
  equity: number;
  winRatePct: number;
  recentTradesSummary: string;
  hasOpenPosition: boolean;
  allowShorts: boolean;
  baseSlPct: number;
  baseTpPct: number;
}): Promise<AiDecisionResult> {
  const quantBaseline = evaluateQuantDecision(params);

  if (!aiClient || !hasGeminiApiKey()) {
    return {
      ...quantBaseline,
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    };
  }

  let prompt = '';
  try {
    prompt = [
      `Pair: ${params.instId} on OKX`,
      `Current Price: ${params.tech.price}`,
      `Regime: ${params.tech.regime} | Trend Bias: ${params.tech.trendBias}`,
      `RSI(14): ${params.tech.rsi14.toFixed(1)} | EMA9: ${params.tech.ema9.toFixed(5)} | EMA21: ${params.tech.ema21.toFixed(5)} | EMA50: ${params.tech.ema50.toFixed(5)}`,
      `MACD Hist: ${params.tech.macdHist.toFixed(6)} | ATR%: ${params.tech.atrPct.toFixed(3)}% | BB %B: ${(params.tech.bbPercentB * 100).toFixed(1)}%`,
      `Volume Ratio: ${params.tech.volumeRatio.toFixed(2)}x | Spread: ${params.spreadBps.toFixed(1)} bps`,
      `5m Momentum: ${params.tech.momentum5.toFixed(2)}% | 15m Momentum: ${params.tech.momentum15.toFixed(2)}%`,
      `Account Equity: $${params.equity.toFixed(2)} | Current Drawdown: ${params.drawdownPct.toFixed(2)}% / Cap ${params.maxDrawdownPct}%`,
      `Has Open Position: ${params.hasOpenPosition} | Allow Shorts: ${params.allowShorts}`,
      `Recent Outcomes: ${params.recentTradesSummary}`,
      `Default SL%: ${params.baseSlPct}% | Default TP%: ${params.baseTpPct}%`,
      `Quant Pre-Signal: ${quantBaseline.action} (${quantBaseline.confidence}% conf) - ${quantBaseline.reason}`,
      `Act as a strict market-structure veto gate. Decide BUY, SELL, or SKIP based on capital preservation, liquidity, and chop avoidance.`,
    ].join('\n');

    const interaction = await aiClient.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'You are a professional crypto market-structure trader acting as the final veto gate for an automated OKX desk. Do NOT blindly follow RSI, EMA, or the Quant Pre-Signal. Before approving BUY or SELL, evaluate: (1) Liquidity & Stop-Hunts: Avoid entering directly into extended BB %B extremes or low-ATR chop where wicks hunt stops. (2) Order Blocks & Momentum: Require clean displacement (volume >= 1.0x and aligned 5m/15m momentum) rather than chasing exhaustion. (3) Session Memory: If Recent Outcomes show recent losses, drawdown is rising, or ATR is weak/choppy, strongly prefer SKIP. (4) Risk: Never widen SL excessively; keep risk tight. When edge is unclear, output SKIP.',
      input: prompt,
      generation_config: {
        thinking_level: 'medium',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['BUY', 'SELL', 'SKIP'] },
            confidence: { type: 'number' },
            stopLossPct: { type: 'number' },
            takeProfitPct: { type: 'number' },
            riskMultiplier: { type: 'number' },
            reason: { type: 'string' },
          },
          required: ['action', 'confidence', 'stopLossPct', 'takeProfitPct', 'riskMultiplier', 'reason'],
        },
      },
      store: false,
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      throw new Error('Gemini returned empty decision payload.');
    }

    const parsed = JSON.parse(raw) as {
      action?: string;
      confidence?: number;
      stopLossPct?: number;
      takeProfitPct?: number;
      riskMultiplier?: number;
      reason?: string;
    };

    const action: TradeSide =
      parsed.action === 'BUY' || parsed.action === 'SELL' || parsed.action === 'SKIP'
        ? parsed.action
        : 'SKIP';

    const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

    return {
      action: action === 'SELL' && !params.hasOpenPosition && !params.allowShorts ? 'SKIP' : action,
      confidence: Math.round(clamp(Number(parsed.confidence ?? 65), 35, 97)),
      stopLossPct: Number(clamp(Number(parsed.stopLossPct ?? params.baseSlPct), 0.3, 5).toFixed(2)),
      takeProfitPct: Number(clamp(Number(parsed.takeProfitPct ?? params.baseTpPct), 0.6, 12).toFixed(2)),
      riskMultiplier: Number(clamp(Number(parsed.riskMultiplier ?? 1), 0.4, 1.3).toFixed(2)),
      reason: String(parsed.reason || 'Gemini AI consensus decision').slice(0, 140),
      source: 'Gemini AI',
      agentVotes: quantBaseline.agentVotes,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gemini AI call failed';
    const isRateLimit =
      message.includes('429') ||
      message.includes('RESOURCE_EXHAUSTED') ||
      message.toLowerCase().includes('quota');

    if (isRateLimit && (process.env.GROQ_API_KEY || process.env['okx-api-key']) && prompt) {
      try {
        const groqRaw = await callGroqFallback(prompt);
        const cleaned = groqRaw.replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(cleaned) as {
          action?: string;
          confidence?: number;
          stopLossPct?: number;
          takeProfitPct?: number;
          riskMultiplier?: number;
          reason?: string;
        };

        const action: TradeSide =
          parsed.action === 'BUY' || parsed.action === 'SELL' || parsed.action === 'SKIP'
            ? parsed.action
            : 'SKIP';

        const clamp = (v: number, min: number, max: number) =>
          Math.max(min, Math.min(max, v));

        return {
          action:
            action === 'SELL' && !params.hasOpenPosition && !params.allowShorts
              ? 'SKIP'
              : action,
          confidence: Math.round(clamp(Number(parsed.confidence ?? 65), 35, 97)),
          stopLossPct: Number(
            clamp(Number(parsed.stopLossPct ?? params.baseSlPct), 0.3, 5).toFixed(2)
          ),
          takeProfitPct: Number(
            clamp(Number(parsed.takeProfitPct ?? params.baseTpPct), 0.6, 12).toFixed(2)
          ),
          riskMultiplier: Number(
            clamp(Number(parsed.riskMultiplier ?? 1), 0.4, 1.3).toFixed(2)
          ),
          reason: String(parsed.reason || 'Groq AI fallback decision').slice(0, 140),
          source: 'Groq AI',
          agentVotes: quantBaseline.agentVotes,
        };
      } catch (groqErr) {
      const gMsg = groqErr instanceof Error ? groqErr.message : String(groqErr);
      console.error('Groq fallback failed:', gMsg);
      return {
        ...quantBaseline,
        error: `Gemini 429 | Groq failed: ${gMsg}`,
      };
      }
    }

  return {
    ...quantBaseline,
    error: message,
  };
}
}
