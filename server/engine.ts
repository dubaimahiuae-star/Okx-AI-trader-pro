import crypto from 'node:crypto';
import type {
  AgentNodeState,
  Candle,
  DecisionSource,
  DeskState,
  EquityPoint,
  ExecutionMode,
  FeedEvent,
  MarketTicker,
  Position,
  PositionSide,
  RiskConfig,
  ScannerSnapshot,
  TradeRecord,
} from '../src/types.ts';
import {
  BASE_AGENT_DEFS,
  computeTechnicals,
  evaluateQuantDecision,
  evaluateWithGeminiBrain,
  hasGroqApiKey,
  type TechnicalMetrics,
} from './aiBrain.ts';
import {
  WATCH_PAIRS,
  closeOkxSwapPosition,
  fetchOkxCandles,
  fetchOkxMicrostructure,
  fetchOkxPublicTickers,
  placeOkxSwapMarketOrder,
  testOkxConnection,
  type OkxCredentials,
  type OkxMicrostructure,
} from './okx.ts';
import {
  formatTradeCloseMessage,
  formatTradeOpenMessage,
  maskSecret,
  sendTelegramAlert,
  type TelegramConfig,
} from './telegram.ts';

const CANDLE_BAR = '5m';
const CANDLE_MS = 300_000;
const GROQ_DAILY_AUTO_CAP = 280;
const GROQ_DAILY_HARD_CAP = 295;
const MIN_ENTRY_SPACING_MS = 180_000; // Wait at least 3 min between auto-entries

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function generateInitialCandles(basePrice: number, volScale: number, count = 60): Candle[] {
  const candles: Candle[] = [];
  const now = Date.now();
  let price = basePrice * (0.985 + Math.random() * 0.03);
  let drift = (Math.random() - 0.48) * volScale * 0.35;

  for (let i = count; i > 0; i--) {
    const time = Math.floor((now - i * CANDLE_MS) / CANDLE_MS) * CANDLE_MS;
    if (i % 14 === 0) {
      drift = (Math.random() - 0.48) * volScale * 0.45;
    }
    const open = price;
    const change = drift + (Math.random() - 0.5) * volScale * 1.35;
    const close = Math.max(basePrice * 0.5, open * (1 + change));
    const wickUp = Math.random() * volScale * 0.55;
    const wickDown = Math.random() * volScale * 0.55;
    const high = Math.max(open, close) * (1 + wickUp);
    const low = Math.min(open, close) * (1 - wickDown);
    const volume = (150 + Math.random() * 550) * (1 + Math.abs(change / volScale) * 1.2);
    candles.push({ time, open, high, low, close, volume });
    price = close;
  }
  return candles;
}

interface ExitGuardConfig {
  minTrailArmPct: number;
  trailLockFraction: number;
  roundTripFeeBufferPct: number;
}

const DEFAULT_EXIT_GUARD: ExitGuardConfig = {
  minTrailArmPct: 0.9,
  trailLockFraction: 0.6,
  roundTripFeeBufferPct: 0.14,
};

function computeFeeSafeTrailingStop(
  side: 'LONG' | 'SHORT',
  entryPrice: number,
  peakOrTroughPrice: number,
  currentSl: number,
  minTrailArmPct = DEFAULT_EXIT_GUARD.minTrailArmPct,
  cfg: ExitGuardConfig = DEFAULT_EXIT_GUARD
): number {
  const moveRatio =
    side === 'LONG'
      ? (peakOrTroughPrice - entryPrice) / entryPrice
      : (entryPrice - peakOrTroughPrice) / entryPrice;
  const minArmRatio = Math.max(minTrailArmPct / 100, (cfg.roundTripFeeBufferPct * 2.5) / 100);
  if (moveRatio < minArmRatio) {
    return currentSl;
  }
  const feeRatio = cfg.roundTripFeeBufferPct / 100;
  if (side === 'LONG') {
    const locked = entryPrice + (peakOrTroughPrice - entryPrice) * cfg.trailLockFraction;
    const feeFloor = entryPrice * (1 + feeRatio);
    return Math.max(currentSl, locked, feeFloor);
  }
  const locked = entryPrice - (entryPrice - peakOrTroughPrice) * cfg.trailLockFraction;
  const feeCeiling = entryPrice * (1 - feeRatio);
  return Math.min(currentSl, locked, feeCeiling);
}

// Live 5m BTC Trend Lock (uses BTC's real-time 5m VWAP + EMA + Momentum, not stale 24h change)
function shouldBlockEntry(params: {
  side: 'LONG' | 'SHORT';
  rsi: number;
  spreadBps: number;
  btcTech: TechnicalMetrics | null;
}): { blocked: boolean; reason: string } {
  if (params.spreadBps > 10) {
    return { blocked: true, reason: `Sniper guard: spread ${params.spreadBps.toFixed(1)} bps > 10` };
  }

  const btc = params.btcTech;
  if (params.side === 'LONG') {
    if (params.rsi >= 68) {
      return { blocked: true, reason: `Sniper guard: LONG RSI ${params.rsi.toFixed(1)} >= 68` };
    }
    if (
      btc &&
      (btc.trendBias === 'bearish' || btc.vwapDistPct <= -0.25 || btc.momentum5 <= -0.25)
    ) {
      return {
        blocked: true,
        reason: `BTC 5m guard: BTC bearish (VWAP ${btc.vwapDistPct.toFixed(2)}% / 5m ${btc.momentum5.toFixed(2)}%) - skip LONG`,
      };
    }
  } else {
    if (params.rsi <= 28) {
      return { blocked: true, reason: `Sniper guard: SHORT RSI ${params.rsi.toFixed(1)} <= 28` };
    }
    if (
      btc &&
      (btc.trendBias === 'bullish' || btc.vwapDistPct >= 0.25 || btc.momentum5 >= 0.25)
    ) {
      return {
        blocked: true,
        reason: `BTC 5m guard: BTC bullish (VWAP +${btc.vwapDistPct.toFixed(2)}% / 5m +${btc.momentum5.toFixed(2)}%) - skip SHORT`,
      };
    }
  }
  return { blocked: false, reason: '' };
}

export class TradingDeskEngine {
  private running = true;
  private startedAt = Date.now();
  private dataSource: 'okx-live' | 'market-sim' = 'okx-live';
  private dataSourceMessage = 'Connecting to OKX v5 Market Feed...';
  private hasEverSyncedOkx = false;

  private selectedInstId = 'BTC-USDT';
  private scansCount = 0;
  private cashBalance = 120;
  private peakEquity = 120;
  private maxDrawdownPct = 0;
  private realizedPnl = 0;
  private consecutiveLosses = 0;
  private cooldownUntil = 0;
  private lastAutoEntryAt = 0;
  private circuitBreakerActive = false;
  private tradeTimestamps: number[] = [];
  private lastGeminiCallAt = 0;
  private groqCallsDay = new Date().toISOString().slice(0, 10);
  private groqCallsToday = 0;
  private lastMarketSyncAt = 0;
  private lastScanAt = 0;
  private isScanning = false;
  private lastCandleFetchByPair: Map<string, number> = new Map();
  private lastOpenCheckByPair: Map<string, number> = new Map();
  private microByPair: Map<string, OkxMicrostructure> = new Map();

  private okxCreds: OkxCredentials = {
    apiKey: process.env.OKX_API_KEY?.trim() || '',
    secretKey: process.env.OKX_SECRET_KEY?.trim() || '',
    passphrase: process.env.OKX_PASSPHRASE?.trim() || '',
    simulated: (process.env.OKX_SIMULATED ?? 'true').toLowerCase() !== 'false',
    source:
      process.env.OKX_API_KEY && process.env.OKX_SECRET_KEY && process.env.OKX_PASSPHRASE
        ? 'env'
        : 'none',
  };

  private okxLastTest: { ok: boolean; message: string; balanceUsd?: number; checkedAt: number } | null =
    null;

  private telegramCreds: TelegramConfig = {
    botToken: process.env.TELEGRAM_BOT_TOKEN?.trim() || '',
    chatId: process.env.TELEGRAM_CHAT_ID?.trim() || '',
    source: process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID ? 'env' : 'none',
  };

  private telegramLastStatus: { ok: boolean; message: string; checkedAt: number } | null = null;
  private geminiLastError: string | null = null;

  private risk: RiskConfig = {
    startingCapital: 120,
    tradesPerMinute: 3,
    scanIntervalSec: 8,
    maxOpenPositions: 3,
    riskPerTradePct: 1.25,
    maxPositionPct: 24,
    leverage: 5,
    stopLossPct: 1.0,
    takeProfitPct: 2.0,
    trailingStopEnabled: true,
    trailingStopPct: 0.55,
    maxDailyDrawdownPct: 6.5,
    minConfidence: 70,
    cooldownLosses: 2,
    cooldownSec: 120,
    engineMode: 'hybrid-ai',
    executionMode: 'paper',
    allowShorts: true,
    enabledPairs: WATCH_PAIRS.map((p) => p.instId),
  };

  private tickers: Map<string, MarketTicker> = new Map();
  private candlesByPair: Map<string, Candle[]> = new Map();
  private agents: AgentNodeState[] = [];
  private positions: Position[] = [];
  private trades: TradeRecord[] = [];
  private feed: FeedEvent[] = [];
  private equityCurve: EquityPoint[] = [];

  private activeDecision: DeskState['activeDecision'] = {
    action: 'SKIP',
    instId: 'BTC-USDT',
    symbol: 'BTC',
    confidence: 60,
    reason: 'Syncing live OKX prices before scanning.',
    source: 'Quant Engine',
    price: 50000,
    timestamp: Date.now(),
  };

  private scanner: ScannerSnapshot = {
    instId: 'BTC-USDT',
    symbol: 'BTC',
    regime: 'Consolidating',
    score: 52,
    rsi14: 51,
    emaFast: 50000,
    emaSlow: 49980,
    macdHist: 0,
    atrPct: 0.28,
    volumeRatio: 1.0,
    spreadBps: 1.2,
    recommendation: 'SKIP',
    confidence: 60,
    rationale: 'Scanning 30 BTC-linked OKX pairs (VWAP, orderbook, CVD, sweeps, OBs).',
    source: 'Quant Engine',
    evaluatedAt: Date.now(),
  };

  private listeners: Set<(state: DeskState) => void> = new Set();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private scanPairIndex = 0;

  constructor() {
    const now = Date.now();
    for (const def of WATCH_PAIRS) {
      const candles = generateInitialCandles(def.basePrice, def.volScale, 60);
      this.candlesByPair.set(def.instId, candles);
      const last = candles[candles.length - 1];
      const open24h = candles[0].open;
      const tech = computeTechnicals(candles);
      this.tickers.set(def.instId, {
        instId: def.instId,
        symbol: def.symbol,
        color: def.color,
        price: last.close,
        open24h,
        high24h: Math.max(...candles.map((c) => c.high)),
        low24h: Math.min(...candles.map((c) => c.low)),
        vol24h: candles.reduce((a, b) => a + b.volume * b.close, 0),
        changePct24h: ((last.close - open24h) / open24h) * 100,
        spreadBps: 1.1 + Math.random() * 2.1,
        momentumScore: tech.momentum5,
        rsi14: tech.rsi14,
        volatilityPct: tech.atrPct,
        trend: tech.trendBias,
        updatedAt: now,
      });
    }

    this.agents = BASE_AGENT_DEFS.map((def) => ({
      ...def,
      signal: 'SKIP',
      confidence: 50,
      score: 0,
      note: 'Awaiting initial sweep',
      active: false,
      lastFiredAt: now,
    }));

    this.equityCurve.push({
      time: now,
      equity: this.risk.startingCapital,
      cash: this.risk.startingCapital,
      realizedPnl: 0,
      drawdownPct: 0,
    });

    this.pushFeed({
      type: 'SYSTEM',
      title: 'Trading Desk Initialized',
      detail: `${WATCH_PAIRS.length} pairs · Live 5m BTC Trend Lock · VWAP+SMC · 5x Futures ready`,
      source: 'Risk Guard',
    });

    this.startLoop();
    void this.syncLiveMarketData(true);
  }

  subscribe(listener: (state: DeskState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore broken listener
      }
    }
  }

  private startLoop(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => {
      void this.onTick();
    }, 2000);
  }

  stopLoop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private pushFeed(entry: Omit<FeedEvent, 'id' | 'time'>): void {
    this.feed.unshift({
      id: uid('ev'),
      time: Date.now(),
      ...entry,
    });
    if (this.feed.length > 140) {
      this.feed.length = 140;
    }
  }

  private canCallGroqToday(isManual: boolean): boolean {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.groqCallsDay) {
      this.groqCallsDay = today;
      this.groqCallsToday = 0;
    }
    const cap = isManual ? GROQ_DAILY_HARD_CAP : GROQ_DAILY_AUTO_CAP;
    return this.groqCallsToday < cap;
  }

  private async syncLiveMarketData(includeCandles = false): Promise<void> {
    this.lastMarketSyncAt = Date.now();
    const instIds = WATCH_PAIRS.map((p) => p.instId);
    const res = await fetchOkxPublicTickers(instIds);

    if (res.ok && res.data.size > 0) {
      this.hasEverSyncedOkx = true;
      this.dataSource = 'okx-live';
      this.dataSourceMessage = 'Live OKX Public Market Feed (v5)';
      const now = Date.now();
      for (const def of WATCH_PAIRS) {
        const raw = res.data.get(def.instId);
        if (!raw) continue;
        let candles = this.candlesByPair.get(def.instId) ?? [];
        if (candles.length > 0) {
          const last = candles[candles.length - 1];
          const priceJump = Math.abs(raw.last - last.close) / Math.max(raw.last, 1e-9);
          if (!this.lastCandleFetchByPair.has(def.instId) && priceJump > 0.1) {
            candles = generateInitialCandles(raw.last, def.volScale, 60);
            this.candlesByPair.set(def.instId, candles);
          } else {
            const bucket = Math.floor(now / CANDLE_MS) * CANDLE_MS;
            if (bucket > last.time) {
              candles.push({
                time: bucket,
                open: last.close,
                high: Math.max(last.close, raw.last),
                low: Math.min(last.close, raw.last),
                close: raw.last,
                volume: Math.max(50, Math.abs(raw.last - last.close) * 120 + 180),
              });
              if (candles.length > 90) candles.shift();
            } else {
              last.close = raw.last;
              last.high = Math.max(last.high, raw.last);
              last.low = Math.min(last.low, raw.last);
            }
          }
        }
        const spreadBps =
          raw.askPx > 0 && raw.bidPx > 0
            ? Math.max(0.2, ((raw.askPx - raw.bidPx) / raw.last) * 10_000)
            : 1.5;
        const tech = computeTechnicals(candles);
        this.tickers.set(def.instId, {
          instId: def.instId,
          symbol: def.symbol,
          color: def.color,
          price: raw.last,
          open24h: raw.open24h,
          high24h: raw.high24h,
          low24h: raw.low24h,
          vol24h: raw.volCcy24h,
          changePct24h: raw.open24h > 0 ? ((raw.last - raw.open24h) / raw.open24h) * 100 : 0,
          spreadBps,
          momentumScore: tech.momentum5,
          rsi14: tech.rsi14,
          volatilityPct: tech.atrPct,
          trend: tech.trendBias,
          updatedAt: now,
        });
      }

      // Always keep BTC 5m candles fresh for live BTC trend guard
      if (includeCandles || Date.now() - (this.lastCandleFetchByPair.get('BTC-USDT') ?? 0) >= 60_000) {
        const btcRes = await fetchOkxCandles('BTC-USDT', CANDLE_BAR, 60);
        if (btcRes.ok && btcRes.candles.length >= 20) {
          this.candlesByPair.set('BTC-USDT', btcRes.candles);
          this.lastCandleFetchByPair.set('BTC-USDT', Date.now());
        }
      }

      if (includeCandles && this.selectedInstId !== 'BTC-USDT') {
        const candleRes = await fetchOkxCandles(this.selectedInstId, CANDLE_BAR, 60);
        if (candleRes.ok && candleRes.candles.length >= 20) {
          this.candlesByPair.set(this.selectedInstId, candleRes.candles);
          this.lastCandleFetchByPair.set(this.selectedInstId, Date.now());
        }
      }
    } else if (this.hasEverSyncedOkx) {
      this.dataSource = 'okx-live';
      this.dataSourceMessage = 'Live OKX Feed (reconnecting...)';
    } else if (Date.now() - this.startedAt > 20_000) {
      this.dataSource = 'market-sim';
      this.dataSourceMessage = res.error
        ? `Local Market Simulator (OKX public feed unreachable: ${res.error.slice(0, 60)})`
        : 'Local Market Simulator';
    }
  }

  private advanceSimulatedMarket(): void {
    const now = Date.now();
    const bucket = Math.floor(now / CANDLE_MS) * CANDLE_MS;

    for (const def of WATCH_PAIRS) {
      const candles = this.candlesByPair.get(def.instId);
      const ticker = this.tickers.get(def.instId);
      if (!candles || candles.length === 0 || !ticker) continue;

      const prevClose = ticker.price;
      const last = candles[candles.length - 1];
      const mom = (prevClose - candles[Math.max(0, candles.length - 8)].close) / prevClose;
      const wave = Math.sin(now / 42_000 + def.basePrice) * def.volScale * 0.22;
      const step = wave + mom * 0.08 + (Math.random() - 0.5) * def.volScale * 0.85;
      const nextPrice = Math.max(prevClose * 0.5, prevClose * (1 + step));

      if (bucket > last.time) {
        candles.push({
          time: bucket,
          open: prevClose,
          high: Math.max(prevClose, nextPrice),
          low: Math.min(prevClose, nextPrice),
          close: nextPrice,
          volume: 160 + Math.random() * 440 + Math.abs(step / def.volScale) * 260,
        });
        if (candles.length > 90) candles.shift();
      } else {
        last.close = nextPrice;
        last.high = Math.max(last.high, nextPrice);
        last.low = Math.min(last.low, nextPrice);
        last.volume += 18 + Math.random() * 35;
      }

      const tech = computeTechnicals(candles);
      const open24h = ticker.open24h || nextPrice;
      this.tickers.set(def.instId, {
        ...ticker,
        price: nextPrice,
        high24h: Math.max(ticker.high24h, nextPrice),
        low24h: Math.min(ticker.low24h, nextPrice),
        changePct24h: ((nextPrice - open24h) / open24h) * 100,
        spreadBps: Number((0.9 + Math.random() * 2.4).toFixed(1)),
        momentumScore: tech.momentum5,
        rsi14: tech.rsi14,
        volatilityPct: tech.atrPct,
        trend: tech.trendBias,
        updatedAt: now,
      });
    }
  }

  private async onTick(): Promise<void> {
    const now = Date.now();

    if (now - this.lastMarketSyncAt >= 12_000) {
      await this.syncLiveMarketData(false);
    }

    if (this.dataSource === 'market-sim' && !this.hasEverSyncedOkx) {
      this.advanceSimulatedMarket();
    }

    await this.updateOpenPositions();
    this.recordEquityPoint();

    const marketReady = this.hasEverSyncedOkx || now - this.startedAt > 20_000;
    const scanDue =
      marketReady &&
      this.running &&
      !this.isScanning &&
      now - this.lastScanAt >= Math.max(3000, this.risk.scanIntervalSec * 1000);
    if (scanDue) {
      void this.runAiScanCycle();
    }

    this.emit();
  }

  private getUnrealizedPnl(): number {
    return this.positions.reduce((sum, p) => sum + p.unrealizedPnl, 0);
  }

  private getTotalEquity(): number {
    const lockedMargin = this.positions.reduce((sum, p) => sum + p.marginUsd, 0);
    return Math.max(0, this.cashBalance + lockedMargin + this.getUnrealizedPnl());
  }

  private getCurrentDrawdownPct(): number {
    const eq = this.getTotalEquity();
    if (eq > this.peakEquity) this.peakEquity = eq;
    const dd = this.peakEquity > 0 ? ((this.peakEquity - eq) / this.peakEquity) * 100 : 0;
    if (dd > this.maxDrawdownPct) this.maxDrawdownPct = dd;
    return dd;
  }

  private recordEquityPoint(): void {
    const now = Date.now();
    const eq = this.getTotalEquity();
    const dd = this.getCurrentDrawdownPct();
    this.equityCurve.push({
      time: now,
      equity: Number(eq.toFixed(2)),
      cash: Number(this.cashBalance.toFixed(2)),
      realizedPnl: Number(this.realizedPnl.toFixed(2)),
      drawdownPct: Number(dd.toFixed(2)),
    });
    if (this.equityCurve.length > 120) {
      this.equityCurve.shift();
    }
  }

  private async updateOpenPositions(): Promise<void> {
    const dd = this.getCurrentDrawdownPct();
    if (dd >= this.risk.maxDailyDrawdownPct && this.positions.length > 0) {
      this.circuitBreakerActive = true;
      this.running = false;
      this.pushFeed({
        type: 'RISK',
        title: 'Max Drawdown Circuit Breaker',
        detail: `Paused bot at ${dd.toFixed(2)}% DD (limit ${this.risk.maxDailyDrawdownPct.toFixed(1)}%). Closing open positions.`,
        source: 'Risk Guard',
      });
      const toClose = [...this.positions];
      for (const pos of toClose) {
        await this.closePosition(pos.id, 'CIRCUIT_BREAKER');
      }
      void sendTelegramAlert(
        this.telegramCreds,
        `<b>OKX AI Trading Desk - CIRCUIT BREAKER</b>\nDrawdown reached ${dd.toFixed(2)}% (limit ${this.risk.maxDailyDrawdownPct.toFixed(1)}%).`
      );
      return;
    }

    const exits: Array<{ id: string; reason: TradeRecord['exitReason'] }> = [];
    for (const pos of this.positions) {
      const ticker = this.tickers.get(pos.instId);
      if (!ticker) continue;
      pos.markPrice = ticker.price;

      const rawRet =
        pos.side === 'LONG'
          ? (pos.markPrice - pos.entryPrice) / pos.entryPrice
          : (pos.entryPrice - pos.markPrice) / pos.entryPrice;

      pos.unrealizedPnl = rawRet * pos.sizeUsd;
      pos.unrealizedPnlPct = rawRet * 100 * pos.leverage;

      const minArmPct = Math.max(DEFAULT_EXIT_GUARD.minTrailArmPct, pos.trailingStopPct * 1.6);

      if (pos.side === 'LONG') {
        if (pos.markPrice > pos.highestPrice) {
          pos.highestPrice = pos.markPrice;
          if (this.risk.trailingStopEnabled) {
            pos.stopLossPrice = computeFeeSafeTrailingStop(
              'LONG',
              pos.entryPrice,
              pos.highestPrice,
              pos.stopLossPrice,
              minArmPct
            );
          }
        }
        if (pos.markPrice >= pos.takeProfitPrice) {
          exits.push({ id: pos.id, reason: 'TAKE_PROFIT' });
        } else if (pos.markPrice <= pos.stopLossPrice) {
          exits.push({
            id: pos.id,
            reason: pos.stopLossPrice > pos.entryPrice ? 'TRAILING_STOP' : 'STOP_LOSS',
          });
        }
      } else {
        if (pos.markPrice < pos.lowestPrice) {
          pos.lowestPrice = pos.markPrice;
          if (this.risk.trailingStopEnabled) {
            pos.stopLossPrice = computeFeeSafeTrailingStop(
              'SHORT',
              pos.entryPrice,
              pos.lowestPrice,
              pos.stopLossPrice,
              minArmPct
            );
          }
        }
        if (pos.markPrice <= pos.takeProfitPrice) {
          exits.push({ id: pos.id, reason: 'TAKE_PROFIT' });
        } else if (pos.markPrice >= pos.stopLossPrice) {
          exits.push({
            id: pos.id,
            reason: pos.stopLossPrice < pos.entryPrice ? 'TRAILING_STOP' : 'STOP_LOSS',
          });
        }
      }
    }

    for (const exit of exits) {
      await this.closePosition(exit.id, exit.reason);
    }
  }

  private getTradesInLastMinute(): number {
    const cutoff = Date.now() - 60_000;
    this.tradeTimestamps = this.tradeTimestamps.filter((t) => t >= cutoff);
    return this.tradeTimestamps.length;
  }

  private findProfitableOpenPositionToCheck(): string | undefined {
    const now = Date.now();
    for (const pos of this.positions) {
      if (pos.unrealizedPnlPct < 4.0) continue;
      const lastCheck = this.lastOpenCheckByPair.get(pos.instId) ?? 0;
      if (now - lastCheck >= 32_000) {
        return pos.instId;
      }
    }
    return undefined;
  }

  public async runAiScanCycle(forcedInstId?: string): Promise<void> {
    if (this.isScanning) return;
    this.isScanning = true;
    this.lastScanAt = Date.now();
    this.scansCount += 1;

    try {
      const enabled =
        this.risk.enabledPairs.length > 0 ? this.risk.enabledPairs : WATCH_PAIRS.map((p) => p.instId);
      const priorityOpenInstId = !forcedInstId ? this.findProfitableOpenPositionToCheck() : undefined;
      const instId =
        forcedInstId && this.tickers.has(forcedInstId)
          ? forcedInstId
          : priorityOpenInstId ?? enabled[this.scanPairIndex++ % enabled.length];

      let micro = this.microByPair.get(instId) ?? null;
      if (this.dataSource === 'okx-live') {
        const lastCandleFetch = this.lastCandleFetchByPair.get(instId) ?? 0;
        const needCandles = Date.now() - lastCandleFetch >= 60_000;
        const needMicro =
          !micro ||
          Date.now() - micro.fetchedAt >= 20_000 ||
          Boolean(forcedInstId) ||
          Boolean(priorityOpenInstId);

        const [candleRes, microRes] = await Promise.all([
          needCandles ? fetchOkxCandles(instId, CANDLE_BAR, 60) : Promise.resolve(null),
          needMicro ? fetchOkxMicrostructure(instId) : Promise.resolve(micro),
        ]);

        if (candleRes && candleRes.ok && candleRes.candles.length >= 20) {
          this.candlesByPair.set(instId, candleRes.candles);
          this.lastCandleFetchByPair.set(instId, Date.now());
        }
        if (microRes) {
          micro = microRes;
          this.microByPair.set(instId, microRes);
        }
      }

      const ticker = this.tickers.get(instId);
      const candles = this.candlesByPair.get(instId);
      if (!ticker || !candles || candles.length < 15) return;

      const tech = computeTechnicals(candles);
      const btcCandles = this.candlesByPair.get('BTC-USDT');
      const btcTech = btcCandles && btcCandles.length >= 15 ? computeTechnicals(btcCandles) : null;

      const openPos = this.positions.find((p) => p.instId === instId);
      const dd = this.getCurrentDrawdownPct();
      const equity = this.getTotalEquity();
      const wins = this.trades.filter((t) => t.win).length;
      const winRatePct = this.trades.length > 0 ? (wins / this.trades.length) * 100 : 0;

      const quantDecision = evaluateQuantDecision({
        instId,
        tech,
        micro,
        spreadBps: ticker.spreadBps,
        drawdownPct: dd,
        maxDrawdownPct: this.risk.maxDailyDrawdownPct,
        hasOpenPosition: Boolean(openPos),
        allowShorts: this.risk.allowShorts,
        baseSlPct: this.risk.stopLossPct,
        baseTpPct: this.risk.takeProfitPct,
      });

      const isManualScan = Boolean(forcedInstId);
      const candidateSide: PositionSide | null =
        quantDecision.action === 'BUY' ? 'LONG' : quantDecision.action === 'SELL' ? 'SHORT' : null;
      const candidateAllowedByBtc =
        candidateSide !== null &&
        !shouldBlockEntry({
          side: candidateSide,
          rsi: tech.rsi14,
          spreadBps: ticker.spreadBps,
          btcTech,
        }).blocked;

      const hasCandidate = !openPos && candidateAllowedByBtc;

      const openNeedsPeakExitCheck = Boolean(
        openPos &&
          openPos.unrealizedPnlPct >= 4.0 &&
          ((openPos.side === 'LONG' &&
            ((micro?.takerDeltaPct ?? 0) <= -2 ||
              tech.rsi14 >= 62 ||
              tech.smc.liquiditySweep === 'BEAR_SWEEP' ||
              tech.smc.orderBlockSignal === 'BEAR_OB_RETEST' ||
              openPos.unrealizedPnlPct >= 6.5)) ||
            (openPos.side === 'SHORT' &&
              ((micro?.takerDeltaPct ?? 0) >= 2 ||
                tech.rsi14 <= 38 ||
                tech.smc.liquiditySweep === 'BULL_SWEEP' ||
                tech.smc.orderBlockSignal === 'BULL_OB_RETEST' ||
                openPos.unrealizedPnlPct >= 6.5)))
      );

      const groqReady = hasGroqApiKey() && this.canCallGroqToday(isManualScan);
      const gapOk = isManualScan || openNeedsPeakExitCheck || Date.now() - this.lastGeminiCallAt >= 45_000;

      const shouldCallGroq =
        groqReady &&
        gapOk &&
        (this.risk.engineMode === 'gemini-only' ||
          (this.risk.engineMode === 'hybrid-ai' &&
            (isManualScan || hasCandidate || openNeedsPeakExitCheck)));

      let decision = quantDecision;
      if (shouldCallGroq) {
        this.lastGeminiCallAt = Date.now();
        this.groqCallsToday += 1;
        if (openPos) {
          this.lastOpenCheckByPair.set(instId, Date.now());
        }
        const recent = this.trades
          .slice(0, 5)
          .map((t) => `${t.symbol} ${t.side} ${t.pnlUsd >= 0 ? '+' : ''}${t.pnlUsd.toFixed(2)}`)
          .join(', ');

        decision = await evaluateWithGeminiBrain({
          instId,
          tech,
          micro,
          spreadBps: ticker.spreadBps,
          drawdownPct: dd,
          maxDrawdownPct: this.risk.maxDailyDrawdownPct,
          equity,
          winRatePct,
          recentTradesSummary: recent || 'No closed trades yet',
          hasOpenPosition: Boolean(openPos),
          openPositionSide: openPos?.side,
          openPositionRoePct: openPos?.unrealizedPnlPct,
          allowShorts: this.risk.allowShorts,
          baseSlPct: this.risk.stopLossPct,
          baseTpPct: this.risk.takeProfitPct,
        });

        if (decision.error) {
          this.geminiLastError = decision.error;
          this.pushFeed({
            type: 'AI',
            instId,
            symbol: ticker.symbol,
            title: 'Groq AI Error',
            detail: `${decision.error} — Quant fallback applied.`,
            source: 'Quant Engine',
          });
        } else {
          this.geminiLastError = null;
        }
      }

      const now = Date.now();
      const voteMap = new Map(decision.agentVotes.map((v) => [v.id, v]));
      this.agents = this.agents.map((ag) => {
        const vote = voteMap.get(ag.id);
        if (!vote) return ag;
        return {
          ...ag,
          signal: vote.signal,
          confidence: vote.confidence,
          score: vote.score,
          note: vote.note,
          active: vote.signal !== 'SKIP',
          lastFiredAt: vote.signal !== 'SKIP' ? now : ag.lastFiredAt,
        };
      });

      this.activeDecision = {
        action: decision.action,
        instId,
        symbol: ticker.symbol,
        confidence: decision.confidence,
        reason: decision.reason,
        source: decision.source,
        price: ticker.price,
        timestamp: now,
      };

      this.scanner = {
        instId,
        symbol: ticker.symbol,
        regime: tech.regime,
        score: Math.round(decision.confidence),
        rsi14: Number(tech.rsi14.toFixed(1)),
        emaFast: Number(tech.ema9.toFixed(4)),
        emaSlow: Number(tech.ema21.toFixed(4)),
        macdHist: Number(tech.macdHist.toFixed(6)),
        atrPct: Number(tech.atrPct.toFixed(2)),
        volumeRatio: Number(tech.volumeRatio.toFixed(2)),
        spreadBps: Number(ticker.spreadBps.toFixed(1)),
        recommendation: decision.action,
        confidence: decision.confidence,
        rationale: decision.reason,
        source: decision.source,
        evaluatedAt: now,
      };

      this.pushFeed({
        type: 'AI',
        instId,
        symbol: ticker.symbol,
        price: ticker.price,
        title: `${decision.action} ${ticker.symbol} (${decision.confidence}%)`,
        detail: `${decision.source} · RSI ${tech.rsi14.toFixed(0)} · ${decision.reason}`,
        source: decision.source,
        confidence: decision.confidence,
      });

      if (!this.running || this.circuitBreakerActive) return;

      const requireGroqApproval = hasGroqApiKey() && this.risk.engineMode !== 'quant-fast';
      if (requireGroqApproval && decision.source !== 'Groq AI') {
        return;
      }

      if (openPos) {
        const oppositeSignal =
          (openPos.side === 'LONG' && decision.action === 'SELL') ||
          (openPos.side === 'SHORT' && decision.action === 'BUY');
        if (oppositeSignal && openPos.unrealizedPnlPct >= 3.8 && decision.confidence >= this.risk.minConfidence) {
          await this.closePosition(openPos.id, 'AI_EXIT');
        }
        return;
      }

      if (decision.action === 'BUY' || decision.action === 'SELL') {
        const side: PositionSide = decision.action === 'BUY' ? 'LONG' : 'SHORT';
        if (side === 'SHORT' && !this.risk.allowShorts) return;
        if (Date.now() < this.cooldownUntil) return;
        if (Date.now() - this.lastAutoEntryAt < MIN_ENTRY_SPACING_MS) return;
        if (this.positions.length >= this.risk.maxOpenPositions) return;
        if (this.getTradesInLastMinute() >= this.risk.tradesPerMinute) return;
        if (decision.confidence < this.risk.minConfidence) return;

        const guard = shouldBlockEntry({
          side,
          rsi: tech.rsi14,
          spreadBps: ticker.spreadBps,
          btcTech,
        });
        if (guard.blocked) {
          this.pushFeed({
            type: 'RISK',
            instId,
            symbol: ticker.symbol,
            title: `Entry Blocked (${ticker.symbol})`,
            detail: guard.reason,
            source: 'Risk Guard',
          });
          return;
        }

        const opened = await this.openPosition({
          instId,
          side,
          stopLossPct: decision.stopLossPct,
          takeProfitPct: decision.takeProfitPct,
          riskMultiplier: decision.riskMultiplier,
          confidence: decision.confidence,
          reason: decision.reason,
          source: decision.source,
        });
        if (opened.ok) {
          this.lastAutoEntryAt = Date.now();
        }
      }
    } finally {
      this.isScanning = false;
      this.emit();
    }
  }

  public async openPosition(params: {
    instId: string;
    side: PositionSide;
    stopLossPct?: number;
    takeProfitPct?: number;
    riskMultiplier?: number;
    confidence?: number;
    reason?: string;
    source?: DecisionSource;
  }): Promise<{ ok: boolean; message: string; position?: Position }> {
    const ticker = this.tickers.get(params.instId);
    if (!ticker) return { ok: false, message: `Unknown pair ${params.instId}` };
    if (this.positions.some((p) => p.instId === params.instId)) {
      return { ok: false, message: `Position already open for ${params.instId}` };
    }
    if (this.positions.length >= this.risk.maxOpenPositions) {
      return { ok: false, message: 'Maximum open positions reached.' };
    }

    const equity = this.getTotalEquity();
    const slPct = Math.max(0.25, params.stopLossPct ?? this.risk.stopLossPct);
    const tpPct = Math.max(0.5, params.takeProfitPct ?? this.risk.takeProfitPct);
    const mult = params.riskMultiplier ?? 1;

    const riskUsd = equity * (this.risk.riskPerTradePct / 100) * mult;
    const rawNotional = riskUsd / (slPct / 100);
    const maxNotional = equity * (this.risk.maxPositionPct / 100) * this.risk.leverage;
    const sizeUsd = Math.max(
      10,
      Math.min(rawNotional, maxNotional, this.cashBalance * 0.92 * this.risk.leverage)
    );
    const marginUsd = sizeUsd / this.risk.leverage;

    if (marginUsd <= 1 || marginUsd > this.cashBalance) {
      return { ok: false, message: 'Insufficient available cash margin.' };
    }

    const slippage = this.risk.executionMode === 'paper' ? 0.00025 : 0;
    const entryPrice = params.side === 'LONG' ? ticker.price * (1 + slippage) : ticker.price * (1 - slippage);

    const stopLossPrice =
      params.side === 'LONG' ? entryPrice * (1 - slPct / 100) : entryPrice * (1 + slPct / 100);
    const takeProfitPrice =
      params.side === 'LONG' ? entryPrice * (1 + tpPct / 100) : entryPrice * (1 - tpPct / 100);

    let orderId: string | undefined;
    if (this.risk.executionMode === 'okx-live' || this.risk.executionMode === 'okx-demo') {
      if (!this.okxCreds.apiKey || !this.okxCreds.secretKey || !this.okxCreds.passphrase) {
        return { ok: false, message: 'OKX API credentials are required for live/demo Futures routing.' };
      }

      const orderRes = await placeOkxSwapMarketOrder({
        creds: {
          ...this.okxCreds,
          simulated: this.risk.executionMode === 'okx-demo',
        },
        instId: params.instId,
        side: params.side,
        sizeUsd,
        markPrice: ticker.price,
        leverage: this.risk.leverage,
        stopLossPrice,
        takeProfitPrice,
      });

      if (!orderRes.ok) {
        this.pushFeed({
          type: 'RISK',
          instId: params.instId,
          symbol: ticker.symbol,
          title: 'OKX Futures Order Rejected',
          detail: orderRes.message,
          source: 'Risk Guard',
        });
        return { ok: false, message: orderRes.message };
      }
      orderId = orderRes.orderId;
    }

    const feeUsd = sizeUsd * 0.0005;
    this.cashBalance = Math.max(0, this.cashBalance - marginUsd - feeUsd);

    const position: Position = {
      id: uid('pos'),
      instId: params.instId,
      symbol: ticker.symbol,
      side: params.side,
      entryPrice,
      markPrice: ticker.price,
      sizeUsd,
      quantity: sizeUsd / entryPrice,
      marginUsd,
      leverage: this.risk.leverage,
      stopLossPrice,
      takeProfitPrice,
      trailingStopPct: this.risk.trailingStopPct,
      highestPrice: entryPrice,
      lowestPrice: entryPrice,
      unrealizedPnl: -feeUsd,
      unrealizedPnlPct: (-feeUsd / marginUsd) * 100,
      openedAt: Date.now(),
      confidence: params.confidence ?? 80,
      reason: params.reason ?? 'Manual trading desk execution',
      source: params.source ?? 'Manual',
      orderId,
    };

    this.positions.unshift(position);
    this.tradeTimestamps.push(Date.now());
    if (params.source === 'Manual') {
      this.selectedInstId = params.instId;
    }

    this.pushFeed({
      type: params.side === 'LONG' ? 'BUY' : 'SELL',
      instId: params.instId,
      symbol: ticker.symbol,
      price: entryPrice,
      title: `${params.side === 'LONG' ? 'BUY' : 'SHORT'} ${ticker.symbol} ($${sizeUsd.toFixed(0)} · ${this.risk.leverage}x)`,
      detail: position.reason,
      source: position.source,
      confidence: position.confidence,
    });

    if (this.telegramCreds.botToken && this.telegramCreds.chatId) {
      const msg = formatTradeOpenMessage({
        mode: this.risk.executionMode,
        symbol: params.instId,
        side: params.side,
        price: entryPrice,
        sizeUsd,
        leverage: this.risk.leverage,
        stopLossPrice,
        takeProfitPrice,
        confidence: position.confidence,
        source: position.source,
        reason: position.reason,
      });
      void sendTelegramAlert(this.telegramCreds, msg).then((res) => {
        this.telegramLastStatus = { ok: res.ok, message: res.message, checkedAt: Date.now() };
        this.pushFeed({
          type: 'TG',
          instId: params.instId,
          symbol: ticker.symbol,
          title: res.ok ? 'Telegram Alert Sent' : 'Telegram Alert Failed',
          detail: res.message,
        });
        this.emit();
      });
    }

    this.emit();
    return { ok: true, message: `Opened ${this.risk.leverage}x ${params.side} ${params.instId}`, position };
  }

  public async closePosition(
    positionId: string,
    exitReason: TradeRecord['exitReason'] = 'MANUAL'
  ): Promise<{ ok: boolean; message: string; trade?: TradeRecord }> {
    const idx = this.positions.findIndex((p) => p.id === positionId);
    if (idx === -1) return { ok: false, message: 'Position not found.' };

    const pos = this.positions[idx];
    const ticker = this.tickers.get(pos.instId);
    const markPrice = ticker?.price ?? pos.markPrice;

    const orderId = pos.orderId;
    if (this.risk.executionMode === 'okx-live' || this.risk.executionMode === 'okx-demo') {
      const closeRes = await closeOkxSwapPosition({
        creds: {
          ...this.okxCreds,
          simulated: this.risk.executionMode === 'okx-demo',
        },
        instId: pos.instId,
        side: pos.side,
      });
      if (!closeRes.ok) {
        this.pushFeed({
          type: 'RISK',
          instId: pos.instId,
          symbol: pos.symbol,
          title: 'OKX Close Warning',
          detail: closeRes.message,
          source: 'Risk Guard',
        });
        return { ok: false, message: closeRes.message };
      }
    }

    const slippage = this.risk.executionMode === 'paper' ? 0.00025 : 0;
    const exitPrice = pos.side === 'LONG' ? markPrice * (1 - slippage) : markPrice * (1 + slippage);
    const rawRet =
      pos.side === 'LONG'
        ? (exitPrice - pos.entryPrice) / pos.entryPrice
        : (pos.entryPrice - exitPrice) / pos.entryPrice;

    const feeUsd = pos.sizeUsd * 0.0005;
    const grossPnl = rawRet * pos.sizeUsd;
    const netPnl = grossPnl - feeUsd;
    const pnlPct = pos.marginUsd > 0 ? (netPnl / pos.marginUsd) * 100 : 0;

    this.cashBalance = Math.max(0, this.cashBalance + pos.marginUsd + netPnl);
    this.realizedPnl += netPnl;
    this.positions.splice(idx, 1);
    this.lastOpenCheckByPair.delete(pos.instId);

    const win = netPnl >= 0;
    if (win) {
      this.consecutiveLosses = 0;
    } else {
      this.consecutiveLosses += 1;
      if (this.consecutiveLosses >= this.risk.cooldownLosses) {
        this.cooldownUntil = Date.now() + this.risk.cooldownSec * 1000;
        this.pushFeed({
          type: 'RISK',
          title: 'Cooldown Activated',
          detail: `${this.consecutiveLosses} consecutive losses — pausing entries for ${this.risk.cooldownSec}s.`,
          source: 'Risk Guard',
        });
      }
    }

    const telegramConfigured = Boolean(this.telegramCreds.botToken && this.telegramCreds.chatId);
    const trade: TradeRecord = {
      id: uid('trd'),
      instId: pos.instId,
      symbol: pos.symbol,
      side: pos.side,
      entryPrice: pos.entryPrice,
      exitPrice,
      sizeUsd: pos.sizeUsd,
      quantity: pos.quantity,
      pnlUsd: Number(netPnl.toFixed(2)),
      pnlPct: Number(pnlPct.toFixed(2)),
      feeUsd: Number((feeUsd * 2).toFixed(2)),
      win,
      exitReason,
      entryReason: pos.reason,
      source: pos.source,
      confidence: pos.confidence,
      openedAt: pos.openedAt,
      closedAt: Date.now(),
      durationSec: Math.max(1, Math.round((Date.now() - pos.openedAt) / 1000)),
      telegramStatus: telegramConfigured ? 'sent' : 'unconfigured',
      orderId,
    };

    this.trades.unshift(trade);
    if (this.trades.length > 200) this.trades.length = 200;

    this.pushFeed({
      type: win ? 'BUY' : 'SELL',
      instId: pos.instId,
      symbol: pos.symbol,
      price: exitPrice,
      pnlUsd: trade.pnlUsd,
      pnlPct: trade.pnlPct,
      title: `CLOSED ${pos.symbol} (${exitReason.replace('_', ' ')})`,
      detail: `${pos.side} ${win ? 'win' : 'loss'} · ${netPnl >= 0 ? '+' : ''}$${netPnl.toFixed(2)}`,
      source: pos.source,
      confidence: pos.confidence,
    });

    if (telegramConfigured) {
      const wins = this.trades.filter((t) => t.win).length;
      const winRatePct = this.trades.length > 0 ? (wins / this.trades.length) * 100 : 0;
      const msg = formatTradeCloseMessage({
        mode: this.risk.executionMode,
        symbol: pos.instId,
        side: pos.side,
        entryPrice: pos.entryPrice,
        exitPrice,
        pnlUsd: netPnl,
        pnlPct,
        exitReason,
        equity: this.getTotalEquity(),
        winRatePct,
        maxDrawdownPct: this.getCurrentDrawdownPct(),
      });
      void sendTelegramAlert(this.telegramCreds, msg).then((res) => {
        trade.telegramStatus = res.status;
        this.telegramLastStatus = { ok: res.ok, message: res.message, checkedAt: Date.now() };
        this.emit();
      });
    }

    this.recordEquityPoint();
    this.emit();
    return { ok: true, message: `Closed ${pos.instId}`, trade };
  }

  public setRunning(running: boolean): void {
    if (running && this.circuitBreakerActive) {
      this.circuitBreakerActive = false;
      this.peakEquity = this.getTotalEquity();
    }
    this.running = running;
    this.pushFeed({
      type: 'SYSTEM',
      title: running ? 'Bot Resumed' : 'Bot Paused',
      detail: running
        ? `Scanning every ${this.risk.scanIntervalSec}s · ${this.risk.tradesPerMinute} trades/min cap`
        : 'Autonomous entries paused. Open positions still guarded by SL/TP.',
    });
    this.emit();
  }

  public setSelectedPair(instId: string): void {
    if (!this.tickers.has(instId)) return;
    this.selectedInstId = instId;
    if (this.dataSource === 'okx-live') {
      void fetchOkxCandles(instId, CANDLE_BAR, 60).then((res) => {
        if (res.ok && res.candles.length >= 20) {
          this.candlesByPair.set(instId, res.candles);
          this.lastCandleFetchByPair.set(instId, Date.now());
          this.emit();
        }
      });
    }
    this.emit();
  }

  public updateRiskConfig(patch: Partial<RiskConfig>): RiskConfig {
    const clamp = (v: unknown, fallback: number, min: number, max: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };

    const allowedModes: ExecutionMode[] = ['paper', 'okx-demo', 'okx-live'];
    const executionMode =
      patch.executionMode && allowedModes.includes(patch.executionMode)
        ? patch.executionMode
        : this.risk.executionMode;

    const allowedEngines = ['hybrid-ai', 'gemini-only', 'quant-fast'] as const;
    const engineMode =
      patch.engineMode && allowedEngines.includes(patch.engineMode)
        ? patch.engineMode
        : this.risk.engineMode;

    this.risk = {
      ...this.risk,
      tradesPerMinute: Math.round(clamp(patch.tradesPerMinute, this.risk.tradesPerMinute, 1, 20)),
      scanIntervalSec: Math.round(clamp(patch.scanIntervalSec, this.risk.scanIntervalSec, 3, 60)),
      maxOpenPositions: Math.round(clamp(patch.maxOpenPositions, this.risk.maxOpenPositions, 1, 8)),
      riskPerTradePct: Number(clamp(patch.riskPerTradePct, this.risk.riskPerTradePct, 0.25, 10).toFixed(2)),
      maxPositionPct: Number(clamp(patch.maxPositionPct, this.risk.maxPositionPct, 5, 80).toFixed(0)),
      leverage: Math.round(clamp(patch.leverage, this.risk.leverage, 1, 10)),
      stopLossPct: Number(clamp(patch.stopLossPct, this.risk.stopLossPct, 0.25, 10).toFixed(2)),
      takeProfitPct: Number(clamp(patch.takeProfitPct, this.risk.takeProfitPct, 0.5, 25).toFixed(2)),
      trailingStopEnabled:
        typeof patch.trailingStopEnabled === 'boolean'
          ? patch.trailingStopEnabled
          : this.risk.trailingStopEnabled,
      trailingStopPct: Number(clamp(patch.trailingStopPct, this.risk.trailingStopPct, 0.2, 5).toFixed(2)),
      maxDailyDrawdownPct: Number(
        clamp(patch.maxDailyDrawdownPct, this.risk.maxDailyDrawdownPct, 1, 40).toFixed(1)
      ),
      minConfidence: Math.round(clamp(patch.minConfidence, this.risk.minConfidence, 45, 95)),
      cooldownLosses: Math.round(clamp(patch.cooldownLosses, this.risk.cooldownLosses, 1, 10)),
      cooldownSec: Math.round(clamp(patch.cooldownSec, this.risk.cooldownSec, 10, 600)),
      allowShorts: typeof patch.allowShorts === 'boolean' ? patch.allowShorts : this.risk.allowShorts,
      executionMode,
      engineMode,
      enabledPairs: Array.isArray(patch.enabledPairs)
        ? patch.enabledPairs.filter((id) => this.tickers.has(id))
        : this.risk.enabledPairs,
    };

    this.pushFeed({
      type: 'SYSTEM',
      title: 'Risk Settings Updated',
      detail: `${this.risk.leverage}x · Risk ${this.risk.riskPerTradePct}% · SL ${this.risk.stopLossPct}% / TP ${this.risk.takeProfitPct}% · ${this.risk.executionMode.toUpperCase()}`,
      source: 'Risk Guard',
    });

    this.emit();
    return this.risk;
  }

  public resetPaperAccount(startingCapital?: number): void {
    const capital = Number.isFinite(Number(startingCapital))
      ? Math.max(50, Math.min(1_000_000, Number(startingCapital)))
      : this.risk.startingCapital;
    this.risk.startingCapital = capital;
    this.cashBalance = capital;
    this.peakEquity = capital;
    this.maxDrawdownPct = 0;
    this.realizedPnl = 0;
    this.positions = [];
    this.trades = [];
    this.tradeTimestamps = [];
    this.lastOpenCheckByPair.clear();
    this.lastAutoEntryAt = 0;
    this.consecutiveLosses = 0;
    this.cooldownUntil = 0;
    this.circuitBreakerActive = false;
    this.scansCount = 0;
    this.startedAt = Date.now();
    this.equityCurve = [
      { time: Date.now(), equity: capital, cash: capital, realizedPnl: 0, drawdownPct: 0 },
    ];
    this.pushFeed({
      type: 'SYSTEM',
      title: 'Account Reset',
      detail: `Starting equity reset to $${capital.toFixed(2)}.`,
    });
    this.emit();
  }

  public setOkxCredentials(input: {
    apiKey: string;
    secretKey: string;
    passphrase: string;
    simulated: boolean;
  }): void {
    this.okxCreds = {
      apiKey: input.apiKey.trim(),
      secretKey: input.secretKey.trim(),
      passphrase: input.passphrase.trim(),
      simulated: Boolean(input.simulated),
      source: 'session',
    };
    this.okxLastTest = null;
    this.pushFeed({
      type: 'SYSTEM',
      title: 'OKX API Credentials Loaded',
      detail: `Stored in server memory only (${maskSecret(this.okxCreds.apiKey)}) · ${this.okxCreds.simulated ? 'Demo Mode' : 'Live Mode'}.`,
    });
    this.emit();
  }

  public clearOkxCredentials(): void {
    this.okxCreds = { apiKey: '', secretKey: '', passphrase: '', simulated: true, source: 'none' };
    this.okxLastTest = null;
    if (this.risk.executionMode !== 'paper') {
      this.risk.executionMode = 'paper';
    }
    this.pushFeed({
      type: 'SYSTEM',
      title: 'OKX Keys Cleared',
      detail: 'Disconnected from OKX API and reverted to Paper Trading mode.',
    });
    this.emit();
  }

  public async testOkx(): Promise<{ ok: boolean; message: string; balanceUsd?: number }> {
    const res = await testOkxConnection(this.okxCreds);
    this.okxLastTest = { ...res, checkedAt: Date.now() };
    this.pushFeed({
      type: 'SYSTEM',
      title: res.ok ? 'OKX API Verified' : 'OKX API Check Failed',
      detail:
        res.ok && res.balanceUsd !== undefined
          ? `${res.message} Balance: $${res.balanceUsd.toFixed(2)}`
          : res.message,
    });
    this.emit();
    return res;
  }

  public setTelegramCredentials(input: { botToken: string; chatId: string }): void {
    this.telegramCreds = {
      botToken: input.botToken.trim(),
      chatId: input.chatId.trim(),
      source: 'session',
    };
    this.telegramLastStatus = null;
    this.pushFeed({
      type: 'TG',
      title: 'Telegram Bot Configured',
      detail: `Alert chat linked (${maskSecret(this.telegramCreds.chatId, 4)}). Token stored in server memory only.`,
    });
    this.emit();
  }

  public clearTelegramCredentials(): void {
    this.telegramCreds = { botToken: '', chatId: '', source: 'none' };
    this.telegramLastStatus = null;
    this.pushFeed({
      type: 'TG',
      title: 'Telegram Alerts Disconnected',
      detail: 'Bot token and chat ID cleared from server memory.',
    });
    this.emit();
  }

  public async testTelegram(): Promise<{ ok: boolean; message: string }> {
    const res = await sendTelegramAlert(
      this.telegramCreds,
      `<b>OKX AI Bot Trading Desk — Test Alert</b>\nTelegram trade notifications are active.\nCurrent Equity: <code>$${this.getTotalEquity().toFixed(2)}</code>\nExecution Mode: <code>${this.risk.executionMode.toUpperCase()}</code>`
    );
    this.telegramLastStatus = { ok: res.ok, message: res.message, checkedAt: Date.now() };
    this.pushFeed({
      type: 'TG',
      title: res.ok ? 'Telegram Test Sent' : 'Telegram Test Failed',
      detail: res.message,
    });
    this.emit();
    return { ok: res.ok, message: res.message };
  }

  public getState(): DeskState {
    const unrealizedPnl = this.getUnrealizedPnl();
    const totalEquity = this.getTotalEquity();
    const currentDrawdownPct = this.getCurrentDrawdownPct();

    const wins = this.trades.filter((t) => t.win);
    const losses = this.trades.filter((t) => !t.win);
    const grossWins = wins.reduce((s, t) => s + t.pnlUsd, 0);
    const grossLosses = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
    const winRatePct = this.trades.length > 0 ? (wins.length / this.trades.length) * 100 : 0;
    const profitFactor = grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? 9.99 : 0;
    const avgWinUsd = wins.length > 0 ? grossWins / wins.length : 0;
    const avgLossUsd = losses.length > 0 ? grossLosses / losses.length : 0;
    const expectancyUsd = this.trades.length > 0 ? (grossWins - grossLosses) / this.trades.length : 0;

    let sharpeEstimate = 0;
    if (this.trades.length >= 2) {
      const rets = this.trades.map((t) => t.pnlPct);
      const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
      const variance = rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / rets.length;
      const std = Math.sqrt(variance);
      sharpeEstimate = std > 0 ? (mean / std) * Math.sqrt(Math.min(252, rets.length)) : 0;
    }

    const candlesObj: Record<string, Candle[]> = {};
    for (const [k, v] of this.candlesByPair.entries()) {
      candlesObj[k] = v;
    }

    return {
      running: this.running,
      startedAt: this.startedAt,
      dataSource: this.dataSource,
      dataSourceMessage: this.dataSourceMessage,
      selectedInstId: this.selectedInstId,
      activeDecision: this.activeDecision,
      stats: {
        totalEquity: Number(totalEquity.toFixed(2)),
        cashBalance: Number(this.cashBalance.toFixed(2)),
        startingCapital: this.risk.startingCapital,
        realizedPnl: Number(this.realizedPnl.toFixed(2)),
        unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
        totalReturnPct: Number(
          (((totalEquity - this.risk.startingCapital) / this.risk.startingCapital) * 100).toFixed(2)
        ),
        peakEquity: Number(this.peakEquity.toFixed(2)),
        currentDrawdownPct: Number(currentDrawdownPct.toFixed(2)),
        maxDrawdownPct: Number(this.maxDrawdownPct.toFixed(2)),
        totalTrades: this.trades.length,
        wins: wins.length,
        losses: losses.length,
        winRatePct: Number(winRatePct.toFixed(1)),
        profitFactor: Number(profitFactor.toFixed(2)),
        avgWinUsd: Number(avgWinUsd.toFixed(2)),
        avgLossUsd: Number(avgLossUsd.toFixed(2)),
        expectancyUsd: Number(expectancyUsd.toFixed(2)),
        sharpeEstimate: Number(sharpeEstimate.toFixed(2)),
        scansCount: this.scansCount,
        tradesThisMinute: this.getTradesInLastMinute(),
        consecutiveLosses: this.consecutiveLosses,
        cooldownRemainingSec: Math.max(0, Math.ceil((this.cooldownUntil - Date.now()) / 1000)),
        circuitBreakerActive: this.circuitBreakerActive,
        uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
      },
      risk: { ...this.risk },
      credentials: {
        okxConfigured: Boolean(
          this.okxCreds.apiKey && this.okxCreds.secretKey && this.okxCreds.passphrase
        ),
        okxSource: this.okxCreds.source,
        okxKeyMasked: maskSecret(this.okxCreds.apiKey, 4),
        okxSimulated: this.okxCreds.simulated,
        okxLastTest: this.okxLastTest,
        telegramConfigured: Boolean(this.telegramCreds.botToken && this.telegramCreds.chatId),
        telegramSource: this.telegramCreds.source,
        telegramChatMasked: maskSecret(this.telegramCreds.chatId, 4),
        telegramLastStatus: this.telegramLastStatus,
        geminiConfigured: hasGroqApiKey(),
        geminiLastError: this.geminiLastError,
      },
      tickers: WATCH_PAIRS.map((p) => this.tickers.get(p.instId)!).filter(Boolean),
      agents: this.agents,
      positions: [...this.positions],
      trades: [...this.trades],
      feed: [...this.feed],
      equityCurve: [...this.equityCurve],
      scanner: this.scanner,
      candlesByPair: candlesObj,
    };
  }
}
