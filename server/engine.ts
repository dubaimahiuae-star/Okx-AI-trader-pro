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
  TradeSide,
} from '../src/types.ts';
import {
  BASE_AGENT_DEFS,
  computeTechnicals,
  evaluateQuantDecision,
  evaluateWithGeminiBrain,
  hasGeminiApiKey,
} from './aiBrain.ts';
import {
  WATCH_PAIRS,
  fetchOkxCandles,
  fetchOkxPublicTickers,
  placeOkxSpotMarketOrder,
  testOkxConnection,
  type OkxCredentials,
} from './okx.ts';
import {
  formatTradeCloseMessage,
  formatTradeOpenMessage,
  maskSecret,
  sendTelegramAlert,
  type TelegramConfig,
} from './telegram.ts';

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function generateInitialCandles(basePrice: number, volScale: number, count = 60): Candle[] {
  const candles: Candle[] = [];
  const now = Date.now();
  let price = basePrice * (0.985 + Math.random() * 0.03);
  let drift = (Math.random() - 0.48) * volScale * 0.35;

  for (let i = count; i > 0; i--) {
    const time = Math.floor((now - i * 60_000) / 60_000) * 60_000;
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
  maxOverboughtRsi: number;
  maxSpreadBps: number;
  macroRedThresholdPct: number;
}

const DEFAULT_EXIT_GUARD: ExitGuardConfig & { maxSlPct: number; maxLossPct: number } = { minTrailArmPct: 0.007, trailLockFraction: 0.55, roundTripFeeBufferPct: 0.0025, maxOverboughtRsi: 69, maxSpreadBps: 14, macroRedThresholdPct: -1.5, maxSlPct: 1.5, maxLossPct: -8 };
};

function computeFeeSafeTrailingStop(
  side: 'LONG' | 'SHORT',
  entryPrice: number,
  peakOrTroughPrice: number,
  currentSl: number,
  cfg: ExitGuardConfig = DEFAULT_EXIT_GUARD
): number {
  const movePct =
    side === 'LONG'
      ? (peakOrTroughPrice - entryPrice) / entryPrice
      : (entryPrice - peakOrTroughPrice) / entryPrice;
  if (movePct < Math.max(cfg.minTrailArmPct, cfg.roundTripFeeBufferPct * 2.5)) {
    return currentSl;
  }
  if (side === 'LONG') {
    const locked = entryPrice + (peakOrTroughPrice - entryPrice) * cfg.trailLockFraction;
    const feeFloor = entryPrice * (1 + cfg.roundTripFeeBufferPct);
    return Math.max(currentSl, locked, feeFloor);
  }
  const locked = entryPrice - (entryPrice - peakOrTroughPrice) * cfg.trailLockFraction;
  const feeCeiling = entryPrice * (1 - cfg.roundTripFeeBufferPct);
  return Math.min(currentSl, locked, feeCeiling);
}

function shouldBlockEntry(params: {
  side: 'LONG' | 'SHORT';
  rsi: number;
  spreadBps: number;
  btcChangePct: number;
  ethChangePct: number;
  function shouldBlockEntry(params: {
  side: 'LONG' | 'SHORT';
  rsi: number;
  spreadBps: number;
  btcChangePct: number;
  ethChangePct: number;
  isMemeOrHighBeta: boolean;
}): { blocked: boolean; reason: string } {
  if (params.spreadBps > 10) {
    return { blocked: true, reason: `Sniper guard: spread ${params.spreadBps.toFixed(1)} bps > 10` };
  }
  if (params.side === 'LONG') {
    if (params.rsi >= 62) {
      return { blocked: true, reason: `Sniper guard: LONG RSI ${params.rsi.toFixed(1)} >= 62` };
    }
    const macroRed =
      params.btcChangePct <= DEFAULT_EXIT_GUARD.macroRedThresholdPct &&
      params.ethChangePct <= DEFAULT_EXIT_GUARD.macroRedThresholdPct;
    if (macroRed && params.isMemeOrHighBeta) {
      return { blocked: true, reason: 'Sniper guard: BTC & ETH red - skip high-beta LONG' };
    }
  } else {
    if (params.rsi <= 38) {
      return { blocked: true, reason: `Sniper guard: SHORT RSI ${params.rsi.toFixed(1)} <= 38` };
    }
    if (params.btcChangePct >= 0.8) {
      return { blocked: true, reason: `Sniper guard: BTC +${params.btcChangePct.toFixed(1)}% - skip SHORT` };
    }
  }
  return { blocked: false, reason: '' };
}
  private selectedInstId = 'BTC-USDT';
  private scansCount = 0;
  private cashBalance = 120;
  private peakEquity = 120;
  private maxDrawdownPct = 0;
  private realizedPnl = 0;
  private consecutiveLosses = 0;
  private cooldownUntil = 0;
  private circuitBreakerActive = false;
  private tradeTimestamps: number[] = [];
  private lastGeminiCallAt = 0;
  private lastMarketSyncAt = 0;
  private lastScanAt = 0;
  private isScanning = false;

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
    riskPerTradePct: 2.0,
    maxPositionPct: 38,
    leverage: 3,
    stopLossPct: 0.9,
    takeProfitPct: 1.9,
    trailingStopEnabled: true,
    trailingStopPct: 0.55,
    maxDailyDrawdownPct: 6.5,
    minConfidence: 70,
    cooldownLosses: 3,
    cooldownSec: 45,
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
    confidence: 62,
    reason: 'Calibrating 16 specialist agents on OKX orderflow.',
    source: 'Quant Engine',
    price: 94250,
    timestamp: Date.now(),
  };

  private scanner: ScannerSnapshot = {
    instId: 'BTC-USDT',
    symbol: 'BTC',
    regime: 'Consolidating',
    score: 52,
    rsi14: 51,
    emaFast: 94250,
    emaSlow: 94210,
    macdHist: 0,
    atrPct: 0.28,
    volumeRatio: 1.0,
    spreadBps: 1.2,
    recommendation: 'SKIP',
    confidence: 62,
    rationale: 'Scanning OKX spot liquidity and momentum.',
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
      confidence: 58,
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
      detail: `16 AI specialist agents armed · ${this.risk.tradesPerMinute} trades/min cap · Risk ${this.risk.riskPerTradePct}%/trade`,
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

  private async syncLiveMarketData(includeCandles = false): Promise<void> {
    this.lastMarketSyncAt = Date.now();
    const instIds = WATCH_PAIRS.map((p) => p.instId);
    const res = await fetchOkxPublicTickers(instIds);

    if (res.ok && res.data.size > 0) {
      this.dataSource = 'okx-live';
      this.dataSourceMessage = 'Live OKX Public Market Feed (v5)';
      const now = Date.now();
      for (const def of WATCH_PAIRS) {
        const raw = res.data.get(def.instId);
        if (!raw) continue;
        const candles = this.candlesByPair.get(def.instId) ?? [];
        if (candles.length > 0) {
          const last = candles[candles.length - 1];
          const bucket = Math.floor(now / 60_000) * 60_000;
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

      if (includeCandles) {
        const candleRes = await fetchOkxCandles(this.selectedInstId, '1m', 60);
        if (candleRes.ok && candleRes.candles.length >= 20) {
          this.candlesByPair.set(this.selectedInstId, candleRes.candles);
        }
      }
    } else {
      this.dataSource = 'market-sim';
      this.dataSourceMessage = res.error
        ? `Local Market Simulator (OKX public feed unreachable: ${res.error.slice(0, 60)})`
        : 'Local Market Simulator';
    }
  }

  private advanceSimulatedMarket(): void {
    const now = Date.now();
    const bucket = Math.floor(now / 60_000) * 60_000;

    for (const def of WATCH_PAIRS) {
      const candles = this.candlesByPair.get(def.instId);
      const ticker = this.tickers.get(def.instId);
      if (!candles || candles.length === 0 || !ticker) continue;

      const prevClose = ticker.price;
      const last = candles[candles.length - 1];
      // Slight mean-reverting trending random walk so signals form realistic setups
      const mom = (prevClose - candles[Math.max(0, candles.length - 8)].close) / prevClose;
      const wave = Math.sin(now / 42_000 + def.basePrice) * def.volScale * 0.22;
      const step = wave + mom * 0.08 + (Math.random() - 0.5) * def.volScale * 0.85;
      const nextPrice = Math.max(def.basePrice * 0.35, prevClose * (1 + step));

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

    if (this.dataSource === 'market-sim') {
      this.advanceSimulatedMarket();
    } else {
      // Micro-update active candle with slight realistic interpolation between 12s REST polls only if stagnant? No, keep live OKX price untouched!
    }

    await this.updateOpenPositions();
    this.recordEquityPoint();

    const scanDue = this.running && !this.isScanning && now - this.lastScanAt >= Math.max(3000, this.risk.scanIntervalSec * 1000);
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
    if (this.risk.trailingStopEnabled) {
          const trailedSL = computeFeeSafeTrailingStop('LONG', pos.entryPrice, pos.highestPrice, pos.stopLossPrice);
          if (trailedSL > pos.stopLossPrice) pos.stopLossPrice = trailedSL;
        }
  private recordEquityPoint(): void {
    const now = Date.now();
    if (this.risk.trailingStopEnabled) { const s = computeFeeSafeTrailingStop('LONG', pos.entryPrice, pos.highestPrice, pos.stopLossPrice); if (s > pos.stopLossPrice) pos.stopLossPrice = s; }
    const dd = this.getCurrentDrawdownPct();
    this.equityCurve.push({
      time: now,
      equity: Number(eq.toFixed(2)),
      cash: Number(this.cashBalance.toFixed(2)),
      realizedPnl: Number(this.realizedPnl.toFixed(2)),
      if (this.risk.trailingStopEnabled) {
          const trailedSL = computeFeeSafeTrailingStop('SHORT', pos.entryPrice, pos.lowestPrice, pos.stopLossPrice);
          if (trailedSL < pos.stopLossPrice) pos.stopLossPrice = trailedSL;
        }
      this.equityCurve.shift();
    }
  }

  private async updateOpenPositions(): Promise<void> {
    if (this.risk.trailingStopEnabled) { const s = computeFeeSafeTrailingStop('SHORT', pos.entryPrice, pos.lowestPrice, pos.stopLossPrice); if (s < pos.stopLossPrice) pos.stopLossPrice = s; }
      this.running = false;
      this.pushFeed({
        type: 'RISK',
        title: 'Max Drawdown Circuit Breaker',
        detail: `Paused bot at ${dd.toFixed(2)}% DD (limit ${this.risk.maxDailyDrawdownPct.toFixed(1)}%). Closing open exposure.`,
        source: 'Risk Guard',
      });
      const toClose = [...this.positions];
      for (const pos of toClose) {
        await this.closePosition(pos.id, 'CIRCUIT_BREAKER');
      }
    if (pos.unrealizedPnlPct <= DEFAULT_EXIT_GUARD.maxLossPct) exits.push({ id: pos.id, reason: 'STOP_LOSS' });
      void sendTelegramAlert(
        this.telegramCreds,
        `<b>OKX AI Trading Desk — CIRCUIT BREAKER</b>\nDrawdown reached ${dd.toFixed(2)}% (limit ${this.risk.maxDailyDrawdownPct.toFixed(1)}%). Bot auto-paused to protect capital.`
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

      if (pos.side === 'LONG') {
        if (pos.markPrice > pos.highestPrice) {
          pos.highestPrice = pos.markPrice;
          if (this.risk.trailingStopEnabled && rawRet * 100 >= this.risk.trailingStopPct * 1.1) {
            const trailedSl = pos.highestPrice * (1 - pos.trailingStopPct / 100);
            if (trailedSl > pos.stopLossPrice) pos.stopLossPrice = trailedSl;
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
          if (this.risk.trailingStopEnabled && rawRet * 100 >= this.risk.trailingStopPct * 1.1) {
            const trailedSl = pos.lowestPrice * (1 + pos.trailingStopPct / 100);
            if (trailedSl < pos.stopLossPrice) pos.stopLossPrice = trailedSl;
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

  public async runAiScanCycle(forcedInstId?: string): Promise<void> {
    if (this.isScanning) return;
    this.isScanning = true;
    this.lastScanAt = Date.now();
    this.scansCount += 1;

    try {
      const enabled = this.risk.enabledPairs.length > 0 ? this.risk.enabledPairs : WATCH_PAIRS.map((p) => p.instId);
      const instId =
        forcedInstId && this.tickers.has(forcedInstId)
          ? forcedInstId
          : enabled[this.scanPairIndex++ % enabled.length];

      const ticker = this.tickers.get(instId);
      const candles = this.candlesByPair.get(instId);
      if (!ticker || !candles || candles.length < 15) return;

      const tech = computeTechnicals(candles);
      const openPos = this.positions.find((p) => p.instId === instId);
      const dd = this.getCurrentDrawdownPct();
      const equity = this.getTotalEquity();
      const wins = this.trades.filter((t) => t.win).length;
      const winRatePct = this.trades.length > 0 ? (wins / this.trades.length) * 100 : 0;

      const shouldUseGemini =
        hasGeminiApiKey() &&
        (this.risk.engineMode === 'gemini-only' ||
          (this.risk.engineMode === 'hybrid-ai' && Date.now() - this.lastGeminiCallAt >= 18_000));

      let decision;
      if (shouldUseGemini) {
        this.lastGeminiCallAt = Date.now();
        const recent = this.trades
          .slice(0, 5)
          .map((t) => `${t.symbol} ${t.side} ${t.pnlUsd >= 0 ? '+' : ''}$${t.pnlUsd.toFixed(2)}`)
          .join(', ');
        decision = await evaluateWithGeminiBrain({
          instId,
          tech,
          spreadBps: ticker.spreadBps,
          drawdownPct: dd,
          maxDrawdownPct: this.risk.maxDailyDrawdownPct,
          equity,
          winRatePct,
          recentTradesSummary: recent || 'No closed trades yet',
          hasOpenPosition: Boolean(openPos),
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
            title: 'Gemini AI Error',
            detail: `${decision.error} — Quant Engine fallback applied.`,
            source: 'Quant Engine',
          });
        } else {
          this.geminiLastError = null;
        }
      } else {
        decision = evaluateQuantDecision({
          } else if (!openPos && !inCooldown && underMinuteCap && this.positions.length < this.risk.maxOpenPositions) {
        const btcPct = this.tickers.get('BTC-USDT')?.changePct24h ?? 0;
        const ethPct = this.tickers.get('ETH-USDT')?.changePct24h ?? 0;
        const isHighBeta = ['BOME', 'BONK', 'DOGE', 'ARB', 'APT', 'FIL', 'SUI', 'AVAX'].includes(ticker.symbol);
        const guard = shouldBlockEntry({
          side: 'LONG',
          rsi: tech.rsi14,
          spreadBps: ticker.spreadBps,
          btcChangePct: btcPct,
          ethChangePct: ethPct,
          } else if (!openPos && !inCooldown && underMinuteCap && this.positions.length < this.risk.maxOpenPositions) {
  const isHighBeta = ['BOME','BONK','DOGE','ARB','APT','FIL','SUI','AVAX'].includes(ticker.symbol);
  const guard = shouldBlockEntry({ side: 'LONG', rsi: tech.rsi14, spreadBps: ticker.spreadBps, btcChangePct: this.tickers.get('BTC-USDT')?.changePct24h ?? 0, ethChangePct: this.tickers.get('ETH-USDT')?.changePct24h ?? 0, isMemeOrHighBeta: isHighBeta });
  if (guard.blocked) this.pushFeed({ type: 'SKIP', instId, symbol: ticker.symbol, price: ticker.price, title: 'LONG Blocked', detail: guard.reason ?? 'Entry guard', source: 'Risk Guard', confidence: decision.confidence });
  else await this.openPosition({ instId, side: 'LONG', stopLossPct: Math.min(decision.stopLossPct ?? DEFAULT_EXIT_GUARD.maxSlPct, DEFAULT_EXIT_GUARD.maxSlPct), takeProfitPct: decision.takeProfitPct, riskMultiplier: decision.riskMultiplier, confidence: decision.confidence, reason: decision.reason, source: decision.source });
            confidence: decision.confidence,
          });
        } else {
          await this.openPosition({
            instId,
            side: 'LONG',
            stopLossPct: decision.stopLossPct,
            takeProfitPct: decision.takeProfitPct,
            riskMultiplier: decision.riskMultiplier,
            confidence: decision.confidence,
            reason: decision.reason,
            source: decision.source,
          } else if (
        !openPos &&
        this.risk.allowShorts &&
        !inCooldown &&
        underMinuteCap &&
        this.positions.length < this.risk.maxOpenPositions
      ) {
        const btcPct = this.tickers.get('BTC-USDT')?.changePct24h ?? 0;
        const ethPct = this.tickers.get('ETH-USDT')?.changePct24h ?? 0;
        const isHighBeta = ['BOME', 'BONK', 'DOGE', 'ARB', 'APT', 'FIL', 'SUI', 'AVAX'].includes(ticker.symbol);
        const guard = shouldBlockEntry({
          side: 'SHORT',
          rsi: tech.rsi14,
          spreadBps: ticker.spreadBps,
          btcChangePct: btcPct,
          ethChangePct: ethPct,
          } else if (!openPos && this.risk.allowShorts && !inCooldown && underMinuteCap && this.positions.length < this.risk.maxOpenPositions) {
  const isHighBeta = ['BOME','BONK','DOGE','ARB','APT','FIL','SUI','AVAX'].includes(ticker.symbol);
  const guard = shouldBlockEntry({ side: 'SHORT', rsi: tech.rsi14, spreadBps: ticker.spreadBps, btcChangePct: this.tickers.get('BTC-USDT')?.changePct24h ?? 0, ethChangePct: this.tickers.get('ETH-USDT')?.changePct24h ?? 0, isMemeOrHighBeta: isHighBeta });
  if (guard.blocked) this.pushFeed({ type: 'SKIP', instId, symbol: ticker.symbol, price: ticker.price, title: 'SHORT Blocked', detail: guard.reason ?? 'Entry guard', source: 'Risk Guard', confidence: decision.confidence });
  else await this.openPosition({ instId, side: 'SHORT', stopLossPct: Math.min(decision.stopLossPct ?? DEFAULT_EXIT_GUARD.maxSlPct, DEFAULT_EXIT_GUARD.maxSlPct), takeProfitPct: decision.takeProfitPct, riskMultiplier: decision.riskMultiplier, confidence: decision.confidence, reason: decision.reason, source: decision.source });
            stopLossPct: decision.stopLossPct,
            takeProfitPct: decision.takeProfitPct,
            riskMultiplier: decision.riskMultiplier,
            confidence: decision.confidence,
            reason: decision.reason,
            source: decision.source,
          });
        }

      this.scanner = {
        instId,
        symbol: ticker.symbol,
        regime: tech.regime,
        score: Math.round(decision.confidence),
        rsi14: Number(tech.rsi14.toFixed(1)),
        emaFast: tech.ema9,
        emaSlow: tech.ema21,
        macdHist: tech.macdHist,
        atrPct: Number(tech.atrPct.toFixed(2)),
        volumeRatio: Number(tech.volumeRatio.toFixed(2)),
        spreadBps: Number(ticker.spreadBps.toFixed(1)),
        recommendation: decision.action,
        confidence: decision.confidence,
        rationale: decision.reason,
        source: decision.source,
        evaluatedAt: now,
      };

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

      // Check execution gates
      const inCooldown = now < this.cooldownUntil;
      const underMinuteCap = this.getTradesInLastMinute() < this.risk.tradesPerMinute;

      if (decision.action === 'BUY' && decision.confidence >= this.risk.minConfidence) {
        if (openPos && openPos.side === 'SHORT') {
          await this.closePosition(openPos.id, 'AI_EXIT');
        } else if (!openPos && !inCooldown && underMinuteCap && this.positions.length < this.risk.maxOpenPositions) {
          await this.openPosition({
            instId,
            side: 'LONG',
            stopLossPct: decision.stopLossPct,
            takeProfitPct: decision.takeProfitPct,
            riskMultiplier: decision.riskMultiplier,
            confidence: decision.confidence,
            reason: decision.reason,
            source: decision.source,
          });
        } else {
          this.pushFeed({
            type: 'SKIP',
            instId,
            symbol: ticker.symbol,
            price: ticker.price,
            title: 'BUY Filtered by Risk',
            detail: inCooldown
              ? 'Cooling down after consecutive losses'
              : !underMinuteCap
                ? `Reached ${this.risk.tradesPerMinute} trades/min limit`
                : openPos
                  ? 'Already holding position'
                  : 'Max open positions reached',
            source: 'Risk Guard',
            confidence: decision.confidence,
          });
        }
      } else if (decision.action === 'SELL' && decision.confidence >= this.risk.minConfidence) {
        if (openPos && openPos.side === 'LONG') {
          await this.closePosition(openPos.id, 'AI_EXIT');
        } else if (
          !openPos &&
          this.risk.allowShorts &&
          !inCooldown &&
          underMinuteCap &&
          this.positions.length < this.risk.maxOpenPositions
        ) {
          await this.openPosition({
            instId,
            side: 'SHORT',
            stopLossPct: decision.stopLossPct,
            takeProfitPct: decision.takeProfitPct,
            riskMultiplier: decision.riskMultiplier,
            confidence: decision.confidence,
            reason: decision.reason,
            source: decision.source,
          });
        } else {
          this.pushFeed({
            type: 'SKIP',
            instId,
            symbol: ticker.symbol,
            price: ticker.price,
            title: 'SELL Signal Skipped',
            detail: decision.reason,
            source: decision.source,
            confidence: decision.confidence,
          });
        }
      } else {
        this.pushFeed({
          type: 'SKIP',
          instId,
          symbol: ticker.symbol,
          price: ticker.price,
          title: `HOLD ${ticker.symbol}`,
          detail: decision.reason,
          source: decision.source,
          confidence: decision.confidence,
        });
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

    // Risk-based position sizing: Risk USD = equity * riskPerTradePct%
    const riskUsd = equity * (this.risk.riskPerTradePct / 100) * mult;
    const rawNotional = riskUsd / (slPct / 100);
    const maxNotional = equity * (this.risk.maxPositionPct / 100) * this.risk.leverage;
    const sizeUsd = Math.max(10, Math.min(rawNotional, maxNotional, this.cashBalance * 0.92 * this.risk.leverage));
    const marginUsd = sizeUsd / this.risk.leverage;

    if (marginUsd <= 1 || marginUsd > this.cashBalance) {
      return { ok: false, message: 'Insufficient available cash margin.' };
    }

    let orderId: string | undefined;
    if (this.risk.executionMode === 'okx-live' || this.risk.executionMode === 'okx-demo') {
      if (!this.okxCreds.apiKey || !this.okxCreds.secretKey || !this.okxCreds.passphrase) {
        return { ok: false, message: 'OKX API credentials are required for live/demo order routing.' };
      }
      if (params.side === 'SHORT') {
        return { ok: false, message: 'OKX spot cash mode supports LONG entries only. Switch to Paper mode for shorts.' };
      }
      const orderRes = await placeOkxSpotMarketOrder({
        creds: {
          ...this.okxCreds,
          simulated: this.risk.executionMode === 'okx-demo',
        },
        instId: params.instId,
        side: 'buy',
        size: sizeUsd.toFixed(2),
        tgtCcy: 'quote_ccy',
      });
      if (!orderRes.ok) {
        this.pushFeed({
          type: 'RISK',
          instId: params.instId,
          symbol: ticker.symbol,
          title: 'OKX Order Rejected',
          detail: orderRes.message,
          source: 'Risk Guard',
        });
        return { ok: false, message: orderRes.message };
      }
      orderId = orderRes.orderId;
    }

    const slippage = this.risk.executionMode === 'paper' ? 0.00025 : 0;
    const entryPrice = params.side === 'LONG' ? ticker.price * (1 + slippage) : ticker.price * (1 - slippage);
    const feeUsd = sizeUsd * 0.0006; // 6 bps taker fee simulation
    this.cashBalance = Math.max(0, this.cashBalance - marginUsd - feeUsd);

    const stopLossPrice =
      params.side === 'LONG' ? entryPrice * (1 - slPct / 100) : entryPrice * (1 + slPct / 100);
    const takeProfitPrice =
      params.side === 'LONG' ? entryPrice * (1 + tpPct / 100) : entryPrice * (1 - tpPct / 100);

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
    this.selectedInstId = params.instId;

    this.pushFeed({
      type: params.side === 'LONG' ? 'BUY' : 'SELL',
      instId: params.instId,
      symbol: ticker.symbol,
      price: entryPrice,
      title: `${params.side === 'LONG' ? 'BUY' : 'SHORT'} ${ticker.symbol} ($${sizeUsd.toFixed(0)})`,
      detail: position.reason,
      source: position.source,
      confidence: position.confidence,
    });

    // Fire Telegram alert asynchronously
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
    return { ok: true, message: `Opened ${params.side} ${params.instId}`, position };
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

    let orderId = pos.orderId;
    if (this.risk.executionMode === 'okx-live' || this.risk.executionMode === 'okx-demo') {
      if (pos.side === 'LONG') {
        const res = await placeOkxSpotMarketOrder({
          creds: {
            ...this.okxCreds,
            simulated: this.risk.executionMode === 'okx-demo',
          },
          instId: pos.instId,
          side: 'sell',
          size: pos.quantity.toFixed(6),
          tgtCcy: 'base_ccy',
        });
        if (res.ok) orderId = res.orderId;
      }
    }

    const slippage = this.risk.executionMode === 'paper' ? 0.00025 : 0;
    const exitPrice = pos.side === 'LONG' ? markPrice * (1 - slippage) : markPrice * (1 + slippage);
    const rawRet =
      pos.side === 'LONG'
        ? (exitPrice - pos.entryPrice) / pos.entryPrice
        : (pos.entryPrice - exitPrice) / pos.entryPrice;

    const feeUsd = pos.sizeUsd * 0.0006;
    const grossPnl = rawRet * pos.sizeUsd;
    const netPnl = grossPnl - feeUsd;
    const pnlPct = pos.marginUsd > 0 ? (netPnl / pos.marginUsd) * 100 : 0;

    this.cashBalance = Math.max(0, this.cashBalance + pos.marginUsd + netPnl);
    this.realizedPnl += netPnl;
    this.positions.splice(idx, 1);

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
      void fetchOkxCandles(instId, '1m', 60).then((res) => {
        if (res.ok && res.candles.length >= 20) {
          this.candlesByPair.set(instId, res.candles);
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
      detail: `${this.risk.tradesPerMinute} trades/min · Risk ${this.risk.riskPerTradePct}% · SL ${this.risk.stopLossPct}% / TP ${this.risk.takeProfitPct}% · ${this.risk.executionMode.toUpperCase()}`,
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
      detail: res.ok && res.balanceUsd !== undefined ? `${res.message} Balance: $${res.balanceUsd.toFixed(2)}` : res.message,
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

    // Simple Sharpe estimate from trade returns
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
        geminiConfigured: hasGeminiApiKey(),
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
