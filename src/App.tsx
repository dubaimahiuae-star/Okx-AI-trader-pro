import React, { useEffect, useRef, useState } from "react";

const CONN_STORAGE = "astra_railway_conn_v1";

type TradeMode = "paper" | "demo" | "live";
type StrategyType = "auto_grid" | "quant_trend";
type Side = "long" | "short";

interface MarketSnapshot {
  candleTs: number;
  close: number;
  atr: number;
  atrPct: number;
  atr15Pct: number;
  rsi: number;
  adx15: number;
  pdi: number;
  mdi: number;
  macdHist: number;
  ema9: number;
  ema21: number;
  volRatio: number;
  lastPx: number;
  spreadBps: number;
  trendBias: string;
  trendStrengthPct: number;
  signalSide: Side | null;
  score: number;
  gridScore: number;
  gridSide: Side;
  crosses: number;
}

interface GridLevel {
  idx: number;
  buyPx: number;
  sellPx: number;
  status: string;
  entryFill: number;
}

interface ActiveGrid {
  instId: string;
  side: Side;
  lower: number;
  upper: number;
  slPx: number;
  stepPct: number;
  levelsCount: number;
  slotSzStr: string;
  cycles: number;
  gridProfit: number;
  scoreAtStart: number;
  levels: GridLevel[];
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
  stepLevel?: number;
}

interface TradeHistoryItem {
  id: string;
  instId: string;
  side: Side;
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
    strategyType: StrategyType;
    groqModel: string;
    useAi: boolean;
    tgEnabled: boolean;
    symbols: string[];
    leverage: number;
    minAdx: number;
    maxPositions: number;
    allocPct: number;
    gridBudgetPct: number;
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
  topGridCoins?: Array<{ sym: string; side: Side; gridScore: number; adx: number; crosses: number; atrPct: number }>;
  grid?: ActiveGrid | null;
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
.mode-switch{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}
.mode-btn{padding:10px;border-radius:11px;border:1px solid var(--border);background:var(--card);color:var(--muted);font-weight:800;font-size:12px;cursor:pointer}
.mode-btn.active{border-color:var(--cyan);background:rgba(25,227,245,.12);color:var(--cyan)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}
.stat-box{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:10px 12px}
.stat-lbl{font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.7px}
.stat-num{font-size:20px;font-weight:800;margin-top:4px}
.coin-strip{display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;margin-bottom:8px;scrollbar-width:none}
.coin-strip::-webkit-scrollbar{display:none}
.coin-pill{flex:0 0 auto;min-width:78px;background:var(--card);border:1px solid var(--border);border-radius:10px;padding:7px 9px;text-align:center;cursor:pointer}
.coin-pill.active{border-color:var(--cyan);background:rgba(25,227,245,.1)}
.coin-sym{font-weight:800;font-size:11.5px}.coin-px{font-size:10.5px;color:var(--muted);margin-top:2px}
.grid-lv{display:flex;justify-content:space-between;align-items:center;font-size:11px;padding:5px 8px;border-radius:7px;margin-top:4px;background:#070d1a;border:1px solid #162238}
.grid-lv.hold{border-color:var(--teal);background:rgba(16,185,129,.1)}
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
  const [nodeInspect, setNodeInspect] = useState("TAP NODE TO INSPECT • AUTO-GRID");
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
  const [fGridBudget, setFGridBudget] = useState(65);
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
      const activeGridSym = data.state?.grid?.instId;
      const syms = data.state?.settings?.symbols;
      if (activeGridSym && selSymRef.current === "BTC-USDT-SWAP" && !data.state.positions?.["BTC-USDT-SWAP"]) {
        // leave user choice alone after initial load
      } else if (Array.isArray(syms) && syms.length && !syms.includes(selSymRef.current)) {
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
    if (!m) return [];
    const g = st.grid;
    return [
      { id: "ADX", val: n(m.adx15, 1), state: (m.adx15 || 0) <= 25 ? 1 : -1 },
      { id: "OSC", val: `${m.crosses || 0}x`, state: (m.crosses || 0) >= 4 ? 1 : 0 },
      { id: "GSCR", val: `${m.gridScore || 0}/100`, state: (m.gridScore || 0) >= 55 ? 1 : 0 },
      { id: "15M", val: m.trendBias || "CHOP", state: m.trendBias === "BULL" ? 1 : m.trendBias === "BEAR" ? -1 : 0 },
      { id: "RSI", val: n(m.rsi, 1), state: (m.rsi || 50) < 38 ? 1 : (m.rsi || 50) > 64 ? -1 : 0 },
      { id: "ATR", val: `${n(m.atr15Pct, 2)}%`, state: 0 },
      { id: "VOL", val: `${n(m.volRatio, 2)}x`, state: (m.volRatio || 0) >= 1.0 ? 1 : 0 },
      { id: "SPR", val: `${n(m.spreadBps, 1)}bps`, state: (m.spreadBps || 0) <= 7 ? 1 : -1 },
      { id: "GRID", val: g ? `${g.cycles} CYC` : "WAIT", state: g ? 1 : 0 },
      { id: "STEP", val: g ? `${g.stepPct}%` : "AUTO", state: g ? 1 : 0 },
      { id: "LEV", val: `${st.settings?.leverage || 5}x`, state: 0 },
      { id: "BGT", val: `${st.settings?.gridBudgetPct || 65}%`, state: 1 },
      { id: "SL", val: g ? n(g.slPx, 4) : "AUTO", state: g ? 1 : 0 },
      { id: "GROQ", val: st.settings?.useAi ? "ON" : "OFF", state: st.settings?.useAi ? 1 : 0 },
      { id: "OKX", val: (st.settings?.mode || "paper").toUpperCase(), state: 1 },
      { id: "TG", val: st.settings?.tgEnabled ? "ON" : "OFF", state: st.settings?.tgEnabled ? 1 : 0 },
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
          ctx.strokeStyle = st?.grid ? "#10b981" : "#19e3f5";
          ctx.lineWidth = 2.2;
          ctx.stroke();

          ctx.fillStyle = "#e2e8f0";
          ctx.font = "bold 10.5px monospace";
          ctx.textAlign = "center";
          ctx.fillText(st?.settings?.strategyType === "auto_grid" ? "AUTO GRID" : "QUANT", cx, cy - 6);
          ctx.fillStyle = "#19e3f5";
          ctx.font = "bold 10px monospace";
          ctx.fillText(m ? `G:${m.gridScore || 0}` : "--", cx, cy + 10);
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
  const isGridMode = (s?.strategyType || "auto_grid") === "auto_grid";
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
  const orderedSyms = [...rawSyms].sort((a, b) => {
    const aAct = st?.grid?.instId === a || st?.positions?.[a] ? 1 : 0;
    const bAct = st?.grid?.instId === b || st?.positions?.[b] ? 1 : 0;
    return bAct - aAct;
  });
  const posList = Object.values(st?.positions || {});
  const histList = Array.isArray(st?.tradeHistory) ? st!.tradeHistory! : [];
  const topGrid = Array.isArray(st?.topGridCoins) ? st!.topGridCoins! : [];
  const g = st?.grid;

  return (
    <>
      <style>{APP_CSS}</style>

      <div className="topbar row">
        <div className="brand">
          <div className="logo-ring">||</div>
          <div>OKX <span className="astra-txt">Astra</span></div>
          <span className="badge mono">{g ? g.instId.replace("-SWAP", "") : shortSym}</span>
        </div>
        <span className="badge mono">{isGridMode ? "AUTO GRID" : "QUANT"} • {s?.leverage || 5}x</span>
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
              {connStatus === "unset" ? "Tap 🔑 to enter your Railway URL." : `Railway unreachable: ${connError}`}
            </div>
            <button className="btn btn-cyan" onClick={() => { setFUrl(serverUrl); setFPin(serverPin); setOpenModal("keys"); }}>Connect</button>
          </div>
        </div>
      )}

      {/* 1-TAP ENGINE SWITCHER */}
      <div className="mode-switch">
        <button className={`mode-btn ${isGridMode ? "active" : ""}`} onClick={() => apiCall("/api/strategy", "POST", { strategyType: "auto_grid" })}>
          🕸️ AUTO GRID BOT
        </button>
        <button className={`mode-btn ${!isGridMode ? "active" : ""}`} onClick={() => apiCall("/api/strategy", "POST", { strategyType: "quant_trend" })}>
          ⚡ QUANT TREND
        </button>
      </div>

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
            <button className="btn btn-sm" onClick={() => { if (s) { setFLev(s.leverage); setFGridBudget(s.gridBudgetPct); setFAlloc(s.allocPct); setFMaxPos(s.maxPositions); setFMinAdx(s.minAdx); setFMaxSl(s.maxSlPct); setFDailyLoss(s.dailyMaxLossPct); } setOpenModal("settings"); }}>⚙️</button>
          </div>
        </div>
      </div>

      {/* AUTO GRID LIVE DASHBOARD */}
      {isGridMode && (
        <div className="card" style={{ borderColor: g ? "rgba(25,227,245,0.45)" : undefined }}>
          <div className="row" style={{ marginBottom: 6 }}>
            <span className="mono" style={{ color: "var(--cyan)", fontWeight: 800, fontSize: 12 }}>
              🕸️ AUTO-GRID ENGINE {g ? `• ${g.instId}` : "• SCANNING 30 COINS"}
            </span>
            <button className="btn btn-cyan" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => apiCall("/api/grid-switch", "POST", {})}>
              ↻ Switch Coin
            </button>
          </div>
          {!g ? (
            <div className="mono" style={{ fontSize: 11.5, color: "var(--muted)" }}>
              Scanning 30 OKX pairs to auto-select best ranging coin and tune grid levels...
            </div>
          ) : (
            <>
              <div className="row mono" style={{ fontSize: 11, marginBottom: 4 }}>
                <span>Bias: <b className={g.side === "long" ? "tag-long" : "tag-short"}>{g.side.toUpperCase()} GRID</b></span>
                <span>Cycles: <b style={{ color: "var(--teal)" }}>{g.cycles}</b></span>
                <span>Grid PnL: <b className="pos-green">+${n(g.gridProfit, 2)}</b></span>
              </div>
              <div className="row mono" style={{ fontSize: 11, color: "#cbd5e1", marginBottom: 6 }}>
                <span>Range: {g.lower} – {g.upper}</span>
                <span>{g.levelsCount} Lvls ({g.stepPct}%)</span>
                <span style={{ color: "var(--red)" }}>SL: {g.slPx}</span>
              </div>
              {g.levels.map((lv) => (
                <div key={lv.idx} className={`grid-lv mono ${lv.status === "holding" ? "hold" : ""}`}>
                  <span>L{lv.idx + 1} • Buy {lv.buyPx} → Sell {lv.sellPx}</span>
                  <span style={{ color: lv.status === "holding" ? "var(--teal)" : "var(--muted)", fontWeight: 700 }}>
                    {lv.status === "holding" ? `HOLD @ ${n(lv.entryFill, g.lower < 1 ? 4 : 2)}` : lv.status.toUpperCase()}
                  </span>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {/* TOP AUTO-DETECTED GRID COINS */}
      {topGrid.length > 0 && (
        <div className="card">
          <div className="mono" style={{ fontSize: 11, color: "var(--cyan)", fontWeight: 700, marginBottom: 6 }}>
            TOP 30-COIN AUTO-GRID RANKING
          </div>
          {topGrid.map((tg) => (
            <div key={tg.sym} className="row mono" style={{ fontSize: 11, padding: "4px 0", borderBottom: "1px solid #131e33" }} onClick={() => setSelectedSymbol(tg.sym)}>
              <span><b className={tg.side === "long" ? "tag-long" : "tag-short"}>{tg.side.toUpperCase()}</b> {tg.sym.replace("-SWAP", "")}</span>
              <span>ADX {n(tg.adx, 0)} • Bounces {tg.crosses}x • <b style={{ color: "var(--cyan)" }}>Score {tg.gridScore}</b></span>
            </div>
          ))}
        </div>
      )}

      <div className="grid2">
        <div className="stat-box"><div className="stat-lbl">Scans (24/7)</div><div className="stat-num mono">{Number(st?.scans || 0).toLocaleString()}</div></div>
        <div className="stat-box">
          <div className="stat-lbl">Trades / Cycles</div>
          <div className="stat-num mono"><span className="pos-green">{totalTrades}</span> <span style={{ fontSize: 12, color: "var(--muted)" }}>{st?.wins || 0}W/{st?.losses || 0}L</span></div>
        </div>
        <div className="stat-box"><div className="stat-lbl">Avail Balance</div><div className="stat-num mono" style={{ color: "var(--teal)" }}>${n(avail, 2)}</div></div>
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
          const hasAct = g?.instId === sym || Boolean(st?.positions?.[sym]);
          return (
            <div key={sym} className={`coin-pill ${active}`} onClick={() => setSelectedSymbol(sym)}>
              <div className="coin-sym">{base} {hasAct ? "🕸️" : md?.signalSide ? "⚡" : ""}</div>
              <div className="coin-px mono">{md ? n(md.lastPx, md.lastPx < 0.01 ? 6 : 4) : "..."}</div>
            </div>
          );
        })}
      </div>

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
          <span>Unrealized: {Number(st?.unrealizedPnl || 0) >= 0 ? "+" : ""}${n(st?.unrealizedPnl, 2)}</span>
        </div>
      </div>

      {posList.length > 0 && (
        <div className="card">
          <div className="row">
            <span className="mono" style={{ fontSize: 11, color: "var(--cyan)", fontWeight: 700 }}>QUANT POSITIONS</span>
            <button className="btn btn-danger" onClick={() => apiCall("/api/close", "POST", { all: true })}>CLOSE ALL</button>
          </div>
          {posList.map((p) => {
            const curPx = Number(st?.marketData?.[p.instId]?.lastPx || p.entryPx || 0);
            const dir = p.side === "long" ? 1 : -1;
            const uPnl = dir * (curPx - Number(p.entryPx || 0)) * Number(p.sz || 0) * Number(p.ctVal || 1);
            const roe = Number(p.marginUsed || 0) > 0 ? (uPnl / Number(p.marginUsed)) * 100 : 0;
            const dec = p.entryPx < 0.01 ? 6 : 4;
            return (
              <div key={p.instId} className="pos-card">
                <div className="row">
                  <span><b className={p.side === "long" ? "tag-long" : "tag-short"}>{p.side.toUpperCase()}</b> <b>{p.instId}</b></span>
                  <button className="btn btn-danger" onClick={() => apiCall("/api/close", "POST", { symbol: p.instId })}>CLOSE</button>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 5 }}>
                  <span>Entry: {n(p.entryPx, dec)}</span>
                  <span>Mark: {n(curPx, dec)}</span>
                  <span className={uPnl >= 0 ? "pos-green" : "neg-red"}>{uPnl >= 0 ? "+" : ""}${n(uPnl, 2)} ({n(roe, 1)}%)</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="card">
        <div className="row">
          <span className="mono" style={{ fontSize: 11, color: "var(--cyan)", fontWeight: 700 }}>FINISHED TRADES & GRID CYCLES ({histList.length})</span>
          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>{st?.wins || 0}W / {st?.losses || 0}L</span>
        </div>
        {histList.length === 0 ? (
          <div style={{ marginTop: 6, color: "var(--muted)", fontSize: 12 }}>No closed trades/grid cycles yet.</div>
        ) : (
          <div className="hist-list">
            {histList.map((h) => {
              const dec = h.entryPx < 0.01 ? 6 : 4;
              return (
                <div key={h.id} className="pos-card">
                  <div className="row">
                    <span><b className={h.side === "long" ? "tag-long" : "tag-short"}>{h.side.toUpperCase()}</b> <b>{h.instId}</b></span>
                    <span className={`mono ${Number(h.pnl) >= 0 ? "pos-green" : "neg-red"}`} style={{ fontWeight: 800 }}>
                      {Number(h.pnl) >= 0 ? "+" : ""}${n(h.pnl, 2)} ({Number(h.roePct) >= 0 ? "+" : ""}{n(h.roePct, 1)}%)
                    </span>
                  </div>
                  <div className="row mono" style={{ fontSize: 11, marginTop: 4, color: "#cbd5e1" }}>
                    <span>{n(h.entryPx, dec)} → {n(h.exitPx, dec)}</span>
                    <span style={{ color: "var(--muted)" }}>{h.closedAt ? new Date(h.closedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span>
                  </div>
                  <div className="mono" style={{ fontSize: 10.5, marginTop: 3, color: "var(--cyan)" }}>{h.reason}</div>
                </div>
              );
            })}
          </div>
        )}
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
            <h3>🔑 Railway & OKX Keys</h3>
            <div className="field"><label>Railway Server URL</label><input type="text" value={fUrl} onChange={(e) => setFUrl(e.target.value)} /></div>
            <div className="field"><label>Server PIN</label><input type="password" value={fPin} onChange={(e) => setFPin(e.target.value)} /></div>
            <div className="field">
              <label>Execution Mode</label>
              <select value={fMode} onChange={(e) => setFMode(e.target.value as TradeMode)}>
                <option value="paper">PAPER (Simulation)</option>
                <option value="demo">OKX DEMO</option>
                <option value="live">OKX LIVE ACCOUNT</option>
              </select>
            </div>
            <div className="field"><label>OKX API Key (blank = keep)</label><input type="password" value={fOkxKey} onChange={(e) => setFOkxKey(e.target.value)} /></div>
            <div className="field"><label>OKX Secret Key</label><input type="password" value={fOkxSec} onChange={(e) => setFOkxSec(e.target.value)} /></div>
            <div className="field"><label>OKX Passphrase</label><input type="password" value={fOkxPass} onChange={(e) => setFOkxPass(e.target.value)} /></div>
            <div className="field"><label>Groq API Key</label><input type="password" value={fGroqKey} onChange={(e) => setFGroqKey(e.target.value)} /></div>
            <div className="field"><label>Groq Model</label><input type="text" value={fGroqModel} onChange={(e) => setFGroqModel(e.target.value)} /></div>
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
            <div className="field"><label>Bot Token</label><input type="password" value={fTgToken} onChange={(e) => setFTgToken(e.target.value)} /></div>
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
            <h3>⚙️ Auto-Grid & Risk Settings</h3>
            <div className="grid2">
              <div className="field"><label>Leverage (Isolated)</label><input type="number" min={1} max={20} value={fLev} onChange={(e) => setFLev(Number(e.target.value))} /></div>
              <div className="field"><label>Auto-Grid Margin (%)</label><input type="number" min={20} max={90} value={fGridBudget} onChange={(e) => setFGridBudget(Number(e.target.value))} /></div>
            </div>
            <div className="grid2">
              <div className="field"><label>Quant Margin (%)</label><input type="number" min={5} max={95} value={fAlloc} onChange={(e) => setFAlloc(Number(e.target.value))} /></div>
              <div className="field"><label>Daily Loss Halt (%)</label><input type="number" step={0.5} min={2} max={30} value={fDailyLoss} onChange={(e) => setFDailyLoss(Number(e.target.value))} /></div>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              {isPaper && <button className="btn btn-danger" onClick={async () => { await apiCall("/api/reset-paper", "POST", {}); setOpenModal(null); }}>Reset $1k</button>}
              <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
              <button
                className="btn btn-cyan"
                onClick={async () => {
                  await apiCall("/api/settings", "POST", {
                    leverage: fLev, gridBudgetPct: fGridBudget, allocPct: fAlloc, maxPositions: fMaxPos, minAdx: fMinAdx, maxSlPct: fMaxSl, dailyMaxLossPct: fDailyLoss,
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
