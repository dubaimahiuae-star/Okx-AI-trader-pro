import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.PORT || 8080);
const OKX_BASE = "https://www.okx.com";
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || ".";
const STATE_FILE = path.join(DATA_DIR, "astra_state.json");
const SERVER_PIN = (process.env.ASTRA_PIN || "").trim();
const CONFIG_VERSION = 19;

const LIQUID_12_COINS = [
  "BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP", "XRP-USDT-SWAP",
  "DOGE-USDT-SWAP", "SUI-USDT-SWAP", "AVAX-USDT-SWAP", "LINK-USDT-SWAP",
  "ADA-USDT-SWAP", "BNB-USDT-SWAP", "TON-USDT-SWAP", "LTC-USDT-SWAP",
];

const DEFAULT_SETTINGS = {
  mode: (process.env.TRADING_MODE || "paper").toLowerCase(),
  okxKey: process.env.OKX_API_KEY || "",
  okxSecret: process.env.OKX_SECRET || "",
  okxPass: process.env.OKX_PASSWORD || "",
  groqKey: process.env.GROQ_API_KEY || "",
  groqModel: process.env.GROQ_MODEL || "openai/gpt-oss-20b",
  useAi: false,
  tgEnabled: (process.env.TG_ENABLED || "false") === "true",
  tgToken: process.env.TG_TOKEN || "",
  tgChatId: process.env.TG_CHAT_ID || "",
  symbols: LIQUID_12_COINS,
  timeframe: "15m",
  trendTimeframe: "1H",
  leverage: 5,
  maxPositions: 2,
  riskPerTradePct: 1.5, // Risk strictly 1.5% of account equity per trade
  maxMarginPerTradePct: 30,
  minAdx1h: 20,
  minSlPct: 1.2,
  maxSlPct: 2.8,
  cooldownMin: 60,
  dailyMaxLossPct: 4.5,
  fastPollMs: 5000,
  scanIntervalMs: 30000,
};

const state = {
  configVersion: CONFIG_VERSION,
  settings: { ...DEFAULT_SETTINGS },
  paused: false,
  startTime: Date.now(),
  scans: 0,
  scansPerSec: 0,
  wins: 0,
  losses: 0,
  streak: 0,
  realizedPnl: 0,
  dailyDate: new Date().toISOString().slice(0, 10),
  dailyPnl: 0,
  dailySignals: 0,
  dailyBlocked: 0,
  dailyHalted: false,
  paperEquity: 1000,
  liveEquity: 1000,
  liveAvail: 1000,
  peakEquity: 1000,
  maxDdPct: 0,
  posMode: "net_mode",
  timeOffsetMs: 0,
  btcBias: "FLAT",
  instruments: {},
  marketData: {},
  topSignals: [],
  activeVerdict: { sym: "BTC-USDT-SWAP", verdict: "SCAN", consensus: 0, reason: "Scanning 1H Trend + 15m Pullbacks...", agents: [] },
  positions: {},
  tradeHistory: [],
  cooldownUntil: {},
  lastClosedTs: {},
  lastFullScanAt: 0,
  logs: [],
};

function loadPersisted() {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const p = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    if (p.settings) {
      const migrated = p.configVersion === CONFIG_VERSION ? p.settings : { ...p.settings, ...DEFAULT_SETTINGS };
      state.settings = {
        ...DEFAULT_SETTINGS,
        ...migrated,
        okxKey: migrated.okxKey || DEFAULT_SETTINGS.okxKey,
        okxSecret: migrated.okxSecret || DEFAULT_SETTINGS.okxSecret,
        okxPass: migrated.okxPass || DEFAULT_SETTINGS.okxPass,
        tgToken: migrated.tgToken || DEFAULT_SETTINGS.tgToken,
        tgChatId: migrated.tgChatId || DEFAULT_SETTINGS.tgChatId,
      };
    }
    if (typeof p.scans === "number") state.scans = p.scans;
    if (typeof p.wins === "number") state.wins = p.wins;
    if (typeof p.losses === "number") state.losses = p.losses;
    if (typeof p.streak === "number") state.streak = p.streak;
    if (typeof p.realizedPnl === "number") state.realizedPnl = p.realizedPnl;
    if (typeof p.paperEquity === "number") state.paperEquity = p.paperEquity;
    if (typeof p.peakEquity === "number") state.peakEquity = p.peakEquity;
    if (typeof p.maxDdPct === "number") state.maxDdPct = p.maxDdPct;
    if (p.dailyDate === state.dailyDate) {
      state.dailyPnl = Number(p.dailyPnl || 0);
      state.dailySignals = Number(p.dailySignals || 0);
      state.dailyHalted = Boolean(p.dailyHalted);
    }
    if (p.positions && p.configVersion === CONFIG_VERSION) state.positions = p.positions;
    if (Array.isArray(p.tradeHistory)) state.tradeHistory = p.tradeHistory;
    if (typeof p.paused === "boolean") state.paused = p.paused;
    logMsg(`Pro 1H+15m Trend-Pullback Engine v19 loaded (1.5% risk/trade, 5x isolated).`);
  } catch (e) { logMsg(`State load warning: ${e.message}`, "WARN"); }
}

function savePersisted() {
  try {
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({
      configVersion: CONFIG_VERSION, settings: state.settings, paused: state.paused,
      scans: state.scans, wins: state.wins, losses: state.losses, streak: state.streak,
      realizedPnl: state.realizedPnl, dailyDate: state.dailyDate, dailyPnl: state.dailyPnl,
      dailySignals: state.dailySignals, dailyHalted: state.dailyHalted,
      paperEquity: state.paperEquity, peakEquity: state.peakEquity, maxDdPct: state.maxDdPct,
      positions: state.positions, tradeHistory: state.tradeHistory,
    }));
    fs.renameSync(tmp, STATE_FILE);
  } catch {}
}

function logMsg(msg, level = "INFO") {
  const line = `[${new Date().toISOString().slice(11, 19)}] [${level}] ${msg}`;
  console.log(line);
  state.logs.unshift(line);
  if (state.logs.length > 100) state.logs.pop();
}

async function sendTelegram(text) {
  const s = state.settings;
  if (!s.tgEnabled || !s.tgToken || !s.tgChatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${s.tgToken}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: s.tgChatId, text, parse_mode: "HTML" }),
    });
  } catch {}
}

function signOkx(secret, ts, method, reqPath, bodyStr) {
  return crypto.createHmac("sha256", secret).update(ts + method + reqPath + bodyStr).digest("base64");
}

async function okxPublic(reqPath) {
  const res = await fetch(`${OKX_BASE}${reqPath}`);
  const data = await res.json();
  if (data.code !== "0") throw new Error(data.msg || `OKX error ${data.code}`);
  return data.data;
}

async function okxPrivate(method, reqPath, bodyObj = null) {
  const s = state.settings;
  if (!s.okxKey || !s.okxSecret || !s.okxPass) throw new Error("OKX API credentials missing.");
  const ts = new Date(Date.now() + state.timeOffsetMs).toISOString();
  const bodyStr = bodyObj ? JSON.stringify(bodyObj) : "";
  const headers = {
    "Content-Type": "application/json",
    "OK-ACCESS-KEY": s.okxKey, "OK-ACCESS-SIGN": signOkx(s.okxSecret, ts, method, reqPath, bodyStr),
    "OK-ACCESS-TIMESTAMP": ts, "OK-ACCESS-PASSPHRASE": s.okxPass,
  };
  if (s.mode === "demo") headers["x-simulated-trading"] = "1";
  const res = await fetch(`${OKX_BASE}${reqPath}`, { method, headers, body: bodyStr || undefined });
  const data = await res.json();
  if (data.code !== "0") throw new Error(data.data?.[0]?.sMsg || data.msg || `OKX code ${data.code}`);
  return data.data;
}

async function ensureLeverage(instId) {
  if (state.settings.mode === "paper") return;
  const lever = String(state.settings.leverage);
  try {
    if (state.posMode === "long_short_mode") {
      for (const posSide of ["long", "short"]) await okxPrivate("POST", "/api/v5/account/set-leverage", { instId, lever, mgnMode: "isolated", posSide });
    } else await okxPrivate("POST", "/api/v5/account/set-leverage", { instId, lever, mgnMode: "isolated" });
  } catch {}
}

async function syncServerAndInstruments() {
  try {
    const tData = await okxPublic("/api/v5/public/time");
    if (tData?.[0]?.ts) state.timeOffsetMs = Number(tData[0].ts) - Date.now();
    const insts = await okxPublic("/api/v5/public/instruments?instType=SWAP");
    for (const i of insts) {
      if (i.state !== "live") continue;
      state.instruments[i.instId] = { ctVal: Number(i.ctVal || 1), lotSz: Number(i.lotSz || 1), minSz: Number(i.minSz || 1), tickSz: Number(i.tickSz || 0.0001) };
    }
    state.settings.symbols = state.settings.symbols.filter((sym) => Boolean(state.instruments[sym]));
    if (!state.settings.symbols.length) state.settings.symbols = LIQUID_12_COINS.filter((sym) => Boolean(state.instruments[sym]));
    if (state.settings.mode !== "paper" && state.settings.okxKey) {
      const cfg = await okxPrivate("GET", "/api/v5/account/config");
      if (cfg?.[0]?.posMode) state.posMode = cfg[0].posMode;
    }
  } catch (e) { logMsg(`Sync warning: ${e.message}`, "WARN"); }
}

function countDecimals(val) {
  const str = String(val).toLowerCase();
  if (str.includes("e-")) { const [b, e] = str.split("e-"); return (b.split(".")[1] || "").length + Number(e); }
  return (str.split(".")[1] || "").length;
}
const roundStep = (val, step) => (!step || step <= 0 ? val : Number((Math.floor(val / step) * step).toFixed(Math.min(12, countDecimals(step)))));
const formatTick = (val, tickSz) => Number(val).toFixed(Math.min(12, countDecimals(tickSz)));

function parseClosedCandles(raw) {
  return [...raw].reverse().map((c) => ({ ts: Number(c[0]), o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]), closed: c[8] === "1" })).filter((c) => c.closed);
}

function computeWilderATRSeries(candles, length = 14) {
  const n = candles.length, tr = new Array(n).fill(0);
  for (let i = 0; i < n; i++) tr[i] = i === 0 ? candles[i].h - candles[i].l : Math.max(candles[i].h - candles[i].l, Math.abs(candles[i].h - candles[i - 1].c), Math.abs(candles[i].l - candles[i - 1].c));
  const atr = new Array(n).fill(NaN);
  if (n < length) return atr;
  let sum = 0; for (let i = 0; i < length; i++) sum += tr[i];
  atr[length - 1] = sum / length;
  for (let i = length; i < n; i++) atr[i] = atr[i - 1] * ((length - 1) / length) + tr[i] / length;
  return atr;
}

function computeADXSeries(candles, length = 14) {
  const n = candles.length;
  const adxArr = new Array(n).fill(20), pdiArr = new Array(n).fill(20), mdiArr = new Array(n).fill(20);
  if (n < length * 2 + 2) return { adxArr, pdiArr, mdiArr };
  const tr = [], pdm = [], mdm = [];
  for (let i = 1; i < n; i++) {
    const up = candles[i].h - candles[i - 1].h, dn = candles[i - 1].l - candles[i].l;
    pdm.push(up > dn && up > 0 ? up : 0);
    mdm.push(dn > up && dn > 0 ? dn : 0);
    tr.push(Math.max(candles[i].h - candles[i].l, Math.abs(candles[i].h - candles[i - 1].c), Math.abs(candles[i].l - candles[i - 1].c)));
  }
  let sTR = 0, sP = 0, sM = 0;
  for (let i = 0; i < length; i++) { sTR += tr[i]; sP += pdm[i]; sM += mdm[i]; }
  const dx = [];
  for (let i = length; i < tr.length; i++) {
    if (i > length) { sTR = sTR - sTR / length + tr[i]; sP = sP - sP / length + pdm[i]; sM = sM - sM / length + mdm[i]; }
    const pdi = sTR > 0 ? (100 * sP) / sTR : 0, mdi = sTR > 0 ? (100 * sM) / sTR : 0;
    dx.push({ idx: i + 1, d: pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0, pdi, mdi });
  }
  if (dx.length >= length) {
    let adx = dx.slice(0, length).reduce((a, b) => a + b.d, 0) / length;
    for (let k = length; k < dx.length; k++) {
      adx = (adx * (length - 1) + dx[k].d) / length;
      adxArr[dx[k].idx] = adx; pdiArr[dx[k].idx] = dx[k].pdi; mdiArr[dx[k].idx] = dx[k].mdi;
    }
  }
  return { adxArr, pdiArr, mdiArr };
}

function computeEMASeries(vals, span) {
  const k = 2 / (span + 1), out = [vals[0]];
  for (let i = 1; i < vals.length; i++) out.push(vals[i] * k + out[i - 1] * (1 - k));
  return out;
}

function computeRSISeries(closes, len = 14) {
  const out = new Array(closes.length).fill(50);
  if (closes.length <= len) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= len; i++) { const d = closes[i] - closes[i - 1]; if (d >= 0) g += d; else l -= d; }
  let ag = g / len, al = l / len;
  out[len] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  for (let i = len + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (len - 1) + (d > 0 ? d : 0)) / len;
    al = (al * (len - 1) + (d < 0 ? -d : 0)) / len;
    out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  return out;
}

// ---------------- SHARED PRO 1H TREND + 15M PULLBACK EVALUATOR ----------------
function buildCoinIndicators(c15, c1h) {
  const cl15 = c15.map((x) => x.c), cl1h = c1h.map((x) => x.c);
  const ema9_15 = computeEMASeries(cl15, 9), ema21_15 = computeEMASeries(cl15, 21), ema50_15 = computeEMASeries(cl15, 50);
  const rsi15 = computeRSISeries(cl15, 14), atr15 = computeWilderATRSeries(c15, 14);
  const avgVol15 = new Array(c15.length).fill(1);
  let vSum = 0;
  for (let i = 0; i < c15.length; i++) {
    if (i >= 21) vSum -= c15[i - 21].v;
    if (i >= 1) vSum += c15[i - 1].v;
    if (i >= 21) avgVol15[i] = vSum / 20 || 1;
  }
  const ema20_1h = computeEMASeries(cl1h, 20), ema50_1h = computeEMASeries(cl1h, 50);
  const { adxArr: adx1h, pdiArr: pdi1h, mdiArr: mdi1h } = computeADXSeries(c1h, 14);
  return { c15, c1h, ema9_15, ema21_15, ema50_15, rsi15, atr15, avgVol15, ema20_1h, ema50_1h, adx1h, pdi1h, mdi1h };
}

function checkSetupAtIndex(ind, i15, j1h, btcBias, s) {
  if (i15 < 52 || j1h < 52) return null;
  const b = ind.c15[i15], b1h = ind.c1h[j1h];
  const adx = ind.adx1h[j1h], pdi = ind.pdi1h[j1h], mdi = ind.mdi1h[j1h];
  const e20_1h = ind.ema20_1h[j1h], e50_1h = ind.ema50_1h[j1h];

  const trend1hBull = b1h.c > e50_1h && e20_1h > e50_1h && pdi > mdi && adx >= s.minAdx1h;
  const trend1hBear = b1h.c < e50_1h && e20_1h < e50_1h && mdi > pdi && adx >= s.minAdx1h;

  const atr = ind.atr15[i15] || b.c * 0.008;
  const e9 = ind.ema9_15[i15], e21 = ind.ema21_15[i15], e50 = ind.ema50_15[i15];
  const rsi = ind.rsi15[i15];
  const volR = b.v / (ind.avgVol15[i15] || 1);

  // Pullback check in last 4 closed 15m candles
  let pulledToSupport = false, pulledToResist = false;
  for (let k = i15 - 3; k <= i15; k++) {
    if (ind.c15[k].l <= ind.ema21_15[k] * 1.003 || ind.rsi15[k] <= 48) pulledToSupport = true;
    if (ind.c15[k].h >= ind.ema21_15[k] * 0.997 || ind.rsi15[k] >= 52) pulledToResist = true;
  }

  const extAtr = atr > 0 ? Math.abs(b.c - e21) / atr : 0;
  let signalSide = null;
  let slDist = 0;

  if (trend1hBull && btcBias !== "BEAR" && pulledToSupport && b.c > b.o && b.c > e9 && e21 >= e50 * 0.998 && rsi >= 42 && rsi <= 64 && volR >= 0.95 && extAtr <= 1.6) {
    signalSide = "long";
    const swingLo = Math.min(...ind.c15.slice(i15 - 4, i15 + 1).map((x) => x.l)) - 0.5 * atr;
    const rawSl = Math.max(b.c - swingLo, 2.0 * atr);
    slDist = Math.min(b.c * (s.maxSlPct / 100), Math.max(b.c * (s.minSlPct / 100), rawSl));
  } else if (trend1hBear && btcBias !== "BULL" && pulledToResist && b.c < b.o && b.c < e9 && e21 <= e50 * 1.002 && rsi >= 36 && rsi <= 58 && volR >= 0.95 && extAtr <= 1.6) {
    signalSide = "short";
    const swingHi = Math.max(...ind.c15.slice(i15 - 4, i15 + 1).map((x) => x.h)) + 0.5 * atr;
    const rawSl = Math.max(swingHi - b.c, 2.0 * atr);
    slDist = Math.min(b.c * (s.maxSlPct / 100), Math.max(b.c * (s.minSlPct / 100), rawSl));
  }

  const agents = [
    { id: "1H", vote: trend1hBull ? 1 : trend1hBear ? -1 : 0 },
    { id: "ADX", vote: adx >= s.minAdx1h ? (pdi > mdi ? 1 : -1) : 0 },
    { id: "PBK", vote: signalSide === "long" ? 1 : signalSide === "short" ? -1 : 0 },
    { id: "EMA", vote: b.c > e9 && e9 > e21 ? 1 : b.c < e9 && e9 < e21 ? -1 : 0 },
    { id: "RSI", vote: rsi >= 42 && rsi <= 64 ? 1 : rsi <= 58 && rsi >= 36 ? -1 : 0 },
    { id: "VOL", vote: volR >= 1.0 ? (b.c > b.o ? 1 : -1) : 0 },
    { id: "ATR", vote: (atr / b.c) * 100 >= 0.25 ? 1 : 0 },
    { id: "BTC", vote: btcBias === "BULL" ? 1 : btcBias === "BEAR" ? -1 : 0 },
    { id: "EXT", vote: extAtr <= 1.6 ? 1 : -1 },
  ];

  const agree = Math.max(agents.filter((a) => a.vote > 0).length, agents.filter((a) => a.vote < 0).length);
  return {
    signalSide,
    slDist,
    atr15: atr,
    adx1h: adx,
    rsi15: rsi,
    volRatio: volR,
    trend1h: trend1hBull ? "BULL" : trend1hBear ? "BEAR" : "FLAT",
    consensus: Number((agree / 10).toFixed(2)),
    score: signalSide ? adx * 1.5 + volR * 10 + agree * 6 : 0,
    agents,
  };
}

// ---------------- OKX EXECUTION & RISK-BASED SIZING ----------------
async function placeOkxMarket(instId, orderSide, szStr, posSideForHedge, reduceOnlyNet) {
  if (state.settings.mode === "paper") return null;
  const body = { instId, tdMode: "isolated", side: orderSide, ordType: "market", sz: szStr };
  if (state.posMode === "long_short_mode") body.posSide = posSideForHedge;
  else if (reduceOnlyNet) body.reduceOnly = true;
  const res = await okxPrivate("POST", "/api/v5/trade/order", body);
  const ordId = res?.[0]?.ordId;
  if (ordId) {
    const det = await okxPrivate("GET", `/api/v5/trade/order?instId=${instId}&ordId=${ordId}`);
    if (det?.[0]?.avgPx && Number(det[0].avgPx) > 0) return Number(det[0].avgPx);
  }
  return null;
}

async function cancelExchangeAlgos(instId) {
  if (state.settings.mode === "paper") return;
  const list = await okxPrivate("GET", `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId}&ordType=conditional`);
  if (list.length) await okxPrivate("POST", "/api/v5/trade/cancel-algos", list.map((a) => ({ algoId: a.algoId, instId })));
}

async function syncExchangeSL(instId, posSide, szStr, slPrice) {
  if (state.settings.mode === "paper" || !slPrice || slPrice <= 0) return;
  const inst = state.instruments[instId] || { tickSz: 0.0001 }, slStr = formatTick(slPrice, inst.tickSz);
  const existing = await okxPrivate("GET", `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId}&ordType=conditional`);
  if (existing.length === 1) {
    try { await okxPrivate("POST", "/api/v5/trade/amend-algos", { instId, algoId: existing[0].algoId, newSz: szStr, newSlTriggerPx: slStr, newSlOrdPx: "-1" }); return; }
    catch { await cancelExchangeAlgos(instId); }
  } else if (existing.length > 1) await cancelExchangeAlgos(instId);

  const body = { instId, tdMode: "isolated", side: posSide === "long" ? "sell" : "buy", ordType: "conditional", sz: szStr, slTriggerPx: slStr, slOrdPx: "-1", slTriggerPxType: "last" };
  if (state.posMode === "long_short_mode") body.posSide = posSide; else body.reduceOnly = true;
  await okxPrivate("POST", "/api/v5/trade/order-algo", body);
}

function getLivePortfolioStats() {
  const s = state.settings;
  let unrealizedPnl = 0, marginUsedTotal = 0;
  for (const pos of Object.values(state.positions)) {
    const curPx = state.marketData[pos.instId]?.lastPx || pos.entryPx;
    unrealizedPnl += (pos.side === "long" ? 1 : -1) * (curPx - pos.entryPx) * pos.sz * pos.ctVal;
    marginUsedTotal += pos.marginUsed || 0;
  }
  const isPaper = s.mode === "paper";
  const totalEquity = isPaper ? state.paperEquity + unrealizedPnl : state.liveEquity;
  const availBalance = isPaper ? Math.max(0, state.paperEquity - marginUsedTotal) : state.liveAvail;
  const totalPnl = isPaper ? totalEquity - 1000 : state.realizedPnl + unrealizedPnl;
  const totalPnlPct = (totalPnl / (isPaper ? 1000 : Math.max(1, totalEquity - totalPnl))) * 100;
  if (totalEquity > state.peakEquity) state.peakEquity = totalEquity;
  if (state.peakEquity > 0) state.maxDdPct = Math.min(state.maxDdPct, ((totalEquity - state.peakEquity) / state.peakEquity) * 100);
  return { unrealizedPnl, totalEquity, availBalance, totalPnl, totalPnlPct };
}

async function openTrade(instId, side, price, slDist, atr15, consensus, reason) {
  const s = state.settings;
  if (Object.keys(state.positions).length >= s.maxPositions || state.positions[instId]) return;
  await ensureLeverage(instId);

  const inst = state.instruments[instId] || { ctVal: 1, lotSz: 1, minSz: 1, tickSz: 0.0001 };
  const stats = getLivePortfolioStats();
  const eq = s.mode === "paper" ? state.paperEquity : state.liveEquity;

  // Risk-based position sizing: max loss on 1R SL = 1.5% of account equity!
  const slPct = slDist / price;
  const riskUsd = eq * (s.riskPerTradePct / 100);
  const targetNotional = Math.min(
    riskUsd / Math.max(0.008, slPct),
    eq * (s.maxMarginPerTradePct / 100) * s.leverage,
    stats.availBalance * 0.90 * s.leverage
  );

  const sz = roundStep(targetNotional / (price * inst.ctVal), inst.lotSz);
  if (sz < inst.minSz) return;
  const szStr = String(sz);

  let fillPx = price;
  if (s.mode !== "paper") fillPx = (await placeOkxMarket(instId, side === "long" ? "buy" : "sell", szStr, side, false)) || price;
  else state.paperEquity -= sz * inst.ctVal * fillPx * 0.0005;

  const slPx = Number(formatTick(side === "long" ? fillPx - slDist : fillPx + slDist, inst.tickSz));
  const tpPx = Number(formatTick(side === "long" ? fillPx + slDist * 3.5 : fillPx - slDist * 3.5, inst.tickSz)); // Display target; trails up to 6R+

  state.positions[instId] = {
    instId, side, sz, szStr, ctVal: inst.ctVal, marginUsed: (sz * inst.ctVal * fillPx) / s.leverage,
    entryPx: fillPx, slDist, atr15, slPx, tpPx, highPx: fillPx, lowPx: fillPx, beLocked: false, trailLevel: 0, consensus, reason, openedAt: Date.now(),
  };

  await syncExchangeSL(instId, side, szStr, slPx);
  savePersisted();
  logMsg(`OPEN ${side.toUpperCase()} ${instId} sz=${szStr} @ ${fillPx} | 1R SL=${slPx} (-${(slPct * 100).toFixed(2)}%)`);
  await sendTelegram(`📈 <b>OPEN ${side.toUpperCase()} ${instId}</b> (1.5% Risk @ ${s.leverage}x)\nEntry: <code>${fillPx}</code>\n1R SL: <code>${slPx}</code> | Target: <code>${tpPx}</code>\n${reason}`);
}

async function closeTrade(instId, exitPx, reason) {
  const pos = state.positions[instId], s = state.settings;
  if (!pos) return;
  if (s.mode !== "paper") {
    await placeOkxMarket(instId, pos.side === "long" ? "sell" : "buy", pos.szStr, pos.side, true);
    await cancelExchangeAlgos(instId);
  }
  const pnl = (pos.side === "long" ? 1 : -1) * (exitPx - pos.entryPx) * pos.sz * pos.ctVal - (s.mode === "paper" ? pos.sz * pos.ctVal * exitPx * 0.0005 : 0);
  if (s.mode === "paper") state.paperEquity += pnl;
  state.realizedPnl += pnl; state.dailyPnl += pnl;
  state.cooldownUntil[instId] = Date.now() + s.cooldownMin * 60000;

  if (pnl >= 0) { state.wins++; state.streak = state.streak >= 0 ? state.streak + 1 : 1; }
  else { state.losses++; state.streak = state.streak <= 0 ? state.streak - 1 : -1; }

  const eqNow = s.mode === "paper" ? state.paperEquity : state.liveEquity;
  if (eqNow > 0 && state.dailyPnl <= -(eqNow * (s.dailyMaxLossPct / 100))) {
    state.dailyHalted = true;
    logMsg(`DAILY LOSS HALT (-${s.dailyMaxLossPct}%) triggered.`, "WARN");
  }

  const roePct = pos.marginUsed > 0 ? (pnl / pos.marginUsed) * 100 : 0;
  state.tradeHistory.unshift({
    id: `${Date.now()}-${instId}`, instId, side: pos.side, entryPx: pos.entryPx, exitPx, pnl, roePct, reason, closedAt: Date.now(),
  });
  if (state.tradeHistory.length > 60) state.tradeHistory.length = 60;
  delete state.positions[instId];
  savePersisted();

  logMsg(`CLOSE ${pos.side.toUpperCase()} ${instId} @ ${exitPx} | PnL=$${pnl.toFixed(2)} (${roePct.toFixed(1)}%) | ${reason}`);
  await sendTelegram(`${pnl >= 0 ? "✅" : "🛑"} <b>CLOSE ${pos.side.toUpperCase()} ${instId}</b>\nPnL: <b>${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)} (${roePct.toFixed(1)}%)</b>\n${reason}`);
}

async function manageOpenTrade(instId, markPx, cur1hTrend) {
  const pos = state.positions[instId];
  if (!pos) return;
  const inst = state.instruments[instId] || { tickSz: 0.0001 };

  if (state.settings.mode === "paper" && ((pos.side === "long" && markPx <= pos.slPx) || (pos.side === "short" && markPx >= pos.slPx))) {
    await closeTrade(instId, pos.slPx, pos.trailLevel === 2 ? "Trailing Stop Profit" : pos.beLocked ? "Break-Even (+0.35R)" : "1R Stop Loss");
    return;
  }

  // Exit if 1H macro trend reverses cleanly against open position
  if ((pos.side === "long" && cur1hTrend === "BEAR") || (pos.side === "short" && cur1hTrend === "BULL")) {
    await closeTrade(instId, markPx, "1H Trend Reversal Exit");
    return;
  }

  const R = pos.slDist || pos.entryPx * 0.015;
  const atr = pos.atr15 || pos.entryPx * 0.008;
  let upd = false;

  if (pos.side === "long") {
    if (markPx > pos.highPx) pos.highPx = markPx;
    const peakR = (pos.highPx - pos.entryPx) / R;
    if (peakR >= 2.2) {
      pos.trailLevel = 2; pos.beLocked = true;
      const cand = Number(formatTick(Math.max(pos.entryPx + 1.0 * R, pos.highPx - 2.0 * atr), inst.tickSz));
      if (cand > pos.slPx) { pos.slPx = cand; upd = true; }
    } else if (peakR >= 1.5 && !pos.beLocked) {
      const cand = Number(formatTick(pos.entryPx + 0.35 * R, inst.tickSz));
      if (cand > pos.slPx) { pos.slPx = cand; pos.beLocked = true; pos.trailLevel = 1; upd = true; }
    }
  } else {
    if (markPx < pos.lowPx) pos.lowPx = markPx;
    const peakR = (pos.entryPx - pos.lowPx) / R;
    if (peakR >= 2.2) {
      pos.trailLevel = 2; pos.beLocked = true;
      const cand = Number(formatTick(Math.min(pos.entryPx - 1.0 * R, pos.lowPx + 2.0 * atr), inst.tickSz));
      if (cand < pos.slPx) { pos.slPx = cand; upd = true; }
    } else if (peakR >= 1.5 && !pos.beLocked) {
      const cand = Number(formatTick(pos.entryPx - 0.35 * R, inst.tickSz));
      if (cand < pos.slPx) { pos.slPx = cand; pos.beLocked = true; pos.trailLevel = 1; upd = true; }
    }
  }
  if (upd) { await syncExchangeSL(instId, pos.side, pos.szStr, pos.slPx); savePersisted(); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let scanning = false;

async function mainCycle() {
  if (state.paused || scanning) return;
  scanning = true;
  const cycleStart = Date.now(), s = state.settings;
  state.scans++;

  const today = new Date().toISOString().slice(0, 10);
  if (today !== state.dailyDate) { state.dailyDate = today; state.dailyPnl = 0; state.dailySignals = 0; state.dailyHalted = false; }

  try {
    const allTickers = await okxPublic("/api/v5/market/tickers?instType=SWAP");
    const tickMap = {};
    for (const t of allTickers) tickMap[t.instId] = t;

    if (s.mode !== "paper" && s.okxKey) {
      const bal = await okxPrivate("GET", "/api/v5/account/balance?ccy=USDT");
      const det = bal?.[0]?.details?.find((d) => d.ccy === "USDT") || {};
      state.liveEquity = Number(det.eq || bal?.[0]?.totalEq || state.liveEquity);
      state.liveAvail = Number(det.availEq || det.cashBal || state.liveEquity);

      const okxPos = await okxPrivate("GET", "/api/v5/account/positions?instType=SWAP");
      const liveIds = new Set(okxPos.filter((p) => Math.abs(Number(p.pos || 0)) > 0).map((p) => p.instId));
      for (const sym of Object.keys(state.positions)) {
        if (!liveIds.has(sym)) {
          await closeTrade(sym, Number(tickMap[sym]?.last || state.positions[sym].slPx), "Exchange SL Filled");
        }
      }
    }

    for (const sym of Object.keys(state.positions)) {
      if (tickMap[sym]) {
        const px = Number(tickMap[sym].last);
        if (state.marketData[sym]) state.marketData[sym].lastPx = px;
        await manageOpenTrade(sym, px, state.marketData[sym]?.trend1h || "FLAT");
      }
    }

    const now = Date.now();
    if (now - state.lastFullScanAt >= s.scanIntervalMs) {
      state.lastFullScanAt = now;

      try {
        const btcRaw1h = await okxPublic("/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=1H&limit=65");
        const btcC = parseClosedCandles(btcRaw1h).map((x) => x.c);
        if (btcC.length >= 52) {
          const e20 = computeEMASeries(btcC, 20), e50 = computeEMASeries(btcC, 50);
          const bc = btcC[btcC.length - 1], be20 = e20[e20.length - 1], be50 = e50[e50.length - 1];
          state.btcBias = bc > be50 && be20 > be50 ? "BULL" : bc < be50 && be20 < be50 ? "BEAR" : "FLAT";
        }
      } catch {}

      const cands = [];
      for (let i = 0; i < s.symbols.length; i += 4) {
        const batch = s.symbols.slice(i, i + 4);
        await Promise.all(batch.map(async (sym) => {
          try {
            const tk = tickMap[sym];
            if (!tk) return;
            const [raw15m, raw1h] = await Promise.all([
              okxPublic(`/api/v5/market/candles?instId=${sym}&bar=15m&limit=80`),
              okxPublic(`/api/v5/market/candles?instId=${sym}&bar=1H&limit=80`),
            ]);
            const c15 = parseClosedCandles(raw15m), c1h = parseClosedCandles(raw1h);
            const ind = buildCoinIndicators(c15, c1h);
            const res = checkSetupAtIndex(ind, c15.length - 1, c1h.length - 1, state.btcBias, s);
            if (!res) return;
            const lastPx = Number(tk.last), ask = Number(tk.askPx || lastPx), bid = Number(tk.bidPx || lastPx);
            const spreadBps = lastPx > 0 ? ((ask - bid) / lastPx) * 10000 : 0;

            state.marketData[sym] = {
              sym, candleTs: c15[c15.length - 1].ts, lastPx, atr15: res.atr15, atrPct: (res.atr15 / lastPx) * 100,
              rsi: res.rsi15, adx1h: res.adx1h, volRatio: res.volRatio, spreadBps, trend1h: res.trend1h,
              quantConsensus: res.consensus, agents: res.agents, ...res,
            };

            if (res.signalSide && spreadBps <= 5.0 && !state.positions[sym] && now >= (state.cooldownUntil[sym] || 0)) {
              cands.push(state.marketData[sym]);
            }
          } catch {}
        }));
        if (i + 4 < s.symbols.length) await sleep(120);
      }

      cands.sort((a, b) => b.score - a.score);
      state.topSignals = cands.slice(0, 5).map((c) => ({ sym: c.sym, side: c.signalSide, consensus: c.quantConsensus, rsi: c.rsi, vol: c.volRatio }));

      if (!state.dailyHalted && cands.length > 0 && Object.keys(state.positions).length < s.maxPositions) {
        const top = cands[0];
        if (top.candleTs > (state.lastClosedTs[top.sym] || 0)) {
          state.lastClosedTs[top.sym] = top.candleTs;
          state.dailySignals++;
          state.activeVerdict = {
            sym: top.sym, verdict: top.signalSide === "long" ? "BUY" : "SELL",
            consensus: top.quantConsensus,
            reason: `1H ${top.trend1h} + 15m Pullback (ADX ${top.adx1h.toFixed(0)}, RSI ${top.rsi.toFixed(0)})`,
            agents: [...top.agents, { id: "BTC", vote: state.btcBias === "BULL" ? 1 : state.btcBias === "BEAR" ? -1 : 0 }],
          };
          await openTrade(top.sym, top.signalSide, top.lastPx, top.slDist, top.atr15, top.quantConsensus, state.activeVerdict.reason);
        }
      } else if (Object.keys(state.positions).length > 0) {
        const first = Object.values(state.positions)[0];
        const m = state.marketData[first.instId];
        state.activeVerdict = {
          sym: first.instId, verdict: first.side === "long" ? "BUY" : "SELL",
          consensus: first.consensus || 0.85,
          reason: `RIDING 1H TREND (${Object.keys(state.positions).length}/${s.maxPositions}) • BTC ${state.btcBias}`,
          agents: m?.agents || [],
        };
      } else {
        state.activeVerdict = {
          sym: "BTC-USDT-SWAP", verdict: "BLOCK", consensus: 0.50,
          reason: state.dailyHalted ? "Daily Loss Halt Active" : `Waiting clean 1H Trend + 15m Pullback (BTC ${state.btcBias})`,
          agents: state.marketData["BTC-USDT-SWAP"]?.agents || [],
        };
      }
      state.scansPerSec = Math.round(s.symbols.length / Math.max(1, (Date.now() - cycleStart) / 1000));
    }

    getLivePortfolioStats();
    savePersisted();
  } catch (e) { logMsg(`Cycle error: ${e.message}`, "ERR"); }
  finally { scanning = false; }
}

// ---------------- REAL 90-DAY OKX HISTORICAL BACKTESTER ----------------
const btState = { running: false, progress: "Visit /api/backtest?start=1 to run 90-day OKX backtest.", result: null, error: null };

async function fetchHistoryBars(instId, bar, days) {
  const cutoff = Date.now() - days * 86400 * 1000;
  let all = [];
  const first = await okxPublic(`/api/v5/market/candles?instId=${instId}&bar=${bar}&limit=300`);
  all.push(...first);
  let oldestTs = first.length ? Number(first[first.length - 1][0]) : 0;
  while (oldestTs > cutoff) {
    await sleep(75);
    let page = [];
    for (let r = 0; r < 3; r++) {
      try { page = await okxPublic(`/api/v5/market/history-candles?instId=${instId}&bar=${bar}&after=${oldestTs}&limit=100`); break; }
      catch { await sleep(700); }
    }
    if (!page.length) break;
    all.push(...page);
    const nextOld = Number(page[page.length - 1][0]);
    if (nextOld >= oldestTs) break;
    oldestTs = nextOld;
  }
  const seen = new Set(), out = [];
  for (let i = all.length - 1; i >= 0; i--) {
    const c = all[i], ts = Number(c[0]);
    if (ts < cutoff || seen.has(ts) || c[8] !== "1") continue;
    seen.add(ts);
    out.push({ ts, o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]) });
  }
  return out;
}

async function run90DayBacktest() {
  btState.running = true; btState.error = null; btState.result = null;
  try {
    const syms = LIQUID_12_COINS.slice(0, 8), s = state.settings;
    const dataMap = {};
    for (let k = 0; k < syms.length; k++) {
      btState.progress = `Downloading 90d OKX 15m+1H candles: ${syms[k]} (${k + 1}/${syms.length})`;
      const [c15, c1h] = await Promise.all([fetchHistoryBars(syms[k], "15m", 90), fetchHistoryBars(syms[k], "1H", 90)]);
      if (c15.length > 100 && c1h.length > 100) dataMap[syms[k]] = buildCoinIndicators(c15, c1h);
    }

    const btc = dataMap["BTC-USDT-SWAP"];
    const tsSet = new Set();
    for (const sym of Object.keys(dataMap)) for (const b of dataMap[sym].c15) tsSet.add(b.ts);
    const timeline = [...tsSet].sort((a, b) => a - b);

    const idx15 = {}, ptr1h = {};
    for (const sym of Object.keys(dataMap)) { idx15[sym] = new Map(dataMap[sym].c15.map((b, i) => [b.ts, i])); ptr1h[sym] = 0; }

    let cash = 1000, peak = 1000, maxDd = 0, wins = 0, losses = 0, gWin = 0, gLoss = 0;
    const posMap = {}, cdMap = {};

    for (const ts of timeline) {
      let btcBias = "FLAT";
      if (btc) {
        while (ptr1h["BTC-USDT-SWAP"] + 1 < btc.c1h.length && btc.c1h[ptr1h["BTC-USDT-SWAP"] + 1].ts + 3600000 <= ts + 900000) ptr1h["BTC-USDT-SWAP"]++;
        const bj = ptr1h["BTC-USDT-SWAP"];
        if (bj >= 52) {
          const bc = btc.c1h[bj].c, e20 = btc.ema20_1h[bj], e50 = btc.ema50_1h[bj];
          btcBias = bc > e50 && e20 > e50 ? "BULL" : bc < e50 && e20 < e50 ? "BEAR" : "FLAT";
        }
      }

      const cands = [];
      for (const sym of Object.keys(dataMap)) {
        const ind = dataMap[sym], i = idx15[sym].get(ts);
        if (i === undefined || i < 55) continue;
        while (ptr1h[sym] + 1 < ind.c1h.length && ind.c1h[ptr1h[sym] + 1].ts + 3600000 <= ts + 900000) ptr1h[sym]++;
        const j = ptr1h[sym];
        if (j < 52) continue;

        const bar = ind.c15[i], res = checkSetupAtIndex(ind, i, j, btcBias, s);
        const pos = posMap[sym];
        if (pos) {
          let exitPx = null;
          if (pos.side === "long") {
            if (bar.l <= pos.slPx) exitPx = pos.slPx;
            else if (res && res.trend1h === "BEAR") exitPx = bar.c;
            else {
              if (bar.h > pos.hi) pos.hi = bar.h;
              const pR = (pos.hi - pos.entry) / pos.slDist;
              if (pR >= 2.2) pos.slPx = Math.max(pos.slPx, pos.entry + pos.slDist, pos.hi - 2.0 * pos.atr15);
              else if (pR >= 1.5) pos.slPx = Math.max(pos.slPx, pos.entry + 0.35 * pos.slDist);
            }
          } else {
            if (bar.h >= pos.slPx) exitPx = pos.slPx;
            else if (res && res.trend1h === "BULL") exitPx = bar.c;
            else {
              if (bar.l < pos.lo) pos.lo = bar.l;
              const pR = (pos.entry - pos.lo) / pos.slDist;
              if (pR >= 2.2) pos.slPx = Math.min(pos.slPx, pos.entry - pos.slDist, pos.lo + 2.0 * pos.atr15);
              else if (pR >= 1.5) pos.slPx = Math.min(pos.slPx, pos.entry - 0.35 * pos.slDist);
            }
          }
          if (exitPx !== null) {
            const net = (pos.side === "long" ? 1 : -1) * ((exitPx - pos.entry) / pos.entry) * pos.notional - pos.notional * 0.0005;
            cash += pos.margin + net;
            if (net >= 0) { wins++; gWin += net; } else { losses++; gLoss += Math.abs(net); }
            cdMap[sym] = ts + 60 * 60000;
            delete posMap[sym];
          }
          continue;
        }

        if (res && res.signalSide && ts >= (cdMap[sym] || 0)) {
          cands.push({ sym, px: bar.c, ...res });
        }
      }

      if (cands.length && Object.keys(posMap).length < s.maxPositions) {
        cands.sort((a, b) => b.score - a.score);
        for (const c of cands) {
          if (Object.keys(posMap).length >= s.maxPositions) break;
          const eqEst = cash + Object.values(posMap).reduce((a, p) => a + p.margin, 0);
          const notional = Math.min((eqEst * 0.015) / (c.slDist / c.px), eqEst * 0.30 * 5, cash * 0.90 * 5);
          const margin = notional / 5;
          if (margin < 10) continue;
          cash -= margin + notional * 0.0005;
          posMap[c.sym] = { side: c.signalSide, entry: c.px, margin, notional, slDist: c.slDist, atr15: c.atr15, hi: c.px, lo: c.px, slPx: c.signalSide === "long" ? c.px - c.slDist : c.px + c.slDist };
        }
      }

      const eqNow = cash + Object.values(posMap).reduce((a, p) => a + p.margin, 0);
      if (eqNow > peak) peak = eqNow;
      maxDd = Math.min(maxDd, ((eqNow - peak) / peak) * 100);
    }

    const finalEq = cash + Object.values(posMap).reduce((a, p) => a + p.margin, 0);
    btState.result = {
      strategy: "Pro 1H Trend + 15m Pullback (1.5% Risk/Trade, 5x, OKX 0.10% RT Fees)",
      days: 90,
      coins: Object.keys(dataMap),
      startEquity: 1000,
      finalEquity: Number(finalEq.toFixed(2)),
      netProfitPct: Number((((finalEq - 1000) / 1000) * 100).toFixed(2)),
      totalTrades: wins + losses,
      wins,
      losses,
      winRatePct: (wins + losses) ? Number(((wins / (wins + losses)) * 100).toFixed(1)) : 0,
      profitFactor: gLoss > 0 ? Number((gWin / gLoss).toFixed(2)) : 0,
      maxDrawdownPct: Number(maxDd.toFixed(2)),
    };
    btState.progress = "Completed";
  } catch (e) { btState.error = e.message; btState.progress = `Failed: ${e.message}`; }
  finally { btState.running = false; }
}

function sanitizeState() {
  const s = state.settings, stats = getLivePortfolioStats();
  let grossWin = 0, grossLoss = 0, wCnt = 0, lCnt = 0;
  const histAsc = [...state.tradeHistory].reverse();
  let runEq = stats.totalEquity - state.tradeHistory.reduce((a, h) => a + Number(h.pnl || 0), 0);
  const equityCurve = [Number(runEq.toFixed(2))];
  for (const h of histAsc) {
    const p = Number(h.pnl || 0); runEq += p; equityCurve.push(Number(runEq.toFixed(2)));
    if (p >= 0) { grossWin += p; wCnt++; } else { grossLoss += Math.abs(p); lCnt++; }
  }
  equityCurve.push(Number(stats.totalEquity.toFixed(2)));

  return {
    settings: { mode: s.mode, groqModel: s.groqModel, useAi: s.useAi, tgEnabled: s.tgEnabled, symbols: s.symbols, leverage: s.leverage, maxPositions: s.maxPositions, allocPct: s.maxMarginPerTradePct, minConsensus: 0.70, dailySignalTarget: 15, dailyMaxLossPct: s.dailyMaxLossPct },
    paused: state.paused, btcBias: state.btcBias, uptimeSec: Math.floor((Date.now() - state.startTime) / 1000),
    scans: state.scans, scansPerSec: state.scansPerSec, wins: state.wins, losses: state.losses, streak: state.streak,
    dailySignals: state.dailySignals, dailyBlocked: state.dailyBlocked,
    realizedPnl: state.realizedPnl, unrealizedPnl: stats.unrealizedPnl, totalEquity: stats.totalEquity,
    availBalance: stats.availBalance, totalPnl: stats.totalPnl, totalPnlPct: stats.totalPnlPct, maxDdPct: state.maxDdPct,
    avgWin: wCnt ? grossWin / wCnt : 0, avgLoss: lCnt ? grossLoss / lCnt : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0,
    equityCurve,
    activeVerdict: state.activeVerdict, topSignals: state.topSignals, marketData: state.marketData,
    positions: state.positions, tradeHistory: state.tradeHistory, logs: state.logs,
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ""; req.on("data", (c) => (raw += c));
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}
function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, x-astra-pin", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") { res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, x-astra-pin", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" }); return res.end(); }
  const fullUrl = req.url || "/", urlPath = fullUrl.split("?")[0];
  if (urlPath === "/api/backtest") {
    if (fullUrl.includes("start=1") && !btState.running) run90DayBacktest();
    return sendJson(res, 200, { ok: true, backtest: btState });
  }
  if (urlPath.startsWith("/api/")) {
    if (SERVER_PIN && req.headers["x-astra-pin"] !== SERVER_PIN) return sendJson(res, 401, { ok: false, error: "Invalid PIN" });
    try {
      if (urlPath === "/api/state" && req.method === "GET") return sendJson(res, 200, { ok: true, state: sanitizeState() });
      if (urlPath === "/api/candles" && req.method === "GET") {
        const u = new URL(fullUrl, "http://localhost");
        const instId = u.searchParams.get("instId") || "BTC-USDT-SWAP", bar = u.searchParams.get("bar") || "15m";
        const raw = await okxPublic(`/api/v5/market/candles?instId=${instId}&bar=${bar}&limit=100`);
        return sendJson(res, 200, { ok: true, candles: [...raw].reverse().map((c) => ({ ts: Number(c[0]), o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]) })) });
      }
      const body = req.method === "POST" ? await readJsonBody(req) : {};
      if (urlPath === "/api/pause") { state.paused = Boolean(body.paused); if (!state.paused) state.dailyHalted = false; savePersisted(); return sendJson(res, 200, { ok: true, state: sanitizeState() }); }
      if (urlPath === "/api/keys") {
        const s = state.settings;
        if (body.mode) s.mode = body.mode;
        if (body.okxKey) s.okxKey = body.okxKey.trim();
        if (body.okxSecret) s.okxSecret = body.okxSecret.trim();
        if (body.okxPass) s.okxPass = body.okxPass.trim();
        if (body.groqKey) s.groqKey = body.groqKey.trim();
        if (body.groqModel) s.groqModel = body.groqModel.trim();
        if (typeof body.useAi === "boolean") s.useAi = body.useAi;
        savePersisted(); await syncServerAndInstruments();
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/telegram") {
        const s = state.settings;
        if (typeof body.tgEnabled === "boolean") s.tgEnabled = body.tgEnabled;
        if (body.tgToken) s.tgToken = body.tgToken.trim();
        if (body.tgChatId) s.tgChatId = body.tgChatId.trim();
        savePersisted(); if (body.test) await sendTelegram("✅ <b>Astra Pro 1H+15m Engine v19</b>\nTelegram live!");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/settings") {
        const s = state.settings;
        if (body.leverage) s.leverage = Math.max(1, Math.min(20, Number(body.leverage)));
        if (body.maxPositions) s.maxPositions = Math.max(1, Math.min(3, Number(body.maxPositions)));
        if (body.allocPct) s.maxMarginPerTradePct = Math.max(10, Math.min(40, Number(body.allocPct)));
        if (body.dailyMaxLossPct) s.dailyMaxLossPct = Math.max(2, Math.min(15, Number(body.dailyMaxLossPct)));
        savePersisted(); return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/trade") {
        const sym = body.symbol, side = body.side, m = state.marketData[sym];
        if (!m) return sendJson(res, 400, { ok: false, error: "Coin data warming up" });
        if (state.positions[sym] && state.positions[sym].side !== side) await closeTrade(sym, m.lastPx, "Manual Flip");
        if (!state.positions[sym]) await openTrade(sym, side, m.lastPx, m.lastPx * 0.015, m.atr15, 0.8, "Manual Trade");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/close") {
        if (body.all) for (const sym of Object.keys(state.positions)) await closeTrade(sym, state.marketData[sym]?.lastPx || state.positions[sym].entryPx, "Close All");
        else if (body.symbol && state.positions[body.symbol]) await closeTrade(body.symbol, state.marketData[body.symbol]?.lastPx || state.positions[body.symbol].entryPx, "Manual Close");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/reset-paper" && state.settings.mode === "paper") {
        state.paperEquity = 1000; state.peakEquity = 1000; state.maxDdPct = 0; state.realizedPnl = 0; state.dailyPnl = 0; state.dailySignals = 0;
        state.dailyHalted = false; state.wins = 0; state.losses = 0; state.streak = 0; state.positions = {}; state.tradeHistory = []; state.cooldownUntil = {};
        savePersisted(); return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/clear-logs") { state.logs = []; return sendJson(res, 200, { ok: true, state: sanitizeState() }); }
      return sendJson(res, 404, { ok: false, error: "Unknown endpoint" });
    } catch (e) { return sendJson(res, 500, { ok: false, error: e.message }); }
  }
  sendJson(res, 200, { ok: true, service: "Astra Pro 1H+15m Engine v19", scans: state.scans });
});

loadPersisted();
server.listen(PORT, "0.0.0.0", () => {
  logMsg(`Astra Pro v19 listening on port ${PORT}`);
  syncServerAndInstruments().then(() => { mainCycle(); setInterval(mainCycle, state.settings.fastPollMs); });
});
