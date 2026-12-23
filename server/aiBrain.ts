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

export function computeTechnicals(candles: Candle[]): TechnicalMetrics {
  const closes = candles.map((c) => c.close);
  const price = closes[closes.length - 1] ?? 1;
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

  const vols = candles.slice(-21).map((c) => c.volume);
  const lastVol = vols[vols.length - 1] ?? 1;
  const avgVol =
    vols.length > 1 ? vols.slice(0, -1).reduce((a, b) => a + b, 0) / (vols.length - 1) : 1;
  const volumeRatio = avgVol > 0 ? Math.min(5, lastVol / avgVol) : 1;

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
  if (ema9 > ema21 && price > ema50 && macdHist >= 0) trendBias = 'bullish';
  else if (ema9 < ema21 && price < ema50 && macdHist <= 0) trendBias = 'bearish';

  let regime = 'Consolidating';
  if (atrPct > 1.2) regime = 'High Volatility';
  else if (trendBias === 'bullish' && volumeRatio >= 1.15) regime = 'Bullish Impulse';
  else if (trendBias === 'bearish' && volumeRatio >= 1.15) regime = 'Bearish Impulse';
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

  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const emaScore = clamp(((tech.ema9 - tech.ema21) / (tech.price || 1)) * 18000, -100, 100);
  const macroEmaScore = clamp(((tech.price - tech.ema50) / (tech.price || 1)) * 12000, -100, 100);
  const momScore = clamp(tech.momentum5 * 55 + tech.momentum15 * 22, -100, 100);
  const rsiScore =
    tech.rsi14 >= 42 && tech.rsi14 <= 62
      ? clamp((tech.rsi14 - 48) * 3.2, -30, 55)
      : tech.rsi14 > 64
        ? -clamp((tech.rsi14 - 62) * 4, 15, 95)
        : tech.rsi14 < 36
          ? clamp((38 - tech.rsi14) * 3.2, 10, 80)
          : 0;
  const macdScore = clamp((tech.macdHist / (tech.price || 1)) * 45000, -100, 100);
  const bbScore =
    tech.bbPercentB >= 0.45 && tech.bbPercentB <= 0.78
      ? 35
      : tech.bbPercentB <= 0.4 && tech.bbPercentB >= 0.18
        ? -35
        : 0;

  const dirBias = emaScore * 0.35 + macroEmaScore * 0.25 + macdScore * 0.2 + momScore * 0.2;
  const volConfirmed = tech.volumeRatio >= 0.85;
  const volScore = volConfirmed ? (dirBias >= 0 ? 32 : -32) : 0;

  const composite = dirBias + (volConfirmed ? (dirBias >= 0 ? 6 : -6) : -8);

  const toSignal = (score: number): TradeSide => {
    if (score >= 20) return 'BUY';
    if (score <= -20) return 'SELL';
    return 'SKIP';
  };

  const agentVotes = BASE_AGENT_DEFS.map((def) => {
    let score = 0;
    let note = 'Neutral';
    switch (def.id) {
      case 'momentum':
        score = momScore;
        note = `5-bar move ${tech.momentum5 >= 0 ? '+' : ''}${tech.momentum5.toFixed(2)}%`;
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
        note = `MACD hist ${tech.macdHist >= 0 ? '+' : '-'}`;
        break;
      case 'bollinger':
        score = bbScore;
        note = `BB %B at ${(tech.bbPercentB * 100).toFixed(0)}%`;
        break;
      case 'volume_profile':
        score = volScore;
        note = `Volume ${tech.volumeRatio.toFixed(2)}x avg`;
        break;
      case 'orderbook':
        score = spreadBps <= 6 && volConfirmed ? dirBias * 0.55 : 0;
        note = spreadBps <= 6 ? `Tight book (${spreadBps.toFixed(1)} bps)` : 'Thin book';
        break;
      case 'whale_flow':
        score = tech.volumeRatio >= 1.25 ? momScore * 0.8 : 0;
        note = tech.volumeRatio >= 1.25 ? 'Volume spike detected' : 'Normal print size';
        break;
      case 'spread_guard':
        score = 0;
        note = spreadBps > 10 ? `Veto: wide spread ${spreadBps.toFixed(1)} bps` : `Spread ${spreadBps.toFixed(1)} bps OK`;
        break;
      case 'volatility_shield':
        score = 0;
        note = tech.atrPct > 1.8 ? `High ATR ${tech.atrPct.toFixed(2)}%` : `ATR ${tech.atrPct.toFixed(2)}% OK`;
        break;
      case 'drawdown_shield':
        score = 0;
        note = `DD ${drawdownPct.toFixed(2)}% / ${maxDrawdownPct.toFixed(1)}% cap`;
        break;
      case 'kelly_sizer':
        score = Math.abs(composite) >= 20 ? (composite >= 0 ? 25 : -25) : 0;
        note = Math.abs(composite) >= 20 ? 'Setup passes edge threshold' : 'Waiting for edge';
        break;
      case 'regime_ai':
        score = macroEmaScore;
        note = `${tech.regime} (vs EMA50)`;
        break;
      case 'correlation':
        score = Math.abs(emaScore) >= 18 ? emaScore * 0.65 : 0;
        note = 'Trend structure check';
        break;
      case 'liquidation':
        score = 0;
        note = tech.bbPercentB > 0.94 || tech.bbPercentB < 0.06 ? 'Extreme wick zone' : 'Wick structure clean';
        break;
      case 'okx_executor':
        score = 0;
        note = 'OKX v5 route armed';
        break;
    }
    const signal = toSignal(score);
    const confidence = Math.round(clamp(48 + Math.abs(score) * 0.48, 38, 95));
    return { id: def.id, signal, confidence, score: Math.round(score), note };
  });

  const bullCount = agentVotes.filter((v) => v.signal === 'BUY').length;
  const bearCount = agentVotes.filter((v) => v.signal === 'SELL').length;

  const bullAligned =
    tech.price > tech.ema50 &&
    tech.ema9 > tech.ema21 &&
    tech.macdHist > 0 &&
    tech.momentum5 > 0.05 &&
    tech.rsi14 >= 42 &&
    tech.rsi14 <= 64 &&
    tech.volumeRatio >= 0.85;

  const bearAligned =
    tech.price < tech.ema50 &&
    tech.ema9 < tech.ema21 &&
    tech.macdHist < 0 &&
    tech.momentum5 < -0.05 &&
    tech.rsi14 >= 36 &&
    tech.rsi14 <= 58 &&
    tech.volumeRatio >= 0.85;

  let action: TradeSide = 'SKIP';
  let confidence = Math.round(clamp(48 + Math.abs(composite) * 0.35, 40, 64));
  let reason = `${tech.regime} — waiting for EMA50 + MACD + Volume consensus (${bullCount}B/${bearCount}S).`;

  if (drawdownPct >= maxDrawdownPct * 0.9) {
    action = 'SKIP';
    confidence = 90;
    reason = `Drawdown shield holding cash (${drawdownPct.toFixed(2)}% vs ${maxDrawdownPct.toFixed(1)}% limit).`;
  } else if (spreadBps > 10) {
    action = 'SKIP';
    confidence = 82;
    reason = `Spread too wide (${spreadBps.toFixed(1)} bps) — avoiding slippage.`;
  } else if (bullAligned && composite >= 18 && bullCount >= 5) {
    action = 'BUY';
    confidence = Math.round(clamp(68 + composite * 0.38 + (tech.volumeRatio > 1.15 ? 4 : 0), 68, 94));
    reason = `${tech.regime}: ${bullCount} bullish agents, Price>EMA50, EMA9>EMA21, RSI ${tech.rsi14.toFixed(1)}, Vol ${tech.volumeRatio.toFixed(2)}x.`;
  } else if (bearAligned && composite <= -18 && bearCount >= 5) {
    if (params.hasOpenPosition || allowShorts) {
      action = 'SELL';
      confidence = Math.round(clamp(68 + Math.abs(composite) * 0.38 + (tech.volumeRatio > 1.15 ? 4 : 0), 68, 94));
      reason = `${tech.regime}: ${bearCount} bearish agents, Price<EMA50, EMA9<EMA21, RSI ${tech.rsi14.toFixed(1)}, Vol ${tech.volumeRatio.toFixed(2)}x.`;
    } else {
      action = 'SKIP';
      confidence = 60;
      reason = `Bearish setup detected (${bearCount}S) — staying flat with shorts disabled.`;
    }
  }

  const stopLossPct = Number(clamp(Math.max(baseSlPct, tech.atrPct * 1.35), 0.6, 4.5).toFixed(2));
  const takeProfitPct = Number(clamp(Math.max(baseTpPct, stopLossPct * 2.0), 1.2, 9.5).toFixed(2));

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

const GROQ_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
let groqModelIndex = 0;

async function callGroqSignalAgent(prompt: string): Promise<string> {
  const apiKey = getGroqApiKey();
  if (!apiKey) throw new Error('GROQ_API_KEY is not set');

  let lastErr: Error | null = null;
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
                'You are an institutional crypto momentum gatekeeper. Return ONLY valid JSON with keys: action ("BUY"|"SELL"|"SKIP"), confidence (number 0-100), stopLossPct (number), takeProfitPct (number), riskMultiplier (number), reason (string). Only approve BUY/SELL (confidence >= 70) when EMA9/21/50, MACD, RSI, and Volume clearly align without chop or exhaustion.',
            },
            { role: 'user', content: prompt },
          ],
          temperature: 0.15,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Groq ${model} error ${res.status}: ${text}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content?.trim() ?? '';
      if (!content) {
        throw new Error(`Groq ${model} returned empty content`);
      }
      groqModelIndex = (groqModelIndex + attempt + 1) % GROQ_MODELS.length;
      return content;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr ?? new Error('Groq AI call failed');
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

  if (!hasGroqApiKey()) {
    return {
      ...quantBaseline,
      error: 'GROQ_API_KEY is not configured in environment.',
    };
  }

  const prompt = [
    `Pair: ${params.instId} on OKX (5m candles)`,
    `Current Price: ${params.tech.price}`,
    `Regime: ${params.tech.regime} | Trend Bias: ${params.tech.trendBias}`,
    `RSI(14): ${params.tech.rsi14.toFixed(1)} | EMA9: ${params.tech.ema9.toFixed(5)} | EMA21: ${params.tech.ema21.toFixed(5)} | EMA50: ${params.tech.ema50.toFixed(5)}`,
    `MACD Hist: ${params.tech.macdHist.toFixed(6)} | ATR%: ${params.tech.atrPct.toFixed(3)}% | BB %B: ${(params.tech.bbPercentB * 100).toFixed(1)}%`,
    `Volume Ratio: ${params.tech.volumeRatio.toFixed(2)}x | Spread: ${params.spreadBps.toFixed(1)} bps`,
    `Recent 5-bar Move: ${params.tech.momentum5.toFixed(2)}% | 15-bar Move: ${params.tech.momentum15.toFixed(2)}%`,
    `Account Equity: $${params.equity.toFixed(2)} | Drawdown: ${params.drawdownPct.toFixed(2)}% / Cap ${params.maxDrawdownPct}%`,
    `Win Rate: ${params.winRatePct.toFixed(1)}% | Has Open Position: ${params.hasOpenPosition} | Allow Shorts: ${params.allowShorts}`,
    `Recent Outcomes: ${params.recentTradesSummary}`,
    `Default SL%: ${params.baseSlPct}% | Default TP%: ${params.baseTpPct}%`,
    `Quant Candidate: ${quantBaseline.action} (${quantBaseline.confidence}% conf) - ${quantBaseline.reason}`,
    `Approve BUY/SELL only if trend, momentum, and volume are clean with >=2:1 reward potential. Otherwise return SKIP.`,
  ].join('\n');

  try {
    const groqRaw = await callGroqSignalAgent(prompt);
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
      stopLossPct: Number(clamp(Number(parsed.stopLossPct ?? quantBaseline.stopLossPct), 0.6, 5).toFixed(2)),
      takeProfitPct: Number(clamp(Number(parsed.takeProfitPct ?? quantBaseline.takeProfitPct), 1.2, 12).toFixed(2)),
      riskMultiplier: Number(clamp(Number(parsed.riskMultiplier ?? 1), 0.5, 1.25).toFixed(2)),
      reason: String(parsed.reason || 'Groq AI signal decision').slice(0, 140),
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
