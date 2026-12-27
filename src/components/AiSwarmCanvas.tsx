import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Cpu,
  Gauge,
  Layers,
  Lock,
  Radio,
  Scale,
  Shield,
  Target,
  TrendingUp,
  Waves,
  Zap,
} from 'lucide-react';
import type { AgentNodeState, TradeSide } from '../types';
import { formatPrice } from '../utils/format';

interface AiSwarmCanvasProps {
  agents: AgentNodeState[];
  action: TradeSide;
  confidence: number;
  running: boolean;
  symbol: string;
  price?: number;
  regime?: string;
  onScanNow: () => void;
}

const ICONS = [
  TrendingUp,
  Activity,
  Gauge,
  Waves,
  Target,
  BarChart3,
  Layers,
  Radio,
  Shield,
  Zap,
  Lock,
  Scale,
  Cpu,
  Activity,
  Shield,
  Zap,
];

const NODE_POSITIONS: Array<{ x: number; y: number }> = [
  { x: 320, y: 48 },
  { x: 438, y: 88 },
  { x: 472, y: 185 },
  { x: 438, y: 282 },
  { x: 320, y: 322 },
  { x: 202, y: 282 },
  { x: 168, y: 185 },
  { x: 202, y: 88 },
  { x: 112, y: 58 },
  { x: 76, y: 138 },
  { x: 78, y: 236 },
  { x: 126, y: 318 },
  { x: 514, y: 318 },
  { x: 562, y: 236 },
  { x: 564, y: 138 },
  { x: 528, y: 58 },
];

export function AiSwarmCanvas({
  agents,
  action,
  confidence,
  running,
  symbol,
  price = 0,
  regime = 'Scanning',
  onScanNow,
}: AiSwarmCanvasProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedAgent = agents.find((a) => a.id === selectedId) ?? null;

  const counts = useMemo(() => {
    let buy = 0;
    let sell = 0;
    let skip = 0;
    for (const a of agents) {
      if (a.signal === 'BUY') buy++;
      else if (a.signal === 'SELL') sell++;
      else skip++;
    }
    return { buy, sell, skip };
  }, [agents]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let angleOffset = 0;

    const particles = Array.from({ length: 95 }, (_, i) => ({
      angle: (i / 95) * Math.PI * 2,
      radius: 44 + ((i * 37) % 108),
      speed: (0.004 + ((i % 7) * 0.0014)) * (i % 2 === 0 ? 1 : 0.72),
      hue: (i * 11) % 360,
      size: 1 + (i % 3) * 0.65,
    }));

    const render = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(290, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2 - 4;
      const maxR = Math.min(w, h) * 0.43;

      const glowHue = action === 'BUY' ? 158 : action === 'SELL' ? 346 : 192;
      const bgGlow = ctx.createRadialGradient(cx, cy, maxR * 0.14, cx, cy, maxR * 1.18);
      bgGlow.addColorStop(0, `hsla(${glowHue}, 90%, 55%, 0.22)`);
      bgGlow.addColorStop(0.38, 'rgba(168, 85, 247, 0.12)');
      bgGlow.addColorStop(0.68, 'rgba(34, 211, 238, 0.07)');
      bgGlow.addColorStop(1, 'rgba(5, 7, 11, 0)');
      ctx.fillStyle = bgGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * 1.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 1;
      [0.42, 0.68, 0.94, 1.12].forEach((mult, idx) => {
        ctx.beginPath();
        if (idx % 2 === 1) ctx.setLineDash([3, 5]);
        else ctx.setLineDash([]);
        ctx.arc(cx, cy, maxR * mult, 0, Math.PI * 2);
        ctx.stroke();
      });
      ctx.setLineDash([]);

      const filamentCount = 26;
      const speedMult = running ? (action === 'SKIP' ? 0.0085 : 0.014) : 0.0015;
      if (!reducedMotion) {
        angleOffset += speedMult;
      }

      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < filamentCount; i++) {
        const baseAngle = (i / filamentCount) * Math.PI * 2 + angleOffset;
        const hue = (i * (360 / filamentCount) + angleOffset * 45) % 360;
        const rStart = maxR * 1.05;
        const rMid = maxR * 0.64;
        const rEnd = maxR * 0.25;

        const x1 = cx + Math.cos(baseAngle) * rStart;
        const y1 = cy + Math.sin(baseAngle) * rStart;
        const cpx = cx + Math.cos(baseAngle + 0.72) * rMid;
        const cpy = cy + Math.sin(baseAngle + 0.72) * rMid;
        const x2 = cx + Math.cos(baseAngle + 1.48) * rEnd;
        const y2 = cy + Math.sin(baseAngle + 1.48) * rEnd;

        const grad = ctx.createLinearGradient(x1, y1, x2, y2);
        grad.addColorStop(0, `hsla(${hue}, 95%, 62%, 0.03)`);
        grad.addColorStop(0.5, `hsla(${(hue + 28) % 360}, 95%, 62%, 0.42)`);
        grad.addColorStop(1, `hsla(${(hue + 55) % 360}, 100%, 72%, 0.78)`);

        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.65;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(cpx, cpy, x2, y2);
        ctx.stroke();
      }

      for (const p of particles) {
        if (!reducedMotion) {
          p.angle += p.speed * (running ? 1.15 : 0.25);
        }
        const scaledR = (p.radius / 155) * maxR;
        const px = cx + Math.cos(p.angle) * scaledR;
        const py = cy + Math.sin(p.angle) * scaledR;
        ctx.fillStyle = `hsla(${(p.hue + angleOffset * 30) % 360}, 95%, 68%, 0.78)`;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';

      const coreR = Math.max(28, maxR * 0.27);
      const rimColor = !running
        ? '#64748B'
        : action === 'BUY'
          ? '#10B981'
          : action === 'SELL'
            ? '#F43F5E'
            : '#22D3EE';

      ctx.beginPath();
      ctx.arc(cx, cy, coreR + 5, 0, Math.PI * 2);
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.65;
      ctx.stroke();
      ctx.globalAlpha = 1;

      const coreGrad = ctx.createRadialGradient(cx, cy, coreR * 0.2, cx, cy, coreR);
      coreGrad.addColorStop(0, '#010204');
      coreGrad.addColorStop(0.85, '#030509');
      coreGrad.addColorStop(1, '#09111D');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      if (!reducedMotion) {
        rafId = requestAnimationFrame(render);
      }
    };

    render();
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [action, running]);

  const orbAccent = !running
    ? '#64748B'
    : action === 'BUY'
      ? '#10B981'
      : action === 'SELL'
        ? '#F43F5E'
        : '#22D3EE';

  const signalColor = (sig: TradeSide) =>
    sig === 'BUY' ? '#10B981' : sig === 'SELL' ? '#F43F5E' : '#64748B';

  return (
    <div className="relative flex flex-col w-full h-full min-h-[340px] select-none overflow-hidden">
      <div className="flex items-center justify-between px-3 pt-2 text-[10px] font-mono tabular-nums text-[#7C8EA6] z-10">
        <div className="flex items-center gap-2">
          <span className="text-[#22D3EE] font-bold">CHROMA SWARM</span>
          <span className="text-[#334155]">|</span>
          <span>
            <strong className="text-[#10B981]">{counts.buy}B</strong> /{' '}
            <strong className="text-[#F43F5E]">{counts.sell}S</strong> /{' '}
            <strong className="text-[#94A3B8]">{counts.skip}N</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[#E6EDF5] font-semibold">{symbol}/USDT</span>
          {price > 0 && <span className="text-[#22D3EE]">{formatPrice(price)}</span>}
        </div>
      </div>

      <div ref={containerRef} className="relative flex-1 w-full min-h-[295px]">
        <canvas ref={canvasRef} className="absolute inset-0 block w-full h-full pointer-events-none" />

        <svg
          viewBox="0 0 640 370"
          className="relative z-10 w-full h-full max-h-[360px]"
          role="img"
          aria-label="16-agent autonomous AI chroma vortex visualization"
        >
          {agents.map((agent, idx) => {
            const pos = NODE_POSITIONS[idx] ?? { x: 320, y: 50 };
            const isActive = agent.active || agent.id === selectedId;
            const color = signalColor(agent.signal);
            return (
              <line
                key={`beam-${agent.id}`}
                x1={pos.x}
                y1={pos.y}
                x2="320"
                y2="185"
                stroke={isActive ? color : '#1E293B'}
                strokeWidth={isActive ? 1.5 : 0.8}
                strokeOpacity={isActive ? 0.65 : 0.45}
                strokeDasharray={isActive ? undefined : '2 4'}
              />
            );
          })}

          <g transform="translate(320, 185)" onClick={onScanNow} className="cursor-pointer">
            <circle r="44" fill="transparent" />
            <text
              y="-3"
              textAnchor="middle"
              className="font-mono text-[11px] font-extrabold tracking-wider"
              fill={orbAccent}
            >
              {action}
            </text>
            <text
              y="13"
              textAnchor="middle"
              className="font-mono text-[11px] font-bold"
              fill="#E6EDF5"
            >
              {Math.round(confidence)}%
            </text>
            <text
              y="55"
              textAnchor="middle"
              className="font-mono text-[9.5px] font-semibold"
              fill="#94A3B8"
            >
              TAP CORE TO SCAN
            </text>
          </g>

          {agents.map((agent, idx) => {
            const pos = NODE_POSITIONS[idx] ?? { x: 320, y: 50 };
            const IconComp = ICONS[idx % ICONS.length];
            const isSelected = agent.id === selectedId;
            const sigCol = signalColor(agent.signal);
            const strokeCol = isSelected ? '#22D3EE' : agent.active ? sigCol : '#1F2D40';
            const fillCol =
              agent.active && agent.signal === 'BUY'
                ? 'rgba(16, 185, 129, 0.14)'
                : agent.active && agent.signal === 'SELL'
                  ? 'rgba(244, 63, 94, 0.14)'
                  : 'rgba(10, 15, 24, 0.88)';

            return (
              <g
                key={agent.id}
                transform={`translate(${pos.x}, ${pos.y})`}
                onClick={() => setSelectedId(isSelected ? null : agent.id)}
                className="cursor-pointer"
              >
                {agent.active && (
                  <circle r="21" fill="none" stroke={sigCol} strokeWidth="1" strokeOpacity="0.45" />
                )}
                <circle
                  r={isSelected ? 18.5 : 16}
                  fill={fillCol}
                  stroke={strokeCol}
                  strokeWidth={agent.active || isSelected ? 1.8 : 1.1}
                />
                <foreignObject x="-9" y="-9" width="18" height="18" className="pointer-events-none">
                  <div className="w-full h-full flex items-center justify-center">
                    <IconComp
                      size={12}
                      strokeWidth={2.2}
                      style={{ color: agent.active ? sigCol : '#7C8EA6' }}
                    />
                  </div>
                </foreignObject>
                <text
                  y="27"
                  textAnchor="middle"
                  className="font-mono text-[8.5px] font-bold"
                  fill={agent.active ? '#E6EDF5' : '#64748B'}
                >
                  {agent.shortLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="px-3 py-1.5 border-t border-[#182232] bg-[#070B12]/80 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono">
        {selectedAgent ? (
          <div className="flex items-center gap-2 text-[#E6EDF5] min-w-0">
            <span className="font-bold text-[#22D3EE] shrink-0">{selectedAgent.name}</span>
            <span className="text-[#334155]">·</span>
            <span
              className={
                selectedAgent.signal === 'BUY'
                  ? 'text-[#10B981] font-bold shrink-0'
                  : selectedAgent.signal === 'SELL'
                    ? 'text-[#F43F5E] font-bold shrink-0'
                    : 'text-[#94A3B8] shrink-0'
              }
            >
              {selectedAgent.signal} ({selectedAgent.confidence}%)
            </span>
            <span className="text-[#334155]">·</span>
            <span className="text-[#94A3B8] truncate">{selectedAgent.note}</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-[#7C8EA6]">
            <span className="text-[#22D3EE] font-semibold">CHROMA</span>
            <span>/</span>
            <span className="text-[#A855F7] font-semibold">ENTROPY</span>
            <span>/</span>
            <span className={running ? 'text-[#10B981] font-semibold' : 'text-[#F59E0B] font-semibold'}>
              {running ? 'RUN' : 'HOLD'}
            </span>
            <span className="text-[#334155] hidden sm:inline">·</span>
            <span className="hidden sm:inline text-[#94A3B8]">{regime}</span>
          </div>
        )}
        <span className="text-[9.5px] text-[#5B6E87]">TAP NODE TO INSPECT</span>
      </div>
    </div>
  );
}
