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
  orderbookImbalancePct: number; // -100 (ask heavy) to +100 (bid heavy)
  bidDepthUsd: number;
  askDepthUsd: number;
  nearestBidWallPx: number;
  nearestBidWallUsd: number;
  nearestAskWallPx: number;
  nearestAskWallUsd: number;
  takerDeltaPct: number; // -100 (sell aggressive) to +100 (buy aggressive)
  takerBuyUsd: number;
  takerSellUsd: number;
  fundingRatePct: number | null; // e.g. 0.01 = 0.01% per 8h
  openInterestUsd: number | null;
  fetchedAt: number;
}

export const WATCH_PAIRS: WatchPairDef[] = [
  { instId: 'BTC-USDT', symbol: 'BTC', color: '#F59E0B', basePrice: 94250, volScale: 0.02 },
  { instId: 'ETH-USDT', symbol: 'ETH', color: '#6366F1', basePrice: 3285, volScale: 0.025 },
  { instId: 'SOL-USDT', symbol: 'SOL', color: '#0EA5E9', basePrice: 214, volScale: 0.035 },
  { instId: 'SUI-USDT', symbol: 'SUI', color: '#38BDF8', basePrice: 4.12, volScale: 0.04 },
  { instId: 'AVAX-USDT', symbol: 'AVAX', color: '#E11D48', basePrice: 42, volScale: 0.035 },
  { instId: 'ADA-USDT', symbol: 'ADA', color: '#0033AD', basePrice: 0.95, volScale: 0.03 },
  { instId: 'ALGO-USDT', symbol: 'ALGO', color: '#0EA5A4', basePrice: 0.42, volScale: 0.035 },
  { instId: 'ARB-USDT', symbol: 'ARB', color: '#7C3AED', basePrice: 0.94, volScale: 0.04 },
  { instId: 'APT-USDT', symbol: 'APT', color: '#14B8A6', basePrice: 10.5, volScale: 0.04 },
  { instId: 'FIL-USDT', symbol: 'FIL', color: '#0090FF', basePrice: 5.8, volScale: 0.038 },
  { instId: 'AI-USDT', symbol: 'AI', color: '#8B5CF6', basePrice: 0.65, volScale: 0.045 },
  { instId: 'AIXBT-USDT', symbol: 'AIXBT', color: '#06B6D4', basePrice: 0.48, volScale: 0.05 },
  { instId: 'ACT-USDT', symbol: 'ACT', color: '#F97316', basePrice: 0.35, volScale: 0.05 },
  { instId: 'AAVE-USDT', symbol: 'AAVE', color: '#B6509E', basePrice: 280, volScale: 0.03 },
  { instId: 'ENA-USDT', symbol: 'ENA', color: '#111827', basePrice: 0.85, volScale: 0.045 },
  { instId: '1INCH-USDT', symbol: '1INCH', color: '#1B314F', basePrice: 0.38, volScale: 0.035 },
  { instId: 'CFG-USDT', symbol: 'CFG', color: '#4F46E5', basePrice: 0.45, volScale: 0.04 },
  { instId: 'CFX-USDT', symbol: 'CFX', color: '#0F766E', basePrice: 0.18, volScale: 0.04 },
  { instId: 'XRP-USDT', symbol: 'XRP', color: '#0099F7', basePrice: 2.38, volScale: 0.03 },
  { instId: 'BCH-USDT', symbol: 'BCH', color: '#8DC351', basePrice: 460, volScale: 0.025 },
  { instId: 'ETC-USDT', symbol: 'ETC', color: '#328332', basePrice: 28, volScale: 0.028 },
  { instId: 'AR-USDT', symbol: 'AR', color: '#222222', basePrice: 22, volScale: 0.04 },
  { instId: 'APE-USDT', symbol: 'APE', color: '#0054F9', basePrice: 1.25, volScale: 0.045 },
  { instId: 'AXS-USDT', symbol: 'AXS', color: '#0055D5', basePrice: 7.4, volScale: 0.04 },
  { instId: 'DOGE-USDT', symbol: 'DOGE', color: '#D97706', basePrice: 0.38, volScale: 0.04 },
  { instId: 'BONK-USDT', symbol: 'BONK', color: '#F59E0B', basePrice: 0.000035, volScale: 0.05 },
  { instId: 'BOME-USDT', symbol: 'BOME', color: '#EAB308', basePrice: 0.0075, volScale: 0.05 },
  { instId: 'XAUT-USDT', symbol: 'XAUT', color: '#CA8A04', basePrice: 2650, volScale: 0.012 },
  { instId: 'PAXG-USDT', symbol: 'PAXG', color: '#D4AF37', basePrice: 2650, volScale: 0.012 },
  { instId: 'AEVO-USDT', symbol: 'AEVO', color: '#64748B', basePrice: 0.42, volScale: 0.045 },
];

const OKX_BASE_URL = 'https://www.okx.com';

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
        ? 'Connected to OKX Demo Trading API v5.'
        : 'Connected to OKX Live Trading API v5.',
      balanceUsd: Number.isFinite(totalEq) ? totalEq : 0,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Network error connecting to OKX API',
    };
  }
}

export async function placeOkxSpotMarketOrder(params: {
  creds: OkxCredentials;
  instId: string;
  side: 'buy' | 'sell';
  size: string;
  tgtCcy?: 'quote_ccy' | 'base_ccy';
}): Promise<{ ok: boolean; orderId?: string; message: string }> {
  const requestPath = '/api/v5/trade/order';
  const bodyObj = {
    instId: params.instId,
    tdMode: 'cash',
    side: params.side,
    ordType: 'market',
    sz: params.size,
    tgtCcy: params.tgtCcy ?? (params.side === 'buy' ? 'quote_ccy' : 'base_ccy'),
  };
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
        message: first?.sMsg || json.msg || `OKX order rejected (HTTP ${res.status})`,
      };
    }

    return {
      ok: true,
      orderId: first?.ordId,
      message: `OKX ${params.side.toUpperCase()} order filled (${first?.ordId ?? 'ok'}).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Network error submitting OKX order',
    };
  }
}
