import type { TradeSide } from '../types';

interface BotAvatarProps {
  mood?: TradeSide;
  size?: number;
  running?: boolean;
  className?: string;
}

export function BotAvatar({ mood = 'SKIP', size = 36, running = true, className = '' }: BotAvatarProps) {
  const eyeColor =
    !running
      ? '#64748B'
      : mood === 'BUY'
        ? '#0EA96B'
        : mood === 'SELL'
          ? '#E11D48'
          : '#0C1210';

  const glowColor =
    mood === 'BUY'
      ? 'rgba(14, 169, 107, 0.25)'
      : mood === 'SELL'
        ? 'rgba(225, 29, 72, 0.25)'
        : 'rgba(12, 18, 16, 0.08)';

  return (
    <div
      className={`relative inline-flex items-center justify-center rounded-xl bg-white border border-[#DCE5E0] shrink-0 select-none ${className}`}
      style={{
        width: size,
        height: size,
        boxShadow: `0 2px 10px ${glowColor}, inset 0 -2px 4px rgba(12,18,16,0.06)`,
      }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 48 48" className="w-[82%] h-[82%]">
        <defs>
          <linearGradient id="orbShell" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#EBF2EE" />
          </linearGradient>
        </defs>
        <circle cx="24" cy="24" r="20" fill="url(#orbShell)" stroke="#0C1210" strokeWidth="2.6" />
        <path
          d="M12 18C14 13.5 18.5 11 24 11"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        {/* Expressive tilted visor eyes inspired by the reference video */}
        <rect
          x="14"
          y="18"
          width="5.2"
          height="10.5"
          rx="2.6"
          fill={eyeColor}
          transform="rotate(-12 16.6 23.25)"
        />
        <rect
          x="25.5"
          y="17"
          width="5.2"
          height="12"
          rx="2.6"
          fill={eyeColor}
          transform="rotate(-12 28.1 23)"
        />
      </svg>
    </div>
  );
}
