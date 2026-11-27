import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Loader2,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/utils';

/* ------------------------------- buttons ------------------------------- */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'outline' | 'ghost' | 'danger' | 'subtle';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
};

const sizeClass = {
  sm: 'h-8 px-3 text-[12.5px] rounded-lg gap-1.5',
  md: 'h-10 px-4 text-[13.5px]',
  lg: 'h-12 px-6 text-sm',
  icon: 'h-9 w-9 p-0 rounded-xl',
};

const variantClass = {
  primary: 'btn-primary',
  outline: 'btn-outline',
  ghost: 'btn-ghost',
  danger: 'btn-danger',
  subtle: 'border border-forest-950/[0.06] bg-forest-950/[0.04] text-mist-200 hover:bg-forest-950/[0.08] hover:text-forest-950',
};

export function Button({
  variant = 'outline',
  size = 'md',
  loading,
  leading,
  trailing,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      className={cn('btn', sizeClass[size], variantClass[variant], className)}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : leading}
      {children}
      {trailing}
    </button>
  );
}

export function IconButton({
  label,
  className,
  children,
  active,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      className={cn('icon-btn', active && 'border-accent-line bg-accent-soft text-accent', className)}
      aria-label={label}
      title={label}
      {...rest}
    >
      {children}
    </button>
  );
}

/* -------------------------------- cards -------------------------------- */

export function Card({
  className,
  children,
  interactive,
  glow,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean; glow?: boolean }) {
  return (
    <div
      className={cn('glass', interactive && 'hover-lift', glow && 'shadow-glow-sm', className)}
      {...rest}
    >
      {children}
    </div>
  );
}

export function SectionTitle({
  title,
  hint,
  action,
  className,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mb-4 flex items-end justify-between gap-4', className)}>
      <div>
        <h2 className="text-[15px] font-semibold tracking-tight text-forest-950">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-mist-500">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  children,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mb-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          {eyebrow && <div className="mono-label mb-2 flex items-center gap-2 text-accent/80">{eyebrow}</div>}
          <h1 className="text-balance font-display text-[26px] font-semibold leading-tight tracking-tight text-forest-950 sm:text-[32px]">
            {title}
          </h1>
          {description && <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-mist-400">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

/* -------------------------------- badges ------------------------------- */

export function Badge({
  tone = 'neutral',
  children,
  className,
  dot,
}: {
  tone?: 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'violet';
  children: ReactNode;
  className?: string;
  dot?: boolean;
}) {
  const tones = {
    neutral: 'border-forest-950/10 bg-forest-950/[0.04] text-mist-300',
    accent: 'border-accent-line bg-accent-soft text-accent',
    success: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
    warn: 'border-amber-400/25 bg-amber-400/10 text-amber-300',
    danger: 'border-rose-400/25 bg-rose-400/10 text-rose-300',
    violet: 'border-violet-400/25 bg-violet-400/10 text-violet-300',
  } as const;
  const dots = {
    neutral: 'bg-mist-400',
    accent: 'bg-accent',
    success: 'bg-emerald-400',
    warn: 'bg-amber-400',
    danger: 'bg-rose-400',
    violet: 'bg-violet-400',
  } as const;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
        tones[tone],
        className,
      )}
    >
      {dot && <span className={cn('dot', dots[tone])} />}
      {children}
    </span>
  );
}

/* -------------------------------- inputs ------------------------------- */

export function Field({
  label,
  hint,
  children,
  className,
  htmlFor,
}: {
  label?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <div className={className}>
      {label && (
        <label className="label" htmlFor={htmlFor}>
          {label}
        </label>
      )}
      {children}
      {hint && <p className="mt-1.5 text-[11.5px] leading-relaxed text-mist-500">{hint}</p>}
    </div>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn('field', className)} {...rest} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn('field appearance-none pr-9', className)} {...rest}>
      {children}
    </select>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      {(label || description) && (
        <div className="min-w-0">
          {label && <div className="text-[13.5px] font-medium text-forest-950">{label}</div>}
          {description && <div className="mt-0.5 text-xs leading-relaxed text-mist-500">{description}</div>}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-all duration-300 disabled:opacity-40',
          checked ? 'border-accent/40 bg-accent/25' : 'border-forest-950/10 bg-forest-950/[0.06]',
        )}
      >
        <motion.span
          layout
          transition={{ type: 'spring', stiffness: 500, damping: 34 }}
          className={cn(
            'absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full',
            checked ? 'left-[26px] bg-accent shadow-[0_0_12px_rgb(var(--accent)/0.8)]' : 'left-1 bg-mist-400',
          )}
        />
      </button>
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  size = 'md',
}: {
  options: { value: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
  size?: 'sm' | 'md';
}) {
  const id = useId();
  return (
    <div
      className={cn(
        'inline-flex items-center gap-1 rounded-xl border border-forest-950/[0.07] bg-ink-900/60 p-1',
        className,
      )}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              'relative rounded-lg font-medium transition-colors',
              size === 'sm' ? 'px-2.5 py-1 text-[11.5px]' : 'px-3 py-1.5 text-[12.5px]',
              active ? 'text-forest-950' : 'text-mist-400 hover:text-mist-200',
            )}
          >
            {active && (
              <motion.span
                layoutId={`seg-${id}`}
                className="absolute inset-0 rounded-lg border border-accent/25 bg-accent/10"
                transition={{ type: 'spring', stiffness: 480, damping: 38 }}
              />
            )}
            <span className="relative z-10 flex items-center gap-1.5">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Tabs({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: { id: string; label: string; count?: number; disabled?: boolean }[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn('no-scrollbar flex items-center gap-1 overflow-x-auto border-b border-forest-950/[0.06]', className)}>
      {tabs.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            onClick={() => onChange(t.id)}
            disabled={t.disabled}
            className={cn(
              'relative shrink-0 px-3.5 py-2.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40',
              active ? 'text-forest-950' : 'text-mist-400 hover:text-mist-200',
            )}
          >
            <span className="flex items-center gap-2">
              {t.label}
              {typeof t.count === 'number' && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                    active ? 'bg-accent/20 text-accent' : 'bg-forest-950/[0.06] text-mist-400',
                  )}
                >
                  {t.count}
                </span>
              )}
            </span>
            {active && (
              <motion.span
                layoutId={`tab-${id}`}
                className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent shadow-[0_0_10px_rgb(var(--accent)/0.8)]"
                transition={{ type: 'spring', stiffness: 480, damping: 38 }}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------- modal -------------------------------- */

const SIZE = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' };

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  className,
  dismissible = true,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof SIZE;
  className?: string;
  dismissible?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissible) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, dismissible, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center p-0 sm:items-center sm:p-6">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => dismissible && onClose()}
            className="absolute inset-0 bg-forest-950/40 backdrop-blur-md"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0, y: 24, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.985 }}
            transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
            className={cn(
              'glass-deep relative z-10 max-h-[92dvh] w-full overflow-hidden rounded-t-3xl shadow-panel sm:rounded-2xl',
              SIZE[size],
              className,
            )}
          >
            <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent" />
            {(title || description) && (
              <div className="flex items-start justify-between gap-4 border-b border-forest-950/[0.06] px-5 py-4 sm:px-6">
                <div>
                  {title && <h3 className="text-[15px] font-semibold text-forest-950">{title}</h3>}
                  {description && <p className="mt-1 text-[12.5px] leading-relaxed text-mist-400">{description}</p>}
                </div>
                {dismissible && (
                  <button
                    onClick={onClose}
                    className="rounded-lg p-1.5 text-mist-400 transition-colors hover:bg-forest-950/[0.06] hover:text-forest-950"
                    aria-label="Close"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}
            <div className="max-h-[calc(92dvh-9rem)] overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
            {footer && <div className="flex items-center justify-end gap-2 border-t border-forest-950/[0.06] px-5 py-3.5 sm:px-6">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            size="sm"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}

/* -------------------------------- toasts ------------------------------- */

export type ToastTone = 'success' | 'error' | 'info' | 'echo' | 'warn';
type ToastItem = { id: number; title: string; description?: string; tone: ToastTone };

let pushToast: ((t: Omit<ToastItem, 'id'>) => void) | null = null;

export function toast(title: string, opts: { description?: string; tone?: ToastTone } = {}) {
  pushToast?.({ title, description: opts.description, tone: opts.tone ?? 'info' });
}

const TONE = {
  success: { icon: CheckCircle2, cls: 'text-emerald-300 border-emerald-400/25', bar: 'bg-emerald-400' },
  error: { icon: XCircle, cls: 'text-rose-300 border-rose-400/25', bar: 'bg-rose-400' },
  info: { icon: Info, cls: 'text-sky-300 border-sky-400/25', bar: 'bg-sky-400' },
  echo: { icon: Sparkles, cls: 'text-accent border-accent/30', bar: 'bg-accent' },
  warn: { icon: AlertTriangle, cls: 'text-amber-300 border-amber-400/25', bar: 'bg-amber-400' },
};

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  useEffect(() => {
    pushToast = (t) => {
      const id = ++counter.current;
      setItems((prev) => [...prev.slice(-3), { ...t, id }]);
      window.setTimeout(() => setItems((prev) => prev.filter((x) => x.id !== id)), 4600);
    };
    return () => {
      pushToast = null;
    };
  }, []);

  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-[92px] z-[90] flex flex-col items-center gap-2 px-4 sm:bottom-6 sm:left-auto sm:right-6 sm:items-end sm:px-0">
      <AnimatePresence initial={false}>
        {items.map((t) => {
          const tone = TONE[t.tone];
          const Icon = tone.icon;
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              className={cn(
                'pointer-events-auto relative w-full max-w-sm overflow-hidden rounded-xl border bg-ink-800/95 p-3.5 pr-10 shadow-panel backdrop-blur-xl',
                tone.cls,
              )}
            >
              <div className="flex items-start gap-3">
                <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-forest-950">{t.title}</div>
                  {t.description && <div className="mt-0.5 text-[11.5px] leading-relaxed text-mist-400">{t.description}</div>}
                </div>
              </div>
              <div className={cn('absolute inset-x-0 bottom-0 h-0.5 opacity-60', tone.bar)} />
              <button
                onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
                className="absolute right-2 top-2 rounded-md p-1 text-mist-500 transition-colors hover:text-forest-950"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>,
    document.body,
  );
}

/* ------------------------------ feedback bits ------------------------- */

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      <div className="relative mb-5">
        <div className="absolute inset-0 rounded-2xl bg-accent/10 blur-2xl" />
        <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-forest-950/[0.08] bg-forest-950/[0.03] text-accent">
          {icon}
        </div>
      </div>
      <h3 className="text-[15px] font-semibold text-forest-950">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-mist-500">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className, lines = 1 }: { className?: string; lines?: number }) {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: lines }).map((_, i) => (
        <div
          key={i}
          className={cn('skeleton h-3.5', i === lines - 1 && lines > 1 ? 'w-2/3' : 'w-full', className)}
        />
      ))}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-4 w-4 animate-spin text-accent', className)} />;
}

export function ProgressRing({
  value,
  size = 64,
  stroke = 4,
  children,
}: {
  value: number;
  size?: number;
  stroke?: number;
  children?: ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(43,94,68,0.10)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="rgb(var(--accent))"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.max(0, Math.min(1, value)))}
          style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.16,1,0.3,1)' }}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold text-forest-950">
        {children}
      </span>
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  icon,
  accent,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: ReactNode;
  accent?: boolean;
}) {
  return (
    <div className={cn('glass relative overflow-hidden p-4', accent && 'border-accent/20')}>
      {accent && <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/60 to-transparent" />}
      <div className="flex items-start justify-between gap-3">
        <div className="mono-label">{label}</div>
        {icon && <div className="text-accent/70">{icon}</div>}
      </div>
      <div className="stat-value mt-2">{value}</div>
      {hint && <div className="mt-1 text-[11.5px] text-mist-500">{hint}</div>}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <span className="kbd">{children}</span>;
}

export function CopyButton({ text, className, label = 'Copy' }: { text: string; className?: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast('Could not access the clipboard', { tone: 'error' });
    }
  }, [text]);
  return (
    <button
      onClick={copy}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-mist-400 transition-colors hover:bg-forest-950/[0.06] hover:text-forest-950',
        className,
      )}
      aria-label={label}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? 'Copied' : label}
    </button>
  );
}

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
      className={cn('mx-auto w-full max-w-[1320px] px-4 pb-24 pt-4 sm:px-6 sm:pb-10 lg:px-8', className)}
    >
      {children}
    </motion.div>
  );
}

export function Dot({ tone = 'accent' }: { tone?: 'accent' | 'success' | 'danger' | 'muted' }) {
  const map = { accent: 'bg-accent', success: 'bg-emerald-400', danger: 'bg-rose-400', muted: 'bg-mist-500' };
  return <span className={cn('dot', map[tone], tone !== 'muted' && 'shadow-[0_0_8px_currentColor]')} />;
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="group relative inline-flex">
      {children}
      <span className="pointer-events-none absolute -top-8 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-lg border border-forest-950/10 bg-ink-800 px-2 py-1 text-[11px] text-mist-200 opacity-0 shadow-panel transition-opacity group-hover:opacity-100">
        {label}
      </span>
    </span>
  );
}

export function InlineError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-rose-400/20 bg-rose-400/[0.07] px-3 py-2 text-[12px] text-rose-200">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="leading-relaxed">{message}</span>
    </div>
  );
}

export const ToastContext = createContext<(title: string, tone?: ToastTone) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);
