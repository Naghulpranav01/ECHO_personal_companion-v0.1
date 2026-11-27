import { useId } from 'react';
import type { CoreState } from '../types';
import { cn } from '../lib/utils';

export const STATE_META: Record<CoreState, { color: string; label: string; hint: string }> = {
  ready: { color: 'rgb(var(--accent))', label: 'READY', hint: 'Ambient · listening for you' },
  listening: { color: '#2d7a54', label: 'LISTENING', hint: 'Speak naturally — I’m capturing audio' },
  thinking: { color: '#8f6114', label: 'THINKING', hint: 'Reasoning through your request' },
  speaking: { color: 'rgb(var(--accent))', label: 'SPEAKING', hint: 'Tap to interrupt' },
  analyzing: { color: '#a87922', label: 'ANALYZING', hint: 'Reading your documents and data' },
  searching: { color: '#56782e', label: 'SEARCHING', hint: 'Querying live sources' },
  error: { color: '#a04632', label: 'ATTENTION', hint: 'Something needs your review' },
};

const TICKS = Array.from({ length: 72 }, (_, i) => i);

export function AICore({
  state,
  size = 300,
  levels = [],
  className,
  label,
  hint,
  showStatus = true,
  onClick,
}: {
  state: CoreState;
  size?: number;
  levels?: number[];
  className?: string;
  label?: string;
  hint?: string;
  showStatus?: boolean;
  onClick?: () => void;
}) {
  const uid = useId().replace(/:/g, '');
  const meta = STATE_META[state];
  const active = state !== 'ready';

  return (
    <div
      className={cn('relative inline-flex flex-col items-center', className)}
      style={{ width: size, color: meta.color }}
    >
      <div
        className="absolute left-1/2 top-1/2 -z-10 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl transition-all duration-700"
        style={{
          width: size * 0.92,
          height: size * 0.92,
          background: `radial-gradient(circle, ${meta.color}38, transparent 68%)`,
          opacity: active ? 0.9 : 0.55,
        }}
      />

      <button
        type="button"
        onClick={onClick}
        className={cn('relative block aspect-square w-full', onClick && 'cursor-pointer')}
        aria-label={label ?? meta.label}
        tabIndex={onClick ? 0 : -1}
      >
        <svg viewBox="0 0 400 400" className="h-full w-full overflow-visible" style={{ color: meta.color }}>
          <defs>
            <radialGradient id={`orb-${uid}`} cx="0.42" cy="0.34" r="0.7">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
              <stop offset="32%" stopColor={meta.color} stopOpacity="0.9" />
              <stop offset="72%" stopColor={meta.color} stopOpacity="0.28" />
              <stop offset="100%" stopColor={meta.color} stopOpacity="0" />
            </radialGradient>
            <radialGradient id={`halo-${uid}`} cx="0.5" cy="0.5" r="0.5">
              <stop offset="60%" stopColor={meta.color} stopOpacity="0.18" />
              <stop offset="100%" stopColor={meta.color} stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`arc-${uid}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={meta.color} stopOpacity="0" />
              <stop offset="55%" stopColor={meta.color} stopOpacity="0.9" />
              <stop offset="100%" stopColor={meta.color} stopOpacity="0" />
            </linearGradient>
            <clipPath id={`clip-${uid}`}>
              <circle cx="200" cy="200" r="112" />
            </clipPath>
          </defs>

          {/* ambient halo */}
          <circle cx="200" cy="200" r="196" fill={`url(#halo-${uid})`} />

          {/* outer tick ring */}
          <g className={cn(state === 'ready' ? 'animate-[spin_120s_linear_infinite]' : state === 'thinking' || state === 'analyzing' ? 'animate-[spin_18s_linear_infinite]' : 'animate-[spin_60s_linear_infinite]')}>
            {TICKS.map((i) => {
              const angle = (i / TICKS.length) * 360;
              const major = i % 6 === 0;
              const lit =
                (state === 'analyzing' && i % 18 === 0) ||
                (state === 'listening' && i % 3 === 0) ||
                (state === 'searching' && i % 9 === 0);
              return (
                <line
                  key={i}
                  x1="200"
                  y1={major ? 10 : 14}
                  x2="200"
                  y2={major ? 24 : 20}
                  stroke="currentColor"
                  strokeWidth={major ? 1.6 : 1}
                  strokeLinecap="round"
                  opacity={lit ? 0.8 : major ? 0.34 : 0.14}
                  transform={`rotate(${angle} 200 200)`}
                />
              );
            })}
          </g>

          {/* outer progress arc */}
          <g className="origin-center animate-[spin_9s_linear_infinite]">
            <circle
              cx="200"
              cy="200"
              r="178"
              fill="none"
              stroke={`url(#arc-${uid})`}
              strokeWidth="1.6"
              strokeDasharray="160 1200"
              strokeLinecap="round"
            />
          </g>
          <g className="origin-center animate-[spin_14s_linear_infinite_reverse]">
            <circle
              cx="200"
              cy="200"
              r="178"
              fill="none"
              stroke={`url(#arc-${uid})`}
              strokeWidth="1"
              strokeDasharray="50 1200"
              strokeLinecap="round"
              opacity="0.7"
            />
          </g>

          {/* dashed inner ring */}
          <circle
            cx="200"
            cy="200"
            r="150"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1"
            strokeDasharray="1.5 7"
            className="origin-center animate-[spin_38s_linear_infinite_reverse]"
          />

          {/* state-specific orbital rings */}
          {(state === 'thinking' || state === 'searching') && (
            <g className="opacity-80">
              {[0, 60, 120].map((rot, i) => (
                <g key={rot} transform={`rotate(${rot} 200 200)`} className="origin-center" style={{ animation: `spin ${7 + i * 3}s linear infinite` }}>
                  <ellipse
                    cx="200"
                    cy="200"
                    rx={148 - i * 8}
                    ry={52 - i * 6}
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity="0.32"
                    strokeWidth="1"
                    strokeDasharray="4 9"
                  />
                  <circle cx={200 + (148 - i * 8)} cy="200" r={i === 0 ? 3.4 : 2.4} fill="currentColor" />
                </g>
              ))}
            </g>
          )}

          {/* analyzing radar sweep */}
          {state === 'analyzing' && (
            <g clipPath={`url(#clip-${uid})`} opacity="0.75">
              <g className="origin-center animate-[spin_3.6s_linear_infinite]">
                <path d="M200 200 L200 60 A140 140 0 0 1 300 105 Z" fill="currentColor" opacity="0.16" />
                <line x1="200" y1="200" x2="200" y2="58" stroke="currentColor" strokeWidth="1.4" opacity="0.7" />
              </g>
              {[0, 1, 2].map((i) => (
                <circle key={i} cx="200" cy="200" r={44 + i * 28} fill="none" stroke="currentColor" strokeOpacity="0.16" strokeWidth="1" />
              ))}
            </g>
          )}

          {/* expanding listening waves */}
          {state === 'listening' &&
            [0, 1, 2].map((i) => (
              <circle
                key={i}
                cx="200"
                cy="200"
                r="96"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                className="animate-pulse-ring origin-center"
                style={{ animationDelay: `${i * 0.9}s` }}
              />
            ))}

          {/* waveform ring — live mic levels while listening, envelope while speaking */}
          {(state === 'speaking' || state === 'listening') && levels.length > 0 && (
            <g>
              {Array.from({ length: 56 }).map((_, i) => {
                const v = levels[i % levels.length] ?? 0.1;
                const len = 6 + v * 54;
                return (
                  <rect
                    key={i}
                    x="199"
                    y={200 - 128 - len}
                    width="2"
                    height={len}
                    rx="1"
                    fill="currentColor"
                    opacity={0.22 + v * 0.62}
                    transform={`rotate(${(i / 56) * 360} 200 200)`}
                  />
                );
              })}
            </g>
          )}

          {/* glass disc */}
          <circle cx="200" cy="200" r="112" fill="rgb(var(--c-ink-900))" opacity="0.82" />
          <circle cx="200" cy="200" r="112" fill="none" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.2" />
          <circle cx="200" cy="200" r="102" fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="0.8" />

          {/* scanning line */}
          {(state === 'analyzing' || state === 'searching') && (
            <g clipPath={`url(#clip-${uid})`}>
              <rect x="88" y="88" width="224" height="2.4" fill="currentColor" opacity="0.5" className="animate-scanline" />
            </g>
          )}

          {/* core orb */}
          <g className={cn(state === 'speaking' ? 'animate-[breathe_1.6s_ease-in-out_infinite]' : 'animate-breathe')} style={{ transformOrigin: '200px 200px' }}>
            <circle cx="200" cy="200" r="76" fill={`url(#orb-${uid})`} />
            <circle cx="200" cy="200" r="44" fill="none" stroke="#fff" strokeOpacity="0.16" strokeWidth="0.8" strokeDasharray="2 4" className="origin-center animate-[spin_22s_linear_infinite]" />
            <circle cx="200" cy="200" r="5" fill="#fff" opacity="0.95" />
          </g>

          {/* ECHO soundwave glyph */}
          <g stroke="currentColor" strokeLinecap="round" fill="none" opacity={state === 'error' ? 0.9 : 0.85}>
            <path d="M178 190a14 14 0 0 1 0 20" strokeWidth="2" />
            <path d="M170 182a26 26 0 0 1 0 36" strokeWidth="1.6" opacity="0.6" />
            <path d="M222 190a14 14 0 0 0 0 20" strokeWidth="2" />
            <path d="M230 182a26 26 0 0 0 0 36" strokeWidth="1.6" opacity="0.6" />
          </g>

          {/* error marker */}
          {state === 'error' && (
            <g>
              <circle cx="200" cy="200" r="150" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.4" strokeDasharray="8 10" className="origin-center animate-[spin_26s_linear_infinite]" />
            </g>
          )}

          {/* orbiting satellites */}
          {(state === 'ready' || state === 'speaking') && (
            <g className="origin-center animate-[spin_16s_linear_infinite]">
              <circle cx="200" cy="60" r="2.6" fill="currentColor" opacity="0.9" />
              <circle cx="340" cy="200" r="1.8" fill="currentColor" opacity="0.5" />
              <circle cx="200" cy="340" r="1.4" fill="currentColor" opacity="0.4" />
            </g>
          )}
        </svg>
      </button>

      {showStatus && (
        <div className="pointer-events-none mt-3 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2 rounded-full border border-forest-950/[0.08] bg-ink-900/70 px-3 py-1 backdrop-blur">
            <span
              className={cn('dot', active && 'animate-pulse')}
              style={{ background: meta.color, boxShadow: `0 0 10px ${meta.color}` }}
            />
            <span className="font-mono text-[9.5px] uppercase tracking-[0.24em]" style={{ color: meta.color }}>
              {label ?? meta.label}
            </span>
          </div>
          {hint !== '' && (
            <span className="hidden max-w-[240px] text-center text-[11px] leading-snug text-mist-500 sm:block">{hint ?? meta.hint}</span>
          )}
        </div>
      )}
    </div>
  );
}
