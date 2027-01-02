import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.PORT || 8080);
const OKX_BASE = "https://www.okx.com";
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || ".";
const STATE_FILE = path.join(DATA_DIR, "astra_state.json");
const SERVER_PIN = (process.env.ASTRA_PIN || "").trim();
const CONFIG_VERSION = 18;

const DEFAULT_30_COINS = [
  "DOGE-USDT-SWAP", "PEPE-USDT-SWAP", "SHIB-USDT-SWAP", "WIF-USDT-SWAP", "BONK-USDT-SWAP",
  "FLOKI-USDT-SWAP", "TRUMP-USDT-SWAP", "PENGU-USDT-SWAP", "PUMP-USDT-SWAP", "FARTCOIN-USDT-SWAP",
  "MOODENG-USDT-SWAP", "BOME-USDT-SWAP", "MEME-USDT-SWAP", "PEOPLE-USDT-SWAP", "ORDI-USDT-SWAP",
  "NOT-USDT-SWAP", "TURBO-USDT-SWAP", "ACT-USDT-SWAP", "PNUT-USDT-SWAP", "POPCAT-USDT-SWAP",
  "SATS-USDT-SWAP", "APE-USDT-SWAP", "DOOD-USDT-SWAP", "JELLYJELLY-USDT-SWAP", "PIPPIN-USDT-SWAP",
  "USELESS-USDT-SWAP", "MUBARAK-USDT-SWAP", "ANIME-USDT-SWAP", "HMSTR-USDT-SWAP", "DOGS-USDT-SWAP",
];

const DEFAULT_SETTINGS = {
  mode: (process.env.TRADING_MODE || "paper").toLowerCase(),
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
  timeframe: "15m",
  leverage: 5,
  maxPositions: 2,
  allocPct: 30,           // 30% per grid (60% max deployed, 40% cash buffer)
  minConsensus: 0.65,
  gridLevels: 3,          // 3 balanced levels (L0 DCA, L1 1:1 TP, L2 2:1 TP)
  minStepPct: 1.10,       // Step >= 1.10% so TP >= SL always
  gridAutoSwitchMin: 35,
  cooldownMin: 15,
  dailySignalTarget: 300,
  dailyMaxLossPct: 5.0,
  fastPollMs: 4000,
  scanIntervalMs: 20000,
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
  groqKeyIdx: 0,
  lastGroqAt: 0,
  btcBias: "FLAT",
  instruments: {},
  marketData: {},
  topGridCoins: [],
  grids: {},
  activeVerdict: { sym: "DOGE-USDT-SWAP", verdict: "SCAN", consensus: 0, reason: "Scanning 30 meme coins + Groq AI...", agents: [] },
  tradeHistory: [],
  cooldownUntil: {},
  lastScanSigAt: {},
  lastFullScanAt: 0,
  logs: [],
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
            symbols: DEFAULT_30_COINS,
            timeframe: "15m",
            leverage: 5,
            maxPositions: 2,
            allocPct: 30,
            gridLevels: 3,
            minStepPct: 1.10,
            dailyMaxLossPct: 5.0,
            dailySignalTarget: 300,
            useAi: true,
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
    if (typeof p.streak === "number") state.streak = p.streak;
    if (typeof p.realizedPnl === "number") state.realizedPnl = p.realizedPnl;
    if (typeof p.paperEquity === "number") state.paperEquity = p.paperEquity;
    if (typeof p.peakEquity === "number") state.peakEquity = p.peakEquity;
    if (typeof p.maxDdPct === "number") state.maxDdPct = p.maxDdPct;
    if (p.dailyDate === state.dailyDate) {
      state.dailyPnl = Number(p.dailyPnl || 0);
      state.dailySignals = Number(p.dailySignals || 0);
      state.dailyBlocked = Number(p.dailyBlocked || 0);
      state.dailyHalted = Boolean(p.dailyHalted);
    }
    if (p.grids && p.configVersion === CONFIG_VERSION) state.grids = p.grids;
    if (Array.isArray(p.tradeHistory)) state.tradeHistory = p.tradeHistory;
    if (typeof p.paused === "boolean") state.paused = p.paused;
    logMsg(`Astra Balanced Auto-Grid + Groq AI v18 loaded (TP >= SL, 300/day ready).`);
  } catch (e) { logMsg(`State load warning: ${e.message}`, "WARN"); }
}

function savePersisted() {
  try {
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({
      configVersion: CONFIG_VERSION, settings: state.settings, paused: state.paused,
      scans: state.scans, wins: state.wins, losses: state.losses, streak: state.streak,
      realizedPnl: state.realizedPnl, dailyDate: state.dailyDate, dailyPnl: state.dailyPnl,
      dailySignals: state.dailySignals, dailyBlocked: state.dailyBlocked, dailyHalted: state.dailyHalted,
      paperEquity: state.paperEquity, peakEquity: state.peakEquity, maxDdPct: state.maxDdPct,
      grids: state.grids, tradeHistory: state.tradeHistory,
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
    if (!state.settings.symbols.length) state.settings.symbols = DEFAULT_30_COINS.filter((sym) => Boolean(state.instruments[sym]));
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

function computeWilderATR(candles, length = 14) {
  const n = candles.length, tr = new Array(n).fill(0);
  for (let i = 0; i < n; i++) tr[i] = i === 0 ? candles[i].h - candles[i].l : Math.max(candles[i].h - candles[i].l, Math.abs(candles[i].h - candles[i - 1].c), Math.abs(candles[i].l - candles[i - 1].c));
  const atr = new Array(n).fill(NaN);
  if (n < length) return atr;
  let sum = 0; for (let i = 0; i < length; i++) sum += tr[i];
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

function computeRSI(closes, len = 14) {
  if (closes.length <= len) return 50;
  let g = 0, l = 0;
  for (let i = 1; i <= len; i++) { const d = closes[i] - closes[i - 1]; if (d >= 0) g += d; else l -= d; }
  let ag = g / len, al = l / len;
  for (let i = len + 1; i < closes.length; i++) { const d = closes[i] - closes[i - 1]; ag = (ag * (len - 1) + (d > 0 ? d : 0)) / len; al = (al * (len - 1) + (d < 0 ? -d : 0)) / len; }
  return al === 0 ? 100 : 100 - 100 / (1 + ag / al);
}

// ---------------- GRID SCORER + GROQ AI CONFIRMATION ----------------
function evaluateGridCoin(sym, raw15m, raw1h, tick, btcBias) {
  const s = state.settings;
  const c15 = parseClosedCandles(raw15m), c1h = parseClosedCandles(raw1h);
  if (c15.length < 40 || c1h.length < 55) throw new Error("Insufficient candles");

  const lastPx = Number(tick.last), ask = Number(tick.askPx || lastPx), bid = Number(tick.bidPx || lastPx);
  const spreadBps = lastPx > 0 ? ((ask - bid) / lastPx) * 10000 : 0;

  const cl15 = c15.map((x) => x.c), atrs15 = computeWilderATR(c15, 14);
  const { adx: adx15, pdi, mdi } = computeADXData(c15, 14);
  const ema21_15 = computeEMA(cl15, 21), rsi15 = computeRSI(cl15, 14);
  const atr15 = atrs15[atrs15.length - 1] || lastPx * 0.01;
  const atr15Pct = (atr15 / lastPx) * 100;

  const cl1h = c1h.map((x) => x.c), ema55_1h = computeEMA(cl1h, 55);
  const h1Above = cl1h[cl1h.length - 1] >= ema55_1h[ema55_1h.length - 1];
  const m15Above = cl15[cl15.length - 1] >= ema21_15[ema21_15.length - 1];

  const win = c15.slice(-32), rawHi = Math.max(...win.map((x) => x.h)), rawLo = Math.min(...win.map((x) => x.l));
  const mid = (rawHi + rawLo) / 2;
  let crosses = 0;
  for (let i = 1; i < win.length; i++) {
    if ((win[i - 1].c < mid && win[i].c >= mid) || (win[i - 1].c > mid && win[i].c <= mid)) crosses++;
  }

  const gridSide = h1Above && m15Above ? "long" : (!h1Above && !m15Above) ? "short" : (pdi >= mdi ? "long" : "short");
  const btcConflict = (gridSide === "long" && btcBias === "BEAR") || (gridSide === "short" && btcBias === "BULL");

  const inst = state.instruments[sym];
  const eq = s.mode === "paper" ? state.paperEquity : state.liveEquity;
  const perSlotNotional = (eq * (s.allocPct / 100) / s.gridLevels) * s.leverage;
  const minSlotNotional = inst ? inst.minSz * inst.ctVal * lastPx : 10;
  const affordable = minSlotNotional > 0 ? perSlotNotional >= minSlotNotional : true;

  const inRangeAdx = adx15 >= 10 && adx15 <= 25;
  const goodVol = atr15Pct >= 0.40 && atr15Pct <= 3.2;
  const tightSpr = spreadBps <= 7.0;

  let gridScore = 0;
  if (inRangeAdx && goodVol && tightSpr && affordable && !btcConflict && crosses >= 4) {
    gridScore = Math.round(Math.min(100, (26 - adx15) * 2.2 + Math.min(36, crosses * 5) + Math.min(22, atr15Pct * 14) - spreadBps * 1.5));
  }

  const agents = [
    { id: "ADX", vote: inRangeAdx ? 1 : -1 },
    { id: "BNC", vote: crosses >= 4 ? 1 : 0 },
    { id: "VOLT", vote: goodVol ? 1 : -1 },
    { id: "1H", vote: h1Above ? 1 : -1 },
    { id: "15M", vote: m15Above ? 1 : -1 },
    { id: "RSI", vote: rsi15 >= 38 && rsi15 <= 65 ? 1 : -1 },
    { id: "SPR", vote: tightSpr ? 1 : -1 },
    { id: "BTC", vote: !btcConflict ? 1 : -1 },
    { id: "SZ", vote: affordable ? 1 : -1 },
  ];

  return {
    sym, lastPx, atr15, atrPct: atr15Pct, rsi: rsi15, adx15, pdi, mdi,
    volRatio: 1.0, spreadBps, crosses, gridSide, gridScore, quantConsensus: Number((gridScore / 100).toFixed(2)),
    affordable, btcConflict, agents,
  };
}

async function askGroqGrid(sig) {
  const s = state.settings;
  const keys = (s.groqKey || "").split(",").map((k) => k.trim()).filter(Boolean);
  if (!s.useAi || !keys.length) return { approve: true, reason: `Quant Grid (Score ${sig.gridScore}, ADX ${sig.adx15.toFixed(0)})` };
  if (state.dailySignals >= s.dailySignalTarget) return { approve: true, reason: `Daily 300 Groq quota reached (Quant active)` };
  if (Date.now() - state.lastGroqAt < 4000) return { approve: true, reason: `Quant pass (Score ${sig.gridScore})` };

  state.lastGroqAt = Date.now();
  const key = keys[state.groqKeyIdx % keys.length];
  state.groqKeyIdx++;

  const modelName = (s.groqModel || "openai/gpt-oss-20b").trim();
  const reqBody = {
    model: modelName,
    messages: [
      { role: "system", content: 'OKX Futures Grid AI. Reply ONLY raw JSON: {"approve":true|false,"reason":"max 10 words"}' },
      { role: "user", content: `${sig.sym} ${sig.gridSide.toUpperCase()} Grid | Score=${sig.gridScore} | 15mADX=${sig.adx15.toFixed(1)} | ATR=${sig.atrPct.toFixed(2)}% | Bounces=${sig.crosses} | RSI=${sig.rsi.toFixed(1)} | BTC=${state.btcBias}.` },
    ],
    temperature: 0.1, max_completion_tokens: 700, response_format: { type: "json_object" },
  };
  if (modelName.includes("gpt-oss")) { reqBody.reasoning_effort = "low"; reqBody.include_reasoning = false; }

  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(reqBody),
    });
    const json = await res.json();
    if (!res.ok || json.error) throw new Error(json?.error?.message || `HTTP ${res.status}`);
    const parsed = JSON.parse((json.choices?.[0]?.message?.content || "{}").trim());
    return { approve: Boolean(parsed.approve), reason: String(parsed.reason || "Groq approved") };
  } catch (e) {
    return { approve: true, reason: `Groq fallback (${e.message.slice(0, 35)})` };
  }
}

// ---------------- OKX BALANCED TP >= SL GRID EXECUTION ----------------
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

async function startSmartGrid(sym, md, aiReason) {
  const s = state.settings;
  if (state.grids[sym] || Object.keys(state.grids).length >= s.maxPositions) return;
  const inst = state.instruments[sym] || { ctVal: 1, lotSz: 1, minSz: 1, tickSz: 0.0001 };
  const lastPx = md.lastPx, side = md.gridSide, levels = 3;

  // Step >= 1.10% so TP (+1.15 to +2.15 step) is ALWAYS >= SL (-1.15 step)!
  const stepPx = Math.max(md.atr15 * 1.10, lastPx * ((s.minStepPct || 1.10) / 100));

  await ensureLeverage(sym);

  const eq = s.mode === "paper" ? state.paperEquity : state.liveEquity;
  const perGridMargin = eq * (s.allocPct / 100);
  const perSlotMargin = perGridMargin / levels;
  let slotSz = roundStep((perSlotMargin * s.leverage) / (lastPx * inst.ctVal), inst.lotSz);
  if (slotSz < inst.minSz) return;
  const slotSzStr = String(slotSz);

  // Build 3 balanced levels: L0 = Dip DCA (-0.85 step), L1 = Starter (+1.15 step TP), L2 = Runner (+2.15 step TP)
  // SL = -1.15 step from entry (so TP1 >= 1:1 SL and TP2 = ~1.9:1 SL!)
  let gridLevels = [];
  let slRaw = 0, lowerRaw = 0, upperRaw = 0;

  if (side === "long") {
    lowerRaw = lastPx - 0.85 * stepPx;
    upperRaw = lastPx + 2.15 * stepPx;
    slRaw = lastPx - 1.15 * stepPx;
    gridLevels = [
      { idx: 0, buyPx: Number(formatTick(lastPx - 0.85 * stepPx, inst.tickSz)), sellPx: Number(formatTick(lastPx + 0.55 * stepPx, inst.tickSz)), status: "wait_buy", entryFill: 0 },
      { idx: 1, buyPx: Number(formatTick(lastPx, inst.tickSz)), sellPx: Number(formatTick(lastPx + 1.15 * stepPx, inst.tickSz)), status: "holding", entryFill: 0 },
      { idx: 2, buyPx: Number(formatTick(lastPx, inst.tickSz)), sellPx: Number(formatTick(lastPx + 2.15 * stepPx, inst.tickSz)), status: "holding", entryFill: 0 },
    ];
  } else {
    lowerRaw = lastPx - 2.15 * stepPx;
    upperRaw = lastPx + 0.85 * stepPx;
    slRaw = lastPx + 1.15 * stepPx;
    gridLevels = [
      { idx: 0, sellPx: Number(formatTick(lastPx + 0.85 * stepPx, inst.tickSz)), buyPx: Number(formatTick(lastPx - 0.55 * stepPx, inst.tickSz)), status: "wait_sell", entryFill: 0 },
      { idx: 1, sellPx: Number(formatTick(lastPx, inst.tickSz)), buyPx: Number(formatTick(lastPx - 1.15 * stepPx, inst.tickSz)), status: "holding", entryFill: 0 },
      { idx: 2, sellPx: Number(formatTick(lastPx, inst.tickSz)), buyPx: Number(formatTick(lastPx - 2.15 * stepPx, inst.tickSz)), status: "holding", entryFill: 0 },
    ];
  }

  const gLower = Number(formatTick(lowerRaw, inst.tickSz));
  const gUpper = Number(formatTick(upperRaw, inst.tickSz));
  const gSl = Number(formatTick(slRaw, inst.tickSz));
  if (!(gLower > 0 && gUpper > gLower && gSl > 0)) return;

  const seedSz = roundStep(2 * slotSz, inst.lotSz);
  const seedSzStr = String(seedSz);
  let seedFill = lastPx;

  if (s.mode !== "paper") {
    seedFill = (await placeOkxMarket(sym, side === "long" ? "buy" : "sell", seedSzStr, side, false)) || lastPx;
  } else {
    state.paperEquity -= seedSz * inst.ctVal * seedFill * 0.0005;
  }
  for (const lv of gridLevels) if (lv.status === "holding") lv.entryFill = seedFill;

  state.grids[sym] = {
    instId: sym, side, lower: gLower, upper: gUpper, slPx: gSl,
    stepPct: Number(((stepPx / lastPx) * 100).toFixed(2)),
    levelsCount: levels, slotSz, slotSzStr, ctVal: inst.ctVal, perSlotMargin,
    cycles: 0, gridProfit: 0, score: md.gridScore, adx: md.adx15, crosses: md.crosses,
    startedAt: Date.now(), levels: gridLevels,
  };

  await syncExchangeSL(sym, side, seedSzStr, gSl);
  savePersisted();
  const tp1 = side === "long" ? gridLevels[1].sellPx : gridLevels[1].buyPx;
  const tp2 = side === "long" ? gridLevels[2].sellPx : gridLevels[2].buyPx;
  logMsg(`🕸️ GRID ${side.toUpperCase()} ${sym} @ ${seedFill} | TP1=${tp1} TP2=${tp2} | SL=${gSl} (${aiReason})`);
  await sendTelegram(`🕸️ <b>GRID ${side.toUpperCase()} ${sym}</b>\nEntry: <code>${seedFill}</code>\nTP1: <code>${tp1}</code> | TP2: <code>${tp2}</code>\nSL: <code>${gSl}</code>\n${aiReason}`);
}

async function closeGrid(sym, exitPx, reason, penalizeCooldown = false) {
  const g = state.grids[sym], s = state.settings;
  if (!g) return;
  const holding = g.levels.filter((l) => l.status === "holding");
  const safeExit = exitPx > 0 ? exitPx : (state.marketData[sym]?.lastPx || holding[0]?.entryFill || 1);

  if (holding.length > 0) {
    const totSz = roundStep(holding.length * g.slotSz, state.instruments[sym]?.lotSz || g.slotSz);
    const totSzStr = String(totSz);
    let actualExit = safeExit;
    if (s.mode !== "paper" && totSz > 0) {
      actualExit = (await placeOkxMarket(sym, g.side === "long" ? "sell" : "buy", totSzStr, g.side, true)) || safeExit;
      await cancelExchangeAlgos(sym);
    }

    const dir = g.side === "long" ? 1 : -1;
    let closePnl = 0;
    for (const lv of holding) {
      const fee = s.mode === "paper" ? g.slotSz * g.ctVal * actualExit * 0.0005 : 0;
      closePnl += dir * (actualExit - lv.entryFill) * g.slotSz * g.ctVal - fee;
    }

    if (s.mode === "paper") state.paperEquity += closePnl;
    state.realizedPnl += closePnl;
    state.dailyPnl += closePnl;
    if (closePnl >= 0) { state.wins++; state.streak = state.streak >= 0 ? state.streak + 1 : 1; }
    else { state.losses++; state.streak = state.streak <= 0 ? state.streak - 1 : -1; }

    const avgEntry = holding.reduce((a, b) => a + b.entryFill, 0) / holding.length;
    const totMgn = holding.length * g.perSlotMargin;
    state.tradeHistory.unshift({
      id: `${Date.now()}-${sym}-end`, instId: sym, side: g.side,
      entryPx: avgEntry, exitPx: actualExit, pnl: closePnl,
      roePct: totMgn > 0 ? (closePnl / totMgn) * 100 : 0,
      reason: `Grid Exit (${reason})`, closedAt: Date.now(),
    });
    if (state.tradeHistory.length > 60) state.tradeHistory.length = 60;

    const eqNow = s.mode === "paper" ? state.paperEquity : state.liveEquity;
    if (eqNow > 0 && state.dailyPnl <= -(eqNow * (s.dailyMaxLossPct / 100))) {
      state.dailyHalted = true;
      logMsg(`DAILY LOSS HALT (-${s.dailyMaxLossPct}%) triggered.`, "WARN");
      await sendTelegram(`🚨 <b>Daily Loss Halt (-${s.dailyMaxLossPct}%)</b>\nNew grids paused until tomorrow UTC.`);
    }
    logMsg(`CLOSE GRID ${sym} | PnL=$${closePnl.toFixed(2)} | ${reason}`);
    await sendTelegram(`${closePnl >= 0 ? "✅" : "🛑"} <b>GRID CLOSED ${sym}</b>\nPnL: <b>${closePnl >= 0 ? "+" : ""}$${closePnl.toFixed(2)}</b>\n${reason}`);
  } else {
    if (s.mode !== "paper") await cancelExchangeAlgos(sym);
    logMsg(`ROTATE GRID ${sym} (all TP harvested) | ${reason}`);
  }

  if (penalizeCooldown) state.cooldownUntil[sym] = Date.now() + s.cooldownMin * 60000;
  delete state.grids[sym];
  savePersisted();
}

async function manageGridTicks(sym, lastPx, md) {
  const g = state.grids[sym], s = state.settings;
  if (!g) return;
  const inst = state.instruments[sym] || { tickSz: 0.0001, lotSz: g.slotSz };

  if ((g.side === "long" && lastPx <= g.slPx) || (g.side === "short" && lastPx >= g.slPx)) {
    await closeGrid(sym, g.slPx, g.cycles > 0 ? "Break-Even Lock" : "Stop Loss Hit", g.cycles === 0);
    return;
  }

  let changed = false;
  for (const lv of g.levels) {
    if (g.side === "long") {
      if (lv.status === "wait_buy" && lastPx <= lv.buyPx) {
        let fill = lastPx;
        if (s.mode !== "paper") fill = (await placeOkxMarket(sym, "buy", g.slotSzStr, "long", false)) || lastPx;
        else state.paperEquity -= g.slotSz * g.ctVal * fill * 0.0005;
        lv.status = "holding"; lv.entryFill = fill; changed = true;
      } else if (lv.status === "holding" && lastPx >= lv.sellPx) {
        let exitFill = lastPx;
        if (s.mode !== "paper") exitFill = (await placeOkxMarket(sym, "sell", g.slotSzStr, "long", true)) || lastPx;
        const net = (exitFill - lv.entryFill) * g.slotSz * g.ctVal - (s.mode === "paper" ? g.slotSz * g.ctVal * exitFill * 0.0005 : 0);
        if (s.mode === "paper") state.paperEquity += net;
        state.realizedPnl += net; state.dailyPnl += net; g.gridProfit += net; g.cycles++;
        if (net >= 0) { state.wins++; state.streak = state.streak >= 0 ? state.streak + 1 : 1; }
        state.tradeHistory.unshift({
          id: `${Date.now()}-${sym}-L${lv.idx}`, instId: sym, side: "long",
          entryPx: lv.entryFill, exitPx: exitFill, pnl: net,
          roePct: g.perSlotMargin > 0 ? (net / g.perSlotMargin) * 100 : 0,
          reason: `Grid L${lv.idx + 1} TP (+${g.stepPct}%)`, closedAt: Date.now(),
        });
        if (state.tradeHistory.length > 60) state.tradeHistory.length = 60;
        lv.status = "wait_buy"; lv.entryFill = 0; changed = true;
        // Lock Break-Even on remaining levels after first TP hits!
        const rem = g.levels.filter((x) => x.status === "holding");
        if (rem.length > 0) {
          const bePx = Number(formatTick((rem.reduce((a, b) => a + b.entryFill, 0) / rem.length) * 1.0018, inst.tickSz));
          if (bePx > g.slPx) g.slPx = bePx;
        }
        logMsg(`💰 GRID TP +$${net.toFixed(2)} (${sym} L${lv.idx + 1})`);
        await sendTelegram(`💰 <b>GRID TP +$${net.toFixed(2)}</b> • <code>${sym}</code> L${lv.idx + 1}`);
      }
    } else {
      if (lv.status === "wait_sell" && lastPx >= lv.sellPx) {
        let fill = lastPx;
        if (s.mode !== "paper") fill = (await placeOkxMarket(sym, "sell", g.slotSzStr, "short", false)) || lastPx;
        else state.paperEquity -= g.slotSz * g.ctVal * fill * 0.0005;
        lv.status = "holding"; lv.entryFill = fill; changed = true;
      } else if (lv.status === "holding" && lastPx <= lv.buyPx) {
        let exitFill = lastPx;
        if (s.mode !== "paper") exitFill = (await placeOkxMarket(sym, "buy", g.slotSzStr, "short", true)) || lastPx;
        const net = (lv.entryFill - exitFill) * g.slotSz * g.ctVal - (s.mode === "paper" ? g.slotSz * g.ctVal * exitFill * 0.0005 : 0);
        if (s.mode === "paper") state.paperEquity += net;
        state.realizedPnl += net; state.dailyPnl += net; g.gridProfit += net; g.cycles++;
        if (net >= 0) { state.wins++; state.streak = state.streak >= 0 ? state.streak + 1 : 1; }
        state.tradeHistory.unshift({
          id: `${Date.now()}-${sym}-L${lv.idx}`, instId: sym, side: "short",
          entryPx: lv.entryFill, exitPx: exitFill, pnl: net,
          roePct: g.perSlotMargin > 0 ? (net / g.perSlotMargin) * 100 : 0,
          reason: `Grid L${lv.idx + 1} TP (+${g.stepPct}%)`, closedAt: Date.now(),
        });
        if (state.tradeHistory.length > 60) state.tradeHistory.length = 60;
        lv.status = "wait_sell"; lv.entryFill = 0; changed = true;
        const rem = g.levels.filter((x) => x.status === "holding");
        if (rem.length > 0) {
          const bePx = Number(formatTick((rem.reduce((a, b) => a + b.entryFill, 0) / rem.length) * 0.9982, inst.tickSz));
          if (bePx < g.slPx) g.slPx = bePx;
        }
        logMsg(`💰 GRID TP +$${net.toFixed(2)} (${sym} L${lv.idx + 1})`);
        await sendTelegram(`💰 <b>GRID TP +$${net.toFixed(2)}</b> • <code>${sym}</code> L${lv.idx + 1}`);
      }
    }
  }

  if (changed && s.mode !== "paper") {
    const holdCount = g.levels.filter((l) => l.status === "holding").length;
    if (holdCount > 0) await syncExchangeSL(sym, g.side, String(roundStep(holdCount * g.slotSz, inst.lotSz)), g.slPx);
    else await cancelExchangeAlgos(sym);
  }

  // Rotate cleanly once all holding levels hit TP
  if (g.levels.filter((l) => l.status === "holding").length === 0) {
    await closeGrid(sym, lastPx, "All Grid Targets Hit!", false);
    return;
  }
  if (changed) savePersisted();
}

function getLivePortfolioStats() {
  const s = state.settings;
  let unrealizedPnl = 0, marginUsedTotal = 0;
  for (const g of Object.values(state.grids)) {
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
  const totalPnlPct = (totalPnl / (isPaper ? 1000 : Math.max(1, totalEquity - totalPnl))) * 100;
  if (totalEquity > state.peakEquity) state.peakEquity = totalEquity;
  if (state.peakEquity > 0) state.maxDdPct = Math.min(state.maxDdPct, ((totalEquity - state.peakEquity) / state.peakEquity) * 100);
  return { unrealizedPnl, totalEquity, availBalance, totalPnl, totalPnlPct };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let scanning = false;

async function mainCycle() {
  if (state.paused || scanning) return;
  scanning = true;
  const cycleStart = Date.now(), s = state.settings;
  state.scans++;

  const today = new Date().toISOString().slice(0, 10);
  if (today !== state.dailyDate) { state.dailyDate = today; state.dailyPnl = 0; state.dailySignals = 0; state.dailyBlocked = 0; state.dailyHalted = false; }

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
      for (const sym of Object.keys(state.grids)) {
        const hasHeld = state.grids[sym].levels.some((l) => l.status === "holding");
        if (hasHeld && !liveIds.has(sym)) {
          await closeGrid(sym, Number(tickMap[sym]?.last || state.grids[sym].slPx), "Exchange SL Filled", true);
        }
      }
    }

    for (const sym of Object.keys(state.grids)) {
      if (tickMap[sym]) {
        const px = Number(tickMap[sym].last);
        if (state.marketData[sym]) state.marketData[sym].lastPx = px;
        await manageGridTicks(sym, px, state.marketData[sym]);
      }
    }

    const now = Date.now();
    if (now - state.lastFullScanAt >= s.scanIntervalMs) {
      state.lastFullScanAt = now;

      try {
        const btcRaw15 = await okxPublic("/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=15m&limit=65");
        const btcC = parseClosedCandles(btcRaw15).map((x) => x.c);
        if (btcC.length >= 55) {
          const e21 = computeEMA(btcC, 21), e55 = computeEMA(btcC, 55);
          const bc = btcC[btcC.length - 1], be21 = e21[e21.length - 1], be55 = e55[e55.length - 1];
          state.btcBias = bc > be21 && be21 >= be55 * 0.999 ? "BULL" : bc < be21 && be21 <= be55 * 1.001 ? "BEAR" : "FLAT";
        }
      } catch {}

      const openCount = Object.keys(state.grids).length;
      if (openCount >= s.maxPositions) {
        const activeGrid = Object.values(state.grids)[0];
        const md = state.marketData[activeGrid.instId];
        state.activeVerdict = {
          sym: activeGrid.instId,
          verdict: activeGrid.side === "long" ? "BUY" : "SELL",
          consensus: md?.quantConsensus || 0.80,
          reason: `HOLDING ${openCount}/${s.maxPositions} • ${activeGrid.stepPct}% Step • ${activeGrid.cycles} cyc`,
          agents: md ? [...md.agents, { id: "AI", vote: s.useAi ? 1 : 0 }] : [],
        };
        state.scansPerSec = openCount;
      } else if (!state.dailyHalted) {
        const gridCands = [];
        for (let i = 0; i < s.symbols.length; i += 6) {
          const batch = s.symbols.slice(i, i + 6);
          await Promise.all(batch.map(async (sym) => {
            try {
              const tk = tickMap[sym];
              if (!tk) return;
              const [raw15m, raw1h] = await Promise.all([
                okxPublic(`/api/v5/market/candles?instId=${sym}&bar=15m&limit=60`),
                okxPublic(`/api/v5/market/candles?instId=${sym}&bar=1H&limit=65`),
              ]);
              const sig = evaluateGridCoin(sym, raw15m, raw1h, tk, state.btcBias);
              state.marketData[sym] = sig;
              if (sig.gridScore >= 45 && !state.grids[sym] && now >= (state.cooldownUntil[sym] || 0)) gridCands.push(sig);
            } catch {}
          }));
          if (i + 6 < s.symbols.length) await sleep(120);
        }

        gridCands.sort((a, b) => b.gridScore - a.gridScore);
        state.topGridCoins = gridCands.slice(0, 6).map((c) => ({ sym: c.sym, side: c.gridSide, gridScore: c.gridScore, adx: c.adx15, crosses: c.crosses }));

        if (gridCands.length > 0) {
          const top = gridCands[0];
          // Only query Groq once per 60s per symbol so 300/day signals go cleanly to real opportunities
          if (now - (state.lastScanSigAt[top.sym] || 0) >= 60000) {
            state.lastScanSigAt[top.sym] = now;
            state.dailySignals++;
            const ai = await askGroqGrid(top);
            state.activeVerdict = {
              sym: top.sym,
              verdict: ai.approve ? (top.gridSide === "long" ? "BUY" : "SELL") : "BLOCK",
              consensus: top.quantConsensus,
              reason: ai.reason,
              agents: [...top.agents, { id: "AI", vote: ai.approve ? (top.gridSide === "long" ? 1 : -1) : 0 }],
            };
            if (ai.approve) await startSmartGrid(top.sym, top, ai.reason);
            else state.dailyBlocked++;
          }
        }
        state.scansPerSec = Math.round(s.symbols.length / Math.max(1, (Date.now() - cycleStart) / 1000));
      }
    }

    getLivePortfolioStats();
    savePersisted();
  } catch (e) { logMsg(`Cycle error: ${e.message}`, "ERR"); }
  finally { scanning = false; }
}

function sanitizeState() {
  const s = state.settings, stats = getLivePortfolioStats();
  let grossWin = 0, grossLoss = 0, wCnt = 0, lCnt = 0;
  const histAsc = [...state.tradeHistory].reverse();
  let runEq = stats.totalEquity - state.tradeHistory.reduce((a, h) => a + Number(h.pnl || 0), 0);
  const equityCurve = [Number(runEq.toFixed(2))];
  for (const h of histAsc) {
    const p = Number(h.pnl || 0);
    runEq += p;
    equityCurve.push(Number(runEq.toFixed(2)));
    if (p >= 0) { grossWin += p; wCnt++; } else { grossLoss += Math.abs(p); lCnt++; }
  }
  equityCurve.push(Number(stats.totalEquity.toFixed(2)));

  const positions = {};
  for (const g of Object.values(state.grids)) {
    const held = g.levels.filter((l) => l.status === "holding");
    if (!held.length) continue;
    const avgEntry = held.reduce((a, b) => a + b.entryFill, 0) / held.length;
    const nextTp = g.side === "long"
      ? Math.min(...held.map((l) => l.sellPx))
      : Math.max(...held.map((l) => l.buyPx));
    positions[g.instId] = {
      instId: g.instId,
      side: g.side,
      sz: held.length * g.slotSz,
      ctVal: g.ctVal,
      marginUsed: held.length * g.perSlotMargin,
      entryPx: avgEntry,
      slPx: g.slPx,
      tpPx: nextTp,
      beLocked: g.cycles > 0,
      consensus: Number((g.score / 100).toFixed(2)),
    };
  }

  return {
    settings: { mode: s.mode, groqModel: s.groqModel, useAi: s.useAi, tgEnabled: s.tgEnabled, symbols: s.symbols, leverage: s.leverage, maxPositions: s.maxPositions, allocPct: s.allocPct, minConsensus: s.minConsensus, dailySignalTarget: s.dailySignalTarget, dailyMaxLossPct: s.dailyMaxLossPct },
    paused: state.paused, btcBias: state.btcBias, uptimeSec: Math.floor((Date.now() - state.startTime) / 1000),
    scans: state.scans, scansPerSec: state.scansPerSec, wins: state.wins, losses: state.losses, streak: state.streak,
    dailySignals: state.dailySignals, dailyBlocked: state.dailyBlocked,
    realizedPnl: state.realizedPnl, unrealizedPnl: stats.unrealizedPnl, totalEquity: stats.totalEquity,
    availBalance: stats.availBalance, totalPnl: stats.totalPnl, totalPnlPct: stats.totalPnlPct, maxDdPct: state.maxDdPct,
    avgWin: wCnt ? grossWin / wCnt : 0, avgLoss: lCnt ? grossLoss / lCnt : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0,
    equityCurve,
    activeVerdict: state.activeVerdict, topSignals: state.topGridCoins, marketData: state.marketData,
    positions, grids: state.grids, tradeHistory: state.tradeHistory, logs: state.logs,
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
  if (urlPath.startsWith("/api/")) {
    if (SERVER_PIN && req.headers["x-astra-pin"] !== SERVER_PIN) return sendJson(res, 401, { ok: false, error: "Invalid PIN" });
    try {
      if (urlPath === "/api/state" && req.method === "GET") return sendJson(res, 200, { ok: true, state: sanitizeState() });
      if (urlPath === "/api/candles" && req.method === "GET") {
        const u = new URL(fullUrl, "http://localhost");
        const instId = u.searchParams.get("instId") || "DOGE-USDT-SWAP", bar = u.searchParams.get("bar") || "15m";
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
        savePersisted(); if (body.test) await sendTelegram("✅ <b>Astra v18 Balanced Grid + Groq AI</b>\nTelegram live!");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/settings") {
        const s = state.settings;
        if (body.leverage) s.leverage = Math.max(1, Math.min(20, Number(body.leverage)));
        if (body.maxPositions) s.maxPositions = Math.max(1, Math.min(3, Number(body.maxPositions)));
        if (body.allocPct) s.allocPct = Math.max(10, Math.min(45, Number(body.allocPct)));
        if (body.dailyMaxLossPct) s.dailyMaxLossPct = Math.max(2, Math.min(20, Number(body.dailyMaxLossPct)));
        savePersisted(); return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/trade") {
        const sym = body.symbol, side = body.side, m = state.marketData[sym];
        if (!m) return sendJson(res, 400, { ok: false, error: "Coin data warming up" });
        if (state.grids[sym]) await closeGrid(sym, m.lastPx, "Replaced Manually", false);
        await startSmartGrid(sym, { ...m, gridSide: side, gridScore: m.gridScore || 75 }, "Manual Grid");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/close") {
        if (body.all) for (const sym of Object.keys(state.grids)) await closeGrid(sym, state.marketData[sym]?.lastPx || state.grids[sym].lower, "Close All", false);
        else if (body.symbol && state.grids[body.symbol]) await closeGrid(body.symbol, state.marketData[body.symbol]?.lastPx || state.grids[body.symbol].lower, "Manual Close", false);
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/reset-paper" && state.settings.mode === "paper") {
        state.paperEquity = 1000; state.peakEquity = 1000; state.maxDdPct = 0; state.realizedPnl = 0; state.dailyPnl = 0; state.dailySignals = 0; state.dailyBlocked = 0;
        state.dailyHalted = false; state.wins = 0; state.losses = 0; state.streak = 0; state.grids = {}; state.tradeHistory = []; state.cooldownUntil = {};
        savePersisted(); return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/clear-logs") { state.logs = []; return sendJson(res, 200, { ok: true, state: sanitizeState() }); }
      return sendJson(res, 404, { ok: false, error: "Unknown endpoint" });
    } catch (e) { return sendJson(res, 500, { ok: false, error: e.message }); }
  }
  sendJson(res, 200, { ok: true, service: "Astra Balanced Auto-Grid v18", scans: state.scans });
});

loadPersisted();
server.listen(PORT, "0.0.0.0", () => {
  logMsg(`Astra Auto-Grid v18 listening on port ${PORT}`);
  syncServerAndInstruments().then(() => { mainCycle(); setInterval(mainCycle, state.settings.fastPollMs); });
});
