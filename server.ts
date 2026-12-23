import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { TradingDeskEngine } from './server/engine.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const app = express();
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

// Minimal protective response headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const engine = new TradingDeskEngine();

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, uptimeSec: Math.floor(process.uptime()) });
});

app.get('/api/state', (_req: Request, res: Response) => {
  res.json(engine.getState());
});

// Real-time Server-Sent Events stream for smooth zero-flicker dashboard updates
app.get('/api/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (payload: unknown) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  send(engine.getState());
  const unsubscribe = engine.subscribe((state) => send(state));
  const keepAlive = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 15_000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

app.post('/api/bot/toggle', (req: Request, res: Response) => {
  const { running } = req.body as { running?: unknown };
  if (typeof running !== 'boolean') {
    res.status(400).json({ ok: false, error: 'Boolean field "running" is required.' });
    return;
  }
  engine.setRunning(running);
  res.json({ ok: true, running });
});

app.post('/api/bot/scan', async (req: Request, res: Response) => {
  const { instId } = (req.body ?? {}) as { instId?: unknown };
  const target = typeof instId === 'string' && instId.trim() ? instId.trim() : undefined;
  try {
    const engineAny = engine as unknown as Record<string, unknown>;
    const scanFn =
      typeof engineAny.runScanCycle === 'function'
        ? (engineAny.runScanCycle as (pair?: string) => Promise<unknown> | unknown)
        : null;

    if (!scanFn) {
      res.status(500).json({ ok: false, error: 'runScanCycle not found on engine' });
      return;
    }

    await scanFn.call(engine, target);
    res.json({ ok: true, state: engine.getState() });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error });
  }
});
    const latestFeed = Array.isArray((state as { feed?: Array<{ title?: string; detail?: string }> }).feed)
      ? (state as { feed: Array<{ title?: string; detail?: string }> }).feed[0]
      : undefined;
    res.json({
      ok: true,
      message: latestFeed?.title || `Scan completed for ${target ?? 'active pair'}.`,
      detail: latestFeed?.detail ?? null,
      result: result ?? null,
      state,
    });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.error('[api/bot/scan] failed:', error);
    res.status(500).json({ ok: false, error });
  }
});

app.post('/api/bot/reset', (req: Request, res: Response) => {
  const { startingCapital } = (req.body ?? {}) as { startingCapital?: unknown };
  const cap = startingCapital !== undefined ? Number(startingCapital) : undefined;
  engine.resetPaperAccount(cap);
  res.json({ ok: true, state: engine.getState() });
});

app.post('/api/pair/select', (req: Request, res: Response) => {
  const { instId } = (req.body ?? {}) as { instId?: unknown };
  if (typeof instId !== 'string' || !instId.trim()) {
    res.status(400).json({ ok: false, error: 'Valid instId is required.' });
    return;
  }
  engine.setSelectedPair(instId.trim());
  res.json({ ok: true });
});

app.post('/api/trade/manual', async (req: Request, res: Response) => {
  const { instId, side } = (req.body ?? {}) as { instId?: unknown; side?: unknown };
  if (typeof instId !== 'string' || (side !== 'LONG' && side !== 'SHORT')) {
    res.status(400).json({ ok: false, error: 'Valid instId and side (LONG | SHORT) are required.' });
    return;
  }
  const result = await engine.openPosition({
    instId: instId.trim(),
    side,
    source: 'Manual',
    confidence: 100,
    reason: `Manual desk ${side} order`,
  });
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/position/close', async (req: Request, res: Response) => {
  const { positionId } = (req.body ?? {}) as { positionId?: unknown };
  if (typeof positionId !== 'string' || !positionId.trim()) {
    res.status(400).json({ ok: false, error: 'positionId is required.' });
    return;
  }
  const result = await engine.closePosition(positionId.trim(), 'MANUAL');
  res.status(result.ok ? 200 : 400).json(result);
});

app.put('/api/config/risk', (req: Request, res: Response) => {
  const patch = req.body && typeof req.body === 'object' ? req.body : {};
  const updated = engine.updateRiskConfig(patch);
  res.json({ ok: true, risk: updated });
});

app.post('/api/config/okx', (req: Request, res: Response) => {
  const { apiKey, secretKey, passphrase, simulated } = (req.body ?? {}) as {
    apiKey?: unknown;
    secretKey?: unknown;
    passphrase?: unknown;
    simulated?: unknown;
  };
  if (
    typeof apiKey !== 'string' ||
    typeof secretKey !== 'string' ||
    typeof passphrase !== 'string' ||
    !apiKey.trim() ||
    !secretKey.trim() ||
    !passphrase.trim()
  ) {
    res.status(400).json({ ok: false, error: 'API key, secret key, and passphrase are all required.' });
    return;
  }
  engine.setOkxCredentials({
    apiKey,
    secretKey,
    passphrase,
    simulated: simulated !== false,
  });
  res.json({ ok: true, credentials: engine.getState().credentials });
});

app.delete('/api/config/okx', (_req: Request, res: Response) => {
  engine.clearOkxCredentials();
  res.json({ ok: true, credentials: engine.getState().credentials });
});

app.post('/api/config/okx/test', async (_req: Request, res: Response) => {
  const result = await engine.testOkx();
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/config/telegram', (req: Request, res: Response) => {
  const { botToken, chatId } = (req.body ?? {}) as { botToken?: unknown; chatId?: unknown };
  if (typeof botToken !== 'string' || typeof chatId !== 'string' || !botToken.trim() || !chatId.trim()) {
    res.status(400).json({ ok: false, error: 'Telegram botToken and chatId are required.' });
    return;
  }
  engine.setTelegramCredentials({ botToken, chatId });
  res.json({ ok: true, credentials: engine.getState().credentials });
});

app.delete('/api/config/telegram', (_req: Request, res: Response) => {
  engine.clearTelegramCredentials();
  res.json({ ok: true, credentials: engine.getState().credentials });
});

app.post('/api/config/telegram/test', async (_req: Request, res: Response) => {
  const result = await engine.testTelegram();
  res.status(result.ok ? 200 : 400).json(result);
});

async function bootstrap() {
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OKX AI Bot Trading Desk listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
