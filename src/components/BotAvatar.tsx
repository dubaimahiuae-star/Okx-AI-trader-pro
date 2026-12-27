import type { TradeSide } from '../types';

interface BotAvatarProps {
  mood?: TradeSide;
  size?: number;
  running?: boolean;
  className?: string;
}

export function BotAvatar({ mood = 'SKIP', size = 38, running = true, className = '' }: BotAvatarProps) {
  const accent =
    !running
      ? '#64748B'
      : mood === 'BUY'
        ? '#10B981'
        : mood === 'SELL'
          ? '#F43F5E'
          : '#22D3EE';

  const glow =
    !running
      ? 'rgba(100, 116, 139, 0.2)'
      : mood === 'BUY'
        ? 'rgba(16, 185, 129, 0.4)'
        : mood === 'SELL'
          ? 'rgba(244, 63, 94, 0.4)'
          : 'rgba(34, 211, 238, 0.4)';

  return (
    <div
      className={`relative inline-flex items-center justify-center rounded-xl bg-[#070B12] border border-[#1E2B3D] shrink-0 select-none ${className}`}
      style={{
        width: size,
        height: size,
        boxShadow: `0 0 18px ${glow}, inset 0 0 10px rgba(34, 211, 238, 0.08)`,
      }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 48 48" className="w-[84%] h-[84%]">
        <defs>
          <linearGradient id="astraChromaRing" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#22D3EE" />
            <stop offset="50%" stopColor="#A855F7" />
            <stop offset="100%" stopColor="#10B981" />
          </linearGradient>
        </defs>
        <circle cx="24" cy="24" r="20" fill="#030508" stroke="url(#astraChromaRing)" strokeWidth="2.4" />
        <circle cx="24" cy="24" r="14.5" fill="none" stroke={accent} strokeOpacity="0.35" strokeWidth="1" strokeDasharray="2 3" />
        <rect
          x="14.5"
          y="17.5"
          width="5"
          height="11.5"
          rx="2.5"
          fill={accent}
          transform="rotate(-12 17 23.25)"
        />
        <rect
          x="25.5"
          y="16.5"
          width="5"
          height="13"
          rx="2.5"
          fill={accent}
          transform="rotate(-12 28 23)"
        />
      </svg>
    </div>
  );
}
