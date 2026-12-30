import React, { useEffect, useRef, useState } from "react";

const CONN_STORAGE = "astra_railway_conn_v1";
type TradeMode = "paper" | "demo" | "live";
type StrategyType = "auto_grid" | "quant_trend";
type Side = "long" | "short";

interface CandleBar { ts: number; o: number; h: number; l: number; c: number; v: number; }
interface MarketSnapshot { rsi: number; adx15: number; lastPx: number; crosses: number; gridScore: number; gridSide: Side; }
interface GridLevel { idx: number; buyPx: number; sellPx: number; status: string; entryFill: number; }
interface ActiveGrid {
  instId: string; side: Side; phase: "waiting_entry" | "active";
  lower: number; upper: number; bestEntryPx: number; slPx: number;
  gridMarginPct: number; cycles: number; levels: GridLevel[];
}
interface TradeHistoryItem {
  id: string; instId: string; side: Side; entryPx: number; exitPx: number;
  pnl: number; roePct: number; reason: string; closedAt: number;
}
interface ServerState {
  settings: {
    mode: TradeMode; strategyType: StrategyType; groqModel: string; useAi: boolean;
    tgEnabled: boolean; symbols: string[]; leverage: number; maxGrids: number;
    gridBudgetPct: number; allocPct: number; dailyMaxLossPct: number;
  };
  paused: boolean; uptimeSec: number; scans: number; wins: number; losses: number;
  realizedPnl: number; totalEquity?: number; availBalance?: number;
  totalPnl?: number; totalPnlPct?: number; maxDdPct: number;
  marketData: Record<string, MarketSnapshot>;
  topGridCoins?: Array<{ sym: string; side: Side; gridScore: number; adx: number; crosses: number }>;
  grids?: Record<string, ActiveGrid>;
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

const APP_CSS = `
:root{--bg:#05080f;--card:#0b111e;--card2:#0f1729;--border:#1a2742;--cyan:#19e3f5;--teal:#10b981;--red:#f43f5e;--amber:#f59e0b;--text:#e2e8f0;--muted:#64748b}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;padding:env(safe-area-inset-top) 10px calc(18px + env(safe-area-inset-bottom)) 10px;background:radial-gradient(circle at top center,#0c172b 0%,var(--bg) 55%);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,monospace;font-size:13px;overflow-x:hidden}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.card{background:linear-gradient(180deg,rgba(16,25,44,.92) 0%,rgba(9,14,26,.96) 100%);border:1px solid var(--border);border-radius:14px;padding:12px;margin-bottom:10px;box-shadow:0 8px 24px rgba(0,0,0,.35)}
.topbar{padding:8px 2px 6px}
.brand{display:flex;align-items:center;gap:7px;font-weight:800;font-size:17px}
.logo-ring{width:28px;height:28px;border-radius:50%;border:2px solid var(--cyan);display:grid;place-items:center;color:var(--cyan);font-size:11px}
.astra-txt{color:var(--cyan)}
.badge{background:rgba(25,227,245,.12);border:1px solid rgba(25,227,245,.35);color:var(--cyan);padding:3px 7px;border-radius:8px;font-size:10.5px;font-weight:700;white-space:nowrap}
.substatus{font-size:11px;color:var(--muted);display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:4px 0 10px}
.dot-live{width:7px;height:7px;border-radius:50%;background:var(--teal);display:inline-block}
.dot-paused{background:var(--amber)}
.pill-live{color:var(--red);font-weight:700}.pill-paper{color:var(--cyan);font-weight:700}.pill-on{color:var(--teal);font-weight:700}.pill-off{color:var(--muted)}
.equity-val{font-size:28px;font-weight:800;letter-spacing:-.5px}
.controls{display:flex;gap:5px;flex-wrap:nowrap;justify-content:flex-end;flex-shrink:0}
.btn{border:1px solid var(--border);background:var(--card2);color:var(--text);border-radius:10px;padding:7px 10px;font-weight:700;font-size:12px;cursor:pointer}
.btn-sm{padding:6px 9px;font-size:11.5px;min-width:32px}
.btn-xs{padding:4px 7px;font-size:10.5px;border-radius:7px}
.btn-cyan{border-color:rgba(25,227,245,.45);color:var(--cyan);background:rgba(25,227,245,.1)}
.btn-buy{border-color:rgba(16,185,129,.5);color:#34d399;background:rgba(16,185,129,.14);flex:1;padding:10px;font-size:12.5px}
.btn-sell{border-color:rgba(244,63,94,.5);color:#fb7185;background:rgba(244,63,94,.14);flex:1;padding:10px;font-size:12.5px}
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
canvas#priceChart{width:100%;height:260px;display:block;border-radius:10px;background:#040811;border:1px solid #162238;touch-action:none}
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
  constructor(props: { children: React.ReactNode }) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(err: Error) { return { error: err?.message || String(err) }; }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 20, background: "#05080f", color: "#e2e8f0", minHeight: "100vh", fontFamily: "monospace" }}>
          <h3 style={{ color: "#f43f5e" }}>UI Recovery</h3><p>{this.state.error}</p>
          <button style={{ padding: "10px 14px", background: "#0f1729", color: "#19e3f5", border: "1px solid #19e3f5", borderRadius: 8 }}
            onClick={() => { localStorage.removeItem(CONN_STORAGE); window.location.reload(); }}>Reset & Reload</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function AstraDashboard() {
  const [serverUrl, setServerUrl] = useState<string>(() => {
    try { return JSON.parse(localStorage.getItem(CONN_STORAGE) || "{}").serverUrl || ""; } catch { return ""; }
  });
  const [serverPin, setServerPin] = useState<string>(() => {
    try { return JSON.parse(localStorage.getItem(CONN_STORAGE) || "{}").serverPin || ""; } catch { return ""; }
  });
  const [srv, setSrv] = useState<ServerState | null>(null);
  const [connStatus, setConnStatus] = useState<"connected" | "offline" | "unset">("unset");
  const [connError, setConnError] = useState<string>("");
  const [selectedSymbol, setSelectedSymbol] = useState<string>("BTC-USDT-SWAP");
  const [chartTf, setChartTf] = useState<"5m" | "15m" | "1H">("5m");
  const [candles, setCandles] = useState<CandleBar[]>([]);
  const [hoverInfo, setHoverInfo] = useState<string>("Drag pan • Pinch or H+/V+ zoom");
  const [openModal, setOpenModal] = useState<null | "keys" | "tg" | "settings">(null);

  const viewRef = useRef({ visibleCount: 45, rightOffset: 0, yZoom: 1.0, yPanPct: 0 });
  const touchRef = useRef({ mode: "none" as "none" | "pan" | "pinch", x0: 0, y0: 0, dist0: 0, right0: 0, panY0: 0, vis0: 45, yz0: 1.0 });
  const chartCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [fUrl, setFUrl] = useState(serverUrl);
  const [fPin, setFPin] = useState(serverPin);
  const [fMode, setFMode] = useState<TradeMode>("paper");
  const [fOkxKey, setFOkxKey] = useState("");
  const [fOkxSec, setFOkxSec] = useState("");
  const [fOkxPass, setFOkxPass] = useState("");
  const [fGroqKey, setFGroqKey] = useState("");
  const [fGroqModel, setFGroqModel] = useState("openai/gpt-oss-20b");
  const [fTgOn, setFTgOn] = useState(false);
  const [fTgToken, setFTgToken] = useState("");
  const [fTgChat, setFTgChat] = useState("");
  const [fLev, setFLev] = useState(5);
  const [fMaxGrids, setFMaxGrids] = useState(2);
  const [fGridBudget, setFGridBudget] = useState(90);
  const [fDailyLoss, setFDailyLoss] = useState(12.0);

  const cleanUrl = (u: string) => u.trim().replace(/\/+$/, "");

  async function apiCall(path: string, method: "GET" | "POST" = "GET", body?: Record<string, any>) {
    const base = cleanUrl(serverUrl);
    if (!base) { setConnStatus("unset"); return null; }
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (serverPin) headers["x-astra-pin"] = serverPin;
    const res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.state) setSrv(data.state);
    setConnStatus("connected"); setConnError("");
    return data;
  }

  async function loadCandles(sym: string, tf: string) {
    const base = cleanUrl(serverUrl);
    if (!base) return;
    try {
      const headers: Record<string, string> = {};
      if (serverPin) headers["x-astra-pin"] = serverPin;
      const res = await fetch(`${base}/api/candles?instId=${encodeURIComponent(sym)}&bar=${tf}`, { headers });
      const data = await res.json();
      if (data.ok && Array.isArray(data.candles)) setCandles(data.candles);
    } catch {}
  }

  useEffect(() => {
    const poll = async () => {
      if (!cleanUrl(serverUrl)) { setConnStatus("unset"); return; }
      try { await apiCall("/api/state", "GET"); }
      catch (e: any) { setConnStatus("offline"); setConnError(e?.message || "Unreachable"); }
    };
    poll();
    const t = setInterval(poll, 3000);
    return () => clearInterval(t);
  }, [serverUrl, serverPin]);

  useEffect(() => {
    loadCandles(selectedSymbol, chartTf);
    const ct = setInterval(() => loadCandles(selectedSymbol, chartTf), 5000);
    return () => clearInterval(ct);
  }, [selectedSymbol, chartTf, serverUrl, serverPin]);

  function drawChart() {
    const canvas = chartCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!candles.length) {
      ctx.fillStyle = "#64748b"; ctx.font = "12px monospace"; ctx.textAlign = "center";
      ctx.fillText("Loading live OKX candlesticks...", w / 2, h / 2);
      return;
    }

    const v = viewRef.current;
    const vis = Math.max(12, Math.min(candles.length, Math.round(v.visibleCount)));
    const rightOff = Math.max(0, Math.min(Math.max(0, candles.length - vis), Math.round(v.rightOffset)));
    const slice = candles.slice(Math.max(0, candles.length - rightOff - vis), candles.length - rightOff);
    const padR = 64, padL = 6, padT = 22, padB = 20, cw = w - padL - padR, ch = h - padT - padB;

    let minP = Infinity, maxP = -Infinity;
    for (const b of slice) { if (b.l < minP) minP = b.l; if (b.h > maxP) maxP = b.h; }
    const activeGrid = srv?.grids?.[selectedSymbol];
    if (activeGrid) { minP = Math.min(minP, activeGrid.slPx, activeGrid.lower); maxP = Math.max(maxP, activeGrid.slPx, activeGrid.upper); }

    const mid = (maxP + minP) / 2, zoomedSpan = Math.max(maxP - minP, mid * 0.002) / Math.max(0.3, Math.min(4.0, v.yZoom));
    const pMin = mid - zoomedSpan * 0.60 + v.yPanPct * zoomedSpan, pMax = mid + zoomedSpan * 0.60 + v.yPanPct * zoomedSpan;
    const toY = (px: number) => padT + ((pMax - px) / (pMax - pMin)) * ch;

    ctx.strokeStyle = "#111c30"; ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const y = padT + (g / 4) * ch;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillStyle = "#64748b"; ctx.font = "9.5px monospace"; ctx.textAlign = "left";
      ctx.fillText(fmtPx(pMax - (g / 4) * (pMax - pMin)), w - padR + 4, y + 3);
    }

    if (activeGrid) {
      const drawH = (px: number, col: string, label: string, dashed = true, rightAlign = false) => {
        const y = toY(px);
        if (y < padT - 4 || y > h - padB + 4) return;
        ctx.save(); if (dashed) ctx.setLineDash([4, 4]);
        ctx.strokeStyle = col; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke(); ctx.restore();
        ctx.fillStyle = col; ctx.font = "bold 9px monospace";
        ctx.textAlign = rightAlign ? "right" : "left";
        ctx.fillText(label, rightAlign ? w - padR - 4 : padL + 4, y - 3);
      };
      drawH(activeGrid.slPx, "#f43f5e", `SL ${fmtPx(activeGrid.slPx)}`, false, false);
      drawH(activeGrid.bestEntryPx, "#19e3f5", `ENTRY ${fmtPx(activeGrid.bestEntryPx)}`, true, true);
      for (const lv of activeGrid.levels) {
        const tp = activeGrid.side === "long" ? lv.sellPx : lv.buyPx;
        drawH(tp, lv.status === "holding" ? "#10b981" : "#f59e0b", `L${lv.idx + 1} TP ${fmtPx(tp)}`, true, false);
      }
    }

    const stepX = cw / slice.length, bodyW = Math.max(2, stepX * 0.65);
    slice.forEach((b, idx) => {
      const x = padL + idx * stepX + stepX / 2, col = b.c >= b.o ? "#10b981" : "#f43f5e";
      ctx.strokeStyle = col; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x, toY(b.h)); ctx.lineTo(x, toY(b.l)); ctx.stroke();
      const yO = toY(b.o), yC = toY(b.c);
      ctx.fillStyle = col;
      ctx.fillRect(x - bodyW / 2, Math.min(yO, yC), bodyW, Math.max(1.5, Math.abs(yC - yO)));
    });

    const livePx = srv?.marketData?.[selectedSymbol]?.lastPx || slice[slice.length - 1].c;
    const ly = toY(livePx);
    if (ly >= padT && ly <= h - padB) {
      ctx.strokeStyle = "#19e3f5"; ctx.lineWidth = 1; ctx.setLineDash([2, 2]);
      ctx.beginPath(); ctx.moveTo(padL, ly); ctx.lineTo(w - padR, ly); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "#19e3f5"; ctx.fillRect(w - padR + 2, ly - 8, padR - 4, 16);
      ctx.fillStyle = "#040812"; ctx.font = "bold 9px monospace"; ctx.textAlign = "left";
      ctx.fillText(fmtPx(livePx), w - padR + 4, ly + 3);
    }
  }

  useEffect(() => { drawChart(); }, [candles, srv, selectedSymbol]);

  const onTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const v = viewRef.current;
    if (e.touches.length === 1) {
      touchRef.current = { mode: "pan", x0: e.touches[0].clientX, y0: e.touches[0].clientY, dist0: 0, right0: v.rightOffset, panY0: v.yPanPct, vis0: v.visibleCount, yz0: v.yZoom };
    } else if (e.touches.length === 2) {
      touchRef.current = { mode: "pinch", x0: 0, y0: 0, dist0: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), right0: v.rightOffset, panY0: v.yPanPct, vis0: v.visibleCount, yz0: v.yZoom };
    }
  };

  const onTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const tr = touchRef.current, v = viewRef.current;
    if (tr.mode === "pan" && e.touches.length === 1) {
      v.rightOffset = Math.max(0, Math.min(Math.max(0, candles.length - 12), tr.right0 + (e.touches[0].clientX - tr.x0) / 6));
      v.yPanPct = Math.max(-1.5, Math.min(1.5, tr.panY0 + (e.touches[0].clientY - tr.y0) / 220));
      drawChart();
    } else if (tr.mode === "pinch" && e.touches.length === 2 && tr.dist0 > 10) {
      const scale = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY) / tr.dist0;
      v.visibleCount = Math.max(12, Math.min(120, tr.vis0 / scale));
      v.yZoom = Math.max(0.4, Math.min(3.5, tr.yz0 * (0.7 + 0.3 * scale)));
      drawChart();
    }
  };

  const onChartTap = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!candles.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width - 64);
    const v = viewRef.current, vis = Math.max(12, Math.min(candles.length, Math.round(v.visibleCount)));
    const rightOff = Math.max(0, Math.min(candles.length - vis, Math.round(v.rightOffset)));
    const b = candles[Math.max(0, Math.min(candles.length - 1, Math.max(0, candles.length - rightOff - vis) + Math.floor(relX * vis)))];
    if (b) setHoverInfo(`${new Date(b.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} O:${fmtPx(b.o)} H:${fmtPx(b.h)} L:${fmtPx(b.l)} C:${fmtPx(b.c)}`);
  };

  const st = srv, s = st?.settings, isPaper = (s?.mode || "paper") === "paper", isGridMode = (s?.strategyType || "auto_grid") === "auto_grid";
  const eq = Number(st?.totalEquity ?? 1000), avail = Number(st?.availBalance ?? eq), usedMargin = Math.max(0, eq - avail), usedPct = eq > 0 ? (usedMargin / eq) * 100 : 0;
  const totalPnl = Number(st?.totalPnl ?? st?.realizedPnl ?? 0), totalPnlPct = Number(st?.totalPnlPct ?? 0);
  const totalTrades = Number(st?.wins || 0) + Number(st?.losses || 0), winRate = totalTrades ? Math.round((Number(st?.wins || 0) / totalTrades) * 100) : 0;
  const up = Number(st?.uptimeSec || 0), hh = String(Math.floor(up / 3600)).padStart(2, "0"), mm = String(Math.floor((up % 3600) / 60)).padStart(2, "0"), ss = String(up % 60).padStart(2, "0");

  const gridList = Object.values(st?.grids || {});
  const rawSyms = Array.isArray(s?.symbols) && s.symbols.length ? s.symbols : ["BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP"];
  const orderedSyms = [...rawSyms].sort((a, b) => ((st?.grids?.[b] ? 1 : 0) - (st?.grids?.[a] ? 1 : 0)));
  const topGrid = Array.isArray(st?.topGridCoins) ? st!.topGridCoins! : [];
  const histList = Array.isArray(st?.tradeHistory) ? st!.tradeHistory! : [];
  const shortBase = selectedSymbol.split("-")[0], selMd = st?.marketData?.[selectedSymbol];

  return (
    <>
      <style>{APP_CSS}</style>
      <div className="topbar row">
        <div className="brand"><div className="logo-ring">||</div><div>OKX <span className="astra-txt">Astra</span></div><span className="badge mono">{gridList.length}/{s?.maxGrids || 2} GRIDS</span></div>
        <span className="badge mono">{n(usedPct, 0)}% USED • {s?.leverage || 5}x</span>
      </div>
      <div className="substatus mono">
        <span className={`dot-live ${connStatus !== "connected" || st?.paused ? "dot-paused" : ""}`} />
        <span>RUN {hh}:{mm}:{ss}</span> • <span className={isPaper ? "pill-paper" : "pill-live"}>{(s?.mode || "PAPER").toUpperCase()}</span> •
        <span className={connStatus === "connected" ? "pill-on" : "neg-red"}>{connStatus === "connected" ? "RAILWAY 24/7" : "OFFLINE"}</span> •
        <span className={s?.tgEnabled ? "pill-on" : "pill-off"}>{s?.tgEnabled ? "TG ON" : "TG OFF"}</span>
      </div>

      {connStatus !== "connected" && (
        <div className="card" style={{ borderColor: "#f59e0b" }}>
          <div className="row">
            <div className="mono" style={{ fontSize: 12, color: "#fbbf24" }}>{connStatus === "unset" ? "Tap 🔑 to set Railway URL." : `Unreachable: ${connError}`}</div>
            <button className="btn btn-cyan" onClick={() => { setFUrl(serverUrl); setFPin(serverPin); setOpenModal("keys"); }}>Connect</button>
          </div>
        </div>
      )}

      <div className="mode-switch">
        <button className={`mode-btn ${isGridMode ? "active" : ""}`} onClick={() => apiCall("/api/strategy", "POST", { strategyType: "auto_grid" })}>🕸️ 2-GRID BOT (90%)</button>
        <button className={`mode-btn ${!isGridMode ? "active" : ""}`} onClick={() => apiCall("/api/strategy", "POST", { strategyType: "quant_trend" })}>⚡ QUANT TREND</button>
      </div>

      <div className="card">
        <div className="row" style={{ alignItems: "flex-start" }}>
          <div>
            <div className="equity-val mono">${n(eq, 2)}</div>
            <div className="mono" style={{ fontSize: 11, marginTop: 3 }}>
              <span className={totalPnl >= 0 ? "pos-green" : "neg-red"}>{totalPnl >= 0 ? "+" : ""}${n(totalPnl, 2)} ({totalPnlPct >= 0 ? "+" : ""}{n(totalPnlPct, 2)}%)</span>
              <span style={{ color: "var(--muted)", marginLeft: 8 }}>WIN <b style={{ color: "var(--text)" }}>{winRate}%</b></span>
              <span style={{ color: "var(--muted)", marginLeft: 8 }}>DD <b className="neg-red">{n(st?.maxDdPct, 2)}%</b></span>
            </div>
          </div>
          <div className="controls">
            <button className="btn btn-sm" onClick={() => apiCall("/api/pause", "POST", { paused: !st?.paused })}>{st?.paused ? "▶" : "||"}</button>
            <button className="btn btn-sm" onClick={() => { setFUrl(serverUrl); setFPin(serverPin); if (s) { setFMode(s.mode); setFGroqModel(s.groqModel); } setOpenModal("keys"); }}>🔑</button>
            <button className="btn btn-sm" onClick={() => { if (s) setFTgOn(s.tgEnabled); setOpenModal("tg"); }}>✈️</button>
            <button className="btn btn-sm" onClick={() => { if (s) { setFLev(s.leverage); setFMaxGrids(s.maxGrids); setFGridBudget(s.gridBudgetPct); setFDailyLoss(s.dailyMaxLossPct); } setOpenModal("settings"); }}>⚙️</button>
          </div>
        </div>
        <div className="row mono" style={{ fontSize: 11, marginTop: 8, color: "var(--muted)" }}>
          <span>Occupied: <b style={{ color: "var(--cyan)" }}>${n(usedMargin, 2)} ({n(usedPct, 1)}%)</b></span>
          <span>Free: <b style={{ color: "var(--teal)" }}>${n(avail, 2)}</b></span>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 6 }}>
          <select value={selectedSymbol} onChange={(e) => { setSelectedSymbol(e.target.value); viewRef.current = { visibleCount: 45, rightOffset: 0, yZoom: 1, yPanPct: 0 }; }}
            style={{ background: "#060b14", color: "#19e3f5", border: "1px solid #1a2742", borderRadius: 8, padding: "5px 8px", fontWeight: 800, fontSize: 12 }}>
            {orderedSyms.map((sym) => (
              <option key={sym} value={sym}>{sym.replace("-SWAP", "")} {st?.grids?.[sym] ? "🕸️" : ""} {st?.marketData?.[sym] ? `($${fmtPx(st.marketData[sym].lastPx)})` : ""}</option>
            ))}
          </select>
          <div className="row" style={{ gap: 4 }}>
            {(["5m", "15m", "1H"] as const).map((tf) => (
              <button key={tf} className={`btn btn-xs ${chartTf === tf ? "btn-cyan" : ""}`} onClick={() => setChartTf(tf)}>{tf}</button>
            ))}
          </div>
        </div>
        <div className="row mono" style={{ fontSize: 10, color: "var(--muted)", marginBottom: 5 }}>
          <span>{hoverInfo}</span>
          <div className="row" style={{ gap: 3 }}>
            <button className="btn btn-xs" onClick={() => { viewRef.current.visibleCount = Math.max(12, viewRef.current.visibleCount * 0.75); drawChart(); }}>H+</button>
            <button className="btn btn-xs" onClick={() => { viewRef.current.visibleCount = Math.min(120, viewRef.current.visibleCount * 1.3); drawChart(); }}>H-</button>
            <button className="btn btn-xs" onClick={() => { viewRef.current.yZoom = Math.min(3.5, viewRef.current.yZoom * 1.25); drawChart(); }}>V+</button>
            <button className="btn btn-xs" onClick={() => { viewRef.current.yZoom = Math.max(0.4, viewRef.current.yZoom * 0.8); drawChart(); }}>V-</button>
            <button className="btn btn-xs btn-cyan" onClick={() => { viewRef.current = { visibleCount: 45, rightOffset: 0, yZoom: 1, yPanPct: 0 }; drawChart(); }}>↺</button>
          </div>
        </div>
        <canvas ref={chartCanvasRef} id="priceChart" width={370} height={260} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onClick={onChartTap} />
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn btn-cyan" style={{ flex: 1, fontSize: 11.5 }} onClick={() => apiCall("/api/grid-manual", "POST", { symbol: selectedSymbol, instant: false })}>🕸️ Arm {shortBase} Grid</button>
          <button className="btn btn-buy" style={{ padding: "7px 10px", fontSize: 11.5 }} onClick={() => apiCall("/api/grid-manual", "POST", { symbol: selectedSymbol, side: "long", instant: true })}>LONG NOW</button>
          <button className="btn btn-sell" style={{ padding: "7px 10px", fontSize: 11.5 }} onClick={() => apiCall("/api/grid-manual", "POST", { symbol: selectedSymbol, side: "short", instant: true })}>SHORT NOW</button>
        </div>
        {selMd && (
          <div className="row mono" style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 5 }}>
            <span>Grid Score: <b style={{ color: "var(--cyan)" }}>{selMd.gridScore}/100</b> ({selMd.gridSide.toUpperCase()})</span>
            <span>ADX: <b>{n(selMd.adx15, 1)}</b> • RSI: <b>{n(selMd.rsi, 1)}</b> • Bounces: <b>{selMd.crosses}</b></span>
          </div>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 6 }}>
          <span className="mono" style={{ color: "var(--cyan)", fontWeight: 800, fontSize: 12 }}>🕸️ 2-GRID MONITOR ({gridList.length} / {s?.maxGrids || 2})</span>
          <button className="btn btn-cyan btn-xs" onClick={() => apiCall("/api/grid-switch", "POST", {})}>↻ Re-Pick Both</button>
        </div>
        {gridList.length === 0 ? (
          <div className="mono" style={{ fontSize: 11.5, color: "var(--muted)" }}>Scanning 30 coins to arm 2 grids...</div>
        ) : (
          gridList.map((g) => {
            const curPx = st?.marketData?.[g.instId]?.lastPx || g.bestEntryPx;
            const isWait = g.phase === "waiting_entry";
            const isShort = g.side === "short";
            return (
              <div key={g.instId} className="pos-card" style={{ borderColor: isWait ? "#f59e0b" : "var(--teal)" }}>
                <div className="row" onClick={() => setSelectedSymbol(g.instId)}>
                  <span><b className={isShort ? "tag-short" : "tag-long"}>{g.side.toUpperCase()}</b> <b>{g.instId}</b> ({g.gridMarginPct}% Mgn)</span>
                  <div className="row" style={{ gap: 4 }}>
                    {isWait && <button className="btn btn-cyan btn-xs" onClick={(e) => { e.stopPropagation(); apiCall("/api/grid-manual", "POST", { symbol: g.instId, forceEnter: true }); }}>Enter Now</button>}
                    <button className="btn btn-danger btn-xs" onClick={(e) => { e.stopPropagation(); apiCall("/api/grid-switch", "POST", { symbol: g.instId }); }}>Switch</button>
                  </div>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 5 }}>
                  <span>Mark: <b>{fmtPx(curPx)}</b></span>
                  <span style={{ color: isWait ? "var(--amber)" : "var(--teal)", fontWeight: 700 }}>
                    {isWait ? `⏳ WAIT ${isShort ? ">=" : "<="} ${fmtPx(g.bestEntryPx)}` : `✅ ACTIVE (${g.cycles} cyc)`}
                  </span>
                </div>
                <div className="row mono" style={{ fontSize: 10.5, marginTop: 4, color: "#cbd5e1" }}>
                  <span>Range: {fmtPx(g.lower)} – {fmtPx(g.upper)}</span>
                  <span style={{ color: "var(--red)" }}>SL: {fmtPx(g.slPx)}</span>
                </div>
                {g.levels.map((lv) => (
                  <div key={lv.idx} className={`grid-lv mono ${lv.status === "holding" ? "hold" : ""}`}>
                    <span>
                      L{lv.idx + 1}: {isShort ? <>Short <b>{fmtPx(lv.sellPx)}</b> → TP <b>{fmtPx(lv.buyPx)}</b></> : <>Buy <b>{fmtPx(lv.buyPx)}</b> → TP <b>{fmtPx(lv.sellPx)}</b></>}
                    </span>
                    <span style={{ color: lv.status === "holding" ? "var(--teal)" : "var(--muted)" }}>
                      {lv.status === "holding" ? `HOLD @ ${fmtPx(lv.entryFill)}` : isWait ? "ARMED" : lv.status.toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>
            );
          })
        )}
      </div>

      <div className="coin-strip">
        {orderedSyms.map((sym) => {
          const md = st?.marketData?.[sym];
          return (
            <div key={sym} className={`coin-pill ${sym === selectedSymbol ? "active" : ""}`} onClick={() => setSelectedSymbol(sym)}>
              <div className="coin-sym">{sym.split("-")[0]} {st?.grids?.[sym] ? "🕸️" : ""}</div>
              <div className="coin-px mono">{md ? fmtPx(md.lastPx) : "..."}</div>
            </div>
          );
        })}
      </div>

      {topGrid.length > 0 && (
        <div className="card">
          <div className="mono" style={{ fontSize: 11, color: "var(--cyan)", fontWeight: 700, marginBottom: 6 }}>TOP 30-COIN AUTO-GRID RANKING</div>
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
        <div className="stat-box"><div className="stat-lbl">Trades / Cycles</div><div className="stat-num mono"><span className="pos-green">{totalTrades}</span> <span style={{ fontSize: 12, color: "var(--muted)" }}>{st?.wins || 0}W/{st?.losses || 0}L</span></div></div>
      </div>

      <div className="card">
        <div className="row">
          <span className="mono" style={{ fontSize: 11, color: "var(--cyan)", fontWeight: 700 }}>FINISHED TRADES ({histList.length})</span>
          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>Realized: ${n(st?.realizedPnl, 2)}</span>
        </div>
        {histList.length === 0 ? <div style={{ marginTop: 6, color: "var(--muted)", fontSize: 12 }}>No closed trades yet.</div> : (
          <div className="hist-list">
            {histList.map((h) => (
              <div key={h.id} className="pos-card">
                <div className="row">
                  <span><b className={h.side === "long" ? "tag-long" : "tag-short"}>{h.side.toUpperCase()}</b> <b>{h.instId}</b></span>
                  <span className={`mono ${Number(h.pnl) >= 0 ? "pos-green" : "neg-red"}`} style={{ fontWeight: 800 }}>{Number(h.pnl) >= 0 ? "+" : ""}${n(h.pnl, 2)} ({n(h.roePct, 1)}%)</span>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 4, color: "#cbd5e1" }}>
                  <span>{fmtPx(h.entryPx)} → {fmtPx(h.exitPx)}</span>
                  <span style={{ color: "var(--muted)" }}>{h.closedAt ? new Date(h.closedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span>
                </div>
                <div className="mono" style={{ fontSize: 10.5, marginTop: 3, color: "var(--cyan)" }}>{h.reason}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 6 }}>
          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>RAILWAY 24/7 LOG</span>
          <button className="btn btn-xs" onClick={() => apiCall("/api/clear-logs", "POST", {})}>CLEAR</button>
        </div>
        <div className="log-box mono">{(st?.logs || []).join("\n")}</div>
      </div>

      {openModal === "keys" && (
        <div className="modal-bg open"><div className="modal">
          <h3>🔑 Railway & OKX Keys</h3>
          <div className="field"><label>Railway Server URL</label><input type="text" value={fUrl} onChange={(e) => setFUrl(e.target.value)} /></div>
          <div className="field"><label>Server PIN</label><input type="password" value={fPin} onChange={(e) => setFPin(e.target.value)} /></div>
          <div className="field"><label>Mode</label><select value={fMode} onChange={(e) => setFMode(e.target.value as TradeMode)}><option value="paper">PAPER</option><option value="demo">OKX DEMO</option><option value="live">OKX LIVE</option></select></div>
          <div className="field"><label>OKX API Key</label><input type="password" value={fOkxKey} onChange={(e) => setFOkxKey(e.target.value)} /></div>
          <div className="field"><label>OKX Secret</label><input type="password" value={fOkxSec} onChange={(e) => setFOkxSec(e.target.value)} /></div>
          <div className="field"><label>OKX Passphrase</label><input type="password" value={fOkxPass} onChange={(e) => setFOkxPass(e.target.value)} /></div>
          <div className="field"><label>Groq Key</label><input type="password" value={fGroqKey} onChange={(e) => setFGroqKey(e.target.value)} /></div>
          <div className="field"><label>Groq Model</label><input type="text" value={fGroqModel} onChange={(e) => setFGroqModel(e.target.value)} /></div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
            <button className="btn btn-cyan" onClick={async () => {
              const u = cleanUrl(fUrl); localStorage.setItem(CONN_STORAGE, JSON.stringify({ serverUrl: u, serverPin: fPin }));
              setServerUrl(u); setServerPin(fPin); setOpenModal(null);
              if (u) {
                try {
                  const headers: Record<string, string> = { "Content-Type": "application/json" }; if (fPin) headers["x-astra-pin"] = fPin;
                  await fetch(`${u}/api/keys`, { method: "POST", headers, body: JSON.stringify({ mode: fMode, okxKey: fOkxKey, okxSecret: fOkxSec, okxPass: fOkxPass, groqKey: fGroqKey, groqModel: fGroqModel }) });
                } catch {}
              }
            }}>Save & Connect</button>
          </div>
        </div></div>
      )}

      {openModal === "tg" && (
        <div className="modal-bg open"><div className="modal">
          <h3>✈️ Telegram 24/7 Alerts</h3>
          <div className="field"><label>Notifications</label><select value={String(fTgOn)} onChange={(e) => setFTgOn(e.target.value === "true")}><option value="false">OFF</option><option value="true">ON</option></select></div>
          <div className="field"><label>Bot Token</label><input type="password" value={fTgToken} onChange={(e) => setFTgToken(e.target.value)} /></div>
          <div className="field"><label>Chat ID</label><input type="text" value={fTgChat} onChange={(e) => setFTgChat(e.target.value)} /></div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => apiCall("/api/telegram", "POST", { tgEnabled: true, tgToken: fTgToken, tgChatId: fTgChat, test: true })}>Send Test</button>
            <button className="btn" onClick={() => setOpenModal(null)}>Close</button>
            <button className="btn btn-cyan" onClick={async () => { await apiCall("/api/telegram", "POST", { tgEnabled: fTgOn, tgToken: fTgToken, tgChatId: fTgChat }); setOpenModal(null); }}>Save</button>
          </div>
        </div></div>
      )}

      {openModal === "settings" && (
        <div className="modal-bg open"><div className="modal">
          <h3>⚙️ 2-Grid & Margin Settings</h3>
          <div className="grid2">
            <div className="field"><label>Concurrent Grids</label><input type="number" min={1} max={3} value={fMaxGrids} onChange={(e) => setFMaxGrids(Number(e.target.value))} /></div>
            <div className="field"><label>Total Grid Margin (%)</label><input type="number" min={20} max={95} value={fGridBudget} onChange={(e) => setFGridBudget(Number(e.target.value))} /></div>
          </div>
          <div className="grid2">
            <div className="field"><label>Leverage</label><input type="number" min={1} max={20} value={fLev} onChange={(e) => setFLev(Number(e.target.value))} /></div>
            <div className="field"><label>Daily Loss Halt (%)</label><input type="number" step={0.5} min={2} max={30} value={fDailyLoss} onChange={(e) => setFDailyLoss(Number(e.target.value))} /></div>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            {isPaper && <button className="btn btn-danger" onClick={async () => { await apiCall("/api/reset-paper", "POST", {}); setOpenModal(null); }}>Reset $1k</button>}
            <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
            <button className="btn btn-cyan" onClick={async () => { await apiCall("/api/settings", "POST", { leverage: fLev, maxGrids: fMaxGrids, gridBudgetPct: fGridBudget, dailyMaxLossPct: fDailyLoss }); setOpenModal(null); }}>Save</button>
          </div>
        </div></div>
      )}
    </>
  );
}

export default function App() {
  return <ErrorBoundary><AstraDashboard /></ErrorBoundary>;
}
