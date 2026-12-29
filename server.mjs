import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.PORT || 8080);
const OKX_BASE = "https://www.okx.com";
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || ".";
const STATE_FILE = path.join(DATA_DIR, "astra_state.json");
const SERVER_PIN = (process.env.ASTRA_PIN || "").trim();
const CONFIG_VERSION = 6;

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
  strategyType: "auto_grid", // "auto_grid" | "quant_trend"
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
  maxPositions: 1,
  allocPct: 90,
  gridBudgetPct: 65,     // Auto Grid uses 65% across levels, keeping 35% buffer @ 5x
  gridAutoSwitchMin: 30, // Check for a better coin switch after 30 mins when flat
  minSlPct: 0.6,
  maxSlPct: 1.5,
  slAtrMult: 2.0,
  cooldownMin: 25,
  dailyMaxLossPct: 12.0,
  fastPollMs: 8000,
  scanIntervalMs: 30000,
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
  grid: null, // Active Auto-Grid object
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
        : {
            ...p.settings,
            strategyType: "auto_grid",
            symbols: DEFAULT_30_COINS,
            gridBudgetPct: DEFAULT_SETTINGS.gridBudgetPct,
            gridAutoSwitchMin: DEFAULT_SETTINGS.gridAutoSwitchMin,
          };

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
    if (p.grid) state.grid = p.grid;
    if (p.positions) state.positions = p.positions;
    if (Array.isArray(p.tradeHistory)) state.tradeHistory = p.tradeHistory;
    if (p.cooldownUntil) state.cooldownUntil = p.cooldownUntil;
    if (p.lastClosedTs) state.lastClosedTs = p.lastClosedTs;
    if (typeof p.paused === "boolean") state.paused = p.paused;
    logMsg(`Engine loaded (${state.settings.strategyType}, ${state.settings.symbols.length} pairs).`);
  } catch (e) {
    logMsg(`State load warning: ${e.message}`, "WARN");
  }
}

function savePersisted() {
  try {
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({
        configVersion: CONFIG_VERSION,
        settings: state.settings,
        paused: state.paused,
        scans: state.scans,
        wins: state.wins,
        losses: state.losses,
        realizedPnl: state.realizedPnl,
        dailyDate: state.dailyDate,
        dailyPnl: state.dailyPnl,
        dailyHalted: state.dailyHalted,
        paperEquity: state.paperEquity,
        peakEquity: state.peakEquity,
        maxDdPct: state.maxDdPct,
        grid: state.grid,
        positions: state.positions,
        tradeHistory: state.tradeHistory,
        cooldownUntil: state.cooldownUntil,
        lastClosedTs: state.lastClosedTs,
      })
    );
    fs.renameSync(tmp, STATE_FILE);
  } catch {}
}

function logMsg(msg, level = "INFO") {
  const t = new Date().toISOString().slice(11, 19);
  const line = `[${t} UTC] [${level}] ${msg}`;
  console.log(line);
  state.logs.unshift(line);
  if (state.logs.length > 120) state.logs.pop();
}

async function sendTelegram(text) {
  const s = state.settings;
  if (!s.tgEnabled || !s.tgToken || !s.tgChatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${s.tgToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: s.tgChatId, text, parse_mode: "HTML" }),
    });
  } catch (e) {
    logMsg(`Telegram failed: ${e.message}`, "WARN");
  }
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
  } catch (e) {
    logMsg(`Set leverage ${instId}: ${e.message}`, "WARN");
  }
}

async function syncServerAndInstruments() {
  try {
    const tData = await okxPublic("/api/v5/public/time");
    if (tData?.[0]?.ts) state.timeOffsetMs = Number(tData[0].ts) - Date.now();
    const insts = await okxPublic("/api/v5/public/instruments?instType=SWAP");
    for (const i of insts) {
      if (i.state !== "live") continue;
      state.instruments[i.instId] = {
        ctVal: Number(i.ctVal || 1),
        lotSz: Number(i.lotSz || 1),
        minSz: Number(i.minSz || 1),
        tickSz: Number(i.tickSz || 0.0001),
      };
    }
    state.settings.symbols = state.settings.symbols.filter((sym) => Boolean(state.instruments[sym]));
    if (!state.settings.symbols.length) {
      state.settings.symbols = DEFAULT_30_COINS.filter((sym) => Boolean(state.instruments[sym]));
    }
    if (state.settings.mode !== "paper" && state.settings.okxKey) {
      const cfg = await okxPrivate("GET", "/api/v5/account/config");
      if (cfg?.[0]?.posMode) state.posMode = cfg[0].posMode;
    }
  } catch (e) {
    logMsg(`Sync warning: ${e.message}`, "WARN");
  }
}

function roundStep(val, step) {
  if (!step || step <= 0) return val;
  const decimals = (String(step).split(".")[1] || "").length;
  return Number((Math.floor(val / step) * step).toFixed(decimals));
}

function formatTick(val, tickSz) {
  const decimals = (String(tickSz).split(".")[1] || "").length;
  return Number(val).toFixed(decimals);
}

// ---------------- QUANT & AUTO-GRID INDICATORS ----------------
function parseClosedCandles(raw) {
  return [...raw]
    .reverse()
    .map((c) => ({
      ts: Number(c[0]), o: Number(c[1]), h: Number(c[2]),
      l: Number(c[3]), c: Number(c[4]), v: Number(c[5]), closed: c[8] === "1",
    }))
    .filter((c) => c.closed);
}

function computeWilderATR(candles, length = 14) {
  const n = candles.length;
  const tr = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const { h, l } = candles[i];
    tr[i] = i === 0 ? h - l : Math.max(h - l, Math.abs(h - candles[i - 1].c), Math.abs(l - candles[i - 1].c));
  }
  const atr = new Array(n).fill(NaN);
  if (n < length) return atr;
  let sum = 0;
  for (let i = 0; i < length; i++) sum += tr[i];
  atr[length - 1] = sum / length;
  const alpha = 1 / length;
  for (let i = length; i < n; i++) atr[i] = atr[i - 1] * (1 - alpha) + tr[i] * alpha;
  return atr;
}

function computeADXData(candles, length = 14) {
  const n = candles.length;
  if (n < length * 2 + 2) return { adx: 20, pdi: 20, mdi: 20 };
  const tr = [], plusDM = [], minusDM = [];
  for (let i = 1; i < n; i++) {
    const up = candles[i].h - candles[i - 1].h;
    const dn = candles[i - 1].l - candles[i].l;
    plusDM.push(up > dn && up > 0 ? up : 0);
    minusDM.push(dn > up && dn > 0 ? dn : 0);
    tr.push(Math.max(candles[i].h - candles[i].l, Math.abs(candles[i].h - candles[i - 1].c), Math.abs(candles[i].l - candles[i - 1].c)));
  }
  let sTR = 0, sPDM = 0, sMDM = 0;
  for (let i = 0; i < length; i++) { sTR += tr[i]; sPDM += plusDM[i]; sMDM += minusDM[i]; }
  const dxList = [];
  let lastPdi = 20, lastMdi = 20;
  for (let i = length; i < tr.length; i++) {
    if (i > length) {
      sTR = sTR - sTR / length + tr[i];
      sPDM = sPDM - sPDM / length + plusDM[i];
      sMDM = sMDM - sMDM / length + minusDM[i];
    }
    lastPdi = sTR > 0 ? (100 * sPDM) / sTR : 0;
    lastMdi = sTR > 0 ? (100 * sMDM) / sTR : 0;
    dxList.push(lastPdi + lastMdi > 0 ? (100 * Math.abs(lastPdi - lastMdi)) / (lastPdi + lastMdi) : 0);
  }
  if (dxList.length < length) return { adx: 20, pdi: lastPdi, mdi: lastMdi };
  let adx = dxList.slice(0, length).reduce((a, b) => a + b, 0) / length;
  for (let i = length; i < dxList.length; i++) adx = (adx * (length - 1) + dxList[i]) / length;
  return {
    adx: Number.isFinite(adx) ? adx : 20,
    pdi: Number.isFinite(lastPdi) ? lastPdi : 20,
    mdi: Number.isFinite(lastMdi) ? lastMdi : 20,
  };
}

function computeEMA(vals, span) {
  const k = 2 / (span + 1);
  const out = [vals[0]];
  for (let i = 1; i < vals.length; i++) out.push(vals[i] * k + out[i - 1] * (1 - k));
  return out;
}

function computeMACD(closes) {
  const ema12 = computeEMA(closes, 12);
  const ema26 = computeEMA(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const signalLine = computeEMA(macdLine, 9);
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
  if (avgL === 0) return 100;
  return 100 - 100 / (1 + avgG / avgL);
}

function evaluateCoinQuantAndGrid(sym, raw5m, raw15m, tick) {
  const s = state.settings;
  const c5 = parseClosedCandles(raw5m);
  const c15 = parseClosedCandles(raw15m);
  if (c5.length < 60 || c15.length < 60) throw new Error("Insufficient candles");

  const lastPx = Number(tick.last);
  const ask = Number(tick.askPx || lastPx);
  const bid = Number(tick.bidPx || lastPx);
  const spreadBps = lastPx > 0 ? ((ask - bid) / lastPx) * 10000 : 0;

  const closes15 = c15.map((x) => x.c);
  const ema21_15 = computeEMA(closes15, 21);
  const ema55_15 = computeEMA(closes15, 55);
  const atrs15 = computeWilderATR(c15, s.atrLength);
  const { adx: adx15, pdi, mdi } = computeADXData(c15, 14);
  const c15Last = c15[c15.length - 1];
  const e21_15 = ema21_15[ema21_15.length - 1];
  const e55_15 = ema55_15[ema55_15.length - 1];
  const atr15 = atrs15[atrs15.length - 1] || c15Last.c * 0.01;
  const atr15Pct = (atr15 / lastPx) * 100;

  // --- Quant Trend Signals ---
  const bull15 = e21_15 > e55_15 && c15Last.c > e21_15 && pdi > mdi;
  const bear15 = e21_15 < e55_15 && c15Last.c < e21_15 && mdi > pdi;

  const closes5 = c5.map((x) => x.c);
  const vols5 = c5.map((x) => x.v);
  const atrs5 = computeWilderATR(c5, s.atrLength);
  const ema9_5 = computeEMA(closes5, 9);
  const ema21_5 = computeEMA(closes5, 21);
  const ema55_5 = computeEMA(closes5, 55);
  const rsi5 = computeRSI(closes5, 14);
  const { histNow, histPrev } = computeMACD(closes5);

  const last5 = c5[c5.length - 1];
  const prev5 = c5[c5.length - 2];
  const e9 = ema9_5[ema9_5.length - 1], e9p = ema9_5[ema9_5.length - 2];
  const e21 = ema21_5[ema21_5.length - 1], e21p = ema21_5[ema21_5.length - 2];
  const e55 = ema55_5[ema55_5.length - 1];
  const atr5 = atrs5[atrs5.length - 1] || last5.c * 0.004;
  const avgVol = vols5.slice(-21, -1).reduce((a, b) => a + b, 0) / 20 || 1;
  const volRatio = last5.v / avgVol;

  const pullbackLong = last5.c > e9 && e9 > e21 && (prev5.l <= e21 * 1.002 || (e9p <= e21p && e9 > e21));
  const macdBull = histNow > histPrev && histNow > 0;
  const pullbackShort = last5.c < e9 && e9 < e21 && (prev5.h >= e21 * 0.998 || (e9p >= e21p && e9 < e21));
  const macdBear = histNow < histPrev && histNow < 0;

  let signalSide = null, score = 0;
  if (adx15 >= s.minAdx && spreadBps <= 8.0) {
    if (bull15 && pullbackLong && macdBull && rsi5 >= 44 && rsi5 <= 66 && volRatio >= 1.0 && last5.c > last5.o) {
      signalSide = "long";
      score = Math.round(Math.min(100, adx15 * 1.6 + (pdi - mdi) * 0.8 + volRatio * 12 + (66 - rsi5) * 0.5));
    } else if (bear15 && pullbackShort && macdBear && rsi5 >= 34 && rsi5 <= 56 && volRatio >= 1.0 && last5.c < last5.o) {
      signalSide = "short";
      score = Math.round(Math.min(100, adx15 * 1.6 + (mdi - pdi) * 0.8 + volRatio * 12 + (rsi5 - 34) * 0.5));
    }
  }

  // --- Auto-Grid Suitability Score (Range + Oscillation + Affordability) ---
  const win48 = c15.slice(-48);
  const rawHi = Math.max(...win48.map((x) => x.h));
  const rawLo = Math.min(...win48.map((x) => x.l));
  const mid = (rawHi + rawLo) / 2;
  let crosses = 0;
  for (let i = 1; i < win48.length; i++) {
    if ((win48[i - 1].c < mid && win48[i].c >= mid) || (win48[i - 1].c > mid && win48[i].c <= mid)) crosses++;
  }
  const inst = state.instruments[sym];
  const eq = s.mode === "paper" ? state.paperEquity : state.liveEquity;
  const maxNotional = eq * (s.gridBudgetPct / 100) * s.leverage;
  const minSlotNotional = inst ? inst.minSz * inst.ctVal * lastPx : 10;
  const maxAffordableLevels = minSlotNotional > 0 ? Math.floor(maxNotional / minSlotNotional) : 8;

  let gridScore = 0;
  // Best grid markets: ADX <= 25 (ranging, not crashing), healthy ATR% (0.30-2.5%), tight spread, >= 4 bounces, affordable minSz
  if (adx15 <= 26 && atr15Pct >= 0.28 && atr15Pct <= 2.8 && spreadBps <= 7.0 && maxAffordableLevels >= 4) {
    const adxBonus = Math.max(0, 26 - adx15) * 1.8;      // lower ADX = cleaner range
    const crossBonus = Math.min(35, crosses * 4.5);     // more oscillations = more grid fills
    const volBonus = Math.min(25, atr15Pct * 18);       // good swing amplitude
    const sprPenalty = spreadBps * 2;
    gridScore = Math.round(Math.max(0, Math.min(100, adxBonus + crossBonus + volBonus - sprPenalty)));
  }

  const gridSide = c15Last.c >= e55_15 ? "long" : "short";
  const safe = (v, d = 0) => (Number.isFinite(v) ? v : d);

  return {
    candleTs: last5.ts,
    open: safe(last5.o),
    close: safe(last5.c),
    lastPx: safe(lastPx, last5.c),
    atr: safe(atr5),
    atr15: safe(atr15),
    atrPct: safe((atr5 / last5.c) * 100),
    atr15Pct: safe(atr15Pct),
    rsi: safe(rsi5, 50),
    adx15: safe(adx15, 20),
    pdi: safe(pdi, 20),
    mdi: safe(mdi, 20),
    macdHist: safe(histNow),
    ema9: safe(e9, last5.c),
    ema21: safe(e21, last5.c),
    ema55: safe(e55, last5.c),
    volRatio: safe(volRatio, 1),
    spreadBps: safe(spreadBps),
    trendBias: bull15 ? "BULL" : bear15 ? "BEAR" : "CHOP",
    trendStrengthPct: safe(Math.min(100, (adx15 / 40) * 100)),
    signalSide,
    score,
    gridScore,
    gridSide,
    rangeHi: safe(rawHi + 0.4 * atr15, lastPx * 1.03),
    rangeLo: safe(Math.max(lastPx * 0.5, rawLo - 0.4 * atr15), lastPx * 0.97),
    crosses,
    maxAffordableLevels,
  };
}

// ---------------- AUTO-GRID ENGINE (AUTO-BUILD + EXECUTE + AUTO-SWITCH) ----------------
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

async function createAutoGrid(sym, md) {
  const s = state.settings;
  const inst = state.instruments[sym] || { ctVal: 1, lotSz: 1, minSz: 1, tickSz: 0.0001 };
  const lastPx = md.lastPx;
  const side = md.gridSide; // "long" | "short"

  await ensureLeverage(sym);

  // Auto-calculate range, step (>= 0.45% to clear OKX fees), and affordable level count
  const lower = md.rangeLo;
  const upper = md.rangeHi;
  const minStep = Math.max(md.atr15 * 0.85, lastPx * 0.0045);
  let levels = Math.round((upper - lower) / minStep);
  levels = Math.max(4, Math.min(8, levels, md.maxAffordableLevels || 6));

  const eq = s.mode === "paper" ? state.paperEquity : state.liveEquity;
  const totalGridMargin = eq * (s.gridBudgetPct / 100);
  const perSlotMargin = totalGridMargin / levels;
  let slotSz = roundStep((perSlotMargin * s.leverage) / (lastPx * inst.ctVal), inst.lotSz);
  if (slotSz < inst.minSz) slotSz = inst.minSz;
  const slotSzStr = String(slotSz);

  const stepPx = (upper - lower) / levels;
  const stepPct = (stepPx / lastPx) * 100;
  const slPx = side === "long" ? lower * 0.982 : upper * 1.018; // 1.8% outside range breakout protection

  const gridLevels = [];
  for (let k = 0; k < levels; k++) {
    const buyPx = lower + k * stepPx;
    const sellPx = buyPx + stepPx;
    // Start active slots on the favorable side of current price so it waits for dips/bounces cleanly
    const activeWait = side === "long" ? buyPx < lastPx : sellPx > lastPx;
    gridLevels.push({
      idx: k,
      buyPx: Number(formatTick(buyPx, inst.tickSz)),
      sellPx: Number(formatTick(sellPx, inst.tickSz)),
      status: activeWait ? (side === "long" ? "wait_buy" : "wait_sell") : "idle_out",
      entryFill: 0,
    });
  }

  // Seed 1 initial starter level immediately so the grid starts working right away
  const starterIdx = side === "long"
    ? gridLevels.findIndex((g) => g.buyPx >= lastPx * 0.999)
    : gridLevels.findIndex((g) => g.sellPx <= lastPx * 1.001);
  const seedSlot = starterIdx >= 0 ? gridLevels[starterIdx] : gridLevels[Math.floor(levels / 2)];
  let seedFill = lastPx;
  if (s.mode !== "paper") {
    const ordSide = side === "long" ? "buy" : "sell";
    seedFill = (await placeOkxMarketDelta(sym, ordSide, slotSzStr, side, false)) || lastPx;
  } else {
    state.paperEquity -= slotSz * inst.ctVal * seedFill * 0.0005;
  }
  seedSlot.status = "holding";
  seedSlot.entryFill = seedFill;

  state.grid = {
    instId: sym,
    side,
    lower: Number(formatTick(lower, inst.tickSz)),
    upper: Number(formatTick(upper, inst.tickSz)),
    slPx: Number(formatTick(slPx, inst.tickSz)),
    stepPct: Number(stepPct.toFixed(2)),
    levelsCount: levels,
    slotSz,
    slotSzStr,
    ctVal: inst.ctVal,
    perSlotMargin,
    cycles: 0,
    gridProfit: 0,
    scoreAtStart: md.gridScore,
    startedAt: Date.now(),
    levels: gridLevels,
  };

  await syncExchangeStopLoss(sym, side, slotSzStr, slPx);
  savePersisted();

  logMsg(`AUTO GRID STARTED: ${sym} (${side.toUpperCase()}) | ${levels} levels [${state.grid.lower} - ${state.grid.upper}] | Step=${state.grid.stepPct}% | Score=${md.gridScore}`);
  await sendTelegram(
    `🕸️ <b>AUTO GRID STARTED</b> • <code>${sym}</code>\n` +
      `Bias: <b>${side.toUpperCase()} GRID (${s.leverage}x)</b> | Score: <b>${md.gridScore}/100</b>\n` +
      `Range: <code>${state.grid.lower}</code> ↔ <code>${state.grid.upper}</code>\n` +
      `Levels: <b>${levels}</b> (${state.grid.stepPct}% step) | Guard SL: <code>${state.grid.slPx}</code>`
  );
}

async function teardownGrid(exitPx, reason) {
  const g = state.grid;
  if (!g) return;
  const s = state.settings;
  const holdingSlots = g.levels.filter((l) => l.status === "holding");

  if (holdingSlots.length > 0) {
    const totalSz = roundStep(holdingSlots.length * g.slotSz, state.instruments[g.instId]?.lotSz || g.slotSz);
    const totalSzStr = String(totalSz);
    let actualExit = exitPx;
    if (s.mode !== "paper" && totalSz > 0) {
      const closeOrd = g.side === "long" ? "sell" : "buy";
      actualExit = (await placeOkxMarketDelta(g.instId, closeOrd, totalSzStr, g.side, true)) || exitPx;
      await cancelExchangeAlgos(g.instId);
    }

    const dir = g.side === "long" ? 1 : -1;
    let closePnl = 0;
    for (const sl of holdingSlots) {
      const gross = dir * (actualExit - sl.entryFill) * g.slotSz * g.ctVal;
      const fee = s.mode === "paper" ? g.slotSz * g.ctVal * actualExit * 0.0005 : 0;
      closePnl += gross - fee;
    }

    if (s.mode === "paper") state.paperEquity += closePnl;
    state.realizedPnl += closePnl;
    state.dailyPnl += closePnl;
    const totalGridNet = g.gridProfit + closePnl;
    if (closePnl >= 0) state.wins++;
    else {
      state.losses++;
      state.cooldownUntil[g.instId] = Date.now() + s.cooldownMin * 60 * 1000;
    }

    const avgEntry = holdingSlots.reduce((a, b) => a + b.entryFill, 0) / holdingSlots.length;
    const totalMargin = holdingSlots.length * g.perSlotMargin;
    state.tradeHistory.unshift({
      id: `${Date.now()}-${g.instId}-gridclose`,
      instId: g.instId,
      side: g.side,
      szStr: totalSzStr,
      entryPx: avgEntry,
      exitPx: actualExit,
      pnl: closePnl,
      roePct: totalMargin > 0 ? (closePnl / totalMargin) * 100 : 0,
      reason: `Grid Close (${reason})`,
      closedAt: Date.now(),
    });
    if (state.tradeHistory.length > 50) state.tradeHistory.length = 50;
    logMsg(`GRID CLOSED ${g.instId} (${holdingSlots.length} units) | PnL=$${closePnl.toFixed(2)} | Total Grid=$${totalGridNet.toFixed(2)} | ${reason}`);
  } else {
    if (s.mode !== "paper") await cancelExchangeAlgos(g.instId);
    logMsg(`GRID SWITCHED from ${g.instId} (0 open units) | Harvested=$${g.gridProfit.toFixed(2)} | ${reason}`);
  }

  await sendTelegram(`🔄 <b>AUTO GRID STOPPED</b> • <code>${g.instId}</code>\nReason: <b>${reason}</b>\nCycles: <b>${g.cycles}</b> | Grid Profit: <b>+$${g.gridProfit.toFixed(2)}</b>`);
  state.grid = null;
  savePersisted();
}

async function processActiveGrid(lastPx, md) {
  const g = state.grid;
  if (!g) return;
  const s = state.settings;

  // 1. Check Range Guard Stop Loss
  const slHit = g.side === "long" ? lastPx <= g.slPx : lastPx >= g.slPx;
  if (slHit) {
    await teardownGrid(g.slPx, "Range Guard SL Breakout");
    return;
  }

  // 2. Check ADX Danger Trend Breakout against the grid
  if (md && md.adx15 >= 29 && ((g.side === "long" && md.trendBias === "BEAR") || (g.side === "short" && md.trendBias === "BULL"))) {
    await teardownGrid(lastPx, `ADX ${md.adx15.toFixed(0)} Trend Reversal`);
    return;
  }

  let changed = false;
  for (const lv of g.levels) {
    if (g.side === "long") {
      // Reactivate idle levels if price moves below their sellPx
      if (lv.status === "idle_out" && lastPx > lv.buyPx * 1.001) {
        lv.status = "wait_buy";
        changed = true;
      }
      // BUY dip
      if (lv.status === "wait_buy" && lastPx <= lv.buyPx) {
        let fill = lastPx;
        if (s.mode !== "paper") fill = (await placeOkxMarketDelta(g.instId, "buy", g.slotSzStr, "long", false)) || lastPx;
        else state.paperEquity -= g.slotSz * g.ctVal * fill * 0.0005;
        lv.status = "holding";
        lv.entryFill = fill;
        changed = true;
        logMsg(`GRID BUY ${g.instId} L${lv.idx + 1} @ ${fill}`);
      }
      // SELL bounce (Profit Harvest!)
      else if (lv.status === "holding" && lastPx >= lv.sellPx) {
        let exitFill = lastPx;
        if (s.mode !== "paper") exitFill = (await placeOkxMarketDelta(g.instId, "sell", g.slotSzStr, "long", true)) || lastPx;
        const gross = (exitFill - lv.entryFill) * g.slotSz * g.ctVal;
        const fee = s.mode === "paper" ? g.slotSz * g.ctVal * exitFill * 0.0005 : 0;
        const net = gross - fee;
        if (s.mode === "paper") state.paperEquity += net;
        state.realizedPnl += net;
        state.dailyPnl += net;
        g.gridProfit += net;
        g.cycles++;
        if (net >= 0) state.wins++; else state.losses++;
        state.tradeHistory.unshift({
          id: `${Date.now()}-${g.instId}-L${lv.idx}`,
          instId: g.instId, side: "long", szStr: g.slotSzStr,
          entryPx: lv.entryFill, exitPx: exitFill, pnl: net,
          roePct: g.perSlotMargin > 0 ? (net / g.perSlotMargin) * 100 : 0,
          reason: `Grid L${lv.idx + 1} Cycle #${g.cycles}`,
          closedAt: Date.now(),
        });
        if (state.tradeHistory.length > 50) state.tradeHistory.length = 50;
        lv.status = "wait_buy";
        lv.entryFill = 0;
        changed = true;
        logMsg(`GRID PROFIT +$${net.toFixed(2)} on ${g.instId} L${lv.idx + 1} (Cycle #${g.cycles})`);
        await sendTelegram(`💰 <b>GRID PROFIT</b> • <code>${g.instId}</code> L${lv.idx + 1}\nPnL: <b>+$${net.toFixed(2)}</b> (Cycle #${g.cycles})`);
      }
    } else {
      // SHORT_GRID
      if (lv.status === "idle_out" && lastPx < lv.sellPx * 0.999) {
        lv.status = "wait_sell";
        changed = true;
      }
      if (lv.status === "wait_sell" && lastPx >= lv.sellPx) {
        let fill = lastPx;
        if (s.mode !== "paper") fill = (await placeOkxMarketDelta(g.instId, "sell", g.slotSzStr, "short", false)) || lastPx;
        else state.paperEquity -= g.slotSz * g.ctVal * fill * 0.0005;
        lv.status = "holding";
        lv.entryFill = fill;
        changed = true;
        logMsg(`GRID SHORT ${g.instId} L${lv.idx + 1} @ ${fill}`);
      } else if (lv.status === "holding" && lastPx <= lv.buyPx) {
        let exitFill = lastPx;
        if (s.mode !== "paper") exitFill = (await placeOkxMarketDelta(g.instId, "buy", g.slotSzStr, "short", true)) || lastPx;
        const gross = (lv.entryFill - exitFill) * g.slotSz * g.ctVal;
        const fee = s.mode === "paper" ? g.slotSz * g.ctVal * exitFill * 0.0005 : 0;
        const net = gross - fee;
        if (s.mode === "paper") state.paperEquity += net;
        state.realizedPnl += net;
        state.dailyPnl += net;
        g.gridProfit += net;
        g.cycles++;
        if (net >= 0) state.wins++; else state.losses++;
        state.tradeHistory.unshift({
          id: `${Date.now()}-${g.instId}-L${lv.idx}`,
          instId: g.instId, side: "short", szStr: g.slotSzStr,
          entryPx: lv.entryFill, exitPx: exitFill, pnl: net,
          roePct: g.perSlotMargin > 0 ? (net / g.perSlotMargin) * 100 : 0,
          reason: `Grid L${lv.idx + 1} Cycle #${g.cycles}`,
          closedAt: Date.now(),
        });
        if (state.tradeHistory.length > 50) state.tradeHistory.length = 50;
        lv.status = "wait_sell";
        lv.entryFill = 0;
        changed = true;
        logMsg(`GRID PROFIT +$${net.toFixed(2)} on ${g.instId} L${lv.idx + 1} (Cycle #${g.cycles})`);
        await sendTelegram(`💰 <b>GRID PROFIT</b> • <code>${g.instId}</code> L${lv.idx + 1}\nPnL: <b>+$${net.toFixed(2)}</b> (Cycle #${g.cycles})`);
      }
    }
  }

  // Update OKX Exchange SL size to match current holding grid units
  if (changed && s.mode !== "paper") {
    const holdCount = g.levels.filter((l) => l.status === "holding").length;
    if (holdCount > 0) {
      const totSz = String(roundStep(holdCount * g.slotSz, state.instruments[g.instId]?.lotSz || g.slotSz));
      await syncExchangeStopLoss(g.instId, g.side, totSz, g.slPx);
    } else {
      await cancelExchangeAlgos(g.instId);
    }
  }

  // 3. Auto-Switch Check when all grid inventory is flat (0 holding units)
  const holdingNow = g.levels.filter((l) => l.status === "holding").length;
  if (holdingNow === 0) {
    const outProfitSide = (g.side === "long" && lastPx > g.upper * 1.003) || (g.side === "short" && lastPx < g.lower * 0.997);
    if (outProfitSide) {
      await teardownGrid(lastPx, "Profit Breakout Above Grid Range");
      return;
    }
    const ageMin = (Date.now() - g.startedAt) / 60000;
    const bestCoin = state.topGridCoins[0];
    if (ageMin >= s.gridAutoSwitchMin && bestCoin && bestCoin.sym !== g.instId) {
      const curScore = md?.gridScore || 0;
      if (bestCoin.gridScore >= curScore + 15 || curScore < 35) {
        await teardownGrid(lastPx, `Auto-Switch to Better Coin (${bestCoin.sym}, Score ${bestCoin.gridScore})`);
        return;
      }
    }
  }

  if (changed) savePersisted();
}

// ---------------- GROQ AI & QUANT TREND EXECUTION ----------------
async function askGroqAI(symbol, sideHint, sig) {
  const s = state.settings;
  if (!s.useAi) return { approve: true, confidence: 100, reason: "AI off; Pure Quant setup." };
  if (!s.groqKey) return { approve: true, confidence: 70, reason: "No Groq key; Pure Quant setup." };

  const modelName = (s.groqModel || "openai/gpt-oss-20b").trim();
  const prompt = `Pro OKX Futures check (${symbol}, 5x isolated).
Setup: ${sideHint.toUpperCase()} | Score=${sig.score}/100 | 15m Trend=${sig.trendBias} | ADX=${sig.adx15.toFixed(1)}
Close=${sig.close} | ATR=${sig.atrPct.toFixed(2)}% | RSI=${sig.rsi.toFixed(1)} | Vol=${sig.volRatio.toFixed(2)}x | Spread=${sig.spreadBps.toFixed(1)}bps.
Reply JSON: {"approve":true,"confidence":75,"reason":"max 12 words"}`;

  const reqBody = {
    model: modelName,
    messages: [
      { role: "system", content: "Output only valid JSON: approve, confidence, reason." },
      { role: "user", content: prompt },
    ],
    temperature: 0.1,
    max_completion_tokens: 800,
    response_format: { type: "json_object" },
  };
  if (modelName.includes("gpt-oss")) {
    reqBody.reasoning_effort = "low";
    reqBody.include_reasoning = false;
  }

  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.groqKey}` },
      body: JSON.stringify(reqBody),
    });
    const json = await res.json();
    if (!res.ok || json.error) throw new Error(json?.error?.message || `HTTP ${res.status}`);
    let txt = (json.choices?.[0]?.message?.content || "").trim();
    if (!txt) throw new Error("Empty Groq content");
    txt = txt.replace(/^```json/i, "").replace(/^```/, "").replace(/```$/, "").trim();
    const parsed = JSON.parse(txt);
    return {
      approve: Boolean(parsed.approve) && Number(parsed.confidence) >= 60,
      confidence: Number(parsed.confidence || 50),
      reason: String(parsed.reason || "OK"),
    };
  } catch (e) {
    return { approve: true, confidence: 65, reason: `Groq fallback: ${e.message}` };
  }
}

async function cancelExchangeAlgos(instId, algos = null) {
  if (state.settings.mode === "paper") return;
  const list = algos || await okxPrivate("GET", `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId}&ordType=conditional`);
  if (!list.length) return;
  await okxPrivate("POST", "/api/v5/trade/cancel-algos", list.map((a) => ({ algoId: a.algoId, instId })));
}

async function syncExchangeStopLoss(instId, posSide, szStr, slPrice) {
  if (state.settings.mode === "paper" || !slPrice || slPrice <= 0) return;
  const inst = state.instruments[instId] || { tickSz: 0.0001 };
  const slStr = formatTick(slPrice, inst.tickSz);
  const closeSide = posSide === "long" ? "sell" : "buy";
  const existing = await okxPrivate("GET", `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId}&ordType=conditional`);

  if (existing.length === 1) {
    try {
      await okxPrivate("POST", "/api/v5/trade/amend-algos", {
        instId, algoId: existing[0].algoId, newSz: szStr, newSlTriggerPx: slStr, newSlOrdPx: "-1",
      });
      return;
    } catch {
      await cancelExchangeAlgos(instId, existing);
    }
  } else if (existing.length > 1) {
    await cancelExchangeAlgos(instId, existing);
  }

  const body = {
    instId, tdMode: "isolated", side: closeSide, ordType: "conditional",
    sz: szStr, slTriggerPx: slStr, slOrdPx: "-1", slTriggerPxType: "last",
  };
  if (state.posMode === "long_short_mode") body.posSide = posSide;
  else body.reduceOnly = true;

  await okxPrivate("POST", "/api/v5/trade/order-algo", body);
}

function calcInitialSL(side, entryPx, atr15) {
  const s = state.settings;
  const rawDist = s.slAtrMult * (atr15 || entryPx * 0.01);
  const dist = Math.min(entryPx * (s.maxSlPct / 100), Math.max(entryPx * (s.minSlPct / 100), rawDist));
  return { slPx: side === "long" ? entryPx - dist : entryPx + dist, riskDist: dist };
}

function getLivePortfolioStats() {
  const s = state.settings;
  let unrealizedPnl = 0;
  let marginUsedTotal = 0;

  for (const pos of Object.values(state.positions)) {
    const curPx = state.marketData[pos.instId]?.lastPx || pos.entryPx;
    const dir = pos.side === "long" ? 1 : -1;
    unrealizedPnl += dir * (curPx - pos.entryPx) * pos.sz * pos.ctVal;
    marginUsedTotal += pos.marginUsed || 0;
  }

  if (state.grid) {
    const g = state.grid;
    const curPx = state.marketData[g.instId]?.lastPx;
    const dir = g.side === "long" ? 1 : -1;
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
  const baseEquity = isPaper ? 1000 : Math.max(1, totalEquity - totalPnl);
  const totalPnlPct = (totalPnl / baseEquity) * 100;

  if (totalEquity > state.peakEquity) state.peakEquity = totalEquity;
  if (state.peakEquity > 0) {
    const dd = ((totalEquity - state.peakEquity) / state.peakEquity) * 100;
    if (dd < state.maxDdPct) state.maxDdPct = dd;
  }

  return { unrealizedPnl, totalEquity, availBalance, totalPnl, totalPnlPct };
}

async function openPosition(instId, side, price, atr15, reasonTag) {
  const s = state.settings;
  if (Object.keys(state.positions).length >= s.maxPositions || state.positions[instId]) return;
  await ensureLeverage(instId);
  const inst = state.instruments[instId] || { ctVal: 1, lotSz: 1, minSz: 1, tickSz: 0.0001 };
  const stats = getLivePortfolioStats();
  const eq = s.mode === "paper" ? state.paperEquity : state.liveEquity;
  const targetMargin = Math.min(stats.availBalance * 0.95, eq * (s.allocPct / 100));
  let sz = roundStep((targetMargin * s.leverage) / (price * inst.ctVal), inst.lotSz);
  if (sz < inst.minSz) return;
  const szStr = String(sz);

  let fillPx = price;
  if (s.mode !== "paper") {
    fillPx = (await placeOkxMarketDelta(instId, side === "long" ? "buy" : "sell", szStr, side, false)) || price;
  } else {
    state.paperEquity -= sz * inst.ctVal * fillPx * 0.0005;
  }

  const { slPx, riskDist } = calcInitialSL(side, fillPx, atr15);
  state.positions[instId] = {
    instId, side, sz, szStr, ctVal: inst.ctVal,
    marginUsed: (sz * inst.ctVal * fillPx) / s.leverage,
    entryPx: fillPx, riskDist, highPx: fillPx, lowPx: fillPx,
    slPx, beLocked: false, stepLevel: 0, openedAt: Date.now(),
  };

  await syncExchangeStopLoss(instId, side, szStr, slPx);
  savePersisted();
  logMsg(`OPEN ${side.toUpperCase()} ${instId} sz=${szStr} @ ${fillPx} | 1R SL=${slPx.toFixed(5)}`);
  await sendTelegram(`🟢 <b>OPEN ${side.toUpperCase()}</b> • <code>${instId}</code>\nEntry: <code>${fillPx}</code> | SL: <code>${slPx.toFixed(5)}</code>\n${reasonTag}`);
}

async function closePosition(instId, exitPx, reason) {
  const pos = state.positions[instId];
  if (!pos) return;
  const s = state.settings;
  if (s.mode !== "paper") {
    await placeOkxMarketDelta(instId, pos.side === "long" ? "sell" : "buy", pos.szStr, pos.side, true);
    await cancelExchangeAlgos(instId);
  }
  const dir = pos.side === "long" ? 1 : -1;
  const grossPnl = dir * (exitPx - pos.entryPx) * pos.sz * pos.ctVal;
  const exitFee = s.mode === "paper" ? pos.sz * pos.ctVal * exitPx * 0.0005 : 0;
  const pnl = grossPnl - exitFee;
  const roePct = pos.marginUsed > 0 ? (pnl / pos.marginUsed) * 100 : 0;

  if (s.mode === "paper") state.paperEquity += pnl;
  state.realizedPnl += pnl;
  state.dailyPnl += pnl;
  if (pnl >= 0) state.wins++;
  else { state.losses++; state.cooldownUntil[instId] = Date.now() + s.cooldownMin * 60 * 1000; }

  state.tradeHistory.unshift({
    id: `${Date.now()}-${instId}`, instId, side: pos.side, szStr: pos.szStr,
    entryPx: pos.entryPx, exitPx, pnl, roePct, reason, closedAt: Date.now(),
  });
  if (state.tradeHistory.length > 50) state.tradeHistory.length = 50;
  delete state.positions[instId];
  savePersisted();
  await sendTelegram(`${pnl >= 0 ? "✅" : "🛑"} <b>CLOSE ${pos.side.toUpperCase()}</b> • <code>${instId}</code>\nPnL: <b>${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)}</b> (${reason})`);
}

async function managePositionStops(instId, markPx) {
  const pos = state.positions[instId];
  if (!pos) return false;
  const s = state.settings;
  const R = pos.riskDist || pos.entryPx * 0.01;
  const prevStep = pos.stepLevel || 0;

  if (s.mode === "paper" && pos.slPx > 0) {
    const hit = pos.side === "long" ? markPx <= pos.slPx : markPx >= pos.slPx;
    if (hit) {
      await closePosition(instId, pos.slPx, prevStep === 2 ? "Step 2 Trail" : prevStep === 1 ? "Step 1 Lock" : "1R Hard SL");
      return true;
    }
  }
  const curGainR = pos.side === "long" ? (markPx - pos.entryPx) / R : (pos.entryPx - markPx) / R;
  if (curGainR >= 3.5) { await closePosition(instId, markPx, "Take Profit (+3.5R)"); return true; }

  let slUpdated = false;
  if (pos.side === "long") {
    if (markPx > pos.highPx) pos.highPx = markPx;
    const peakR = (pos.highPx - pos.entryPx) / R;
    if (peakR >= 2.2) {
      pos.stepLevel = 2; pos.beLocked = true;
      const cand = Math.max(pos.entryPx + 1.2 * R, pos.highPx - 0.8 * R);
      if (cand > pos.slPx) { pos.slPx = cand; slUpdated = true; }
    } else if (peakR >= 1.2) {
      pos.stepLevel = 1; pos.beLocked = true;
      const cand = pos.entryPx + 0.25 * R;
      if (cand > pos.slPx) { pos.slPx = cand; slUpdated = true; }
    }
  } else {
    if (markPx < pos.lowPx) pos.lowPx = markPx;
    const peakR = (pos.entryPx - pos.lowPx) / R;
    if (peakR >= 2.2) {
      pos.stepLevel = 2; pos.beLocked = true;
      const cand = Math.min(pos.entryPx - 1.2 * R, pos.lowPx + 0.8 * R);
      if (cand < pos.slPx) { pos.slPx = cand; slUpdated = true; }
    } else if (peakR >= 1.2) {
      pos.stepLevel = 1; pos.beLocked = true;
      const cand = pos.entryPx - 0.25 * R;
      if (cand < pos.slPx) { pos.slPx = cand; slUpdated = true; }
    }
  }
  if (slUpdated) { await syncExchangeStopLoss(instId, pos.side, pos.szStr, pos.slPx); savePersisted(); }
  return false;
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

    // Fast tick check on Active Grid + Open Quant Positions
    if (state.grid && tickMap[state.grid.instId]) {
      const gPx = Number(tickMap[state.grid.instId].last);
      if (state.marketData[state.grid.instId]) state.marketData[state.grid.instId].lastPx = gPx;
      await processActiveGrid(gPx, state.marketData[state.grid.instId]);
    }
    for (const sym of Object.keys(state.positions)) {
      if (tickMap[sym]) {
        const px = Number(tickMap[sym].last);
        if (state.marketData[sym]) state.marketData[sym].lastPx = px;
        await managePositionStops(sym, px);
      }
    }

    // Full 30-Coin Scan every 30s
    const now = Date.now();
    if (now - state.lastFullScanAt >= s.scanIntervalMs) {
      state.lastFullScanAt = now;
      const trendCands = [];
      const gridCands = [];

      for (let i = 0; i < s.symbols.length; i += 5) {
        const batch = s.symbols.slice(i, i + 5);
        await Promise.all(
          batch.map(async (sym) => {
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
          })
        );
        if (i + 5 < s.symbols.length) await sleep(150);
      }

      gridCands.sort((a, b) => b.sig.gridScore - a.sig.gridScore);
      trendCands.sort((a, b) => b.sig.score - a.sig.score);

      state.topGridCoins = gridCands.slice(0, 6).map((c) => ({
        sym: c.sym, side: c.sig.gridSide, gridScore: c.sig.gridScore, adx: c.sig.adx15, crosses: c.sig.crosses, atrPct: c.sig.atr15Pct,
      }));
      state.topSignals = trendCands.slice(0, 6).map((c) => ({
        sym: c.sym, side: c.sig.signalSide, score: c.sig.score, adx: c.sig.adx15, rsi: c.sig.rsi,
      }));

      // Launch Auto-Grid if strategyType === "auto_grid" and no grid active
      if (!state.dailyHalted && s.strategyType === "auto_grid" && !state.grid && gridCands.length > 0) {
        const best = gridCands[0];
        await createAutoGrid(best.sym, best.sig);
      }

      // Launch Quant Trend if strategyType === "quant_trend"
      if (!state.dailyHalted && s.strategyType === "quant_trend" && trendCands.length > 0 && Object.keys(state.positions).length < s.maxPositions) {
        for (const cand of trendCands) {
          if (Object.keys(state.positions).length >= s.maxPositions) break;
          if (cand.sig.candleTs <= (state.lastClosedTs[cand.sym] || 0)) continue;
          state.lastClosedTs[cand.sym] = cand.sig.candleTs;
          const ai = await askGroqAI(cand.sym, cand.sig.signalSide, cand.sig);
          if (!ai.approve) continue;
          await openPosition(cand.sym, cand.sig.signalSide, cand.sig.lastPx, cand.sig.atr15, `Quant Score ${cand.sig.score}`);
        }
      }
    }

    getLivePortfolioStats();
    state.lastScanError = "";
    savePersisted();
  } catch (e) {
    state.lastScanError = e.message;
    logMsg(`Cycle error: ${e.message}`, "ERR");
  } finally {
    scanning = false;
  }
}

function sanitizeState() {
  const s = state.settings;
  const stats = getLivePortfolioStats();
  return {
    settings: {
      mode: s.mode,
      strategyType: s.strategyType,
      hasOkxKey: Boolean(s.okxKey && s.okxSecret && s.okxPass),
      hasGroqKey: Boolean(s.groqKey),
      groqModel: s.groqModel,
      useAi: s.useAi,
      tgEnabled: s.tgEnabled,
      hasTg: Boolean(s.tgToken && s.tgChatId),
      symbols: s.symbols,
      leverage: s.leverage,
      minAdx: s.minAdx,
      maxPositions: s.maxPositions,
      allocPct: s.allocPct,
      gridBudgetPct: s.gridBudgetPct,
      maxSlPct: s.maxSlPct,
      dailyMaxLossPct: s.dailyMaxLossPct,
    },
    paused: state.paused,
    dailyHalted: state.dailyHalted,
    dailyPnl: state.dailyPnl,
    uptimeSec: Math.floor((Date.now() - state.startTime) / 1000),
    scans: state.scans,
    wins: state.wins,
    losses: state.losses,
    realizedPnl: state.realizedPnl,
    unrealizedPnl: stats.unrealizedPnl,
    totalEquity: stats.totalEquity,
    availBalance: stats.availBalance,
    totalPnl: stats.totalPnl,
    totalPnlPct: stats.totalPnlPct,
    maxDdPct: state.maxDdPct,
    marketData: state.marketData,
    topSignals: state.topSignals,
    topGridCoins: state.topGridCoins,
    grid: state.grid,
    positions: state.positions,
    tradeHistory: state.tradeHistory,
    logs: state.logs,
    lastScanError: state.lastScanError,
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
  res.writeHead(code, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, x-astra-pin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, x-astra-pin",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    });
    return res.end();
  }

  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath.startsWith("/api/")) {
    if (SERVER_PIN && req.headers["x-astra-pin"] !== SERVER_PIN) {
      return sendJson(res, 401, { ok: false, error: "Invalid Server PIN" });
    }
    try {
      if (urlPath === "/api/state" && req.method === "GET") return sendJson(res, 200, { ok: true, state: sanitizeState() });
      const body = req.method === "POST" ? await readJsonBody(req) : {};

      if (urlPath === "/api/pause") {
        state.paused = Boolean(body.paused);
        if (!state.paused) state.dailyHalted = false;
        savePersisted();
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/strategy") {
        if (body.strategyType === "auto_grid" || body.strategyType === "quant_trend") {
          state.settings.strategyType = body.strategyType;
          savePersisted();
          logMsg(`Switched strategy mode to ${body.strategyType.toUpperCase()}`);
        }
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/grid-switch") {
        if (state.grid) {
          const px = state.marketData[state.grid.instId]?.lastPx || state.grid.lower;
          await teardownGrid(px, "Manual Coin Switch");
        }
        state.lastFullScanAt = 0;
        await mainCycle();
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
        savePersisted();
        await syncServerAndInstruments();
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/telegram") {
        const s = state.settings;
        if (typeof body.tgEnabled === "boolean") s.tgEnabled = body.tgEnabled;
        if (body.tgToken) s.tgToken = body.tgToken.trim();
        if (body.tgChatId) s.tgChatId = body.tgChatId.trim();
        savePersisted();
        if (body.test) await sendTelegram("✅ <b>OKX Astra Auto-Grid Bot</b>\nTelegram connected!");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/settings") {
        const s = state.settings;
        if (body.strategyType) s.strategyType = body.strategyType;
        if (body.leverage) s.leverage = Math.max(1, Math.min(20, Number(body.leverage)));
        if (body.gridBudgetPct) s.gridBudgetPct = Math.max(20, Math.min(90, Number(body.gridBudgetPct)));
        if (body.allocPct) s.allocPct = Math.max(5, Math.min(95, Number(body.allocPct)));
        if (body.maxPositions) s.maxPositions = Math.max(1, Math.min(5, Number(body.maxPositions)));
        if (body.minAdx) s.minAdx = Math.max(10, Math.min(35, Number(body.minAdx)));
        if (body.maxSlPct) s.maxSlPct = Math.max(0.8, Math.min(6.0, Number(body.maxSlPct)));
        if (body.dailyMaxLossPct) s.dailyMaxLossPct = Math.max(2.0, Math.min(30.0, Number(body.dailyMaxLossPct)));
        savePersisted();
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/reset-paper" && state.settings.mode === "paper") {
        state.paperEquity = 1000; state.peakEquity = 1000; state.maxDdPct = 0;
        state.realizedPnl = 0; state.dailyPnl = 0; state.dailyHalted = false;
        state.wins = 0; state.losses = 0; state.grid = null; state.positions = {}; state.tradeHistory = []; state.cooldownUntil = {};
        savePersisted();
        logMsg("Paper wallet & grid reset to $1000.00.");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/scan") {
        const sym = body.symbol || "BTC-USDT-SWAP";
        const m = state.marketData[sym];
        if (!m) return sendJson(res, 400, { ok: false, error: "Scanner warming up (wait 15s)" });
        const ai = await askGroqAI(sym, m.signalSide || m.trendBias, m);
        return sendJson(res, 200, { ok: true, ai });
      }
      if (urlPath === "/api/trade") {
        const sym = body.symbol, side = body.side, m = state.marketData[sym];
        if (!m) return sendJson(res, 400, { ok: false, error: "No price data yet" });
        if (state.positions[sym]?.side && state.positions[sym].side !== side) await closePosition(sym, m.lastPx, "Manual Flip");
        if (!state.positions[sym]) await openPosition(sym, side, m.lastPx, m.atr15, "Manual 5x Trade");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/close") {
        if (body.all) {
          if (state.grid) await teardownGrid(state.marketData[state.grid.instId]?.lastPx || state.grid.lower, "Close All");
          for (const sym of Object.keys(state.positions)) await closePosition(sym, state.marketData[sym]?.lastPx || state.positions[sym].entryPx, "Close All");
        } else if (body.symbol && state.positions[body.symbol]) {
          await closePosition(body.symbol, state.marketData[body.symbol]?.lastPx || state.positions[body.symbol].entryPx, "Manual Close");
        }
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/clear-logs") {
        state.logs = [];
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      return sendJson(res, 404, { ok: false, error: "Unknown endpoint" });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: e.message });
    }
  }

  const distDir = path.resolve("dist");
  const target = path.join(distDir, urlPath === "/" ? "index.html" : urlPath);
  if (fs.existsSync(target) && fs.statSync(target).isFile()) {
    const ext = path.extname(target);
    res.writeHead(200, { "Content-Type": ext === ".js" ? "application/javascript" : ext === ".css" ? "text/css" : "text/html" });
    return fs.createReadStream(target).pipe(res);
  }
  sendJson(res, 200, { ok: true, service: "OKX Astra Auto-Grid & Quant Engine", scans: state.scans });
});

loadPersisted();

server.listen(PORT, "0.0.0.0", () => {
  logMsg(`Railway 24/7 Server listening on port ${PORT}`);
  syncServerAndInstruments().then(() => {
    mainCycle();
    setInterval(mainCycle, state.settings.fastPollMs);
  });
});
