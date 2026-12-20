import { useEffect, useState } from 'react';
import { Check, KeyRound, RotateCcw, Send, Shield, Trash2, X } from 'lucide-react';
import type { CredentialsStatus, MarketTicker, RiskConfig } from '../types';

interface SettingsDrawerProps {
  open: boolean;
  initialTab: 'risk' | 'okx' | 'telegram';
  risk: RiskConfig;
  credentials: CredentialsStatus;
  tickers: MarketTicker[];
  onClose: () => void;
  onSaveRisk: (patch: Partial<RiskConfig>) => Promise<void>;
  onResetAccount: (capital: number) => Promise<void>;
  onSaveOkx: (payload: { apiKey: string; secretKey: string; passphrase: string; simulated: boolean }) => Promise<void>;
  onClearOkx: () => Promise<void>;
  onTestOkx: () => Promise<{ ok: boolean; message: string; balanceUsd?: number }>;
  onSaveTelegram: (payload: { botToken: string; chatId: string }) => Promise<void>;
  onClearTelegram: () => Promise<void>;
  onTestTelegram: () => Promise<{ ok: boolean; message: string }>;
}

export function SettingsDrawer({
  open,
  initialTab,
  risk,
  credentials,
  tickers,
  onClose,
  onSaveRisk,
  onResetAccount,
  onSaveOkx,
  onClearOkx,
  onTestOkx,
  onSaveTelegram,
  onClearTelegram,
  onTestTelegram,
}: SettingsDrawerProps) {
  const [tab, setTab] = useState<'risk' | 'okx' | 'telegram'>(initialTab);
  const [draft, setDraft] = useState<RiskConfig>(risk);
  const [resetCapital, setResetCapital] = useState(String(risk.startingCapital));
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // OKX form state (never persisted in localStorage)
  const [okxKey, setOkxKey] = useState('');
  const [okxSecret, setOkxSecret] = useState('');
  const [okxPassphrase, setOkxPassphrase] = useState('');
  const [okxSimulated, setOkxSimulated] = useState(credentials.okxSimulated);

  // Telegram form state
  const [tgToken, setTgToken] = useState('');
  const [tgChatId, setTgChatId] = useState('');

  useEffect(() => {
    setTab(initialTab);
    setFeedback(null);
  }, [initialTab, open]);

  useEffect(() => {
    setDraft(risk);
  }, [risk]);

  if (!open) return null;

  const handleSaveRisk = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveRisk(draft);
      setFeedback({ ok: true, msg: 'Risk and execution settings updated.' });
    } catch {
      setFeedback({ ok: false, msg: 'Failed to update settings.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveOkx = async () => {
    if (!okxKey.trim() || !okxSecret.trim() || !okxPassphrase.trim()) {
      setFeedback({ ok: false, msg: 'Enter API Key, Secret Key, and Passphrase.' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveOkx({
        apiKey: okxKey,
        secretKey: okxSecret,
        passphrase: okxPassphrase,
        simulated: okxSimulated,
      });
      setOkxKey('');
      setOkxSecret('');
      setOkxPassphrase('');
      setFeedback({ ok: true, msg: 'OKX credentials stored securely in server memory.' });
    } catch {
      setFeedback({ ok: false, msg: 'Failed to save OKX credentials.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestOkx = async () => {
    setSaving(true);
    setFeedback(null);
    const res = await onTestOkx();
    setFeedback({
      ok: res.ok,
      msg: res.ok && res.balanceUsd !== undefined ? `${res.message} Balance: $${res.balanceUsd.toFixed(2)}` : res.message,
    });
    setSaving(false);
  };

  const handleSaveTelegram = async () => {
    if (!tgToken.trim() || !tgChatId.trim()) {
      setFeedback({ ok: false, msg: 'Enter both Bot Token and Chat ID.' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveTelegram({ botToken: tgToken, chatId: tgChatId });
      setTgToken('');
      setTgChatId('');
      setFeedback({ ok: true, msg: 'Telegram credentials stored in server memory.' });
    } catch {
      setFeedback({ ok: false, msg: 'Failed to configure Telegram alerts.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestTelegram = async () => {
    setSaving(true);
    setFeedback(null);
    const res = await onTestTelegram();
    setFeedback({ ok: res.ok, msg: res.message });
    setSaving(false);
  };

  const togglePair = (instId: string) => {
    setDraft((prev) => {
      const exists = prev.enabledPairs.includes(instId);
      const next = exists
        ? prev.enabledPairs.filter((id) => id !== instId)
        : [...prev.enabledPairs, instId];
      return { ...prev, enabledPairs: next.length > 0 ? next : [instId] };
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0C1210]/30 backdrop-blur-[2px]">
      <div className="w-full max-w-[460px] h-full bg-white border-l border-[#E2E8E4] flex flex-col shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E8E4]">
          <div>
            <h2 className="text-[15px] font-bold text-[#0C1210]">Desk Controls & Connections</h2>
            <p className="text-[11px] text-[#5F7069]">Credentials remain strictly in server memory</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-[#5F7069] hover:bg-[#F1F5F3] hover:text-[#0C1210] transition-colors cursor-pointer"
            aria-label="Close settings"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tab switcher */}
        <div className="flex items-center gap-1 px-5 py-2.5 bg-[#F6F8F7] border-b border-[#E2E8E4]">
          {(
            [
              { id: 'risk', label: 'Risk & Bot', icon: Shield },
              { id: 'okx', label: 'OKX API', icon: KeyRound },
              { id: 'telegram', label: 'Telegram', icon: Send },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setTab(item.id);
                  setFeedback(null);
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white text-[#0C1210] border border-[#DCE5E0] shadow-xs'
                    : 'text-[#5F7069] hover:text-[#0C1210]'
                }`}
              >
                <Icon size={13} />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`mx-5 mt-3 px-3 py-2 rounded-lg text-xs font-medium border ${
              feedback.ok
                ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                : 'bg-[#FFF1F2] text-[#9F1239] border-[#FECDD3]'
            }`}
          >
            {feedback.msg}
          </div>
        )}

        {/* Drawer Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {tab === 'risk' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Trades per Minute (N)</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={draft.tradesPerMinute}
                    onChange={(e) => setDraft({ ...draft, tradesPerMinute: Number(e.target.value) })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Scan Interval (sec)</span>
                  <input
                    type="number"
                    min={3}
                    max={60}
                    value={draft.scanIntervalSec}
                    onChange={(e) => setDraft({ ...draft, scanIntervalSec: Number(e.target.value) })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Risk / Trade (%)</span>
                  <input
                    type="number"
                    step="0.25"
                    min={0.25}
                    max={10}
                    value={draft.riskPerTradePct}
                    onChange={(e) => setDraft({ ...draft, riskPerTradePct: Number(e.target.value) })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Max Open Positions</span>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={draft.maxOpenPositions}
                    onChange={(e) => setDraft({ ...draft, maxOpenPositions: Number(e.target.value) })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Stop Loss (%)</span>
                  <input
                    type="number"
                    step="0.1"
                    min={0.25}
                    max={10}
                    value={draft.stopLossPct}
                    onChange={(e) => setDraft({ ...draft, stopLossPct: Number(e.target.value) })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Take Profit (%)</span>
                  <input
                    type="number"
                    step="0.1"
                    min={0.5}
                    max={25}
                    value={draft.takeProfitPct}
                    onChange={(e) => setDraft({ ...draft, takeProfitPct: Number(e.target.value) })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Max Drawdown Stop (%)</span>
                  <input
                    type="number"
                    step="0.5"
                    min={1}
                    max={40}
                    value={draft.maxDailyDrawdownPct}
                    onChange={(e) => setDraft({ ...draft, maxDailyDrawdownPct: Number(e.target.value) })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Min AI Confidence (%)</span>
                  <input
                    type="number"
                    min={45}
                    max={95}
                    value={draft.minConfidence}
                    onChange={(e) => setDraft({ ...draft, minConfidence: Number(e.target.value) })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Leverage (Paper / Sim)</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={draft.leverage}
                    onChange={(e) => setDraft({ ...draft, leverage: Number(e.target.value) })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Trailing Stop (%)</span>
                  <input
                    type="number"
                    step="0.05"
                    min={0.2}
                    max={5}
                    value={draft.trailingStopPct}
                    onChange={(e) => setDraft({ ...draft, trailingStopPct: Number(e.target.value) })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Decision Engine</span>
                  <select
                    value={draft.engineMode}
                    onChange={(e) => setDraft({ ...draft, engineMode: e.target.value as RiskConfig['engineMode'] })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-xs font-semibold bg-white focus:outline-none focus:border-[#0EA96B]"
                  >
                    <option value="hybrid-ai">Hybrid (Gemini AI + Quant)</option>
                    <option value="gemini-only">Gemini AI Only</option>
                    <option value="quant-fast">Quant Fast Engine</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Execution Venue</span>
                  <select
                    value={draft.executionMode}
                    onChange={(e) =>
                      setDraft({ ...draft, executionMode: e.target.value as RiskConfig['executionMode'] })
                    }
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-xs font-semibold bg-white focus:outline-none focus:border-[#0EA96B]"
                  >
                    <option value="paper">Paper (Live OKX Prices)</option>
                    <option value="okx-demo">OKX Demo API (Simulated)</option>
                    <option value="okx-live">OKX Live API (Real Funds)</option>
                  </select>
                </label>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-xs font-medium text-[#0C1210] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.trailingStopEnabled}
                    onChange={(e) => setDraft({ ...draft, trailingStopEnabled: e.target.checked })}
                    className="accent-[#0EA96B]"
                  />
                  Trailing Stop Guard
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-[#0C1210] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.allowShorts}
                    onChange={(e) => setDraft({ ...draft, allowShorts: e.target.checked })}
                    className="accent-[#0EA96B]"
                  />
                  Allow Short Entries
                </label>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-[#5F7069] mb-2">Active OKX Watchlist</div>
                <div className="flex flex-wrap gap-1.5">
                  {tickers.map((t) => {
                    const active = draft.enabledPairs.includes(t.instId);
                    return (
                      <button
                        key={t.instId}
                        type="button"
                        onClick={() => togglePair(t.instId)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#0C1210] text-white border-[#0C1210]'
                            : 'bg-white text-[#5F7069] border-[#DCE5E0] hover:border-[#0C1210]'
                        }`}
                      >
                        {t.symbol}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                onClick={handleSaveRisk}
                disabled={saving}
                className="w-full py-2.5 rounded-lg bg-[#0EA96B] hover:bg-[#098553] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Check size={15} />
                Apply Risk Settings
              </button>

              <div className="pt-4 border-t border-[#E2E8E4]">
                <div className="text-[11px] font-semibold text-[#5F7069] mb-2">Reset Paper Balance</div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={50}
                    max={1000000}
                    value={resetCapital}
                    onChange={(e) => setResetCapital(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0EA96B]"
                  />
                  <button
                    onClick={async () => {
                      await onResetAccount(Number(resetCapital) || 120);
                      setFeedback({ ok: true, msg: `Account reset to $${Number(resetCapital) || 120}.` });
                    }}
                    className="px-3.5 py-2 rounded-lg border border-[#DCE5E0] hover:bg-[#F1F5F3] text-xs font-semibold text-[#0C1210] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw size={13} />
                    Reset
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'okx' && (
            <>
              <div className="p-3.5 rounded-lg bg-[#F6F8F7] border border-[#E2E8E4] text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0C1210]">OKX API v5 Connection</span>
                  <span
                    className={`font-mono font-semibold ${
                      credentials.okxConfigured ? 'text-[#0EA96B]' : 'text-[#7A8A83]'
                    }`}
                  >
                    {credentials.okxConfigured ? `Connected (${credentials.okxKeyMasked})` : 'Not Connected'}
                  </span>
                </div>
                <p className="text-[#5F7069] leading-relaxed">
                  Requests are signed server-side using HMAC-SHA256. Keys are kept strictly in server
                  memory and are never returned to the browser or saved to localStorage.
                </p>
                {credentials.okxLastTest && (
                  <p
                    className={`font-mono text-[11px] pt-1 ${
                      credentials.okxLastTest.ok ? 'text-[#0EA96B]' : 'text-[#E11D48]'
                    }`}
                  >
                    Last check: {credentials.okxLastTest.message}
                  </p>
                )}
              </div>

              <div className="space-y-3">
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">OKX API Key</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="Enter API key"
                    value={okxKey}
                    onChange={(e) => setOkxKey(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">OKX Secret Key</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="Enter secret key"
                    value={okxSecret}
                    onChange={(e) => setOkxSecret(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">OKX Passphrase</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="Enter passphrase"
                    value={okxPassphrase}
                    onChange={(e) => setOkxPassphrase(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-[#0C1210] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={okxSimulated}
                    onChange={(e) => setOkxSimulated(e.target.checked)}
                    className="accent-[#0EA96B]"
                  />
                  Use OKX Demo Trading header (x-simulated-trading: 1)
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleSaveOkx}
                  disabled={saving}
                  className="flex-1 py-2.5 rounded-lg bg-[#0C1210] hover:bg-[#1E2925] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  Save to Server
                </button>
                <button
                  onClick={handleTestOkx}
                  disabled={saving || !credentials.okxConfigured}
                  className="px-4 py-2.5 rounded-lg border border-[#DCE5E0] hover:bg-[#F1F5F3] text-xs font-semibold text-[#0C1210] cursor-pointer disabled:opacity-50"
                >
                  Test Connection
                </button>
              </div>

              {credentials.okxConfigured && (
                <button
                  onClick={async () => {
                    await onClearOkx();
                    setFeedback({ ok: true, msg: 'OKX credentials cleared from server memory.' });
                  }}
                  className="w-full py-2 rounded-lg border border-[#FECDD3] text-[#E11D48] hover:bg-[#FFF1F2] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 size={13} />
                  Disconnect & Clear Keys
                </button>
              )}
            </>
          )}

          {tab === 'telegram' && (
            <>
              <div className="p-3.5 rounded-lg bg-[#F6F8F7] border border-[#E2E8E4] text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0C1210]">Telegram Instant Alerts</span>
                  <span
                    className={`font-mono font-semibold ${
                      credentials.telegramConfigured ? 'text-[#0EA96B]' : 'text-[#7A8A83]'
                    }`}
                  >
                    {credentials.telegramConfigured
                      ? `Linked (${credentials.telegramChatMasked})`
                      : 'Not Configured'}
                  </span>
                </div>
                <p className="text-[#5F7069] leading-relaxed">
                  Automatically sends formatted alerts with pair, entry/exit price, SL/TP, AI
                  thesis, realized PnL, win rate, and drawdown whenever trades execute.
                </p>
                {credentials.telegramLastStatus && (
                  <p
                    className={`font-mono text-[11px] pt-1 ${
                      credentials.telegramLastStatus.ok ? 'text-[#0EA96B]' : 'text-[#E11D48]'
                    }`}
                  >
                    Last alert: {credentials.telegramLastStatus.message}
                  </p>
                )}
              </div>

              <div className="space-y-3">
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Bot Token (@BotFather)</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="123456789:AAH..."
                    value={tgToken}
                    onChange={(e) => setTgToken(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#5F7069]">Chat ID</span>
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder="e.g. 987654321 or -100..."
                    value={tgChatId}
                    onChange={(e) => setTgChatId(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#DCE5E0] text-sm font-mono focus:outline-none focus:border-[#0EA96B]"
                  />
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleSaveTelegram}
                  disabled={saving}
                  className="flex-1 py-2.5 rounded-lg bg-[#0EA96B] hover:bg-[#098553] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  Save Telegram Alert
                </button>
                <button
                  onClick={handleTestTelegram}
                  disabled={saving || !credentials.telegramConfigured}
                  className="px-4 py-2.5 rounded-lg border border-[#DCE5E0] hover:bg-[#F1F5F3] text-xs font-semibold text-[#0C1210] cursor-pointer disabled:opacity-50"
                >
                  Send Test
                </button>
              </div>

              {credentials.telegramConfigured && (
                <button
                  onClick={async () => {
                    await onClearTelegram();
                    setFeedback({ ok: true, msg: 'Telegram credentials cleared.' });
                  }}
                  className="w-full py-2 rounded-lg border border-[#FECDD3] text-[#E11D48] hover:bg-[#FFF1F2] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 size={13} />
                  Clear Telegram Credentials
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
