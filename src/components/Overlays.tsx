import { AnimatePresence, motion } from 'framer-motion';
import {
  BatteryCharging,
  Bell,
  Check,
  FileSearch,
  Keyboard,
  Lock,
  Mic,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useEffect, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import type { Settings } from '../types';
import { actions, getState } from '../lib/store';
import type { RemoteCommand } from '../lib/devices';
import { cn } from '../lib/utils';
import { EchoLogo, EchoMark, EchoWordmark } from './Logo';
import { Badge, Button, Field, Input, Modal, Segmented } from './ui';
import { toast } from './ui';

/* ------------------------------ boot splash ----------------------------- */

const BOOT_LINES = [
  'Initialising neural core',
  'Loading local reasoning engine',
  'Indexing memory vault',
  'Linking device bridge',
  'Calibrating voice interface',
];

export function BootSplash({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const timers: number[] = [];
    BOOT_LINES.forEach((_, i) => {
      timers.push(window.setTimeout(() => setStep(i + 1), 260 + i * 330));
    });
    timers.push(window.setTimeout(() => setLeaving(true), 2350));
    timers.push(window.setTimeout(onDone, 2750));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [onDone]);

  return createPortal(
    <AnimatePresence>
      {!leaving && (
        <motion.div
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, filter: 'blur(8px)' }}
          transition={{ duration: 0.45 }}
          className="fixed inset-0 z-[120] flex flex-col items-center justify-center overflow-hidden bg-ink-950"
        >
          <div className="app-bg opacity-90" />
          <div className="noise" />
          <div className="relative flex flex-col items-center px-6">
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
              className="relative"
            >
              <div className="absolute inset-0 animate-breathe rounded-full bg-accent/20 blur-3xl" />
              <EchoMark size={92} glow />
            </motion.div>
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.25, duration: 0.6 }}
              className="mt-7 flex flex-col items-center"
            >
              <EchoWordmark className="text-[30px] tracking-[0.44em]" />
              <div className="mono-label mt-2 text-[9px] tracking-[0.3em] text-mist-500">
                ONE AI · EVERY DEVICE · EVERYWHERE
              </div>
            </motion.div>

            <div className="mt-10 w-[260px] space-y-1.5 font-mono text-[10px]">
              {BOOT_LINES.map((line, i) => {
                const done = i < step;
                return (
                  <motion.div
                    key={line}
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: i <= step ? 1 : 0.2, x: 0 }}
                    transition={{ duration: 0.25 }}
                    className="flex items-center justify-between gap-3"
                  >
                    <span className={done ? 'text-mist-400' : 'text-mist-600'}>{line}</span>
                    {done ? (
                      <Check className="h-3 w-3 text-accent" />
                    ) : (
                      <span className="h-1 w-1 animate-pulse rounded-full bg-mist-600" />
                    )}
                  </motion.div>
                );
              })}
            </div>

            <div className="mt-6 h-[2px] w-[260px] overflow-hidden rounded-full bg-forest-950/[0.06]">
              <motion.div
                initial={{ width: '0%' }}
                animate={{ width: `${Math.min(100, (step / BOOT_LINES.length) * 100)}%` }}
                transition={{ duration: 0.35 }}
                className="h-full rounded-full bg-accent shadow-[0_0_12px_rgb(var(--accent))]"
              />
            </div>

            <div className="mt-12 text-center">
              <div className="text-[10px] uppercase tracking-[0.22em] text-mist-600">Created by</div>
              <div className="mt-1 text-[12px] text-mist-300">Naghul Pranav K R</div>
            </div>
          </div>
          <button
            onClick={() => {
              setLeaving(true);
              window.setTimeout(onDone, 200);
            }}
            className="absolute bottom-6 right-6 rounded-lg border border-forest-950/10 px-3 py-1.5 text-[10.5px] text-mist-500 transition-colors hover:border-forest-950/20 hover:text-mist-200"
          >
            Skip intro
          </button>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/* ------------------------------- onboarding ----------------------------- */

export function Welcome({ open, onDone }: { open: boolean; onDone: () => void }) {
  const [name, setName] = useState(getState().settings.name);
  const [language, setLanguage] = useState<Settings['language']>(getState().settings.language);
  const [demo, setDemo] = useState(false);

  const finish = () => {
    actions.setSettings({ name: name.trim(), onboarded: true, language });
    if (demo) actions.seedDemo();
    onDone();
  };

  return (
    <Modal open={open} onClose={finish} size="lg" className="overflow-hidden">
      <div className="grid gap-6 sm:grid-cols-[1.05fr_1fr] sm:gap-8">
        <div>
          <div className="flex items-center gap-3">
            <EchoMark size={40} glow />
            <div>
              <EchoWordmark className="text-[16px]" />
              <div className="mono-label mt-0.5 text-[8.5px]">PERSONAL AI · FIRST BOOT</div>
            </div>
          </div>
          <h2 className="mt-6 text-balance font-display text-[26px] font-semibold leading-tight text-forest-950">
            One AI.
            <br />
            Every device. Everywhere.
          </h2>
          <p className="mt-3 text-[13px] leading-relaxed text-mist-400">
            ECHO is your voice-first personal intelligence — documents, data, memory, reminders and paired devices in one
            calm interface.
          </p>
          <ul className="mt-5 space-y-2.5">
            {[
              { icon: Mic, text: 'Talk in English, Hindi or Tamil' },
              { icon: FileSearch, text: 'Understand documents, data, images & media' },
              { icon: Sparkles, text: 'Remember what matters in this browser' },
              { icon: ShieldCheck, text: 'Local-first — your data stays in this browser' },
            ].map((f) => (
              <li key={f.text} className="flex items-center gap-2.5 text-[12px] text-mist-300">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-forest-950/[0.07] bg-forest-950/[0.03] text-accent/80">
                  <f.icon className="h-3.5 w-3.5" />
                </span>
                {f.text}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[10.5px] leading-relaxed text-mist-500">
            Reminders are checked only while ECHO is open in this browser; background tabs may delay them.
          </p>
        </div>

        <div className="sm:border-l sm:border-forest-950/[0.06] sm:pl-8">
          <div className="mono-label mb-3 text-[9px]">Set up your assistant</div>
          <Field label="What should I call you?">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && finish()}
            />
          </Field>
          <Field label="Voice language" className="mt-4">
            <Segmented
              value={language}
              onChange={setLanguage}
              options={[
                { value: 'en-IN', label: 'EN' },
                { value: 'hi-IN', label: 'हिं' },
                { value: 'ta-IN', label: 'தமி' },
              ]}
            />
          </Field>

          <div className="mt-5 grid gap-2">
            <button
              onClick={() => {
                setDemo(true);
                actions.seedDemo();
                actions.setSettings({ name: name.trim(), onboarded: true, language });
                onDone();
              }}
              className="group flex items-start gap-3 rounded-xl border border-accent/25 bg-accent/[0.07] p-3 text-left transition-all hover:border-accent/45 hover:bg-accent/[0.11]"
            >
              <Wand2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-[12.5px] font-medium text-forest-950">
                  Load demo workspace
                  <Badge tone="accent">recommended</Badge>
                </span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-mist-400">
                  A demo conversation, memories and tasks so every screen has something real to work with.
                </span>
              </span>
            </button>
            <button
              onClick={finish}
              className="group flex items-start gap-3 rounded-xl border border-forest-950/[0.07] bg-forest-950/[0.02] p-3 text-left transition-all hover:border-forest-950/[0.15] hover:bg-forest-950/[0.04]"
            >
              <Trash2 className="mt-0.5 h-4 w-4 shrink-0 text-mist-400" />
              <span className="min-w-0">
                <span className="block text-[12.5px] font-medium text-forest-950">Start with a clean workspace</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-mist-500">
                  Nothing pre-filled — you add everything yourself.
                </span>
              </span>
            </button>
          </div>

          <div className="mt-5 flex items-center gap-2 border-t border-forest-950/[0.06] pt-4 text-[10px] text-mist-500">
            <Keyboard className="h-3.5 w-3.5" />
            Press <span className="font-mono text-mist-300">Ctrl K</span> any time for commands
          </div>
          <div className="mt-2 text-[10px] text-mist-600">Created by Naghul Pranav K R</div>
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------- lock --------------------------------- */

export function LockOverlay({
  locked,
  from,
  onUnlock,
}: {
  locked: boolean;
  from?: string;
  onUnlock: () => void;
}) {
  return createPortal(
    <AnimatePresence>
      {locked && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[130] flex flex-col items-center justify-center bg-ink-950/97 backdrop-blur-2xl"
        >
          <div className="app-bg opacity-60" />
          <div className="relative flex flex-col items-center px-6 text-center">
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.1, duration: 0.5 }}
              className="relative"
            >
              <div className="absolute inset-0 rounded-full bg-rose-500/15 blur-3xl" />
              <div className="relative flex h-24 w-24 items-center justify-center rounded-full border border-rose-400/30 bg-rose-400/[0.06]">
                <Lock className="h-9 w-9 text-rose-300" />
              </div>
            </motion.div>
            <div className="mono-label mt-7 text-[9px] tracking-[0.3em] text-rose-300/80">SESSION LOCKED</div>
            <h1 className="mt-2 font-display text-2xl font-semibold text-forest-950">This screen is locked</h1>
            <p className="mt-2 max-w-sm text-[13px] leading-relaxed text-mist-400">
              ECHO locked this device{from ? ` at the request of ${from}` : ''}. Listening, reminders and incoming device actions are paused until you unlock.
            </p>
            <Button variant="primary" size="lg" className="mt-7" onClick={onUnlock} leading={<ShieldCheck className="h-4 w-4" />}>
              Unlock this screen
            </Button>
            <div className="mt-5 text-[10px] text-mist-600">Approved remote command · logged in activity</div>
            <div className="mt-1 text-[10px] text-mist-600">ECHO by Naghul Pranav K R</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/* --------------------------- command consent --------------------------- */

const COMMAND_META: Record<string, { label: string; detail: string; icon: ComponentType<{ className?: string }>; sensitive: boolean }> = {
  lock: { label: 'Lock this screen', detail: 'The screen locks immediately and stays locked until you unlock it.', icon: Lock, sensitive: true },
  'open-app': { label: 'Open an app or link', detail: 'Opens the requested URL in a new browser tab.', icon: Sparkles, sensitive: true },
  notify: { label: 'Show a notification', detail: 'Displays a message from the paired device.', icon: Bell, sensitive: false },
  battery: { label: 'Share battery status', detail: 'Returns the battery level of this device.', icon: BatteryCharging, sensitive: false },
  status: { label: 'Share device status', detail: 'Returns online and screen state.', icon: ShieldCheck, sensitive: false },
};

export function CommandConsent({
  cmd,
  onRespond,
}: {
  cmd: RemoteCommand | null;
  onRespond: (accepted: boolean) => void;
}) {
  const meta = cmd ? COMMAND_META[cmd.command] ?? { label: cmd.command, detail: 'Remote command', icon: Sparkles, sensitive: true } : null;
  const app = cmd?.payload ? ((cmd.payload as any).app as string | undefined) : undefined;

  return (
    <Modal
      open={!!cmd}
      onClose={() => onRespond(false)}
      title="Remote command request"
      description="ECHO asks for your approval before running device actions."
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => onRespond(false)}>
            Decline
          </Button>
          <Button variant="primary" size="sm" onClick={() => onRespond(true)}>
            Approve once
          </Button>
        </>
      }
    >
      {meta && (
        <>
          <div className="flex items-start gap-3 rounded-xl border border-forest-950/[0.07] bg-forest-950/[0.02] p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-accent/25 bg-accent/10 text-accent">
              <meta.icon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-forest-950">{meta.label}{app ? ` · ${app}` : ''}</div>
              <div className="mt-0.5 text-[11.5px] leading-relaxed text-mist-400">{meta.detail}</div>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between rounded-lg border border-forest-950/[0.06] px-3 py-2 text-[11px]">
            <span className="text-mist-500">Requested by</span>
            <span className="text-mist-200">{cmd?.from.name}</span>
          </div>
          <div className="mt-2 flex items-center justify-between rounded-lg border border-forest-950/[0.06] px-3 py-2 text-[11px]">
            <span className="text-mist-500">Device</span>
            <span className="text-mist-200">{cmd?.from.os}</span>
          </div>
          <div className={cn('mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-[11px] leading-relaxed', meta.sensitive ? 'border border-amber-400/20 bg-amber-400/[0.06] text-amber-200' : 'text-mist-500')}>
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {meta.sensitive
              ? 'Sensitive action. Only approve if you made this request from another of your devices.'
              : 'This command only shares status information.'}
          </div>
        </>
      )}
    </Modal>
  );
}

/* ----------------------------- reminders ------------------------------- */

export function useReminderEngine(suspended: boolean) {
  useEffect(() => {
    if (suspended) return;
    const tick = () => {
      const { tasks, settings } = getState();
      const due = tasks.filter((t) => {
        if (t.done || t.notified) return false;
        const at = t.remindAt ?? t.dueAt;
        return at ? new Date(at).getTime() <= Date.now() : false;
      });
      due.forEach((t) => {
        actions.markNotified(t.id);
        toast(`Reminder · ${t.title}`, {
          description: t.dueAt ? `Due ${new Date(t.dueAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · Browser reminder while ECHO is open` : 'From your task list · Browser reminder while ECHO is open',
          tone: 'echo',
        });
        if (settings.notifications && 'Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification('ECHO · Reminder', { body: t.title });
          } catch {
            /* ignore */
          }
        }
      });
    };
    tick();
    const id = window.setInterval(tick, 20000);
    return () => window.clearInterval(id);
  }, [suspended]);
}
