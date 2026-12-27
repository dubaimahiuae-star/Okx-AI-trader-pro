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
  const lineColor = isPositive ? '#10B981' : '#F43F5E';

  return (
    <div className="flex flex-col gap-3 px-4 pb-3 w-full">
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 border-b border-[#1A2536] pb-2.5 font-mono text-[11px] tabular-nums">
        <div>
          <div className="text-[10px] text-[#64748B]">Win Rate</div>
          <div className="font-semibold text-[#E6EDF5]">{stats.winRatePct.toFixed(1)}%</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B]">Profit Factor</div>
          <div className="font-semibold text-[#10B981]">{stats.profitFactor.toFixed(2)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B]">Max Drawdown</div>
          <div className="font-semibold text-[#F43F5E]">-{stats.maxDrawdownPct.toFixed(2)}%</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B]">Sharpe Est.</div>
          <div className="font-semibold text-[#22D3EE]">{stats.sharpeEstimate.toFixed(2)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B]">Avg Win / Loss</div>
          <div className="font-semibold text-[#E6EDF5]">
            {formatUsd(stats.avgWinUsd)} / {formatUsd(stats.avgLossUsd)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B]">Expectancy</div>
          <div className={`font-semibold ${stats.expectancyUsd >= 0 ? 'text-[#10B981]' : 'text-[#F43F5E]'}`}>
            {formatUsd(stats.expectancyUsd, true)}
          </div>
        </div>
      </div>

      <div className="w-full">
        <div className="flex items-center justify-between text-[10px] font-mono text-[#64748B] mb-1">
          <span>ACCOUNT EQUITY CURVE</span>
          <span className="text-[#22D3EE]">Peak {formatUsd(stats.peakEquity)}</span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[165px]">
          <defs>
            <linearGradient id="eqGradDark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={lineColor} stopOpacity="0.32" />
              <stop offset="100%" stopColor={lineColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {[0, 0.25, 0.5, 0.75, 1].map((pct) => {
            const val = maxEq - eqRange * pct;
            const y = padT + (h - padT - padB) * pct;
            return (
              <g key={pct}>
                <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(34, 211, 238, 0.1)" strokeDasharray="2 4" />
                <text x={padL - 6} y={y + 3} textAnchor="end" className="font-mono text-[9.5px] fill-[#64748B]">
                  ${val.toFixed(0)}
                </text>
              </g>
            );
          })}

          <line
            x1={padL}
            y1={yEq(stats.startingCapital)}
            x2={w - padR}
            y2={yEq(stats.startingCapital)}
            stroke="#475569"
            strokeDasharray="4 4"
            strokeWidth="1"
          />

          <path d={eqArea} fill="url(#eqGradDark)" />
          <path d={eqLine} fill="none" stroke={lineColor} strokeWidth="2.2" strokeLinejoin="round" />

          <text x={padL} y={h - 4} className="font-mono text-[9.5px] fill-[#64748B]">
            {formatShortTime(data[0].time)}
          </text>
          <text x={w - padR} y={h - 4} textAnchor="end" className="font-mono text-[9.5px] fill-[#64748B]">
            {formatShortTime(data[data.length - 1].time)}
          </text>
        </svg>
      </div>

      <div className="w-full">
        <div className="flex items-center justify-between text-[10px] font-mono text-[#64748B]">
          <span>DRAWDOWN %</span>
          <span className="text-[#F43F5E]">Current -{stats.currentDrawdownPct.toFixed(2)}%</span>
        </div>
        <svg viewBox={`0 0 ${w} ${ddH}`} className="w-full h-[54px]">
          <line x1={padL} y1={8} x2={w - padR} y2={8} stroke="#1A2536" />
          <path d={ddArea} fill="rgba(244, 63, 94, 0.22)" />
          <path d={ddLine} fill="none" stroke="#F43F5E" strokeWidth="1.4" />
          <text x={padL - 6} y={11} textAnchor="end" className="font-mono text-[9px] fill-[#64748B]">
            0%
          </text>
          <text x={padL - 6} y={ddH - 6} textAnchor="end" className="font-mono text-[9px] fill-[#F43F5E]">
            -{maxDd.toFixed(1)}%
          </text>
        </svg>
      </div>
    </div>
  );
}
