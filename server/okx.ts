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

export const WATCH_PAIRS: WatchPairDef[] = [
  { instId: 'BTC-USDT', symbol: 'BTC', color: '#F59E0B', basePrice: 94250, volScale: 0.02 },
  { instId: 'ETH-USDT', symbol: 'ETH', color: '#6366F1', basePrice: 3285, volScale: 0.025 },
  { instId: 'SOL-USDT', symbol: 'SOL', color: '#0EA96B', basePrice: 214, volScale: 0.035 },
  { instId: 'XRP-USDT', symbol: 'XRP', color: '#0891B2', basePrice: 2.38, volScale: 0.03 },
  { instId: 'DOGE-USDT', symbol: 'DOGE', color: '#D97706', basePrice: 0.38, volScale: 0.04 },
  { instId: 'SUI-USDT', symbol: 'SUI', color: '#0284C7', basePrice: 4.12, volScale: 0.04 },
  { instId: 'PEPE-USDT', symbol: 'PEPE', color: '#16A34A', basePrice: 0.00002, volScale: 0.05 },
  { instId: 'LINK-USDT', symbol: 'LINK', color: '#2563EB', basePrice: 23, volScale: 0.03 },
  { instId: 'AVAX-USDT', symbol: 'AVAX', color: '#E11D48', basePrice: 42, volScale: 0.035 },
  { instId: 'ARB-USDT', symbol: 'ARB', color: '#7C3AED', basePrice: 0.94, volScale: 0.04 },
  { instId: 'NEAR-USDT', symbol: 'NEAR', color: '#00C08B', basePrice: 5.5, volScale: 0.035 },
  { instId: 'ADA-USDT', symbol: 'ADA', color: '#0033AD', basePrice: 0.95, volScale: 0.03 },
  { instId: 'TON-USDT', symbol: 'TON', color: '#0098EA', basePrice: 5.8, volScale: 0.03 },
  { instId: 'LTC-USDT', symbol: 'LTC', color: '#345D9D', basePrice: 105, volScale: 0.025 },
  { instId: 'SHIB-USDT', symbol: 'SHIB', color: '#FFA409', basePrice: 0.000025, volScale: 0.05 },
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
  bar = '1m',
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
