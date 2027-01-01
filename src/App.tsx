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
  paused: boolean; btcBias?: string; uptimeSec: number; scans: number; scansPerSec: number; wins: number; losses: number; streak: number;
  dailySignals: number; dailyBlocked: number; realizedPnl: number; unrealizedPnl?: number; totalEquity?: number; availBalance?: number;
  totalPnl?: number; totalPnlPct?: number; maxDdPct: number; avgWin?: number; avgLoss?: number; profitFactor?: number;
  equityCurve?: number[];
  activeVerdict?: { sym: string; verdict: string; consensus: number; reason: string; agents: AgentVote[] };
  marketData: Record<string, MarketSnapshot>;
  positions: Record<string, OpenPosition>;
  tradeHistory?: TradeHistoryItem[];
}

const fmtPx = (v: unknown): string => {
  const num = Number(v);
  if (!Number.isFinite(num) || num === 0) return "0.00";
  const abs = Math.abs(num);
  if (abs < 0.0001) return num.toFixed(9);
  if (abs < 0.01) return num.toFixed(6);
  if (abs < 0.1) return num.toFixed(5);
  if (abs < 10) return num.toFixed(4);
  return num.toFixed(2);
};
const n = (v: unknown, d = 2): string => (Number.isFinite(Number(v)) ? Number(v).toFixed(d) : (0).toFixed(d));
const cleanUrl = (u: string) => { let t = u.trim().replace(/\/+$/, ""); if (t && !/^https?:\/\//i.test(t)) t = `https://${t}`; return t; };

const APP_CSS = `
:root{--bg:#02050e;--card:#070d1e;--border:#1a2b52;--cyan:#00f0ff;--pink:#ff2a85;--purple:#9d4edd;--teal:#00ffa3;--red:#ff3b6b;--amber:#ffb703;--text:#eaf4ff;--muted:#6c82a8}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;padding:env(safe-area-inset-top) 10px calc(18px + env(safe-area-inset-bottom)) 10px;background:radial-gradient(circle at 18% 0%,rgba(0,240,255,.12),transparent 42%),radial-gradient(circle at 85% 15%,rgba(157,78,221,.16),transparent 45%),linear-gradient(180deg,#030714 0%,#010308 100%);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,monospace;font-size:12.5px;overflow-x:hidden}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.hud-card{position:relative;background:linear-gradient(160deg,rgba(13,24,49,.92) 0%,rgba(5,9,21,.96) 100%);border:1px solid rgba(0,240,255,.22);border-radius:14px;padding:12px;margin-bottom:10px;box-shadow:0 0 22px rgba(0,240,255,.07),inset 0 1px 0 rgba(255,255,255,.05)}
.hud-card::before{content:"";position:absolute;top:0;left:14px;right:14px;height:1px;background:linear-gradient(90deg,transparent,var(--cyan),var(--purple),transparent);opacity:.65}
.brand{display:flex;align-items:center;gap:7px;font-weight:900;font-size:16px;text-shadow:0 0 10px rgba(0,240,255,.45)}
.badge{background:linear-gradient(90deg,rgba(0,240,255,.16),rgba(157,78,221,.18));border:1px solid rgba(0,240,255,.45);color:var(--cyan);padding:3px 8px;border-radius:8px;font-size:10px;font-weight:800;letter-spacing:.4px}
.equity-val{font-size:30px;font-weight:900;letter-spacing:-.5px;background:linear-gradient(90deg,#ffffff,#00f0ff,#00ffa3);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
.btn{border:1px solid rgba(0,240,255,.28);background:rgba(13,24,49,.9);color:var(--text);border-radius:9px;padding:7px 10px;font-weight:700;font-size:11.5px;cursor:pointer}
.btn-xs{padding:4px 7px;font-size:10px;border-radius:6px}
.btn-cyan{border-color:var(--cyan);color:var(--cyan);background:rgba(0,240,255,.14);box-shadow:0 0 10px rgba(0,240,255,.18)}
.btn-buy{border-color:var(--teal);color:var(--teal);background:linear-gradient(180deg,rgba(0,255,163,.2),rgba(0,255,163,.06));flex:1;padding:10px;font-weight:900}
.btn-sell{border-color:var(--red);color:var(--red);background:linear-gradient(180deg,rgba(255,59,107,.2),rgba(255,59,107,.06));flex:1;padding:10px;font-weight:900}
.btn-danger{border-color:rgba(255,59,107,.55);color:#ff6b8b;background:rgba(255,59,107,.12);padding:4px 8px;font-size:10.5px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px}
.stat-box{background:linear-gradient(160deg,rgba(14,25,52,.9),rgba(6,11,24,.95));border:1px solid rgba(157,78,221,.28);border-radius:11px;padding:9px 10px}
.stat-lbl{font-size:9.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.7px}
.stat-num{font-size:16.5px;font-weight:900;margin-top:3px}
.verdict-pill{padding:10px;border-radius:11px;text-align:center;font-weight:900;font-size:15px;letter-spacing:1px;margin:6px 0}
.v-buy{background:linear-gradient(90deg,rgba(0,255,163,.22),rgba(0,240,255,.16));border:1px solid var(--teal);color:var(--teal);box-shadow:0 0 14px rgba(0,255,163,.18)}
.v-sell{background:linear-gradient(90deg,rgba(255,59,107,.22),rgba(255,42,133,.16));border:1px solid var(--red);color:var(--red);box-shadow:0 0 14px rgba(255,59,107,.18)}
.v-block{background:linear-gradient(90deg,rgba(255,183,3,.18),rgba(157,78,221,.15));border:1px solid var(--amber);color:var(--amber)}
.bar-bg{width:100%;height:7px;background:#0c1730;border-radius:99px;overflow:hidden;border:1px solid #1b2f5a}
.bar-fill{height:100%;transition:width .35s ease}
canvas#pnlCanvas{width:100%;height:96px;display:block;border-radius:8px;margin-top:8px;background:rgba(3,7,18,.7)}
canvas#wheelCanvas{width:100%;height:265px;display:block}
canvas#priceChart{width:100%;height:245px;display:block;border-radius:10px;background:#030712;border:1px solid rgba(0,240,255,.22);touch-action:none}
.sheet-row{padding:6px 0;border-bottom:1px solid rgba(26,43,82,.55);font-size:10.5px}
.pos-green{color:var(--teal)}.neg-red{color:var(--red)}
.err-box{background:rgba(255,59,107,.16);border:1px solid var(--red);color:#ff9eb5;border-radius:8px;padding:8px;font-size:11px;margin-bottom:10px}
.modal-bg{position:fixed;inset:0;background:rgba(2,5,14,.86);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:14px;z-index:50}
.modal{width:100%;max-width:440px;max-height:88vh;overflow-y:auto;background:#081024;border:1px solid var(--cyan);border-radius:16px;padding:16px;box-shadow:0 0 28px rgba(0,240,255,.2)}
.modal h3{margin:0 0 12px;font-size:16px;color:var(--cyan)}
.field{margin-bottom:10px}.field label{display:block;font-size:11px;color:var(--muted);margin-bottom:4px}
.field input,.field select{width:100%;padding:9px 10px;border-radius:9px;background:#040814;border:1px solid #223868;color:var(--text);font-size:13px}
`;

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: string | null }> {
  constructor(props: { children: React.ReactNode }) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(err: Error) { return { error: err?.message || String(err) }; }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 20, background: "#02050e", color: "#eaf4ff", minHeight: "100vh", fontFamily: "monospace" }}>
          <h3 style={{ color: "#ff3b6b" }}>UI Recovery</h3><p>{this.state.error}</p>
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

  const pnlCanvasRef = useRef<HTMLCanvasElement | null>(null);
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
  const [fUseAi, setFUseAi] = useState(false);
  const [fTgOn, setFTgOn] = useState(false);
  const [fTgToken, setFTgToken] = useState("");
  const [fTgChat, setFTgChat] = useState("");
  const [fLev, setFLev] = useState(5);
  const [fMaxPos, setFMaxPos] = useState(2);
  const [fAlloc, setFAlloc] = useState(28);
  const [fMinCons, setFMinCons] = useState(0.70);
  const [fDailyLoss, setFDailyLoss] = useState(6.0);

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
      if (Array.isArray(list) && list.length && !list.includes(selSymRef.current)) setSelectedSymbol(list[0]);
    }
    setConnStatus("connected"); setConnError("");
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

  // Draw Live P&L Equity Curve Canvas
  useEffect(() => {
    const c = pnlCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const w = c.width, h = c.height;
    ctx.clearRect(0, 0, w, h);
    const pts = srv?.equityCurve && srv.equityCurve.length >= 2 ? srv.equityCurve : [1000, Number(srv?.totalEquity ?? 1000)];
    const minV = Math.min(...pts), maxV = Math.max(...pts);
    const span = Math.max(1, maxV - minV);
    const pad = 10;
    const up = pts[pts.length - 1] >= pts[0];
    const lineCol = up ? "#00ffa3" : "#ff3b6b";

    // Baseline grid
    ctx.strokeStyle = "rgba(0,240,255,0.1)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();

    const coords = pts.map((v, idx) => ({
      x: (idx / Math.max(1, pts.length - 1)) * (w - 8) + 4,
      y: pad + ((maxV - v) / span) * (h - pad * 2),
    }));

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, up ? "rgba(0,255,163,0.35)" : "rgba(255,59,107,0.35)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.beginPath();
    ctx.moveTo(coords[0].x, h);
    for (const p of coords) ctx.lineTo(p.x, p.y);
    ctx.lineTo(coords[coords.length - 1].x, h);
    ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();

    ctx.beginPath();
    coords.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = lineCol; ctx.lineWidth = 2.2; ctx.stroke();

    const last = coords[coords.length - 1];
    ctx.beginPath(); ctx.arc(last.x, last.y, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff"; ctx.fill();
  }, [srv]);

  // Sci-Fi 10-Agent Radar Wheel
  useEffect(() => {
    let raf = 0;
    const drawWheel = (t: number) => {
      const canvas = wheelRef.current, st = srvRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const w = canvas.width, h = canvas.height, cx = w / 2, cy = h / 2;
          ctx.clearRect(0, 0, w, h);

          const aura = ctx.createRadialGradient(cx, cy, 10, cx, cy, 130);
          aura.addColorStop(0, "rgba(0,240,255,0.22)");
          aura.addColorStop(0.55, "rgba(157,78,221,0.12)");
          aura.addColorStop(1, "rgba(2,5,14,0)");
          ctx.fillStyle = aura; ctx.fillRect(0, 0, w, h);

          [44, 78, 110].forEach((r, idx) => {
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.setLineDash(idx === 1 ? [6, 5] : []);
            ctx.strokeStyle = idx === 1 ? "rgba(255,42,133,0.45)" : "rgba(0,240,255,0.25)";
            ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]);
          });

          // Rotating radar sweep arc
          const sweep = (t * 0.0015) % (Math.PI * 2);
          ctx.beginPath();
          ctx.arc(cx, cy, 110, sweep, sweep + 0.7);
          ctx.strokeStyle = "rgba(0,240,255,0.65)"; ctx.lineWidth = 2; ctx.stroke();

          const selMd = st?.marketData?.[selSymRef.current];
          const agents = selMd?.agents ? [...selMd.agents, { id: "AI", vote: st?.settings?.useAi ? 1 : 0 }] : [
            "EMA","MACD","RSI","VOL","BRK","BODY","SPR","ATR","HTF","AI"
          ].map((id) => ({ id, vote: 0 }));

          agents.forEach((a, idx) => {
            const ang = (idx / agents.length) * Math.PI * 2 + t * 0.0003;
            const x = cx + Math.cos(ang) * 96, y = cy + Math.sin(ang) * 96;
            const col = a.vote > 0 ? "#00ffa3" : a.vote < 0 ? "#ff3b6b" : "#6c82a8";
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y);
            ctx.strokeStyle = a.vote !== 0 ? col + "66" : "rgba(108,130,168,0.22)";
            ctx.lineWidth = 1.4; ctx.stroke();

            ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2);
            ctx.fillStyle = "#040814"; ctx.fill();
            ctx.strokeStyle = col; ctx.lineWidth = 2.2; ctx.stroke();
            ctx.fillStyle = "#eaf4ff"; ctx.font = "bold 8px monospace";
            ctx.textAlign = "center"; ctx.textBaseline = "middle";
            ctx.fillText(a.id, x, y);
          });

          const v = st?.activeVerdict;
          ctx.beginPath(); ctx.arc(cx, cy, 35, 0, Math.PI * 2);
          ctx.fillStyle = "#030712"; ctx.fill();
          ctx.strokeStyle = v?.verdict === "BUY" ? "#00ffa3" : v?.verdict === "SELL" ? "#ff3b6b" : "#00f0ff";
          ctx.lineWidth = 2.6; ctx.stroke();
          ctx.fillStyle = "#00f0ff"; ctx.font = "bold 12px monospace"; ctx.textAlign = "center";
          ctx.fillText(n(v?.consensus ?? selMd?.quantConsensus ?? 0, 2), cx, cy - 5);
          ctx.fillStyle = "#9d4edd"; ctx.font = "bold 8.5px monospace";
          ctx.fillText("AI CORE", cx, cy + 10);
        }
      }
      raf = requestAnimationFrame(drawWheel);
    };
    raf = requestAnimationFrame(drawWheel);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Sci-Fi Candlestick + EMA9/EMA21 + TP/SL Chart
  function drawChart() {
    const canvas = chartRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!candles.length) {
      ctx.fillStyle = "#6c82a8"; ctx.font = "12px monospace"; ctx.textAlign = "center";
      ctx.fillText("Loading live OKX candlesticks...", w / 2, h / 2); return;
    }

    const v = viewRef.current, vis = Math.max(12, Math.min(candles.length, Math.round(v.visibleCount)));
    const rightOff = Math.max(0, Math.min(Math.max(0, candles.length - vis), Math.round(v.rightOffset)));
    const startIdx = Math.max(0, candles.length - rightOff - vis);
    const slice = candles.slice(startIdx, candles.length - rightOff);
    const padR = 68, padL = 6, padT = 20, padB = 18, cw = w - padL - padR, ch = h - padT - padB;

    // Compute EMA9 / EMA21 over full loaded candles for smooth overlay
    const closes = candles.map((b) => b.c);
    const calcE = (span: number) => { const k = 2 / (span + 1), out = [closes[0]]; for (let i = 1; i < closes.length; i++) out.push(closes[i] * k + out[i - 1] * (1 - k)); return out; };
    const e9 = calcE(9).slice(startIdx, startIdx + slice.length), e21 = calcE(21).slice(startIdx, startIdx + slice.length);

    let minP = Infinity, maxP = -Infinity;
    for (const b of slice) { if (b.l < minP) minP = b.l; if (b.h > maxP) maxP = b.h; }
    const pos = srv?.positions?.[selectedSymbol];
    if (pos) { minP = Math.min(minP, pos.slPx, pos.tpPx); maxP = Math.max(maxP, pos.slPx, pos.tpPx); }

    const mid = (maxP + minP) / 2, span = Math.max(maxP - minP, mid * 0.002) / Math.max(0.3, Math.min(4.0, v.yZoom));
    const pMin = mid - span * 0.6 + v.yPanPct * span, pMax = mid + span * 0.6 + v.yPanPct * span;
    const toY = (px: number) => padT + ((pMax - px) / (pMax - pMin)) * ch;

    ctx.strokeStyle = "rgba(0,240,255,0.08)"; ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const y = padT + (g / 4) * ch;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillStyle = "#6c82a8"; ctx.font = "9px monospace"; ctx.textAlign = "left";
      ctx.fillText(fmtPx(pMax - (g / 4) * (pMax - pMin)), w - padR + 4, y + 3);
    }

    if (pos) {
      const line = (px: number, col: string, lbl: string) => {
        const y = toY(px); if (y < padT - 4 || y > h - padB + 4) return;
        ctx.strokeStyle = col; ctx.lineWidth = 1.4; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = col; ctx.font = "bold 9px monospace"; ctx.textAlign = "left"; ctx.fillText(lbl, padL + 4, y - 3);
      };
      line(pos.tpPx, "#00ffa3", `TP ${fmtPx(pos.tpPx)}`);
      line(pos.entryPx, "#00f0ff", `ENTRY ${fmtPx(pos.entryPx)}`);
      line(pos.slPx, "#ff3b6b", `SL ${fmtPx(pos.slPx)}`);
    }

    const stepX = cw / slice.length, bodyW = Math.max(2, stepX * 0.65);
    slice.forEach((b, idx) => {
      const x = padL + idx * stepX + stepX / 2, col = b.c >= b.o ? "#00ffa3" : "#ff3b6b";
      ctx.strokeStyle = col; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x, toY(b.h)); ctx.lineTo(x, toY(b.l)); ctx.stroke();
      ctx.fillStyle = col;
      ctx.fillRect(x - bodyW / 2, Math.min(toY(b.o), toY(b.c)), bodyW, Math.max(1.5, Math.abs(toY(b.c) - toY(b.o))));
    });

    // Draw EMA9 (Cyan) & EMA21 (Pink/Purple)
    const drawLine = (arr: number[], col: string) => {
      ctx.beginPath();
      arr.forEach((val, idx) => { const x = padL + idx * stepX + stepX / 2, y = toY(val); idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); });
      ctx.strokeStyle = col; ctx.lineWidth = 1.3; ctx.stroke();
    };
    drawLine(e9, "rgba(0,240,255,0.8)");
    drawLine(e21, "rgba(255,42,133,0.75)");

    const livePx = srv?.marketData?.[selectedSymbol]?.lastPx || slice[slice.length - 1].c;
    const ly = toY(livePx);
    if (ly >= padT && ly <= h - padB) {
      ctx.fillStyle = "#00f0ff"; ctx.fillRect(w - padR + 2, ly - 8, padR - 4, 16);
      ctx.fillStyle = "#02050e"; ctx.font = "bold 9px monospace"; ctx.textAlign = "left";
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
  const maxHistAbs = Math.max(1, ...histList.map((h) => Math.abs(Number(h.pnl || 0))));

  return (
    <>
      <style>{APP_CSS}</style>
      <div className="row" style={{ padding: "6px 2px" }}>
        <div className="brand"><span>⚡ OKX <span style={{ color: "var(--cyan)" }}>ASTRA</span> <span style={{ color: "var(--pink)", fontSize: 12 }}>v13</span></span></div>
        <div className="row" style={{ gap: 5 }}>
          <span className="badge mono">BTC:{st?.btcBias || "FLAT"}</span>
          <span className="badge mono">{s?.leverage || 5}x • 2.4R</span>
        </div>
      </div>

      <div className="row mono" style={{ fontSize: 10.5, color: "var(--muted)", marginBottom: 8 }}>
        <span>{connStatus === "connected" ? "🟢 RAILWAY 24/7" : connStatus === "unset" ? "⚠️ SET URL" : "🟠 OFFLINE"} • {(s?.mode || "PAPER").toUpperCase()} • AI {s?.useAi ? "ON" : "QUANT"} • TG {s?.tgEnabled ? "ON" : "OFF"}</span>
        <span style={{ color: "var(--cyan)" }}>{st?.dailySignals || 0}/{s?.dailySignalTarget || 300} SIG</span>
      </div>

      {connStatus !== "connected" && (
        <div className="hud-card" style={{ borderColor: "var(--amber)" }}>
          <div className="row">
            <span className="mono" style={{ fontSize: 11, color: "var(--amber)" }}>{connError || "Enter your Railway URL in 🔑"}</span>
            <button className="btn btn-cyan" onClick={() => { setModalErr(""); setFUrl(serverUrl); setFPin(serverPin); setOpenModal("keys"); }}>Connect</button>
          </div>
        </div>
      )}

      {/* LIVE P&L EQUITY & PERFORMANCE VISUAL CARD */}
      <div className="hud-card">
        <div className="row">
          <div>
            <div className="equity-val mono">${n(eq, 2)}</div>
            <div className="mono" style={{ fontSize: 11.5, marginTop: 2 }}>
              <span className={totalPnl >= 0 ? "pos-green" : "neg-red"} style={{ fontWeight: 800 }}>
                {totalPnl >= 0 ? "+" : ""}${n(totalPnl, 2)} ({totalPnlPct >= 0 ? "+" : ""}{n(totalPnlPct, 2)}%)
              </span>
              <span style={{ color: "var(--muted)", marginLeft: 8 }}>DD <b className="neg-red">{n(st?.maxDdPct, 2)}%</b></span>
            </div>
          </div>
          <div className="row" style={{ gap: 5 }}>
            <button className="btn" onClick={() => apiCall("/api/pause", "POST", { paused: !st?.paused }).catch(() => {})}>{st?.paused ? "▶" : "||"}</button>
            <button className="btn" onClick={() => { setModalErr(""); setFUrl(serverUrl); setFPin(serverPin); if (s) { setFMode(s.mode); setFGroqModel(s.groqModel); setFUseAi(s.useAi); } setOpenModal("keys"); }}>🔑</button>
            <button className="btn" onClick={() => { setModalErr(""); if (s) setFTgOn(s.tgEnabled); setOpenModal("tg"); }}>✈️</button>
            <button className="btn" onClick={() => { setModalErr(""); if (s) { setFLev(s.leverage); setFMaxPos(s.maxPositions); setFAlloc(s.allocPct); setFMinCons(s.minConsensus); setFDailyLoss(s.dailyMaxLossPct); } setOpenModal("settings"); }}>⚙️</button>
          </div>
        </div>

        {/* Live Equity Curve */}
        <canvas ref={pnlCanvasRef} id="pnlCanvas" width={360} height={96} />

        {/* Win/Loss Ratio Bar + Profit Factor Telemetry */}
        <div style={{ marginTop: 8 }}>
          <div className="row mono" style={{ fontSize: 10, color: "var(--muted)", marginBottom: 4 }}>
            <span>WIN RATE <b className="pos-green">{winRate}%</b> ({st?.wins || 0}W/{st?.losses || 0}L)</span>
            <span>PF <b style={{ color: "var(--cyan)" }}>{n(st?.profitFactor, 2)}</b></span>
          </div>
          <div className="bar-bg">
            <div className="bar-fill" style={{ width: `${winRate}%`, background: "linear-gradient(90deg,#00ffa3,#00f0ff)" }} />
          </div>
          <div className="row mono" style={{ fontSize: 10, color: "var(--muted)", marginTop: 5 }}>
            <span>Avg Win: <b className="pos-green">+${n(st?.avgWin, 2)}</b></span>
            <span>Realized: <b className={(st?.realizedPnl || 0) >= 0 ? "pos-green" : "neg-red"}>${n(st?.realizedPnl, 2)}</b></span>
            <span>Avg Loss: <b className="neg-red">-${n(st?.avgLoss, 2)}</b></span>
          </div>
        </div>
      </div>

      <div className="grid3">
        <div className="stat-box"><div className="stat-lbl">Signals/Day</div><div className="stat-num mono" style={{ color: "var(--cyan)" }}>{st?.dailySignals || 0}<span style={{ fontSize: 10, color: "var(--muted)" }}>/300</span></div></div>
        <div className="stat-box"><div className="stat-lbl">Open Pos</div><div className="stat-num mono" style={{ color: "var(--purple)" }}>{posList.length}/{s?.maxPositions || 2}</div></div>
        <div className="stat-box"><div className="stat-lbl">Unrealized</div><div className={`stat-num mono ${(st?.unrealizedPnl || 0) >= 0 ? "pos-green" : "neg-red"}`}>{(st?.unrealizedPnl || 0) >= 0 ? "+" : ""}${n(st?.unrealizedPnl, 2)}</div></div>
      </div>

      {/* SCI-FI 10-AGENT WHEEL */}
      <div className="hud-card">
        <div className="row mono" style={{ fontSize: 11, marginBottom: 4 }}>
          <span style={{ color: "var(--cyan)", fontWeight: 800 }}>ASTRA NEURAL WHEEL • 10 AGENTS</span>
          <span style={{ color: "var(--pink)" }}>{st?.scansPerSec || 0} c/s • {v?.sym?.replace("-SWAP", "") || "--"}</span>
        </div>
        <canvas ref={wheelRef} id="wheelCanvas" width={360} height={265} />
        <div className={`verdict-pill mono ${v?.verdict === "BUY" ? "v-buy" : v?.verdict === "SELL" ? "v-sell" : "v-block"}`}>
          {v?.verdict || "SCAN"} • {v?.sym?.replace("-SWAP", "") || ""} ({n(v?.consensus, 2)})
        </div>
        <div className="mono" style={{ fontSize: 10.5, color: "var(--muted)", textAlign: "center" }}>{v?.reason || "Evaluating 30 OKX meme perpetuals..."}</div>
      </div>

      {/* INTERACTIVE LIVE CANDLE + EMA + TP/SL CHART */}
      <div className="hud-card">
        <div className="row" style={{ marginBottom: 6 }}>
          <select value={selectedSymbol} onChange={(e) => { setSelectedSymbol(e.target.value); viewRef.current = { visibleCount: 42, rightOffset: 0, yZoom: 1, yPanPct: 0 }; }}
            style={{ background: "#040814", color: "#00f0ff", border: "1px solid rgba(0,240,255,.35)", borderRadius: 8, padding: "5px 8px", fontWeight: 800, fontSize: 12 }}>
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
            const rect = e.currentTarget.getBoundingClientRect(), relX = (e.clientX - rect.left) / Math.max(1, rect.width - 68);
            const vw = viewRef.current, vis = Math.max(12, Math.min(candles.length, Math.round(vw.visibleCount))), rOff = Math.max(0, Math.min(candles.length - vis, Math.round(vw.rightOffset)));
            const b = candles[Math.max(0, Math.min(candles.length - 1, Math.max(0, candles.length - rOff - vis) + Math.floor(relX * vis)))];
            if (b) setHoverInfo(`O:${fmtPx(b.o)} H:${fmtPx(b.h)} L:${fmtPx(b.l)} C:${fmtPx(b.c)}`);
          }} />
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn btn-buy" onClick={() => apiCall("/api/trade", "POST", { symbol: selectedSymbol, side: "long" }).catch((e) => setConnError(e.message))}>BUY {shortBase}</button>
          <button className="btn btn-sell" onClick={() => apiCall("/api/trade", "POST", { symbol: selectedSymbol, side: "short" }).catch((e) => setConnError(e.message))}>SELL {shortBase}</button>
        </div>
      </div>

      {/* ACTIVE POSITIONS WITH SL -> TP PROGRESS METER */}
      {posList.length > 0 && (
        <div className="hud-card">
          <div className="row" style={{ marginBottom: 6 }}>
            <span className="mono" style={{ color: "var(--cyan)", fontWeight: 800 }}>ACTIVE POSITIONS ({posList.length})</span>
            <button className="btn btn-danger" onClick={() => apiCall("/api/close", "POST", { all: true }).catch(() => {})}>CLOSE ALL</button>
          </div>
          {posList.map((p) => {
            const curPx = st?.marketData?.[p.instId]?.lastPx || p.entryPx;
            const uPnl = (p.side === "long" ? 1 : -1) * (curPx - p.entryPx) * p.sz * p.ctVal;
            const roe = p.marginUsed > 0 ? (uPnl / p.marginUsed) * 100 : 0;
            const totalRange = Math.abs(p.tpPx - p.slPx) || 1;
            const prog = Math.max(0, Math.min(100, (Math.abs(curPx - p.slPx) / totalRange) * 100));
            return (
              <div key={p.instId} style={{ background: "rgba(4,9,22,.9)", border: `1px solid ${uPnl >= 0 ? "rgba(0,255,163,.38)" : "rgba(255,59,107,.38)"}`, borderRadius: 10, padding: 9, marginTop: 6 }}>
                <div className="row">
                  <span><b className={p.side === "long" ? "pos-green" : "neg-red"}>{p.side.toUpperCase()}</b> <b>{p.instId}</b></span>
                  <button className="btn btn-danger" onClick={() => apiCall("/api/close", "POST", { symbol: p.instId }).catch(() => {})}>CLOSE</button>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 4 }}>
                  <span>Entry: {fmtPx(p.entryPx)}</span>
                  <span className={uPnl >= 0 ? "pos-green" : "neg-red"} style={{ fontWeight: 800 }}>{uPnl >= 0 ? "+" : ""}${n(uPnl, 2)} ({n(roe, 1)}%)</span>
                </div>
                <div className="bar-bg" style={{ marginTop: 6, height: 6 }}>
                  <div className="bar-fill" style={{ width: `${prog}%`, background: uPnl >= 0 ? "linear-gradient(90deg,#00f0ff,#00ffa3)" : "linear-gradient(90deg,#ff3b6b,#ffb703)" }} />
                </div>
                <div className="row mono" style={{ fontSize: 10, marginTop: 4, color: "var(--muted)" }}>
                  <span style={{ color: "var(--red)" }}>SL {fmtPx(p.slPx)} {p.beLocked ? "🔒" : ""}</span>
                  <span style={{ color: "var(--teal)" }}>TP {fmtPx(p.tpPx)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* $ tail -f sheet.log WITH P&L BARS */}
      <div className="hud-card">
        <div className="row" style={{ marginBottom: 6 }}>
          <span className="mono" style={{ color: "var(--cyan)", fontWeight: 800 }}>$ tail -f sheet.log</span>
          <span className="mono" style={{ fontSize: 10.5, color: "var(--muted)" }}>{histList.length} Trades</span>
        </div>
        {histList.length === 0 ? <div className="mono" style={{ color: "var(--muted)", fontSize: 11 }}>Waiting for next 15m-aligned execution...</div> : (
          <div style={{ maxHeight: 240, overflowY: "auto" }}>
            {histList.map((h) => {
              const barPct = Math.min(100, Math.max(6, (Math.abs(Number(h.pnl || 0)) / maxHistAbs) * 100));
              const win = Number(h.pnl) >= 0;
              return (
                <div key={h.id} className="sheet-row mono" onClick={() => setSelectedSymbol(h.instId)}>
                  <div className="row">
                    <span><b className={h.side === "long" ? "pos-green" : "neg-red"}>{h.side === "long" ? "BUY" : "SELL"}</b> {h.instId.replace("-SWAP", "")}</span>
                    <span style={{ color: "var(--muted)" }}>{fmtPx(h.entryPx)}→{fmtPx(h.exitPx)}</span>
                    <span className={win ? "pos-green" : "neg-red"} style={{ fontWeight: 800 }}>{win ? "+" : ""}${n(h.pnl, 2)}</span>
                  </div>
                  <div style={{ width: "100%", height: 3, background: "#0b1428", borderRadius: 4, marginTop: 3, overflow: "hidden" }}>
                    <div style={{ width: `${barPct}%`, height: "100%", background: win ? "#00ffa3" : "#ff3b6b" }} />
                  </div>
                </div>
              );
            })}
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
          <div className="field"><label>OKX Key</label><input type="password" value={fOkxKey} onChange={(e) => setFOkxKey(e.target.value)} /></div>
          <div className="field"><label>OKX Secret</label><input type="password" value={fOkxSec} onChange={(e) => setFOkxSec(e.target.value)} /></div>
          <div className="field"><label>OKX Passphrase</label><input type="password" value={fOkxPass} onChange={(e) => setFOkxPass(e.target.value)} /></div>
          <div className="field"><label>Groq API Key</label><input type="password" value={fGroqKey} onChange={(e) => setFGroqKey(e.target.value)} /></div>
          <div className="field"><label>Groq Model</label><input type="text" value={fGroqModel} onChange={(e) => setFGroqModel(e.target.value)} /></div>
          <div className="field"><label>Groq AI</label><select value={String(fUseAi)} onChange={(e) => setFUseAi(e.target.value === "true")}><option value="false">OFF (Pure Quant)</option><option value="true">ON (Groq AI)</option></select></div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
            <button className="btn btn-cyan" disabled={saving} onClick={async () => {
              const u = cleanUrl(fUrl);
              if (!u) { setModalErr("Enter Railway URL."); return; }
              setSaving(true); setModalErr("");
              try {
                localStorage.setItem(CONN_STORAGE, JSON.stringify({ serverUrl: u, serverPin: fPin }));
                setServerUrl(u); setServerPin(fPin);
                await apiCall("/api/keys", "POST", { mode: fMode, okxKey: fOkxKey, okxSecret: fOkxSec, okxPass: fOkxPass, groqKey: fGroqKey, groqModel: fGroqModel, useAi: fUseAi }, u, fPin);
                setOpenModal(null);
              } catch (e: any) { setModalErr(e?.message || "Failed."); } finally { setSaving(false); }
            }}>{saving ? "Saving..." : "Save & Connect"}</button>
          </div>
        </div></div>
      )}

      {openModal === "tg" && (
        <div className="modal-bg open"><div className="modal">
          <h3>✈️ Telegram Alerts</h3>
          {modalErr && <div className="err-box mono">{modalErr}</div>}
          <div className="field"><label>Enabled</label><select value={String(fTgOn)} onChange={(e) => setFTgOn(e.target.value === "true")}><option value="false">OFF</option><option value="true">ON</option></select></div>
          <div className="field"><label>Token</label><input type="password" value={fTgToken} onChange={(e) => setFTgToken(e.target.value)} /></div>
          <div className="field"><label>Chat ID</label><input type="text" value={fTgChat} onChange={(e) => setFTgChat(e.target.value)} /></div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn" disabled={saving} onClick={async () => {
              setSaving(true); setModalErr("");
              try { await apiCall("/api/telegram", "POST", { tgEnabled: true, tgToken: fTgToken, tgChatId: fTgChat, test: true }); }
              catch (e: any) { setModalErr(e?.message || "Failed."); } finally { setSaving(false); }
            }}>Test</button>
            <button className="btn" onClick={() => setOpenModal(null)}>Close</button>
            <button className="btn btn-cyan" disabled={saving} onClick={async () => {
              setSaving(true); setModalErr("");
              try { await apiCall("/api/telegram", "POST", { tgEnabled: fTgOn, tgToken: fTgToken, tgChatId: fTgChat }); setOpenModal(null); }
              catch (e: any) { setModalErr(e?.message || "Failed."); } finally { setSaving(false); }
            }}>{saving ? "Saving..." : "Save"}</button>
          </div>
        </div></div>
      )}

      {openModal === "settings" && (
        <div className="modal-bg open"><div className="modal">
          <h3>⚙️ Pro Desk Settings</h3>
          {modalErr && <div className="err-box mono">{modalErr}</div>}
          <div className="grid2">
            <div className="field"><label>Leverage</label><input type="number" min={1} max={20} value={fLev} onChange={(e) => setFLev(Number(e.target.value))} /></div>
            <div className="field"><label>Margin/Trade (%)</label><input type="number" min={10} max={95} value={fAlloc} onChange={(e) => setFAlloc(Number(e.target.value))} /></div>
          </div>
          <div className="grid2">
            <div className="field"><label>Max Concurrent</label><input type="number" min={1} max={4} value={fMaxPos} onChange={(e) => setFMaxPos(Number(e.target.value))} /></div>
            <div className="field"><label>Min Consensus</label><input type="number" step={0.05} min={0.5} max={0.95} value={fMinCons} onChange={(e) => setFMinCons(Number(e.target.value))} /></div>
          </div>
          <div className="field"><label>Daily Loss Halt (%)</label><input type="number" step={0.5} min={2} max={30} value={fDailyLoss} onChange={(e) => setFDailyLoss(Number(e.target.value))} /></div>
          <div className="row" style={{ marginTop: 12 }}>
            {isPaper && <button className="btn btn-danger" disabled={saving} onClick={async () => {
              setSaving(true); setModalErr("");
              try { await apiCall("/api/reset-paper", "POST", {}); setOpenModal(null); }
              catch (e: any) { setModalErr(e?.message || "Failed."); } finally { setSaving(false); }
            }}>Reset $1k</button>}
            <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
            <button className="btn btn-cyan" disabled={saving} onClick={async () => {
              setSaving(true); setModalErr("");
              try { await apiCall("/api/settings", "POST", { leverage: fLev, maxPositions: fMaxPos, allocPct: fAlloc, minConsensus: fMinCons, dailyMaxLossPct: fDailyLoss }); setOpenModal(null); }
              catch (e: any) { setModalErr(e?.message || "Failed."); } finally { setSaving(false); }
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
