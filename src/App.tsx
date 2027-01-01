import React, { useEffect, useRef, useState } from "react";

const CONN_STORAGE = "astra_railway_conn_v1";
type TradeMode = "paper" | "demo" | "live";
type Side = "long" | "short";

interface CandleBar { ts: number; o: number; h: number; l: number; c: number; v: number; }
interface AgentVote { id: string; vote: number; }
interface MarketSnapshot { lastPx: number; rsi: number; atrPct: number; volRatio: number; side: Side; quantConsensus: number; agents: AgentVote[]; }
interface OpenPosition {
  instId: string; side: Side; sz: number; ctVal: number; marginUsed: number;
  entryPx: number; slPx: number; tpPx: number; beLocked: boolean; consensus: number;
}
interface TradeHistoryItem {
  id: string; instId: string; side: Side; entryPx: number; exitPx: number;
  pnl: number; roePct: number; reason: string; closedAt: number;
}
interface ServerState {
  settings: { mode: TradeMode; groqModel: string; useAi: boolean; tgEnabled: boolean; symbols: string[]; leverage: number; maxPositions: number; allocPct: number; minConsensus: number; dailySignalTarget: number; dailyMaxLossPct: number; };
  paused: boolean; uptimeSec: number; scans: number; scansPerSec: number; wins: number; losses: number; streak: number;
  dailySignals: number; dailyBlocked: number; realizedPnl: number; totalEquity?: number; availBalance?: number;
  totalPnl?: number; totalPnlPct?: number; maxDdPct: number;
  activeVerdict?: { sym: string; verdict: string; consensus: number; reason: string; agents: AgentVote[] };
  topSignals?: Array<{ sym: string; side: Side; consensus: number; rsi: number; vol: number }>;
  marketData: Record<string, MarketSnapshot>;
  positions: Record<string, OpenPosition>;
  tradeHistory?: TradeHistoryItem[]; logs: string[];
}

const fmtPx = (v: unknown): string => {
  const num = Number(v);
  if (!Number.isFinite(num) || num === 0) return "0.00";
  const abs = Math.abs(num);
  if (abs < 0.0001) return num.toFixed(9);
  if (abs < 0.01) return num.toFixed(6);
  if (abs < 10) return num.toFixed(4);
  return num.toFixed(2);
};
const n = (v: unknown, d = 2): string => (Number.isFinite(Number(v)) ? Number(v).toFixed(d) : (0).toFixed(d));

const cleanUrl = (u: string) => {
  let t = u.trim().replace(/\/+$/, "");
  if (t && !/^https?:\/\//i.test(t)) t = `https://${t}`;
  return t;
};

const APP_CSS = `
:root{--bg:#040812;--card:#0a111f;--card2:#0f192d;--border:#1a2944;--cyan:#19e3f5;--teal:#10b981;--red:#f43f5e;--amber:#f59e0b;--text:#e2e8f0;--muted:#64748b}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;padding:env(safe-area-inset-top) 10px calc(18px + env(safe-area-inset-bottom)) 10px;background:radial-gradient(circle at top center,#0c182e 0%,var(--bg) 60%);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,monospace;font-size:12.5px;overflow-x:hidden}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.card{background:linear-gradient(180deg,rgba(14,22,40,.94) 0%,rgba(7,12,24,.98) 100%);border:1px solid var(--border);border-radius:14px;padding:12px;margin-bottom:10px}
.brand{display:flex;align-items:center;gap:7px;font-weight:800;font-size:16px}
.badge{background:rgba(25,227,245,.12);border:1px solid rgba(25,227,245,.35);color:var(--cyan);padding:3px 7px;border-radius:7px;font-size:10px;font-weight:700}
.equity-val{font-size:28px;font-weight:800;letter-spacing:-.5px}
.btn{border:1px solid var(--border);background:var(--card2);color:var(--text);border-radius:9px;padding:7px 10px;font-weight:700;font-size:11.5px;cursor:pointer}
.btn-xs{padding:4px 7px;font-size:10px;border-radius:6px}
.btn-cyan{border-color:rgba(25,227,245,.45);color:var(--cyan);background:rgba(25,227,245,.12)}
.btn-buy{border-color:rgba(16,185,129,.55);color:#34d399;background:rgba(16,185,129,.16);flex:1;padding:10px}
.btn-sell{border-color:rgba(244,63,94,.55);color:#fb7185;background:rgba(244,63,94,.16);flex:1;padding:10px}
.btn-danger{border-color:rgba(244,63,94,.45);color:#fb7185;background:rgba(244,63,94,.1);padding:4px 8px;font-size:10.5px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px}
.stat-box{background:var(--card);border:1px solid var(--border);border-radius:11px;padding:9px 10px}
.stat-lbl{font-size:9.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.6px}
.stat-num{font-size:17px;font-weight:800;margin-top:3px}
.verdict-pill{padding:10px;border-radius:10px;text-align:center;font-weight:900;font-size:16px;letter-spacing:1px;margin:6px 0}
.v-buy{background:rgba(16,185,129,.18);border:1px solid var(--teal);color:#34d399}
.v-sell{background:rgba(244,63,94,.18);border:1px solid var(--red);color:#fb7185}
.v-block{background:rgba(245,158,11,.15);border:1px solid var(--amber);color:#fbbf24}
canvas#wheelCanvas{width:100%;height:260px;display:block}
canvas#priceChart{width:100%;height:245px;display:block;border-radius:10px;background:#040811;border:1px solid #162238;touch-action:none}
.sheet-row{display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid #111c30;font-size:10.5px}
.pos-green{color:var(--teal)}.neg-red{color:var(--red)}
.err-box{background:rgba(244,63,94,.15);border:1px solid var(--red);color:#fda4af;border-radius:8px;padding:8px;font-size:11px;margin-bottom:10px}
.modal-bg{position:fixed;inset:0;background:rgba(2,6,14,.84);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:14px;z-index:50}
.modal{width:100%;max-width:440px;max-height:88vh;overflow-y:auto;background:#0b1220;border:1px solid #233554;border-radius:16px;padding:16px}
.modal h3{margin:0 0 12px;font-size:16px;color:var(--cyan)}
.field{margin-bottom:10px}.field label{display:block;font-size:11px;color:var(--muted);margin-bottom:4px}
.field input,.field select{width:100%;padding:9px 10px;border-radius:9px;background:#060b14;border:1px solid #223250;color:var(--text);font-size:13px}
`;

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: string | null }> {
  constructor(props: { children: React.ReactNode }) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(err: Error) { return { error: err?.message || String(err) }; }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 20, background: "#040812", color: "#e2e8f0", minHeight: "100vh", fontFamily: "monospace" }}>
          <h3 style={{ color: "#f43f5e" }}>UI Recovery</h3><p>{this.state.error}</p>
          <button className="btn btn-cyan" onClick={() => { localStorage.removeItem(CONN_STORAGE); window.location.reload(); }}>Reload</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function AstraDesk() {
  const [serverUrl, setServerUrl] = useState<string>(() => {
    try { return cleanUrl(JSON.parse(localStorage.getItem(CONN_STORAGE) || "{}").serverUrl || ""); } catch { return ""; }
  });
  const [serverPin, setServerPin] = useState<string>(() => {
    try { return JSON.parse(localStorage.getItem(CONN_STORAGE) || "{}").serverPin || ""; } catch { return ""; }
  });
  const [srv, setSrv] = useState<ServerState | null>(null);
  const [connStatus, setConnStatus] = useState<"connected" | "offline" | "unset">("unset");
  const [connError, setConnError] = useState<string>("");
  const [selectedSymbol, setSelectedSymbol] = useState<string>("DOGE-USDT-SWAP");
  const [chartTf, setChartTf] = useState<"1m" | "5m" | "15m">("1m");
  const [candles, setCandles] = useState<CandleBar[]>([]);
  const [hoverInfo, setHoverInfo] = useState("Drag pan • Pinch or H+/V+ zoom");
  const [openModal, setOpenModal] = useState<null | "keys" | "tg" | "settings">(null);
  const [modalErr, setModalErr] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);

  const wheelRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<HTMLCanvasElement | null>(null);
  const srvRef = useRef<ServerState | null>(null);
  const selSymRef = useRef(selectedSymbol);
  srvRef.current = srv; selSymRef.current = selectedSymbol;

  const viewRef = useRef({ visibleCount: 42, rightOffset: 0, yZoom: 1.0, yPanPct: 0 });
  const touchRef = useRef({ mode: "none" as "none" | "pan" | "pinch", x0: 0, y0: 0, dist0: 0, right0: 0, panY0: 0, vis0: 42, yz0: 1.0 });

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
  const [fMaxPos, setFMaxPos] = useState(2);
  const [fAlloc, setFAlloc] = useState(45);
  const [fMinCons, setFMinCons] = useState(0.70);
  const [fDailyLoss, setFDailyLoss] = useState(8.0);

  async function apiCall(path: string, method: "GET" | "POST" = "GET", body?: Record<string, any>, overrideUrl?: string, overridePin?: string) {
    const base = cleanUrl(overrideUrl ?? serverUrl);
    if (!base) { setConnStatus("unset"); throw new Error("Railway URL is empty. Enter it in 🔑."); }
    const pin = overridePin ?? serverPin;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (pin) headers["x-astra-pin"] = pin;
    const res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.state) {
      setSrv(data.state);
      const list = data.state?.settings?.symbols;
      if (Array.isArray(list) && list.length && !list.includes(selSymRef.current)) {
        setSelectedSymbol(list[0]);
      }
    }
    setConnStatus("connected");
    setConnError("");
    return data;
  }

  useEffect(() => {
    const poll = async () => {
      if (!cleanUrl(serverUrl)) { setConnStatus("unset"); return; }
      try { await apiCall("/api/state", "GET"); }
      catch (e: any) { setConnStatus("offline"); setConnError(e?.message || "Unreachable"); }
    };
    poll();
    const t = setInterval(poll, 2500);
    return () => clearInterval(t);
  }, [serverUrl, serverPin]);

  useEffect(() => {
    const loadC = async () => {
      const base = cleanUrl(serverUrl);
      if (!base) return;
      try {
        const headers: Record<string, string> = {};
        if (serverPin) headers["x-astra-pin"] = serverPin;
        const res = await fetch(`${base}/api/candles?instId=${encodeURIComponent(selectedSymbol)}&bar=${chartTf}`, { headers });
        const data = await res.json();
        if (data.ok && Array.isArray(data.candles)) setCandles(data.candles);
      } catch {}
    };
    loadC();
    const ct = setInterval(loadC, 4000);
    return () => clearInterval(ct);
  }, [selectedSymbol, chartTf, serverUrl, serverPin]);

  useEffect(() => {
    let raf = 0;
    const drawWheel = (t: number) => {
      const canvas = wheelRef.current, st = srvRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const w = canvas.width, h = canvas.height, cx = w / 2, cy = h / 2;
          ctx.clearRect(0, 0, w, h);
          [44, 78, 108].forEach((r, idx) => {
            ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.strokeStyle = idx === 1 ? "rgba(168,85,247,0.3)" : "rgba(25,227,245,0.16)";
            ctx.lineWidth = 1.2; ctx.stroke();
          });
          const selMd = st?.marketData?.[selSymRef.current];
          const agents = selMd?.agents ? [...selMd.agents, { id: "AI", vote: st?.settings?.useAi ? 1 : 0 }] : [
            "EMA","MACD","RSI","VOL","BRK","BODY","SPR","ATR","HTF","AI"
          ].map((id) => ({ id, vote: 0 }));

          agents.forEach((a, idx) => {
            const ang = (idx / agents.length) * Math.PI * 2 + t * 0.0003;
            const x = cx + Math.cos(ang) * 96, y = cy + Math.sin(ang) * 96;
            const col = a.vote > 0 ? "#10b981" : a.vote < 0 ? "#f43f5e" : "#64748b";
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y);
            ctx.strokeStyle = a.vote !== 0 ? col + "55" : "rgba(100,116,139,0.2)"; ctx.stroke();
            ctx.beginPath(); ctx.arc(x, y, 15, 0, Math.PI * 2);
            ctx.fillStyle = "#060c18"; ctx.fill();
            ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
            ctx.fillStyle = "#e2e8f0"; ctx.font = "bold 8px monospace";
            ctx.textAlign = "center"; ctx.textBaseline = "middle";
            ctx.fillText(a.id, x, y);
          });

          const v = st?.activeVerdict;
          ctx.beginPath(); ctx.arc(cx, cy, 34, 0, Math.PI * 2);
          ctx.fillStyle = "#040812"; ctx.fill();
          ctx.strokeStyle = v?.verdict === "BUY" ? "#10b981" : v?.verdict === "SELL" ? "#f43f5e" : "#19e3f5";
          ctx.lineWidth = 2.4; ctx.stroke();
          ctx.fillStyle = "#19e3f5"; ctx.font = "bold 12px monospace"; ctx.textAlign = "center";
          ctx.fillText(n(v?.consensus ?? selMd?.quantConsensus ?? 0, 2), cx, cy - 5);
          ctx.fillStyle = "#94a3b8"; ctx.font = "bold 8.5px monospace";
          ctx.fillText("CONSENSUS", cx, cy + 10);
        }
      }
      raf = requestAnimationFrame(drawWheel);
    };
    raf = requestAnimationFrame(drawWheel);
    return () => cancelAnimationFrame(raf);
  }, []);

  function drawChart() {
    const canvas = chartRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!candles.length) {
      ctx.fillStyle = "#64748b"; ctx.font = "12px monospace"; ctx.textAlign = "center";
      ctx.fillText("Loading live OKX candlesticks...", w / 2, h / 2); return;
    }

    const v = viewRef.current, vis = Math.max(12, Math.min(candles.length, Math.round(v.visibleCount)));
    const rightOff = Math.max(0, Math.min(Math.max(0, candles.length - vis), Math.round(v.rightOffset)));
    const slice = candles.slice(Math.max(0, candles.length - rightOff - vis), candles.length - rightOff);
    const padR = 64, padL = 6, padT = 20, padB = 18, cw = w - padL - padR, ch = h - padT - padB;

    let minP = Infinity, maxP = -Infinity;
    for (const b of slice) { if (b.l < minP) minP = b.l; if (b.h > maxP) maxP = b.h; }
    const pos = srv?.positions?.[selectedSymbol];
    if (pos) { minP = Math.min(minP, pos.slPx, pos.tpPx); maxP = Math.max(maxP, pos.slPx, pos.tpPx); }

    const mid = (maxP + minP) / 2, span = Math.max(maxP - minP, mid * 0.002) / Math.max(0.3, Math.min(4.0, v.yZoom));
    const pMin = mid - span * 0.6 + v.yPanPct * span, pMax = mid + span * 0.6 + v.yPanPct * span;
    const toY = (px: number) => padT + ((pMax - px) / (pMax - pMin)) * ch;

    ctx.strokeStyle = "#111c30"; ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const y = padT + (g / 4) * ch;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillStyle = "#64748b"; ctx.font = "9.5px monospace"; ctx.textAlign = "left";
      ctx.fillText(fmtPx(pMax - (g / 4) * (pMax - pMin)), w - padR + 4, y + 3);
    }

    if (pos) {
      const line = (px: number, col: string, lbl: string) => {
        const y = toY(px); if (y < padT - 4 || y > h - padB + 4) return;
        ctx.strokeStyle = col; ctx.lineWidth = 1.3; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = col; ctx.font = "bold 9px monospace"; ctx.textAlign = "left"; ctx.fillText(lbl, padL + 4, y - 3);
      };
      line(pos.tpPx, "#10b981", `TP ${fmtPx(pos.tpPx)}`);
      line(pos.entryPx, "#19e3f5", `ENTRY ${fmtPx(pos.entryPx)}`);
      line(pos.slPx, "#f43f5e", `SL ${fmtPx(pos.slPx)}`);
    }

    const stepX = cw / slice.length, bodyW = Math.max(2, stepX * 0.65);
    slice.forEach((b, idx) => {
      const x = padL + idx * stepX + stepX / 2, col = b.c >= b.o ? "#10b981" : "#f43f5e";
      ctx.strokeStyle = col; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x, toY(b.h)); ctx.lineTo(x, toY(b.l)); ctx.stroke();
      ctx.fillStyle = col;
      ctx.fillRect(x - bodyW / 2, Math.min(toY(b.o), toY(b.c)), bodyW, Math.max(1.5, Math.abs(toY(b.c) - toY(b.o))));
    });

    const livePx = srv?.marketData?.[selectedSymbol]?.lastPx || slice[slice.length - 1].c;
    const ly = toY(livePx);
    if (ly >= padT && ly <= h - padB) {
      ctx.fillStyle = "#19e3f5"; ctx.fillRect(w - padR + 2, ly - 8, padR - 4, 16);
      ctx.fillStyle = "#040812"; ctx.font = "bold 9px monospace"; ctx.textAlign = "left";
      ctx.fillText(fmtPx(livePx), w - padR + 4, ly + 3);
    }
  }
  useEffect(() => { drawChart(); }, [candles, srv, selectedSymbol]);

  const onTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const v = viewRef.current;
    if (e.touches.length === 1) touchRef.current = { mode: "pan", x0: e.touches[0].clientX, y0: e.touches[0].clientY, dist0: 0, right0: v.rightOffset, panY0: v.yPanPct, vis0: v.visibleCount, yz0: v.yZoom };
    else if (e.touches.length === 2) touchRef.current = { mode: "pinch", x0: 0, y0: 0, dist0: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), right0: v.rightOffset, panY0: v.yPanPct, vis0: v.visibleCount, yz0: v.yZoom };
  };
  const onTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const tr = touchRef.current, v = viewRef.current;
    if (tr.mode === "pan" && e.touches.length === 1) {
      v.rightOffset = Math.max(0, Math.min(Math.max(0, candles.length - 12), tr.right0 + (e.touches[0].clientX - tr.x0) / 6));
      v.yPanPct = Math.max(-1.5, Math.min(1.5, tr.panY0 + (e.touches[0].clientY - tr.y0) / 220));
      drawChart();
    } else if (tr.mode === "pinch" && e.touches.length === 2 && tr.dist0 > 10) {
      const sc = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY) / tr.dist0;
      v.visibleCount = Math.max(12, Math.min(100, tr.vis0 / sc));
      v.yZoom = Math.max(0.4, Math.min(3.5, tr.yz0 * (0.7 + 0.3 * sc)));
      drawChart();
    }
  };

  const st = srv, s = st?.settings, isPaper = (s?.mode || "paper") === "paper";
  const eq = Number(st?.totalEquity ?? 1000), totalPnl = Number(st?.totalPnl ?? 0), totalPnlPct = Number(st?.totalPnlPct ?? 0);
  const totTrades = Number(st?.wins || 0) + Number(st?.losses || 0), winRate = totTrades ? Math.round((Number(st?.wins || 0) / totTrades) * 100) : 0;
  const v = st?.activeVerdict;
  const syms = Array.isArray(s?.symbols) && s.symbols.length ? s.symbols : ["DOGE-USDT-SWAP", "PEPE-USDT-SWAP", "WIF-USDT-SWAP"];
  const posList = Object.values(st?.positions || {});
  const histList = Array.isArray(st?.tradeHistory) ? st!.tradeHistory! : [];
  const shortBase = selectedSymbol.split("-")[0];

  return (
    <>
      <style>{APP_CSS}</style>
      <div className="row" style={{ padding: "6px 2px" }}>
        <div className="brand"><span>⚡ OKX <span className="astra-txt">Astra Desk</span></span><span className="badge mono">10-AGENT AI</span></div>
        <span className="badge mono">{s?.leverage || 5}x • 2.2R TP</span>
      </div>

      <div className="row mono" style={{ fontSize: 10.5, color: "var(--muted)", marginBottom: 8 }}>
        <span>{connStatus === "connected" ? "🟢 RAILWAY 24/7" : connStatus === "unset" ? "⚠️ SET URL" : "🟠 OFFLINE"} • {(s?.mode || "PAPER").toUpperCase()} • GROQ {s?.useAi ? "ON" : "OFF"} • TG {s?.tgEnabled ? "ON" : "OFF"}</span>
        <span>{st?.dailySignals || 0}/{s?.dailySignalTarget || 300} SIG</span>
      </div>

      {connStatus !== "connected" && (
        <div className="card" style={{ borderColor: "#f59e0b" }}>
          <div className="row">
            <span className="mono" style={{ fontSize: 11, color: "#fbbf24" }}>{connError || "Enter your Railway URL in 🔑"}</span>
            <button className="btn btn-cyan" onClick={() => { setModalErr(""); setFUrl(serverUrl); setFPin(serverPin); setOpenModal("keys"); }}>Connect</button>
          </div>
        </div>
      )}

      <div className="card">
        <div className="row">
          <div>
            <div className="equity-val mono">${n(eq, 2)}</div>
            <div className="mono" style={{ fontSize: 11, marginTop: 2 }}>
              <span className={totalPnl >= 0 ? "pos-green" : "neg-red"}>{totalPnl >= 0 ? "+" : ""}${n(totalPnl, 2)} ({n(totalPnlPct, 2)}%)</span>
              <span style={{ color: "var(--muted)", marginLeft: 8 }}>WIN {winRate}% • STRK {st?.streak || 0}</span>
            </div>
          </div>
          <div className="row" style={{ gap: 5 }}>
            <button className="btn" onClick={() => apiCall("/api/pause", "POST", { paused: !st?.paused }).catch(() => {})}>{st?.paused ? "▶" : "||"}</button>
            <button className="btn" onClick={() => { setModalErr(""); setFUrl(serverUrl); setFPin(serverPin); if (s) { setFMode(s.mode); setFGroqModel(s.groqModel); setFUseAi(s.useAi); } setOpenModal("keys"); }}>🔑</button>
            <button className="btn" onClick={() => { setModalErr(""); if (s) setFTgOn(s.tgEnabled); setOpenModal("tg"); }}>✈️</button>
            <button className="btn" onClick={() => { setModalErr(""); if (s) { setFLev(s.leverage); setFMaxPos(s.maxPositions); setFAlloc(s.allocPct); setFMinCons(s.minConsensus); setFDailyLoss(s.dailyMaxLossPct); } setOpenModal("settings"); }}>⚙️</button>
          </div>
        </div>
      </div>

      <div className="grid3">
        <div className="stat-box"><div className="stat-lbl">Signals/Day</div><div className="stat-num mono">{st?.dailySignals || 0}<span style={{ fontSize: 11, color: "var(--muted)" }}>/300</span></div></div>
        <div className="stat-box"><div className="stat-lbl">Blocked</div><div className="stat-num mono" style={{ color: "var(--amber)" }}>{st?.dailyBlocked || 0}</div></div>
        <div className="stat-box"><div className="stat-lbl">Open Pos</div><div className="stat-num mono" style={{ color: "var(--cyan)" }}>{posList.length}/{s?.maxPositions || 2}</div></div>
      </div>

      <div className="card">
        <div className="row mono" style={{ fontSize: 11, marginBottom: 4 }}>
          <span style={{ color: "var(--cyan)", fontWeight: 800 }}>ASTRA WHEEL • 10 AGENTS</span>
          <span style={{ color: "var(--muted)" }}>{st?.scansPerSec || 0} coins/s • {v?.sym?.replace("-SWAP", "") || "--"}</span>
        </div>
        <canvas ref={wheelRef} id="wheelCanvas" width={360} height={260} />
        <div className={`verdict-pill mono ${v?.verdict === "BUY" ? "v-buy" : v?.verdict === "SELL" ? "v-sell" : "v-block"}`}>
          {v?.verdict || "SCAN"} • {v?.sym?.replace("-SWAP", "") || ""} ({n(v?.consensus, 2)})
        </div>
        <div className="mono" style={{ fontSize: 11, color: "var(--muted)", textAlign: "center" }}>{v?.reason || "Evaluating 30 OKX perpetual pairs..."}</div>
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 6 }}>
          <select value={selectedSymbol} onChange={(e) => { setSelectedSymbol(e.target.value); viewRef.current = { visibleCount: 42, rightOffset: 0, yZoom: 1, yPanPct: 0 }; }}
            style={{ background: "#060b14", color: "#19e3f5", border: "1px solid #1a2742", borderRadius: 8, padding: "5px 8px", fontWeight: 800, fontSize: 12 }}>
            {syms.map((sym) => <option key={sym} value={sym}>{sym.replace("-SWAP", "")} {st?.positions?.[sym] ? "⚡" : ""} {st?.marketData?.[sym] ? `($${fmtPx(st.marketData[sym].lastPx)})` : ""}</option>)}
          </select>
          <div className="row" style={{ gap: 4 }}>
            {(["1m", "5m", "15m"] as const).map((tf) => <button key={tf} className={`btn btn-xs ${chartTf === tf ? "btn-cyan" : ""}`} onClick={() => setChartTf(tf)}>{tf}</button>)}
          </div>
        </div>
        <div className="row mono" style={{ fontSize: 10, color: "var(--muted)", marginBottom: 5 }}>
          <span>{hoverInfo}</span>
          <div className="row" style={{ gap: 3 }}>
            <button className="btn btn-xs" onClick={() => { viewRef.current.visibleCount = Math.max(12, viewRef.current.visibleCount * 0.75); drawChart(); }}>H+</button>
            <button className="btn btn-xs" onClick={() => { viewRef.current.visibleCount = Math.min(100, viewRef.current.visibleCount * 1.3); drawChart(); }}>H-</button>
            <button className="btn btn-xs" onClick={() => { viewRef.current.yZoom = Math.min(3.5, viewRef.current.yZoom * 1.25); drawChart(); }}>V+</button>
            <button className="btn btn-xs" onClick={() => { viewRef.current.yZoom = Math.max(0.4, viewRef.current.yZoom * 0.8); drawChart(); }}>V-</button>
            <button className="btn btn-xs btn-cyan" onClick={() => { viewRef.current = { visibleCount: 42, rightOffset: 0, yZoom: 1, yPanPct: 0 }; drawChart(); }}>↺</button>
          </div>
        </div>
        <canvas ref={chartRef} id="priceChart" width={370} height={245} onTouchStart={onTouchStart} onTouchMove={onTouchMove}
          onClick={(e) => {
            if (!candles.length) return;
            const rect = e.currentTarget.getBoundingClientRect(), relX = (e.clientX - rect.left) / Math.max(1, rect.width - 64);
            const vw = viewRef.current, vis = Math.max(12, Math.min(candles.length, Math.round(vw.visibleCount))), rOff = Math.max(0, Math.min(candles.length - vis, Math.round(vw.rightOffset)));
            const b = candles[Math.max(0, Math.min(candles.length - 1, Math.max(0, candles.length - rOff - vis) + Math.floor(relX * vis)))];
            if (b) setHoverInfo(`O:${fmtPx(b.o)} H:${fmtPx(b.h)} L:${fmtPx(b.l)} C:${fmtPx(b.c)}`);
          }} />
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn btn-buy" onClick={() => apiCall("/api/trade", "POST", { symbol: selectedSymbol, side: "long" }).catch((e) => setConnError(e.message))}>BUY {shortBase}</button>
          <button className="btn btn-sell" onClick={() => apiCall("/api/trade", "POST", { symbol: selectedSymbol, side: "short" }).catch((e) => setConnError(e.message))}>SELL {shortBase}</button>
        </div>
      </div>

      {posList.length > 0 && (
        <div className="card">
          <div className="row" style={{ marginBottom: 6 }}>
            <span className="mono" style={{ color: "var(--cyan)", fontWeight: 800 }}>ACTIVE POSITIONS ({posList.length})</span>
            <button className="btn btn-danger" onClick={() => apiCall("/api/close", "POST", { all: true }).catch(() => {})}>CLOSE ALL</button>
          </div>
          {posList.map((p) => {
            const curPx = st?.marketData?.[p.instId]?.lastPx || p.entryPx;
            const uPnl = (p.side === "long" ? 1 : -1) * (curPx - p.entryPx) * p.sz * p.ctVal;
            const roe = p.marginUsed > 0 ? (uPnl / p.marginUsed) * 100 : 0;
            return (
              <div key={p.instId} style={{ background: "#070e1d", border: "1px solid #1b2c4b", borderRadius: 10, padding: 9, marginTop: 6 }}>
                <div className="row">
                  <span><b className={p.side === "long" ? "pos-green" : "neg-red"}>{p.side.toUpperCase()}</b> <b>{p.instId}</b></span>
                  <button className="btn btn-danger" onClick={() => apiCall("/api/close", "POST", { symbol: p.instId }).catch(() => {})}>CLOSE</button>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 4 }}>
                  <span>Entry: {fmtPx(p.entryPx)}</span>
                  <span className={uPnl >= 0 ? "pos-green" : "neg-red"}>{uPnl >= 0 ? "+" : ""}${n(uPnl, 2)} ({n(roe, 1)}%)</span>
                </div>
                <div className="row mono" style={{ fontSize: 10.5, marginTop: 3, color: "var(--cyan)" }}>
                  <span>TP: {fmtPx(p.tpPx)}</span>
                  <span>SL: {fmtPx(p.slPx)} {p.beLocked ? "🔒" : ""}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="card">
        <div className="row" style={{ marginBottom: 6 }}>
          <span className="mono" style={{ color: "var(--cyan)", fontWeight: 800 }}>$ tail -f sheet.log</span>
          <span className="mono" style={{ fontSize: 10.5, color: "var(--muted)" }}>{histList.length} Trades</span>
        </div>
        {histList.length === 0 ? <div className="mono" style={{ color: "var(--muted)", fontSize: 11 }}>Waiting for first high-consensus execution...</div> : (
          <div style={{ maxHeight: 220, overflowY: "auto" }}>
            {histList.map((h) => (
              <div key={h.id} className="sheet-row mono" onClick={() => setSelectedSymbol(h.instId)}>
                <span><b className={h.side === "long" ? "pos-green" : "neg-red"}>{h.side === "long" ? "BUY" : "SELL"}</b> {h.instId.replace("-SWAP", "")}</span>
                <span style={{ color: "var(--muted)" }}>{fmtPx(h.entryPx)}→{fmtPx(h.exitPx)}</span>
                <span className={h.pnl >= 0 ? "pos-green" : "neg-red"} style={{ fontWeight: 800 }}>{h.pnl >= 0 ? "+" : ""}${n(h.pnl, 2)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {openModal === "keys" && (
        <div className="modal-bg open"><div className="modal">
          <h3>🔑 Railway & OKX Keys</h3>
          {modalErr && <div className="err-box mono">{modalErr}</div>}
          <div className="field"><label>Railway URL</label><input type="text" placeholder="https://okx-ai-trader-pro-production.up.railway.app" value={fUrl} onChange={(e) => setFUrl(e.target.value)} /></div>
          <div className="field"><label>PIN (if ASTRA_PIN set)</label><input type="password" value={fPin} onChange={(e) => setFPin(e.target.value)} /></div>
          <div className="field"><label>Mode</label><select value={fMode} onChange={(e) => setFMode(e.target.value as TradeMode)}><option value="paper">PAPER</option><option value="demo">OKX DEMO</option><option value="live">OKX LIVE</option></select></div>
          <div className="field"><label>OKX Key (blank = keep)</label><input type="password" value={fOkxKey} onChange={(e) => setFOkxKey(e.target.value)} /></div>
          <div className="field"><label>OKX Secret</label><input type="password" value={fOkxSec} onChange={(e) => setFOkxSec(e.target.value)} /></div>
          <div className="field"><label>OKX Passphrase</label><input type="password" value={fOkxPass} onChange={(e) => setFOkxPass(e.target.value)} /></div>
          <div className="field"><label>Groq API Key</label><input type="password" value={fGroqKey} onChange={(e) => setFGroqKey(e.target.value)} /></div>
          <div className="field"><label>Groq Model</label><input type="text" value={fGroqModel} onChange={(e) => setFGroqModel(e.target.value)} /></div>
          <div className="field"><label>Groq AI Confirmation</label><select value={String(fUseAi)} onChange={(e) => setFUseAi(e.target.value === "true")}><option value="true">ON</option><option value="false">OFF</option></select></div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
            <button className="btn btn-cyan" disabled={saving} onClick={async () => {
              const u = cleanUrl(fUrl);
              if (!u) { setModalErr("Please enter your Railway URL."); return; }
              setSaving(true); setModalErr("");
              try {
                localStorage.setItem(CONN_STORAGE, JSON.stringify({ serverUrl: u, serverPin: fPin }));
                setServerUrl(u); setServerPin(fPin);
                await apiCall("/api/keys", "POST", { mode: fMode, okxKey: fOkxKey, okxSecret: fOkxSec, okxPass: fOkxPass, groqKey: fGroqKey, groqModel: fGroqModel, useAi: fUseAi }, u, fPin);
                setOpenModal(null);
              } catch (e: any) {
                setModalErr(e?.message || "Failed to connect to Railway.");
              } finally { setSaving(false); }
            }}>{saving ? "Saving..." : "Save & Connect"}</button>
          </div>
        </div></div>
      )}

      {openModal === "tg" && (
        <div className="modal-bg open"><div className="modal">
          <h3>✈️ Telegram Alerts</h3>
          {modalErr && <div className="err-box mono">{modalErr}</div>}
          <div className="field"><label>Enabled</label><select value={String(fTgOn)} onChange={(e) => setFTgOn(e.target.value === "true")}><option value="false">OFF</option><option value="true">ON</option></select></div>
          <div className="field"><label>Bot Token</label><input type="password" value={fTgToken} onChange={(e) => setFTgToken(e.target.value)} /></div>
          <div className="field"><label>Chat ID</label><input type="text" value={fTgChat} onChange={(e) => setFTgChat(e.target.value)} /></div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn" disabled={saving} onClick={async () => {
              setSaving(true); setModalErr("");
              try { await apiCall("/api/telegram", "POST", { tgEnabled: true, tgToken: fTgToken, tgChatId: fTgChat, test: true }); }
              catch (e: any) { setModalErr(e?.message || "Test failed."); } finally { setSaving(false); }
            }}>Test</button>
            <button className="btn" onClick={() => setOpenModal(null)}>Close</button>
            <button className="btn btn-cyan" disabled={saving} onClick={async () => {
              setSaving(true); setModalErr("");
              try { await apiCall("/api/telegram", "POST", { tgEnabled: fTgOn, tgToken: fTgToken, tgChatId: fTgChat }); setOpenModal(null); }
              catch (e: any) { setModalErr(e?.message || "Save failed."); } finally { setSaving(false); }
            }}>{saving ? "Saving..." : "Save"}</button>
          </div>
        </div></div>
      )}

      {openModal === "settings" && (
        <div className="modal-bg open"><div className="modal">
          <h3>⚙️ 10-Agent Desk Settings</h3>
          {modalErr && <div className="err-box mono">{modalErr}</div>}
          <div className="grid2">
            <div className="field"><label>Leverage</label><input type="number" min={1} max={20} value={fLev} onChange={(e) => setFLev(Number(e.target.value))} /></div>
            <div className="field"><label>Margin/Trade (%)</label><input type="number" min={10} max={95} value={fAlloc} onChange={(e) => setFAlloc(Number(e.target.value))} /></div>
          </div>
          <div className="grid2">
            <div className="field"><label>Max Concurrent</label><input type="number" min={1} max={4} value={fMaxPos} onChange={(e) => setFMaxPos(Number(e.target.value))} /></div>
            <div className="field"><label>Min Consensus (0.5-0.95)</label><input type="number" step={0.05} min={0.5} max={0.95} value={fMinCons} onChange={(e) => setFMinCons(Number(e.target.value))} /></div>
          </div>
          <div className="field"><label>Daily Loss Halt (%)</label><input type="number" step={0.5} min={2} max={30} value={fDailyLoss} onChange={(e) => setFDailyLoss(Number(e.target.value))} /></div>
          <div className="row" style={{ marginTop: 12 }}>
            {isPaper && <button className="btn btn-danger" disabled={saving} onClick={async () => {
              setSaving(true); setModalErr("");
              try { await apiCall("/api/reset-paper", "POST", {}); setOpenModal(null); }
              catch (e: any) { setModalErr(e?.message || "Reset failed."); } finally { setSaving(false); }
            }}>Reset $1k</button>}
            <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
            <button className="btn btn-cyan" disabled={saving} onClick={async () => {
              setSaving(true); setModalErr("");
              try {
                await apiCall("/api/settings", "POST", { leverage: fLev, maxPositions: fMaxPos, allocPct: fAlloc, minConsensus: fMinCons, dailyMaxLossPct: fDailyLoss });
                setOpenModal(null);
              } catch (e: any) { setModalErr(e?.message || "Failed to save settings."); } finally { setSaving(false); }
            }}>{saving ? "Saving..." : "Save"}</button>
          </div>
        </div></div>
      )}
    </>
  );
}

export default function App() {
  return <ErrorBoundary><AstraDesk /></ErrorBoundary>;
}
