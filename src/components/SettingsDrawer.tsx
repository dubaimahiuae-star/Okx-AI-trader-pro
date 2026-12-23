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

  const [okxKey, setOkxKey] = useState('');
  const [okxSecret, setOkxSecret] = useState('');
  const [okxPassphrase, setOkxPassphrase] = useState('');
  const [okxSimulated, setOkxSimulated] = useState(credentials.okxSimulated);

  const [tgToken, setTgToken] = useState('');
  const [tgChatId, setTgChatId] = useState('');

  useEffect(() => {
    setTab(initialTab);
    setFeedback(null);
  }, [initialTab, open]);

  useEffect(() => {
    if (open) {
      setDraft(risk);
    }
    // Sync only when opening so 2s SSE ticks don't overwrite user edits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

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

  const inputClass =
    'mt-1 w-full px-3 py-2 rounded-lg border border-[#1E2B3D] bg-[#060A11] text-[#E6EDF5] text-sm font-mono tabular-nums focus:outline-none focus:border-[#22D3EE]';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[3px]">
      <div className="w-full max-w-[460px] h-full bg-[#090E16] border-l border-[#1A2536] flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#1A2536]">
          <div>
            <h2 className="text-[15px] font-bold text-[#E6EDF5] font-mono">ASTRA CONTROLS & KEYS</h2>
            <p className="text-[11px] text-[#7C8EA6]">Credentials remain strictly in server memory</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-[#7C8EA6] hover:bg-[#131C2B] hover:text-[#E6EDF5] transition-colors cursor-pointer"
            aria-label="Close settings"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex items-center gap-1 px-5 py-2.5 bg-[#060A11] border-b border-[#1A2536]">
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
                    ? 'bg-[#111B2B] text-[#22D3EE] border border-[#22D3EE]/40'
                    : 'text-[#7C8EA6] hover:text-[#E6EDF5]'
                }`}
              >
                <Icon size={13} />
                {item.label}
              </button>
            );
          })}
        </div>

        {feedback && (
          <div
            className={`mx-5 mt-3 px-3 py-2 rounded-lg text-xs font-medium border ${
              feedback.ok
                ? 'bg-[#10B981]/15 text-[#34D399] border-[#10B981]/40'
                : 'bg-[#F43F5E]/15 text-[#FB7185] border-[#F43F5E]/40'
            }`}
          >
            {feedback.msg}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {tab === 'risk' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Trades per Minute (N)</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={draft.tradesPerMinute}
                    onChange={(e) => setDraft({ ...draft, tradesPerMinute: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Scan Interval (sec)</span>
                  <input
                    type="number"
                    min={3}
                    max={60}
                    value={draft.scanIntervalSec}
                    onChange={(e) => setDraft({ ...draft, scanIntervalSec: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Risk / Trade (%)</span>
                  <input
                    type="number"
                    step="0.25"
                    min={0.25}
                    max={10}
                    value={draft.riskPerTradePct}
                    onChange={(e) => setDraft({ ...draft, riskPerTradePct: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Max Open Positions</span>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={draft.maxOpenPositions}
                    onChange={(e) => setDraft({ ...draft, maxOpenPositions: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Stop Loss (%)</span>
                  <input
                    type="number"
                    step="0.1"
                    min={0.25}
                    max={10}
                    value={draft.stopLossPct}
                    onChange={(e) => setDraft({ ...draft, stopLossPct: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Take Profit (%)</span>
                  <input
                    type="number"
                    step="0.1"
                    min={0.5}
                    max={25}
                    value={draft.takeProfitPct}
                    onChange={(e) => setDraft({ ...draft, takeProfitPct: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Max Drawdown Stop (%)</span>
                  <input
                    type="number"
                    step="0.5"
                    min={1}
                    max={40}
                    value={draft.maxDailyDrawdownPct}
                    onChange={(e) => setDraft({ ...draft, maxDailyDrawdownPct: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Min AI Confidence (%)</span>
                  <input
                    type="number"
                    min={45}
                    max={95}
                    value={draft.minConfidence}
                    onChange={(e) => setDraft({ ...draft, minConfidence: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Leverage (Paper / Sim)</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={draft.leverage}
                    onChange={(e) => setDraft({ ...draft, leverage: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Trailing Stop (%)</span>
                  <input
                    type="number"
                    step="0.05"
                    min={0.2}
                    max={5}
                    value={draft.trailingStopPct}
                    onChange={(e) => setDraft({ ...draft, trailingStopPct: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Decision Engine</span>
                  <select
                    value={draft.engineMode}
                    onChange={(e) => setDraft({ ...draft, engineMode: e.target.value as RiskConfig['engineMode'] })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#1E2B3D] bg-[#060A11] text-[#E6EDF5] text-xs font-semibold focus:outline-none focus:border-[#22D3EE]"
                  >
                    <option value="hybrid-ai">Hybrid (Groq AI 5m + Quant)</option>
                    <option value="gemini-only">Groq AI Every Scan</option>
                    <option value="quant-fast">Quant Fast Engine</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Execution Venue</span>
                  <select
                    value={draft.executionMode}
                    onChange={(e) =>
                      setDraft({ ...draft, executionMode: e.target.value as RiskConfig['executionMode'] })
                    }
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#1E2B3D] bg-[#060A11] text-[#E6EDF5] text-xs font-semibold focus:outline-none focus:border-[#22D3EE]"
                  >
                    <option value="paper">Paper (Live OKX Prices)</option>
                    <option value="okx-demo">OKX Demo API (Simulated)</option>
                    <option value="okx-live">OKX Live API (Real Funds)</option>
                  </select>
                </label>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-xs font-medium text-[#E6EDF5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.trailingStopEnabled}
                    onChange={(e) => setDraft({ ...draft, trailingStopEnabled: e.target.checked })}
                    className="accent-[#22D3EE]"
                  />
                  Trailing Stop Guard
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-[#E6EDF5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.allowShorts}
                    onChange={(e) => setDraft({ ...draft, allowShorts: e.target.checked })}
                    className="accent-[#22D3EE]"
                  />
                  Allow Short Entries
                </label>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-[#7C8EA6] mb-2">
                  Active OKX Watchlist ({draft.enabledPairs.length} selected)
                </div>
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
                            ? 'bg-[#22D3EE]/15 text-[#22D3EE] border-[#22D3EE]/50'
                            : 'bg-[#060A11] text-[#64748B] border-[#1A2536] hover:border-[#334155]'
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
                className="w-full py-2.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04100C] text-sm font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Check size={15} />
                Apply Risk Settings
              </button>

              <div className="pt-4 border-t border-[#1A2536]">
                <div className="text-[11px] font-semibold text-[#7C8EA6] mb-2">Reset Paper Balance</div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={50}
                    max={1000000}
                    value={resetCapital}
                    onChange={(e) => setResetCapital(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-lg border border-[#1E2B3D] bg-[#060A11] text-[#E6EDF5] text-sm font-mono tabular-nums focus:outline-none focus:border-[#22D3EE]"
                  />
                  <button
                    onClick={async () => {
                      await onResetAccount(Number(resetCapital) || 120);
                      setFeedback({ ok: true, msg: `Account reset to $${Number(resetCapital) || 120}.` });
                    }}
                    className="px-3.5 py-2 rounded-lg border border-[#1E2B3D] bg-[#0E1520] hover:bg-[#162030] text-xs font-semibold text-[#E6EDF5] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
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
              <div className="p-3.5 rounded-lg bg-[#060A11] border border-[#1A2536] text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#E6EDF5]">OKX API v5 Connection</span>
                  <span
                    className={`font-mono font-semibold ${
                      credentials.okxConfigured ? 'text-[#10B981]' : 'text-[#64748B]'
                    }`}
                  >
                    {credentials.okxConfigured ? `Connected (${credentials.okxKeyMasked})` : 'Not Connected'}
                  </span>
                </div>
                <p className="text-[#7C8EA6] leading-relaxed">
                  Requests are signed server-side using HMAC-SHA256. Keys stay strictly in server memory.
                </p>
                {credentials.okxLastTest && (
                  <p
                    className={`font-mono text-[11px] pt-1 ${
                      credentials.okxLastTest.ok ? 'text-[#10B981]' : 'text-[#F43F5E]'
                    }`}
                  >
                    Last check: {credentials.okxLastTest.message}
                  </p>
                )}
              </div>

              <div className="space-y-3">
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">OKX API Key</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="Enter API key"
                    value={okxKey}
                    onChange={(e) => setOkxKey(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">OKX Secret Key</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="Enter secret key"
                    value={okxSecret}
                    onChange={(e) => setOkxSecret(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">OKX Passphrase</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="Enter passphrase"
                    value={okxPassphrase}
                    onChange={(e) => setOkxPassphrase(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-[#E6EDF5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={okxSimulated}
                    onChange={(e) => setOkxSimulated(e.target.checked)}
                    className="accent-[#22D3EE]"
                  />
                  Use OKX Demo Trading header (x-simulated-trading: 1)
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleSaveOkx}
                  disabled={saving}
                  className="flex-1 py-2.5 rounded-lg bg-[#22D3EE] hover:bg-[#06B6D4] text-[#05070B] text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
                >
                  Save to Server
                </button>
                <button
                  onClick={handleTestOkx}
                  disabled={saving || !credentials.okxConfigured}
                  className="px-4 py-2.5 rounded-lg border border-[#1E2B3D] bg-[#0E1520] hover:bg-[#162030] text-xs font-semibold text-[#E6EDF5] cursor-pointer disabled:opacity-50"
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
                  className="w-full py-2 rounded-lg border border-[#F43F5E]/40 text-[#FB7185] hover:bg-[#F43F5E]/15 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 size={13} />
                  Disconnect & Clear Keys
                </button>
              )}
            </>
          )}

          {tab === 'telegram' && (
            <>
              <div className="p-3.5 rounded-lg bg-[#060A11] border border-[#1A2536] text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#E6EDF5]">Telegram Instant Alerts</span>
                  <span
                    className={`font-mono font-semibold ${
                      credentials.telegramConfigured ? 'text-[#10B981]' : 'text-[#64748B]'
                    }`}
                  >
                    {credentials.telegramConfigured
                      ? `Linked (${credentials.telegramChatMasked})`
                      : 'Not Configured'}
                  </span>
                </div>
                <p className="text-[#7C8EA6] leading-relaxed">
                  Automatically sends trade open/close alerts with SL/TP, realized PnL, win rate, and drawdown.
                </p>
                {credentials.telegramLastStatus && (
                  <p
                    className={`font-mono text-[11px] pt-1 ${
                      credentials.telegramLastStatus.ok ? 'text-[#10B981]' : 'text-[#F43F5E]'
                    }`}
                  >
                    Last alert: {credentials.telegramLastStatus.message}
                  </p>
                )}
              </div>

              <div className="space-y-3">
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Bot Token (@BotFather)</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="123456789:AAH..."
                    value={tgToken}
                    onChange={(e) => setTgToken(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-[#7C8EA6]">Chat ID</span>
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder="e.g. 987654321 or -100..."
                    value={tgChatId}
                    onChange={(e) => setTgChatId(e.target.value)}
                    className={inputClass}
                  />
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleSaveTelegram}
                  disabled={saving}
                  className="flex-1 py-2.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04100C] text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
                >
                  Save Telegram Alert
                </button>
                <button
                  onClick={handleTestTelegram}
                  disabled={saving || !credentials.telegramConfigured}
                  className="px-4 py-2.5 rounded-lg border border-[#1E2B3D] bg-[#0E1520] hover:bg-[#162030] text-xs font-semibold text-[#E6EDF5] cursor-pointer disabled:opacity-50"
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
                  className="w-full py-2 rounded-lg border border-[#F43F5E]/40 text-[#FB7185] hover:bg-[#F43F5E]/15 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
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
