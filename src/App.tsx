import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  Send,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { AiSwarmCanvas } from './components/AiSwarmCanvas';
import { BotAvatar } from './components/BotAvatar';
import { CandleChart } from './components/CandleChart';
import { EquityChart } from './components/EquityChart';
import { SettingsDrawer } from './components/SettingsDrawer';
import type { DeskState, RiskConfig } from './types';
import { formatClock, formatDuration, formatPrice, formatUsd } from './utils/format';

type LowerTab = 'candles' | 'equity' | 'positions' | 'history';
type FeedFilter = 'ALL' | 'TRADES' | 'AI' | 'TG';

export default function App() {
  const [state, setState] = useState<DeskState | null>(null);
  const [connError, setConnError] = useState<string | null>(null);
  const [lowerTab, setLowerTab] = useState<LowerTab>('candles');
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('ALL');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'risk' | 'okx' | 'telegram'>('risk');
  const [actionToast, setActionToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const [scanning, setScanning] = useState(false);

  const showToast = useCallback((ok: boolean, msg: string) => {
    setActionToast({ ok, msg });
    setTimeout(() => {
      setActionToast((prev) => (prev?.msg === msg ? null : prev));
    }, 3400);
  }, []);

  // Subscribe to real-time SSE stream with initial fetch fallback
  useEffect(() => {
    let active = true;
    fetch('https://okx-ai-trader-pro.onrender.com/api/state')
      .then((r) => r.json())
      .then((data: DeskState) => {
        if (active) {
          setState(data);
          setConnError(null);
        }
      })
      .catch(() => {
        if (active) setConnError('Unable to reach trading desk server.');
      });

    const source = new EventSource('https://okx-ai-trader-pro.onrender.com/api/stream');
    source.onmessage = (event) => {
      try {
        const next = JSON.parse(event.data) as DeskState;
        if (active) {
          setState(next);
          setConnError(null);
        }
      } catch {
        // Ignore malformed SSE packet
      }
    };
    source.onerror = () => {
      // Allow browser EventSource to reconnect silently
    };

    return () => {
      active = false;
      source.close();
    };
  }, []);

  const handleToggleRunning = async () => {
    if (!state) return;
    const res = await fetch('https://okx-ai-trader-pro.onrender.com/api/bot/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ running: !state.running }),
    });
    if (res.ok) {
      showToast(true, !state.running ? 'Autonomous bot resumed.' : 'Autonomous bot paused.');
    }
  };

  const handleScanNow = async (instId?: string) => {
  const w = window as any; const now = Date.now(); if (scanning || w.__scanLock || now - (w.__lastScanAt || 0) < 1500) return; w.__scanLock = true; w.__lastScanAt = now;
  setScanning(true);
  try {
    const res = await fetch('https://okx-ai-trader-pro.onrender.com/api/bot/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(instId ? { instId } : {}),
    });
    const json = (await res.json().catch(() => null)) as
      | { ok?: boolean; error?: string; message?: string }
      | null;
    if (!res.ok || json?.ok === false) {
      showToast(false, json?.error || `AI evaluation failed (${res.status}).`);
      return;
    }
    showToast(true, json?.message || `Scan completed for ${instId || 'active pair'}.`);
  } catch (err) {
    showToast(false, err instanceof Error ? err.message : 'Network error during scan.');
  } finally {
    setTimeout(() => { (window as any).__scanLock = false; setScanning(false); }, 1500);
  }
};

  const handleSelectPair = async (instId: string) => {
    await fetch('https://okx-ai-trader-pro.onrender.com/api/pair/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instId }),
    });
  };

  const handleManualTrade = async (side: 'LONG' | 'SHORT') => {
    if (!state) return;
    const res = await fetch('https://okx-ai-trader-pro.onrender.com/api/trade/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instId: state.selectedInstId, side }),
    });
    const json = (await res.json()) as { ok?: boolean; message?: string };
    showToast(Boolean(json.ok), json.message || 'Trade action completed.');
  };

  const handleClosePosition = async (positionId: string) => {
    const res = await fetch('https://okx-ai-trader-pro.onrender.com/api/position/close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ positionId }),
    });
    const json = (await res.json()) as { ok?: boolean; message?: string };
    showToast(Boolean(json.ok), json.message || 'Position closed.');
  };

  const handleSaveRisk = async (patch: Partial<RiskConfig>) => {
    const res = await fetch('https://okx-ai-trader-pro.onrender.com/api/config/risk', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error('Failed saving risk settings');
  };

  const handleResetAccount = async (capital: number) => {
    await fetch('https://okx-ai-trader-pro.onrender.com/api/bot/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startingCapital: capital }),
    });
  };

  const handleSaveOkx = async (payload: {
    apiKey: string;
    secretKey: string;
    passphrase: string;
    simulated: boolean;
  }) => {
    const res = await fetch('https://okx-ai-trader-pro.onrender.com/api/config/okx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Failed saving OKX credentials');
  };

  const handleClearOkx = async () => {
    await fetch('https://okx-ai-trader-pro.onrender.com/api/config/okx', { method: 'DELETE' });
  };

  const handleTestOkx = async () => {
    const res = await fetch('https://okx-ai-trader-pro.onrender.com/api/config/okx/test', { method: 'POST' });
    return (await res.json()) as { ok: boolean; message: string; balanceUsd?: number };
  };

  const handleSaveTelegram = async (payload: { botToken: string; chatId: string }) => {
    const res = await fetch('https://okx-ai-trader-pro.onrender.com/api/config/telegram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Failed saving Telegram credentials');
  };

  const handleClearTelegram = async () => {
    await fetch('https://okx-ai-trader-pro.onrender.com/api/config/telegram', { method: 'DELETE' });
  };

  const handleTestTelegram = async () => {
    const res = await fetch('https://okx-ai-trader-pro.onrender.com/api/config/telegram/test', { method: 'POST' });
    return (await res.json()) as { ok: boolean; message: string };
  };

  const handleExportCsv = () => {
    if (!state || state.trades.length === 0) return;
    const header = 'ClosedAt,Pair,Side,EntryPrice,ExitPrice,SizeUsd,PnLUsd,PnLPct,FeeUsd,ExitReason,Engine,Telegram';
    const rows = state.trades.map((t) =>
      [
        new Date(t.closedAt).toISOString(),
        t.instId,
        t.side,
        t.entryPrice,
        t.exitPrice,
        t.sizeUsd.toFixed(2),
        t.pnlUsd.toFixed(2),
        t.pnlPct.toFixed(2),
        t.feeUsd.toFixed(2),
        t.exitReason,
        t.source,
        t.telegramStatus,
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `okx-ai-trades-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const openDrawer = (tab: 'risk' | 'okx' | 'telegram') => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const selectedTicker = useMemo(
    () => state?.tickers.find((t) => t.instId === state.selectedInstId) ?? state?.tickers[0],
    [state]
  );

  const selectedPosition = useMemo(
    () => state?.positions.find((p) => p.instId === state.selectedInstId),
    [state]
  );

  const filteredFeed = useMemo(() => {
    if (!state) return [];
    if (feedFilter === 'ALL') return state.feed;
    if (feedFilter === 'TRADES') return state.feed.filter((f) => f.type === 'BUY' || f.type === 'SELL');
    if (feedFilter === 'AI') return state.feed.filter((f) => f.type === 'AI' || f.type === 'SKIP' || f.type === 'RISK');
    return state.feed.filter((f) => f.type === 'TG');
  }, [state, feedFilter]);

  if (!state) {
    return (
      <div className="min-h-screen bg-[#F6F8F7] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <BotAvatar size={52} running />
          <h1 className="text-lg font-bold text-[#0C1210]">OKX AI Bot Trading Desk</h1>
          <p className="text-xs font-mono text-[#5F7069]">
            {connError || 'Connecting to live OKX market feed and 16-agent AI brain...'}
          </p>
        </div>
      </div>
    );
  }

  const { stats, risk, credentials, activeDecision, scanner } = state;
  const candles = state.candlesByPair[state.selectedInstId] ?? [];
  const totalDelta = stats.totalEquity - stats.startingCapital;
  const returnPositive = totalDelta >= 0;

  const actionButtonStyle =
    activeDecision.action === 'BUY'
      ? 'bg-[#0EA96B] hover:bg-[#098553] text-white'
      : activeDecision.action === 'SELL'
        ? 'bg-[#E11D48] hover:bg-[#BE123C] text-white'
        : 'bg-[#F59E0B] hover:bg-[#D97706] text-white';

  const actionButtonLabel =
    activeDecision.action === 'BUY'
      ? 'BUY'
      : activeDecision.action === 'SELL'
        ? 'SELL'
        : 'SCAN';

  return (
    <div className="min-h-screen bg-[#F6F8F7] text-[#0C1210] flex flex-col">
      {/* TOP BAR — Faithfully matching reference video layout */}
      <header className="sticky top-0 z-30 bg-white border-b border-[#E2E8E4] px-4 lg:px-6 py-2.5">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-4">
          {/* Left: Bot Avatar + Brand Title + Quiet Metadata Line */}
          <div className="flex items-center gap-3 min-w-0">
            <BotAvatar mood={activeDecision.action} size={38} running={state.running} />
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 whitespace-nowrap">
                <h1 className="text-[18px] lg:text-[20px] font-extrabold tracking-tight text-[#0C1210]">
                  OKX Bot <span className="text-[#0EA96B]">Trading Desk</span>
                </h1>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] font-mono text-[#5F7069] tabular-nums">
                <span className={state.running ? 'text-[#0EA96B] font-semibold' : 'text-[#D97706] font-semibold'}>
                  {state.running ? 'running' : 'paused'} {formatDuration(stats.uptimeSec)}
                </span>
                <span aria-hidden="true">·</span>
                <span>{risk.tradesPerMinute} trades/min</span>
                <span aria-hidden="true">·</span>
                <span>
                  {risk.executionMode === 'paper'
                    ? 'PAPER'
                    : risk.executionMode === 'okx-demo'
                      ? 'OKX DEMO'
                      : 'OKX LIVE'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{state.dataSource === 'okx-live' ? 'OKX v5 Feed' : 'Market Sim'}</span>
                <span aria-hidden="true">·</span>
                <span>TG {credentials.telegramConfigured ? 'On' : 'Off'}</span>
              </div>
            </div>
          </div>

          {/* Right: Giant Equity Counter + Clean Action Buttons */}
          <div className="flex items-center gap-4 lg:gap-6">
            <div className="text-right font-mono tabular-nums">
              <div className="text-[24px] lg:text-[28px] leading-none font-bold tracking-tight text-[#0C1210]">
                {formatUsd(stats.totalEquity)}
              </div>
              <div className="mt-1 flex items-center justify-end gap-2 text-[10.5px] text-[#5F7069]">
                <span className={returnPositive ? 'text-[#0EA96B] font-semibold' : 'text-[#E11D48] font-semibold'}>
                  {formatUsd(totalDelta, true)} ({returnPositive ? '+' : ''}
                  {stats.totalReturnPct.toFixed(2)}%)
                </span>
                <span aria-hidden="true">·</span>
                <span>Win {stats.winRatePct.toFixed(0)}%</span>
                <span aria-hidden="true">·</span>
                <span>DD -{stats.maxDrawdownPct.toFixed(2)}%</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={handleToggleRunning}
                className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  state.running
                    ? 'bg-[#0C1210] hover:bg-[#1F2C27] text-white'
                    : 'bg-[#0EA96B] hover:bg-[#098553] text-white'
                }`}
              >
                {state.running ? <Pause size={13} /> : <Play size={13} />}
                {state.running ? 'Pause' : 'Start'}
              </button>
              <button
                onClick={() => openDrawer('okx')}
                title="OKX API Credentials"
                className={`p-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                  credentials.okxConfigured
                    ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0EA96B]'
                    : 'bg-white border-[#DCE5E0] text-[#5F7069] hover:text-[#0C1210]'
                }`}
              >
                <KeyRound size={15} />
              </button>
              <button
                onClick={() => openDrawer('telegram')}
                title="Telegram Alerts"
                className={`p-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                  credentials.telegramConfigured
                    ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0EA96B]'
                    : 'bg-white border-[#DCE5E0] text-[#5F7069] hover:text-[#0C1210]'
                }`}
              >
                <Send size={15} />
              </button>
              <button
                onClick={() => openDrawer('risk')}
                title="Risk Management & Strategy"
                className="p-2 rounded-lg border border-[#DCE5E0] bg-white text-[#5F7069] hover:text-[#0C1210] transition-colors cursor-pointer"
              >
                <SlidersHorizontal size={15} />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Toast Notice */}
      {actionToast && (
        <div
          className={`fixed bottom-4 right-4 z-40 px-4 py-2.5 rounded-lg text-xs font-semibold shadow-lg border animate-feed-in ${
            actionToast.ok
              ? 'bg-white text-[#065F46] border-[#A7F3D0]'
              : 'bg-white text-[#9F1239] border-[#FECDD3]'
          }`}
        >
          {actionToast.msg}
        </div>
      )}

      {/* MAIN DESK CANVAS */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 lg:px-6 py-3 flex flex-col gap-3">
        {/* UPPER ARENA: AGENT SWARM (Left Stats · Center Orbital AI Brain · Right Execution & Active Position) */}
        <section className="bg-white border border-[#E2E8E4] rounded-xl overflow-hidden">
          {/* Upper Panel Subheader */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[#EBF0EC] text-[10.5px] font-mono text-[#5F7069]">
            <div className="flex items-center gap-2">
              <span className="font-bold text-[#0C1210] tracking-wide">AI BRAIN SWARM</span>
              <span aria-hidden="true">·</span>
              <span>{state.agents.length} AGENTS</span>
              <span aria-hidden="true">·</span>
              <span>64 SENSORS</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#0C1210] font-semibold">{formatUsd(stats.cashBalance)} AVAIL</span>
            </div>
            <div className="flex items-center gap-2 tabular-nums">
              <span>
                {stats.tradesThisMinute}/{risk.tradesPerMinute} trades this min
              </span>
              <span aria-hidden="true">·</span>
              <span>{credentials.geminiConfigured ? 'Gemini AI Ready' : 'Quant Mode'}</span>
              <button
                onClick={() => handleScanNow(state.selectedInstId)}
                disabled={scanning}
                className="ml-1 inline-flex items-center gap-1 text-[#0EA96B] hover:text-[#098553] font-semibold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={11} className={scanning ? 'animate-spin' : ''} />
                Scan
              </button>
            </div>
          </div>

          {/* 3-Column Upper Arena Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
            {/* LEFT TELEMETRY COLUMN (matching reference video) */}
            <div className="lg:col-span-3 p-4 flex flex-col justify-between gap-4 border-b lg:border-b-0 lg:border-r border-[#EBF0EC]">
              <div className="grid grid-cols-2 lg:grid-cols-1 gap-3 font-mono tabular-nums">
                <div>
                  <div className="text-[10px] text-[#7A8A83]">Scans</div>
                  <div className="text-[22px] font-bold leading-tight text-[#0C1210]">
                    {stats.scansCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#7A8A83]">Trades Executed</div>
                  <div className="text-[22px] font-bold leading-tight text-[#0EA96B]">
                    {stats.totalTrades}
                    <span className="ml-2 text-[11px] font-medium text-[#5F7069]">
                      ({stats.wins}W / {stats.losses}L)
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#7A8A83]">Open Positions</div>
                  <div className="text-[22px] font-bold leading-tight text-[#6D28D9]">
                    {state.positions.length}
                    <span className="ml-2 text-[11px] font-medium text-[#5F7069]">
                      / {risk.maxOpenPositions} max
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#7A8A83]">Realized P&L</div>
                  <div
                    className={`text-[22px] font-bold leading-tight ${
                      stats.realizedPnl >= 0 ? 'text-[#0EA96B]' : 'text-[#E11D48]'
                    }`}
                  >
                    {formatUsd(stats.realizedPnl, true)}
                  </div>
                </div>
              </div>

              {/* Compact Market Regime / Scanner Card */}
              <div className="p-3 rounded-lg bg-[#F6F8F7] border border-[#E2E8E4] space-y-1.5 font-mono text-[10.5px] tabular-nums">
                <div className="flex items-center justify-between text-[#7A8A83]">
                  <span>Regime ({scanner.symbol})</span>
                  <span className="text-[#0C1210] font-semibold">{scanner.source}</span>
                </div>
                <div className="text-[12px] font-bold text-[#0C1210]">{scanner.regime}</div>
                <div className="flex items-center justify-between text-[#5F7069]">
                  <span>RSI {scanner.rsi14}</span>
                  <span>ATR {scanner.atrPct}%</span>
                  <span>Vol {scanner.volumeRatio}x</span>
                </div>
                <div className="w-full h-1.5 bg-[#DCE5E0] rounded-full overflow-hidden mt-1">
                  <div
                    className={`h-full transition-all duration-300 ${
                      scanner.recommendation === 'BUY'
                        ? 'bg-[#0EA96B]'
                        : scanner.recommendation === 'SELL'
                          ? 'bg-[#E11D48]'
                          : 'bg-[#F59E0B]'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(12, scanner.confidence))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-[#7A8A83]">
                  <span>Confidence {scanner.confidence}%</span>
                  <span>PF {stats.profitFactor.toFixed(2)}</span>
                </div>
              </div>
            </div>

            {/* CENTER AI BRAIN SWARM ORBITAL VISUALIZATION */}
            <div className="lg:col-span-6 px-2 py-2 flex items-center justify-center bg-gradient-to-b from-white via-[#FBFDFC] to-white">
              <AiSwarmCanvas
                agents={state.agents}
                action={activeDecision.action}
                confidence={activeDecision.confidence}
                running={state.running}
                symbol={activeDecision.symbol}
                onScanNow={() => handleScanNow(state.selectedInstId)}
              />
            </div>

            {/* RIGHT EXECUTION & POSITION COLUMN (matching reference video) */}
            <div className="lg:col-span-3 p-4 flex flex-col justify-between gap-4 border-t lg:border-t-0 lg:border-l border-[#EBF0EC]">
              <div className="space-y-3">
                <div className="text-[10px] font-mono text-[#7A8A83]">AI Decision</div>
                <button
                  onClick={() => {
                    if (activeDecision.action === 'BUY') void handleManualTrade('LONG');
                    else if (activeDecision.action === 'SELL') void handleManualTrade('SHORT');
                    else void handleScanNow(state.selectedInstId);
                  }}
                  className={`w-full py-3 rounded-lg text-sm font-extrabold tracking-wider transition-colors cursor-pointer ${actionButtonStyle}`}
                >
                  {actionButtonLabel}
                </button>
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between font-mono text-xs tabular-nums">
                    <span className="font-bold text-[#0C1210]">{activeDecision.instId}</span>
                    <span className="text-[#5F7069]">{Math.round(activeDecision.confidence)}% conf</span>
                  </div>
                  <p className="text-[11px] text-[#5F7069] leading-snug line-clamp-2">
                    {activeDecision.reason}
                  </p>
                </div>

                {/* Manual Quick Execution Overrides */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    onClick={() => handleManualTrade('LONG')}
                    className="py-1.5 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#065F46] text-[11px] font-bold transition-colors cursor-pointer"
                  >
                    Buy {selectedTicker?.symbol}
                  </button>
                  <button
                    onClick={() => handleManualTrade('SHORT')}
                    className="py-1.5 rounded-md border border-[#FECDD3] bg-[#FFF1F2] hover:bg-[#FFE4E6] text-[#9F1239] text-[11px] font-bold transition-colors cursor-pointer"
                  >
                    Short {selectedTicker?.symbol}
                  </button>
                </div>
              </div>

              {/* Active Position Status Box (matching reference video's FLAT / HOLDING box) */}
              <div className="p-3 rounded-lg bg-[#F6F8F7] border border-[#E2E8E4] font-mono text-[11px] tabular-nums">
                <div className="flex items-center justify-between text-[10px] text-[#7A8A83] mb-1">
                  <span>Position · {selectedTicker?.symbol}</span>
                  <span>{risk.leverage}x · {risk.riskPerTradePct}% risk</span>
                </div>
                {selectedPosition ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span
                        className={`font-bold ${
                          selectedPosition.side === 'LONG' ? 'text-[#0EA96B]' : 'text-[#E11D48]'
                        }`}
                      >
                        {selectedPosition.side} ${selectedPosition.sizeUsd.toFixed(0)}
                      </span>
                      <span
                        className={`font-bold ${
                          selectedPosition.unrealizedPnl >= 0 ? 'text-[#0EA96B]' : 'text-[#E11D48]'
                        }`}
                      >
                        {formatUsd(selectedPosition.unrealizedPnl, true)} (
                        {selectedPosition.unrealizedPnlPct >= 0 ? '+' : ''}
                        {selectedPosition.unrealizedPnlPct.toFixed(2)}%)
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[#5F7069]">
                      <span>In {formatPrice(selectedPosition.entryPrice)}</span>
                      <span>TP {formatPrice(selectedPosition.takeProfitPrice)}</span>
                      <span>SL {formatPrice(selectedPosition.stopLossPrice)}</span>
                    </div>
                    <button
                      onClick={() => handleClosePosition(selectedPosition.id)}
                      className="w-full py-1 mt-1 rounded border border-[#DCE5E0] bg-white hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#E11D48] text-[10.5px] font-semibold transition-colors cursor-pointer"
                    >
                      Close Position
                    </button>
                  </div>
                ) : (
                  <div className="py-1.5 text-center">
                    <div className="text-[13px] font-bold text-[#0C1210]">Flat</div>
                    <div className="text-[10.5px] text-[#7A8A83]">
                      {stats.cooldownRemainingSec > 0
                        ? `Cooldown ${stats.cooldownRemainingSec}s`
                        : stats.circuitBreakerActive
                          ? 'Drawdown breaker active'
                          : 'Waiting for high-conviction setup'}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* MIDDLE OKX TICKER / WATCHLIST RIBBON (matching reference video) */}
        <section className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {state.tickers.map((t) => {
            const isSelected = t.instId === state.selectedInstId;
            const hasPos = state.positions.some((p) => p.instId === t.instId);
            const up = t.changePct24h >= 0;
            return (
              <button
                key={t.instId}
                onClick={() => handleSelectPair(t.instId)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-white border-[#0C1210] shadow-xs text-[#0C1210]'
                    : 'bg-white border-[#E2E8E4] text-[#5F7069] hover:border-[#A8B7B0] hover:text-[#0C1210]'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: t.color }}
                  aria-hidden="true"
                />
                <span className="font-bold text-[#0C1210]">{t.symbol}</span>
                <span>{formatPrice(t.price)}</span>
                <span className={up ? 'text-[#0EA96B] font-semibold' : 'text-[#E11D48] font-semibold'}>
                  {up ? '+' : ''}
                  {t.changePct24h.toFixed(1)}%
                </span>
                {hasPos && (
                  <span className="text-[9.5px] font-bold text-[#0EA96B]">OPEN</span>
                )}
              </button>
            );
          })}
        </section>

        {/* LOWER WORKSPACE: Chart & Analytics (Left) + Execution & Alert Feed (Right) */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-3 flex-1 items-stretch">
          {/* LEFT MAIN PANEL (~67% width) */}
          <div className="lg:col-span-8 bg-white border border-[#E2E8E4] rounded-xl flex flex-col overflow-hidden min-h-[360px]">
            {/* Panel Header + View Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#EBF0EC]">
              <div className="flex items-center gap-2.5 font-mono text-xs tabular-nums min-w-0">
                <span className="font-bold text-[#0C1210] text-[13px]">
                  {selectedTicker?.instId ?? state.selectedInstId}
                </span>
                <span className="text-[#7A8A83]">1m</span>
                <span className="font-semibold text-[#0C1210]">
                  ${formatPrice(selectedTicker?.price ?? 0)}
                </span>
                <span
                  className={
                    (selectedTicker?.changePct24h ?? 0) >= 0
                      ? 'text-[#0EA96B] font-semibold'
                      : 'text-[#E11D48] font-semibold'
                  }
                >
                  {(selectedTicker?.changePct24h ?? 0) >= 0 ? '+' : ''}
                  {(selectedTicker?.changePct24h ?? 0).toFixed(2)}%
                </span>
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-[#F1F5F3] rounded-lg">
                {(
                  [
                    { id: 'candles', label: 'Candles' },
                    { id: 'equity', label: 'Equity & PnL' },
                    { id: 'positions', label: `Positions (${state.positions.length})` },
                    { id: 'history', label: `History (${state.trades.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setLowerTab(t.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      lowerTab === t.id
                        ? 'bg-white text-[#0C1210] shadow-xs'
                        : 'text-[#5F7069] hover:text-[#0C1210]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Active Tab Body */}
            <div className="flex-1 pt-2 flex flex-col">
              {lowerTab === 'candles' && (
                <CandleChart
                  candles={candles}
                  position={selectedPosition}
                  trades={state.trades}
                  instId={state.selectedInstId}
                  currentPrice={selectedTicker?.price ?? 0}
                />
              )}

              {lowerTab === 'equity' && (
                <EquityChart points={state.equityCurve} stats={stats} />
              )}

              {lowerTab === 'positions' && (
                <div className="flex-1 overflow-x-auto px-4 pb-3">
                  {state.positions.length === 0 ? (
                    <div className="h-[240px] flex flex-col items-center justify-center text-center gap-2 text-xs text-[#5F7069]">
                      <div className="font-semibold text-[#0C1210]">No active positions open</div>
                      <p className="max-w-xs">
                        The AI swarm scans OKX pairs every {risk.scanIntervalSec}s and enters only
                        when consensus meets your {risk.minConfidence}% confidence gate.
                      </p>
                      <button
                        onClick={() => handleManualTrade('LONG')}
                        className="mt-1 px-3 py-1.5 rounded-lg bg-[#0EA96B] text-white text-xs font-semibold cursor-pointer"
                      >
                        Open {selectedTicker?.symbol} Long
                      </button>
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
                      <thead>
                        <tr className="border-b border-[#E2E8E4] text-[#7A8A83]">
                          <th className="py-2 font-medium">Pair</th>
                          <th className="py-2 font-medium">Side</th>
                          <th className="py-2 font-medium text-right">Size</th>
                          <th className="py-2 font-medium text-right">Entry</th>
                          <th className="py-2 font-medium text-right">Mark</th>
                          <th className="py-2 font-medium text-right">SL / TP</th>
                          <th className="py-2 font-medium text-right">Unreal. PnL</th>
                          <th className="py-2 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {state.positions.map((p) => (
                          <tr
                            key={p.id}
                            className="border-b border-[#F1F5F3] hover:bg-[#F8FAF9] cursor-pointer"
                            onClick={() => handleSelectPair(p.instId)}
                          >
                            <td className="py-2.5 font-bold text-[#0C1210]">{p.instId}</td>
                            <td
                              className={`py-2.5 font-bold ${
                                p.side === 'LONG' ? 'text-[#0EA96B]' : 'text-[#E11D48]'
                              }`}
                            >
                              {p.side} {p.leverage}x
                            </td>
                            <td className="py-2.5 text-right">${p.sizeUsd.toFixed(0)}</td>
                            <td className="py-2.5 text-right">{formatPrice(p.entryPrice)}</td>
                            <td className="py-2.5 text-right">{formatPrice(p.markPrice)}</td>
                            <td className="py-2.5 text-right text-[#5F7069]">
                              {formatPrice(p.stopLossPrice)} / {formatPrice(p.takeProfitPrice)}
                            </td>
                            <td
                              className={`py-2.5 text-right font-bold ${
                                p.unrealizedPnl >= 0 ? 'text-[#0EA96B]' : 'text-[#E11D48]'
                              }`}
                            >
                              {formatUsd(p.unrealizedPnl, true)} ({p.unrealizedPnlPct.toFixed(2)}%)
                            </td>
                            <td className="py-2.5 text-right">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleClosePosition(p.id);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#DCE5E0] hover:bg-[#FFF1F2] hover:text-[#E11D48] text-[10.5px] font-semibold cursor-pointer"
                              >
                                <X size={11} />
                                Close
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {lowerTab === 'history' && (
                <div className="flex-1 flex flex-col px-4 pb-3">
                  <div className="flex items-center justify-between pb-2">
                    <span className="text-[11px] font-mono text-[#5F7069]">
                      {stats.wins} wins · {stats.losses} losses · Net {formatUsd(stats.realizedPnl, true)}
                    </span>
                    <button
                      onClick={handleExportCsv}
                      disabled={state.trades.length === 0}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#DCE5E0] hover:bg-[#F1F5F3] text-[11px] font-semibold text-[#0C1210] cursor-pointer disabled:opacity-40"
                    >
                      <Download size={12} />
                      CSV
                    </button>
                  </div>
                  <div className="overflow-x-auto max-h-[240px] overflow-y-auto">
                    {state.trades.length === 0 ? (
                      <div className="py-12 text-center text-xs text-[#7A8A83]">
                        Executed trades and Telegram delivery status will appear here.
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
                        <thead className="sticky top-0 bg-white">
                          <tr className="border-b border-[#E2E8E4] text-[#7A8A83]">
                            <th className="py-2 font-medium">Time</th>
                            <th className="py-2 font-medium">Pair</th>
                            <th className="py-2 font-medium">Side</th>
                            <th className="py-2 font-medium text-right">Entry → Exit</th>
                            <th className="py-2 font-medium text-right">PnL</th>
                            <th className="py-2 font-medium">Exit</th>
                            <th className="py-2 font-medium">Engine</th>
                            <th className="py-2 font-medium text-right">TG</th>
                          </tr>
                        </thead>
                        <tbody>
                          {state.trades.map((tr) => (
                            <tr key={tr.id} className="border-b border-[#F1F5F3] hover:bg-[#F8FAF9]">
                              <td className="py-2 text-[#7A8A83]">{formatClock(tr.closedAt)}</td>
                              <td className="py-2 font-bold text-[#0C1210]">{tr.symbol}</td>
                              <td
                                className={`py-2 font-bold ${
                                  tr.side === 'LONG' ? 'text-[#0EA96B]' : 'text-[#E11D48]'
                                }`}
                              >
                                {tr.side}
                              </td>
                              <td className="py-2 text-right text-[#5F7069]">
                                {formatPrice(tr.entryPrice)} → {formatPrice(tr.exitPrice)}
                              </td>
                              <td
                                className={`py-2 text-right font-bold ${
                                  tr.win ? 'text-[#0EA96B]' : 'text-[#E11D48]'
                                }`}
                              >
                                {formatUsd(tr.pnlUsd, true)}
                              </td>
                              <td className="py-2 text-[#5F7069]">{tr.exitReason.replace('_', ' ')}</td>
                              <td className="py-2 text-[#5F7069]">{tr.source}</td>
                              <td className="py-2 text-right">
                                <span
                                  className={
                                    tr.telegramStatus === 'sent'
                                      ? 'text-[#0EA96B]'
                                      : tr.telegramStatus === 'failed'
                                        ? 'text-[#E11D48]'
                                        : 'text-[#94A3B8]'
                                  }
                                >
                                  {tr.telegramStatus === 'sent'
                                    ? 'Sent'
                                    : tr.telegramStatus === 'failed'
                                      ? 'Fail'
                                      : 'Off'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT EXECUTION FEED PANEL (~33% width, matching reference video) */}
          <aside className="lg:col-span-4 bg-white border border-[#E2E8E4] rounded-xl flex flex-col overflow-hidden max-h-[410px]">
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[#EBF0EC]">
              <div className="font-mono text-[11px] font-semibold text-[#0C1210] tabular-nums">
                {stats.wins} win · {stats.losses} loss · feed
              </div>
              <div className="flex items-center gap-0.5 bg-[#F1F5F3] p-0.5 rounded-md">
                {(['ALL', 'TRADES', 'AI', 'TG'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setFeedFilter(f)}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold cursor-pointer transition-colors ${
                      feedFilter === f ? 'bg-white text-[#0C1210] shadow-xs' : 'text-[#5F7069]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#F1F5F3]">
              {filteredFeed.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#7A8A83]">
                  Waiting for matching execution events.
                </div>
              ) : (
                filteredFeed.map((ev) => {
                  const tagColor =
                    ev.type === 'BUY'
                      ? 'text-[#0EA96B]'
                      : ev.type === 'SELL'
                        ? 'text-[#E11D48]'
                        : ev.type === 'TG'
                          ? 'text-[#0891B2]'
                          : ev.type === 'RISK'
                            ? 'text-[#D97706]'
                            : 'text-[#64746E]';

                  return (
                    <div
                      key={ev.id}
                      onClick={() => {
                        if (ev.instId) void handleSelectPair(ev.instId);
                      }}
                      className={`px-3.5 py-2 flex items-start gap-2.5 text-[11px] hover:bg-[#F8FAF9] transition-colors animate-feed-in ${
                        ev.instId ? 'cursor-pointer' : ''
                      }`}
                    >
                      <span className="font-mono text-[10px] text-[#7A8A83] tabular-nums shrink-0 pt-0.5">
                        {formatClock(ev.time)}
                      </span>
                      <span className={`font-mono text-[10px] font-bold w-10 shrink-0 pt-0.5 ${tagColor}`}>
                        {ev.type}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0C1210] truncate">{ev.title}</span>
                          {ev.pnlUsd !== undefined && (
                            <span
                              className={`font-mono text-[10.5px] font-bold tabular-nums shrink-0 ${
                                ev.pnlUsd >= 0 ? 'text-[#0EA96B]' : 'text-[#E11D48]'
                              }`}
                            >
                              {formatUsd(ev.pnlUsd, true)}
                            </span>
                          )}
                        </div>
                        <p className="text-[10.5px] text-[#5F7069] truncate">{ev.detail}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </section>
      </main>

      {/* Settings Drawer for Risk Controls, OKX API v5 Keys, and Telegram Alerts */}
      <SettingsDrawer
        open={drawerOpen}
        initialTab={drawerTab}
        risk={risk}
        credentials={credentials}
        tickers={state.tickers}
        onClose={() => setDrawerOpen(false)}
        onSaveRisk={handleSaveRisk}
        onResetAccount={handleResetAccount}
        onSaveOkx={handleSaveOkx}
        onClearOkx={handleClearOkx}
        onTestOkx={handleTestOkx}
        onSaveTelegram={handleSaveTelegram}
        onClearTelegram={handleClearTelegram}
        onTestTelegram={handleTestTelegram}
      />
    </div>
  );
}
