import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.PORT || 3000);
const OKX_BASE = "https://www.okx.com";
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || ".";
const STATE_FILE = path.join(DATA_DIR, "astra_state.json");
const SERVER_PIN = (process.env.ASTRA_PIN || "").trim();
const CONFIG_VERSION = 3;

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
  symbols: ["SOL-USDT-SWAP", "DOGE-USDT-SWAP", "SUI-USDT-SWAP"],
  timeframe: "5m",
  leverage: 5,
  revThreshMult: 4.0,
  atrLength: 14,
  exitMode: "smart_hybrid", // "smart_hybrid" (2-Step TSL + Momentum Exit) | "next_signal" | "trailing_sl"
  emergencySlPct: 10.0,
  initialSlAtr: 4.5,
  maxHardSlPct: 6.0,
  step1TriggerAtr: 3.5,
  step1FloorAtr: 1.5,
  step1TrailAtr: 2.2,
  step2TriggerAtr: 6.5,
  step2FloorAtr: 4.2,
  step2TrailAtr: 1.2,
  breakevenAtr: 3.5,
  trailAtr: 2.2,
  allocPct: 28,
  pollMs: 10000,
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
  paperEquity: 1000,
  liveEquity: 1000,
  liveAvail: 1000,
  peakEquity: 1000,
  maxDdPct: 0,
  posMode: "net_mode",
  timeOffsetMs: 0,
  instruments: {},
  marketData: {},
  positions: {},
  tradeHistory: [],
  lastClosedTs: {},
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
            timeframe: p.settings.timeframe || "5m",
            revThreshMult: p.settings.revThreshMult || 4.0,
            exitMode: "smart_hybrid",
            step1TriggerAtr: DEFAULT_SETTINGS.step1TriggerAtr,
            step1FloorAtr: DEFAULT_SETTINGS.step1FloorAtr,
            step1TrailAtr: DEFAULT_SETTINGS.step1TrailAtr,
            step2TriggerAtr: DEFAULT_SETTINGS.step2TriggerAtr,
            step2FloorAtr: DEFAULT_SETTINGS.step2FloorAtr,
            step2TrailAtr: DEFAULT_SETTINGS.step2TrailAtr,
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
    if (p.positions) state.positions = p.positions;
    if (Array.isArray(p.tradeHistory)) state.tradeHistory = p.tradeHistory;
    if (p.lastClosedTs) state.lastClosedTs = p.lastClosedTs;
    if (typeof p.paused === "boolean") state.paused = p.paused;
    logMsg(`Loaded state (${state.scans} scans, 2-Step TSL active).`);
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
        paperEquity: state.paperEquity,
        peakEquity: state.peakEquity,
        maxDdPct: state.maxDdPct,
        positions: state.positions,
        tradeHistory: state.tradeHistory,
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
  if (state.logs.length > 100) state.logs.pop();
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

  const res = await fetch(`${OKX_BASE}${reqPath}`, {
    method,
    headers,
    body: bodyStr || undefined,
  });
  const data = await res.json();
  if (data.code !== "0") throw new Error(data.data?.[0]?.sMsg || data.msg || `OKX code ${data.code}`);
  return data.data;
}

async function setOkxLeverage(instId) {
  if (state.settings.mode === "paper") return;
  const lever = String(state.settings.leverage);
  if (state.posMode === "long_short_mode") {
    for (const posSide of ["long", "short"]) {
      await okxPrivate("POST", "/api/v5/account/set-leverage", {
        instId, lever, mgnMode: "isolated", posSide,
      });
    }
  } else {
    await okxPrivate("POST", "/api/v5/account/set-leverage", {
      instId, lever, mgnMode: "isolated",
    });
  }
}

async function syncServerAndInstruments() {
  try {
    const tData = await okxPublic("/api/v5/public/time");
    if (tData?.[0]?.ts) state.timeOffsetMs = Number(tData[0].ts) - Date.now();
    const insts = await okxPublic("/api/v5/public/instruments?instType=SWAP");
    for (const i of insts) {
      state.instruments[i.instId] = {
        ctVal: Number(i.ctVal || 1),
        lotSz: Number(i.lotSz || 1),
        minSz: Number(i.minSz || 1),
        tickSz: Number(i.tickSz || 0.0001),
      };
    }
    if (state.settings.mode !== "paper" && state.settings.okxKey) {
      const cfg = await okxPrivate("GET", "/api/v5/account/config");
      if (cfg?.[0]?.posMode) state.posMode = cfg[0].posMode;
      for (const sym of state.settings.symbols) await setOkxLeverage(sym);
      logMsg(`OKX connected (${state.posMode}, ${state.settings.leverage}x isolated).`);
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

// ---------------- AGAIG v3.8.1 (Wilder ATR + ZigZag) ----------------
function computeWilderATR(candles, length = 14) {
  const n = candles.length;
  const tr = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const { h, l } = candles[i];
    if (i === 0) tr[i] = h - l;
    else {
      const pc = candles[i - 1].c;
      tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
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

function computeEMA(vals, span) {
  const k = 2 / (span + 1);
  const out = [vals[0]];
  for (let i = 1; i < vals.length; i++) out.push(vals[i] * k + out[i - 1] * (1 - k));
  return out;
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

function evaluateAGAIG(rawCandles, atrLen = 14, revMult = 4.0) {
  const closed = [...rawCandles]
    .reverse()
    .map((c) => ({
      ts: Number(c[0]), o: Number(c[1]), h: Number(c[2]),
      l: Number(c[3]), c: Number(c[4]), v: Number(c[5]), closed: c[8] === "1",
    }))
    .filter((c) => c.closed);

  if (closed.length < atrLen + 30) throw new Error("Insufficient closed candles");
  const atrs = computeWilderATR(closed, atrLen);
  const closes = closed.map((c) => c.c);
  const vols = closed.map((c) => c.v);
  const ema21 = computeEMA(closes, 21);
  const ema55 = computeEMA(closes, 55);
  const rsi = computeRSI(closes, 14);

  let zzDir = 1;
  let zzExt = closed[0].h;
  let lastSwBull = false, lastSwBear = false;

  for (let i = 0; i < closed.length; i++) {
    const a = atrs[i];
    if (Number.isNaN(a)) {
      if (closed[i].h > zzExt) zzExt = closed[i].h;
      continue;
    }
    const thresh = revMult * a;
    let swBull = false, swBear = false;
    if (zzDir > 0) {
      if (closed[i].h > zzExt) zzExt = closed[i].h;
      else if (zzExt - closed[i].l >= thresh) {
        swBear = true; zzDir = -1; zzExt = closed[i].l;
      }
    } else {
      if (closed[i].l < zzExt) zzExt = closed[i].l;
      else if (closed[i].h - zzExt >= thresh) {
        swBull = true; zzDir = 1; zzExt = closed[i].h;
      }
    }
    if (i === closed.length - 1) {
      lastSwBull = swBull; lastSwBear = swBear;
    }
  }

  const last = closed[closed.length - 1];
  const atr = atrs[closed.length - 1];
  const avgVol = vols.slice(-21, -1).reduce((a, b) => a + b, 0) / 20 || 1;
  const moveFromExt = zzDir > 0 ? Math.max(0, zzExt - last.l) : Math.max(0, last.h - zzExt);
  const flipAtrDist = atr > 0 ? moveFromExt / atr : 0;
  const safe = (v, d = 0) => (Number.isFinite(v) ? v : d);

  return {
    candleTs: last.ts,
    open: safe(last.o),
    close: safe(last.c),
    atr: safe(atr),
    atrPct: safe((atr / last.c) * 100),
    rsi: safe(rsi, 50),
    ema21: safe(ema21[ema21.length - 1], last.c),
    ema55: safe(ema55[ema55.length - 1], last.c),
    volRatio: safe(last.v / avgVol, 1),
    zzDir,
    zzExt: safe(zzExt, last.c),
    zzSwBull: lastSwBull,
    zzSwBear: lastSwBear,
    flipAtrDist: safe(flipAtrDist),
    flipPct: safe(Math.min(100, (flipAtrDist / revMult) * 100)),
  };
}

// ---------------- GROQ AI (Reasoning-Model Safe JSON) ----------------
async function askGroqAI(symbol, sideHint, sig) {
  const s = state.settings;
  if (!s.useAi) return { approve: true, confidence: 100, reason: `AI off; pure AGAIG ${s.revThreshMult}x ATR.` };
  if (!s.groqKey) return { approve: true, confidence: 65, reason: "No Groq key; AGAIG rule active." };

  const modelName = (s.groqModel || "openai/gpt-oss-20b").trim();
  const prompt = `Evaluate ${symbol} (${s.timeframe}, ${s.leverage}x isolated) ${sideHint} outlook.
AGAIG ${s.revThreshMult}x ATR ZigZag: dir=${sig.zzDir > 0 ? "UP-LEG" : "DOWN-LEG"}, flipProgress=${sig.flipAtrDist.toFixed(2)}/${s.revThreshMult} ATR.
Close=${sig.close}, ATR=${sig.atrPct.toFixed(2)}%, RSI=${sig.rsi.toFixed(1)}, EMA21=${sig.ema21.toFixed(4)}, EMA55=${sig.ema55.toFixed(4)}, Vol=${sig.volRatio.toFixed(2)}x.
Reply strictly in JSON: {"approve":true,"confidence":75,"reason":"max 14 words"}`;

  const reqBody = {
    model: modelName,
    messages: [
      { role: "system", content: "Output only a valid JSON object with keys approve, confidence, reason." },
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
    if (!txt) throw new Error("Empty model response content");
    txt = txt.replace(/^```json/i, "").replace(/^```/, "").replace(/```$/, "").trim();
    const parsed = JSON.parse(txt);
    return {
      approve: Boolean(parsed.approve) && Number(parsed.confidence) >= 55,
      confidence: Number(parsed.confidence || 50),
      reason: String(parsed.reason || "OK"),
    };
  } catch (e) {
    logMsg(`Groq fallback (allow): ${e.message}`, "WARN");
    return { approve: true, confidence: 60, reason: `Groq fallback: ${e.message}` };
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

function calcInitialSL(side, fillPx, atr) {
  const s = state.settings;
  if (s.exitMode === "next_signal") {
    if (!s.emergencySlPct || s.emergencySlPct <= 0) return 0;
    const dist = fillPx * (s.emergencySlPct / 100);
    return side === "long" ? fillPx - dist : fillPx + dist;
  }
  const dist = Math.min(s.initialSlAtr * atr, fillPx * (s.maxHardSlPct / 100));
  return side === "long" ? fillPx - dist : fillPx + dist;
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

async function openPosition(instId, side, price, atr, reasonTag) {
  const s = state.settings;
  if (Object.keys(state.positions).length >= 3 && !state.positions[instId]) {
    logMsg(`Max 3 concurrent positions reached; skipped ${instId}.`);
    return;
  }
  const inst = state.instruments[instId] || { ctVal: 1, lotSz: 1, minSz: 1, tickSz: 0.0001 };
  const eq = s.mode === "paper" ? state.paperEquity : state.liveEquity;
  const margin = eq * (s.allocPct / 100);
  const notional = margin * s.leverage;
  let sz = roundStep(notional / (price * inst.ctVal), inst.lotSz);
  if (sz < inst.minSz) sz = inst.minSz;
  const szStr = String(sz);

  let fillPx = price;
  if (s.mode !== "paper") {
    const orderBody = {
      instId, tdMode: "isolated", side: side === "long" ? "buy" : "sell", ordType: "market", sz: szStr,
    };
    if (state.posMode === "long_short_mode") orderBody.posSide = side;
    const res = await okxPrivate("POST", "/api/v5/trade/order", orderBody);
    const ordId = res?.[0]?.ordId;
    if (ordId) {
      const det = await okxPrivate("GET", `/api/v5/trade/order?instId=${instId}&ordId=${ordId}`);
      if (det?.[0]?.avgPx && Number(det[0].avgPx) > 0) fillPx = Number(det[0].avgPx);
    }
  } else {
    state.paperEquity -= sz * inst.ctVal * fillPx * 0.0005;
  }

  const initSl = calcInitialSL(side, fillPx, atr);

  state.positions[instId] = {
    instId, side, sz, szStr, ctVal: inst.ctVal,
    marginUsed: (sz * inst.ctVal * fillPx) / s.leverage,
    entryPx: fillPx, atr, highPx: fillPx, lowPx: fillPx,
    slPx: initSl, beLocked: false, stepLevel: 0, openedAt: Date.now(),
  };

  if (initSl > 0) await syncExchangeStopLoss(instId, side, szStr, initSl);
  savePersisted();

  const slDesc = initSl > 0
    ? `${initSl.toFixed(4)} (-${((Math.abs(fillPx - initSl) / fillPx) * 100).toFixed(1)}%)`
    : "NONE";
  logMsg(`OPEN ${side.toUpperCase()} ${instId} sz=${szStr} @ ${fillPx.toFixed(4)} | SL=${slDesc}`);
  await sendTelegram(
    `🟢 <b>OPEN ${side.toUpperCase()}</b> • <code>${instId}</code> (${s.timeframe})\n` +
      `Mode: <b>${s.mode.toUpperCase()} (${s.leverage}x Isolated)</b>\n` +
      `Entry: <code>${fillPx.toFixed(4)}</code> | Size: <code>${szStr}</code>\n` +
      `SL: <code>${slDesc}</code>\nTrigger: ${reasonTag}`
  );
}

async function closePosition(instId, exitPx, reason) {
  const pos = state.positions[instId];
  if (!pos) return;
  const s = state.settings;

  if (s.mode !== "paper") {
    const closeBody = {
      instId, tdMode: "isolated", side: pos.side === "long" ? "sell" : "buy", ordType: "market", sz: pos.szStr,
    };
    if (state.posMode === "long_short_mode") closeBody.posSide = pos.side;
    else closeBody.reduceOnly = true;
    await okxPrivate("POST", "/api/v5/trade/order", closeBody);
    await cancelExchangeAlgos(instId);
  }

  const dir = pos.side === "long" ? 1 : -1;
  const grossPnl = dir * (exitPx - pos.entryPx) * pos.sz * pos.ctVal;
  const exitFee = s.mode === "paper" ? pos.sz * pos.ctVal * exitPx * 0.0005 : 0;
  const pnl = grossPnl - exitFee;
  const roePct = pos.marginUsed > 0 ? (pnl / pos.marginUsed) * 100 : 0;

  if (s.mode === "paper") state.paperEquity += pnl;
  state.realizedPnl += pnl;
  if (pnl >= 0) state.wins++; else state.losses++;

  state.tradeHistory.unshift({
    id: `${Date.now()}-${instId}`,
    instId,
    side: pos.side,
    szStr: pos.szStr,
    entryPx: pos.entryPx,
    exitPx,
    pnl,
    roePct,
    reason,
    openedAt: pos.openedAt || Date.now(),
    closedAt: Date.now(),
  });
  if (state.tradeHistory.length > 50) state.tradeHistory.length = 50;

  delete state.positions[instId];
  getLivePortfolioStats();
  savePersisted();

  logMsg(`CLOSE ${pos.side.toUpperCase()} ${instId} @ ${exitPx.toFixed(4)} | PnL=$${pnl.toFixed(2)} (${roePct.toFixed(1)}%) | ${reason}`);
  await sendTelegram(
    `${pnl >= 0 ? "✅" : "🛑"} <b>CLOSE ${pos.side.toUpperCase()}</b> • <code>${instId}</code>\n` +
      `Reason: <b>${reason}</b>\nEntry: <code>${pos.entryPx.toFixed(4)}</code> → Exit: <code>${exitPx.toFixed(4)}</code>\n` +
      `PnL: <b>${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)} (${roePct >= 0 ? "+" : ""}${roePct.toFixed(1)}% ROE)</b>`
  );
}

// ---------------- 2-STEP TRAILING STOP LOSS ----------------
async function managePositionStops(instId, markPx, atr) {
  const pos = state.positions[instId];
  if (!pos) return false;
  const s = state.settings;
  const useAtr = atr > 0 ? atr : pos.atr;
  const prevStep = pos.stepLevel || 0;

  if (s.mode === "paper" && pos.slPx > 0) {
    const hit = pos.side === "long" ? markPx <= pos.slPx : markPx >= pos.slPx;
    if (hit) {
      const reason =
        s.exitMode === "next_signal"
          ? "Emergency Crash Guard SL"
          : prevStep === 2
          ? "Step 2 Trailing Stop Hit"
          : prevStep === 1
          ? "Step 1 Profit Trail Hit"
          : "Hard Stop Loss Hit";
      await closePosition(instId, pos.slPx, reason);
      return true;
    }
  }

  if (s.exitMode === "next_signal") return false;

  let slUpdated = false;
  let steppedTo = 0;

  if (s.exitMode === "smart_hybrid") {
    const s1Trig = s.step1TriggerAtr ?? 3.5;
    const s1Floor = s.step1FloorAtr ?? 1.5;
    const s1Trail = s.step1TrailAtr ?? 2.2;
    const s2Trig = s.step2TriggerAtr ?? 6.5;
    const s2Floor = s.step2FloorAtr ?? 4.2;
    const s2Trail = s.step2TrailAtr ?? 1.2;

    if (pos.side === "long") {
      if (markPx > pos.highPx) pos.highPx = markPx;
      const peakGainAtr = useAtr > 0 ? (pos.highPx - pos.entryPx) / useAtr : 0;

      if (peakGainAtr >= s2Trig) {
        if ((pos.stepLevel || 0) < 2) { pos.stepLevel = 2; pos.beLocked = true; steppedTo = 2; }
        const cand = Math.max(pos.entryPx + s2Floor * useAtr, pos.highPx - s2Trail * useAtr);
        if (cand > pos.slPx) { pos.slPx = cand; slUpdated = true; }
      } else if (peakGainAtr >= s1Trig) {
        if ((pos.stepLevel || 0) < 1) { pos.stepLevel = 1; pos.beLocked = true; steppedTo = 1; }
        const cand = Math.max(pos.entryPx + s1Floor * useAtr, pos.highPx - s1Trail * useAtr);
        if (cand > pos.slPx) { pos.slPx = cand; slUpdated = true; }
      }
    } else {
      if (markPx < pos.lowPx) pos.lowPx = markPx;
      const peakGainAtr = useAtr > 0 ? (pos.entryPx - pos.lowPx) / useAtr : 0;

      if (peakGainAtr >= s2Trig) {
        if ((pos.stepLevel || 0) < 2) { pos.stepLevel = 2; pos.beLocked = true; steppedTo = 2; }
        const cand = Math.min(pos.entryPx - s2Floor * useAtr, pos.lowPx + s2Trail * useAtr);
        if (cand < pos.slPx) { pos.slPx = cand; slUpdated = true; }
      } else if (peakGainAtr >= s1Trig) {
        if ((pos.stepLevel || 0) < 1) { pos.stepLevel = 1; pos.beLocked = true; steppedTo = 1; }
        const cand = Math.min(pos.entryPx - s1Floor * useAtr, pos.lowPx + s1Trail * useAtr);
        if (cand < pos.slPx) { pos.slPx = cand; slUpdated = true; }
      }
    }
  } else {
    // Classic single-step ATR Trailing SL
    if (pos.side === "long") {
      if (markPx > pos.highPx) pos.highPx = markPx;
      if (!pos.beLocked && pos.highPx >= pos.entryPx + s.breakevenAtr * useAtr) {
        const bePx = pos.entryPx * 1.002;
        if (bePx > pos.slPx) { pos.slPx = bePx; pos.beLocked = true; slUpdated = true; steppedTo = 1; }
      }
      const trailPx = pos.highPx - s.trailAtr * useAtr;
      if (trailPx > pos.slPx) { pos.slPx = trailPx; slUpdated = true; }
    } else {
      if (markPx < pos.lowPx) pos.lowPx = markPx;
      if (!pos.beLocked && pos.lowPx <= pos.entryPx - s.breakevenAtr * useAtr) {
        const bePx = pos.entryPx * 0.998;
        if (bePx < pos.slPx) { pos.slPx = bePx; pos.beLocked = true; slUpdated = true; steppedTo = 1; }
      }
      const trailPx = pos.lowPx + s.trailAtr * useAtr;
      if (trailPx < pos.slPx) { pos.slPx = trailPx; slUpdated = true; }
    }
  }

  if (slUpdated) {
    await syncExchangeStopLoss(instId, pos.side, pos.szStr, pos.slPx);
    savePersisted();
    const tag = steppedTo === 2 ? "[STEP 2 BIG TRAIL]" : steppedTo === 1 ? "[STEP 1 PROFIT LOCK]" : "";
    logMsg(`2-Step SL ${instId} (${pos.side}) → ${pos.slPx.toFixed(4)} ${tag}`);
    if (steppedTo === 1) {
      await sendTelegram(`🔒 <b>Step 1 Profit Lock</b> on <code>${instId}</code> • SL → <code>${pos.slPx.toFixed(4)}</code>`);
    } else if (steppedTo === 2) {
      await sendTelegram(`🚀 <b>Step 2 Big-Profit Trail</b> on <code>${instId}</code> • SL → <code>${pos.slPx.toFixed(4)}</code>`);
    }
  }
  return false;
}

let scanning = false;
async function scanCycle() {
  if (state.paused || scanning) return;
  scanning = true;
  const s = state.settings;
  state.scans++;

  try {
    if (s.mode !== "paper" && s.okxKey) {
      const bal = await okxPrivate("GET", "/api/v5/account/balance?ccy=USDT");
      const det = bal?.[0]?.details?.find((d) => d.ccy === "USDT") || {};
      state.liveEquity = Number(det.eq || bal?.[0]?.totalEq || state.liveEquity);
      state.liveAvail = Number(det.availEq || det.cashBal || state.liveEquity);

      const okxPos = await okxPrivate("GET", "/api/v5/account/positions?instType=SWAP");
      const liveIds = new Set();
      for (const p of okxPos) {
        const szNum = Math.abs(Number(p.pos || 0));
        if (szNum <= 0) continue;
        liveIds.add(p.instId);
        if (!state.positions[p.instId]) {
          const entry = Number(p.avgPx || 0);
          const side = p.posSide === "short" || (p.posSide === "net" && Number(p.pos) < 0) ? "short" : "long";
          const inst = state.instruments[p.instId] || { ctVal: 1 };
          const atrEst = state.marketData[p.instId]?.atr || entry * 0.005;
          const slPx = calcInitialSL(side, entry, atrEst);
          state.positions[p.instId] = {
            instId: p.instId, side, sz: szNum, szStr: String(szNum), ctVal: inst.ctVal,
            marginUsed: (szNum * inst.ctVal * entry) / s.leverage,
            entryPx: entry, atr: atrEst, highPx: entry, lowPx: entry,
            slPx, beLocked: false, stepLevel: 0, openedAt: Date.now(),
          };
          if (slPx > 0) await syncExchangeStopLoss(p.instId, side, String(szNum), slPx);
        }
      }
      for (const trackedId of Object.keys(state.positions)) {
        if (!liveIds.has(trackedId)) {
          const p = state.positions[trackedId];
          const estExit = state.marketData[trackedId]?.lastPx || p.slPx || p.entryPx;
          const dir = p.side === "long" ? 1 : -1;
          const pnl = dir * (estExit - p.entryPx) * p.sz * p.ctVal;
          const roePct = p.marginUsed > 0 ? (pnl / p.marginUsed) * 100 : 0;
          if (pnl >= 0) state.wins++; else state.losses++;
          state.realizedPnl += pnl;
          state.tradeHistory.unshift({
            id: `${Date.now()}-${trackedId}`,
            instId: trackedId,
            side: p.side,
            szStr: p.szStr,
            entryPx: p.entryPx,
            exitPx: estExit,
            pnl,
            roePct,
            reason: "Closed on OKX (Exchange SL)",
            openedAt: p.openedAt || Date.now(),
            closedAt: Date.now(),
          });
          if (state.tradeHistory.length > 50) state.tradeHistory.length = 50;
          logMsg(`${trackedId} closed on OKX (Exchange SL).`);
          delete state.positions[trackedId];
        }
      }
    }

    for (const sym of s.symbols) {
      try {
        const [candles, tickers] = await Promise.all([
          okxPublic(`/api/v5/market/candles?instId=${sym}&bar=${s.timeframe}&limit=300`),
          okxPublic(`/api/v5/market/ticker?instId=${sym}`),
        ]);
        const tick = tickers[0];
        const lastPx = Number(tick.last);
        const ask = Number(tick.askPx || lastPx);
        const bid = Number(tick.bidPx || lastPx);
        const spreadBps = lastPx > 0 ? ((ask - bid) / lastPx) * 10000 : 0;

        const sig = evaluateAGAIG(candles, s.atrLength, s.revThreshMult);
        state.marketData[sym] = { ...sig, lastPx, spreadBps };

        if (state.positions[sym]) {
          const closedByStop = await managePositionStops(sym, lastPx, sig.atr);
          if (closedByStop) continue;
        }

        const prevTs = state.lastClosedTs[sym] || 0;
        if (sig.candleTs <= prevTs) continue;
        state.lastClosedTs[sym] = sig.candleTs;

        // Dynamic Momentum-Exhaustion Profit Exit on closed 5m bar (for moves that don't hit Step 2)
        if (state.positions[sym] && s.exitMode === "smart_hybrid" && sig.atr > 0) {
          const pos = state.positions[sym];
          const curGainAtr = pos.side === "long"
            ? (sig.close - pos.entryPx) / sig.atr
            : (pos.entryPx - sig.close) / sig.atr;
          const longExhaust = pos.side === "long" && curGainAtr >= 2.5 && sig.rsi >= 74 && sig.close < sig.open;
          const shortExhaust = pos.side === "short" && curGainAtr >= 2.5 && sig.rsi <= 26 && sig.close > sig.open;
          if (longExhaust || shortExhaust) {
            await closePosition(sym, lastPx, "RSI Exhaustion Profit Lock");
            continue;
          }
        }

        if (!sig.zzSwBull && !sig.zzSwBear) continue;
        const targetSide = sig.zzSwBull ? "long" : "short";
        logMsg(`SIGNAL (${s.timeframe}): ${sym} AGAIG ${s.revThreshMult}x ATR ${targetSide.toUpperCase()} @ ${lastPx.toFixed(4)}`);

        if (state.positions[sym]) {
          if (state.positions[sym].side === targetSide) continue;
          await closePosition(sym, lastPx, `AGAIG ${s.revThreshMult}x ATR Flip`);
        }

        const ai = await askGroqAI(sym, targetSide, sig);
        logMsg(`Groq AI [${sym} ${targetSide}]: approve=${ai.approve} (${ai.confidence}%) — ${ai.reason}`);
        if (!ai.approve) continue;

        await openPosition(sym, targetSide, lastPx, sig.atr, `AGAIG ${s.revThreshMult}x ATR (${s.timeframe})`);
      } catch (symErr) {
        logMsg(`${sym} error: ${symErr.message}`, "ERR");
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
      hasOkxKey: Boolean(s.okxKey && s.okxSecret && s.okxPass),
      hasGroqKey: Boolean(s.groqKey),
      groqModel: s.groqModel,
      useAi: s.useAi,
      tgEnabled: s.tgEnabled,
      hasTg: Boolean(s.tgToken && s.tgChatId),
      symbols: s.symbols,
      timeframe: s.timeframe,
      leverage: s.leverage,
      revThreshMult: s.revThreshMult,
      atrLength: s.atrLength,
      exitMode: s.exitMode,
      emergencySlPct: s.emergencySlPct,
      initialSlAtr: s.initialSlAtr,
      maxHardSlPct: s.maxHardSlPct,
      breakevenAtr: s.breakevenAtr,
      trailAtr: s.trailAtr,
      allocPct: s.allocPct,
      pollMs: s.pollMs,
    },
    paused: state.paused,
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
    posMode: state.posMode,
    marketData: state.marketData,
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
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
    });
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
      if (urlPath === "/api/state" && req.method === "GET") {
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }
      const body = req.method === "POST" ? await readJsonBody(req) : {};

      if (urlPath === "/api/pause") {
        state.paused = Boolean(body.paused);
        savePersisted();
        logMsg(state.paused ? "Bot PAUSED from mobile." : "Bot RESUMED from mobile.");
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
        if (body.test) await sendTelegram("✅ <b>OKX Astra AGAIG v3.8.1</b>\n2-Step Trailing SL active!");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }

      if (urlPath === "/api/settings") {
        const s = state.settings;
        if (Array.isArray(body.symbols) && body.symbols.length) s.symbols = body.symbols.slice(0, 3);
        if (body.timeframe) s.timeframe = body.timeframe;
        if (body.leverage) s.leverage = Math.max(1, Math.min(20, Number(body.leverage)));
        if (body.revThreshMult) s.revThreshMult = Number(body.revThreshMult);
        if (body.atrLength) s.atrLength = Number(body.atrLength);
        if (body.exitMode) s.exitMode = body.exitMode;
        if (typeof body.emergencySlPct === "number") s.emergencySlPct = Math.max(0, Math.min(18, body.emergencySlPct));
        if (body.initialSlAtr) s.initialSlAtr = Number(body.initialSlAtr);
        if (body.maxHardSlPct) s.maxHardSlPct = Number(body.maxHardSlPct);
        if (body.breakevenAtr) s.breakevenAtr = Number(body.breakevenAtr);
        if (body.trailAtr) s.trailAtr = Number(body.trailAtr);
        if (body.allocPct) s.allocPct = Math.max(5, Math.min(32, Number(body.allocPct)));
        savePersisted();
        await syncServerAndInstruments();
        await scanCycle();
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }

      if (urlPath === "/api/reset-paper" && state.settings.mode === "paper") {
        state.paperEquity = 1000;
        state.peakEquity = 1000;
        state.maxDdPct = 0;
        state.realizedPnl = 0;
        state.wins = 0;
        state.losses = 0;
        state.positions = {};
        state.tradeHistory = [];
        savePersisted();
        logMsg("Paper wallet & trade history reset to $1000.00.");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }

      if (urlPath === "/api/scan") {
        const sym = body.symbol || state.settings.symbols[0];
        const m = state.marketData[sym];
        if (!m) return sendJson(res, 400, { ok: false, error: "Market data warming up" });
        const ai = await askGroqAI(sym, m.zzDir > 0 ? "UP-LEG" : "DOWN-LEG", m);
        return sendJson(res, 200, { ok: true, ai });
      }

      if (urlPath === "/api/trade") {
        const sym = body.symbol;
        const side = body.side;
        const m = state.marketData[sym];
        if (!m) return sendJson(res, 400, { ok: false, error: "No price data yet" });
        if (state.positions[sym]?.side && state.positions[sym].side !== side) {
          await closePosition(sym, m.lastPx, "Manual Flip");
        }
        if (!state.positions[sym]) await openPosition(sym, side, m.lastPx, m.atr, "Manual 5x Trade");
        return sendJson(res, 200, { ok: true, state: sanitizeState() });
      }

      if (urlPath === "/api/close") {
        if (body.all) {
          for (const sym of Object.keys(state.positions)) {
            const px = state.marketData[sym]?.lastPx || state.positions[sym].entryPx;
            await closePosition(sym, px, "Close All");
          }
        } else if (body.symbol && state.positions[body.symbol]) {
          const px = state.marketData[body.symbol]?.lastPx || state.positions[body.symbol].entryPx;
          await closePosition(body.symbol, px, "Manual Close");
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
    const mime = ext === ".js" ? "application/javascript" : ext === ".css" ? "text/css" : "text/html";
    res.writeHead(200, { "Content-Type": mime });
    return fs.createReadStream(target).pipe(res);
  }
  sendJson(res, 200, { ok: true, service: "OKX Astra AGAIG 5m 2-Step TSL Engine", scans: state.scans });
});

loadPersisted();

server.listen(PORT, "0.0.0.0", () => {
  logMsg(`Railway 24/7 Server listening on port ${PORT}`);
  syncServerAndInstruments().then(() => {
    scanCycle();
    setInterval(scanCycle, state.settings.pollMs);
  });
});
