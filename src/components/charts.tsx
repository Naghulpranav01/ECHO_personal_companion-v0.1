import { useId, useMemo, useState } from 'react';
import type { ChartSpec } from '../types';
import { cn } from '../lib/utils';
import { fmtNumber } from '../lib/analysis';

const W = 720;
const H = 260;
const PAD = { top: 22, right: 18, bottom: 42, left: 54 };

function compact(n: number) {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function axisLabels(max: number, count = 4) {
  const step = max / count;
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}

function niceTicks(maxV: number, minV: number, count = 4) {
  const range = maxV - minV || 1;
  const raw = range / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
  const start = Math.floor(minV / step) * step;
  const end = Math.ceil(maxV / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Number(v.toFixed(6)));
  return ticks;
}

function truncLabel(s: string, n = 13) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export function ChartView({ spec, className, height = 260 }: { spec: ChartSpec; className?: string; height?: number }) {
  if (!spec.labels.length) return null;
  if (spec.type === 'donut') return <DonutChart spec={spec} className={className} height={height} />;
  if (spec.type === 'line') return <LineChart spec={spec} className={className} height={height} />;
  return <BarChart spec={spec} className={className} height={height} />;
}

export function BarChart({ spec, className, height = 260 }: { spec: ChartSpec; className?: string; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const uid = useId().replace(/:/g, '');
  const values = spec.series[0]?.values ?? [];
  const n = values.length;
  const maxV = Math.max(0, ...values);
  const minV = Math.min(0, ...values);
  const ticks = niceTicks(maxV, minV);
  const top = Math.max(maxV, ...ticks);
  const bottom = Math.min(minV, ...ticks);
  const range = top - bottom || 1;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plotH - ((v - bottom) / range) * plotH;
  const zeroY = y(0);
  const slot = plotW / Math.max(n, 1);
  const barW = Math.min(54, slot * 0.56);
  const unit = spec.unit ?? '';

  return (
    <div className={cn('relative w-full', className)} style={{ height }}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full overflow-visible text-accent" preserveAspectRatio="none">
        <defs>
          <linearGradient id={`bar-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.95" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.28" />
          </linearGradient>
          <linearGradient id={`bar-hover-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="1" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              stroke="rgba(43,94,68,0.10)"
              strokeDasharray={t === 0 ? '0' : '3 6'}
            />
            <text x={PAD.left - 12} y={y(t) + 3.5} textAnchor="end" className="fill-mist-500" style={{ fontSize: 10 }}>
              {compact(t)}
            </text>
          </g>
        ))}
        {values.map((v, i) => {
          const x = PAD.left + slot * i + (slot - barW) / 2;
          const yTop = Math.min(y(v), zeroY);
          const h = Math.max(2, Math.abs(zeroY - y(v)));
          const isHover = hover === i;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={PAD.left + slot * i} y={PAD.top} width={slot} height={plotH} fill="transparent" />
              <rect
                x={x}
                y={yTop}
                width={barW}
                height={h}
                rx={Math.min(7, barW / 3)}
                fill={`url(#${isHover ? `bar-hover-${uid}` : `bar-${uid}`})`}
                style={{ transition: 'opacity 200ms', opacity: hover === null || isHover ? 1 : 0.45 }}
              />
              {isHover && (
                <rect x={x - 2} y={yTop - 2} width={barW + 4} height={h + 4} rx={9} fill="none" stroke="rgb(var(--accent))" strokeOpacity="0.45" />
              )}
              <text x={PAD.left + slot * i + slot / 2} y={H - PAD.bottom + 18} textAnchor="middle" className="fill-mist-500" style={{ fontSize: 10 }}>
                {truncLabel(spec.labels[i], n > 8 ? 9 : 13)}
              </text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-forest-950/10 bg-ink-900/95 px-2.5 py-1.5 text-center shadow-panel backdrop-blur"
          style={{ left: `${((PAD.left + slot * hover + slot / 2) / W) * 100}%`, top: 4 }}
        >
          <div className="text-[10px] uppercase tracking-wider text-mist-500">{spec.labels[hover]}</div>
          <div className="font-mono text-[12px] font-semibold text-forest-950">
            {fmtNumber(values[hover])}
            {unit}
          </div>
        </div>
      )}
    </div>
  );
}

function smoothPath(points: { x: number; y: number }[]) {
  if (points.length < 2) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const t = 0.18;
    const c1x = p1.x + (p2.x - p0.x) * t;
    const c1y = p1.y + (p2.y - p0.y) * t;
    const c2x = p2.x - (p3.x - p1.x) * t;
    const c2y = p2.y - (p3.y - p1.y) * t;
    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

export function LineChart({ spec, className, height = 260 }: { spec: ChartSpec; className?: string; height?: number }) {
  const uid = useId().replace(/:/g, '');
  const [hover, setHover] = useState<number | null>(null);
  const values = spec.series[0]?.values ?? [];
  const n = values.length;
  const maxV = Math.max(...values, 0);
  const minV = Math.min(...values, 0);
  const ticks = niceTicks(maxV, minV);
  const top = Math.max(maxV, ...ticks);
  const bottom = Math.min(minV, ...ticks);
  const range = top - bottom || 1;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - ((v - bottom) / range) * plotH;
  const pts = values.map((v, i) => ({ x: x(i), y: y(v) }));
  const line = smoothPath(pts);
  const area = `${line} L ${x(n - 1)} ${PAD.top + plotH} L ${x(0)} ${PAD.top + plotH} Z`;
  const unit = spec.unit ?? '';

  return (
    <div className={cn('relative w-full', className)} style={{ height }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-full w-full text-accent"
        preserveAspectRatio="none"
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={`area-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.32" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`stroke-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.55" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="1" />
          </linearGradient>
        </defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="rgba(43,94,68,0.10)" strokeDasharray={t === 0 ? '0' : '3 6'} />
            <text x={PAD.left - 12} y={y(t) + 3.5} textAnchor="end" className="fill-mist-500" style={{ fontSize: 10 }}>
              {compact(t)}
            </text>
          </g>
        ))}
        <path d={area} fill={`url(#area-${uid})`} />
        <path d={line} fill="none" stroke={`url(#stroke-${uid})`} strokeWidth={2.2} strokeLinecap="round" />
        {pts.map((p, i) => (
          <g key={i} onMouseEnter={() => setHover(i)}>
            <rect x={p.x - plotW / (n * 2)} y={PAD.top} width={plotW / n} height={plotH} fill="transparent" />
            {(hover === i || n <= 12) && (
              <circle cx={p.x} cy={p.y} r={hover === i ? 4.5 : 3} fill="rgb(var(--accent))" stroke="#faf6ea" strokeWidth="2" />
            )}
            <text x={p.x} y={H - PAD.bottom + 18} textAnchor="middle" className="fill-mist-500" style={{ fontSize: 10 }}>
              {truncLabel(spec.labels[i], n > 8 ? 8 : 12)}
            </text>
          </g>
        ))}
        {hover !== null && (
          <line x1={pts[hover].x} x2={pts[hover].x} y1={PAD.top} y2={PAD.top + plotH} stroke="rgb(var(--accent))" strokeOpacity="0.25" strokeDasharray="3 4" />
        )}
      </svg>
      {hover !== null && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-forest-950/10 bg-ink-900/95 px-2.5 py-1.5 text-center shadow-panel backdrop-blur"
          style={{ left: `${(pts[hover].x / W) * 100}%`, top: 4 }}
        >
          <div className="text-[10px] uppercase tracking-wider text-mist-500">{spec.labels[hover]}</div>
          <div className="font-mono text-[12px] font-semibold text-forest-950">
            {fmtNumber(values[hover])}
            {unit}
          </div>
        </div>
      )}
    </div>
  );
}

const DONUT_COLORS = ['rgb(var(--accent))', 'rgb(var(--accent-2))', '#7c9a63', '#a04632', '#d0ad59', '#6e8e79', '#8d6e46', '#4f7b56'];

export function DonutChart({ spec, className, height = 260 }: { spec: ChartSpec; className?: string; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const values = spec.series[0]?.values ?? [];
  const total = values.reduce((a, b) => a + Math.abs(b), 0) || 1;
  const labels = spec.labels;
  const size = 180;
  const r = 68;
  const stroke = 26;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const segments = values.map((v, i) => {
    const frac = Math.abs(v) / total;
    const seg = { frac, offset, color: DONUT_COLORS[i % DONUT_COLORS.length] };
    offset += frac;
    return seg;
  });

  return (
    <div className={cn('flex w-full flex-col items-center gap-5 sm:flex-row sm:justify-center', className)} style={{ minHeight: height }}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(43,94,68,0.08)" strokeWidth={stroke} />
          {segments.map((s, i) => (
            <circle
              key={i}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth={hover === i ? stroke + 4 : stroke}
              strokeDasharray={`${Math.max(0, s.frac * circ - 2)} ${circ}`}
              strokeDashoffset={-s.offset * circ}
              strokeLinecap="butt"
              opacity={hover === null || hover === i ? 1 : 0.35}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              style={{ transition: 'opacity 180ms, stroke-width 180ms', cursor: 'pointer' }}
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          {hover === null ? (
            <>
              <span className="text-[9px] uppercase tracking-[0.2em] text-mist-500">{spec.series[0]?.name?.split(' ')[0] ?? 'Total'}</span>
              <span className="mt-0.5 font-display text-lg font-semibold text-forest-950">{compact(total)}</span>
            </>
          ) : (
            <>
              <span className="max-w-[110px] truncate text-[10px] text-mist-400">{labels[hover]}</span>
              <span className="mt-0.5 font-display text-lg font-semibold text-forest-950">
                {spec.unit === '%' ? `${values[hover].toFixed(1)}%` : compact(values[hover])}
              </span>
            </>
          )}
        </div>
      </div>
      <div className="grid w-full max-w-xs grid-cols-1 gap-1.5 sm:max-w-[240px]">
        {labels.slice(0, 8).map((l, i) => (
          <button
            key={i}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            className={cn(
              'flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[11.5px] transition-colors',
              hover === i ? 'bg-forest-950/[0.05] text-forest-950' : 'text-mist-400',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: segments[i].color }} />
              <span className="truncate">{l}</span>
            </span>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-mist-300">
              {spec.unit === '%' ? `${values[i].toFixed(1)}%` : compact(values[i])}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const pts = useMemo(() => {
    if (!values.length) return [];
    const max = Math.max(...values);
    const min = Math.min(...values);
    const range = max - min || 1;
    return values.map((v, i) => ({
      x: (i / Math.max(values.length - 1, 1)) * 100,
      y: 32 - ((v - min) / range) * 28,
    }));
  }, [values]);
  if (!pts.length) return null;
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');
  return (
    <svg viewBox="0 0 100 36" className={cn('h-9 w-full text-accent', className)} preserveAspectRatio="none">
      <path d={`${d} L 100 36 L 0 36 Z`} fill="currentColor" opacity="0.1" />
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
    </svg>
  );
}

export function DataTable({
  headers,
  rows,
  maxHeight = 420,
  className,
  compact,
  highlightRow,
}: {
  headers: string[];
  rows: (string | number | null)[][];
  maxHeight?: number;
  className?: string;
  compact?: boolean;
  highlightRow?: number;
}) {
  return (
    <div className={cn('relative overflow-auto rounded-xl border border-forest-950/[0.07]', className)} style={{ maxHeight }}>
      <table className="w-full border-collapse text-[12.5px]">
        <thead className="sticky top-0 z-10 bg-ink-900/95 backdrop-blur">
          <tr>
            <th className="w-10 border-b border-forest-950/[0.08] px-2 py-2 text-left font-mono text-[10px] font-normal text-mist-500">#</th>
            {headers.map((h, i) => (
              <th key={i} className="whitespace-nowrap border-b border-forest-950/[0.08] px-3 py-2 text-left text-[11px] font-semibold text-mist-300">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr
              key={ri}
              className={cn(
                'row-hover border-b border-forest-950/[0.04] last:border-0',
                highlightRow === ri && 'bg-accent/[0.07]',
              )}
            >
              <td className="px-2 py-1.5 font-mono text-[10px] text-mist-600">{ri + 1}</td>
              {headers.map((_, ci) => {
                const v = row[ci];
                const isNum = typeof v === 'number';
                return (
                  <td
                    key={ci}
                    className={cn(
                      'max-w-[260px] truncate px-3 text-mist-200',
                      compact ? 'py-1' : 'py-1.5',
                      isNum && 'text-right font-mono tabular-nums text-mist-100',
                    )}
                    title={v === null ? '' : String(v)}
                  >
                    {v === null || v === '' ? <span className="text-mist-600">—</span> : isNum ? fmtNumber(v) : String(v)}
                  </td>
                );
              })}
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={headers.length + 1} className="px-3 py-8 text-center text-[12px] text-mist-500">
                No rows to display.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
