import React, { useEffect, useRef, useState } from "react";

const CONN_STORAGE = "astra_railway_conn_v1";

type TradeMode = "paper" | "demo" | "live";
type ExitMode = "smart_hybrid" | "next_signal" | "trailing_sl";
type Side = "long" | "short";

interface MarketSnapshot {
  candleTs: number;
  close: number;
  atr: number;
  atrPct: number;
  rsi: number;
  ema21: number;
  ema55: number;
  volRatio: number;
  zzDir: number;
  zzExt: number;
  flipAtrDist: number;
  flipPct: number;
  lastPx: number;
  spreadBps: number;
}

interface PositionTrack {
  instId: string;
  side: Side;
  sz: number;
  szStr: string;
  ctVal: number;
  marginUsed: number;
  entryPx: number;
  slPx: number;
  beLocked: boolean;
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
    leverage: number;
    revThreshMult: number;
    atrLength: number;
    exitMode: ExitMode;
    emergencySlPct: number;
    initialSlAtr: number;
    maxHardSlPct: number;
    breakevenAtr: number;
    trailAtr: number;
    allocPct: number;
  };
  paused: boolean;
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
  paperEquity?: number;
  liveEquity?: number;
  liveAvail?: number;
  maxDdPct: number;
  marketData: Record<string, MarketSnapshot>;
  positions: Record<string, PositionTrack>;
  tradeHistory?: TradeHistoryItem[];
  logs: string[];
  lastScanError: string;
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
.coin-tabs{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px}
.coin-tab{background:var(--card);border:1px solid var(--border);border-radius:10px;padding:8px 6px;text-align:center;cursor:pointer}
.coin-tab.active{border-color:var(--cyan);background:rgba(25,227,245,.1)}
.coin-sym{font-weight:800;font-size:12px}.coin-px{font-size:11px;color:var(--muted);margin-top:2px}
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
            onClick={() => {
              localStorage.removeItem(CONN_STORAGE);
              window.location.reload();
            }}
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
    } catch {
      return "";
    }
  });
  const [serverPin, setServerPin] = useState<string>(() => {
    try {
      return JSON.parse(localStorage.getItem(CONN_STORAGE) || "{}").serverPin || "";
    } catch {
      return "";
    }
  });

  const [srv, setSrv] = useState<ServerState | null>(null);
  const [connStatus, setConnStatus] = useState<"connected" | "offline" | "unset">("unset");
  const [connError, setConnError] = useState<string>("");
  const [selectedSymbol, setSelectedSymbol] = useState<string>("SOL-USDT-SWAP");
  const [nodeInspect, setNodeInspect] = useState("TAP NODE TO INSPECT • 24/7 SWARM");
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

  const [fSyms, setFSyms] = useState("SOL-USDT-SWAP,DOGE-USDT-SWAP,SUI-USDT-SWAP");
  const [fTf, setFTf] = useState("5m");
  const [fLev, setFLev] = useState(5);
  const [fRev, setFRev] = useState(4.0);
  const [fAtr, setFAtr] = useState(14);
  const [fExitMode, setFExitMode] = useState<ExitMode>("smart_hybrid");
  const [fEmergSl, setFEmergSl] = useState(10.0);
  const [fInitSl, setFInitSl] = useState(4.5);
  const [fMaxSl, setFMaxSl] = useState(6.0);
  const [fBe, setFBe] = useState(2.5);
  const [fTrail, setFTrail] = useState(3.0);
  const [fAlloc, setFAlloc] = useState(28);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const nodesRef = useRef<SwarmNode[]>([]);
  const srvRef = useRef<ServerState | null>(null);
  const selSymRef = useRef<string>(selectedSymbol);

  srvRef.current = srv;
  selSymRef.current = selectedSymbol;

  function cleanUrl(u: string) {
    return u.trim().replace(/\/+$/, "");
  }

  async function apiCall(path: string, method: "GET" | "POST" = "GET", body?: Record<string, any>) {
    const base = cleanUrl(serverUrl);
    if (!base) {
      setConnStatus("unset");
      return null;
    }
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (serverPin) headers["x-astra-pin"] = serverPin;

    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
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
    if (!cleanUrl(serverUrl)) {
      setConnStatus("unset");
      return;
    }
    try {
      await apiCall("/api/state", "GET");
    } catch (e: any) {
      setConnStatus("offline");
      setConnError(e?.message || "Unable to reach Railway server");
    }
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
    const ex = st.settings?.exitMode || "smart_hybrid";
    return [
      { id: "ZZ", val: `${n(m.flipAtrDist, 1)}/${n(st.settings?.revThreshMult || 4, 1)}`, state: (m.zzDir || 1) > 0 ? 1 : -1 },
      { id: "ATR", val: `${n(m.atrPct, 2)}%`, state: 0 },
      { id: "RSI", val: n(m.rsi, 1), state: (m.rsi || 50) < 35 ? 1 : (m.rsi || 50) > 65 ? -1 : 0 },
      { id: "EMA", val: (m.ema21 || 0) > (m.ema55 || 0) ? "BULL" : "BEAR", state: (m.ema21 || 0) > (m.ema55 || 0) ? 1 : -1 },
      { id: "E50", val: (m.close || 0) > (m.ema55 || 0) ? "ABV" : "BLW", state: (m.close || 0) > (m.ema55 || 0) ? 1 : -1 },
      { id: "VOL", val: `${n(m.volRatio, 2)}x`, state: (m.volRatio || 0) > 1.2 ? 1 : 0 },
      { id: "MOM", val: (m.zzDir || 1) > 0 ? "UP" : "DN", state: (m.zzDir || 1) > 0 ? 1 : -1 },
      { id: "SPR", val: `${n(m.spreadBps, 1)}bps`, state: (m.spreadBps || 0) < 10 ? 1 : -1 },
      { id: "LEV", val: `${st.settings?.leverage || 5}x`, state: 0 },
      { id: "EXIT", val: ex === "smart_hybrid" ? "HYBRID" : ex === "next_signal" ? "NEXTSIG" : "TRAIL", state: 1 },
      { id: "SL", val: pos && Number(pos.slPx) > 0 ? n(pos.slPx, 3) : "ARMED", state: pos ? 1 : 0 },
      { id: "BE", val: pos?.beLocked ? "LOCKED" : `${n(st.settings?.breakevenAtr || 2.5, 1)}x`, state: pos?.beLocked ? 1 : 0 },
      { id: "GROQ", val: st.settings?.useAi ? "ON" : "OFF", state: st.settings?.useAi ? 1 : 0 },
      { id: "OKX", val: (st.settings?.mode || "paper").toUpperCase(), state: 1 },
      { id: "TG", val: st.settings?.tgEnabled ? "ON" : "OFF", state: st.settings?.tgEnabled ? 1 : 0 },
      { id: "POS", val: `${Object.keys(st.positions || {}).length}/3`, state: Object.keys(st.positions || {}).length ? 1 : 0 },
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
          ctx.strokeStyle = m ? ((m.zzDir || 1) > 0 ? "#10b981" : "#f43f5e") : "#19e3f5";
          ctx.lineWidth = 2.2;
          ctx.stroke();

          ctx.fillStyle = "#e2e8f0";
          ctx.font = "bold 10.5px monospace";
          ctx.textAlign = "center";
          ctx.fillText(m ? ((m.zzDir || 1) > 0 ? "BULL LEG" : "BEAR LEG") : "5m CLOUD", cx, cy - 6);
          ctx.fillStyle = "#19e3f5";
          ctx.font = "bold 10px monospace";
          ctx.fillText(m ? `${n(m.flipPct, 0)}% FLIP` : "--", cx, cy + 10);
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
  const eq = Number(st?.totalEquity ?? (isPaper ? st?.paperEquity : st?.liveEquity) ?? 1000);
  const avail = Number(st?.availBalance ?? st?.liveAvail ?? eq);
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
  const symList = Array.isArray(s?.symbols) && s.symbols.length ? s.symbols : ["SOL-USDT-SWAP", "DOGE-USDT-SWAP", "SUI-USDT-SWAP"];
  const posList = Object.values(st?.positions || {});
  const histList = Array.isArray(st?.tradeHistory) ? st!.tradeHistory! : [];

  function openKeysModal() {
    setFUrl(serverUrl);
    setFPin(serverPin);
    if (s) {
      setFMode(s.mode);
      setFGroqModel(s.groqModel || "openai/gpt-oss-20b");
      setFUseAi(Boolean(s.useAi));
    }
    setOpenModal("keys");
  }

  function openTgModal() {
    if (s) setFTgOn(Boolean(s.tgEnabled));
    setOpenModal("tg");
  }

  function openSettingsModal() {
    if (s) {
      setFSyms(symList.join(","));
      setFTf(s.timeframe || "5m");
      setFLev(Number(s.leverage || 5));
      setFRev(Number(s.revThreshMult || 4.0));
      setFAtr(Number(s.atrLength || 14));
      setFExitMode(s.exitMode || "smart_hybrid");
      setFEmergSl(Number(s.emergencySlPct ?? 10.0));
      setFInitSl(Number(s.initialSlAtr || 4.5));
      setFMaxSl(Number(s.maxHardSlPct || 6.0));
      setFBe(Number(s.breakevenAtr || 2.5));
      setFTrail(Number(s.trailAtr || 3.0));
      setFAlloc(Number(s.allocPct || 28));
    }
    setOpenModal("settings");
  }

  return (
    <>
      <style>{APP_CSS}</style>

      <div className="topbar row">
        <div className="brand">
          <div className="logo-ring">||</div>
          <div>OKX <span className="astra-txt">Astra</span></div>
          <span className="badge mono">{shortSym}</span>
        </div>
        <span className="badge mono">{s?.timeframe || "5m"} • {s?.leverage || 5}x • {n(s?.revThreshMult || 4, 1)}xATR</span>
      </div>

      <div className="substatus mono">
        <span className={`dot-live ${connStatus !== "connected" || st?.paused ? "dot-paused" : ""}`} />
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
            <button className="btn btn-cyan" onClick={openKeysModal}>Connect</button>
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
            <button className="btn btn-sm" onClick={() => apiCall("/api/pause", "POST", { paused: !st?.paused })}>
              {st?.paused ? "▶" : "||"}
            </button>
            <button className="btn btn-sm" onClick={openKeysModal}>🔑</button>
            <button className="btn btn-sm" onClick={openTgModal}>✈️</button>
            <button className="btn btn-sm" onClick={openSettingsModal}>⚙️</button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ fontSize: 11 }}>
          <span className="mono" style={{ color: "var(--cyan)", fontWeight: 700 }}>
            {s?.exitMode === "smart_hybrid"
              ? "SMART HYBRID (BE + TRAIL)"
              : s?.exitMode === "next_signal"
              ? "HOLD TILL NEXT SIGNAL"
              : "TRAILING SL MODE"}
          </span>
          <span className="mono" style={{ color: "var(--teal)", fontWeight: 700 }}>${n(avail, 2)} AVAIL</span>
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <div className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
            Unrealized:{" "}
            <b className={Number(st?.unrealizedPnl || 0) >= 0 ? "pos-green" : "neg-red"}>
              {Number(st?.unrealizedPnl || 0) >= 0 ? "+" : ""}${n(st?.unrealizedPnl, 2)}
            </b>
          </div>
          <button
            className="btn btn-cyan"
            onClick={async () => {
              setAiAdvice("Querying Groq AI on Railway...");
              try {
                const res = await apiCall("/api/scan", "POST", { symbol: selectedSymbol });
                if (res?.ai) setAiAdvice(`Groq (${res.ai.confidence}%): ${res.ai.reason}`);
              } catch (e: any) {
                setAiAdvice(`Scan failed: ${e?.message || "error"}`);
              }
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
          <div className="stat-lbl">Open Pos (Steady 3)</div>
          <div className="stat-num mono"><span style={{ color: "var(--purple)" }}>{posList.length}</span><span style={{ color: "var(--muted)", fontSize: 14 }}> / 3</span></div>
        </div>
        <div className="stat-box">
          <div className="stat-lbl">Realized P&L</div>
          <div className={`stat-num mono ${Number(st?.realizedPnl || 0) >= 0 ? "pos-green" : "neg-red"}`}>
            {Number(st?.realizedPnl || 0) >= 0 ? "+" : ""}${n(st?.realizedPnl, 2)}
          </div>
        </div>
      </div>

      <div className="coin-tabs">
        {symList.map((sym) => {
          const md = st?.marketData?.[sym];
          const active = sym === selectedSymbol ? "active" : "";
          const base = sym.split("-")[0];
          return (
            <div key={sym} className={`coin-tab ${active}`} onClick={() => setSelectedSymbol(sym)}>
              <div className="coin-sym">{base} {st?.positions?.[sym] ? "•" : ""}</div>
              <div className="coin-px mono">{md ? n(md.lastPx, 4) : "..."}</div>
            </div>
          );
        })}
      </div>

      <div className="card">
        <div className="row">
          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>REGIME ({shortBase} • {s?.timeframe || "5m"})</span>
          <span className="mono" style={{ fontSize: 11, color: "var(--cyan)" }}>AGAIG v3.8.1 Quant</span>
        </div>
        <div className="row" style={{ marginTop: 4 }}>
          <div style={{ fontSize: 17, fontWeight: 800 }}>{m ? ((m.ema21 || 0) > (m.ema55 || 0) ? "Uptrend" : "Downtrend") : "Waiting for Railway..."}</div>
          <div className="mono" style={{ fontSize: 12, color: "var(--cyan)" }}>
            {m ? ((m.zzDir || 1) > 0 ? "UP-LEG (Watch Bear)" : "DOWN-LEG (Watch Bull)") : "--"}
          </div>
        </div>
        <div className="row mono" style={{ fontSize: 11, color: "#cbd5e1", marginTop: 6 }}>
          <span>RSI <b>{m ? n(m.rsi, 1) : "--"}</b></span>
          <span>ATR <b>{m ? `${n(m.atrPct, 2)}%` : "--"}</b></span>
          <span>VOL <b>{m ? `${n(m.volRatio, 2)}x` : "--"}</b></span>
        </div>
        <div className="progress-wrap"><div className="progress-fill" style={{ width: `${m ? n(m.flipPct, 1) : 0}%` }} /></div>
        <div className="row mono" style={{ fontSize: 11, color: "var(--muted)" }}>
          <span>FLIP {m ? n(m.flipAtrDist, 2) : "0.00"} / {n(s?.revThreshMult || 4, 1)} ATR</span>
          <span>SPREAD {m ? n(m.spreadBps, 1) : "--"} bps</span>
        </div>
      </div>

      <div className="card">
        <div className="row mono" style={{ fontSize: 11, marginBottom: 4 }}>
          <span style={{ color: "var(--cyan)", fontWeight: 700 }}>
            CHROMA SWARM <span style={{ color: "var(--text)", marginLeft: 6 }}>{m ? `${bulls}B / ${bears}S / ${neut}N` : "--"}</span>
          </span>
          <span style={{ color: "var(--teal)", fontWeight: 700 }}>{m ? `${shortBase}/USDT ${n(m.lastPx, 4)}` : "--"}</span>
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
          <span>TF: {s?.timeframe || "5m"}</span>
        </div>
      </div>

      <div className="card">
        <div className="row">
          <span className="mono" style={{ fontSize: 11, color: "var(--cyan)", fontWeight: 700 }}>ACTIVE POSITIONS</span>
          <button className="btn btn-danger" onClick={() => apiCall("/api/close", "POST", { all: true })}>CLOSE ALL</button>
        </div>
        {posList.length === 0 ? (
          <div style={{ marginTop: 6, color: "var(--muted)", fontSize: 12 }}>
            No active positions. Scanning 3 steady pairs on {s?.timeframe || "5m"} 24/7...
          </div>
        ) : (
          posList.map((p) => {
            const curPx = Number(st?.marketData?.[p.instId]?.lastPx || p.entryPx || 0);
            const dir = p.side === "long" ? 1 : -1;
            const uPnl = dir * (curPx - Number(p.entryPx || 0)) * Number(p.sz || 0) * Number(p.ctVal || 1);
            const roe = Number(p.marginUsed || 0) > 0 ? (uPnl / Number(p.marginUsed)) * 100 : 0;
            return (
              <div key={p.instId} className="pos-card">
                <div className="row">
                  <span>
                    <b className={p.side === "long" ? "tag-long" : "tag-short"}>{(p.side || "long").toUpperCase()}</b> <b>{p.instId}</b> ({s?.leverage || 5}x)
                  </span>
                  <button className="btn btn-danger" onClick={() => apiCall("/api/close", "POST", { symbol: p.instId })}>CLOSE</button>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 5 }}>
                  <span>Entry: {n(p.entryPx, 4)}</span>
                  <span>Mark: {n(curPx, 4)}</span>
                  <span className={uPnl >= 0 ? "pos-green" : "neg-red"}>
                    {uPnl >= 0 ? "+" : ""}${n(uPnl, 2)} ({roe >= 0 ? "+" : ""}{n(roe, 1)}%)
                  </span>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 4, color: "var(--cyan)" }}>
                  <span>{Number(p.slPx) > 0 ? `SL: ${n(p.slPx, 4)}` : "SL: OFF"}</span>
                  <span>{p.beLocked ? "🔒 BE + TRAIL" : s?.exitMode === "next_signal" ? "⏳ NEXT SIGNAL" : "🛡️ HARD SL"}</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* FINISHED TRADE HISTORY */}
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
            No finished trades yet. Closed trades appear here with P&L and exit reason.
          </div>
        ) : (
          <div className="hist-list">
            {histList.map((h) => (
              <div key={h.id} className="pos-card">
                <div className="row">
                  <span>
                    <b className={h.side === "long" ? "tag-long" : "tag-short"}>{(h.side || "long").toUpperCase()}</b>{" "}
                    <b>{h.instId}</b>
                  </span>
                  <span className={`mono ${Number(h.pnl) >= 0 ? "pos-green" : "neg-red"}`} style={{ fontWeight: 800 }}>
                    {Number(h.pnl) >= 0 ? "+" : ""}${n(h.pnl, 2)} ({Number(h.roePct) >= 0 ? "+" : ""}{n(h.roePct, 1)}%)
                  </span>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 4, color: "#cbd5e1" }}>
                  <span>{n(h.entryPx, 4)} → {n(h.exitPx, 4)}</span>
                  <span style={{ color: "var(--muted)" }}>
                    {h.closedAt ? new Date(h.closedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}
                  </span>
                </div>
                <div className="mono" style={{ fontSize: 10.5, marginTop: 3, color: "var(--cyan)" }}>
                  {h.reason}
                </div>
              </div>
            ))}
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
            <h3>🔑 Railway Server & API Keys</h3>
            <div className="field"><label>Railway Server URL</label><input type="text" placeholder="https://okx-ai-trader-pro-production-xxxx.up.railway.app" value={fUrl} onChange={(e) => setFUrl(e.target.value)} /></div>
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
                <option value="false">Disabled (Pure AGAIG)</option>
              </select>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
              <button
                className="btn btn-cyan"
                onClick={async () => {
                  const u = cleanUrl(fUrl);
                  localStorage.setItem(CONN_STORAGE, JSON.stringify({ serverUrl: u, serverPin: fPin }));
                  setServerUrl(u);
                  setServerPin(fPin);
                  setOpenModal(null);
                  if (u) {
                    try {
                      const headers: Record<string, string> = { "Content-Type": "application/json" };
                      if (fPin) headers["x-astra-pin"] = fPin;
                      await fetch(`${u}/api/keys`, {
                        method: "POST",
                        headers,
                        body: JSON.stringify({
                          mode: fMode, okxKey: fOkxKey, okxSecret: fOkxSec, okxPass: fOkxPass,
                          groqKey: fGroqKey, groqModel: fGroqModel, useAi: fUseAi,
                        }),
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
            <h3>⚙️ AGAIG 5m • Exit & Risk</h3>
            <div className="field"><label>3 Steady Volatile Coins</label><input type="text" value={fSyms} onChange={(e) => setFSyms(e.target.value)} /></div>
            <div className="grid2">
              <div className="field">
                <label>Timeframe</label>
                <select value={fTf} onChange={(e) => setFTf(e.target.value)}>
                  <option value="1m">1m</option>
                  <option value="5m">5m (Recommended)</option>
                  <option value="15m">15m</option>
                  <option value="1H">1H</option>
                </select>
              </div>
              <div className="field"><label>Leverage</label><input type="number" min={1} max={20} value={fLev} onChange={(e) => setFLev(Number(e.target.value))} /></div>
            </div>
            <div className="grid2">
              <div className="field"><label>AGAIG Reversal (x ATR)</label><input type="number" step={0.5} value={fRev} onChange={(e) => setFRev(Number(e.target.value))} /></div>
              <div className="field"><label>ATR Length</label><input type="number" value={fAtr} onChange={(e) => setFAtr(Number(e.target.value))} /></div>
            </div>
            <div className="field">
              <label>Exit Strategy</label>
              <select value={fExitMode} onChange={(e) => setFExitMode(e.target.value as ExitMode)}>
                <option value="smart_hybrid">Smart Hybrid (Flip + BE Lock + Profit Trail)</option>
                <option value="next_signal">Exit Till Next Signal Only</option>
                <option value="trailing_sl">Classic ATR Trailing Stop Loss</option>
              </select>
            </div>
            {fExitMode === "next_signal" ? (
              <div className="field">
                <label>Emergency Crash Guard SL % (0 = Off, 10 = Safe 5x)</label>
                <input type="number" step={1} min={0} max={18} value={fEmergSl} onChange={(e) => setFEmergSl(Number(e.target.value))} />
              </div>
            ) : (
              <>
                <div className="grid2">
                  <div className="field"><label>Initial Hard SL (x ATR)</label><input type="number" step={0.2} value={fInitSl} onChange={(e) => setFInitSl(Number(e.target.value))} /></div>
                  <div className="field"><label>Max Hard SL Cap (%)</label><input type="number" step={0.5} value={fMaxSl} onChange={(e) => setFMaxSl(Number(e.target.value))} /></div>
                </div>
                <div className="grid2">
                  <div className="field"><label>Break-Even (x ATR)</label><input type="number" step={0.2} value={fBe} onChange={(e) => setFBe(Number(e.target.value))} /></div>
                  <div className="field"><label>Trailing SL (x ATR)</label><input type="number" step={0.2} value={fTrail} onChange={(e) => setFTrail(Number(e.target.value))} /></div>
                </div>
              </>
            )}
            <div className="field"><label>Margin Per Coin (%)</label><input type="number" min={5} max={32} value={fAlloc} onChange={(e) => setFAlloc(Number(e.target.value))} /></div>
            <div className="row" style={{ marginTop: 12 }}>
              {isPaper && (
                <button className="btn btn-danger" onClick={async () => { await apiCall("/api/reset-paper", "POST", {}); setOpenModal(null); }}>
                  Reset $1k
                </button>
              )}
              <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
              <button
                className="btn btn-cyan"
                onClick={async () => {
                  const symbols = fSyms.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean).slice(0, 3);
                  await apiCall("/api/settings", "POST", {
                    symbols, timeframe: fTf, leverage: fLev, revThreshMult: fRev, atrLength: fAtr,
                    exitMode: fExitMode, emergencySlPct: fEmergSl,
                    initialSlAtr: fInitSl, maxHardSlPct: fMaxSl, breakevenAtr: fBe, trailAtr: fTrail, allocPct: fAlloc,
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
