import { useEffect, useRef, useState } from 'react';
import type { Candle, Position, TradeRecord } from '../types';
import { formatPrice, formatShortTime } from '../utils/format';

interface CandleChartProps {
  candles: Candle[];
  position?: Position;
  trades: TradeRecord[];
  instId: string;
  currentPrice: number;
}

export function CandleChart({ candles, position, trades, instId, currentPrice }: CandleChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 760, height: 270 });
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 100 && rect.height > 100) {
        setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || candles.length === 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size.width * dpr;
    canvas.height = size.height * dpr;
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const w = size.width;
    const h = size.height;
    const padLeft = 10;
    const padRight = 78;
    const padTop = 18;
    const padBottom = 26;
    const chartW = w - padLeft - padRight;
    const chartH = h - padTop - padBottom;
    const volH = chartH * 0.16;
    const priceH = chartH - volH - 6;

    ctx.clearRect(0, 0, w, h);

    let minP = Math.min(...candles.map((c) => c.low));
    let maxP = Math.max(...candles.map((c) => c.high));
    if (position) {
      minP = Math.min(minP, position.entryPrice, position.stopLossPrice);
      maxP = Math.max(maxP, position.entryPrice, position.takeProfitPrice);
    }
    const span = Math.max(maxP - minP, currentPrice * 0.002);
    minP -= span * 0.09;
    maxP += span * 0.09;
    const range = maxP - minP;

    const yFor = (p: number) => padTop + ((maxP - p) / range) * priceH;
    const maxVol = Math.max(...candles.map((c) => c.volume), 1);
    const stepX = chartW / candles.length;
    const bodyW = Math.max(2.5, Math.min(10, stepX * 0.62));

    ctx.strokeStyle = 'rgba(34, 211, 238, 0.09)';
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'left';
    const gridLines = 5;
    for (let i = 0; i <= gridLines; i++) {
      const p = maxP - (range * i) / gridLines;
      const y = Math.round(yFor(p)) + 0.5;
      ctx.beginPath();
      ctx.setLineDash([2, 4]);
      ctx.moveTo(padLeft, y);
      ctx.lineTo(w - padRight, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillText(formatPrice(p), w - padRight + 6, y + 3);
    }

    candles.forEach((c, i) => {
      const x = padLeft + i * stepX + stepX / 2;
      const vh = (c.volume / maxVol) * volH;
      const isUp = c.close >= c.open;
      ctx.fillStyle = isUp ? 'rgba(16, 185, 129, 0.28)' : 'rgba(244, 63, 94, 0.26)';
      ctx.fillRect(x - bodyW / 2, padTop + chartH - vh, bodyW, vh);
    });

    candles.forEach((c, i) => {
      const x = padLeft + i * stepX + stepX / 2;
      const isUp = c.close >= c.open;
      const color = isUp ? '#10B981' : '#F43F5E';

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(x, yFor(c.high));
      ctx.lineTo(x, yFor(c.low));
      ctx.stroke();

      const topY = yFor(Math.max(c.open, c.close));
      const botY = yFor(Math.min(c.open, c.close));
      const bh = Math.max(1.5, botY - topY);
      ctx.fillStyle = color;
      ctx.fillRect(x - bodyW / 2, topY, bodyW, bh);
    });

    const pairTrades = trades.filter((t) => t.instId === instId).slice(0, 12);
    pairTrades.forEach((tr) => {
      const idx = candles.findIndex((c) => Math.abs(c.time - tr.closedAt) < 300_000);
      if (idx === -1) return;
      const x = padLeft + idx * stepX + stepX / 2;
      const y = yFor(tr.exitPrice);
      ctx.fillStyle = tr.win ? '#10B981' : '#F43F5E';
      ctx.beginPath();
      ctx.arc(x, y, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#05070B';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });

    if (position) {
      const drawLevel = (price: number, color: string, label: string, dashed = true) => {
        const y = Math.round(yFor(price)) + 0.5;
        if (y < padTop || y > padTop + priceH) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        if (dashed) ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(w - padRight, y);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = color;
        ctx.fillRect(padLeft + 4, y - 9, 44, 14);
        ctx.fillStyle = '#05070B';
        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        ctx.fillText(label, padLeft + 8, y + 1);
      };

      drawLevel(position.takeProfitPrice, '#10B981', 'TP');
      drawLevel(position.stopLossPrice, '#F43F5E', 'SL');
      drawLevel(position.entryPrice, '#F59E0B', 'ENTRY', false);
    }

    const liveY = Math.round(yFor(currentPrice)) + 0.5;
    const isBull = candles.length > 1 ? currentPrice >= candles[0].open : true;
    const liveColor = isBull ? '#22D3EE' : '#F43F5E';
    ctx.strokeStyle = liveColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(padLeft, liveY);
    ctx.lineTo(w - padRight, liveY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = liveColor;
    ctx.fillRect(w - padRight + 2, liveY - 9, padRight - 6, 18);
    ctx.fillStyle = '#05070B';
    ctx.font = 'bold 10px "JetBrains Mono", monospace';
    ctx.fillText(formatPrice(currentPrice), w - padRight + 6, liveY + 3.5);

    ctx.fillStyle = '#64748B';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    const labelStep = Math.max(1, Math.floor(candles.length / 6));
    for (let i = 0; i < candles.length; i += labelStep) {
      const x = padLeft + i * stepX + stepX / 2;
      ctx.fillText(formatShortTime(candles[i].time), x, h - 8);
    }

    if (hoverIdx !== null && candles[hoverIdx]) {
      const x = padLeft + hoverIdx * stepX + stepX / 2;
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + chartH);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [candles, size, position, trades, instId, currentPrice, hoverIdx]);

  const updateHoverFromClientX = (clientX: number, target: HTMLDivElement) => {
    const rect = target.getBoundingClientRect();
    const x = clientX - rect.left - 10;
    const chartW = Math.max(1, rect.width - 88);
    const idx = Math.floor((x / chartW) * candles.length);
    if (idx >= 0 && idx < candles.length) setHoverIdx(idx);
    else setHoverIdx(null);
  };

  const hoveredCandle = hoverIdx !== null ? candles[hoverIdx] : candles[candles.length - 1];

  return (
    <div className="relative flex flex-col w-full h-full">
      {hoveredCandle && (
        <div className="flex flex-wrap items-center gap-3 px-4 pb-1 font-mono text-[11px] tabular-nums text-[#7C8EA6]">
          <span className="text-[#22D3EE]">{formatShortTime(hoveredCandle.time)}</span>
          <span>
            O <strong className="text-[#E6EDF5]">{formatPrice(hoveredCandle.open)}</strong>
          </span>
          <span>
            H <strong className="text-[#10B981]">{formatPrice(hoveredCandle.high)}</strong>
          </span>
          <span>
            L <strong className="text-[#F43F5E]">{formatPrice(hoveredCandle.low)}</strong>
          </span>
          <span>
            C{' '}
            <strong
              className={hoveredCandle.close >= hoveredCandle.open ? 'text-[#10B981]' : 'text-[#F43F5E]'}
            >
              {formatPrice(hoveredCandle.close)}
            </strong>
          </span>
          <span className="ml-auto text-[#64748B]">VOL {hoveredCandle.volume.toFixed(0)}</span>
        </div>
      )}

      <div
        ref={containerRef}
        style={{ touchAction: 'pan-y' }}
        className="relative flex-1 w-full min-h-[245px] cursor-crosshair"
        onMouseMove={(e) => updateHoverFromClientX(e.clientX, e.currentTarget)}
        onMouseLeave={() => setHoverIdx(null)}
        onTouchStart={(e) => {
          if (e.touches[0]) updateHoverFromClientX(e.touches[0].clientX, e.currentTarget);
        }}
        onTouchMove={(e) => {
          if (e.touches[0]) updateHoverFromClientX(e.touches[0].clientX, e.currentTarget);
        }}
        onTouchEnd={() => setHoverIdx(null)}
      >
        <canvas ref={canvasRef} className="block w-full h-full" />
      </div>
    </div>
  );
}
