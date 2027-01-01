import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.PORT || 8080);
const OKX_BASE = "https://www.okx.com";
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || ".";
const STATE_FILE = path.join(DATA_DIR, "astra_state.json");
const SERVER_PIN = (process.env.ASTRA_PIN || "").trim();
const CONFIG_VERSION = 12;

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
  timeframe: "1m",
  trendTimeframe: "5m",
  leverage: 5,
  maxPositions: 2,
  allocPct: 45,
  minConsensus: 0.70,
  slAtrMult: 1.8,
  minSlPct: 0.65,
  maxSlPct: 1.50,
  tpRewardMult: 2.2,
  cooldownMin: 5,
  dailySignalTarget: 300,
  dailyMaxLossPct: 8.0,
  fastPollMs: 5000,
  scanIntervalMs: 15000,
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
  lastGroqAt: 0,
  instruments: {},
  marketData: {},
  topSignals: [],
  activeVerdict: { sym: "DOGE-USDT-SWAP", verdict: "SCAN", consensus: 0, reason: "Scanning 30 meme coins...", agents: [] },
  positions: {},
  tradeHistory: [],
  cooldownUntil: {},
  lastClosedTs: {},
  lastExitCheckTs: {},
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
    if (p.positions && typeof p.positions === "object") state.positions = p.positions;
    if (Array.isArray(p.tradeHistory)) state.tradeHistory = p.tradeHistory;
    if (typeof p.paused === "boolean") state.paused = p.paused;
    logMsg(`Astra Slot-Aware Desk v12 loaded (${Object.keys(state.positions).length}/${state.settings.maxPositions} open).`);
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

function computeEMA(vals, span) {
  const k = 2 / (span + 1), out = [vals[0]];
  for (let i = 1; i < vals.length; i++) out.push(vals[i] * k + out[i - 1] * (1 - k));
  return out;
}

function computeMACD(closes) {
  const e12 = computeEMA(closes, 12), e26 = computeEMA(closes, 26), line = e12.map((v, i) => v - e26[i]), sig = computeEMA(line, 9), hist = line.map((v, i) => v - sig[i]);
  return { histNow: hist[hist.length - 1] || 0, histPrev: hist[hist.length - 2] || 0 };
}

function computeRSI(closes, len = 14) {
  if (closes.length <= len) return 50;
  let g = 0, l = 0;
  for (let i = 1; i <= len; i++) { const d = closes[i] - closes[i - 1]; if (d >= 0) g += d; else l -= d; }
  let ag = g / len, al = l / len;
  for (let i = len + 1; i < closes.length; i++) { const d = closes[i] - closes[i - 1]; ag = (ag * (len - 1) + (d > 0 ? d : 0)) / len; al = (al * (len - 1) + (d < 0 ? -d : 0)) / len; }
  return al === 0 ? 100 : 100 - 100 / (1 + ag / al);
}

function evaluate9QuantAgents(sym, raw1m, raw5m, tick) {
  const c1 = parseClosedCandles(raw1m), c5 = parseClosedCandles(raw5m);
  if (c1.length < 40 || c5.length < 40) throw new Error("Insufficient candles");

  const lastPx = Number(tick.last), ask = Number(tick.askPx || lastPx), bid = Number(tick.bidPx || lastPx);
  const spreadBps = lastPx > 0 ? ((ask - bid) / lastPx) * 10000 : 0;

  const cl1 = c1.map((x) => x.c), v1 = c1.map((x) => x.v);
  const ema9 = computeEMA(cl1, 9), ema21 = computeEMA(cl1, 21);
  const rsi1 = computeRSI(cl1, 14), { histNow, histPrev } = computeMACD(cl1);
  const atrs1 = computeWilderATR(c1, 14), atr1 = atrs1[atrs1.length - 1] || lastPx * 0.004;
  const atrPct = (atr1 / lastPx) * 100;

  const cl5 = c5.map((x) => x.c), e9_5 = computeEMA(cl5, 9), e21_5 = computeEMA(cl5, 21);
  const htfBull = e9_5[e9_5.length - 1] > e21_5[e21_5.length - 1] && cl5[cl5.length - 1] > e21_5[e21_5.length - 1];
  const htfBear = e9_5[e9_5.length - 1] < e21_5[e21_5.length - 1] && cl5[cl5.length - 1] < e21_5[e21_5.length - 1];

  const last = c1[c1.length - 1], prevWin = c1.slice(-16, -1);
  const hi15 = Math.max(...prevWin.map((x) => x.h)), lo15 = Math.min(...prevWin.map((x) => x.l));
  const avgVol = v1.slice(-21, -1).reduce((a, b) => a + b, 0) / 20 || 1, volRatio = last.v / avgVol;
  const bodyRatio = (last.h - last.l) > 0 ? Math.abs(last.c - last.o) / (last.h - last.l) : 0;

  const e9 = ema9[ema9.length - 1], e21 = ema21[ema21.length - 1];
  const agents = [
    { id: "EMA", vote: e9 > e21 && last.c > e9 ? 1 : e9 < e21 && last.c < e9 ? -1 : 0 },
    { id: "MACD", vote: histNow > histPrev && histNow > 0 ? 1 : histNow < histPrev && histNow < 0 ? -1 : 0 },
    { id: "RSI", vote: rsi1 >= 48 && rsi1 <= 68 ? 1 : rsi1 <= 52 && rsi1 >= 32 ? -1 : 0 },
    { id: "VOL", vote: volRatio >= 1.15 ? (last.c >= last.o ? 1 : -1) : 0 },
    { id: "BRK", vote: last.c > hi15 * 0.999 ? 1 : last.c < lo15 * 1.001 ? -1 : 0 },
    { id: "BODY", vote: bodyRatio >= 0.48 ? (last.c > last.o ? 1 : -1) : 0 },
    { id: "SPR", vote: spreadBps <= 8.0 ? 2 : -2 },
    { id: "ATR", vote: atrPct >= 0.14 && atrPct <= 2.5 ? 2 : -2 },
    { id: "HTF", vote: htfBull ? 1 : htfBear ? -1 : 0 },
  ];

  let bullScore = 0, bearScore = 0, bullDirOnly = 0, bearDirOnly = 0;
  for (const a of agents) {
    if (a.id === "SPR" || a.id === "ATR") {
      if (a.vote > 0) { bullScore++; bearScore++; }
    } else {
      if (a.vote > 0) { bullScore++; bullDirOnly++; }
      else if (a.vote < 0) { bearScore++; bearDirOnly++; }
    }
  }

  const side = bullScore >= bearScore ? "long" : "short";
  const agreeCount = Math.max(bullScore, bearScore);
  const quantConsensus = Number((agreeCount / 10).toFixed(2));

  return {
    sym, candleTs: last.ts, lastPx, atr1, atrPct, rsi: rsi1, volRatio, spreadBps,
    macdHist: histNow, ema9: e9, ema21: e21,
    htfBias: htfBull ? "BULL" : htfBear ? "BEAR" : "FLAT",
    side, agreeCount, bullDirOnly, bearDirOnly, quantConsensus, agents,
  };
}

async function callGroqJSON(systemPrompt, userPrompt) {
  const s = state.settings;
  if (!s.useAi || !s.groqKey) return null;
  if (Date.now() - state.lastGroqAt < 6000) return null;
  state.lastGroqAt = Date.now();

  const modelName = (s.groqModel || "openai/gpt-oss-20b").trim();
  const reqBody = {
    model: modelName,
    messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }],
    temperature: 0.1, max_completion_tokens: 700, response_format: { type: "json_object" },
  };
  if (modelName.includes("gpt-oss")) { reqBody.reasoning_effort = "low"; reqBody.include_reasoning = false; }

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.groqKey}` }, body: JSON.stringify(reqBody),
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json?.error?.message || `HTTP ${res.status}`);
  return JSON.parse((json.choices?.[0]?.message?.content || "{}").trim());
}

async function askGroqEntry(sig) {
  const s = state.settings;
  if (!s.useAi || !s.groqKey) return { approve: true, confidence: 75, reason: "Quant consensus active." };
  try {
    const parsed = await callGroqJSON(
      'Crypto perpetuals entry AI. Reply ONLY raw JSON: {"approve":true|false,"confidence":0-100,"reason":"short"}',
      `ENTRY CHECK: ${sig.sym} 1m ${sig.side.toUpperCase()} | Quant=${sig.agreeCount}/9 | 5mTrend=${sig.htfBias} | RSI=${sig.rsi.toFixed(1)} | ATR=${sig.atrPct.toFixed(2)}% | Vol=${sig.volRatio.toFixed(2)}x | Spread=${sig.spreadBps.toFixed(1)}bps.`
    );
    if (!parsed) return { approve: true, confidence: 72, reason: "Rate-shield fast pass." };
    const conf = Number(parsed.confidence || 50);
    return { approve: Boolean(parsed.approve) && conf >= 58, confidence: conf, reason: String(parsed.reason || "OK") };
  } catch (e) {
    return { approve: true, confidence: 65, reason: `Groq fallback: ${e.message}` };
  }
}

async function askGroqExit(pos, sig, oppVotes) {
  const s = state.settings;
  const R = pos.slDist || pos.entryPx * 0.0065;
  const curR = ((pos.side === "long" ? 1 : -1) * (sig.lastPx - pos.entryPx)) / R;
  if (!s.useAi || !s.groqKey) {
    return { exitNow: oppVotes >= 6, reason: `Strong opposite reversal (${oppVotes}/7 dir agents)` };
  }
  try {
    const parsed = await callGroqJSON(
      'Crypto perpetuals EXIT risk AI. Reply ONLY raw JSON: {"exitNow":true|false,"reason":"short"}',
      `OPEN ${pos.side.toUpperCase()} ${pos.instId} | Entry=${pos.entryPx} Now=${sig.lastPx} (${curR.toFixed(2)}R) | Opposite Agents=${oppVotes}/7 | 5mTrend=${sig.htfBias} | RSI=${sig.rsi.toFixed(1)}. Exit early or Hold?`
    );
    if (!parsed) return { exitNow: false, reason: "Rate-shield hold." };
    return { exitNow: Boolean(parsed.exitNow), reason: String(parsed.reason || "Reversal check") };
  } catch (e) {
    return { exitNow: false, reason: `Groq fallback hold: ${e.message}` };
  }
}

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

async function openScalp(instId, side, price, atr1, consensus, reason) {
  const s = state.settings;
  if (Object.keys(state.positions).length >= s.maxPositions || state.positions[instId]) return;
  await ensureLeverage(instId);

  const inst = state.instruments[instId] || { ctVal: 1, lotSz: 1, minSz: 1, tickSz: 0.0001 };
  const stats = getLivePortfolioStats();
  const eq = s.mode === "paper" ? state.paperEquity : state.liveEquity;
  const targetMargin = Math.min(stats.availBalance * 0.95, eq * (s.allocPct / 100));
  const sz = roundStep((targetMargin * s.leverage) / (price * inst.ctVal), inst.lotSz);
  if (sz < inst.minSz) return;
  const szStr = String(sz);

  let fillPx = price;
  if (s.mode !== "paper") fillPx = (await placeOkxMarket(instId, side === "long" ? "buy" : "sell", szStr, side, false)) || price;
  else state.paperEquity -= sz * inst.ctVal * fillPx * 0.0005;

  const slDist = Math.min(fillPx * (s.maxSlPct / 100), Math.max(fillPx * (s.minSlPct / 100), s.slAtrMult * (atr1 || fillPx * 0.006)));
  const tpDist = slDist * s.tpRewardMult;
  const slPx = Number(formatTick(side === "long" ? fillPx - slDist : fillPx + slDist, inst.tickSz));
  const tpPx = Number(formatTick(side === "long" ? fillPx + tpDist : fillPx - tpDist, inst.tickSz));

  state.positions[instId] = {
    instId, side, sz, szStr, ctVal: inst.ctVal, marginUsed: (sz * inst.ctVal * fillPx) / s.leverage,
    entryPx: fillPx, slDist, slPx, tpPx, highPx: fillPx, lowPx: fillPx, beLocked: false, consensus, reason, openedAt: Date.now(),
  };

  await syncExchangeSL(instId, side, szStr, slPx);
  savePersisted();
  logMsg(`OPEN ${side.toUpperCase()} ${instId} (${consensus.toFixed(2)}) @ ${fillPx} | TP=${tpPx} | SL=${slPx}`);
  await sendTelegram(`⚡ <b>${side.toUpperCase()} ${instId}</b> (Consensus ${consensus.toFixed(2)})\nEntry: <code>${fillPx}</code>\nTP: <code>${tpPx}</code> | SL: <code>${slPx}</code>\n${reason}`);
}

async function closeScalp(instId, exitPx, reason) {
  const pos = state.positions[instId], s = state.settings;
  if (!pos) return;
  if (s.mode !== "paper") {
    await placeOkxMarket(instId, pos.side === "long" ? "sell" : "buy", pos.szStr, pos.side, true);
    await cancelExchangeAlgos(instId);
  }
  const pnl = (pos.side === "long" ? 1 : -1) * (exitPx - pos.entryPx) * pos.sz * pos.ctVal - (s.mode === "paper" ? pos.sz * pos.ctVal * exitPx * 0.0005 : 0);
  if (s.mode === "paper") state.paperEquity += pnl;
  state.realizedPnl += pnl; state.dailyPnl += pnl;

  if (pnl >= 0) { state.wins++; state.streak = state.streak >= 0 ? state.streak + 1 : 1; }
  else {
    state.losses++; state.streak = state.streak <= 0 ? state.streak - 1 : -1;
    state.cooldownUntil[instId] = Date.now() + s.cooldownMin * 60000;
  }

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

async function manageOpenScalp(instId, markPx) {
  const pos = state.positions[instId];
  if (!pos) return false;
  const inst = state.instruments[instId] || { tickSz: 0.0001 };

  if ((pos.side === "long" && markPx >= pos.tpPx) || (pos.side === "short" && markPx <= pos.tpPx)) {
    await closeScalp(instId, pos.tpPx, "Take Profit (+2.2R)");
    return true;
  }
  if (state.settings.mode === "paper" && ((pos.side === "long" && markPx <= pos.slPx) || (pos.side === "short" && markPx >= pos.slPx))) {
    await closeScalp(instId, pos.slPx, pos.beLocked ? "Profit Lock Trail Hit" : "Stop Loss Hit");
    return true;
  }

  const R = pos.slDist || pos.entryPx * 0.0065;
  let upd = false;
  if (pos.side === "long") {
    if (markPx > pos.highPx) pos.highPx = markPx;
    const peakR = (pos.highPx - pos.entryPx) / R;
    if (peakR >= 1.6) {
      const cand = Number(formatTick(pos.entryPx + 0.8 * R, inst.tickSz));
      if (cand > pos.slPx) { pos.slPx = cand; pos.beLocked = true; upd = true; }
    } else if (peakR >= 1.0 && !pos.beLocked) {
      const cand = Number(formatTick(pos.entryPx * 1.0018, inst.tickSz));
      if (cand > pos.slPx) { pos.slPx = cand; pos.beLocked = true; upd = true; }
    }
  } else {
    if (markPx < pos.lowPx) pos.lowPx = markPx;
    const peakR = (pos.entryPx - pos.lowPx) / R;
    if (peakR >= 1.6) {
      const cand = Number(formatTick(pos.entryPx - 0.8 * R, inst.tickSz));
      if (cand < pos.slPx) { pos.slPx = cand; pos.beLocked = true; upd = true; }
    } else if (peakR >= 1.0 && !pos.beLocked) {
      const cand = Number(formatTick(pos.entryPx * 0.9982, inst.tickSz));
      if (cand < pos.slPx) { pos.slPx = cand; pos.beLocked = true; upd = true; }
    }
  }
  if (upd) { await syncExchangeSL(instId, pos.side, pos.szStr, pos.slPx); savePersisted(); }
  return false;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let scanning = false;

async function evaluateOpenPositionExits(tickMap) {
  const s = state.settings;
  const openSyms = Object.keys(state.positions);
  for (const sym of openSyms) {
    const pos = state.positions[sym], tk = tickMap[sym];
    if (!pos || !tk) continue;
    try {
      const [raw1m, raw5m] = await Promise.all([
        okxPublic(`/api/v5/market/candles?instId=${sym}&bar=${s.timeframe}&limit=60`),
        okxPublic(`/api/v5/market/candles?instId=${sym}&bar=${s.trendTimeframe}&limit=60`),
      ]);
      const sig = evaluate9QuantAgents(sym, raw1m, raw5m, tk);
      state.marketData[sym] = sig;

      const oppVotes = pos.side === "long" ? sig.bearDirOnly : sig.bullDirOnly;
      const ageSec = (Date.now() - (pos.openedAt || 0)) / 1000;

      // Update wheel to show active trade status (0 AI signals wasted!)
      state.activeVerdict = {
        sym,
        verdict: pos.side === "long" ? "BUY" : "SELL",
        consensus: sig.quantConsensus,
        reason: `HOLDING (${openSyms.length}/${s.maxPositions} full) • Opp=${oppVotes}/7`,
        agents: [...sig.agents, { id: "AI", vote: pos.side === "long" ? 1 : -1 }],
      };

      // Only send a signal to Groq AI for EXIT if >= 4/7 directional agents flip against this open trade
      if (ageSec >= 90 && oppVotes >= 4 && sig.candleTs > (state.lastExitCheckTs[sym] || 0)) {
        state.lastExitCheckTs[sym] = sig.candleTs;
        state.dailySignals++;
        const ex = await askGroqExit(pos, sig, oppVotes);
        if (ex.exitNow) {
          state.activeVerdict = { sym, verdict: "BLOCK", consensus: sig.quantConsensus, reason: `AI EXIT: ${ex.reason}`, agents: sig.agents };
          await closeScalp(sym, sig.lastPx, `AI Exit: ${ex.reason}`);
        } else {
          logMsg(`AI HOLD ${sym}: ${ex.reason} (opp ${oppVotes}/7)`);
        }
      }
    } catch {}
  }
}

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
    }

    for (const sym of Object.keys(state.positions)) {
      if (tickMap[sym]) {
        const px = Number(tickMap[sym].last);
        if (state.marketData[sym]) state.marketData[sym].lastPx = px;
        await manageOpenScalp(sym, px);
      }
    }

    const now = Date.now();
    if (now - state.lastFullScanAt >= s.scanIntervalMs) {
      state.lastFullScanAt = now;
      const openCount = Object.keys(state.positions).length;

      // Always monitor open positions for AI Exit signals first
      if (openCount > 0) await evaluateOpenPositionExits(tickMap);

      // ONLY scan all 30 meme coins & send entry signals to Groq when a slot is FREE!
      if (Object.keys(state.positions).length < s.maxPositions && !state.dailyHalted) {
        const cands = [];
        for (let i = 0; i < s.symbols.length; i += 6) {
          const batch = s.symbols.slice(i, i + 6);
          await Promise.all(batch.map(async (sym) => {
            try {
              if (state.positions[sym]) return;
              const tk = tickMap[sym];
              if (!tk) return;
              const [raw1m, raw5m] = await Promise.all([
                okxPublic(`/api/v5/market/candles?instId=${sym}&bar=${s.timeframe}&limit=60`),
                okxPublic(`/api/v5/market/candles?instId=${sym}&bar=${s.trendTimeframe}&limit=60`),
              ]);
              const sig = evaluate9QuantAgents(sym, raw1m, raw5m, tk);
              state.marketData[sym] = sig;
              if (sig.quantConsensus >= 0.60 && now >= (state.cooldownUntil[sym] || 0)) cands.push(sig);
            } catch {}
          }));
          if (i + 6 < s.symbols.length) await sleep(120);
        }

        cands.sort((a, b) => b.quantConsensus - a.quantConsensus || b.volRatio - a.volRatio);
        state.topSignals = cands.slice(0, 6).map((c) => ({ sym: c.sym, side: c.side, consensus: c.quantConsensus, rsi: c.rsi, vol: c.volRatio }));

        if (cands.length > 0) {
          const top = cands[0];
          if (top.candleTs > (state.lastClosedTs[top.sym] || 0) && top.quantConsensus >= 0.60) {
            state.lastClosedTs[top.sym] = top.candleTs;
            state.dailySignals++;
            const ai = await askGroqEntry(top);
            const fullCons = Number(((top.agreeCount + (ai.approve ? 1 : 0)) / 10).toFixed(2));
            const pass = ai.approve && fullCons >= s.minConsensus;

            state.activeVerdict = {
              sym: top.sym,
              verdict: pass ? (top.side === "long" ? "BUY" : "SELL") : "BLOCK",
              consensus: fullCons,
              reason: ai.reason,
              agents: [...top.agents, { id: "AI", vote: ai.approve ? (top.side === "long" ? 1 : -1) : 0 }],
            };

            if (pass && Object.keys(state.positions).length < s.maxPositions) {
              await openScalp(top.sym, top.side, top.lastPx, top.atr1, fullCons, ai.reason);
            } else if (!pass) {
              state.dailyBlocked++;
              logMsg(`BLOCK ${top.sym} ${top.side.toUpperCase()} (${fullCons.toFixed(2)}) | ${ai.reason}`);
            }
          }
        }
        state.scansPerSec = Math.round(s.symbols.length / Math.max(1, (Date.now() - cycleStart) / 1000));
      } else {
        state.scansPerSec = openCount; // Only polling open positions — 0 signals wasted!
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
    settings: { mode: s.mode, groqModel: s.groqModel, useAi: s.useAi, tgEnabled: s.tgEnabled, symbols: s.symbols, leverage: s.leverage, maxPositions: s.maxPositions, allocPct: s.allocPct, minConsensus: s.minConsensus, dailySignalTarget: s.dailySignalTarget, dailyMaxLossPct: s.dailyMaxLossPct },
    paused: state.paused, uptimeSec: Math.floor((Date.now() - state.startTime) / 1000),
    scans: state.scans, scansPerSec: state.scansPerSec, wins: state.wins, losses: state.losses, streak: state.streak,
    dailySignals: state.dailySignals, dailyBlocked: state.dailyBlocked,
    realizedPnl: state.realizedPnl, unrealizedPnl: stats.unrealizedPnl, totalEquity: stats.totalEquity,
    availBalance: stats.availBalance, totalPnl: stats.totalPnl, totalPnlPct: stats.totalPnlPct, maxDdPct: state.maxDdPct,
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
  if (urlPath.startsWith("/api/")) {
    if (SERVER_PIN && req.headers["x-astra-pin"] !== SERVER_PIN) return sendJson(res, 401, { ok: false, error: "Invalid PIN" });
    try {
      if (urlPath === "/api/state" && req.method === "GET") return sendJson(res, 200, { ok: true, state: sanitizeState() });
      if (urlPath === "/api/candles" && req.method === "GET") {
        const u = new URL(fullUrl, "http://localhost");
        const instId = u.searchParams.get("instId") || "DOGE-USDT-SWAP", bar = u.searchParams.get("bar") || "1m";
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
        savePersisted(); if (body.test) await sendTelegram("✅ <b>Astra Slot-Aware Meme Desk</b>\nTelegram live!");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/settings") {
        const s = state.settings;
        if (body.leverage) s.leverage = Math.max(1, Math.min(20, Number(body.leverage)));
        if (body.maxPositions) s.maxPositions = Math.max(1, Math.min(4, Number(body.maxPositions)));
        if (body.allocPct) s.allocPct = Math.max(10, Math.min(95, Number(body.allocPct)));
        if (body.minConsensus) s.minConsensus = Math.max(0.5, Math.min(0.95, Number(body.minConsensus)));
        if (body.dailyMaxLossPct) s.dailyMaxLossPct = Math.max(2, Math.min(30, Number(body.dailyMaxLossPct)));
        savePersisted(); return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/trade") {
        const sym = body.symbol, side = body.side, m = state.marketData[sym];
        if (!m) return sendJson(res, 400, { ok: false, error: "Coin data warming up" });
        if (state.positions[sym] && state.positions[sym].side !== side) await closeScalp(sym, m.lastPx, "Manual Flip");
        if (!state.positions[sym]) await openScalp(sym, side, m.lastPx, m.atr1, 1.0, "Manual Trade");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/close") {
        if (body.all) for (const sym of Object.keys(state.positions)) await closeScalp(sym, state.marketData[sym]?.lastPx || state.positions[sym].entryPx, "Close All");
        else if (body.symbol && state.positions[body.symbol]) await closeScalp(body.symbol, state.marketData[body.symbol]?.lastPx || state.positions[body.symbol].entryPx, "Manual Close");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/reset-paper" && state.settings.mode === "paper") {
        state.paperEquity = 1000; state.peakEquity = 1000; state.maxDdPct = 0; state.realizedPnl = 0; state.dailyPnl = 0; state.dailySignals = 0; state.dailyBlocked = 0;
        state.dailyHalted = false; state.wins = 0; state.losses = 0; state.streak = 0; state.positions = {}; state.tradeHistory = []; state.cooldownUntil = {};
        savePersisted(); return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      if (urlPath === "/api/clear-logs") { state.logs = []; return sendJson(res, 200, { ok: true, state: sanitizeState() }); }
      return sendJson(res, 404, { ok: false, error: "Unknown endpoint" });
    } catch (e) { return sendJson(res, 500, { ok: false, error: e.message }); }
  }
  sendJson(res, 200, { ok: true, service: "Astra Slot-Aware Meme Desk", scans: state.scans });
});

loadPersisted();
server.listen(PORT, "0.0.0.0", () => {
  logMsg(`Astra Slot-Aware Meme Desk listening on port ${PORT}`);
  syncServerAndInstruments().then(() => { mainCycle(); setInterval(mainCycle, state.settings.fastPollMs); });
});
