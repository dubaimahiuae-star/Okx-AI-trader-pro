export type TradeSide = 'BUY' | 'SELL' | 'SKIP';
export type PositionSide = 'LONG' | 'SHORT';
export type ExecutionMode = 'paper' | 'okx-demo' | 'okx-live';
export type EngineMode = 'hybrid-ai' | 'gemini-only' | 'quant-fast';
export type DecisionSource = 'Gemini AI' | 'Groq AI' | 'Quant Engine' | 'Risk Guard' | 'Manual';

export interface MarketTicker {
  instId: string;
  symbol: string;
  color: string;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  vol24h: number;
  changePct24h: number;
  spreadBps: number;
  momentumScore: number;
  rsi14: number;
  volatilityPct: number;
  trend: 'bullish' | 'bearish' | 'neutral';
  updatedAt: number;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface AgentNodeState {
  id: string;
  name: string;
  shortLabel: string;
  category: 'technical' | 'flow' | 'risk' | 'execution';
  color: string;
  signal: TradeSide;
  confidence: number;
  score: number; // -100 to 100
  note: string;
  active: boolean;
  lastFiredAt: number;
}

export interface Position {
  id: string;
  instId: string;
  symbol: string;
  side: PositionSide;
  entryPrice: number;
  markPrice: number;
  sizeUsd: number;
  quantity: number;
  marginUsd: number;
  leverage: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  trailingStopPct: number;
  highestPrice: number;
  lowestPrice: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  openedAt: number;
  confidence: number;
  reason: string;
  source: DecisionSource;
  orderId?: string;
}

export interface TradeRecord {
  id: string;
  instId: string;
  symbol: string;
  side: PositionSide;
  entryPrice: number;
  exitPrice: number;
  sizeUsd: number;
  quantity: number;
  pnlUsd: number;
  pnlPct: number;
  feeUsd: number;
  win: boolean;
  exitReason: 'TAKE_PROFIT' | 'STOP_LOSS' | 'TRAILING_STOP' | 'AI_EXIT' | 'MANUAL' | 'CIRCUIT_BREAKER';
  entryReason: string;
  source: DecisionSource;
  confidence: number;
  openedAt: number;
  closedAt: number;
  durationSec: number;
  telegramStatus: 'sent' | 'failed' | 'unconfigured';
  orderId?: string;
}

export interface FeedEvent {
  id: string;
  time: number;
  type: 'BUY' | 'SELL' | 'SKIP' | 'AI' | 'TG' | 'RISK' | 'SYSTEM';
  instId?: string;
  symbol?: string;
  price?: number;
  pnlUsd?: number;
  pnlPct?: number;
  title: string;
  detail: string;
  source?: DecisionSource;
  confidence?: number;
}

export interface EquityPoint {
  time: number;
  equity: number;
  cash: number;
  realizedPnl: number;
  drawdownPct: number;
}

export interface RiskConfig {
  startingCapital: number;
  tradesPerMinute: number;
  scanIntervalSec: number;
  maxOpenPositions: number;
  riskPerTradePct: number;
  maxPositionPct: number;
  leverage: number;
  stopLossPct: number;
  takeProfitPct: number;
  trailingStopEnabled: boolean;
  trailingStopPct: number;
  maxDailyDrawdownPct: number;
  minConfidence: number;
  cooldownLosses: number;
  cooldownSec: number;
  engineMode: EngineMode;
  executionMode: ExecutionMode;
  allowShorts: boolean;
  enabledPairs: string[];
}

export interface CredentialsStatus {
  okxConfigured: boolean;
  okxSource: 'env' | 'session' | 'none';
  okxKeyMasked: string;
  okxSimulated: boolean;
  okxLastTest: {
    ok: boolean;
    message: string;
    balanceUsd?: number;
    checkedAt: number;
  } | null;
  telegramConfigured: boolean;
  telegramSource: 'env' | 'session' | 'none';
  telegramChatMasked: string;
  telegramLastStatus: {
    ok: boolean;
    message: string;
    checkedAt: number;
  } | null;
  geminiConfigured: boolean;
  geminiLastError: string | null;
}

export interface ScannerSnapshot {
  instId: string;
  symbol: string;
  regime: string;
  score: number;
  rsi14: number;
  emaFast: number;
  emaSlow: number;
  macdHist: number;
  atrPct: number;
  volumeRatio: number;
  spreadBps: number;
  recommendation: TradeSide;
  confidence: number;
  rationale: string;
  source: DecisionSource;
  evaluatedAt: number;
}

export interface DeskStats {
  totalEquity: number;
  cashBalance: number;
  startingCapital: number;
  realizedPnl: number;
  unrealizedPnl: number;
  totalReturnPct: number;
  peakEquity: number;
  currentDrawdownPct: number;
  maxDrawdownPct: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  avgWinUsd: number;
  avgLossUsd: number;
  expectancyUsd: number;
  sharpeEstimate: number;
  scansCount: number;
  tradesThisMinute: number;
  consecutiveLosses: number;
  cooldownRemainingSec: number;
  circuitBreakerActive: boolean;
  uptimeSec: number;
}

export interface DeskState {
  running: boolean;
  startedAt: number;
  dataSource: 'okx-live' | 'market-sim';
  dataSourceMessage: string;
  selectedInstId: string;
  activeDecision: {
    action: TradeSide;
    instId: string;
    symbol: string;
    confidence: number;
    reason: string;
    source: DecisionSource;
    price: number;
    timestamp: number;
  };
  stats: DeskStats;
  risk: RiskConfig;
  credentials: CredentialsStatus;
  tickers: MarketTicker[];
  agents: AgentNodeState[];
  positions: Position[];
  trades: TradeRecord[];
  feed: FeedEvent[];
  equityCurve: EquityPoint[];
  scanner: ScannerSnapshot;
  candlesByPair: Record<string, Candle[]>;
}
