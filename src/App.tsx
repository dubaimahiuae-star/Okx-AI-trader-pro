import React, { useEffect, useRef, useState } from "react";

const CONN_STORAGE = "astra_railway_conn_v1";

type TradeMode = "paper" | "demo" | "live";
type Side = "long" | "short";

interface MarketSnapshot {
  candleTs: number;
  close: number;
  atr: number;
  atrPct: number;
  rsi: number;
  adx15: number;
  pdi: number;
  mdi: number;
  macdHist: number;
  ema9: number;
  ema21: number;
  ema55: number;
  volRatio: number;
  lastPx: number;
  spreadBps: number;
  trendBias: string;
  trendStrengthPct: number;
  signalSide: Side | null;
  score: number;
}

interface PositionTrack {
  instId: string;
  side: Side;
  sz: number;
  szStr: string;
  ctVal: number;
  marginUsed: number;
  entryPx: number;
  riskDist: number;
  slPx: number;
  beLocked: boolean;
  stepLevel?: number;
}

interface TradeHistoryItem {
  id: string;
  instId: string;
  side: Side;
  szStr: string;
  entryPx: number;
  exitPx: number;
  pnl: number;
  roePct: number;
  reason: string;
  closedAt: number;
}

interface ServerState {
  settings: {
    mode: TradeMode;
    hasOkxKey: boolean;
    hasGroqKey: boolean;
    groqModel: string;
    useAi: boolean;
    tgEnabled: boolean;
    hasTg: boolean;
    symbols: string[];
    timeframe: string;
    trendTimeframe: string;
    leverage: number;
    minAdx: number;
    maxPositions: number;
    allocPct: number;
    minSlPct: number;
    maxSlPct: number;
    dailyMaxLossPct: number;
  };
  paused: boolean;
  dailyHalted?: boolean;
  dailyPnl?: number;
  uptimeSec: number;
  scans: number;
  wins: number;
  losses: number;
  realizedPnl: number;
  unrealizedPnl?: number;
  totalEquity?: number;
  availBalance?: number;
  totalPnl?: number;
  totalPnlPct?: number;
  maxDdPct: number;
  marketData: Record<string, MarketSnapshot>;
  topSignals?: Array<{ sym: string; side: Side; score: number; adx: number; rsi: number }>;
  positions: Record<string, PositionTrack>;
  tradeHistory?: TradeHistoryItem[];
  logs: string[];
}

interface SwarmNode {
  id: string;
  val: string;
  state: number;
  x: number;
  y: number;
}

const n = (v: unknown, d = 2): string => {
  const num = Number(v);
  return Number.isFinite(num) ? num.toFixed(d) : (0).toFixed(d);
};

const APP_CSS = `
:root{--bg:#05080f;--card:#0b111e;--card2:#0f1729;--border:#1a2742;--cyan:#19e3f5;--teal:#10b981;--red:#f43f5e;--amber:#f59e0b;--purple:#a855f7;--text:#e2e8f0;--muted:#64748b}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;padding:env(safe-area-inset-top) 10px calc(18px + env(safe-area-inset-bottom)) 10px;background:radial-gradient(circle at top center,#0c172b 0%,var(--bg) 55%);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,monospace;font-size:13px;overflow-x:hidden}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.card{background:linear-gradient(180deg,rgba(16,25,44,.92) 0%,rgba(9,14,26,.96) 100%);border:1px solid var(--border);border-radius:14px;padding:12px;margin-bottom:10px;box-shadow:0 8px 24px rgba(0,0,0,.35)}
.topbar{padding:8px 2px 6px}
.brand{display:flex;align-items:center;gap:7px;font-weight:800;font-size:17px}
.logo-ring{width:28px;height:28px;border-radius:50%;border:2px solid var(--cyan);display:grid;place-items:center;box-shadow:0 0 12px rgba(25,227,245,.35);color:var(--cyan);font-size:11px}
.astra-txt{color:var(--cyan)}
.badge{background:rgba(25,227,245,.12);border:1px solid rgba(25,227,245,.35);color:var(--cyan);padding:3px 7px;border-radius:8px;font-size:10.5px;font-weight:700;white-space:nowrap}
.substatus{font-size:11px;color:var(--muted);display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:4px 0 10px}
.dot-live{width:7px;height:7px;border-radius:50%;background:var(--teal);display:inline-block;box-shadow:0 0 8px var(--teal)}
.dot-paused{background:var(--amber);box-shadow:0 0 8px var(--amber)}
.pill-live{color:var(--red);font-weight:700}.pill-paper{color:var(--cyan);font-weight:700}.pill-on{color:var(--teal);font-weight:700}.pill-off{color:var(--muted)}
.equity-val{font-size:28px;font-weight:800;letter-spacing:-.5px}
.controls{display:flex;gap:5px;flex-wrap:nowrap;justify-content:flex-end;flex-shrink:0}
.btn{border:1px solid var(--border);background:var(--card2);color:var(--text);border-radius:10px;padding:8px 10px;font-weight:700;font-size:12px;cursor:pointer}
.btn-sm{padding:7px 9px;font-size:12px;min-width:34px}
.btn-cyan{border-color:rgba(25,227,245,.45);color:var(--cyan);background:rgba(25,227,245,.1)}
.btn-buy{border-color:rgba(16,185,129,.5);color:#34d399;background:rgba(16,185,129,.14);flex:1;padding:12px;font-size:13px}
.btn-sell{border-color:rgba(244,63,94,.5);color:#fb7185;background:rgba(244,63,94,.14);flex:1;padding:12px;font-size:13px}
.btn-danger{border-color:rgba(244,63,94,.45);color:#fb7185;background:rgba(244,63,94,.1);padding:5px 9px;font-size:11px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}
.stat-box{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:10px 12px}
.stat-lbl{font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.7px}
.stat-num{font-size:20px;font-weight:800;margin-top:4px}
.coin-strip{display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;margin-bottom:8px;scrollbar-width:none}
.coin-strip::-webkit-scrollbar{display:none}
.coin-pill{flex:0 0 auto;min-width:78px;background:var(--card);border:1px solid var(--border);border-radius:10px;padding:7px 9px;text-align:center;cursor:pointer}
.coin-pill.active{border-color:var(--cyan);background:rgba(25,227,245,.1)}
.coin-sym{font-weight:800;font-size:11.5px}.coin-px{font-size:10.5px;color:var(--muted);margin-top:2px}
.progress-wrap{width:100%;height:6px;background:#162238;border-radius:99px;overflow:hidden;margin:8px 0}
.progress-fill{height:100%;background:linear-gradient(90deg,var(--cyan),var(--teal));transition:width .35s ease}
canvas#swarmCanvas{width:100%;height:250px;display:block;border-radius:12px}
.pos-card{background:rgba(15,23,42,.85);border:1px solid var(--border);border-radius:11px;padding:10px;margin-top:8px}
.tag-long{color:var(--teal);font-weight:800}.tag-short{color:var(--red);font-weight:800}
.hist-list{max-height:210px;overflow-y:auto;margin-top:6px}
.log-box{max-height:170px;overflow-y:auto;font-size:11px;line-height:1.45;background:#04070d;border:1px solid var(--border);border-radius:10px;padding:8px;color:#94a3b8;white-space:pre-wrap}
.modal-bg{position:fixed;inset:0;background:rgba(2,6,14,.82);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:14px;z-index:50}
.modal{width:100%;max-width:440px;max-height:88vh;overflow-y:auto;background:#0b1220;border:1px solid #233554;border-radius:16px;padding:16px}
.modal h3{margin:0 0 12px;font-size:16px;color:var(--cyan)}
.field{margin-bottom:10px}
.field label{display:block;font-size:11px;color:var(--muted);margin-bottom:4px}
.field input,.field select{width:100%;padding:9px 10px;border-radius:9px;background:#060b14;border:1px solid #223250;color:var(--text);font-size:13px}
.pos-green{color:var(--teal)}.neg-red{color:var(--red)}
`;

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: string | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(err: Error) {
    return { error: err?.message || String(err) };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 20, background: "#05080f", color: "#e2e8f0", minHeight: "100vh", fontFamily: "monospace" }}>
          <h3 style={{ color: "#f43f5e" }}>UI Recovery Mode</h3>
          <p style={{ fontSize: 12, color: "#94a3b8" }}>{this.state.error}</p>
          <button
            style={{ padding: "10px 14px", background: "#0f1729", color: "#19e3f5", border: "1px solid #19e3f5", borderRadius: 8 }}
            onClick={() => { localStorage.removeItem(CONN_STORAGE); window.location.reload(); }}
          >
            Reset & Reload App
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function AstraDashboard() {
  const [serverUrl, setServerUrl] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CONN_STORAGE) || "{}");
      return saved.serverUrl || (window.location.hostname.includes("railway.app") ? window.location.origin : "");
    } catch { return ""; }
  });
  const [serverPin, setServerPin] = useState<string>(() => {
    try { return JSON.parse(localStorage.getItem(CONN_STORAGE) || "{}").serverPin || ""; } catch { return ""; }
  });

  const [srv, setSrv] = useState<ServerState | null>(null);
  const [connStatus, setConnStatus] = useState<"connected" | "offline" | "unset">("unset");
  const [connError, setConnError] = useState<string>("");
  const [selectedSymbol, setSelectedSymbol] = useState<string>("BTC-USDT-SWAP");
  const [nodeInspect, setNodeInspect] = useState("TAP NODE TO INSPECT • 30-COIN PRO");
  const [aiAdvice, setAiAdvice] = useState("Tap SCAN to query Groq AI on Railway.");
  const [openModal, setOpenModal] = useState<null | "keys" | "tg" | "settings">(null);

  const [fUrl, setFUrl] = useState(serverUrl);
  const [fPin, setFPin] = useState(serverPin);
  const [fMode, setFMode] = useState<TradeMode>("paper");
  const [fOkxKey, setFOkxKey] = useState("");
  const [fOkxSec, setFOkxSec] = useState("");
  const [fOkxPass, setFOkxPass] = useState("");
  const [fGroqKey, setFGroqKey] = useState("");
  const [fGroqModel, setFGroqModel] = useState("openai/gpt-oss-20b");
  const [fUseAi, setFUseAi] = useState(true);

  const [fTgOn, setFTgOn] = useState(false);
  const [fTgToken, setFTgToken] = useState("");
  const [fTgChat, setFTgChat] = useState("");

  const [fLev, setFLev] = useState(5);
  const [fAlloc, setFAlloc] = useState(90);
  const [fMaxPos, setFMaxPos] = useState(1);
  const [fMinAdx, setFMinAdx] = useState(18);
  const [fMaxSl, setFMaxSl] = useState(1.5);
  const [fDailyLoss, setFDailyLoss] = useState(12.0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const nodesRef = useRef<SwarmNode[]>([]);
  const srvRef = useRef<ServerState | null>(null);
  const selSymRef = useRef<string>(selectedSymbol);

  srvRef.current = srv;
  selSymRef.current = selectedSymbol;

  function cleanUrl(u: string) { return u.trim().replace(/\/+$/, ""); }

  async function apiCall(path: string, method: "GET" | "POST" = "GET", body?: Record<string, any>) {
    const base = cleanUrl(serverUrl);
    if (!base) { setConnStatus("unset"); return null; }
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (serverPin) headers["x-astra-pin"] = serverPin;

    const res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.state) {
      setSrv(data.state);
      const syms = data.state?.settings?.symbols;
      if (Array.isArray(syms) && syms.length && !syms.includes(selSymRef.current)) {
        setSelectedSymbol(syms[0]);
      }
    }
    setConnStatus("connected");
    setConnError("");
    return data;
  }

  async function fetchLiveState() {
    if (!cleanUrl(serverUrl)) { setConnStatus("unset"); return; }
    try { await apiCall("/api/state", "GET"); }
    catch (e: any) { setConnStatus("offline"); setConnError(e?.message || "Unable to reach Railway"); }
  }

  useEffect(() => {
    fetchLiveState();
    const t = setInterval(fetchLiveState, 3000);
    return () => clearInterval(t);
  }, [serverUrl, serverPin]);

  function buildNodes(st: ServerState | null, sym: string) {
    if (!st || !st.marketData) return [];
    const m = st.marketData[sym];
    const pos = st.positions?.[sym];
    if (!m) return [];
    return [
      { id: "ADX", val: n(m.adx15, 1), state: (m.adx15 || 0) >= (st.settings?.minAdx || 18) ? 1 : -1 },
      { id: "15M", val: m.trendBias || "CHOP", state: m.trendBias === "BULL" ? 1 : m.trendBias === "BEAR" ? -1 : 0 },
      { id: "DI", val: `${n(m.pdi, 0)}/${n(m.mdi, 0)}`, state: (m.pdi || 0) > (m.mdi || 0) ? 1 : -1 },
      { id: "MACD", val: (m.macdHist || 0) >= 0 ? "BULL" : "BEAR", state: (m.macdHist || 0) > 0 ? 1 : -1 },
      { id: "RSI", val: n(m.rsi, 1), state: (m.rsi || 50) < 38 ? 1 : (m.rsi || 50) > 64 ? -1 : 0 },
      { id: "EMA", val: (m.ema9 || 0) > (m.ema21 || 0) ? "9>21" : "9<21", state: (m.ema9 || 0) > (m.ema21 || 0) ? 1 : -1 },
      { id: "ATR", val: `${n(m.atrPct, 2)}%`, state: 0 },
      { id: "VOL", val: `${n(m.volRatio, 2)}x`, state: (m.volRatio || 0) >= 1.0 ? 1 : 0 },
      { id: "SPR", val: `${n(m.spreadBps, 1)}bps`, state: (m.spreadBps || 0) <= 8 ? 1 : -1 },
      { id: "SCR", val: `${m.score || 0}/100`, state: (m.score || 0) >= 60 ? 1 : 0 },
      { id: "LEV", val: `${st.settings?.leverage || 5}x`, state: 0 },
      { id: "MGN", val: `${st.settings?.allocPct || 90}%`, state: 1 },
      { id: "SL", val: pos ? n(pos.slPx, 4) : "1R", state: pos ? 1 : 0 },
      { id: "STEP", val: pos ? `S${pos.stepLevel || 0}` : "2-STEP", state: (pos?.stepLevel || 0) > 0 ? 1 : 0 },
      { id: "GROQ", val: st.settings?.useAi ? "ON" : "OFF", state: st.settings?.useAi ? 1 : 0 },
      { id: "POS", val: `${Object.keys(st.positions || {}).length}/${st.settings?.maxPositions || 1}`, state: Object.keys(st.positions || {}).length ? 1 : 0 },
    ];
  }

  useEffect(() => {
    let rafId = 0;
    const draw = (t: number) => {
      const canvas = canvasRef.current;
      const st = srvRef.current;
      const sym = selSymRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const w = canvas.width, h = canvas.height, cx = w / 2, cy = h / 2;
          ctx.clearRect(0, 0, w, h);

          const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, 130);
          grad.addColorStop(0, "rgba(168,85,247,0.22)");
          grad.addColorStop(0.55, "rgba(25,227,245,0.08)");
          grad.addColorStop(1, "rgba(5,8,15,0)");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);

          [44, 76, 106].forEach((r, idx) => {
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.strokeStyle = idx === 1 ? "rgba(168,85,247,0.32)" : "rgba(25,227,245,0.18)";
            ctx.lineWidth = 1.1;
            ctx.stroke();
          });

          const rawNodes = buildNodes(st, sym);
          nodesRef.current = [];
          const m = st?.marketData?.[sym];

          rawNodes.forEach((node, idx) => {
            const ring = idx % 2 === 0 ? 76 : 106;
            const angle = (idx / rawNodes.length) * Math.PI * 2 + t * 0.00025;
            const x = cx + Math.cos(angle) * ring;
            const y = cy + Math.sin(angle) * ring;
            const col = node.state > 0 ? "#10b981" : node.state < 0 ? "#f43f5e" : "#64748b";

            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(x, y);
            ctx.strokeStyle = node.state !== 0 ? col + "55" : "rgba(100,116,139,0.20)";
            ctx.lineWidth = 1;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(x, y, 12, 0, Math.PI * 2);
            ctx.fillStyle = "#070e1c";
            ctx.fill();
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.8;
            ctx.stroke();

            ctx.fillStyle = "#e2e8f0";
            ctx.font = "bold 7.5px monospace";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(node.id, x, y);
            nodesRef.current.push({ ...node, x, y });
          });

          ctx.beginPath();
          ctx.arc(cx, cy, 33, 0, Math.PI * 2);
          ctx.fillStyle = "#040812";
          ctx.fill();
          ctx.strokeStyle = m ? (m.trendBias === "BULL" ? "#10b981" : m.trendBias === "BEAR" ? "#f43f5e" : "#f59e0b") : "#19e3f5";
          ctx.lineWidth = 2.2;
          ctx.stroke();

          ctx.fillStyle = "#e2e8f0";
          ctx.font = "bold 10.5px monospace";
          ctx.textAlign = "center";
          ctx.fillText(m ? m.trendBias : "QUANT", cx, cy - 6);
          ctx.fillStyle = "#19e3f5";
          ctx.font = "bold 10px monospace";
          ctx.fillText(m ? `ADX ${n(m.adx15, 0)}` : "--", cx, cy + 10);
        }
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const st = srv;
  const s = st?.settings;
  const isPaper = (s?.mode || "paper") === "paper";
  const eq = Number(st?.totalEquity ?? 1000);
  const avail = Number(st?.availBalance ?? eq);
  const totalPnl = Number(st?.totalPnl ?? st?.realizedPnl ?? 0);
  const totalPnlPct = Number(st?.totalPnlPct ?? 0);
  const totalTrades = Number(st?.wins || 0) + Number(st?.losses || 0);
  const winRate = totalTrades ? Math.round((Number(st?.wins || 0) / totalTrades) * 100) : 0;
  const up = Number(st?.uptimeSec || 0);
  const hh = String(Math.floor(up / 3600)).padStart(2, "0");
  const mm = String(Math.floor((up % 3600) / 60)).padStart(2, "0");
  const ss = String(up % 60).padStart(2, "0");

  const shortSym = selectedSymbol.replace("-SWAP", "");
  const shortBase = shortSym.split("-")[0];
  const m = st?.marketData?.[selectedSymbol];
  const nodes = buildNodes(st, selectedSymbol);
  const bulls = nodes.filter((nd) => nd.state > 0).length;
  const bears = nodes.filter((nd) => nd.state < 0).length;
  const neut = Math.max(0, 16 - bulls - bears);

  const rawSyms = Array.isArray(s?.symbols) && s.symbols.length ? s.symbols : ["BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP"];
  const orderedSyms = [...rawSyms].sort((a, b) => (st?.positions?.[b] ? 1 : 0) - (st?.positions?.[a] ? 1 : 0));
  const posList = Object.values(st?.positions || {});
  const histList = Array.isArray(st?.tradeHistory) ? st!.tradeHistory! : [];
  const topPicks = Array.isArray(st?.topSignals) ? st!.topSignals! : [];

  return (
    <>
      <style>{APP_CSS}</style>

      <div className="topbar row">
        <div className="brand">
          <div className="logo-ring">||</div>
          <div>OKX <span className="astra-txt">Astra</span></div>
          <span className="badge mono">{shortSym}</span>
        </div>
        <span className="badge mono">{rawSyms.length} COINS • {s?.allocPct || 90}% @ {s?.leverage || 5}x</span>
      </div>

      <div className="substatus mono">
        <span className={`dot-live ${connStatus !== "connected" || st?.paused || st?.dailyHalted ? "dot-paused" : ""}`} />
        <span>RUN {hh}:{mm}:{ss}</span> •
        <span className={isPaper ? "pill-paper" : "pill-live"}>{(s?.mode || "PAPER").toUpperCase()}</span> •
        <span className={connStatus === "connected" ? "pill-on" : "neg-red"}>
          {connStatus === "connected" ? "RAILWAY 24/7" : connStatus === "unset" ? "SET URL" : "OFFLINE"}
        </span> •
        <span className={s?.useAi ? "pill-on" : "pill-off"}>{s?.useAi ? "GROQ AI" : "AI OFF"}</span> •
        <span className={s?.tgEnabled ? "pill-on" : "pill-off"}>{s?.tgEnabled ? "TG ON" : "TG OFF"}</span>
      </div>

      {connStatus !== "connected" && (
        <div className="card" style={{ borderColor: "#f59e0b" }}>
          <div className="row">
            <div className="mono" style={{ fontSize: 12, color: "#fbbf24" }}>
              {connStatus === "unset" ? "Tap 🔑 to enter your full Railway URL." : `Railway unreachable: ${connError}`}
            </div>
            <button className="btn btn-cyan" onClick={() => { setFUrl(serverUrl); setFPin(serverPin); setOpenModal("keys"); }}>Connect</button>
          </div>
        </div>
      )}

      {st?.dailyHalted && (
        <div className="card" style={{ borderColor: "#f43f5e" }}>
          <div className="row">
            <div className="mono" style={{ fontSize: 12, color: "#fb7185" }}>
              Daily Loss Limit (-{n(s?.dailyMaxLossPct, 1)}%) reached. Entries paused until tomorrow UTC.
            </div>
            <button className="btn btn-danger" onClick={() => apiCall("/api/pause", "POST", { paused: false })}>Override</button>
          </div>
        </div>
      )}

      <div className="card">
        <div className="row" style={{ alignItems: "flex-start" }}>
          <div>
            <div className="equity-val mono">${n(eq, 2)}</div>
            <div className="mono" style={{ fontSize: 11, marginTop: 3 }}>
              <span className={totalPnl >= 0 ? "pos-green" : "neg-red"}>
                {totalPnl >= 0 ? "+" : ""}${n(totalPnl, 2)} ({totalPnlPct >= 0 ? "+" : ""}{n(totalPnlPct, 2)}%)
              </span>
              <span style={{ color: "var(--muted)", marginLeft: 8 }}>WIN <b style={{ color: "var(--text)" }}>{winRate}%</b></span>
              <span style={{ color: "var(--muted)", marginLeft: 8 }}>DD <b className="neg-red">{n(st?.maxDdPct, 2)}%</b></span>
            </div>
          </div>
          <div className="controls">
            <button className="btn btn-sm" onClick={() => apiCall("/api/pause", "POST", { paused: !st?.paused })}>{st?.paused ? "▶" : "||"}</button>
            <button className="btn btn-sm" onClick={() => { setFUrl(serverUrl); setFPin(serverPin); if (s) { setFMode(s.mode); setFGroqModel(s.groqModel); setFUseAi(s.useAi); } setOpenModal("keys"); }}>🔑</button>
            <button className="btn btn-sm" onClick={() => { if (s) setFTgOn(s.tgEnabled); setOpenModal("tg"); }}>✈️</button>
            <button className="btn btn-sm" onClick={() => { if (s) { setFLev(s.leverage); setFAlloc(s.allocPct); setFMaxPos(s.maxPositions); setFMinAdx(s.minAdx); setFMaxSl(s.maxSlPct); setFDailyLoss(s.dailyMaxLossPct); } setOpenModal("settings"); }}>⚙️</button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ fontSize: 11 }}>
          <span className="mono" style={{ color: "var(--cyan)", fontWeight: 700 }}>
            PRO QUANT • {s?.allocPct || 90}% MARGIN @ {s?.leverage || 5}x
          </span>
          <span className="mono" style={{ color: "var(--teal)", fontWeight: 700 }}>${n(avail, 2)} AVAIL</span>
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <div className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
            Unrealized: <b className={Number(st?.unrealizedPnl || 0) >= 0 ? "pos-green" : "neg-red"}>{Number(st?.unrealizedPnl || 0) >= 0 ? "+" : ""}${n(st?.unrealizedPnl, 2)}</b>
            {" • "}Today: <b className={Number(st?.dailyPnl || 0) >= 0 ? "pos-green" : "neg-red"}>{Number(st?.dailyPnl || 0) >= 0 ? "+" : ""}${n(st?.dailyPnl, 2)}</b>
          </div>
          <button
            className="btn btn-cyan"
            onClick={async () => {
              setAiAdvice(`Querying Groq AI for ${shortBase}...`);
              try {
                const res = await apiCall("/api/scan", "POST", { symbol: selectedSymbol });
                if (res?.ai) setAiAdvice(`Groq (${res.ai.confidence}%): ${res.ai.reason}`);
              } catch (e: any) { setAiAdvice(`Scan failed: ${e?.message}`); }
            }}
          >
            ↻ SCAN
          </button>
        </div>
      </div>

      <div className="grid2">
        <div className="stat-box"><div className="stat-lbl">Scans (24/7)</div><div className="stat-num mono">{Number(st?.scans || 0).toLocaleString()}</div></div>
        <div className="stat-box">
          <div className="stat-lbl">Trades</div>
          <div className="stat-num mono"><span className="pos-green">{totalTrades}</span> <span style={{ fontSize: 12, color: "var(--muted)" }}>{st?.wins || 0}W/{st?.losses || 0}L</span></div>
        </div>
        <div className="stat-box">
          <div className="stat-lbl">Open Pos</div>
          <div className="stat-num mono"><span style={{ color: "var(--purple)" }}>{posList.length}</span><span style={{ color: "var(--muted)", fontSize: 14 }}> / {s?.maxPositions || 1}</span></div>
        </div>
        <div className="stat-box">
          <div className="stat-lbl">Realized P&L</div>
          <div className={`stat-num mono ${Number(st?.realizedPnl || 0) >= 0 ? "pos-green" : "neg-red"}`}>
            {Number(st?.realizedPnl || 0) >= 0 ? "+" : ""}${n(st?.realizedPnl, 2)}
          </div>
        </div>
      </div>

      <div className="coin-strip">
        {orderedSyms.map((sym) => {
          const md = st?.marketData?.[sym];
          const active = sym === selectedSymbol ? "active" : "";
          const base = sym.split("-")[0];
          const hasPos = Boolean(st?.positions?.[sym]);
          return (
            <div key={sym} className={`coin-pill ${active}`} onClick={() => setSelectedSymbol(sym)}>
              <div className="coin-sym">{base} {hasPos ? "•" : md?.signalSide ? "⚡" : ""}</div>
              <div className="coin-px mono">{md ? n(md.lastPx, md.lastPx < 0.01 ? 6 : 4) : "..."}</div>
            </div>
          );
        })}
      </div>

      <div className="card">
        <div className="row">
          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>QUANT REGIME ({shortBase} • 15m/5m)</span>
          <span className="mono" style={{ fontSize: 11, color: "var(--cyan)" }}>ADX {m ? n(m.adx15, 1) : "--"} (Min {s?.minAdx || 18})</span>
        </div>
        <div className="row" style={{ marginTop: 4 }}>
          <div style={{ fontSize: 17, fontWeight: 800 }}>
            {m ? (m.trendBias === "BULL" ? "15m Uptrend" : m.trendBias === "BEAR" ? "15m Downtrend" : "Consolidating (Skip)") : "Scanning 30 coins..."}
          </div>
          <div className="mono" style={{ fontSize: 12, color: "var(--cyan)" }}>
            {m?.signalSide ? `${m.signalSide.toUpperCase()} (${m.score})` : "WAIT SETUP"}
          </div>
        </div>
        <div className="row mono" style={{ fontSize: 11, color: "#cbd5e1", marginTop: 6 }}>
          <span>RSI <b>{m ? n(m.rsi, 1) : "--"}</b></span>
          <span>ATR <b>{m ? `${n(m.atrPct, 2)}%` : "--"}</b></span>
          <span>VOL <b>{m ? `${n(m.volRatio, 2)}x` : "--"}</b></span>
        </div>
        <div className="progress-wrap"><div className="progress-fill" style={{ width: `${m ? n(m.trendStrengthPct, 1) : 0}%` }} /></div>
        <div className="row mono" style={{ fontSize: 11, color: "var(--muted)" }}>
          <span>MACD {m ? (m.macdHist >= 0 ? `+${n(m.macdHist, 5)}` : n(m.macdHist, 5)) : "--"}</span>
          <span>SPREAD {m ? n(m.spreadBps, 1) : "--"} bps</span>
        </div>
      </div>

      {topPicks.length > 0 && (
        <div className="card">
          <div className="mono" style={{ fontSize: 11, color: "var(--cyan)", fontWeight: 700, marginBottom: 6 }}>
            30-COIN TOP SETUPS RIGHT NOW
          </div>
          {topPicks.map((tp) => (
            <div key={tp.sym} className="row mono" style={{ fontSize: 11, padding: "4px 0", borderBottom: "1px solid #131e33" }} onClick={() => setSelectedSymbol(tp.sym)}>
              <span><b className={tp.side === "long" ? "tag-long" : "tag-short"}>{tp.side.toUpperCase()}</b> {tp.sym.replace("-SWAP", "")}</span>
              <span>ADX {n(tp.adx, 0)} • RSI {n(tp.rsi, 0)} • <b style={{ color: "var(--cyan)" }}>Score {tp.score}</b></span>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <div className="row mono" style={{ fontSize: 11, marginBottom: 4 }}>
          <span style={{ color: "var(--cyan)", fontWeight: 700 }}>
            CHROMA SWARM <span style={{ color: "var(--text)", marginLeft: 6 }}>{m ? `${bulls}B / ${bears}S / ${neut}N` : "--"}</span>
          </span>
          <span style={{ color: "var(--teal)", fontWeight: 700 }}>{m ? `${shortBase} ${n(m.lastPx, m.lastPx < 0.01 ? 6 : 4)}` : "--"}</span>
        </div>
        <canvas
          ref={canvasRef}
          id="swarmCanvas"
          width={360}
          height={250}
          onClick={(ev) => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const rect = canvas.getBoundingClientRect();
            const x = (ev.clientX - rect.left) * (canvas.width / rect.width);
            const y = (ev.clientY - rect.top) * (canvas.height / rect.height);
            const hit = nodesRef.current.find((nd) => Math.hypot(nd.x - x, nd.y - y) < 20);
            if (hit) setNodeInspect(`NODE ${hit.id}: ${hit.val}`);
          }}
        />
        <div className="row mono" style={{ fontSize: 10, color: "var(--muted)", marginTop: 4 }}>
          <span>{nodeInspect}</span>
          <span>15m Trend + 5m Entry</span>
        </div>
      </div>

      <div className="card">
        <div className="row">
          <span className="mono" style={{ fontSize: 11, color: "var(--cyan)", fontWeight: 700 }}>ACTIVE POSITIONS</span>
          <button className="btn btn-danger" onClick={() => apiCall("/api/close", "POST", { all: true })}>CLOSE ALL</button>
        </div>
        {posList.length === 0 ? (
          <div style={{ marginTop: 6, color: "var(--muted)", fontSize: 12 }}>
            No active positions. Scanning {rawSyms.length} coins for top setup ({s?.allocPct || 90}% margin)...
          </div>
        ) : (
          posList.map((p) => {
            const curPx = Number(st?.marketData?.[p.instId]?.lastPx || p.entryPx || 0);
            const dir = p.side === "long" ? 1 : -1;
            const uPnl = dir * (curPx - Number(p.entryPx || 0)) * Number(p.sz || 0) * Number(p.ctVal || 1);
            const roe = Number(p.marginUsed || 0) > 0 ? (uPnl / Number(p.marginUsed)) * 100 : 0;
            const rDist = Number(p.riskDist || p.entryPx * 0.01);
            const rNow = rDist > 0 ? (dir * (curPx - p.entryPx)) / rDist : 0;
            const dec = p.entryPx < 0.01 ? 6 : 4;
            return (
              <div key={p.instId} className="pos-card">
                <div className="row">
                  <span>
                    <b className={p.side === "long" ? "tag-long" : "tag-short"}>{(p.side || "long").toUpperCase()}</b> <b>{p.instId}</b> ({s?.leverage || 5}x)
                  </span>
                  <button className="btn btn-danger" onClick={() => apiCall("/api/close", "POST", { symbol: p.instId })}>CLOSE</button>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 5 }}>
                  <span>Entry: {n(p.entryPx, dec)}</span>
                  <span>Mark: {n(curPx, dec)}</span>
                  <span className={uPnl >= 0 ? "pos-green" : "neg-red"}>
                    {uPnl >= 0 ? "+" : ""}${n(uPnl, 2)} ({roe >= 0 ? "+" : ""}{n(roe, 1)}%)
                  </span>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 4, color: "var(--cyan)" }}>
                  <span>SL: {n(p.slPx, dec)} ({rNow >= 0 ? "+" : ""}{n(rNow, 2)}R)</span>
                  <span>{p.stepLevel === 2 ? "🚀 STEP 2 TRAIL" : p.stepLevel === 1 ? "🔒 STEP 1 PROFIT" : "🛡️ 1R HARD SL"}</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="card">
        <div className="row">
          <span className="mono" style={{ fontSize: 11, color: "var(--cyan)", fontWeight: 700 }}>
            FINISHED TRADE HISTORY ({histList.length})
          </span>
          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
            {st?.wins || 0}W / {st?.losses || 0}L
          </span>
        </div>
        {histList.length === 0 ? (
          <div style={{ marginTop: 6, color: "var(--muted)", fontSize: 12 }}>
            No finished trades yet.
          </div>
        ) : (
          <div className="hist-list">
            {histList.map((h) => {
              const dec = h.entryPx < 0.01 ? 6 : 4;
              return (
                <div key={h.id} className="pos-card">
                  <div className="row">
                    <span>
                      <b className={h.side === "long" ? "tag-long" : "tag-short"}>{(h.side || "long").toUpperCase()}</b> <b>{h.instId}</b>
                    </span>
                    <span className={`mono ${Number(h.pnl) >= 0 ? "pos-green" : "neg-red"}`} style={{ fontWeight: 800 }}>
                      {Number(h.pnl) >= 0 ? "+" : ""}${n(h.pnl, 2)} ({Number(h.roePct) >= 0 ? "+" : ""}{n(h.roePct, 1)}%)
                    </span>
                  </div>
                  <div className="row mono" style={{ fontSize: 11, marginTop: 4, color: "#cbd5e1" }}>
                    <span>{n(h.entryPx, dec)} → {n(h.exitPx, dec)}</span>
                    <span style={{ color: "var(--muted)" }}>
                      {h.closedAt ? new Date(h.closedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: 10.5, marginTop: 3, color: "var(--cyan)" }}>{h.reason}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="card">
        <div className="row mono" style={{ fontSize: 11, color: "var(--muted)", marginBottom: 8 }}>
          <span>AI DIRECTION</span>
          <span style={{ color: "var(--cyan)" }}>{selectedSymbol}</span>
        </div>
        <div className="mono" style={{ fontSize: 12, marginBottom: 10, color: "#cbd5e1" }}>{aiAdvice}</div>
        <div className="row">
          <button className="btn btn-buy" onClick={() => apiCall("/api/trade", "POST", { symbol: selectedSymbol, side: "long" })}>
            BUY {shortBase} ({s?.leverage || 5}x)
          </button>
          <button className="btn btn-sell" onClick={() => apiCall("/api/trade", "POST", { symbol: selectedSymbol, side: "short" })}>
            SHORT {shortBase} ({s?.leverage || 5}x)
          </button>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 6 }}>
          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>RAILWAY 24/7 LOG</span>
          <button className="btn" style={{ padding: "3px 8px", fontSize: 10 }} onClick={() => apiCall("/api/clear-logs", "POST", {})}>CLEAR</button>
        </div>
        <div className="log-box mono">{(st?.logs || []).join("\n")}</div>
      </div>

      {openModal === "keys" && (
        <div className="modal-bg open">
          <div className="modal">
            <h3>🔑 Railway & Live OKX Keys</h3>
            <div className="field"><label>Railway Server URL</label><input type="text" value={fUrl} onChange={(e) => setFUrl(e.target.value)} /></div>
            <div className="field"><label>Server PIN (if ASTRA_PIN set)</label><input type="password" value={fPin} onChange={(e) => setFPin(e.target.value)} /></div>
            <div className="field">
              <label>Execution Mode (on Railway)</label>
              <select value={fMode} onChange={(e) => setFMode(e.target.value as TradeMode)}>
                <option value="paper">PAPER (Safe Simulation)</option>
                <option value="demo">OKX DEMO</option>
                <option value="live">OKX LIVE ACCOUNT</option>
              </select>
            </div>
            <div className="field"><label>OKX API Key (leave blank to keep existing)</label><input type="password" value={fOkxKey} onChange={(e) => setFOkxKey(e.target.value)} /></div>
            <div className="field"><label>OKX Secret Key</label><input type="password" value={fOkxSec} onChange={(e) => setFOkxSec(e.target.value)} /></div>
            <div className="field"><label>OKX Passphrase</label><input type="password" value={fOkxPass} onChange={(e) => setFOkxPass(e.target.value)} /></div>
            <div className="field"><label>Groq API Key</label><input type="password" value={fGroqKey} onChange={(e) => setFGroqKey(e.target.value)} /></div>
            <div className="field"><label>Groq Model</label><input type="text" value={fGroqModel} onChange={(e) => setFGroqModel(e.target.value)} /></div>
            <div className="field">
              <label>Groq AI Confirmation</label>
              <select value={String(fUseAi)} onChange={(e) => setFUseAi(e.target.value === "true")}>
                <option value="true">Enabled</option>
                <option value="false">Disabled (Pure Quant)</option>
              </select>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
              <button
                className="btn btn-cyan"
                onClick={async () => {
                  const u = cleanUrl(fUrl);
                  localStorage.setItem(CONN_STORAGE, JSON.stringify({ serverUrl: u, serverPin: fPin }));
                  setServerUrl(u); setServerPin(fPin); setOpenModal(null);
                  if (u) {
                    try {
                      const headers: Record<string, string> = { "Content-Type": "application/json" };
                      if (fPin) headers["x-astra-pin"] = fPin;
                      await fetch(`${u}/api/keys`, {
                        method: "POST", headers,
                        body: JSON.stringify({ mode: fMode, okxKey: fOkxKey, okxSecret: fOkxSec, okxPass: fOkxPass, groqKey: fGroqKey, groqModel: fGroqModel, useAi: fUseAi }),
                      });
                    } catch {}
                  }
                }}
              >
                Save & Connect
              </button>
            </div>
          </div>
        </div>
      )}

      {openModal === "tg" && (
        <div className="modal-bg open">
          <div className="modal">
            <h3>✈️ Telegram 24/7 Alerts</h3>
            <div className="field">
              <label>Telegram Notifications</label>
              <select value={String(fTgOn)} onChange={(e) => setFTgOn(e.target.value === "true")}>
                <option value="false">OFF</option>
                <option value="true">ON</option>
              </select>
            </div>
            <div className="field"><label>Bot Token (leave blank to keep existing)</label><input type="password" value={fTgToken} onChange={(e) => setFTgToken(e.target.value)} /></div>
            <div className="field"><label>Chat ID</label><input type="text" value={fTgChat} onChange={(e) => setFTgChat(e.target.value)} /></div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => apiCall("/api/telegram", "POST", { tgEnabled: true, tgToken: fTgToken, tgChatId: fTgChat, test: true })}>Send Test</button>
              <button className="btn" onClick={() => setOpenModal(null)}>Close</button>
              <button className="btn btn-cyan" onClick={async () => { await apiCall("/api/telegram", "POST", { tgEnabled: fTgOn, tgToken: fTgToken, tgChatId: fTgChat }); setOpenModal(null); }}>Save</button>
            </div>
          </div>
        </div>
      )}

      {openModal === "settings" && (
        <div className="modal-bg open">
          <div className="modal">
            <h3>⚙️ Pro Quant Money Management</h3>
            <div className="grid2">
              <div className="field"><label>Leverage (Isolated)</label><input type="number" min={1} max={20} value={fLev} onChange={(e) => setFLev(Number(e.target.value))} /></div>
              <div className="field"><label>Margin Per Trade (%)</label><input type="number" min={5} max={95} value={fAlloc} onChange={(e) => setFAlloc(Number(e.target.value))} /></div>
            </div>
            <div className="grid2">
              <div className="field"><label>Max Concurrent Trades</label><input type="number" min={1} max={5} value={fMaxPos} onChange={(e) => setFMaxPos(Number(e.target.value))} /></div>
              <div className="field"><label>Min 15m ADX (Chop Filter)</label><input type="number" min={10} max={35} value={fMinAdx} onChange={(e) => setFMinAdx(Number(e.target.value))} /></div>
            </div>
            <div className="grid2">
              <div className="field"><label>Max Hard SL (%)</label><input type="number" step={0.1} min={0.8} max={6} value={fMaxSl} onChange={(e) => setFMaxSl(Number(e.target.value))} /></div>
              <div className="field"><label>Daily Loss Halt (%)</label><input type="number" step={0.5} min={2} max={30} value={fDailyLoss} onChange={(e) => setFDailyLoss(Number(e.target.value))} /></div>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              {isPaper && (
                <button className="btn btn-danger" onClick={async () => { await apiCall("/api/reset-paper", "POST", {}); setOpenModal(null); }}>Reset $1k</button>
              )}
              <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
              <button
                className="btn btn-cyan"
                onClick={async () => {
                  await apiCall("/api/settings", "POST", {
                    leverage: fLev, allocPct: fAlloc, maxPositions: fMaxPos, minAdx: fMinAdx, maxSlPct: fMaxSl, dailyMaxLossPct: fDailyLoss,
                  });
                  setOpenModal(null);
                }}
              >
                Save to Railway
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AstraDashboard />
    </ErrorBoundary>
  );
}
