import { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { Candle, Position, TradeRecord } from '../types';
import { formatPrice, formatShortTime } from '../utils/format';

interface CandleChartProps {
  candles: Candle[];
  position?: Position;
  trades: TradeRecord[];
  instId: string;
  currentPrice: number;
}

type IndicatorKey = 'vwap' | 'ema' | 'ob' | 'fvg' | 'sweep' | 'poc' | 'cvd';

function calcEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function CandleChart({ candles, position, trades, instId, currentPrice }: CandleChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 760, height: 290 });
  const [hoverLocalIdx, setHoverLocalIdx] = useState<number | null>(null);

  const [visibleCount, setVisibleCount] = useState<number>(42);
  const [panOffset, setPanOffset] = useState<number>(0);
  const [touchMode, setTouchMode] = useState<'pan' | 'crosshair'>('pan');

  const [indicators, setIndicators] = useState<Record<IndicatorKey, boolean>>({
    vwap: true,
    ema: true,
    ob: true,
    fvg: false,
    sweep: true,
    poc: false,
    cvd: true,
  });

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startPan: number;
    moved: boolean;
    pinchStartDist: number;
    pinchStartCount: number;
  }>({
    active: false,
    startX: 0,
    startPan: 0,
    moved: false,
    pinchStartDist: 0,
    pinchStartCount: 42,
  });

  useEffect(() => {
    setPanOffset(0);
    setHoverLocalIdx(null);
  }, [instId]);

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

  const maxCount = Math.max(16, candles.length);
  const clampedCount = Math.min(maxCount, Math.max(14, visibleCount));
  const maxPan = Math.max(0, candles.length - clampedCount);
  const clampedPan = Math.min(maxPan, Math.max(0, panOffset));
  const endIdx = candles.length - clampedPan;
  const startIdx = Math.max(0, endIdx - clampedCount);
  const visibleCandles = useMemo(
    () => candles.slice(startIdx, endIdx),
    [candles, startIdx, endIdx]
  );

  const overlayData = useMemo(() => {
    const n = candles.length;
    if (n === 0) {
      return {
        vwapSeries: [] as number[],
        ema9: [] as number[],
        ema21: [] as number[],
        ema50: [] as number[],
        cvdSeries: [] as number[],
        obs: [] as Array<{ startIdx: number; low: number; high: number; bull: boolean }>,
        fvgs: [] as Array<{ startIdx: number; low: number; high: number; bull: boolean }>,
        bsl: 0,
        ssl: 0,
        sweeps: [] as Array<{ idx: number; price: number; bull: boolean }>,
        poc: 0,
      };
    }

    const closes = candles.map((c) => c.close);
    const ema9 = calcEmaSeries(closes, 9);
    const ema21 = calcEmaSeries(closes, 21);
    const ema50 = calcEmaSeries(closes, Math.min(50, n));

    // Rolling VWAP series
    const vwapSeries: number[] = [];
    let tpVolSum = 0;
    let volSum = 0;
    for (const c of candles) {
      const typical = (c.high + c.low + c.close) / 3;
      tpVolSum += typical * c.volume;
      volSum += c.volume;
      vwapSeries.push(volSum > 0 ? tpVolSum / volSum : c.close);
    }

    let trSum = 0;
    const atrWin = Math.min(14, n - 1);
    for (let i = Math.max(1, n - atrWin); i < n; i++) {
      const c = candles[i];
      const p = candles[i - 1];
      trSum += Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    }
    const atr = atrWin > 0 ? trSum / atrWin : (closes[n - 1] ?? 1) * 0.004;

    const obs: Array<{ startIdx: number; low: number; high: number; bull: boolean }> = [];
    for (let i = Math.max(1, n - 32); i < n - 1; i++) {
      const ob = candles[i];
      const disp = candles[i + 1];
      if (ob.open > ob.close && disp.close - disp.open >= atr * 1.15 && disp.close > ob.high) {
        obs.push({ startIdx: i, low: ob.low, high: ob.high, bull: true });
      } else if (ob.close > ob.open && disp.open - disp.close >= atr * 1.15 && disp.close < ob.low) {
        obs.push({ startIdx: i, low: ob.low, high: ob.high, bull: false });
      }
    }

    const fvgs: Array<{ startIdx: number; low: number; high: number; bull: boolean }> = [];
    for (let i = Math.max(2, n - 24); i < n; i++) {
      const c2 = candles[i - 2];
      const c0 = candles[i];
      if (c0.low > c2.high) {
        fvgs.push({ startIdx: i - 2, low: c2.high, high: c0.low, bull: true });
      } else if (c0.high < c2.low) {
        fvgs.push({ startIdx: i - 2, low: c0.high, high: c2.low, bull: false });
      }
    }

    const lookback = candles.slice(Math.max(0, n - 30), Math.max(1, n - 3));
    const bsl = lookback.length ? Math.max(...lookback.map((c) => c.high)) : candles[n - 1].high;
    const ssl = lookback.length ? Math.min(...lookback.map((c) => c.low)) : candles[n - 1].low;
    const sweeps: Array<{ idx: number; price: number; bull: boolean }> = [];
    for (let i = Math.max(4, n - 12); i < n; i++) {
      const c = candles[i];
      if (c.low < ssl && c.close > ssl) sweeps.push({ idx: i, price: c.low, bull: true });
      if (c.high > bsl && c.close < bsl) sweeps.push({ idx: i, price: c.high, bull: false });
    }

    const minLow = Math.min(...candles.map((c) => c.low));
    const maxHigh = Math.max(...candles.map((c) => c.high));
    const bins = 16;
    const step = Math.max((maxHigh - minLow) / bins, (closes[n - 1] ?? 1) * 0.0001);
    const volBins = new Array<number>(bins).fill(0);
    for (const c of candles) {
      const idx = Math.min(bins - 1, Math.max(0, Math.floor((c.close - minLow) / step)));
      volBins[idx] += c.volume;
    }
    let maxBin = 0;
    for (let i = 1; i < bins; i++) {
      if (volBins[i] > volBins[maxBin]) maxBin = i;
    }
    const poc = minLow + (maxBin + 0.5) * step;

    const cvdSeries: number[] = [];
    let cum = 0;
    for (const c of candles) {
      const rng = Math.max(c.high - c.low, c.close * 1e-6);
      const pressure = ((2 * c.close - c.high - c.low) / rng) * c.volume;
      cum += pressure;
      cvdSeries.push(cum);
    }

    return {
      vwapSeries,
      ema9,
      ema21,
      ema50,
      cvdSeries,
      obs: obs.slice(-4),
      fvgs: fvgs.slice(-4),
      bsl,
      ssl,
      sweeps,
      poc,
    };
  }, [candles]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || visibleCandles.length === 0) return;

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
    const subH = chartH * 0.18;
    const priceH = chartH - subH - 8;

    ctx.clearRect(0, 0, w, h);

    let minP = Math.min(...visibleCandles.map((c) => c.low));
    let maxP = Math.max(...visibleCandles.map((c) => c.high));
    if (indicators.sweep && overlayData.bsl > 0 && overlayData.ssl > 0) {
      minP = Math.min(minP, overlayData.ssl);
      maxP = Math.max(maxP, overlayData.bsl);
    }
    if (position && clampedPan === 0) {
      minP = Math.min(minP, position.entryPrice, position.stopLossPrice);
      maxP = Math.max(maxP, position.entryPrice, position.takeProfitPrice);
    }
    const span = Math.max(maxP - minP, currentPrice * 0.002);
    minP -= span * 0.09;
    maxP += span * 0.09;
    const range = maxP - minP;

    const yFor = (p: number) => padTop + ((maxP - p) / range) * priceH;
    const stepX = chartW / visibleCandles.length;
    const bodyW = Math.max(2.5, Math.min(14, stepX * 0.64));
    const xForLocal = (localIdx: number) => padLeft + localIdx * stepX + stepX / 2;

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

    if (indicators.ob) {
      for (const ob of overlayData.obs) {
        const localStart = Math.max(0, ob.startIdx - startIdx);
        if (ob.startIdx >= endIdx) continue;
        const x0 = padLeft + localStart * stepX;
        const yTop = Math.max(padTop, yFor(ob.high));
        const yBot = Math.min(padTop + priceH, yFor(ob.low));
        if (yBot <= yTop) continue;
        ctx.fillStyle = ob.bull ? 'rgba(16, 185, 129, 0.14)' : 'rgba(244, 63, 94, 0.14)';
        ctx.fillRect(x0, yTop, w - padRight - x0, Math.max(3, yBot - yTop));
        ctx.strokeStyle = ob.bull ? 'rgba(16, 185, 129, 0.45)' : 'rgba(244, 63, 94, 0.45)';
        ctx.lineWidth = 0.9;
        ctx.strokeRect(x0, yTop, w - padRight - x0, Math.max(3, yBot - yTop));
        ctx.fillStyle = ob.bull ? '#34D399' : '#FB7185';
        ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
        ctx.fillText(ob.bull ? 'BULL OB' : 'BEAR OB', x0 + 4, yTop + 9);
      }
    }

    if (indicators.fvg) {
      for (const fvg of overlayData.fvgs) {
        const localStart = Math.max(0, fvg.startIdx - startIdx);
        if (fvg.startIdx >= endIdx) continue;
        const x0 = padLeft + localStart * stepX;
        const yTop = Math.max(padTop, yFor(fvg.high));
        const yBot = Math.min(padTop + priceH, yFor(fvg.low));
        if (yBot <= yTop) continue;
        ctx.fillStyle = fvg.bull ? 'rgba(34, 211, 238, 0.13)' : 'rgba(168, 85, 247, 0.13)';
        ctx.fillRect(x0, yTop, w - padRight - x0, Math.max(2, yBot - yTop));
        ctx.fillStyle = fvg.bull ? '#22D3EE' : '#C084FC';
        ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
        ctx.fillText('FVG', x0 + 4, yTop + 9);
      }
    }

    if (indicators.poc && overlayData.poc > 0) {
      const yPoc = Math.round(yFor(overlayData.poc)) + 0.5;
      if (yPoc >= padTop && yPoc <= padTop + priceH) {
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(padLeft, yPoc);
        ctx.lineTo(w - padRight, yPoc);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#F59E0B';
        ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
        ctx.fillText('POC', padLeft + 4, yPoc - 3);
      }
    }

    if (indicators.sweep && overlayData.bsl > 0 && overlayData.ssl > 0) {
      const yBsl = Math.round(yFor(overlayData.bsl)) + 0.5;
      const ySsl = Math.round(yFor(overlayData.ssl)) + 0.5;
      if (yBsl >= padTop && yBsl <= padTop + priceH) {
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.55)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(padLeft, yBsl);
        ctx.lineTo(w - padRight, yBsl);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#FB7185';
        ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
        ctx.fillText('BSL', w - padRight - 24, yBsl - 3);
      }
      if (ySsl >= padTop && ySsl <= padTop + priceH) {
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(padLeft, ySsl);
        ctx.lineTo(w - padRight, ySsl);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#34D399';
        ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
        ctx.fillText('SSL', w - padRight - 24, ySsl + 10);
      }
    }

    const subTop = padTop + priceH + 8;
    if (indicators.cvd) {
      const visCvd = overlayData.cvdSeries.slice(startIdx, endIdx);
      const minC = Math.min(...visCvd);
      const maxC = Math.max(...visCvd);
      const cRange = Math.max(maxC - minC, 1);
      ctx.strokeStyle = '#22D3EE';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      visCvd.forEach((val, i) => {
        const x = xForLocal(i);
        const y = subTop + subH - ((val - minC) / cRange) * (subH - 4);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.fillStyle = '#22D3EE';
      ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
      ctx.fillText('CVD', padLeft + 4, subTop + 9);
    } else {
      const maxVol = Math.max(...visibleCandles.map((c) => c.volume), 1);
      visibleCandles.forEach((c, i) => {
        const x = xForLocal(i);
        const vh = (c.volume / maxVol) * subH;
        const isUp = c.close >= c.open;
        ctx.fillStyle = isUp ? 'rgba(16, 185, 129, 0.28)' : 'rgba(244, 63, 94, 0.26)';
        ctx.fillRect(x - bodyW / 2, padTop + chartH - vh, bodyW, vh);
      });
    }

    visibleCandles.forEach((c, i) => {
      const x = xForLocal(i);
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

    // VWAP Line (Pink/Magenta)
    if (indicators.vwap && overlayData.vwapSeries.length > 0) {
      const visVwap = overlayData.vwapSeries.slice(startIdx, endIdx);
      ctx.strokeStyle = '#EC4899';
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      visVwap.forEach((v, i) => {
        const x = xForLocal(i);
        const y = yFor(v);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      const lastV = visVwap[visVwap.length - 1];
      if (lastV !== undefined) {
        const yLabel = Math.min(padTop + priceH - 4, Math.max(padTop + 10, yFor(lastV)));
        ctx.fillStyle = '#EC4899';
        ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
        ctx.fillText('VWAP', w - padRight - 28, yLabel - 4);
      }
    }

    if (indicators.ema) {
      const drawEma = (series: number[], color: string) => {
        const vis = series.slice(startIdx, endIdx);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        vis.forEach((v, i) => {
          const x = xForLocal(i);
          const y = yFor(v);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      };
      drawEma(overlayData.ema9, '#22D3EE');
      drawEma(overlayData.ema21, '#F59E0B');
      drawEma(overlayData.ema50, '#A855F7');
    }

    if (indicators.sweep) {
      for (const sw of overlayData.sweeps) {
        if (sw.idx < startIdx || sw.idx >= endIdx) continue;
        const x = xForLocal(sw.idx - startIdx);
        const y = yFor(sw.price);
        ctx.fillStyle = sw.bull ? '#10B981' : '#F43F5E';
        ctx.beginPath();
        ctx.arc(x, y, 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = 'bold 8px "JetBrains Mono", monospace';
        ctx.fillText('SWP', x - 8, sw.bull ? y + 11 : y - 6);
      }
    }

    const pairTrades = trades.filter((t) => t.instId === instId).slice(0, 12);
    pairTrades.forEach((tr) => {
      const localIdx = visibleCandles.findIndex((c) => Math.abs(c.time - tr.closedAt) < 300_000);
      if (localIdx === -1) return;
      const x = xForLocal(localIdx);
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

    const liveY = Math.min(padTop + priceH, Math.max(padTop, Math.round(yFor(currentPrice)) + 0.5));
    const isBull = visibleCandles.length > 1 ? currentPrice >= visibleCandles[0].open : true;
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
    const labelStep = Math.max(1, Math.floor(visibleCandles.length / 5));
    for (let i = 0; i < visibleCandles.length; i += labelStep) {
      ctx.fillText(formatShortTime(visibleCandles[i].time), xForLocal(i), h - 8);
    }

    if (hoverLocalIdx !== null && visibleCandles[hoverLocalIdx]) {
      const x = xForLocal(hoverLocalIdx);
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.6)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + chartH);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [
    visibleCandles,
    size,
    position,
    trades,
    instId,
    currentPrice,
    hoverLocalIdx,
    indicators,
    overlayData,
    startIdx,
    endIdx,
    clampedPan,
  ]);

  const idxFromClientX = (clientX: number, target: HTMLDivElement) => {
    const rect = target.getBoundingClientRect();
    const x = clientX - rect.left - 10;
    const chartW = Math.max(1, rect.width - 88);
    const idx = Math.floor((x / chartW) * visibleCandles.length);
    return idx >= 0 && idx < visibleCandles.length ? idx : null;
  };

  const hoveredCandle =
    hoverLocalIdx !== null && visibleCandles[hoverLocalIdx]
      ? visibleCandles[hoverLocalIdx]
      : visibleCandles[visibleCandles.length - 1];

  const toggleIndicator = (key: IndicatorKey) => {
    setIndicators((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const zoomIn = () => setVisibleCount((c) => Math.max(14, Math.round(c * 0.78)));
  const zoomOut = () => setVisibleCount((c) => Math.min(maxCount, Math.round(c * 1.28)));
  const resetView = () => {
    setVisibleCount(42);
    setPanOffset(0);
    setHoverLocalIdx(null);
  };

  return (
    <div className="relative flex flex-col w-full h-full">
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 pb-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'vwap', label: 'VWAP' },
              { id: 'ema', label: 'EMA' },
              { id: 'ob', label: 'OB' },
              { id: 'fvg', label: 'FVG' },
              { id: 'sweep', label: 'SWEEP' },
              { id: 'poc', label: 'POC' },
              { id: 'cvd', label: 'CVD' },
            ] as const
          ).map((item) => {
            const on = indicators[item.id];
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggleIndicator(item.id)}
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border transition-colors cursor-pointer ${
                  on
                    ? item.id === 'vwap'
                      ? 'bg-[#EC4899]/20 text-[#F472B6] border-[#EC4899]/50'
                      : 'bg-[#22D3EE]/15 text-[#22D3EE] border-[#22D3EE]/50'
                    : 'bg-[#060A11] text-[#64748B] border-[#1A2536] hover:text-[#E6EDF5]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTouchMode((m) => (m === 'pan' ? 'crosshair' : 'pan'))}
            title="Toggle Drag Mode: Move vs Inspect"
            className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border inline-flex items-center gap-1 cursor-pointer ${
              touchMode === 'crosshair'
                ? 'bg-[#A855F7]/20 text-[#C084FC] border-[#A855F7]/50'
                : 'bg-[#060A11] text-[#7C8EA6] border-[#1A2536]'
            }`}
          >
            <Crosshair size={10} />
            {touchMode === 'crosshair' ? 'Inspect' : 'Move'}
          </button>
          <button
            type="button"
            onClick={zoomIn}
            title="Zoom In"
            className="p-1 rounded border border-[#1A2536] bg-[#060A11] text-[#7C8EA6] hover:text-[#22D3EE] cursor-pointer"
          >
            <ZoomIn size={12} />
          </button>
          <button
            type="button"
            onClick={zoomOut}
            title="Zoom Out"
            className="p-1 rounded border border-[#1A2536] bg-[#060A11] text-[#7C8EA6] hover:text-[#22D3EE] cursor-pointer"
          >
            <ZoomOut size={12} />
          </button>
          <button
            type="button"
            onClick={resetView}
            title="Reset Zoom & Pan"
            className="p-1 rounded border border-[#1A2536] bg-[#060A11] text-[#7C8EA6] hover:text-[#22D3EE] cursor-pointer"
          >
            <RotateCcw size={12} />
          </button>
        </div>
      </div>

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
          <span className="ml-auto text-[#64748B]">
            {clampedPan > 0 ? `-${clampedPan} bars · ` : ''}VOL {hoveredCandle.volume.toFixed(0)}
          </span>
        </div>
      )}

      <div
        ref={containerRef}
        style={{ touchAction: 'pan-y' }}
        className="relative flex-1 w-full min-h-[260px] cursor-grab active:cursor-grabbing select-none"
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > 0) {
            if (e.deltaY < 0) zoomIn();
            else zoomOut();
          }
        }}
        onMouseDown={(e) => {
          dragRef.current = {
            active: true,
            startX: e.clientX,
            startPan: clampedPan,
            moved: false,
            pinchStartDist: 0,
            pinchStartCount: clampedCount,
          };
        }}
        onMouseMove={(e) => {
          if (dragRef.current.active && touchMode === 'pan') {
            const dx = e.clientX - dragRef.current.startX;
            if (Math.abs(dx) > 4) dragRef.current.moved = true;
            const pxPerCandle = Math.max(4, (e.currentTarget.clientWidth - 88) / clampedCount);
            const deltaBars = Math.round(dx / pxPerCandle);
            setPanOffset(Math.min(maxPan, Math.max(0, dragRef.current.startPan + deltaBars)));
          } else {
            setHoverLocalIdx(idxFromClientX(e.clientX, e.currentTarget));
          }
        }}
        onMouseUp={() => {
          dragRef.current.active = false;
        }}
        onMouseLeave={() => {
          dragRef.current.active = false;
          setHoverLocalIdx(null);
        }}
        onTouchStart={(e) => {
          if (e.touches.length === 2) {
            const dist = Math.hypot(
              e.touches[0].clientX - e.touches[1].clientX,
              e.touches[0].clientY - e.touches[1].clientY
            );
            dragRef.current.pinchStartDist = dist;
            dragRef.current.pinchStartCount = clampedCount;
            dragRef.current.active = false;
            return;
          }
          if (e.touches.length === 1) {
            if (touchMode === 'crosshair') {
              setHoverLocalIdx(idxFromClientX(e.touches[0].clientX, e.currentTarget));
            } else {
              dragRef.current = {
                active: true,
                startX: e.touches[0].clientX,
                startPan: clampedPan,
                moved: false,
                pinchStartDist: 0,
                pinchStartCount: clampedCount,
              };
            }
          }
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 2 && dragRef.current.pinchStartDist > 0) {
            const dist = Math.hypot(
              e.touches[0].clientX - e.touches[1].clientX,
              e.touches[0].clientY - e.touches[1].clientY
            );
            const ratio = dragRef.current.pinchStartDist / Math.max(10, dist);
            const next = Math.round(dragRef.current.pinchStartCount * ratio);
            setVisibleCount(Math.min(maxCount, Math.max(14, next)));
            return;
          }
          if (e.touches.length === 1) {
            if (touchMode === 'crosshair') {
              setHoverLocalIdx(idxFromClientX(e.touches[0].clientX, e.currentTarget));
            } else if (dragRef.current.active) {
              const dx = e.touches[0].clientX - dragRef.current.startX;
              if (Math.abs(dx) > 5) dragRef.current.moved = true;
              const pxPerCandle = Math.max(4, (e.currentTarget.clientWidth - 88) / clampedCount);
              const deltaBars = Math.round(dx / pxPerCandle);
              setPanOffset(Math.min(maxPan, Math.max(0, dragRef.current.startPan + deltaBars)));
            }
          }
        }}
        onTouchEnd={(e) => {
          if (e.touches.length === 0 && !dragRef.current.moved && e.changedTouches[0]) {
            setHoverLocalIdx(idxFromClientX(e.changedTouches[0].clientX, e.currentTarget));
          }
          dragRef.current.active = false;
        }}
      >
        <canvas ref={canvasRef} className="block w-full h-full" />
      </div>
    </div>
  );
}
