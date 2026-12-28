import React, { useEffect, useRef, useState } from "react";

const OKX_BASE = "https://www.okx.com";
const STORAGE_KEY = "astra_agaig_tsx_v381";

type TradeMode = "paper" | "demo" | "live";
type Side = "long" | "short";

interface BotSettings {
  mode: TradeMode;
  okxKey: string;
  okxSecret: string;
  okxPass: string;
  groqKey: string;
  groqModel: string;
  useAi: boolean;
  tgEnabled: boolean;
  tgToken: string;
  tgChatId: string;
  symbols: string[];
  timeframe: string;
  leverage: number;
  revThreshMult: number;
  atrLength: number;
  initialSlAtr: number;
  maxHardSlPct: number;
  breakevenAtr: number;
  trailAtr: number;
  allocPct: number;
  pollMs: number;
}

interface InstrumentMeta {
  ctVal: number;
  lotSz: number;
  minSz: number;
  tickSz: number;
}

interface AGAIGSignal {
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
  zzSwBull: boolean;
  zzSwBear: boolean;
  flipAtrDist: number;
  flipPct: number;
}

interface MarketSnapshot extends AGAIGSignal {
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
  atr: number;
  highPx: number;
  lowPx: number;
  slPx: number;
  beLocked: boolean;
  openedAt: number;
}

interface SwarmNode {
  id: string;
  val: string;
  state: number;
  x: number;
  y: number;
}

interface EngineState {
  settings: BotSettings;
  paused: boolean;
  startTime: number;
  scans: number;
  wins: number;
  losses: number;
  realizedPnl: number;
  paperEquity: number;
  liveEquity: number;
  liveAvail: number;
  peakEquity: number;
  maxDdPct: number;
  selectedSymbol: string;
  posMode: string;
  timeOffsetMs: number;
  instruments: Record<string, InstrumentMeta>;
  marketData: Record<string, MarketSnapshot>;
  positions: Record<string, PositionTrack>;
  lastClosedTs: Record<string, number>;
  logs: string[];
  swarmNodes: SwarmNode[];
}

const DEFAULT_SETTINGS: BotSettings = {
  mode: "paper",
  okxKey: "",
  okxSecret: "",
  okxPass: "",
  groqKey: "",
  groqModel: "openai/gpt-oss-20b",
  useAi: true,
  tgEnabled: false,
  tgToken: "",
  tgChatId: "",
  symbols: ["SOL-USDT-SWAP", "DOGE-USDT-SWAP", "SUI-USDT-SWAP"],
  timeframe: "15m",
  leverage: 5,
  revThreshMult: 7.0,
  atrLength: 14,
  initialSlAtr: 3.0,
  maxHardSlPct: 6.0,
  breakevenAtr: 2.0,
  trailAtr: 3.5,
  allocPct: 28,
  pollMs: 12000,
};

// ---------------- PURE-JS SHA-256 & HMAC-SHA256 ----------------
const SHA256_K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
]);

function sha256Bytes(bytes: Uint8Array): Uint8Array {
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));
  const l = bytes.length;
  const bitLen = l * 8;
  const padLen = ((l + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[l] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 4, bitLen >>> 0, false);
  dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let i = 0; i < padLen; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = dv.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(7, w[j - 15]) ^ rotr(18, w[j - 15]) ^ (w[j - 15] >>> 3);
      const s1 = rotr(17, w[j - 2]) ^ rotr(19, w[j - 2]) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[j] + w[j]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((val, idx) => odv.setUint32(idx * 4, val, false));
  return out;
}

function hmacSha256Base64(secretStr: string, msgStr: string): string {
  const enc = new TextEncoder();
  let key: Uint8Array = enc.encode(secretStr);
  if (key.length > 64) key = sha256Bytes(key);
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    const k = i < key.length ? key[i] : 0;
    ipad[i] = k ^ 0x36;
    opad[i] = k ^ 0x5c;
  }
  const msg = enc.encode(msgStr);
  const inner = new Uint8Array(64 + msg.length);
  inner.set(ipad);
  inner.set(msg, 64);
  const innerHash = sha256Bytes(inner);
  const outer = new Uint8Array(64 + 32);
  outer.set(opad);
  outer.set(innerHash, 64);
  const finalHash: Uint8Array = sha256Bytes(outer);
  let bin = "";
  for (let i = 0; i < finalHash.length; i++) bin += String.fromCharCode(finalHash[i]);
  return btoa(bin);
}

// ---------------- AGAIG v3.8.1 MATH (Wilder ATR + 7x ZigZag) ----------------
function computeWilderATR(candles: Array<{ h: number; l: number; c: number }>, length = 14): number[] {
  const n = candles.length;
  const tr = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const { h, l } = candles[i];
    if (i === 0) tr[i] = h - l;
    else {
      const pc = candles[i - 1].c;
      tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
  }
  const atr = new Array<number>(n).fill(NaN);
  if (n < length) return atr;
  let sum = 0;
  for (let i = 0; i < length; i++) sum += tr[i];
  atr[length - 1] = sum / length;
  const alpha = 1 / length;
  for (let i = length; i < n; i++) atr[i] = atr[i - 1] * (1 - alpha) + tr[i] * alpha;
  return atr;
}

function computeEMA(vals: number[], span: number): number[] {
  const k = 2 / (span + 1);
  const out = [vals[0]];
  for (let i = 1; i < vals.length; i++) out.push(vals[i] * k + out[i - 1] * (1 - k));
  return out;
}

function computeRSI(closes: number[], len = 14): number {
  if (closes.length <= len) return 50;
  let gains = 0, losses = 0;
  for (let i = 1; i <= len; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses -= d;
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

function evaluateAGAIG(rawCandles: string[][], atrLen = 14, revMult = 7.0): AGAIGSignal {
  const closed = [...rawCandles]
    .reverse()
    .map((c) => ({
      ts: Number(c[0]),
      o: Number(c[1]),
      h: Number(c[2]),
      l: Number(c[3]),
      c: Number(c[4]),
      v: Number(c[5]),
      closed: c[8] === "1",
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
  let lastSwBull = false;
  let lastSwBear = false;

  for (let i = 0; i < closed.length; i++) {
    const a = atrs[i];
    if (Number.isNaN(a)) {
      if (closed[i].h > zzExt) zzExt = closed[i].h;
      continue;
    }
    const thresh = revMult * a;
    let swBull = false;
    let swBear = false;
    if (zzDir > 0) {
      if (closed[i].h > zzExt) zzExt = closed[i].h;
      else if (zzExt - closed[i].l >= thresh) {
        swBear = true;
        zzDir = -1;
        zzExt = closed[i].l;
      }
    } else {
      if (closed[i].l < zzExt) zzExt = closed[i].l;
      else if (closed[i].h - zzExt >= thresh) {
        swBull = true;
        zzDir = 1;
        zzExt = closed[i].h;
      }
    }
    if (i === closed.length - 1) {
      lastSwBull = swBull;
      lastSwBear = swBear;
    }
  }

  const last = closed[closed.length - 1];
  const atr = atrs[closed.length - 1];
  const avgVol = vols.slice(-21, -1).reduce((a, b) => a + b, 0) / 20 || 1;
  const moveFromExt = zzDir > 0 ? Math.max(0, zzExt - last.l) : Math.max(0, last.h - zzExt);
  const flipAtrDist = atr > 0 ? moveFromExt / atr : 0;

  return {
    candleTs: last.ts,
    close: last.c,
    atr,
    atrPct: (atr / last.c) * 100,
    rsi,
    ema21: ema21[ema21.length - 1],
    ema55: ema55[ema55.length - 1],
    volRatio: last.v / avgVol,
    zzDir,
    zzExt,
    zzSwBull: lastSwBull,
    zzSwBear: lastSwBear,
    flipAtrDist,
    flipPct: Math.min(100, (flipAtrDist / revMult) * 100),
  };
}

function roundStep(val: number, step: number): number {
  if (!step || step <= 0) return val;
  const decimals = (String(step).split(".")[1] || "").length;
  return Number((Math.floor(val / step) * step).toFixed(decimals));
}

function formatTick(val: number, tickSz: number): string {
  const decimals = (String(tickSz).split(".")[1] || "").length;
  return Number(val).toFixed(decimals);
}

// ---------------- COMPONENT ----------------
export default function App() {
  const engineRef = useRef<EngineState>(loadInitialEngine());
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [, setUiTick] = useState(0);
  const [runSec, setRunSec] = useState(0);
  const [nodeInspect, setNodeInspect] = useState("TAP NODE TO INSPECT • 7x ATR + 5x TSL");
  const [aiAdvice, setAiAdvice] = useState("Tap SCAN to run Groq AI check on selected coin.");
  const [openModal, setOpenModal] = useState<null | "keys" | "tg" | "settings">(null);

  // Modal Form States
  const [fKeys, setFKeys] = useState(engineRef.current.settings);
  const [fSymbolsText, setFSymbolsText] = useState(engineRef.current.settings.symbols.join(","));

  const forceRender = () => setUiTick((t) => t + 1);

  function loadInitialEngine(): EngineState {
    const base: EngineState = {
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
      selectedSymbol: "SOL-USDT-SWAP",
      posMode: "net_mode",
      timeOffsetMs: 0,
      instruments: {},
      marketData: {},
      positions: {},
      lastClosedTs: {},
      logs: [],
      swarmNodes: [],
    };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p.settings) base.settings = { ...DEFAULT_SETTINGS, ...p.settings };
        if (typeof p.wins === "number") base.wins = p.wins;
        if (typeof p.losses === "number") base.losses = p.losses;
        if (typeof p.realizedPnl === "number") base.realizedPnl = p.realizedPnl;
        if (typeof p.paperEquity === "number") base.paperEquity = p.paperEquity;
        if (typeof p.peakEquity === "number") base.peakEquity = p.peakEquity;
        if (typeof p.maxDdPct === "number") base.maxDdPct = p.maxDdPct;
        if (p.positions) base.positions = p.positions;
        if (p.lastClosedTs) base.lastClosedTs = p.lastClosedTs;
        base.selectedSymbol = base.settings.symbols[0] || "SOL-USDT-SWAP";
      }
    } catch {
      // ignore storage error
    }
    return base;
  }

  function saveState() {
    const eng = engineRef.current;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          settings: eng.settings,
          wins: eng.wins,
          losses: eng.losses,
          realizedPnl: eng.realizedPnl,
          paperEquity: eng.paperEquity,
          peakEquity: eng.peakEquity,
          maxDdPct: eng.maxDdPct,
          positions: eng.positions,
          lastClosedTs: eng.lastClosedTs,
        })
      );
    } catch {
      // ignore
    }
  }

  function logMsg(msg: string, level = "INFO") {
    const eng = engineRef.current;
    const t = new Date().toLocaleTimeString();
    eng.logs.unshift(`[${t}] [${level}] ${msg}`);
    if (eng.logs.length > 80) eng.logs.pop();
    forceRender();
  }

  async function sendTelegram(text: string) {
    const s = engineRef.current.settings;
    if (!s.tgEnabled || !s.tgToken || !s.tgChatId) return;
    try {
      await fetch(`https://api.telegram.org/bot${s.tgToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: s.tgChatId, text, parse_mode: "HTML" }),
      });
    } catch (e: any) {
      logMsg(`Telegram failed: ${e.message}`, "WARN");
    }
  }

  async function okxPublic(path: string) {
    const res = await fetch(`${OKX_BASE}${path}`);
    const data = await res.json();
    if (data.code !== "0") throw new Error(data.msg || `OKX error ${data.code}`);
    return data.data;
  }

  async function okxPrivate(method: string, path: string, bodyObj: Record<string, any> | Record<string, any>[] | null = null) {
    const eng = engineRef.current;
    const s = eng.settings;
    if (!s.okxKey || !s.okxSecret || !s.okxPass) {
      throw new Error("OKX API credentials missing.");
    }
    const ts = new Date(Date.now() + eng.timeOffsetMs).toISOString();
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : "";
    const sign = hmacSha256Base64(s.okxSecret, ts + method + path + bodyStr);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "OK-ACCESS-KEY": s.okxKey,
      "OK-ACCESS-SIGN": sign,
      "OK-ACCESS-TIMESTAMP": ts,
      "OK-ACCESS-PASSPHRASE": s.okxPass,
    };
    if (s.mode === "demo") headers["x-simulated-trading"] = "1";

    const res = await fetch(`${OKX_BASE}${path}`, {
      method,
      headers,
      body: bodyStr || undefined,
    });
    const data = await res.json();
    if (data.code !== "0") {
      throw new Error(data.data?.[0]?.sMsg || data.msg || `OKX code ${data.code}`);
    }
    return data.data;
  }

  async function setOkxLeverage(instId: string) {
    const eng = engineRef.current;
    if (eng.settings.mode === "paper") return;
    const lever = String(eng.settings.leverage);
    if (eng.posMode === "long_short_mode") {
      for (const posSide of ["long", "short"]) {
        await okxPrivate("POST", "/api/v5/account/set-leverage", {
          instId,
          lever,
          mgnMode: "isolated",
          posSide,
        });
      }
    } else {
      await okxPrivate("POST", "/api/v5/account/set-leverage", {
        instId,
        lever,
        mgnMode: "isolated",
      });
    }
  }

  async function syncServerAndInstruments() {
    const eng = engineRef.current;
    try {
      const tData = await okxPublic("/api/v5/public/time");
      if (tData?.[0]?.ts) eng.timeOffsetMs = Number(tData[0].ts) - Date.now();

      const insts = await okxPublic("/api/v5/public/instruments?instType=SWAP");
      for (const i of insts) {
        eng.instruments[i.instId] = {
          ctVal: Number(i.ctVal || 1),
          lotSz: Number(i.lotSz || 1),
          minSz: Number(i.minSz || 1),
          tickSz: Number(i.tickSz || 0.0001),
        };
      }
      if (eng.settings.mode !== "paper" && eng.settings.okxKey) {
        const cfg = await okxPrivate("GET", "/api/v5/account/config");
        if (cfg?.[0]?.posMode) eng.posMode = cfg[0].posMode;
        for (const sym of eng.settings.symbols) await setOkxLeverage(sym);
        logMsg(`OKX synced (${eng.posMode}, ${eng.settings.leverage}x isolated).`);
      }
    } catch (e: any) {
      logMsg(`Sync warning: ${e.message}`, "WARN");
    }
  }

  async function cancelExchangeAlgos(instId: string, algos: any[] | null = null) {
    if (engineRef.current.settings.mode === "paper") return;
    const list =
      algos ||
      (await okxPrivate(
        "GET",
        `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId}&ordType=conditional`
      ));
    if (!list.length) return;
    await okxPrivate(
      "POST",
      "/api/v5/trade/cancel-algos",
      list.map((a: any) => ({ algoId: a.algoId, instId }))
    );
  }

  async function syncExchangeStopLoss(instId: string, posSide: Side, szStr: string, slPrice: number) {
    const eng = engineRef.current;
    if (eng.settings.mode === "paper") return;
    const inst = eng.instruments[instId] || { tickSz: 0.0001 };
    const slStr = formatTick(slPrice, inst.tickSz);
    const closeSide = posSide === "long" ? "sell" : "buy";

    const existing = await okxPrivate(
      "GET",
      `/api/v5/trade/orders-algo-pending?instType=SWAP&instId=${instId}&ordType=conditional`
    );

    if (existing.length === 1) {
      try {
        await okxPrivate("POST", "/api/v5/trade/amend-algos", {
          instId,
          algoId: existing[0].algoId,
          newSz: szStr,
          newSlTriggerPx: slStr,
          newSlOrdPx: "-1",
        });
        return;
      } catch {
        await cancelExchangeAlgos(instId, existing);
      }
    } else if (existing.length > 1) {
      await cancelExchangeAlgos(instId, existing);
    }

    const body: Record<string, any> = {
      instId,
      tdMode: "isolated",
      side: closeSide,
      ordType: "conditional",
      sz: szStr,
      slTriggerPx: slStr,
      slOrdPx: "-1",
      slTriggerPxType: "last",
    };
    if (eng.posMode === "long_short_mode") body.posSide = posSide;
    else body.reduceOnly = true;

    await okxPrivate("POST", "/api/v5/trade/order-algo", body);
  }

  async function askGroqAI(symbol: string, sideHint: string, sig: AGAIGSignal) {
    const s = engineRef.current.settings;
    if (!s.useAi) return { approve: true, confidence: 100, reason: "AI disabled; pure AGAIG 7x ATR." };
    if (!s.groqKey) return { approve: true, confidence: 65, reason: "No Groq key; AGAIG rule active." };

    const prompt = `Evaluate ${symbol} (${s.timeframe}, ${s.leverage}x isolated) ${sideHint} outlook.
AGAIG 7x ATR ZigZag: dir=${sig.zzDir > 0 ? "UP-LEG" : "DOWN-LEG"}, flipProgress=${sig.flipAtrDist.toFixed(2)}/${s.revThreshMult} ATR.
Close=${sig.close}, ATR=${sig.atrPct.toFixed(2)}%, RSI=${sig.rsi.toFixed(1)}, EMA21=${sig.ema21.toFixed(4)}, EMA55=${sig.ema55.toFixed(4)}, Vol=${sig.volRatio.toFixed(2)}x.
Reply strictly in JSON: {"approve":true|false,"confidence":0-100,"reason":"max 14 words"}`;

    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${s.groqKey}`,
        },
        body: JSON.stringify({
          model: s.groqModel || "openai/gpt-oss-20b",
          messages: [
            { role: "system", content: "Return strictly raw JSON. No markdown." },
            { role: "user", content: prompt },
          ],
          temperature: 0.1,
          max_tokens: 140,
        }),
      });
      const json = await res.json();
      let txt = (json.choices?.[0]?.message?.content || "").trim();
      txt = txt.replace(/^```json/i, "").replace(/^```/, "").replace(/```$/, "").trim();
      const parsed = JSON.parse(txt);
      return {
        approve: Boolean(parsed.approve) && Number(parsed.confidence) >= 55,
        confidence: Number(parsed.confidence || 50),
        reason: String(parsed.reason || "OK"),
      };
    } catch (e: any) {
      logMsg(`Groq fallback (allow): ${e.message}`, "WARN");
      return { approve: true, confidence: 60, reason: "Groq fallback active." };
    }
  }

  async function openPosition(instId: string, side: Side, price: number, atr: number, reasonTag: string) {
    const eng = engineRef.current;
    const s = eng.settings;
    if (Object.keys(eng.positions).length >= 3 && !eng.positions[instId]) {
      logMsg(`Max 3 concurrent positions reached; skipped ${instId}.`);
      return;
    }

    const inst = eng.instruments[instId] || { ctVal: 1, lotSz: 1, minSz: 1, tickSz: 0.0001 };
    const eq = s.mode === "paper" ? eng.paperEquity : eng.liveEquity;
    const margin = eq * (s.allocPct / 100);
    const notional = margin * s.leverage;
    let sz = roundStep(notional / (price * inst.ctVal), inst.lotSz);
    if (sz < inst.minSz) sz = inst.minSz;
    const szStr = String(sz);

    let fillPx = price;
    if (s.mode !== "paper") {
      const orderBody: Record<string, any> = {
        instId,
        tdMode: "isolated",
        side: side === "long" ? "buy" : "sell",
        ordType: "market",
        sz: szStr,
      };
      if (eng.posMode === "long_short_mode") orderBody.posSide = side;
      const res = await okxPrivate("POST", "/api/v5/trade/order", orderBody);
      const ordId = res?.[0]?.ordId;
      if (ordId) {
        const det = await okxPrivate("GET", `/api/v5/trade/order?instId=${instId}&ordId=${ordId}`);
        if (det?.[0]?.avgPx && Number(det[0].avgPx) > 0) fillPx = Number(det[0].avgPx);
      }
    }

    const slDist = Math.min(s.initialSlAtr * atr, fillPx * (s.maxHardSlPct / 100));
    const initSl = side === "long" ? fillPx - slDist : fillPx + slDist;

    eng.positions[instId] = {
      instId,
      side,
      sz,
      szStr,
      ctVal: inst.ctVal,
      marginUsed: (sz * inst.ctVal * fillPx) / s.leverage,
      entryPx: fillPx,
      atr,
      highPx: fillPx,
      lowPx: fillPx,
      slPx: initSl,
      beLocked: false,
      openedAt: Date.now(),
    };

    await syncExchangeStopLoss(instId, side, szStr, initSl);
    saveState();

    const slPct = ((Math.abs(fillPx - initSl) / fillPx) * 100).toFixed(2);
    logMsg(`OPEN ${side.toUpperCase()} ${instId} sz=${szStr} @ ${fillPx.toFixed(4)} | SL=${initSl.toFixed(4)} (-${slPct}%)`);
    await sendTelegram(
      `🟢 <b>OPEN ${side.toUpperCase()}</b> • <code>${instId}</code>\n` +
        `Mode: <b>${s.mode.toUpperCase()} (${s.leverage}x Isolated)</b>\n` +
        `Entry: <code>${fillPx.toFixed(4)}</code> | Size: <code>${szStr}</code>\n` +
        `Initial Hard SL: <code>${initSl.toFixed(4)}</code> (-${slPct}%)\n` +
        `Trigger: ${reasonTag}`
    );
    forceRender();
  }

  async function closePosition(instId: string, exitPx: number, reason: string) {
    const eng = engineRef.current;
    const pos = eng.positions[instId];
    if (!pos) return;
    const s = eng.settings;

    if (s.mode !== "paper") {
      const closeBody: Record<string, any> = {
        instId,
        tdMode: "isolated",
        side: pos.side === "long" ? "sell" : "buy",
        ordType: "market",
        sz: pos.szStr,
      };
      if (eng.posMode === "long_short_mode") closeBody.posSide = pos.side;
      else closeBody.reduceOnly = true;

      await okxPrivate("POST", "/api/v5/trade/order", closeBody);
      await cancelExchangeAlgos(instId);
    }

    const dir = pos.side === "long" ? 1 : -1;
    const pnl = dir * (exitPx - pos.entryPx) * pos.sz * pos.ctVal;
    const roePct = pos.marginUsed > 0 ? (pnl / pos.marginUsed) * 100 : 0;

    if (s.mode === "paper") eng.paperEquity += pnl;
    eng.realizedPnl += pnl;
    if (pnl >= 0) eng.wins++;
    else eng.losses++;

    const eq = s.mode === "paper" ? eng.paperEquity : eng.liveEquity;
    if (eq > eng.peakEquity) eng.peakEquity = eq;
    const dd = ((eq - eng.peakEquity) / eng.peakEquity) * 100;
    if (dd < eng.maxDdPct) eng.maxDdPct = dd;

    delete eng.positions[instId];
    saveState();

    logMsg(`CLOSE ${pos.side.toUpperCase()} ${instId} @ ${exitPx.toFixed(4)} | PnL=$${pnl.toFixed(2)} (${roePct.toFixed(1)}% ROE) | ${reason}`);
    await sendTelegram(
      `${pnl >= 0 ? "✅" : "🛑"} <b>CLOSE ${pos.side.toUpperCase()}</b> • <code>${instId}</code>\n` +
        `Reason: <b>${reason}</b>\n` +
        `Entry: <code>${pos.entryPx.toFixed(4)}</code> → Exit: <code>${exitPx.toFixed(4)}</code>\n` +
        `PnL: <b>${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)} (${roePct >= 0 ? "+" : ""}${roePct.toFixed(1)}% ROE)</b>`
    );
    forceRender();
  }

  async function manageTrailingSL(instId: string, markPx: number, atr: number) {
    const eng = engineRef.current;
    const pos = eng.positions[instId];
    if (!pos) return;
    const s = eng.settings;
    const useAtr = atr > 0 ? atr : pos.atr;

    if (s.mode === "paper") {
      const hit = pos.side === "long" ? markPx <= pos.slPx : markPx >= pos.slPx;
      if (hit) {
        await closePosition(instId, pos.slPx, pos.beLocked ? "Trailing Stop Loss Hit" : "Hard Stop Loss Hit");
        return;
      }
    }

    let slUpdated = false;
    let justLockedBe = false;

    if (pos.side === "long") {
      if (markPx > pos.highPx) pos.highPx = markPx;
      if (!pos.beLocked && pos.highPx >= pos.entryPx + s.breakevenAtr * useAtr) {
        const bePx = pos.entryPx * 1.0015;
        if (bePx > pos.slPx) {
          pos.slPx = bePx;
          pos.beLocked = true;
          slUpdated = true;
          justLockedBe = true;
        }
      }
      const trailPx = pos.highPx - s.trailAtr * useAtr;
      if (trailPx > pos.slPx) {
        pos.slPx = trailPx;
        slUpdated = true;
      }
    } else {
      if (markPx < pos.lowPx) pos.lowPx = markPx;
      if (!pos.beLocked && pos.lowPx <= pos.entryPx - s.breakevenAtr * useAtr) {
        const bePx = pos.entryPx * 0.9985;
        if (bePx < pos.slPx) {
          pos.slPx = bePx;
          pos.beLocked = true;
          slUpdated = true;
          justLockedBe = true;
        }
      }
      const trailPx = pos.lowPx + s.trailAtr * useAtr;
      if (trailPx < pos.slPx) {
        pos.slPx = trailPx;
        slUpdated = true;
      }
    }

    if (slUpdated) {
      await syncExchangeStopLoss(instId, pos.side, pos.szStr, pos.slPx);
      saveState();
      logMsg(`TSL tightened ${instId} (${pos.side}) → ${pos.slPx.toFixed(4)} ${justLockedBe ? "[BE LOCKED]" : ""}`);
      if (justLockedBe) {
        await sendTelegram(`🔒 <b>Break-Even Locked</b> on <code>${instId}</code> • SL → <code>${pos.slPx.toFixed(4)}</code>`);
      }
    }
  }

  async function scanCycle() {
    const eng = engineRef.current;
    if (eng.paused) return;
    const s = eng.settings;
    eng.scans++;

    try {
      if (s.mode !== "paper" && s.okxKey) {
        const bal = await okxPrivate("GET", "/api/v5/account/balance?ccy=USDT");
        const det = bal?.[0]?.details?.find((d: any) => d.ccy === "USDT") || {};
        eng.liveEquity = Number(det.eq || bal?.[0]?.totalEq || eng.liveEquity);
        eng.liveAvail = Number(det.availEq || det.cashBal || eng.liveEquity);

        const okxPos = await okxPrivate("GET", "/api/v5/account/positions?instType=SWAP");
        const liveIds = new Set(okxPos.filter((p: any) => Math.abs(Number(p.pos)) > 0).map((p: any) => p.instId));
        for (const trackedId of Object.keys(eng.positions)) {
          if (!liveIds.has(trackedId)) {
            logMsg(`${trackedId} closed on OKX (Exchange SL filled).`);
            delete eng.positions[trackedId];
            saveState();
          }
        }
      }

      for (const sym of s.symbols) {
        try {
          const [candles, tickers] = await Promise.all([
            okxPublic(`/api/v5/market/candles?instId=${sym}&bar=${s.timeframe}&limit=200`),
            okxPublic(`/api/v5/market/ticker?instId=${sym}`),
          ]);
          const tick = tickers[0];
          const lastPx = Number(tick.last);
          const ask = Number(tick.askPx || lastPx);
          const bid = Number(tick.bidPx || lastPx);
          const spreadBps = lastPx > 0 ? ((ask - bid) / lastPx) * 10000 : 0;

          const sig = evaluateAGAIG(candles, s.atrLength, s.revThreshMult);
          eng.marketData[sym] = { ...sig, lastPx, spreadBps };

          if (eng.positions[sym]) {
            await manageTrailingSL(sym, lastPx, sig.atr);
          }

          const prevTs = eng.lastClosedTs[sym] || 0;
          if (sig.candleTs <= prevTs) continue;
          eng.lastClosedTs[sym] = sig.candleTs;
          saveState();

          if (!sig.zzSwBull && !sig.zzSwBear) continue;
          const targetSide: Side = sig.zzSwBull ? "long" : "short";
          logMsg(`SIGNAL: ${sym} AGAIG ${s.revThreshMult}x ATR ${targetSide.toUpperCase()} @ ${lastPx.toFixed(4)}`);

          if (eng.positions[sym]) {
            if (eng.positions[sym].side === targetSide) continue;
            await closePosition(sym, lastPx, `AGAIG ${s.revThreshMult}x ATR Flip`);
          }

          const ai = await askGroqAI(sym, targetSide, sig);
          logMsg(`Groq AI [${sym} ${targetSide}]: approve=${ai.approve} (${ai.confidence}%) — ${ai.reason}`);
          if (!ai.approve) continue;

          await openPosition(sym, targetSide, lastPx, sig.atr, `AGAIG ${s.revThreshMult}x ATR`);
        } catch (symErr: any) {
          logMsg(`${sym} error: ${symErr.message}`, "ERR");
        }
      }
    } catch (e: any) {
      logMsg(`Cycle error: ${e.message}`, "ERR");
    }
    forceRender();
  }

  function buildSwarmNodes(sym: string): Array<Omit<SwarmNode, "x" | "y">> {
    const eng = engineRef.current;
    const m = eng.marketData[sym];
    const pos = eng.positions[sym];
    if (!m) return [];
    return [
      { id: "ZZ7", val: `${m.flipAtrDist.toFixed(1)}/${eng.settings.revThreshMult}`, state: m.zzDir > 0 ? 1 : -1 },
      { id: "ATR", val: `${m.atrPct.toFixed(2)}%`, state: 0 },
      { id: "RSI", val: m.rsi.toFixed(1), state: m.rsi < 35 ? 1 : m.rsi > 65 ? -1 : 0 },
      { id: "EMA", val: m.ema21 > m.ema55 ? "BULL" : "BEAR", state: m.ema21 > m.ema55 ? 1 : -1 },
      { id: "E50", val: m.close > m.ema55 ? "ABV" : "BLW", state: m.close > m.ema55 ? 1 : -1 },
      { id: "VOL", val: `${m.volRatio.toFixed(2)}x`, state: m.volRatio > 1.2 ? 1 : 0 },
      { id: "MOM", val: m.zzDir > 0 ? "UP" : "DN", state: m.zzDir > 0 ? 1 : -1 },
      { id: "SPR", val: `${m.spreadBps.toFixed(1)}bps`, state: m.spreadBps < 10 ? 1 : -1 },
      { id: "LEV", val: `${eng.settings.leverage}x`, state: 0 },
      { id: "SL", val: pos ? pos.slPx.toFixed(3) : "ARMED", state: pos ? 1 : 0 },
      { id: "TSL", val: `${eng.settings.trailAtr}x`, state: pos?.beLocked ? 1 : 0 },
      { id: "BE", val: pos?.beLocked ? "LOCK" : "WAIT", state: pos?.beLocked ? 1 : 0 },
      { id: "GROQ", val: eng.settings.useAi ? "ON" : "OFF", state: eng.settings.useAi ? 1 : 0 },
      { id: "OKX", val: eng.settings.mode.toUpperCase(), state: 1 },
      { id: "TG", val: eng.settings.tgEnabled ? "ON" : "OFF", state: eng.settings.tgEnabled ? 1 : 0 },
      { id: "POS", val: `${Object.keys(eng.positions).length}/3`, state: Object.keys(eng.positions).length ? 1 : 0 },
    ];
  }

  useEffect(() => {
    (navigator as any).wakeLock?.request("screen").catch(() => {});
    syncServerAndInstruments().then(() => scanCycle());

    const pollTimer = setInterval(() => scanCycle(), engineRef.current.settings.pollMs);
    const secTimer = setInterval(() => {
      setRunSec(Math.floor((Date.now() - engineRef.current.startTime) / 1000));
    }, 1000);

    let rafId = 0;
    const draw = (t: number) => {
      const canvas = canvasRef.current;
      const eng = engineRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const w = canvas.width, h = canvas.height;
          const cx = w / 2, cy = h / 2;
          ctx.clearRect(0, 0, w, h);

          [48, 86, 118].forEach((r, idx) => {
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.strokeStyle = idx === 1 ? "rgba(168,85,247,0.22)" : "rgba(25,227,245,0.14)";
            ctx.lineWidth = 1;
            ctx.stroke();
          });

          const rawNodes = buildSwarmNodes(eng.selectedSymbol);
          eng.swarmNodes = [];
          const m = eng.marketData[eng.selectedSymbol];

          rawNodes.forEach((n, idx) => {
            const ring = idx % 2 === 0 ? 84 : 114;
            const angle = (idx / rawNodes.length) * Math.PI * 2 + t * 0.00025;
            const x = cx + Math.cos(angle) * ring;
            const y = cy + Math.sin(angle) * ring;
            const col = n.state > 0 ? "#10b981" : n.state < 0 ? "#f43f5e" : "#64748b";

            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(x, y);
            ctx.strokeStyle = n.state !== 0 ? col + "44" : "rgba(100,116,139,0.18)";
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(x, y, 12, 0, Math.PI * 2);
            ctx.fillStyle = "#080f1d";
            ctx.fill();
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.6;
            ctx.stroke();

            ctx.fillStyle = "#cbd5e1";
            ctx.font = "bold 8px monospace";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(n.id, x, y);

            eng.swarmNodes.push({ ...n, x, y });
          });

          ctx.beginPath();
          ctx.arc(cx, cy, 34, 0, Math.PI * 2);
          ctx.fillStyle = "#040812";
          ctx.fill();
          ctx.strokeStyle = m ? (m.zzDir > 0 ? "#10b981" : "#f43f5e") : "#19e3f5";
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.fillStyle = "#e2e8f0";
          ctx.font = "bold 11px monospace";
          ctx.textAlign = "center";
          ctx.fillText(m ? (m.zzDir > 0 ? "BULL LEG" : "BEAR LEG") : "SCANNING", cx, cy - 6);
          ctx.fillStyle = "#19e3f5";
          ctx.font = "bold 10px monospace";
          ctx.fillText(m ? `${m.flipPct.toFixed(0)}% FLIP` : "--", cx, cy + 10);
        }
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);

    return () => {
      clearInterval(pollTimer);
      clearInterval(secTimer);
      cancelAnimationFrame(rafId);
    };
  }, []);

  const eng = engineRef.current;
  const s = eng.settings;
  const isPaper = s.mode === "paper";
  const eq = isPaper ? eng.paperEquity : eng.liveEquity;
  const avail = isPaper
    ? Math.max(0, eng.paperEquity - Object.values(eng.positions).reduce((a, p) => a + p.marginUsed, 0))
    : eng.liveAvail;
  const pnlPct = isPaper ? ((eq - 1000) / 1000) * 100 : 0;
  const totalTrades = eng.wins + eng.losses;
  const winRate = totalTrades ? Math.round((eng.wins / totalTrades) * 100) : 0;

  const hh = String(Math.floor(runSec / 3600)).padStart(2, "0");
  const mm = String(Math.floor((runSec % 3600) / 60)).padStart(2, "0");
  const ss = String(runSec % 60).padStart(2, "0");

  const shortSym = eng.selectedSymbol.replace("-SWAP", "");
  const shortBase = shortSym.split("-")[0];
  const m = eng.marketData[eng.selectedSymbol];
  const nodes = buildSwarmNodes(eng.selectedSymbol);
  const bulls = nodes.filter((n) => n.state > 0).length;
  const bears = nodes.filter((n) => n.state < 0).length;
  const neut = Math.max(0, 16 - bulls - bears);

  return (
    <>
      <style>{APP_CSS}</style>

      <div className="topbar row">
        <div className="brand">
          <div className="logo-ring">||</div>
          <div>OKX <span className="astra-txt">Astra</span></div>
          <span className="badge mono">{shortSym}</span>
        </div>
        <span className="badge mono">{s.leverage}x • {s.revThreshMult}xATR</span>
      </div>

      <div className="substatus mono">
        <span className={`dot-live ${eng.paused ? "dot-paused" : ""}`} />
        <span>RUN {hh}:{mm}:{ss}</span> •
        <span className={isPaper ? "pill-paper" : "pill-live"}>{s.mode.toUpperCase()}</span> •
        <span>OKX v5</span> •
        <span className={s.useAi ? "pill-on" : "pill-off"}>{s.useAi ? "GROQ AI" : "AI OFF"}</span> •
        <span className={s.tgEnabled ? "pill-on" : "pill-off"}>{s.tgEnabled ? "TG ON" : "TG OFF"}</span>
      </div>

      <div className="card">
        <div className="row">
          <div>
            <div className="equity-val mono">${eq.toFixed(2)}</div>
            <div className="mono" style={{ fontSize: 11, marginTop: 3 }}>
              <span className={eng.realizedPnl >= 0 ? "pos-green" : "neg-red"}>
                {eng.realizedPnl >= 0 ? "+" : ""}${eng.realizedPnl.toFixed(2)} ({pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%)
              </span>
              <span style={{ color: "var(--muted)", marginLeft: 8 }}>WIN <b style={{ color: "var(--text)" }}>{winRate}%</b></span>
              <span style={{ color: "var(--muted)", marginLeft: 8 }}>DD <b className="neg-red">{eng.maxDdPct.toFixed(2)}%</b></span>
            </div>
          </div>
          <div className="controls">
            <button className="btn" onClick={() => { eng.paused = !eng.paused; logMsg(eng.paused ? "Bot PAUSED." : "Bot RESUMED."); }}>
              {eng.paused ? "▶ RUN" : "|| PAUSE"}
            </button>
            <button className="btn" onClick={() => { setFKeys({ ...eng.settings }); setOpenModal("keys"); }}>🔑</button>
            <button className="btn" onClick={() => { setFKeys({ ...eng.settings }); setOpenModal("tg"); }}>✈️</button>
            <button className="btn" onClick={() => { setFKeys({ ...eng.settings }); setFSymbolsText(eng.settings.symbols.join(",")); setOpenModal("settings"); }}>⚙️</button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ fontSize: 11 }}>
          <span className="mono" style={{ color: "var(--cyan)", fontWeight: 700 }}>ASTRA BRAIN SWARM • 16 AGENTS</span>
          <span className="mono" style={{ color: "var(--teal)", fontWeight: 700 }}>${avail.toFixed(2)} AVAIL</span>
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <div className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>AGAIG {s.revThreshMult}x ATR + Groq Ready</div>
          <button
            className="btn btn-cyan"
            onClick={async () => {
              if (!m) return;
              setAiAdvice("Running Groq AI scan...");
              const res = await askGroqAI(eng.selectedSymbol, m.zzDir > 0 ? "UP-LEG" : "DOWN-LEG", m);
              setAiAdvice(`Groq (${res.confidence}%): ${res.reason}`);
            }}
          >
            ↻ SCAN
          </button>
        </div>
      </div>

      <div className="grid2">
        <div className="stat-box"><div className="stat-lbl">Scans</div><div className="stat-num mono">{eng.scans.toLocaleString()}</div></div>
        <div className="stat-box">
          <div className="stat-lbl">Trades</div>
          <div className="stat-num mono"><span className="pos-green">{totalTrades}</span> <span style={{ fontSize: 12, color: "var(--muted)" }}>{eng.wins}W/{eng.losses}L</span></div>
        </div>
        <div className="stat-box">
          <div className="stat-lbl">Open Pos (Steady 3)</div>
          <div className="stat-num mono"><span style={{ color: "var(--purple)" }}>{Object.keys(eng.positions).length}</span><span style={{ color: "var(--muted)", fontSize: 14 }}> / 3</span></div>
        </div>
        <div className="stat-box">
          <div className="stat-lbl">Realized P&L</div>
          <div className={`stat-num mono ${eng.realizedPnl >= 0 ? "pos-green" : "neg-red"}`}>
            {eng.realizedPnl >= 0 ? "+" : ""}${eng.realizedPnl.toFixed(2)}
          </div>
        </div>
      </div>

      <div className="coin-tabs">
        {s.symbols.map((sym) => {
          const md = eng.marketData[sym];
          const active = sym === eng.selectedSymbol ? "active" : "";
          const base = sym.split("-")[0];
          return (
            <div key={sym} className={`coin-tab ${active}`} onClick={() => { eng.selectedSymbol = sym; forceRender(); }}>
              <div className="coin-sym">{base} {eng.positions[sym] ? "•" : ""}</div>
              <div className="coin-px mono">{md ? md.lastPx.toFixed(4) : "..."}</div>
            </div>
          );
        })}
      </div>

      <div className="card">
        <div className="row">
          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>REGIME ({shortBase})</span>
          <span className="mono" style={{ fontSize: 11, color: "var(--cyan)" }}>AGAIG v3.8.1 Quant</span>
        </div>
        <div className="row" style={{ marginTop: 4 }}>
          <div style={{ fontSize: 17, fontWeight: 800 }}>{m ? (m.ema21 > m.ema55 ? "Uptrend" : "Downtrend") : "Initializing..."}</div>
          <div className="mono" style={{ fontSize: 12, color: "var(--cyan)" }}>
            {m ? (m.zzDir > 0 ? "UP-LEG (Watch Bear)" : "DOWN-LEG (Watch Bull)") : "--"}
          </div>
        </div>
        <div className="row mono" style={{ fontSize: 11, color: "#cbd5e1", marginTop: 6 }}>
          <span>RSI <b>{m ? m.rsi.toFixed(1) : "--"}</b></span>
          <span>ATR <b>{m ? `${m.atrPct.toFixed(2)}%` : "--"}</b></span>
          <span>VOL <b>{m ? `${m.volRatio.toFixed(2)}x` : "--"}</b></span>
        </div>
        <div className="progress-wrap"><div className="progress-fill" style={{ width: `${m ? m.flipPct.toFixed(1) : 0}%` }} /></div>
        <div className="row mono" style={{ fontSize: 11, color: "var(--muted)" }}>
          <span>FLIP {m ? m.flipAtrDist.toFixed(2) : "0.00"} / {s.revThreshMult.toFixed(1)} ATR</span>
          <span>SPREAD {m ? m.spreadBps.toFixed(1) : "--"} bps</span>
        </div>
      </div>

      <div className="card">
        <div className="row mono" style={{ fontSize: 11, marginBottom: 4 }}>
          <span style={{ color: "var(--cyan)", fontWeight: 700 }}>
            CHROMA SWARM <span style={{ color: "var(--text)", marginLeft: 6 }}>{m ? `${bulls}B / ${bears}S / ${neut}N` : "--"}</span>
          </span>
          <span style={{ color: "var(--teal)", fontWeight: 700 }}>{m ? `${shortBase}/USDT ${m.lastPx.toFixed(4)}` : "--"}</span>
        </div>
        <canvas
          ref={canvasRef}
          id="swarmCanvas"
          width={380}
          height={270}
          onClick={(ev) => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const rect = canvas.getBoundingClientRect();
            const x = (ev.clientX - rect.left) * (canvas.width / rect.width);
            const y = (ev.clientY - rect.top) * (canvas.height / rect.height);
            const hit = eng.swarmNodes.find((n) => Math.hypot(n.x - x, n.y - y) < 20);
            if (hit) setNodeInspect(`NODE ${hit.id}: ${hit.val}`);
          }}
        />
        <div className="row mono" style={{ fontSize: 10, color: "var(--muted)", marginTop: 4 }}>
          <span>{nodeInspect}</span>
          <span>TF: {s.timeframe}</span>
        </div>
      </div>

      <div className="card">
        <div className="row">
          <span className="mono" style={{ fontSize: 11, color: "var(--cyan)", fontWeight: 700 }}>ACTIVE POSITIONS & TRAILING STOP LOSS</span>
          <button
            className="btn btn-danger"
            onClick={async () => {
              for (const sym of Object.keys(eng.positions)) {
                const px = eng.marketData[sym]?.lastPx || eng.positions[sym].entryPx;
                await closePosition(sym, px, "Close All");
              }
            }}
          >
            CLOSE ALL
          </button>
        </div>
        {Object.values(eng.positions).length === 0 ? (
          <div style={{ marginTop: 6, color: "var(--muted)", fontSize: 12 }}>
            No active positions. Monitoring 3 steady pairs for AGAIG {s.revThreshMult}x ATR reversals...
          </div>
        ) : (
          Object.values(eng.positions).map((p) => {
            const curPx = eng.marketData[p.instId]?.lastPx || p.entryPx;
            const dir = p.side === "long" ? 1 : -1;
            const uPnl = dir * (curPx - p.entryPx) * p.sz * p.ctVal;
            const roe = p.marginUsed > 0 ? (uPnl / p.marginUsed) * 100 : 0;
            return (
              <div key={p.instId} className="pos-card">
                <div className="row">
                  <span>
                    <b className={p.side === "long" ? "tag-long" : "tag-short"}>{p.side.toUpperCase()}</b> <b>{p.instId}</b> ({s.leverage}x)
                  </span>
                  <button className="btn btn-danger" onClick={() => closePosition(p.instId, curPx, "Manual Close")}>CLOSE</button>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 5 }}>
                  <span>Entry: {p.entryPx.toFixed(4)}</span>
                  <span>Mark: {curPx.toFixed(4)}</span>
                  <span className={uPnl >= 0 ? "pos-green" : "neg-red"}>
                    {uPnl >= 0 ? "+" : ""}${uPnl.toFixed(2)} ({roe.toFixed(1)}%)
                  </span>
                </div>
                <div className="row mono" style={{ fontSize: 11, marginTop: 4, color: "var(--cyan)" }}>
                  <span>TSL: {p.slPx.toFixed(4)}</span>
                  <span>{p.beLocked ? "🔒 BE LOCKED" : "🛡️ HARD SL"}</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="card">
        <div className="row mono" style={{ fontSize: 11, color: "var(--muted)", marginBottom: 8 }}>
          <span>AI DIRECTION</span>
          <span style={{ color: "var(--cyan)" }}>{eng.selectedSymbol}</span>
        </div>
        <div className="mono" style={{ fontSize: 12, marginBottom: 10, color: "#cbd5e1" }}>{aiAdvice}</div>
        <div className="row">
          <button
            className="btn btn-buy"
            onClick={async () => {
              if (!m) return;
              if (eng.positions[eng.selectedSymbol]?.side === "short") await closePosition(eng.selectedSymbol, m.lastPx, "Manual Flip");
              if (!eng.positions[eng.selectedSymbol]) await openPosition(eng.selectedSymbol, "long", m.lastPx, m.atr, "Manual 5x Long");
            }}
          >
            BUY {shortBase} ({s.leverage}x)
          </button>
          <button
            className="btn btn-sell"
            onClick={async () => {
              if (!m) return;
              if (eng.positions[eng.selectedSymbol]?.side === "long") await closePosition(eng.selectedSymbol, m.lastPx, "Manual Flip");
              if (!eng.positions[eng.selectedSymbol]) await openPosition(eng.selectedSymbol, "short", m.lastPx, m.atr, "Manual 5x Short");
            }}
          >
            SHORT {shortBase} ({s.leverage}x)
          </button>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 6 }}>
          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>EXECUTION LOG</span>
          <button className="btn" style={{ padding: "3px 8px", fontSize: 10 }} onClick={() => { eng.logs = []; forceRender(); }}>CLEAR</button>
        </div>
        <div className="log-box mono">{eng.logs.join("\n")}</div>
      </div>

      {openModal === "keys" && (
        <div className="modal-bg open">
          <div className="modal">
            <h3>🔑 OKX v5 & Groq API Keys</h3>
            <div className="field">
              <label>Execution Mode</label>
              <select value={fKeys.mode} onChange={(e) => setFKeys({ ...fKeys, mode: e.target.value as TradeMode })}>
                <option value="paper">PAPER (Safe Local Simulation)</option>
                <option value="demo">OKX DEMO (Simulated Trading)</option>
                <option value="live">OKX LIVE ACCOUNT (Real Funds)</option>
              </select>
            </div>
            <div className="field"><label>OKX API Key</label><input type="password" value={fKeys.okxKey} onChange={(e) => setFKeys({ ...fKeys, okxKey: e.target.value })} /></div>
            <div className="field"><label>OKX Secret Key</label><input type="password" value={fKeys.okxSecret} onChange={(e) => setFKeys({ ...fKeys, okxSecret: e.target.value })} /></div>
            <div className="field"><label>OKX Passphrase</label><input type="password" value={fKeys.okxPass} onChange={(e) => setFKeys({ ...fKeys, okxPass: e.target.value })} /></div>
            <div className="field"><label>Groq API Key</label><input type="password" value={fKeys.groqKey} onChange={(e) => setFKeys({ ...fKeys, groqKey: e.target.value })} /></div>
            <div className="field"><label>Groq Model</label><input type="text" value={fKeys.groqModel} onChange={(e) => setFKeys({ ...fKeys, groqModel: e.target.value })} /></div>
            <div className="field">
              <label>Use Groq AI Entry Confirmation</label>
              <select value={String(fKeys.useAi)} onChange={(e) => setFKeys({ ...fKeys, useAi: e.target.value === "true" })}>
                <option value="true">Enabled</option>
                <option value="false">Disabled (Pure AGAIG 7x ATR)</option>
              </select>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
              <button
                className="btn btn-cyan"
                onClick={async () => {
                  eng.settings = { ...fKeys };
                  saveState();
                  setOpenModal(null);
                  await syncServerAndInstruments();
                  forceRender();
                }}
              >
                Save Keys
              </button>
            </div>
          </div>
        </div>
      )}

      {openModal === "tg" && (
        <div className="modal-bg open">
          <div className="modal">
            <h3>✈️ Telegram Trade Alerts</h3>
            <div className="field">
              <label>Telegram Notifications</label>
              <select value={String(fKeys.tgEnabled)} onChange={(e) => setFKeys({ ...fKeys, tgEnabled: e.target.value === "true" })}>
                <option value="false">OFF</option>
                <option value="true">ON</option>
              </select>
            </div>
            <div className="field"><label>Bot Token</label><input type="password" value={fKeys.tgToken} onChange={(e) => setFKeys({ ...fKeys, tgToken: e.target.value })} /></div>
            <div className="field"><label>Chat ID</label><input type="text" value={fKeys.tgChatId} onChange={(e) => setFKeys({ ...fKeys, tgChatId: e.target.value })} /></div>
            <div className="row" style={{ marginTop: 12 }}>
              <button
                className="btn"
                onClick={async () => {
                  eng.settings = { ...eng.settings, tgEnabled: true, tgToken: fKeys.tgToken.trim(), tgChatId: fKeys.tgChatId.trim() };
                  await sendTelegram("✅ <b>OKX Astra AGAIG v3.8.1</b>\nTelegram alerts connected!");
                  logMsg("Sent Telegram test.");
                }}
              >
                Send Test
              </button>
              <button className="btn" onClick={() => setOpenModal(null)}>Close</button>
              <button
                className="btn btn-cyan"
                onClick={() => {
                  eng.settings = { ...eng.settings, tgEnabled: fKeys.tgEnabled, tgToken: fKeys.tgToken.trim(), tgChatId: fKeys.tgChatId.trim() };
                  saveState();
                  setOpenModal(null);
                  forceRender();
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {openModal === "settings" && (
        <div className="modal-bg open">
          <div className="modal">
            <h3>⚙️ AGAIG 7x ATR & 5x Leverage Risk</h3>
            <div className="field"><label>3 Steady Volatile Coins (OKX SWAP IDs)</label><input type="text" value={fSymbolsText} onChange={(e) => setFSymbolsText(e.target.value)} /></div>
            <div className="grid2">
              <div className="field">
                <label>Timeframe</label>
                <select value={fKeys.timeframe} onChange={(e) => setFKeys({ ...fKeys, timeframe: e.target.value })}>
                  <option value="5m">5m</option>
                  <option value="15m">15m</option>
                  <option value="1H">1H</option>
                </select>
              </div>
              <div className="field"><label>Leverage (Isolated)</label><input type="number" min={1} max={20} value={fKeys.leverage} onChange={(e) => setFKeys({ ...fKeys, leverage: Number(e.target.value) })} /></div>
            </div>
            <div className="grid2">
              <div className="field"><label>AGAIG Reversal (x ATR)</label><input type="number" step={0.5} value={fKeys.revThreshMult} onChange={(e) => setFKeys({ ...fKeys, revThreshMult: Number(e.target.value) })} /></div>
              <div className="field"><label>ATR Length</label><input type="number" value={fKeys.atrLength} onChange={(e) => setFKeys({ ...fKeys, atrLength: Number(e.target.value) })} /></div>
            </div>
            <div className="grid2">
              <div className="field"><label>Initial Hard SL (x ATR)</label><input type="number" step={0.2} value={fKeys.initialSlAtr} onChange={(e) => setFKeys({ ...fKeys, initialSlAtr: Number(e.target.value) })} /></div>
              <div className="field"><label>Max Hard SL Cap (%)</label><input type="number" step={0.5} value={fKeys.maxHardSlPct} onChange={(e) => setFKeys({ ...fKeys, maxHardSlPct: Number(e.target.value) })} /></div>
            </div>
            <div className="grid2">
              <div className="field"><label>Break-Even (x ATR)</label><input type="number" step={0.2} value={fKeys.breakevenAtr} onChange={(e) => setFKeys({ ...fKeys, breakevenAtr: Number(e.target.value) })} /></div>
              <div className="field"><label>Trailing SL (x ATR)</label><input type="number" step={0.2} value={fKeys.trailAtr} onChange={(e) => setFKeys({ ...fKeys, trailAtr: Number(e.target.value) })} /></div>
            </div>
            <div className="field"><label>Margin Per Coin (% Equity)</label><input type="number" min={5} max={32} value={fKeys.allocPct} onChange={(e) => setFKeys({ ...fKeys, allocPct: Number(e.target.value) })} /></div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => setOpenModal(null)}>Cancel</button>
              <button
                className="btn btn-cyan"
                onClick={async () => {
                  const syms = fSymbolsText.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean).slice(0, 3);
                  eng.settings = {
                    ...fKeys,
                    symbols: syms.length ? syms : eng.settings.symbols,
                    leverage: Math.max(1, Math.min(20, fKeys.leverage || 5)),
                    allocPct: Math.max(5, Math.min(32, fKeys.allocPct || 28)),
                  };
                  eng.selectedSymbol = eng.settings.symbols[0];
                  saveState();
                  setOpenModal(null);
                  await syncServerAndInstruments();
                  scanCycle();
                }}
              >
                Save Strategy
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const APP_CSS = `
:root{--bg:#05080f;--card:#0b111e;--card2:#0f1729;--border:#1a2742;--cyan:#19e3f5;--teal:#10b981;--red:#f43f5e;--amber:#f59e0b;--purple:#a855f7;--text:#e2e8f0;--muted:#64748b}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;padding:env(safe-area-inset-top) 10px calc(18px + env(safe-area-inset-bottom)) 10px;background:radial-gradient(circle at top center,#0c172b 0%,var(--bg) 55%);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,monospace;font-size:13px;overflow-x:hidden}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.card{background:linear-gradient(180deg,rgba(16,25,44,.92) 0%,rgba(9,14,26,.96) 100%);border:1px solid var(--border);border-radius:14px;padding:12px;margin-bottom:10px;box-shadow:0 8px 24px rgba(0,0,0,.35)}
.topbar{padding:8px 2px 6px}
.brand{display:flex;align-items:center;gap:8px;font-weight:800;font-size:18px}
.logo-ring{width:30px;height:30px;border-radius:50%;border:2px solid var(--cyan);display:grid;place-items:center;box-shadow:0 0 12px rgba(25,227,245,.35);color:var(--cyan);font-size:12px}
.astra-txt{color:var(--cyan)}
.badge{background:rgba(25,227,245,.12);border:1px solid rgba(25,227,245,.35);color:var(--cyan);padding:3px 8px;border-radius:8px;font-size:11px;font-weight:700}
.substatus{font-size:11px;color:var(--muted);display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:4px 0 10px}
.dot-live{width:7px;height:7px;border-radius:50%;background:var(--teal);display:inline-block;box-shadow:0 0 8px var(--teal)}
.dot-paused{background:var(--amber);box-shadow:0 0 8px var(--amber)}
.pill-live{color:var(--red);font-weight:700}.pill-paper{color:var(--cyan);font-weight:700}.pill-on{color:var(--teal);font-weight:700}.pill-off{color:var(--muted)}
.equity-val{font-size:30px;font-weight:800;letter-spacing:-.5px}
.controls{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.btn{border:1px solid var(--border);background:var(--card2);color:var(--text);border-radius:10px;padding:8px 11px;font-weight:700;font-size:12px;cursor:pointer}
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
canvas#swarmCanvas{width:100%;height:270px;display:block;background:radial-gradient(circle at center,rgba(25,227,245,.07) 0%,transparent 68%);border-radius:12px}
.pos-card{background:rgba(15,23,42,.85);border:1px solid var(--border);border-radius:11px;padding:10px;margin-top:8px}
.tag-long{color:var(--teal);font-weight:800}.tag-short{color:var(--red);font-weight:800}
.log-box{max-height:170px;overflow-y:auto;font-size:11px;line-height:1.45;background:#04070d;border:1px solid var(--border);border-radius:10px;padding:8px;color:#94a3b8;white-space:pre-wrap}
.modal-bg{position:fixed;inset:0;background:rgba(2,6,14,.82);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:14px;z-index:50}
.modal{width:100%;max-width:440px;max-height:88vh;overflow-y:auto;background:#0b1220;border:1px solid #233554;border-radius:16px;padding:16px}
.modal h3{margin:0 0 12px;font-size:16px;color:var(--cyan)}
.field{margin-bottom:10px}
.field label{display:block;font-size:11px;color:var(--muted);margin-bottom:4px}
.field input,.field select{width:100%;padding:9px 10px;border-radius:9px;background:#060b14;border:1px solid #223250;color:var(--text);font-size:13px}
.pos-green{color:var(--teal)}.neg-red{color:var(--red)}
`;
