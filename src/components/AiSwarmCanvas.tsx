import { useMemo, useState } from 'react';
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

interface AiSwarmCanvasProps {
  agents: AgentNodeState[];
  action: TradeSide;
  confidence: number;
  running: boolean;
  symbol: string;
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

// Carefully balanced orbital coordinates around center (320, 175) inside 640x350 viewBox
const NODE_POSITIONS: Array<{ x: number; y: number }> = [
  // Inner ring (6 high-priority agents)
  { x: 320, y: 58 },
  { x: 422, y: 112 },
  { x: 422, y: 238 },
  { x: 320, y: 292 },
  { x: 218, y: 238 },
  { x: 218, y: 112 },
  // Outer ring (10 specialist agents)
  { x: 162, y: 74 },
  { x: 108, y: 146 },
  { x: 114, y: 224 },
  { x: 186, y: 294 },
  { x: 454, y: 294 },
  { x: 526, y: 224 },
  { x: 532, y: 146 },
  { x: 478, y: 74 },
  { x: 256, y: 46 },
  { x: 384, y: 46 },
];

// Deterministic micro-sensor dots ("70 sensors") matching the video's clean ambient field
function createSensorDots() {
  const dots: Array<{ x: number; y: number; r: number; color: string; opacity: number }> = [];
  const palette = ['#0EA96B', '#0891B2', '#6366F1', '#F59E0B', '#94A3B8'];
  for (let i = 0; i < 64; i++) {
    const angle = (i * 2.399963) % (Math.PI * 2);
    const radius = 64 + ((i * 29) % 142);
    const x = 320 + Math.cos(angle) * (radius * 1.18);
    const y = 175 + Math.sin(angle) * (radius * 0.78);
    if (x < 24 || x > 616 || y < 18 || y > 332) continue;
    dots.push({
      x,
      y,
      r: (i % 3) * 0.75 + 1.4,
      color: palette[i % palette.length],
      opacity: 0.25 + ((i * 17) % 45) / 100,
    });
  }
  return dots;
}

export function AiSwarmCanvas({
  agents,
  action,
  confidence,
  running,
  symbol,
  onScanNow,
}: AiSwarmCanvasProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const sensorDots = useMemo(() => createSensorDots(), []);

  const selectedAgent = agents.find((a) => a.id === selectedId) ?? null;

  const orbStroke =
    !running
      ? '#94A3B8'
      : action === 'BUY'
        ? '#0EA96B'
        : action === 'SELL'
          ? '#E11D48'
          : '#0C1210';

  const orbGlow =
    action === 'BUY'
      ? 'rgba(14, 169, 107, 0.22)'
      : action === 'SELL'
        ? 'rgba(225, 29, 72, 0.20)'
        : 'rgba(14, 169, 107, 0.12)';

  const signalArcColor = (sig: TradeSide) =>
    sig === 'BUY' ? '#0EA96B' : sig === 'SELL' ? '#E11D48' : '#CBD5D0';

  return (
    <div className="relative flex flex-col items-center justify-center w-full h-full min-h-[300px] select-none overflow-hidden">
      <svg
        viewBox="0 0 640 350"
        className="w-full h-full max-h-[340px]"
        role="img"
        aria-label="16-agent autonomous AI trading swarm visualization"
      >
        <defs>
          <radialGradient id="swarmAmbient" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={orbGlow} />
            <stop offset="55%" stopColor="rgba(14, 169, 107, 0.04)" />
            <stop offset="100%" stopColor="rgba(255, 255, 255, 0)" />
          </radialGradient>
          <linearGradient id="orbFill" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#ECF4F0" />
          </linearGradient>
          <filter id="orbShadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="8" stdDeviation="12" floodColor={orbGlow} floodOpacity="0.9" />
          </filter>
        </defs>

        {/* Ambient radial field */}
        <ellipse cx="320" cy="175" rx="250" ry="150" fill="url(#swarmAmbient)" />

        {/* Concentric radar orbit rings */}
        <circle cx="320" cy="175" r="56" fill="none" stroke="#DCE5E0" strokeWidth="1" strokeDasharray="3 4" />
        <circle cx="320" cy="175" r="108" fill="none" stroke="#E2E8E4" strokeWidth="1" />
        <ellipse
          cx="320"
          cy="175"
          rx="184"
          ry="126"
          fill="none"
          stroke="#E7ECE9"
          strokeWidth="1"
          strokeDasharray="2 5"
        />

        {/* Delicate floating sensor dots */}
        {sensorDots.map((d, i) => (
          <circle key={i} cx={d.x} cy={d.y} r={d.r} fill={d.color} opacity={d.opacity} />
        ))}

        {/* Signal beam links connecting all 16 specialist agents to the central AI Brain */}
        {agents.map((agent, idx) => {
          const pos = NODE_POSITIONS[idx] ?? { x: 320, y: 60 };
          const isActive = agent.active || agent.id === selectedId;
          const color = signalArcColor(agent.signal);
          return (
            <line
              key={`line-${agent.id}`}
              x1={pos.x}
              y1={pos.y}
              x2="320"
              y2="175"
              stroke={isActive ? color : '#E0E7E3'}
              strokeWidth={isActive ? 1.8 : 0.9}
              strokeOpacity={isActive ? 0.72 : 0.65}
              strokeDasharray={isActive ? undefined : '2 4'}
            />
          );
        })}

        {/* Pulsing radar halo around central AI orb */}
        {running && (
          <circle
            cx="320"
            cy="175"
            r="46"
            fill="none"
            stroke={orbStroke}
            strokeWidth="1.5"
            className="animate-soft-ring"
            style={{ transformOrigin: '320px 175px' }}
          />
        )}

        {/* Central Autonomous AI Brain Orb */}
        <g
          transform="translate(320, 175)"
          filter="url(#orbShadow)"
          onClick={onScanNow}
          className="cursor-pointer"
        >
          <circle r="40" fill="#FFFFFF" stroke="#E2E8E4" strokeWidth="1" />
          <circle r="33" fill="url(#orbFill)" stroke={orbStroke} strokeWidth="3.2" />
          {/* Gloss arc */}
          <path
            d="M -20 -8 A 22 22 0 0 1 -2 -22"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="3.4"
            strokeLinecap="round"
          />
          {/* Expressive slanted eyes matching the video centerpiece */}
          <rect
            x="-13"
            y="-10"
            width="8"
            height="17"
            rx="4"
            fill={orbStroke}
            transform="rotate(-12 -9 -1.5)"
          />
          <rect
            x="4"
            y="-12"
            width="8"
            height="19"
            rx="4"
            fill={orbStroke}
            transform="rotate(-12 8 -2.5)"
          />
          {/* Tiny confidence arc */}
          <text
            y="53"
            textAnchor="middle"
            className="font-mono text-[10px] font-semibold fill-[#5F7069]"
          >
            {symbol} · {Math.round(confidence)}%
          </text>
        </g>

        {/* 16 Orbiting Specialist AI Agent Nodes */}
        {agents.map((agent, idx) => {
          const pos = NODE_POSITIONS[idx] ?? { x: 320, y: 60 };
          const IconComp = ICONS[idx % ICONS.length];
          const isSelected = agent.id === selectedId;
          const borderColor = agent.active ? signalArcColor(agent.signal) : isSelected ? '#0C1210' : '#DCE5E0';
          const bgFill =
            agent.active && agent.signal === 'BUY'
              ? '#ECFDF5'
              : agent.active && agent.signal === 'SELL'
                ? '#FFF1F2'
                : '#FFFFFF';

          return (
            <g
              key={agent.id}
              transform={`translate(${pos.x}, ${pos.y})`}
              onClick={() => setSelectedId(isSelected ? null : agent.id)}
              className="cursor-pointer transition-transform duration-150"
            >
              {agent.active && (
                <circle r="21" fill="none" stroke={signalArcColor(agent.signal)} strokeWidth="1.2" opacity="0.45" />
              )}
              <circle
                r={isSelected ? 19 : 16.5}
                fill={bgFill}
                stroke={borderColor}
                strokeWidth={agent.active || isSelected ? 2 : 1.15}
              />
              <foreignObject x="-9" y="-9" width="18" height="18" className="pointer-events-none">
                <div className="w-full h-full flex items-center justify-center">
                  <IconComp
                    size={12}
                    strokeWidth={2.2}
                    style={{ color: agent.active ? signalArcColor(agent.signal) : agent.color }}
                  />
                </div>
              </foreignObject>
              <text
                y="27"
                textAnchor="middle"
                className="font-mono text-[8.5px] font-semibold fill-[#5F7069]"
              >
                {agent.shortLabel}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Selected agent inspector bar (unboxed subtle line, only when clicked) */}
      <div className="w-full px-4 pt-1 min-h-[26px] flex items-center justify-center text-xs text-[#5F7069]">
        {selectedAgent ? (
          <div className="flex items-center gap-2 font-mono text-[11px] text-[#0C1210]">
            <span className="font-semibold">{selectedAgent.name}</span>
            <span aria-hidden="true" className="text-[#CBD5D0]">·</span>
            <span
              className={
                selectedAgent.signal === 'BUY'
                  ? 'text-[#0EA96B] font-semibold'
                  : selectedAgent.signal === 'SELL'
                    ? 'text-[#E11D48] font-semibold'
                    : 'text-[#64746E]'
              }
            >
              {selectedAgent.signal} ({selectedAgent.confidence}%)
            </span>
            <span aria-hidden="true" className="text-[#CBD5D0]">·</span>
            <span className="text-[#5F7069] truncate max-w-[260px]">{selectedAgent.note}</span>
          </div>
        ) : (
          <span className="font-mono text-[10.5px] text-[#7A8A83]">
            Click orb to run AI evaluation · Click any agent node to inspect signal
          </span>
        )}
      </div>
    </div>
  );
}
