import crypto from 'node:crypto';
import type { Candle } from '../src/types.ts';

export interface OkxCredentials {
  apiKey: string;
  secretKey: string;
  passphrase: string;
  simulated: boolean;
  source: 'env' | 'session' | 'none';
}

export interface WatchPairDef {
  instId: string;
  symbol: string;
  color: string;
  basePrice: number;
  volScale: number;
}

export interface OkxMicrostructure {
  instId: string;
  orderbookImbalancePct: number;
  bidDepthUsd: number;
  askDepthUsd: number;
  nearestBidWallPx: number;
  nearestBidWallUsd: number;
  nearestAskWallPx: number;
  nearestAskWallUsd: number;
  takerDeltaPct: number;
  takerBuyUsd: number;
  takerSellUsd: number;
  fundingRatePct: number | null;
  openInterestUsd: number | null;
  fetchedAt: number;
}

export interface SwapInstrumentInfo {
  instId: string;
  ctVal: number;
  lotSz: string;
  minSz: string;
  tickSz: string;
  fetchedAt: number;
}

// 30 liquid, BTC-correlated OKX Perpetual Swap (-USDT-SWAP) pairs
export const WATCH_PAIRS: WatchPairDef[] = [
  { instId: 'BTC-USDT', symbol: 'BTC', color: '#F59E0B', basePrice: 50000, volScale: 0.015 },
  { instId: 'ETH-USDT', symbol: 'ETH', color: '#6366F1', basePrice: 1600, volScale: 0.018 },
  { instId: 'SOL-USDT', symbol: 'SOL', color: '#0EA5E9', basePrice: 62, volScale: 0.025 },
  { instId: 'XRP-USDT', symbol: 'XRP', color: '#0099F7', basePrice: 0.81, volScale: 0.022 },
  { instId: 'BNB-USDT', symbol: 'BNB', color: '#F3BA2F', basePrice: 600, volScale: 0.018 },
  { instId: 'DOGE-USDT', symbol: 'DOGE', color: '#D97706', basePrice: 0.05, volScale: 0.028 },
  { instId: 'SUI-USDT', symbol: 'SUI', color: '#38BDF8', basePrice: 0.6, volScale: 0.03 },
  { instId: 'AVAX-USDT', symbol: 'AVAX', color: '#E11D48', basePrice: 6, volScale: 0.025 },
  { instId: 'ADA-USDT', symbol: 'ADA', color: '#0033AD', basePrice: 0.13, volScale: 0.025 },
  { instId: 'LINK-USDT', symbol: 'LINK', color: '#2A5ADA', basePrice: 12, volScale: 0.024 },
  { instId: 'DOT-USDT', symbol: 'DOT', color: '#E6007A', basePrice: 4, volScale: 0.025 },
  { instId: 'NEAR-USDT', symbol: 'NEAR', color: '#00C08B', basePrice: 2.5, volScale: 0.028 },
  { instId: 'TRX-USDT', symbol: 'TRX', color: '#EF0027', basePrice: 0.25, volScale: 0.018 },
  { instId: 'ARB-USDT', symbol: 'ARB', color: '#7C3AED', basePrice: 0.11, volScale: 0.028 },
  { instId: 'OP-USDT', symbol: 'OP', color: '#FF0420', basePrice: 0.7, volScale: 0.028 },
  { instId: 'APT-USDT', symbol: 'APT', color: '#14B8A6', basePrice: 0.35, volScale: 0.03 },
  { instId: 'ATOM-USDT', symbol: 'ATOM', color: '#6F7390', basePrice: 4, volScale: 0.024 },
  { instId: 'UNI-USDT', symbol: 'UNI', color: '#FF007A', basePrice: 6, volScale: 0.026 },
  { instId: 'AAVE-USDT', symbol: 'AAVE', color: '#B6509E', basePrice: 92, volScale: 0.025 },
  { instId: 'LTC-USDT', symbol: 'LTC', color: '#345D9D', basePrice: 70, volScale: 0.02 },
  { instId: 'BCH-USDT', symbol: 'BCH', color: '#8DC351', basePrice: 300, volScale: 0.022 },
  { instId: 'ETC-USDT', symbol: 'ETC', color: '#328332', basePrice: 5, volScale: 0.024 },
  { instId: 'FIL-USDT', symbol: 'FIL', color: '#0090FF', basePrice: 2, volScale: 0.028 },
  { instId: 'INJ-USDT', symbol: 'INJ', color: '#00F2FE', basePrice: 8, volScale: 0.03 },
  { instId: 'RENDER-USDT', symbol: 'RENDER', color: '#8B5CF6', basePrice: 1, volScale: 0.03 },
  { instId: 'TIA-USDT', symbol: 'TIA', color: '#7B2BF9', basePrice: 2, volScale: 0.032 },
  { instId: 'SEI-USDT', symbol: 'SEI', color: '#9B1C1C', basePrice: 0.15, volScale: 0.03 },
  { instId: 'TON-USDT', symbol: 'TON', color: '#0098EA', basePrice: 2.5, volScale: 0.024 },
  { instId: 'ENA-USDT', symbol: 'ENA', color: '#22D3EE', basePrice: 0.13, volScale: 0.032 },
  { instId: 'PEPE-USDT', symbol: 'PEPE', color: '#3D9947', basePrice: 0.000004, volScale: 0.035 },
];

const OKX_BASE_URL = 'https://www.okx.com';

const swapInstCache = new Map<string, SwapInstrumentInfo>();
let cachedPosMode: { mode: 'net_mode' | 'long_short_mode'; key: string; fetchedAt: number } | null = null;

function stepDecimals(stepStr: string): number {
  const dot = stepStr.indexOf('.');
  return dot === -1 ? 0 : stepStr.length - dot - 1;
}

function quantizeStep(val: number, stepStr: string, mode: 'floor' | 'round' = 'floor'): string {
  const step = Number(stepStr);
  if (!Number.isFinite(step) || step <= 0) return String(val);
  const decimals = stepDecimals(stepStr);
  const steps = mode === 'floor' ? Math.floor(val / step + 1e-9) : Math.round(val / step);
  return (Math.max(1, steps) * step).toFixed(decimals);
}

function buildOkxHeaders(
  creds: OkxCredentials,
  method: string,
  requestPath: string,
  bodyString = ''
): Record<string, string> {
  const timestamp = new Date().toISOString();
  const prehash = `${timestamp}${method.toUpperCase()}${requestPath}${bodyString}`;
  const sign = crypto
    .createHmac('sha256', creds.secretKey)
    .update(prehash)
    .digest('base64');

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'OK-ACCESS-KEY': creds.apiKey,
    'OK-ACCESS-SIGN': sign,
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': creds.passphrase,
  };

  if (creds.simulated) {
    headers['x-simulated-trading'] = '1';
  }
  return headers;
}

export interface OkxPublicTickerRaw {
  instId: string;
  last: number;
  open24h: number;
  high24h: number;
  low24h: number;
  volCcy24h: number;
  askPx: number;
  bidPx: number;
}

async function fetchOkxJson<T>(pathAndQuery: string, timeoutMs = 4500): Promise<T | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${OKX_BASE_URL}${pathAndQuery}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchOkxPublicTickers(
  instIds: string[]
): Promise<{ ok: boolean; data: Map<string, OkxPublicTickerRaw>; error?: string }> {
  const map = new Map<string, OkxPublicTickerRaw>();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${OKX_BASE_URL}/api/v5/market/tickers?instType=SPOT`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);

    if (!res.ok) {
      return { ok: false, data: map, error: `OKX tickers HTTP ${res.status}` };
    }

    const json = (await res.json()) as {
      code?: string;
      msg?: string;
      data?: Array<Record<string, string>>;
    };

    if (json.code !== '0' || !Array.isArray(json.data)) {
      return { ok: false, data: map, error: json.msg || 'OKX returned invalid ticker payload' };
    }

    const wanted = new Set(instIds);
    for (const row of json.data) {
      const id = row.instId;
      if (!id || !wanted.has(id)) continue;
      const last = Number(row.last);
      const open24h = Number(row.open24h) || last;
      const high24h = Number(row.high24h) || last;
      const low24h = Number(row.low24h) || last;
      const volCcy24h = Number(row.volCcy24h) || 0;
      const askPx = Number(row.askPx) || last;
      const bidPx = Number(row.bidPx) || last;
      if (Number.isFinite(last) && last > 0) {
        map.set(id, { instId: id, last, open24h, high24h, low24h, volCcy24h, askPx, bidPx });
      }
    }

    return { ok: map.size > 0, data: map };
  } catch (err) {
    return {
      ok: false,
      data: map,
      error: err instanceof Error ? err.message : 'Unable to reach OKX public market feed',
    };
  }
}

export async function fetchOkxCandles(
  instId: string,
  bar = '5m',
  limit = 60
): Promise<{ ok: boolean; candles: Candle[]; error?: string }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `${OKX_BASE_URL}/api/v5/market/candles?instId=${encodeURIComponent(
      instId
    )}&bar=${encodeURIComponent(bar)}&limit=${limit}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);

    if (!res.ok) {
      return { ok: false, candles: [], error: `OKX candles HTTP ${res.status}` };
    }

    const json = (await res.json()) as {
      code?: string;
      msg?: string;
      data?: string[][];
    };
    if (json.code !== '0' || !Array.isArray(json.data) || json.data.length === 0) {
      return { ok: false, candles: [], error: json.msg || 'No candles returned' };
    }

    const candles: Candle[] = json.data
      .map((row) => ({
        time: Number(row[0]),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[7] ?? row[5] ?? 0),
      }))
      .filter((c) => Number.isFinite(c.close) && c.close > 0)
      .sort((a, b) => a.time - b.time);

    return { ok: candles.length > 0, candles };
  } catch (err) {
    return {
      ok: false,
      candles: [],
      error: err instanceof Error ? err.message : 'Failed fetching OKX candles',
    };
  }
}

export async function fetchOkxMicrostructure(instId: string): Promise<OkxMicrostructure | null> {
  const swapId = `${instId}-SWAP`;

  const [booksJson, tradesJson, fundingJson, oiJson] = await Promise.all([
    fetchOkxJson<{
      code?: string;
      data?: Array<{ bids?: string[][]; asks?: string[][] }>;
    }>(`/api/v5/market/books?instId=${encodeURIComponent(instId)}&sz=25`),
    fetchOkxJson<{
      code?: string;
      data?: Array<{ px?: string; sz?: string; side?: string }>;
    }>(`/api/v5/market/trades?instId=${encodeURIComponent(instId)}&limit=100`),
    fetchOkxJson<{
      code?: string;
      data?: Array<{ fundingRate?: string }>;
    }>(`/api/v5/public/funding-rate?instId=${encodeURIComponent(swapId)}`, 3500),
    fetchOkxJson<{
      code?: string;
      data?: Array<{ oiCcy?: string; oi?: string }>;
    }>(`/api/v5/public/open-interest?instType=SWAP&instId=${encodeURIComponent(swapId)}`, 3500),
  ]);

  let bidDepthUsd = 0;
  let askDepthUsd = 0;
  let nearestBidWallPx = 0;
  let nearestBidWallUsd = 0;
  let nearestAskWallPx = 0;
  let nearestAskWallUsd = 0;

  const book = booksJson?.code === '0' ? booksJson.data?.[0] : undefined;
  if (book) {
    for (const row of book.bids ?? []) {
      const px = Number(row[0]);
      const qty = Number(row[1]);
      if (Number.isFinite(px) && Number.isFinite(qty)) {
        const usd = px * qty;
        bidDepthUsd += usd;
        if (usd > nearestBidWallUsd) {
          nearestBidWallUsd = usd;
          nearestBidWallPx = px;
        }
      }
    }
    for (const row of book.asks ?? []) {
      const px = Number(row[0]);
      const qty = Number(row[1]);
      if (Number.isFinite(px) && Number.isFinite(qty)) {
        const usd = px * qty;
        askDepthUsd += usd;
        if (usd > nearestAskWallUsd) {
          nearestAskWallUsd = usd;
          nearestAskWallPx = px;
        }
      }
    }
  }

  const totalBook = bidDepthUsd + askDepthUsd;
  const orderbookImbalancePct =
    totalBook > 0 ? Number((((bidDepthUsd - askDepthUsd) / totalBook) * 100).toFixed(1)) : 0;

  let takerBuyUsd = 0;
  let takerSellUsd = 0;
  if (tradesJson?.code === '0' && Array.isArray(tradesJson.data)) {
    for (const tr of tradesJson.data) {
      const px = Number(tr.px);
      const sz = Number(tr.sz);
      if (!Number.isFinite(px) || !Number.isFinite(sz)) continue;
      const usd = px * sz;
      if (tr.side === 'buy') takerBuyUsd += usd;
      else if (tr.side === 'sell') takerSellUsd += usd;
    }
  }

  const totalTrades = takerBuyUsd + takerSellUsd;
  const takerDeltaPct =
    totalTrades > 0 ? Number((((takerBuyUsd - takerSellUsd) / totalTrades) * 100).toFixed(1)) : 0;

  const rawFr = fundingJson?.code === '0' ? Number(fundingJson.data?.[0]?.fundingRate) : NaN;
  const fundingRatePct = Number.isFinite(rawFr) ? Number((rawFr * 100).toFixed(4)) : null;

  const rawOiCcy = oiJson?.code === '0' ? Number(oiJson.data?.[0]?.oiCcy) : NaN;
  const midPx = nearestBidWallPx > 0 ? nearestBidWallPx : nearestAskWallPx;
  const openInterestUsd =
    Number.isFinite(rawOiCcy) && midPx > 0 ? Math.round(rawOiCcy * midPx) : null;

  if (totalBook === 0 && totalTrades === 0) return null;

  return {
    instId,
    orderbookImbalancePct,
    bidDepthUsd: Math.round(bidDepthUsd),
    askDepthUsd: Math.round(askDepthUsd),
    nearestBidWallPx,
    nearestBidWallUsd: Math.round(nearestBidWallUsd),
    nearestAskWallPx,
    nearestAskWallUsd: Math.round(nearestAskWallUsd),
    takerDeltaPct,
    takerBuyUsd: Math.round(takerBuyUsd),
    takerSellUsd: Math.round(takerSellUsd),
    fundingRatePct,
    openInterestUsd,
    fetchedAt: Date.now(),
  };
}

export async function fetchOkxSwapInstrument(spotInstId: string): Promise<SwapInstrumentInfo | null> {
  const swapId = spotInstId.endsWith('-SWAP') ? spotInstId : `${spotInstId}-SWAP`;
  const cached = swapInstCache.get(swapId);
  if (cached && Date.now() - cached.fetchedAt < 1_800_000) {
    return cached;
  }

  const json = await fetchOkxJson<{
    code?: string;
    data?: Array<{ instId?: string; ctVal?: string; lotSz?: string; minSz?: string; tickSz?: string }>;
  }>(`/api/v5/public/instruments?instType=SWAP&instId=${encodeURIComponent(swapId)}`);

  const row = json?.code === '0' ? json.data?.[0] : undefined;
  if (!row) return null;
  const ctVal = Number(row.ctVal);
  if (!Number.isFinite(ctVal) || ctVal <= 0) return null;

  const info: SwapInstrumentInfo = {
    instId: swapId,
    ctVal,
    lotSz: row.lotSz || '1',
    minSz: row.minSz || '1',
    tickSz: row.tickSz || '0.01',
    fetchedAt: Date.now(),
  };
  swapInstCache.set(swapId, info);
  return info;
}

export async function fetchOkxAccountPosMode(
  creds: OkxCredentials
): Promise<'net_mode' | 'long_short_mode'> {
  if (cachedPosMode && cachedPosMode.key === creds.apiKey && Date.now() - cachedPosMode.fetchedAt < 300_000) {
    return cachedPosMode.mode;
  }
  const requestPath = '/api/v5/account/config';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${OKX_BASE_URL}${requestPath}`, {
      method: 'GET',
      headers: buildOkxHeaders(creds, 'GET', requestPath),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const json = (await res.json().catch(() => ({}))) as {
      code?: string;
      data?: Array<{ posMode?: string }>;
    };
    const mode = json.data?.[0]?.posMode === 'long_short_mode' ? 'long_short_mode' : 'net_mode';
    cachedPosMode = { mode, key: creds.apiKey, fetchedAt: Date.now() };
    return mode;
  } catch {
    return 'net_mode';
  }
}

export async function setOkxSwapLeverage(params: {
  creds: OkxCredentials;
  swapInstId: string;
  leverage: number;
  posMode: 'net_mode' | 'long_short_mode';
  side: 'LONG' | 'SHORT';
}): Promise<{ ok: boolean; message: string }> {
  const requestPath = '/api/v5/account/set-leverage';
  const bodyObj: Record<string, string> = {
    instId: params.swapInstId,
    lever: String(params.leverage),
    mgnMode: 'isolated',
  };
  if (params.posMode === 'long_short_mode') {
    bodyObj.posSide = params.side === 'LONG' ? 'long' : 'short';
  }
  const bodyString = JSON.stringify(bodyObj);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`${OKX_BASE_URL}${requestPath}`, {
      method: 'POST',
      headers: buildOkxHeaders(params.creds, 'POST', requestPath, bodyString),
      body: bodyString,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const json = (await res.json().catch(() => ({}))) as { code?: string; msg?: string };
    if (!res.ok || json.code !== '0') {
      return { ok: false, message: json.msg || `Set leverage failed (${res.status})` };
    }
    return { ok: true, message: `Leverage set to ${params.leverage}x` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed setting leverage' };
  }
}

export async function testOkxConnection(creds: OkxCredentials): Promise<{
  ok: boolean;
  message: string;
  balanceUsd?: number;
}> {
  if (!creds.apiKey || !creds.secretKey || !creds.passphrase) {
    return { ok: false, message: 'OKX API Key, Secret Key, and Passphrase are required.' };
  }

  const requestPath = '/api/v5/account/balance';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(`${OKX_BASE_URL}${requestPath}`, {
      method: 'GET',
      headers: buildOkxHeaders(creds, 'GET', requestPath),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const json = (await res.json().catch(() => ({}))) as {
      code?: string;
      msg?: string;
      data?: Array<{ totalEq?: string }>;
    };

    if (!res.ok || json.code !== '0') {
      return {
        ok: false,
        message: json.msg || `OKX authentication failed (HTTP ${res.status}, code ${json.code ?? 'n/a'})`,
      };
    }

    const totalEq = Number(json.data?.[0]?.totalEq ?? 0);
    return {
      ok: true,
      message: creds.simulated
        ? 'Connected to OKX Demo Futures & Spot API v5.'
        : 'Connected to OKX Live Futures & Spot API v5.',
      balanceUsd: Number.isFinite(totalEq) ? totalEq : 0,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Network error connecting to OKX API',
    };
  }
}

export async function placeOkxSwapMarketOrder(params: {
  creds: OkxCredentials;
  instId: string;
  side: 'LONG' | 'SHORT';
  sizeUsd: number;
  markPrice: number;
  leverage: number;
  stopLossPrice: number;
  takeProfitPrice: number;
}): Promise<{ ok: boolean; orderId?: string; swapInstId?: string; contracts?: string; message: string }> {
  const inst = await fetchOkxSwapInstrument(params.instId);
  if (!inst) {
    return { ok: false, message: `No OKX SWAP contract found for ${params.instId}` };
  }

  const posMode = await fetchOkxAccountPosMode(params.creds);
  const levRes = await setOkxSwapLeverage({
    creds: params.creds,
    swapInstId: inst.instId,
    leverage: params.leverage,
    posMode,
    side: params.side,
  });
  if (!levRes.ok) {
    return { ok: false, message: `OKX ${params.leverage}x leverage rejected: ${levRes.message}` };
  }

  const rawContracts = params.sizeUsd / (params.markPrice * inst.ctVal);
  const minContracts = Number(inst.minSz);
  const minUsd = minContracts * inst.ctVal * params.markPrice;
  if (rawContracts < minContracts && minUsd > params.sizeUsd * 1.4) {
    return {
      ok: false,
      message: `Order $${params.sizeUsd.toFixed(0)} below OKX min contract ($${minUsd.toFixed(0)}) for ${inst.instId}`,
    };
  }

  const sz = quantizeStep(Math.max(rawContracts, minContracts), inst.lotSz, 'floor');
  const tpTriggerPx = quantizeStep(params.takeProfitPrice, inst.tickSz, 'round');
  const slTriggerPx = quantizeStep(params.stopLossPrice, inst.tickSz, 'round');

  const requestPath = '/api/v5/trade/order';
  const bodyObj: Record<string, unknown> = {
    instId: inst.instId,
    tdMode: 'isolated',
    side: params.side === 'LONG' ? 'buy' : 'sell',
    ordType: 'market',
    sz,
    attachAlgoOrds: [
      {
        tpTriggerPx,
        tpOrdPx: '-1',
        tpTriggerPxType: 'last',
        slTriggerPx,
        slOrdPx: '-1',
        slTriggerPxType: 'last',
      },
    ],
  };

  if (posMode === 'long_short_mode') {
    bodyObj.posSide = params.side === 'LONG' ? 'long' : 'short';
  }

  const bodyString = JSON.stringify(bodyObj);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${OKX_BASE_URL}${requestPath}`, {
      method: 'POST',
      headers: buildOkxHeaders(params.creds, 'POST', requestPath, bodyString),
      body: bodyString,
      signal: controller.signal,
    });
    clearTimeout(timer);

    const json = (await res.json().catch(() => ({}))) as {
      code?: string;
      msg?: string;
      data?: Array<{ ordId?: string; sCode?: string; sMsg?: string }>;
    };

    const first = json.data?.[0];
    if (!res.ok || json.code !== '0' || (first && first.sCode && first.sCode !== '0')) {
      return {
        ok: false,
        message: first?.sMsg || json.msg || `OKX SWAP order rejected (HTTP ${res.status})`,
      };
    }

    return {
      ok: true,
      orderId: first?.ordId,
      swapInstId: inst.instId,
      contracts: sz,
      message: `OKX ${params.leverage}x ${params.side} ${inst.instId} (${sz} cts) filled`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Network error submitting OKX SWAP order',
    };
  }
}

export async function closeOkxSwapPosition(params: {
  creds: OkxCredentials;
  instId: string;
  side: 'LONG' | 'SHORT';
}): Promise<{ ok: boolean; message: string }> {
  const swapId = params.instId.endsWith('-SWAP') ? params.instId : `${params.instId}-SWAP`;
  const posMode = await fetchOkxAccountPosMode(params.creds);
  const requestPath = '/api/v5/trade/close-position';
  const bodyObj: Record<string, string> = {
    instId: swapId,
    mgnMode: 'isolated',
  };
  if (posMode === 'long_short_mode') {
    bodyObj.posSide = params.side === 'LONG' ? 'long' : 'short';
  }
  const bodyString = JSON.stringify(bodyObj);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${OKX_BASE_URL}${requestPath}`, {
      method: 'POST',
      headers: buildOkxHeaders(params.creds, 'POST', requestPath, bodyString),
      body: bodyString,
      signal: controller.signal,
    });
    clearTimeout(timer);

    const json = (await res.json().catch(() => ({}))) as {
      code?: string;
      msg?: string;
      data?: Array<{ instId?: string }>;
    };

    if (!res.ok || (json.code !== '0' && json.code !== '51023')) {
      return {
        ok: false,
        message: json.msg || `OKX close-position failed (HTTP ${res.status}, code ${json.code ?? 'n/a'})`,
      };
    }

    return {
      ok: true,
      message:
        json.code === '51023'
          ? `Position already closed on OKX (${swapId}).`
          : `Closed ${swapId} on OKX.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Network error closing OKX position',
    };
  }
}
