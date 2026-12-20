import type { DeskStats, EquityPoint } from '../types';
import { formatShortTime, formatUsd } from '../utils/format';

interface EquityChartProps {
  points: EquityPoint[];
  stats: DeskStats;
}

export function EquityChart({ points, stats }: EquityChartProps) {
  const w = 720;
  const h = 185;
  const ddH = 60;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 22;

  const data = points.length >= 2 ? points : [...points, { ...points[0], time: Date.now() + 1000 }];
  const equities = data.map((d) => d.equity);
  const minEq = Math.min(...equities, stats.startingCapital) * 0.996;
  const maxEq = Math.max(...equities, stats.startingCapital) * 1.004;
  const eqRange = Math.max(maxEq - minEq, 1);

  const maxDd = Math.max(2, ...data.map((d) => d.drawdownPct));

  const xFor = (i: number) => padL + (i / Math.max(1, data.length - 1)) * (w - padL - padR);
  const yEq = (v: number) => padT + ((maxEq - v) / eqRange) * (h - padT - padB);
  const yDd = (d: number) => 8 + (d / maxDd) * (ddH - 16);

  const eqLine = data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yEq(d.equity).toFixed(1)}`).join(' ');
  const eqArea = `${eqLine} L ${xFor(data.length - 1).toFixed(1)} ${(h - padB).toFixed(1)} L ${xFor(0).toFixed(1)} ${(h - padB).toFixed(1)} Z`;

  const ddLine = data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yDd(d.drawdownPct).toFixed(1)}`).join(' ');
  const ddArea = `M ${xFor(0).toFixed(1)} 8 ${data.map((d, i) => `L ${xFor(i).toFixed(1)} ${yDd(d.drawdownPct).toFixed(1)}`).join(' ')} L ${xFor(data.length - 1).toFixed(1)} 8 Z`;

  const isPositive = stats.totalEquity >= stats.startingCapital;
  const lineColor = isPositive ? '#0EA96B' : '#E11D48';

  return (
    <div className="flex flex-col gap-3 px-4 pb-3 w-full">
      {/* Compact quantitative performance strip */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 border-b border-[#E2E8E4] pb-2.5 font-mono text-[11px] tabular-nums">
        <div>
          <div className="text-[10px] text-[#7A8A83]">Win Rate</div>
          <div className="font-semibold text-[#0C1210]">{stats.winRatePct.toFixed(1)}%</div>
        </div>
        <div>
          <div className="text-[10px] text-[#7A8A83]">Profit Factor</div>
          <div className="font-semibold text-[#0EA96B]">{stats.profitFactor.toFixed(2)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#7A8A83]">Max Drawdown</div>
          <div className="font-semibold text-[#E11D48]">-{stats.maxDrawdownPct.toFixed(2)}%</div>
        </div>
        <div>
          <div className="text-[10px] text-[#7A8A83]">Sharpe Est.</div>
          <div className="font-semibold text-[#0C1210]">{stats.sharpeEstimate.toFixed(2)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#7A8A83]">Avg Win / Loss</div>
          <div className="font-semibold text-[#0C1210]">
            {formatUsd(stats.avgWinUsd)} / {formatUsd(stats.avgLossUsd)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#7A8A83]">Expectancy</div>
          <div className={`font-semibold ${stats.expectancyUsd >= 0 ? 'text-[#0EA96B]' : 'text-[#E11D48]'}`}>
            {formatUsd(stats.expectancyUsd, true)}
          </div>
        </div>
      </div>

      {/* Equity curve SVG */}
      <div className="w-full">
        <div className="flex items-center justify-between text-[10px] font-mono text-[#7A8A83] mb-1">
          <span>Account Equity Curve (Real-time)</span>
          <span>Peak {formatUsd(stats.peakEquity)}</span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[165px]">
          <defs>
            <linearGradient id="eqGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={lineColor} stopOpacity="0.22" />
              <stop offset="100%" stopColor={lineColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {[0, 0.25, 0.5, 0.75, 1].map((pct) => {
            const val = maxEq - eqRange * pct;
            const y = padT + (h - padT - padB) * pct;
            return (
              <g key={pct}>
                <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#E8EFEA" strokeDasharray="2 3" />
                <text x={padL - 6} y={y + 3} textAnchor="end" className="font-mono text-[9.5px] fill-[#7A8A83]">
                  ${val.toFixed(0)}
                </text>
              </g>
            );
          })}

          {/* Baseline starting capital */}
          <line
            x1={padL}
            y1={yEq(stats.startingCapital)}
            x2={w - padR}
            y2={yEq(stats.startingCapital)}
            stroke="#94A3B8"
            strokeDasharray="4 4"
            strokeWidth="1"
          />

          <path d={eqArea} fill="url(#eqGrad)" />
          <path d={eqLine} fill="none" stroke={lineColor} strokeWidth="2.2" strokeLinejoin="round" />

          {/* Time axis */}
          <text x={padL} y={h - 4} className="font-mono text-[9.5px] fill-[#7A8A83]">
            {formatShortTime(data[0].time)}
          </text>
          <text x={w - padR} y={h - 4} textAnchor="end" className="font-mono text-[9.5px] fill-[#7A8A83]">
            {formatShortTime(data[data.length - 1].time)}
          </text>
        </svg>
      </div>

      {/* Drawdown underwater chart */}
      <div className="w-full">
        <div className="flex items-center justify-between text-[10px] font-mono text-[#7A8A83]">
          <span>Drawdown %</span>
          <span className="text-[#E11D48]">Current -{stats.currentDrawdownPct.toFixed(2)}%</span>
        </div>
        <svg viewBox={`0 0 ${w} ${ddH}`} className="w-full h-[54px]">
          <line x1={padL} y1={8} x2={w - padR} y2={8} stroke="#E2E8E4" />
          <path d={ddArea} fill="rgba(225, 29, 72, 0.14)" />
          <path d={ddLine} fill="none" stroke="#E11D48" strokeWidth="1.4" />
          <text x={padL - 6} y={11} textAnchor="end" className="font-mono text-[9px] fill-[#7A8A83]">
            0%
          </text>
          <text x={padL - 6} y={ddH - 6} textAnchor="end" className="font-mono text-[9px] fill-[#E11D48]">
            -{maxDd.toFixed(1)}%
          </text>
        </svg>
      </div>
    </div>
  );
}
