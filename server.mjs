import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.PORT || 8080);
const OKX_BASE = "https://www.okx.com";
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || ".";
const STATE_FILE = path.join(DATA_DIR, "astra_state.json");
const SERVER_PIN = (process.env.ASTRA_PIN || "").trim();
const CONFIG_VERSION = 9;

const DEFAULT_30_COINS = [
  "BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP", "XRP-USDT-SWAP", "DOGE-USDT-SWAP",
  "SUI-USDT-SWAP", "ADA-USDT-SWAP", "AVAX-USDT-SWAP", "LINK-USDT-SWAP", "DOT-USDT-SWAP",
  "TRX-USDT-SWAP", "TON-USDT-SWAP", "BNB-USDT-SWAP", "LTC-USDT-SWAP", "BCH-USDT-SWAP",
  "UNI-USDT-SWAP", "APT-USDT-SWAP", "ARB-USDT-SWAP", "OP-USDT-SWAP", "NEAR-USDT-SWAP",
  "ATOM-USDT-SWAP", "FIL-USDT-SWAP", "INJ-USDT-SWAP", "TIA-USDT-SWAP", "SEI-USDT-SWAP",
  "WIF-USDT-SWAP", "PEPE-USDT-SWAP", "SHIB-USDT-SWAP", "AAVE-USDT-SWAP", "HBAR-USDT-SWAP",
];

const DEFAULT_SETTINGS = {
  mode: (process.env.TRADING_MODE || "paper").toLowerCase(),
  strategyType: "auto_grid",
  okxKey: process.env.OKX_API_KEY || "",
  okxSecret: process.env.OKX_SECRET || "",
  okxPass: process.env.OKX_PASSWORD || "",
  groqKey: process.env.GROQ_API_KEY || "",
  groqModel: process.env.GROQ_MODEL || "openai/gpt-oss-20b",
  useAi: (process.env.USE_GROQ_AI || "true") === "true",
  tgEnabled: (process.env.TG_ENABLED || "false") === "true",
  tgToken: process.env.TG_TOKEN || "",
  tgChatId: process.env.TG_CHAT_ID || "",
  symbols: DEFAULT_30_COINS,
  timeframe: "5m",
  trendTimeframe: "15m",
  leverage: 5,
  atrLength: 14,
  minAdx: 18,
  maxPositions: 2,
  maxGrids: 2,
  gridBudgetPct: 90,
  allocPct: 45,
  gridAutoSwitchMin: 30,
  minSlPct: 0.6,
  maxSlPct: 1.8,
  slAtrMult: 2.0,
  cooldownMin: 20,
  dailyMaxLossPct: 12.0,
  fastPollMs: 8000,
  scanIntervalMs: 25000,
};

const state = {
  configVersion: CONFIG_VERSION,
  settings: { ...DEFAULT_SETTINGS },
  paused: false,
  startTime: Date.now(),
  scans: 0,
  wins: 0,
  losses: 0,
  realizedPnl: 0,
  dailyDate: new Date().toISOString().slice(0, 10),
  dailyPnl: 0,
  dailyHalted: false,
  paperEquity: 1000,
  liveEquity: 1000,
  liveAvail: 1000,
  peakEquity: 1000,
  maxDdPct: 0,
  posMode: "net_mode",
  timeOffsetMs: 0,
  instruments: {},
  marketData: {},
  topSignals: [],
  topGridCoins: [],
  grids: {},
  positions: {},
  tradeHistory: [],
  cooldownUntil: {},
  lastClosedTs: {},
  lastFullScanAt: 0,
  logs: [],
  lastScanError: "",
};

function loadPersisted() {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const p = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    if (p.settings) {
      const migrated = p.configVersion === CONFIG_VERSION
        ? p.settings
        : { ...p.settings, strategyType: "auto_grid", symbols: DEFAULT_30_COINS, maxGrids: 2, maxPositions: 2, gridBudgetPct: 90, allocPct: 45 };
      state.settings = {
        ...DEFAULT_SETTINGS,
        ...migrated,
        okxKey: migrated.okxKey || DEFAULT_SETTINGS.okxKey,
        okxSecret: migrated.okxSecret || DEFAULT_SETTINGS.okxSecret,
        okxPass: migrated.okxPass || DEFAULT_SETTINGS.okxPass,
        groqKey: migrated.groqKey || DEFAULT_SETTINGS.groqKey,
        tgToken: migrated.tgToken || DEFAULT_SETTINGS.tgToken,
        tgChatId: migrated.tgChatId || DEFAULT_SETTINGS.tgChatId,
      };
    }
    if (typeof p.scans === "number") state.scans = p.scans;
    if (typeof p.wins === "number") state.wins = p.wins;
    if (typeof p.losses === "number") state.losses = p.losses;
    if (typeof p.realizedPnl === "number") state.realizedPnl = p.realizedPnl;
    if (typeof p.paperEquity === "number") state.paperEquity = p.paperEquity;
    if (typeof p.peakEquity === "number") state.peakEquity = p.peakEquity;
    if (typeof p.maxDdPct === "number") state.maxDdPct = p.maxDdPct;
    if (p.dailyDate === state.dailyDate && typeof p.dailyPnl === "number") {
      state.dailyPnl = p.dailyPnl;
      state.dailyHalted = Boolean(p.dailyHalted);
    }
    if (p.grids && typeof p.grids === "object") {
      for (const [k, g] of Object.entries(p.grids)) {
        if (g && g.slPx > 0 && g.lower > 0 && g.upper > g.lower && (p.configVersion === CONFIG_VERSION || g.phase === "active")) {
          state.grids[k] = g;
        }
      }
    }
    if (p.positions) state.positions = p.positions;
    if (Array.isArray(p.tradeHistory)) state.tradeHistory = p.tradeHistory;
    if (p.cooldownUntil && p.configVersion === CONFIG_VERSION) state.cooldownUntil = p.cooldownUntil;
    if (p.lastClosedTs) state.lastClosedTs = p.lastClosedTs;
    if (typeof p.paused === "boolean") state.paused = p.paused;
    logMsg(`2-Grid Engine v9 loaded (6h Live Range + Realistic Best-Entry).`);
  } catch (e) {
    logMsg(`State load warning: ${e.message}`, "WARN");
  }
}

function savePersisted() {
  try {
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({
      configVersion: CONFIG_VERSION, settings: state.settings, paused: state.paused,
      scans: state.scans, wins: state.wins, losses: state.losses, realizedPnl: state.realizedPnl,
      dailyDate: state.dailyDate, dailyPnl: state.dailyPnl, dailyHalted: state.dailyHalted,
      paperEquity: state.paperEquity, peakEquity: state.peakEquity, maxDdPct: state.maxDdPct,
      grids: state.grids, positions: state.positions, tradeHistory: state.tradeHistory,
      cooldownUntil: state.cooldownUntil, lastClosedTs: state.lastClosedTs,
    }));
    fs.renameSync(tmp, STATE_FILE);
  } catch {}
}

function logMsg(msg, level = "INFO") {
  const line = `[${new Date().toISOString().slice(11, 19)} UTC] [${level}] ${msg}`;
  console.log(line);
  state.logs.unshift(line);
  if (state.logs.length > 120) state.logs.pop();
}

async function sendTelegram(text) {
  const s = state.settings;
  if (!s.tgEnabled || !s.tgToken || !s.tgChatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${s.tgToken}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: s.tgChatId, text, parse_mode: "HTML" }),
    });
  } catch (e) { logMsg(`Telegram failed: ${e.message}`, "WARN"); }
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
    "OK-ACCESS-KEY": s.okxKey,
    "OK-ACCESS-SIGN": signOkx(s.okxSecret, ts, method, reqPath, bodyStr),
    "OK-ACCESS-TIMESTAMP": ts,
    "OK-ACCESS-PASSPHRASE": s.okxPass,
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
      for (const posSide of ["long", "short"]) {
        await okxPrivate("POST", "/api/v5/account/set-leverage", { instId, lever, mgnMode: "isolated", posSide });
      }
    } else {
      await okxPrivate("POST", "/api/v5/account/set-leverage", { instId, lever, mgnMode: "isolated" });
    }
  } catch (e) { logMsg(`Set leverage ${instId}: ${e.message}`, "WARN"); }
}

async function syncServerAndInstruments() {
  try {
    const tData = await okxPublic("/api/v5/public/time");
    if (tData?.[0]?.ts) state.timeOffsetMs = Number(tData[0].ts) - Date.now();
    const insts = await okxPublic("/api/v5/public/instruments?instType=SWAP");
    for (const i of insts) {
      if (i.state !== "live") continue;
      state.instruments[i.instId] = {
        ctVal: Number(i.ctVal || 1), lotSz: Number(i.lotSz || 1),
        minSz: Number(i.minSz || 1), tickSz: Number(i.tickSz || 0.0001),
      };
    }
    state.settings.symbols = state.settings.symbols.filter((sym) => Boolean(state.instruments[sym]));
    if (!state.settings.symbols.length) state.settings.symbols = DEFAULT_30_COINS.filter((sym) => Boolean(state.instruments[sym]));
    if (state.settings.mode !== "paper" && state.settings.okxKey) {
      const cfg = await okxPrivate("GET", "/api/v5/account/config");
      if (cfg?.[0]?.posMode) state.posMode = cfg[0].posMode;
    }
  } catch (e) { logMsg(`Sync warning: ${e.message}`, "WARN"); }
}

function countDecimals(val) {
  const str = String(val).toLowerCase();
  if (str.includes("e-")) {
    const [base, exp] = str.split("e-");
    return (base.split(".")[1] || "").length + Number(exp);
  }
  return (str.split(".")[1] || "").length;
}

function roundStep(val, step) {
  if (!step || step <= 0) return val;
  const decimals = Math.min(12, countDecimals(step));
  return Number((Math.floor(val / step) * step).toFixed(decimals));
}

function formatTick(val, tickSz) {
  const decimals = Math.min(12, countDecimals(tickSz));
  return Number(val).toFixed(decimals);
}

function parseClosedCandles(raw) {
  return [...raw].reverse().map((c) => ({
    ts: Number(c[0]), o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]), closed: c[8] === "1",
  })).filter((c) => c.closed);
}

function computeWilderATR(candles, length = 14) {
  const n = candles.length, tr = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const { h, l } = candles[i];
    tr[i] = i === 0 ? h - l : Math.max(h - l, Math.abs(h - candles[i - 1].c), Math.abs(l - candles[i - 1].c));
  }
  const atr = new Array(n).fill(NaN);
  if (n < length) return atr;
  let sum = 0;
  for (let i = 0; i < length; i++) sum += tr[i];
  atr[length - 1] = sum / length;
  for (let i = length; i < n; i++) atr[i] = atr[i - 1] * ((length - 1) / length) + tr[i] / length;
  return atr;
}

function computeADXData(candles, length = 14) {
  const n = candles.length;
  if (n < length * 2 + 2) return { adx: 20, pdi: 20, mdi: 20 };
  const tr = [], plusDM = [], minusDM = [];
  for (let i = 1; i < n; i++) {
    const up = candles[i].h - candles[i - 1].h, dn = candles[i - 1].l - candles[i].l;
    plusDM.push(up > dn && up > 0 ? up : 0);
    minusDM.push(dn > up && dn > 0 ? dn : 0);
    tr.push(Math.max(candles[i].h - candles[i].l, Math.abs(candles[i].h - candles[i - 1].c), Math.abs(candles[i].l - candles[i - 1].c)));
  }
  let sTR = 0, sPDM = 0, sMDM = 0;
  for (let i = 0; i < length; i++) { sTR += tr[i]; sPDM += plusDM[i]; sMDM += minusDM[i]; }
  const dxList = [];
  let lastPdi = 20, lastMdi = 20;
  for (let i = length; i < tr.length; i++) {
    if (i > length) { sTR = sTR - sTR / length + tr[i]; sPDM = sPDM - sPDM / length + plusDM[i]; sMDM = sMDM - sMDM / length + minusDM[i]; }
    lastPdi = sTR > 0 ? (100 * sPDM) / sTR : 0;
    lastMdi = sTR > 0 ? (100 * sMDM) / sTR : 0;
    dxList.push(lastPdi + lastMdi > 0 ? (100 * Math.abs(lastPdi - lastMdi)) / (lastPdi + lastMdi) : 0);
  }
  if (dxList.length < length) return { adx: 20, pdi: lastPdi, mdi: lastMdi };
  let adx = dxList.slice(0, length).reduce((a, b) => a + b, 0) / length;
  for (let i = length; i < dxList.length; i++) adx = (adx * (length - 1) + dxList[i]) / length;
  return { adx: Number.isFinite(adx) ? adx : 20, pdi: Number.isFinite(lastPdi) ? lastPdi : 20, mdi: Number.isFinite(lastMdi) ? lastMdi : 20 };
}

function computeEMA(vals, span) {
  const k = 2 / (span + 1), out = [vals[0]];
  for (let i = 1; i < vals.length; i++) out.push(vals[i] * k + out[i - 1] * (1 - k));
  return out;
}

function computeMACD(closes) {
  const ema12 = computeEMA(closes, 12), ema26 = computeEMA(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]), signalLine = computeEMA(macdLine, 9);
  const hist = macdLine.map((v, i) => v - signalLine[i]);
  return { histNow: hist[hist.length - 1] || 0, histPrev: hist[hist.length - 2] || 0 };
}

function computeRSI(closes, len = 14) {
  if (closes.length <= len) return 50;
  let gains = 0, losses = 0;
  for (let i = 1; i <= len; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d; else losses -= d;
  }
  let avgG = gains / len, avgL = losses / len;
  for (let i = len + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (len - 1) + (d > 0 ? d : 0)) / len;
    avgL = (avgL * (len - 1) + (d < 0 ? -d : 0)) / len;
  }
  return avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
}

function evaluateCoinQuantAndGrid(sym, raw5m, raw15m, tick) {
  const s = state.settings;
  const c5 = parseClosedCandles(raw5m), c15 = parseClosedCandles(raw15m);
  if (c5.length < 60 || c15.length < 60) throw new Error("Insufficient candles");

  const lastPx = Number(tick.last), ask = Number(tick.askPx || lastPx), bid = Number(tick.bidPx || lastPx);
  const spreadBps = lastPx > 0 ? ((ask - bid) / lastPx) * 10000 : 0;

  const closes15 = c15.map((x) => x.c), ema21_15 = computeEMA(closes15, 21), ema55_15 = computeEMA(closes15, 55);
  const atrs15 = computeWilderATR(c15, s.atrLength), { adx: adx15, pdi, mdi } = computeADXData(c15, 14);
  const c15Last = c15[c15.length - 1], e21_15 = ema21_15[ema21_15.length - 1], e55_15 = ema55_15[ema55_15.length - 1];
  const atr15 = atrs15[atrs15.length - 1] || c15Last.c * 0.01, atr15Pct = (atr15 / lastPx) * 100;

  const bull15 = e21_15 > e55_15 && c15Last.c > e21_15 && pdi > mdi;
  const bear15 = e21_15 < e55_15 && c15Last.c < e21_15 && mdi > pdi;

  const closes5 = c5.map((x) => x.c), vols5 = c5.map((x) => x.v), atrs5 = computeWilderATR(c5, s.atrLength);
  const ema9_5 = computeEMA(closes5, 9), ema21_5 = computeEMA(closes5, 21), rsi5 = computeRSI(closes5, 14);
  const { histNow, histPrev } = computeMACD(closes5);
  const last5 = c5[c5.length - 1], prev5 = c5[c5.length - 2];
  const e9 = ema9_5[ema9_5.length - 1], e9p = ema9_5[ema9_5.length - 2];
  const e21 = ema21_5[ema21_5.length - 1], e21p = ema21_5[ema21_5.length - 2];
  const atr5 = atrs5[atrs5.length - 1] || last5.c * 0.004;
  const avgVol = vols5.slice(-21, -1).reduce((a, b) => a + b, 0) / 20 || 1, volRatio = last5.v / avgVol;

  const pullbackLong = last5.c > e9 && e9 > e21 && (prev5.l <= e21 * 1.002 || (e9p <= e21p && e9 > e21));
  const pullbackShort = last5.c < e9 && e9 < e21 && (prev5.h >= e21 * 0.998 || (e9p >= e21p && e9 < e21));

  let signalSide = null, score = 0;
  if (adx15 >= s.minAdx && spreadBps <= 8.0) {
    if (bull15 && pullbackLong && histNow > histPrev && histNow > 0 && rsi5 >= 44 && rsi5 <= 66 && volRatio >= 1.0 && last5.c > last5.o) {
      signalSide = "long";
      score = Math.round(Math.min(100, adx15 * 1.6 + (pdi - mdi) * 0.8 + volRatio * 12 + (66 - rsi5) * 0.5));
    } else if (bear15 && pullbackShort && histNow < histPrev && histNow < 0 && rsi5 >= 34 && rsi5 <= 56 && volRatio >= 1.0 && last5.c < last5.o) {
      signalSide = "short";
      score = Math.round(Math.min(100, adx15 * 1.6 + (mdi - pdi) * 0.8 + volRatio * 12 + (rsi5 - 34) * 0.5));
    }
  }

  // Recent 6-hour active range (24 x 15m bars) so grid entries reflect today's actual price action
  const win24 = c15.slice(-24), rawHi = Math.max(...win24.map((x) => x.h)), rawLo = Math.min(...win24.map((x) => x.l));
  const mid = (rawHi + rawLo) / 2;
  let crosses = 0;
  for (let i = 1; i < win24.length; i++) {
    if ((win24[i - 1].c < mid && win24[i].c >= mid) || (win24[i - 1].c > mid && win24[i].c <= mid)) crosses++;
  }
  const inst = state.instruments[sym];
  const eq = s.mode === "paper" ? state.paperEquity : state.liveEquity;
  const perGridNotional = (eq * (s.gridBudgetPct / 100 / Math.max(1, s.maxGrids))) * s.leverage;
  const minSlotNotional = inst ? inst.minSz * inst.ctVal * lastPx : 10;
  const maxAffordableLevels = minSlotNotional > 0 ? Math.floor(perGridNotional / minSlotNotional) : 3;

  let gridScore = 0;
  if (adx15 <= 26 && atr15Pct >= 0.25 && atr15Pct <= 2.8 && spreadBps <= 7.0 && maxAffordableLevels >= 3) {
    gridScore = Math.round(Math.max(0, Math.min(100, Math.max(0, 26 - adx15) * 1.8 + Math.min(35, crosses * 6) + Math.min(25, atr15Pct * 18) - spreadBps * 2)));
  }

  const safe = (v, d = 0) => (Number.isFinite(v) ? v : d);
  return {
    candleTs: last5.ts, open: safe(last5.o), close: safe(last5.c), lastPx: safe(lastPx, last5.c),
    atr: safe(atr5), atr15: safe(atr15), atrPct: safe((atr5 / last5.c) * 100), atr15Pct: safe(atr15Pct),
    rsi: safe(rsi5, 50), adx15: safe(adx15, 20), pdi: safe(pdi, 20), mdi: safe(mdi, 20),
    macdHist: safe(histNow), ema9: safe(e9, last5.c), ema21: safe(e21, last5.c),
    volRatio: safe(volRatio, 1), spreadBps: safe(spreadBps),
    trendBias: bull15 ? "BULL" : bear15 ? "BEAR" : "CHOP",
    trendStrengthPct: safe(Math.min(100, (adx15 / 40) * 100)),
    signalSide, score, gridScore, gridSide: c15Last.c >= e55_15 ? "long" : "short",
    rangeHi: safe(rawHi + 0.25 * atr15, lastPx * 1.015),
    rangeLo: safe(Math.max(lastPx * 0.5, rawLo - 0.25 * atr15), lastPx * 0.985),
    crosses, maxAffordableLevels,
  };
}

async function placeOkxMarketDelta(instId, orderSide, szStr, posSideForHedge, reduceOnlyNet) {
  const s = state.settings;
  if (s.mode === "paper") return null;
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

async function createWaitingGrid(sym, md, instantEnter = false) {
  const s = state.settings;
  if (state.grids[sym]) return;
  const inst = state.instruments[sym] || { ctVal: 1, lotSz: 1, minSz: 1, tickSz: 0.0001 };
  const lastPx = md.lastPx, side = md.gridSide, levels = 3;

  const lower = Math.min(md.rangeLo, lastPx * 0.992);
  const upper = Math.max(md.rangeHi, lastPx * 1.008);
  const span = Math.max(upper - lower, lastPx * 0.015);
  const adjUpper = lower + span;

  // Realistic Best Entry: wait for a clean ~0.4%-0.8% pullback (0.65 * ATR15 or 35% range), never 3% away!
  const bestEntryRaw = side === "long"
    ? Math.min(lastPx * 0.9985, Math.max(lower + span * 0.35, lastPx - md.atr15 * 0.65))
    : Math.max(lastPx * 1.0015, Math.min(adjUpper - span * 0.35, lastPx + md.atr15 * 0.65));

  const tpSpan = side === "long" ? Math.max(adjUpper - bestEntryRaw, lastPx * 0.012) : Math.max(bestEntryRaw - lower, lastPx * 0.012);
  const stepPx = tpSpan / levels, stepPct = (stepPx / lastPx) * 100;
  const slPxRaw = side === "long" ? Math.min(lower * 0.99, bestEntryRaw * 0.982) : Math.max(adjUpper * 1.01, bestEntryRaw * 1.018);

  const gLower = Number(formatTick(lower, inst.tickSz));
  const gUpper = Number(formatTick(adjUpper, inst.tickSz));
  const gBestEntry = Number(formatTick(bestEntryRaw, inst.tickSz));
  const gSl = Number(formatTick(slPxRaw, inst.tickSz));
  if (!(gLower > 0 && gUpper > gLower && gBestEntry > 0 && gSl > 0)) return;

  const eq = s.mode === "paper" ? state.paperEquity : state.liveEquity;
  const perGridPct = s.gridBudgetPct / Math.max(1, s.maxGrids);
  const perSlotMargin = (eq * (perGridPct / 100)) / levels;
  let slotSz = roundStep((perSlotMargin * s.leverage) / (lastPx * inst.ctVal), inst.lotSz);
  if (slotSz < inst.minSz) slotSz = inst.minSz;

  const gridLevels = [];
  for (let k = 0; k < levels; k++) {
    if (side === "long") {
      const buyPx = Number(formatTick(bestEntryRaw + k * stepPx, inst.tickSz));
      const sellPx = Number(formatTick(bestEntryRaw + (k + 1) * stepPx, inst.tickSz));
      if (!(buyPx > 0 && sellPx > buyPx)) return;
      gridLevels.push({ idx: k, buyPx, sellPx, status: "wait_buy", entryFill: 0 });
    } else {
      const sellPx = Number(formatTick(bestEntryRaw - k * stepPx, inst.tickSz));
      const buyPx = Number(formatTick(bestEntryRaw - (k + 1) * stepPx, inst.tickSz));
      if (!(buyPx > 0 && sellPx > buyPx)) return;
      gridLevels.push({ idx: k, buyPx, sellPx, status: "wait_sell", entryFill: 0 });
    }
  }

  state.grids[sym] = {
    instId: sym, side, phase: "waiting_entry", lower: gLower, upper: gUpper, bestEntryPx: gBestEntry,
    slPx: gSl, stepPct: Number(stepPct.toFixed(2)), levelsCount: levels, slotSz, slotSzStr: String(slotSz),
    ctVal: inst.ctVal, perSlotMargin, gridMarginPct: perGridPct, cycles: 0, gridProfit: 0,
    scoreAtStart: md.gridScore, createdAt: Date.now(), startedAt: 0, levels: gridLevels,
  };

  logMsg(`GRID ARMED (${sym}): ${side.toUpperCase()} | Wait Best Entry ${side === "long" ? "<=" : ">="} ${gBestEntry} (Mark ${lastPx}) | ${perGridPct}% Margin`);
  if (instantEnter || (side === "long" && lastPx <= gBestEntry) || (side === "short" && lastPx >= gBestEntry)) {
    await executeGridEntry(sym, lastPx);
  }
  savePersisted();
}

async function executeGridEntry(sym, lastPx) {
  const g = state.grids[sym], s = state.settings;
  if (!g || g.phase === "active") return;
  await ensureLeverage(sym);

  const totalSz = roundStep(g.levelsCount * g.slotSz, state.instruments[sym]?.lotSz || g.slotSz);
  const totalSzStr = String(totalSz);
  let fillPx = lastPx;

  if (s.mode !== "paper") {
    fillPx = (await placeOkxMarketDelta(sym, g.side === "long" ? "buy" : "sell", totalSzStr, g.side, false)) || lastPx;
  } else {
    state.paperEquity -= totalSz * g.ctVal * fillPx * 0.0005;
  }

  for (const lv of g.levels) { lv.status = "holding"; lv.entryFill = fillPx; }
  g.phase = "active";
  g.startedAt = Date.now();
  await syncExchangeStopLoss(sym, g.side, totalSzStr, g.slPx);
  savePersisted();

  logMsg(`BEST ENTRY EXECUTED: ${g.side.toUpperCase()} ${sym} (${g.gridMarginPct}% Margin) @ ${fillPx} | SL=${g.slPx}`);
  await sendTelegram(`🕸️ <b>2-GRID ENTRY (${g.side.toUpperCase()})</b> • <code>${sym}</code>\nMargin: <b>${g.gridMarginPct}% (${s.leverage}x)</b>\nEntry: <code>${fillPx}</code> | SL: <code>${g.slPx}</code>`);
}

async function teardownGrid(sym, exitPx, reason, addCooldown = false) {
  const g = state.grids[sym], s = state.settings;
  if (!g) return;
  const holdingSlots = g.levels.filter((l) => l.status === "holding");
  const safeExit = exitPx > 0 ? exitPx : (state.marketData[sym]?.lastPx || holdingSlots[0]?.entryFill || 1);

  if (holdingSlots.length > 0) {
    const totalSz = roundStep(holdingSlots.length * g.slotSz, state.instruments[sym]?.lotSz || g.slotSz);
    const totalSzStr = String(totalSz);
    let actualExit = safeExit;
    if (s.mode !== "paper" && totalSz > 0) {
      actualExit = (await placeOkxMarketDelta(sym, g.side === "long" ? "sell" : "buy", totalSzStr, g.side, true)) || safeExit;
      await cancelExchangeAlgos(sym);
    }
    const dir = g.side === "long" ? 1 : -1;
    let closePnl = 0;
    for (const sl of holdingSlots) {
      const fee = s.mode === "paper" ? g.slotSz * g.ctVal * actualExit * 0.0005 : 0;
      closePnl += dir * (actualExit - sl.entryFill) * g.slotSz * g.ctVal - fee;
    }
    if (s.mode === "paper") state.paperEquity += closePnl;
    state.realizedPnl += closePnl;
    state.dailyPnl += closePnl;
    if (closePnl >= 0) state.wins++;
    else { state.losses++; state.cooldownUntil[sym] = Date.now() + s.cooldownMin * 60 * 1000; }

    const avgEntry = holdingSlots.reduce((a, b) => a + b.entryFill, 0) / holdingSlots.length;
    const totalMargin = holdingSlots.length * g.perSlotMargin;
    state.tradeHistory.unshift({
      id: `${Date.now()}-${sym}-close`, instId: sym, side: g.side, szStr: totalSzStr,
      entryPx: avgEntry, exitPx: actualExit, pnl: closePnl,
      roePct: totalMargin > 0 ? (closePnl / totalMargin) * 100 : 0, reason: `Grid Close (${reason})`, closedAt: Date.now(),
    });
    if (state.tradeHistory.length > 50) state.tradeHistory.length = 50;
    logMsg(`GRID CLOSED ${sym} | PnL=$${closePnl.toFixed(2)} | ${reason}`);
  } else {
    if (s.mode !== "paper") await cancelExchangeAlgos(sym);
    if (addCooldown) state.cooldownUntil[sym] = Date.now() + 15 * 60 * 1000;
    logMsg(`GRID RELEASED ${sym} | ${reason}`);
  }
  delete state.grids[sym];
  savePersisted();
}

async function processSingleGrid(sym, lastPx, md) {
  const g = state.grids[sym], s = state.settings;
  if (!g) return;
  if (!(g.slPx > 0 && g.lower > 0 && g.upper > g.lower)) { await teardownGrid(sym, lastPx, "Invalid Bounds", true); return; }

  if (g.phase === "waiting_entry") {
    if ((g.side === "long" && lastPx <= g.bestEntryPx) || (g.side === "short" && lastPx >= g.bestEntryPx)) {
      await executeGridEntry(sym, lastPx);
      return;
    }
    if ((g.side === "long" && lastPx > g.upper) || (g.side === "short" && lastPx < g.lower) || Date.now() - g.createdAt > 15 * 60000) {
      await teardownGrid(sym, lastPx, "Entry Timeout / Switch", true);
    }
    return;
  }

  if ((g.side === "long" && lastPx <= g.slPx) || (g.side === "short" && lastPx >= g.slPx)) {
    await teardownGrid(sym, g.slPx, "Range Guard SL", true);
    return;
  }
  if (md && md.adx15 >= 29 && ((g.side === "long" && md.trendBias === "BEAR") || (g.side === "short" && md.trendBias === "BULL"))) {
    await teardownGrid(sym, lastPx, `ADX ${md.adx15.toFixed(0)} Trend Break`, true);
    return;
  }

  let changed = false;
  for (const lv of g.levels) {
    if (g.side === "long") {
      if (lv.status === "wait_buy" && lastPx <= lv.buyPx) {
        let fill = lastPx;
        if (s.mode !== "paper") fill = (await placeOkxMarketDelta(sym, "buy", g.slotSzStr, "long", false)) || lastPx;
        else state.paperEquity -= g.slotSz * g.ctVal * fill * 0.0005;
        lv.status = "holding"; lv.entryFill = fill; changed = true;
      } else if (lv.status === "holding" && lastPx >= lv.sellPx) {
        let exitFill = lastPx;
        if (s.mode !== "paper") exitFill = (await placeOkxMarketDelta(sym, "sell", g.slotSzStr, "long", true)) || lastPx;
        const net = (exitFill - lv.entryFill) * g.slotSz * g.ctVal - (s.mode === "paper" ? g.slotSz * g.ctVal * exitFill * 0.0005 : 0);
        if (s.mode === "paper") state.paperEquity += net;
        state.realizedPnl += net; state.dailyPnl += net; g.gridProfit += net; g.cycles++;
        if (net >= 0) state.wins++; else state.losses++;
        state.tradeHistory.unshift({
          id: `${Date.now()}-${sym}-L${lv.idx}`, instId: sym, side: "long", szStr: g.slotSzStr,
          entryPx: lv.entryFill, exitPx: exitFill, pnl: net,
          roePct: g.perSlotMargin > 0 ? (net / g.perSlotMargin) * 100 : 0, reason: `Grid L${lv.idx + 1} TP`, closedAt: Date.now(),
        });
        if (state.tradeHistory.length > 50) state.tradeHistory.length = 50;
        lv.status = "wait_buy"; lv.entryFill = 0; changed = true;
        await sendTelegram(`💰 <b>GRID PROFIT</b> • <code>${sym}</code> L${lv.idx + 1}\nPnL: <b>+$${net.toFixed(2)}</b>`);
      }
    } else {
      if (lv.status === "wait_sell" && lastPx >= lv.sellPx) {
        let fill = lastPx;
        if (s.mode !== "paper") fill = (await placeOkxMarketDelta(sym, "sell", g.slotSzStr, "short", false)) || lastPx;
        else state.paperEquity -= g.slotSz * g.ctVal * fill * 0.0005;
        lv.status = "holding"; lv.entryFill = fill; changed = true;
      } else if (lv.status === "holding" && lastPx <= lv.buyPx) {
        let exitFill = lastPx;
        if (s.mode !== "paper") exitFill = (await placeOkxMarketDelta(sym, "buy", g.slotSzStr, "short", true)) || lastPx;
        const net = (lv.entryFill - exitFill) * g.slotSz * g.ctVal - (s.mode === "paper" ? g.slotSz * g.ctVal * exitFill * 0.0005 : 0);
        if (s.mode === "paper") state.paperEquity += net;
        state.realizedPnl += net; state.dailyPnl += net; g.gridProfit += net; g.cycles++;
        if (net >= 0) state.wins++; else state.losses++;
        state.tradeHistory.unshift({
          id: `${Date.now()}-${sym}-L${lv.idx}`, instId: sym, side: "short", szStr: g.slotSzStr,
          entryPx: lv.entryFill, exitPx: exitFill, pnl: net,
          roePct: g.perSlotMargin > 0 ? (net / g.perSlotMargin) * 100 : 0, reason: `Grid L${lv.idx + 1} TP`, closedAt: Date.now(),
        });
        if (state.tradeHistory.length > 50) state.tradeHistory.length = 50;
        lv.status = "wait_sell"; lv.entryFill = 0; changed = true;
        await sendTelegram(`💰 <b>GRID PROFIT</b> • <code>${sym}</code> L${lv.idx + 1}\nPnL: <b>+$${net.toFixed(2)}</b>`);
      }
    }
  }

  if (changed && s.mode !== "paper") {
    const holdCount = g.levels.filter((l) => l.status === "holding").length;
    if (holdCount > 0) await syncExchangeStopLoss(sym, g.side, String(roundStep(holdCount * g.slotSz, state.instruments[sym]?.lotSz || g.slotSz)), g.slPx);
    else await cancelExchangeAlgos(sym);
  }

  if (g.levels.filter((l) => l.status === "holding").length === 0) {
    if ((g.side === "long" && lastPx > g.upper * 1.002) || (g.side === "short" && lastPx < g.lower * 0.998)) {
      await teardownGrid(sym, lastPx, "All Levels Harvested", false);
      return;
    }
    const bestAlt = state.topGridCoins.find((c) => !state.grids[c.sym]);
    if ((Date.now() - g.startedAt) / 60000 >= s.gridAutoSwitchMin && bestAlt && bestAlt.gridScore >= (md?.gridScore || 0) + 12) {
      await teardownGrid(sym, lastPx, `Auto-Switch to ${bestAlt.sym}`, false);
      return;
    }
  }
  if (changed) savePersisted();
}

async function askGroqAI(symbol, sideHint, sig) {
  const s = state.settings;
  if (!s.useAi || !s.groqKey) return { approve: true, confidence: 70, reason: "Quant setup active." };
  const modelName = (s.groqModel || "openai/gpt-oss-20b").trim();
  const reqBody = {
    model: modelName,
    messages: [
      { role: "system", content: "Output only JSON: approve, confidence, reason." },
      { role: "user", content: `${symbol} ${sideHint} ADX=${sig.adx15.toFixed(1)} RSI=${sig.rsi.toFixed(1)} Score=${sig.score}. JSON?` },
    ],
    temperature: 0.1, max_completion_tokens: 800, response_format: { type: "json_object" },
  };
  if (modelName.includes("gpt-oss")) { reqBody.reasoning_effort = "low"; reqBody.include_reasoning = false; }
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.groqKey}` }, body: JSON.stringify(reqBody),
    });
    const json = await res.json();
    const parsed = JSON.parse((json.choices?.[0]?.message?.content || "{}").trim());
    return { approve: Boolean(parsed.approve) && Number(parsed.confidence) >= 60, confidence: Number(parsed.confidence || 50), reason: String(parsed.reason || "OK") };
  } catch (e) { return { approve: true, confidence: 65, reason: `Fallback: ${e.message}` }; }
}

async function cancelExchangeAlgos(instId, algos = null) {
  if (state.settings.mode === "paper") return;
  const list = algos || await okxPrivate("GET", `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId}&ordType=conditional`);
  if (list.length) await okxPrivate("POST", "/api/v5/trade/cancel-algos", list.map((a) => ({ algoId: a.algoId, instId })));
}

async function syncExchangeStopLoss(instId, posSide, szStr, slPrice) {
  if (state.settings.mode === "paper" || !slPrice || slPrice <= 0) return;
  const inst = state.instruments[instId] || { tickSz: 0.0001 }, slStr = formatTick(slPrice, inst.tickSz);
  const existing = await okxPrivate("GET", `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId}&ordType=conditional`);
  if (existing.length === 1) {
    try { await okxPrivate("POST", "/api/v5/trade/amend-algos", { instId, algoId: existing[0].algoId, newSz: szStr, newSlTriggerPx: slStr, newSlOrdPx: "-1" }); return; }
    catch { await cancelExchangeAlgos(instId, existing); }
  } else if (existing.length > 1) await cancelExchangeAlgos(instId, existing);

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
  for (const g of Object.values(state.grids)) {
    const curPx = state.marketData[g.instId]?.lastPx, dir = g.side === "long" ? 1 : -1;
    for (const lv of g.levels) {
      if (lv.status === "holding") {
        if (curPx) unrealizedPnl += dir * (curPx - lv.entryFill) * g.slotSz * g.ctVal;
        marginUsedTotal += g.perSlotMargin;
      }
    }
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

async function openPosition(instId, side, price, atr15, reasonTag) {
  const s = state.settings;
  if (Object.keys(state.positions).length >= s.maxPositions || state.positions[instId]) return;
  await ensureLeverage(instId);
  const inst = state.instruments[instId] || { ctVal: 1, lotSz: 1, minSz: 1, tickSz: 0.0001 };
  const targetMargin = Math.min(getLivePortfolioStats().availBalance * 0.95, (s.mode === "paper" ? state.paperEquity : state.liveEquity) * (s.allocPct / 100));
  const sz = roundStep((targetMargin * s.leverage) / (price * inst.ctVal), inst.lotSz);
  if (sz < inst.minSz) return;
  const szStr = String(sz);
  let fillPx = price;
  if (s.mode !== "paper") fillPx = (await placeOkxMarketDelta(instId, side === "long" ? "buy" : "sell", szStr, side, false)) || price;
  else state.paperEquity -= sz * inst.ctVal * fillPx * 0.0005;

  const dist = Math.min(fillPx * (s.maxSlPct / 100), Math.max(fillPx * (s.minSlPct / 100), s.slAtrMult * (atr15 || fillPx * 0.01)));
  const slPx = side === "long" ? fillPx - dist : fillPx + dist;
  state.positions[instId] = { instId, side, sz, szStr, ctVal: inst.ctVal, marginUsed: (sz * inst.ctVal * fillPx) / s.leverage, entryPx: fillPx, riskDist: dist, highPx: fillPx, lowPx: fillPx, slPx, stepLevel: 0, openedAt: Date.now() };
  await syncExchangeStopLoss(instId, side, szStr, slPx);
  savePersisted();
}

async function closePosition(instId, exitPx, reason) {
  const pos = state.positions[instId], s = state.settings;
  if (!pos) return;
  if (s.mode !== "paper") { await placeOkxMarketDelta(instId, pos.side === "long" ? "sell" : "buy", pos.szStr, pos.side, true); await cancelExchangeAlgos(instId); }
  const pnl = (pos.side === "long" ? 1 : -1) * (exitPx - pos.entryPx) * pos.sz * pos.ctVal - (s.mode === "paper" ? pos.sz * pos.ctVal * exitPx * 0.0005 : 0);
  if (s.mode === "paper") state.paperEquity += pnl;
  state.realizedPnl += pnl; state.dailyPnl += pnl;
  if (pnl >= 0) state.wins++; else { state.losses++; state.cooldownUntil[instId] = Date.now() + s.cooldownMin * 60000; }
  state.tradeHistory.unshift({ id: `${Date.now()}-${instId}`, instId, side: pos.side, entryPx: pos.entryPx, exitPx, pnl, roePct: pos.marginUsed > 0 ? (pnl / pos.marginUsed) * 100 : 0, reason, closedAt: Date.now() });
  if (state.tradeHistory.length > 50) state.tradeHistory.length = 50;
  delete state.positions[instId];
  savePersisted();
}

async function managePositionStops(instId, markPx) {
  const pos = state.positions[instId], s = state.settings;
  if (!pos) return;
  const R = pos.riskDist || pos.entryPx * 0.01;
  if (s.mode === "paper" && ((pos.side === "long" && markPx <= pos.slPx) || (pos.side === "short" && markPx >= pos.slPx))) {
    await closePosition(instId, pos.slPx, "Stop Loss"); return;
  }
  if ((pos.side === "long" ? (markPx - pos.entryPx) / R : (pos.entryPx - markPx) / R) >= 3.5) {
    await closePosition(instId, markPx, "Take Profit (+3.5R)"); return;
  }
  let upd = false;
  if (pos.side === "long") {
    if (markPx > pos.highPx) pos.highPx = markPx;
    const pR = (pos.highPx - pos.entryPx) / R;
    if (pR >= 2.2) { pos.stepLevel = 2; const c = Math.max(pos.entryPx + 1.2 * R, pos.highPx - 0.8 * R); if (c > pos.slPx) { pos.slPx = c; upd = true; } }
    else if (pR >= 1.2) { pos.stepLevel = 1; const c = pos.entryPx + 0.25 * R; if (c > pos.slPx) { pos.slPx = c; upd = true; } }
  } else {
    if (markPx < pos.lowPx) pos.lowPx = markPx;
    const pR = (pos.entryPx - pos.lowPx) / R;
    if (pR >= 2.2) { pos.stepLevel = 2; const c = Math.min(pos.entryPx - 1.2 * R, pos.lowPx + 0.8 * R); if (c < pos.slPx) { pos.slPx = c; upd = true; } }
    else if (pR >= 1.2) { pos.stepLevel = 1; const c = pos.entryPx - 0.25 * R; if (c < pos.slPx) { pos.slPx = c; upd = true; } }
  }
  if (upd) { await syncExchangeStopLoss(instId, pos.side, pos.szStr, pos.slPx); savePersisted(); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let scanning = false;

async function mainCycle() {
  if (state.paused || scanning) return;
  scanning = true;
  const s = state.settings;
  state.scans++;
  const today = new Date().toISOString().slice(0, 10);
  if (today !== state.dailyDate) { state.dailyDate = today; state.dailyPnl = 0; state.dailyHalted = false; }

  try {
    const allTickers = await okxPublic("/api/v5/market/tickers?instType=SWAP");
    const tickMap = {};
    for (const t of allTickers) tickMap[t.instId] = t;

    if (s.mode !== "paper" && s.okxKey) {
      const bal = await okxPrivate("GET", "/api/v5/account/balance?ccy=USDT");
      const det = bal?.[0]?.details?.find((d) => d.ccy === "USDT") || {};
      state.liveEquity = Number(det.eq || bal?.[0]?.totalEq || state.liveEquity);
      state.liveAvail = Number(det.availEq || det.cashBal || state.liveEquity);
    }

    for (const sym of Object.keys(state.grids)) {
      if (tickMap[sym]) {
        const gPx = Number(tickMap[sym].last);
        if (state.marketData[sym]) state.marketData[sym].lastPx = gPx;
        await processSingleGrid(sym, gPx, state.marketData[sym]);
      }
    }
    for (const sym of Object.keys(state.positions)) {
      if (tickMap[sym]) {
        const px = Number(tickMap[sym].last);
        if (state.marketData[sym]) state.marketData[sym].lastPx = px;
        await managePositionStops(sym, px);
      }
    }

    const now = Date.now();
    if (now - state.lastFullScanAt >= s.scanIntervalMs) {
      state.lastFullScanAt = now;
      const trendCands = [], gridCands = [];

      for (let i = 0; i < s.symbols.length; i += 5) {
        const batch = s.symbols.slice(i, i + 5);
        await Promise.all(batch.map(async (sym) => {
          try {
            const tk = tickMap[sym];
            if (!tk) return;
            const [raw5m, raw15m] = await Promise.all([
              okxPublic(`/api/v5/market/candles?instId=${sym}&bar=${s.timeframe}&limit=120`),
              okxPublic(`/api/v5/market/candles?instId=${sym}&bar=${s.trendTimeframe}&limit=120`),
            ]);
            const sig = evaluateCoinQuantAndGrid(sym, raw5m, raw15m, tk);
            state.marketData[sym] = sig;
            if (now >= (state.cooldownUntil[sym] || 0)) {
              if (sig.gridScore > 0) gridCands.push({ sym, sig });
              if (sig.signalSide && !state.positions[sym]) trendCands.push({ sym, sig });
            }
          } catch {}
        }));
        if (i + 5 < s.symbols.length) await sleep(150);
      }

      gridCands.sort((a, b) => b.sig.gridScore - a.sig.gridScore);
      trendCands.sort((a, b) => b.sig.score - a.sig.score);
      state.topGridCoins = gridCands.slice(0, 6).map((c) => ({ sym: c.sym, side: c.sig.gridSide, gridScore: c.sig.gridScore, adx: c.sig.adx15, crosses: c.sig.crosses }));
      state.topSignals = trendCands.slice(0, 6).map((c) => ({ sym: c.sym, side: c.sig.signalSide, score: c.sig.score, adx: c.sig.adx15, rsi: c.sig.rsi }));

      if (!state.dailyHalted && s.strategyType === "auto_grid") {
        for (const cand of gridCands) {
          if (Object.keys(state.grids).length >= s.maxGrids) break;
          if (!state.grids[cand.sym]) await createWaitingGrid(cand.sym, cand.sig, false);
        }
      }
      if (!state.dailyHalted && s.strategyType === "quant_trend" && trendCands.length > 0) {
        for (const cand of trendCands) {
          if (Object.keys(state.positions).length >= s.maxPositions) break;
          if (cand.sig.candleTs <= (state.lastClosedTs[cand.sym] || 0)) continue;
          state.lastClosedTs[cand.sym] = cand.sig.candleTs;
          const ai = await askGroqAI(cand.sym, cand.sig.signalSide, cand.sig);
          if (ai.approve) await openPosition(cand.sym, cand.sig.signalSide, cand.sig.lastPx, cand.sig.atr15, `Score ${cand.sig.score}`);
        }
      }
    }
    getLivePortfolioStats();
    savePersisted();
  } catch (e) { logMsg(`Cycle error: ${e.message}`, "ERR"); }
  finally { scanning = false; }
}

function sanitizeState() {
  const s = state.settings, stats = getLivePortfolioStats();
  return {
    settings: {
      mode: s.mode, strategyType: s.strategyType, groqModel: s.groqModel, useAi: s.useAi, tgEnabled: s.tgEnabled,
      symbols: s.symbols, leverage: s.leverage, maxGrids: s.maxGrids, gridBudgetPct: s.gridBudgetPct,
      allocPct: s.allocPct, dailyMaxLossPct: s.dailyMaxLossPct,
    },
    paused: state.paused, uptimeSec: Math.floor((Date.now() - state.startTime) / 1000),
    scans: state.scans, wins: state.wins, losses: state.losses, realizedPnl: state.realizedPnl,
    unrealizedPnl: stats.unrealizedPnl, totalEquity: stats.totalEquity, availBalance: stats.availBalance,
    totalPnl: stats.totalPnl, totalPnlPct: stats.totalPnlPct, maxDdPct: state.maxDdPct,
    marketData: state.marketData, topGridCoins: state.topGridCoins, grids: state.grids,
    positions: state.positions, tradeHistory: state.tradeHistory, logs: state.logs,
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, x-astra-pin", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, x-astra-pin", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" });
    return res.end();
  }
  const fullUrl = req.url || "/", urlPath = fullUrl.split("?")[0];
  if (urlPath.startsWith("/api/")) {
    if (SERVER_PIN && req.headers["x-astra-pin"] !== SERVER_PIN) return sendJson(res, 401, { ok: false, error: "Invalid PIN" });
    try {
      if (urlPath === "/api/state" && req.method === "GET") return sendJson(res, 200, { ok: true, state: sanitizeState() });
      if (urlPath === "/api/candles" && req.method === "GET") {
        const u = new URL(fullUrl, "http://localhost");
        const instId = u.searchParams.get("instId") || "BTC-USDT-SWAP", bar = u.searchParams.get("bar") || "5m";
        const raw = await okxPublic(`/api/v5/market/candles?instId=${instId}&bar=${bar}&limit=120`);
        return sendJson(res, 200, { ok: true, candles: [...raw].reverse().map((c) => ({ ts: Number(c[0]), o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]) })) });
      }
      const body = req.method === "POST" ? await readJsonBody(req) : {};
      if (urlPath === "/api/pause") { state.paused = Boolean(body.paused); if (!state.paused) state.dailyHalted = false; savePersisted(); return sendJson(res, 200, { ok: true, state: sanitizeState() }); }
      if (urlPath === "/api/strategy") { if (body.strategyType) state.settings.strategyType = body.strategyType; savePersisted(); return sendJson(res, 200, { ok: true, state: sanitizeState() }); }
      if (urlPath === "/api/grid-switch") {
        if (body.symbol && state.grids[body.symbol]) await teardownGrid(body.symbol, state.marketData[body.symbol]?.lastPx || state.grids[body.symbol].lower, "Manual Switch", true);
        else for (const sym of Object.keys(state.grids)) await teardownGrid(sym, state.marketData[sym]?.lastPx || state.grids[sym].lower, "Manual Switch All", true);
        state.lastFullScanAt = 0; await mainCycle();
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/grid-manual") {
        const sym = body.symbol, md = state.marketData[sym];
        if (!md) return sendJson(res, 400, { ok: false, error: "Market data warming up" });
        if (Object.keys(state.grids).length >= state.settings.maxGrids && !state.grids[sym]) {
          const oldest = Object.keys(state.grids)[0];
          await teardownGrid(oldest, state.marketData[oldest]?.lastPx || state.grids[oldest].lower, "Replaced by User", false);
        }
        if (body.forceEnter && state.grids[sym]?.phase === "waiting_entry") await executeGridEntry(sym, md.lastPx);
        else if (!state.grids[sym]) await createWaitingGrid(sym, { ...md, gridSide: body.side || md.gridSide }, Boolean(body.instant));
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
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
        savePersisted();
        if (body.test) await sendTelegram("✅ <b>OKX Astra 2-Grid Bot</b>\nTelegram live!");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/settings") {
        const s = state.settings;
        if (body.leverage) s.leverage = Math.max(1, Math.min(20, Number(body.leverage)));
        if (body.maxGrids) s.maxGrids = Math.max(1, Math.min(3, Number(body.maxGrids)));
        if (body.gridBudgetPct) s.gridBudgetPct = Math.max(20, Math.min(95, Number(body.gridBudgetPct)));
        if (body.allocPct) s.allocPct = Math.max(5, Math.min(95, Number(body.allocPct)));
        if (body.dailyMaxLossPct) s.dailyMaxLossPct = Math.max(2.0, Math.min(30.0, Number(body.dailyMaxLossPct)));
        savePersisted();
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/reset-paper" && state.settings.mode === "paper") {
        state.paperEquity = 1000; state.peakEquity = 1000; state.maxDdPct = 0; state.realizedPnl = 0;
        state.dailyPnl = 0; state.dailyHalted = false; state.wins = 0; state.losses = 0;
        state.grids = {}; state.positions = {}; state.tradeHistory = []; state.cooldownUntil = {};
        savePersisted(); logMsg("Paper wallet & 2-Grid engine reset to $1000.00.");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/clear-logs") { state.logs = []; return sendJson(res, 200, { ok: true, state: sanitizeState() }); }
      return sendJson(res, 404, { ok: false, error: "Unknown endpoint" });
    } catch (e) { return sendJson(res, 500, { ok: false, error: e.message }); }
  }
  sendJson(res, 200, { ok: true, service: "OKX Astra 2-Grid Pro Engine", scans: state.scans });
});

loadPersisted();
server.listen(PORT, "0.0.0.0", () => {
  logMsg(`Railway 24/7 Server listening on port ${PORT}`);
  syncServerAndInstruments().then(() => { mainCycle(); setInterval(mainCycle, state.settings.fastPollMs); });
});
