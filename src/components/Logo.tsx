import { cn } from '../lib/utils';

export function EchoMark({ size = 36, className, glow = false }: { size?: number; className?: string; glow?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={cn(glow && 'drop-shadow-[0_0_14px_rgb(var(--accent)/0.55)]', className)}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="echo-mark-grad" x1="10" y1="8" x2="54" y2="58" gradientUnits="userSpaceOnUse">
          <stop stopColor="rgb(var(--accent))" />
          <stop offset="1" stopColor="rgb(var(--accent-2))" />
        </linearGradient>
        <radialGradient id="echo-mark-core" cx="0.5" cy="0.42" r="0.7">
          <stop stopColor="#fff" stopOpacity="0.95" />
          <stop offset="0.55" stopColor="rgb(var(--accent))" />
          <stop offset="1" stopColor="rgb(var(--accent-2))" stopOpacity="0.2" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="21" stroke="url(#echo-mark-grad)" strokeWidth="1.6" strokeOpacity="0.9" />
      <circle cx="32" cy="32" r="21" stroke="url(#echo-mark-grad)" strokeWidth="4" strokeOpacity="0.1" />
      <circle
        cx="32"
        cy="32"
        r="14.5"
        stroke="rgb(var(--accent))"
        strokeOpacity="0.55"
        strokeWidth="1.2"
        strokeDasharray="2.5 5.5"
      />
      <circle cx="32" cy="32" r="6.2" fill="url(#echo-mark-core)" />
      <circle cx="32" cy="32" r="1.6" fill="#fff" fillOpacity="0.95" />
      <path d="M32 4.5v5.2M32 54.3v5.2M4.5 32h5.2M54.3 32h5.2" stroke="rgb(var(--accent))" strokeOpacity="0.65" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function EchoWordmark({ className, subtle = false }: { className?: string; subtle?: boolean }) {
  return (
    <span
      className={cn(
        'bg-gradient-to-r from-forest-950 via-forest-800 to-accent bg-clip-text font-display text-[17px] font-semibold tracking-[0.34em] text-transparent',
        subtle && 'text-forest-950 bg-none',
        className,
      )}
    >
      ECHO
    </span>
  );
}

export function EchoLogo({
  compact = false,
  size = 34,
  className,
}: {
  compact?: boolean;
  size?: number;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <div className="relative flex items-center justify-center">
        <div className="absolute inset-0 rounded-full bg-accent/15 blur-xl" />
        <EchoMark size={size} glow />
      </div>
      {!compact && (
        <div className="min-w-0">
          <EchoWordmark />
          <div className="mono-label mt-0.5 truncate text-[8.5px] text-mist-500">Personal AI · v1.0</div>
        </div>
      )}
    </div>
  );
}
