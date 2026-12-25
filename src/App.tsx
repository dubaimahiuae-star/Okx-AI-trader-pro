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
  const [formulaIdx, setFormulaIdx] = useState(0);

  const showToast = useCallback((ok: boolean, msg: string) => {
    setActionToast({ ok, msg });
    setTimeout(() => {
      setActionToast((prev) => (prev?.msg === msg ? null : prev));
    }, 3400);
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      setFormulaIdx((i) => (i + 1) % 3);
    }, 5000);
    return () => clearInterval(id);
  }, []);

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
    source.onerror = () => {};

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
    const w = window as any;
    const now = Date.now();
    if (scanning || w.__scanLock || now - (w.__lastScanAt || 0) < 1500) return;
    w.__scanLock = true;
    w.__lastScanAt = now;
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
      setTimeout(() => {
        (window as any).__scanLock = false;
        setScanning(false);
      }, 1500);
    }
  };

  const handleSelectPair = async (instId: string) => {
    // Optimistically update local selected pair immediately so UI feels instant
    setState((prev) => (prev ? { ...prev, selectedInstId: instId } : prev));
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
      <div className="min-h-screen bg-[#05070B] astra-grid-bg flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <BotAvatar size={56} running />
          <h1 className="text-lg font-extrabold tracking-tight text-[#E6EDF5] font-mono">
            OKX ASTRA <span className="text-[#22D3EE]">AI QUANT</span>
          </h1>
          <p className="text-xs font-mono text-[#7C8EA6]">
            {connError || 'Syncing live OKX v5 orderflow & 16-agent chroma swarm...'}
          </p>
        </div>
      </div>
    );
  }

  const { stats, risk, credentials, activeDecision, scanner } = state;
  const candles = state.candlesByPair[state.selectedInstId] ?? [];
  const totalDelta = stats.totalEquity - stats.startingCapital;
  const returnPositive = totalDelta >= 0;

  const pProb = Math.min(0.99, Math.max(0.01, activeDecision.confidence / 100));
  const shannonEntropy = -(pProb * Math.log2(pProb) + (1 - pProb) * Math.log2(1 - pProb));
  const formulas = [
    {
      label: 'BINARY ENTROPY',
      eq: 'H₂(q) = −q log₂ q − (1−q) log₂(1−q)',
      val: shannonEntropy.toFixed(3),
    },
    {
      label: 'CONCENTRATION',
      eq: 's = sgn(I) · [1 − H₂(q)]',
      val: `${activeDecision.action === 'SELL' ? '-' : '+'}${(1 - shannonEntropy).toFixed(3)}`,
    },
    {
      label: 'PROFIT LAMBDA',
      eq: 'Λ = PF · (WinRate / 100)',
      val: (stats.profitFactor * (stats.winRatePct / 100)).toFixed(3),
    },
  ];
  const activeFormula = formulas[formulaIdx % formulas.length];

  const dirLabel =
    activeDecision.action === 'BUY'
      ? 'UP'
      : activeDecision.action === 'SELL'
        ? 'DOWN'
        : 'SCAN';

  const dirBtnClass =
    activeDecision.action === 'BUY'
      ? 'bg-[#10B981]/20 hover:bg-[#10B981]/30 border-[#10B981]/60 text-[#34D399]'
      : activeDecision.action === 'SELL'
        ? 'bg-[#F43F5E]/20 hover:bg-[#F43F5E]/30 border-[#F43F5E]/60 text-[#FB7185]'
        : 'bg-[#22D3EE]/15 hover:bg-[#22D3EE]/25 border-[#22D3EE]/50 text-[#22D3EE]';

  return (
    <div className="min-h-screen bg-[#05070B] astra-grid-bg text-[#E6EDF5] flex flex-col">
      <header className="sticky top-0 z-30 bg-[#060910]/95 backdrop-blur-md border-b border-[#1A2536] px-3 lg:px-6 py-2.5">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BotAvatar mood={activeDecision.action} size={38} running={state.running} />
            <div className="min-w-0">
              <div className="flex items-center gap-2 whitespace-nowrap">
                <h1 className="text-[17px] lg:text-[19px] font-extrabold tracking-tight text-[#E6EDF5] font-mono">
                  OKX <span className="text-[#22D3EE]">Astra</span>
                </h1>
                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold bg-[#22D3EE]/15 text-[#22D3EE] border border-[#22D3EE]/30">
                  {selectedTicker?.instId ?? state.selectedInstId}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono text-[#7C8EA6] tabular-nums">
                <span className={state.running ? 'text-[#10B981] font-bold' : 'text-[#F59E0B] font-bold'}>
                  ● {state.running ? 'RUN' : 'PAUSE'} {formatDuration(stats.uptimeSec)}
                </span>
                <span>·</span>
                <span>{risk.executionMode.toUpperCase()}</span>
                <span>·</span>
                <span>{state.dataSource === 'okx-live' ? 'OKX v5' : 'SIM'}</span>
                <span>·</span>
                <span className={credentials.geminiConfigured ? 'text-[#A855F7]' : ''}>
                  {credentials.geminiConfigured ? 'GROQ AI' : 'QUANT'}
                </span>
                <span>·</span>
                <span>TG {credentials.telegramConfigured ? 'ON' : 'OFF'}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 lg:gap-5">
            <div className="text-right font-mono tabular-nums">
              <div className="text-[22px] lg:text-[26px] leading-none font-extrabold tracking-tight text-[#E6EDF5]">
                {formatUsd(stats.totalEquity)}
              </div>
              <div className="mt-1 flex items-center justify-end gap-2 text-[10px] text-[#7C8EA6]">
                <span className={returnPositive ? 'text-[#10B981] font-bold' : 'text-[#F43F5E] font-bold'}>
                  {formatUsd(totalDelta, true)} ({returnPositive ? '+' : ''}
                  {stats.totalReturnPct.toFixed(2)}%)
                </span>
                <span>·</span>
                <span>WIN {stats.winRatePct.toFixed(0)}%</span>
                <span>·</span>
                <span className="text-[#F43F5E]">DD -{stats.maxDrawdownPct.toFixed(2)}%</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={handleToggleRunning}
                className={`px-3 py-2 rounded-lg text-xs font-mono font-bold flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  state.running
                    ? 'bg-[#0E1520] hover:bg-[#162030] border-[#29384E] text-[#E6EDF5]'
                    : 'bg-[#10B981] hover:bg-[#059669] border-[#10B981] text-[#04100C]'
                }`}
              >
                {state.running ? <Pause size={13} /> : <Play size={13} />}
                {state.running ? 'PAUSE' : 'START'}
              </button>
              <button
                onClick={() => openDrawer('okx')}
                title="OKX API Credentials"
                className={`p-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                  credentials.okxConfigured
                    ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
                    : 'bg-[#0B111B] border-[#1A2536] text-[#7C8EA6] hover:text-[#E6EDF5]'
                }`}
              >
                <KeyRound size={15} />
              </button>
              <button
                onClick={() => openDrawer('telegram')}
                title="Telegram Alerts"
                className={`p-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                  credentials.telegramConfigured
                    ? 'bg-[#22D3EE]/15 border-[#22D3EE]/40 text-[#22D3EE]'
                    : 'bg-[#0B111B] border-[#1A2536] text-[#7C8EA6] hover:text-[#E6EDF5]'
                }`}
              >
                <Send size={15} />
              </button>
              <button
                onClick={() => openDrawer('risk')}
                title="Risk Management & Strategy"
                className="p-2 rounded-lg border border-[#1A2536] bg-[#0B111B] text-[#7C8EA6] hover:text-[#22D3EE] transition-colors cursor-pointer"
              >
                <SlidersHorizontal size={15} />
              </button>
            </div>
          </div>
        </div>
      </header>

      {actionToast && (
        <div
          className={`fixed bottom-4 right-4 z-40 px-4 py-2.5 rounded-lg text-xs font-mono font-semibold shadow-2xl border animate-feed-in ${
            actionToast.ok
              ? 'bg-[#091512] text-[#34D399] border-[#10B981]/50'
              : 'bg-[#180A10] text-[#FB7185] border-[#F43F5E]/50'
          }`}
        >
          {actionToast.msg}
        </div>
      )}

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 lg:px-6 py-3 flex flex-col gap-3">
        <section className="astra-card rounded-xl overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[#182232] bg-[#070B12] text-[10.5px] font-mono text-[#7C8EA6]">
            <div className="flex items-center gap-2">
              <span className="font-bold text-[#22D3EE] tracking-wider">ASTRA BRAIN SWARM</span>
              <span>·</span>
              <span>{state.agents.length} AGENTS</span>
              <span>·</span>
              <span className="text-[#10B981] font-bold">{formatUsd(stats.cashBalance)} AVAIL</span>
            </div>
            <div className="flex items-center gap-2 tabular-nums">
              <span>
                {stats.tradesThisMinute}/{risk.tradesPerMinute} TRADES/MIN
              </span>
              <span>·</span>
              <span>{credentials.geminiConfigured ? 'Groq AI Ready' : 'Quant Mode'}</span>
              <button
                onClick={() => handleScanNow(state.selectedInstId)}
                disabled={scanning}
                className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#22D3EE]/15 text-[#22D3EE] hover:bg-[#22D3EE]/25 border border-[#22D3EE]/30 font-bold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={10} className={scanning ? 'animate-spin' : ''} />
                SCAN
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
            <div className="lg:col-span-3 p-4 flex flex-col justify-between gap-4 border-b lg:border-b-0 lg:border-r border-[#182232]">
              <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
                <div className="p-2.5 rounded-lg bg-[#060A11] border border-[#162030]">
                  <div className="text-[9.5px] text-[#64748B]">SCANS</div>
                  <div className="text-[20px] font-extrabold text-[#E6EDF5]">
                    {stats.scansCount.toLocaleString()}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#060A11] border border-[#162030]">
                  <div className="text-[9.5px] text-[#64748B]">TRADES</div>
                  <div className="text-[20px] font-extrabold text-[#10B981]">
                    {stats.totalTrades}
                    <span className="ml-1 text-[10px] font-medium text-[#7C8EA6]">
                      {stats.wins}W/{stats.losses}L
                    </span>
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#060A11] border border-[#162030]">
                  <div className="text-[9.5px] text-[#64748B]">OPEN POS</div>
                  <div className="text-[20px] font-extrabold text-[#A855F7]">
                    {state.positions.length}
                    <span className="ml-1 text-[10px] font-medium text-[#7C8EA6]">
                      /{risk.maxOpenPositions}
                    </span>
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#060A11] border border-[#162030]">
                  <div className="text-[9.5px] text-[#64748B]">REALIZED P&L</div>
                  <div
                    className={`text-[18px] font-extrabold ${
                      stats.realizedPnl >= 0 ? 'text-[#10B981]' : 'text-[#F43F5E]'
                    }`}
                  >
                    {formatUsd(stats.realizedPnl, true)}
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#060A11] border border-[#182232] space-y-2 font-mono text-[10.5px] tabular-nums">
                <div className="flex items-center justify-between text-[#64748B]">
                  <span>REGIME ({scanner.symbol})</span>
                  <span className="text-[#22D3EE] font-bold">{scanner.source}</span>
                </div>
                <div className="text-[13px] font-bold text-[#E6EDF5]">{scanner.regime}</div>
                <div className="flex items-center justify-between text-[#94A3B8]">
                  <span>RSI {scanner.rsi14}</span>
                  <span>ATR {scanner.atrPct}%</span>
                  <span>VOL {scanner.volumeRatio}x</span>
                </div>
                <div className="w-full h-1.5 bg-[#111A28] rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      scanner.recommendation === 'BUY'
                        ? 'bg-[#10B981]'
                        : scanner.recommendation === 'SELL'
                          ? 'bg-[#F43F5E]'
                          : 'bg-[#22D3EE]'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(12, scanner.confidence))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-[#64748B]">
                  <span>CONF {scanner.confidence}%</span>
                  <span>SPREAD {scanner.spreadBps} bps</span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6 bg-[#05080E]">
              <AiSwarmCanvas
                agents={state.agents}
                action={activeDecision.action}
                confidence={activeDecision.confidence}
                running={state.running}
                symbol={activeDecision.symbol}
                price={activeDecision.price}
                regime={scanner.regime}
                onScanNow={() => handleScanNow(state.selectedInstId)}
              />
            </div>

            <div className="lg:col-span-3 p-4 flex flex-col justify-between gap-4 border-t lg:border-t-0 lg:border-l border-[#182232]">
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[10px] font-mono text-[#64748B]">
                  <span>AI DIRECTION</span>
                  <span className="text-[#22D3EE]">{activeDecision.instId}</span>
                </div>

                <button
                  onClick={() => {
                    if (activeDecision.action === 'BUY') void handleManualTrade('LONG');
                    else if (activeDecision.action === 'SELL') void handleManualTrade('SHORT');
                    else void handleScanNow(state.selectedInstId);
                  }}
                  className={`w-full py-3 px-4 rounded-lg border flex items-center justify-between font-mono transition-colors cursor-pointer ${dirBtnClass}`}
                >
                  <span className="text-lg font-extrabold tracking-wider">{dirLabel}</span>
                  <span className="text-lg font-extrabold tabular-nums">
                    {activeDecision.confidence.toFixed(1)}%
                  </span>
                </button>

                <p className="text-[11px] font-mono text-[#94A3B8] leading-snug line-clamp-2">
                  {activeDecision.reason}
                </p>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    onClick={() => handleManualTrade('LONG')}
                    className="py-2 rounded-md border border-[#10B981]/50 bg-[#10B981]/15 hover:bg-[#10B981]/25 text-[#34D399] text-[11px] font-mono font-bold transition-colors cursor-pointer"
                  >
                    BUY {selectedTicker?.symbol}
                  </button>
                  <button
                    onClick={() => handleManualTrade('SHORT')}
                    className="py-2 rounded-md border border-[#F43F5E]/50 bg-[#F43F5E]/15 hover:bg-[#F43F5E]/25 text-[#FB7185] text-[11px] font-mono font-bold transition-colors cursor-pointer"
                  >
                    SHORT {selectedTicker?.symbol}
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#060A11] border border-[#182232] font-mono text-[11px] tabular-nums">
                <div className="flex items-center justify-between text-[10px] text-[#64748B] mb-1">
                  <span>POS · {selectedTicker?.symbol}</span>
                  <span className="text-[#22D3EE]">
                    {risk.leverage}x · {risk.riskPerTradePct}% RISK
                  </span>
                </div>
                {selectedPosition ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span
                        className={`font-bold ${
                          selectedPosition.side === 'LONG' ? 'text-[#10B981]' : 'text-[#F43F5E]'
                        }`}
                      >
                        {selectedPosition.side} ${selectedPosition.sizeUsd.toFixed(0)}
                      </span>
                      <span
                        className={`font-bold ${
                          selectedPosition.unrealizedPnl >= 0 ? 'text-[#10B981]' : 'text-[#F43F5E]'
                        }`}
                      >
                        {formatUsd(selectedPosition.unrealizedPnl, true)} (
                        {selectedPosition.unrealizedPnlPct >= 0 ? '+' : ''}
                        {selectedPosition.unrealizedPnlPct.toFixed(2)}%)
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[#7C8EA6]">
                      <span>IN {formatPrice(selectedPosition.entryPrice)}</span>
                      <span>TP {formatPrice(selectedPosition.takeProfitPrice)}</span>
                      <span>SL {formatPrice(selectedPosition.stopLossPrice)}</span>
                    </div>
                    <button
                      onClick={() => handleClosePosition(selectedPosition.id)}
                      className="w-full py-1.5 mt-1 rounded border border-[#F43F5E]/40 bg-[#F43F5E]/10 hover:bg-[#F43F5E]/20 text-[#FB7185] text-[10.5px] font-bold transition-colors cursor-pointer"
                    >
                      CLOSE POSITION
                    </button>
                  </div>
                ) : (
                  <div className="py-1.5 text-center">
                    <div className="text-[13px] font-bold text-[#E6EDF5]">FLAT</div>
                    <div className="text-[10px] text-[#64748B]">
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

        <section className="grid grid-cols-2 lg:grid-cols-12 gap-2.5 font-mono tabular-nums">
          <button
            type="button"
            onClick={() => setFormulaIdx((i) => (i + 1) % formulas.length)}
            className="col-span-2 lg:col-span-4 astra-card rounded-xl px-4 py-2.5 text-left hover:border-[#22D3EE]/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-[9.5px] text-[#64748B]">
              <span>{activeFormula.label}</span>
              <span className="text-[#22D3EE] font-bold">{activeFormula.val}</span>
            </div>
            <div className="mt-1 text-[13px] lg:text-[14px] font-bold text-[#E6EDF5] truncate">
              {activeFormula.eq}
            </div>
          </button>

          <div className="lg:col-span-2 astra-card rounded-xl px-3.5 py-2.5">
            <div className="text-[9.5px] text-[#64748B]">q · CONFIDENCE</div>
            <div className="mt-0.5 text-[16px] font-extrabold text-[#22D3EE]">{pProb.toFixed(2)}</div>
          </div>

          <div className="lg:col-span-2 astra-card rounded-xl px-3.5 py-2.5">
            <div className="text-[9.5px] text-[#64748B]">I · RSI (14)</div>
            <div className="mt-0.5 text-[16px] font-extrabold text-[#A855F7]">{scanner.rsi14.toFixed(1)}</div>
          </div>

          <div className="lg:col-span-2 astra-card rounded-xl px-3.5 py-2.5">
            <div className="text-[9.5px] text-[#64748B]">Λ · PROFIT FACTOR</div>
            <div className="mt-0.5 text-[16px] font-extrabold text-[#10B981]">{stats.profitFactor.toFixed(2)}</div>
          </div>

          <div className="lg:col-span-2 astra-card rounded-xl px-3.5 py-2.5">
            <div className="text-[9.5px] text-[#64748B]">δ · ATR VOLATILITY</div>
            <div className="mt-0.5 text-[16px] font-extrabold text-[#EC4899]">{scanner.atrPct.toFixed(2)}%</div>
          </div>
        </section>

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
                    ? 'bg-[#0F1826] border-[#22D3EE] text-[#E6EDF5]'
                    : 'bg-[#090E16] border-[#1A2536] text-[#7C8EA6] hover:border-[#334155] hover:text-[#E6EDF5]'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: t.color }}
                  aria-hidden="true"
                />
                <span className="font-bold text-[#E6EDF5]">{t.symbol}</span>
                <span>{formatPrice(t.price)}</span>
                <span className={up ? 'text-[#10B981] font-semibold' : 'text-[#F43F5E] font-semibold'}>
                  {up ? '+' : ''}
                  {t.changePct24h.toFixed(1)}%
                </span>
                {hasPos && <span className="text-[9px] font-bold text-[#22D3EE]">OPEN</span>}
              </button>
            );
          })}
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-12 gap-3 flex-1 items-stretch">
          <div className="lg:col-span-8 astra-card rounded-xl flex flex-col overflow-hidden min-h-[360px]">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#182232]">
              <div className="flex items-center gap-2 font-mono text-xs tabular-nums min-w-0">
                <select
                  aria-label="Select trading pair"
                  value={state.selectedInstId}
                  onChange={(e) => void handleSelectPair(e.target.value)}
                  className="bg-[#060A11] border border-[#1E2B3D] rounded-md px-2 py-1 font-bold text-[#E6EDF5] text-[12px] focus:outline-none focus:border-[#22D3EE] cursor-pointer"
                >
                  {state.tickers.map((t) => (
                    <option key={t.instId} value={t.instId}>
                      {t.instId}
                    </option>
                  ))}
                </select>
                <span className="text-[#64748B]">5m</span>
                <span className="font-bold text-[#22D3EE]">
                  ${formatPrice(selectedTicker?.price ?? 0)}
                </span>
                <span
                  className={
                    (selectedTicker?.changePct24h ?? 0) >= 0
                      ? 'text-[#10B981] font-bold'
                      : 'text-[#F43F5E] font-bold'
                  }
                >
                  {(selectedTicker?.changePct24h ?? 0) >= 0 ? '+' : ''}
                  {(selectedTicker?.changePct24h ?? 0).toFixed(2)}%
                </span>
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-[#060A11] border border-[#182232] rounded-lg">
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
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      lowerTab === t.id
                        ? 'bg-[#132033] text-[#22D3EE]'
                        : 'text-[#7C8EA6] hover:text-[#E6EDF5]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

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

              {lowerTab === 'equity' && <EquityChart points={state.equityCurve} stats={stats} />}

              {lowerTab === 'positions' && (
                <div className="flex-1 overflow-x-auto px-3 pb-3">
                  {state.positions.length === 0 ? (
                    <div className="h-[240px] flex flex-col items-center justify-center text-center gap-2 text-xs text-[#7C8EA6]">
                      <div className="font-semibold text-[#E6EDF5]">No active positions open</div>
                      <p className="max-w-xs">
                        Astra scans OKX pairs every {risk.scanIntervalSec}s and enters when consensus
                        meets your {risk.minConfidence}% confidence gate.
                      </p>
                      <button
                        onClick={() => handleManualTrade('LONG')}
                        className="mt-1 px-3 py-1.5 rounded-lg bg-[#10B981] text-[#04100C] text-xs font-bold cursor-pointer"
                      >
                        Open {selectedTicker?.symbol} Long
                      </button>
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
                      <thead>
                        <tr className="border-b border-[#1A2536] text-[#64748B]">
                          <th className="py-2 px-2.5 font-medium whitespace-nowrap">Pair</th>
                          <th className="py-2 px-2.5 font-medium whitespace-nowrap">Side</th>
                          <th className="py-2 px-2.5 font-medium text-right whitespace-nowrap">Size</th>
                          <th className="py-2 px-2.5 font-medium text-right whitespace-nowrap">Entry</th>
                          <th className="py-2 px-2.5 font-medium text-right whitespace-nowrap">Mark</th>
                          <th className="py-2 px-2.5 font-medium text-right whitespace-nowrap">SL / TP</th>
                          <th className="py-2 px-2.5 font-medium text-right whitespace-nowrap">Unreal. PnL</th>
                          <th className="py-2 px-2.5 font-medium text-right whitespace-nowrap">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {state.positions.map((p) => (
                          <tr
                            key={p.id}
                            className="border-b border-[#131C2B] hover:bg-[#0D1420] cursor-pointer"
                            onClick={() => {
                              void handleSelectPair(p.instId);
                              setLowerTab('candles');
                            }}
                          >
                            <td className="py-2.5 px-2.5 font-bold text-[#E6EDF5] whitespace-nowrap">
                              {p.instId}
                            </td>
                            <td
                              className={`py-2.5 px-2.5 font-bold whitespace-nowrap ${
                                p.side === 'LONG' ? 'text-[#10B981]' : 'text-[#F43F5E]'
                              }`}
                            >
                              {p.side} {p.leverage}x
                            </td>
                            <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                              ${p.sizeUsd.toFixed(0)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                              {formatPrice(p.entryPrice)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                              {formatPrice(p.markPrice)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right text-[#7C8EA6] whitespace-nowrap">
                              {formatPrice(p.stopLossPrice)} / {formatPrice(p.takeProfitPrice)}
                            </td>
                            <td
                              className={`py-2.5 px-2.5 text-right font-bold whitespace-nowrap ${
                                p.unrealizedPnl >= 0 ? 'text-[#10B981]' : 'text-[#F43F5E]'
                              }`}
                            >
                              {formatUsd(p.unrealizedPnl, true)} ({p.unrealizedPnlPct.toFixed(2)}%)
                            </td>
                            <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleClosePosition(p.id);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#1E2B3D] hover:bg-[#F43F5E]/15 hover:text-[#FB7185] text-[10.5px] font-semibold cursor-pointer"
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
                <div className="flex-1 flex flex-col px-3 pb-3">
                  <div className="flex items-center justify-between px-1 pb-2">
                    <span className="text-[11px] font-mono text-[#7C8EA6]">
                      {stats.wins} wins · {stats.losses} losses · Net {formatUsd(stats.realizedPnl, true)}
                    </span>
                    <button
                      onClick={handleExportCsv}
                      disabled={state.trades.length === 0}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#1E2B3D] hover:bg-[#131C2B] text-[11px] font-mono font-semibold text-[#E6EDF5] cursor-pointer disabled:opacity-40"
                    >
                      <Download size={12} />
                      CSV
                    </button>
                  </div>
                  <div className="overflow-x-auto max-h-[240px] overflow-y-auto">
                    {state.trades.length === 0 ? (
                      <div className="py-12 text-center text-xs text-[#64748B]">
                        Executed trades and Telegram delivery status will appear here.
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
                        <thead className="sticky top-0 bg-[#0A0F17]">
                          <tr className="border-b border-[#1A2536] text-[#64748B]">
                            <th className="py-2 px-2.5 font-medium whitespace-nowrap">Time</th>
                            <th className="py-2 px-2.5 font-medium whitespace-nowrap">Pair</th>
                            <th className="py-2 px-2.5 font-medium whitespace-nowrap">Side</th>
                            <th className="py-2 px-2.5 font-medium text-right whitespace-nowrap">Entry → Exit</th>
                            <th className="py-2 px-2.5 font-medium text-right whitespace-nowrap">PnL</th>
                            <th className="py-2 px-2.5 font-medium whitespace-nowrap">Exit</th>
                            <th className="py-2 px-2.5 font-medium whitespace-nowrap">Engine</th>
                            <th className="py-2 px-2.5 font-medium text-right whitespace-nowrap">TG</th>
                          </tr>
                        </thead>
                        <tbody>
                          {state.trades.map((tr) => (
                            <tr
                              key={tr.id}
                              onClick={() => {
                                void handleSelectPair(tr.instId);
                                setLowerTab('candles');
                              }}
                              className="border-b border-[#131C2B] hover:bg-[#0D1420] cursor-pointer"
                            >
                              <td className="py-2 px-2.5 text-[#64748B] whitespace-nowrap">
                                {formatClock(tr.closedAt)}
                              </td>
                              <td className="py-2 px-2.5 font-bold text-[#E6EDF5] whitespace-nowrap">
                                {tr.symbol}
                              </td>
                              <td
                                className={`py-2 px-2.5 font-bold whitespace-nowrap ${
                                  tr.side === 'LONG' ? 'text-[#10B981]' : 'text-[#F43F5E]'
                                }`}
                              >
                                {tr.side}
                              </td>
                              <td className="py-2 px-2.5 text-right text-[#7C8EA6] whitespace-nowrap">
                                {formatPrice(tr.entryPrice)} → {formatPrice(tr.exitPrice)}
                              </td>
                              <td
                                className={`py-2 px-2.5 text-right font-bold whitespace-nowrap ${
                                  tr.win ? 'text-[#10B981]' : 'text-[#F43F5E]'
                                }`}
                              >
                                {formatUsd(tr.pnlUsd, true)}
                              </td>
                              <td className="py-2 px-2.5 text-[#7C8EA6] whitespace-nowrap">
                                {tr.exitReason.replace('_', ' ')}
                              </td>
                              <td className="py-2 px-2.5 text-[#22D3EE] whitespace-nowrap">
                                {tr.source}
                              </td>
                              <td className="py-2 px-2.5 text-right whitespace-nowrap">
                                <span
                                  className={
                                    tr.telegramStatus === 'sent'
                                      ? 'text-[#10B981]'
                                      : tr.telegramStatus === 'failed'
                                        ? 'text-[#F43F5E]'
                                        : 'text-[#64748B]'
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

          <aside className="lg:col-span-4 astra-card rounded-xl flex flex-col overflow-hidden max-h-[410px]">
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[#182232]">
              <div className="font-mono text-[11px] font-semibold text-[#E6EDF5] tabular-nums">
                {stats.wins} win · {stats.losses} loss · feed
              </div>
              <div className="flex items-center gap-0.5 bg-[#060A11] border border-[#182232] p-0.5 rounded-md">
                {(['ALL', 'TRADES', 'AI', 'TG'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setFeedFilter(f)}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold cursor-pointer transition-colors ${
                      feedFilter === f ? 'bg-[#132033] text-[#22D3EE]' : 'text-[#64748B]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#131C2B]">
              {filteredFeed.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#64748B]">
                  Waiting for matching execution events.
                </div>
              ) : (
                filteredFeed.map((ev) => {
                  const tagColor =
                    ev.type === 'BUY'
                      ? 'text-[#10B981]'
                      : ev.type === 'SELL'
                        ? 'text-[#F43F5E]'
                        : ev.type === 'TG'
                          ? 'text-[#22D3EE]'
                          : ev.type === 'RISK'
                            ? 'text-[#F59E0B]'
                            : 'text-[#A855F7]';

                  return (
                    <div
                      key={ev.id}
                      onClick={() => {
                        if (ev.instId) void handleSelectPair(ev.instId);
                      }}
                      className={`px-3.5 py-2 flex items-start gap-2.5 text-[11px] hover:bg-[#0D1420] transition-colors animate-feed-in ${
                        ev.instId ? 'cursor-pointer' : ''
                      }`}
                    >
                      <span className="font-mono text-[10px] text-[#64748B] tabular-nums shrink-0 pt-0.5">
                        {formatClock(ev.time)}
                      </span>
                      <span className={`font-mono text-[10px] font-bold w-10 shrink-0 pt-0.5 ${tagColor}`}>
                        {ev.type}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#E6EDF5] truncate">{ev.title}</span>
                          {ev.pnlUsd !== undefined && (
                            <span
                              className={`font-mono text-[10.5px] font-bold tabular-nums shrink-0 ${
                                ev.pnlUsd >= 0 ? 'text-[#10B981]' : 'text-[#F43F5E]'
                              }`}
                            >
                              {formatUsd(ev.pnlUsd, true)}
                            </span>
                          )}
                        </div>
                        <p className="text-[10.5px] text-[#7C8EA6] truncate">{ev.detail}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </section>
      </main>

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
