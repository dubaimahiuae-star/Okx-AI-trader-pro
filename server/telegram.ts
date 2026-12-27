export interface TelegramConfig {
  botToken: string;
  chatId: string;
  source: 'env' | 'session' | 'none';
}

export function maskSecret(value: string, visibleTail = 4): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= visibleTail) return '••••';
  return `••••${trimmed.slice(-visibleTail)}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function sendTelegramAlert(
  config: TelegramConfig,
  htmlBody: string
): Promise<{ ok: boolean; status: 'sent' | 'failed' | 'unconfigured'; message: string }> {
  if (!config.botToken || !config.chatId) {
    return {
      ok: false,
      status: 'unconfigured',
      message: 'Telegram Bot Token or Chat ID is not configured.',
    };
  }

  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(config.botToken)}/sendMessage`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: config.chatId,
        text: htmlBody,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };

    if (!res.ok || !payload.ok) {
      return {
        ok: false,
        status: 'failed',
        message: payload.description || `Telegram API returned HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      status: 'sent',
      message: 'Delivered to Telegram',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error sending Telegram message';
    return {
      ok: false,
      status: 'failed',
      message,
    };
  }
}

export function formatTradeOpenMessage(params: {
  mode: string;
  symbol: string;
  side: string;
  price: number;
  sizeUsd: number;
  leverage: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  confidence: number;
  source: string;
  reason: string;
}): string {
  const sideTag = params.side === 'LONG' ? 'BUY / LONG' : 'SELL / SHORT';
  return [
    `<b>OKX AI Trading Desk — ${escapeHtml(sideTag)}</b>`,
    `Mode: <code>${escapeHtml(params.mode.toUpperCase())}</code>`,
    `Pair: <b>${escapeHtml(params.symbol)}</b>`,
    `Entry: <code>$${params.price.toFixed(params.price >= 100 ? 2 : params.price >= 1 ? 4 : 6)}</code>`,
    `Size: <code>$${params.sizeUsd.toFixed(2)}</code> (${params.leverage}x)`,
    `TP / SL: <code>$${params.takeProfitPrice.toFixed(params.price >= 100 ? 2 : params.price >= 1 ? 4 : 6)}</code> / <code>$${params.stopLossPrice.toFixed(params.price >= 100 ? 2 : params.price >= 1 ? 4 : 6)}</code>`,
    `Engine: ${escapeHtml(params.source)} (${Math.round(params.confidence)}% conf)`,
    `Thesis: ${escapeHtml(params.reason)}`,
  ].join('\n');
}

export function formatTradeCloseMessage(params: {
  mode: string;
  symbol: string;
  side: string;
  entryPrice: number;
  exitPrice: number;
  pnlUsd: number;
  pnlPct: number;
  exitReason: string;
  equity: number;
  winRatePct: number;
  maxDrawdownPct: number;
}): string {
  const sign = params.pnlUsd >= 0 ? '+' : '';
  const outcome = params.pnlUsd >= 0 ? 'WIN' : 'LOSS';
  const fmt = (n: number) => n.toFixed(n >= 100 ? 2 : n >= 1 ? 4 : 6);
  return [
    `<b>OKX AI Trading Desk — CLOSED (${outcome})</b>`,
    `Mode: <code>${escapeHtml(params.mode.toUpperCase())}</code> · Exit: <code>${escapeHtml(params.exitReason)}</code>`,
    `Pair: <b>${escapeHtml(params.symbol)}</b> (${escapeHtml(params.side)})`,
    `Entry → Exit: <code>$${fmt(params.entryPrice)}</code> → <code>$${fmt(params.exitPrice)}</code>`,
    `Realized PnL: <b>${sign}$${params.pnlUsd.toFixed(2)} (${sign}${params.pnlPct.toFixed(2)}%)</b>`,
    `Equity: <code>$${params.equity.toFixed(2)}</code> · Win Rate: <code>${params.winRatePct.toFixed(1)}%</code> · Max DD: <code>${params.maxDrawdownPct.toFixed(2)}%</code>`,
  ].join('\n');
}
