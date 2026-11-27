import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Cloud,
  CornerDownLeft,
  Cpu,
  Download,
  Mic,
  Palette,
  Plus,
  Search,
  Sparkles,
  Upload,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { runtimeLabel } from '../lib/llm';
import { supportsRecognition } from '../lib/speech';
import { actions, useEcho } from '../lib/store';
import { cn, download, now } from '../lib/utils';
import { NAV } from './Shell';
import { Kbd, toast } from './ui';

type Item = {
  id: string;
  label: string;
  hint?: string;
  group: 'Ask ECHO' | 'Navigate' | 'Actions';
  icon: LucideIcon;
  run: () => void;
};

const ACCENTS = ['forest', 'meadow', 'harvest', 'sage', 'clay', 'citrus'] as const;

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const settings = useEcho((s) => s.settings);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelected(0);
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open]);

  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  const actionsList: Item[] = useMemo(
    () => [
      { id: 'new-chat', label: 'New conversation', hint: 'Open a fresh thread', group: 'Actions', icon: Plus, run: () => go('/chat?new=1') },
      { id: 'voice', label: 'Start a voice session', hint: 'Live mic, transcription, speech', group: 'Actions', icon: Mic, run: () => go('/voice?listen=1') },
      { id: 'upload', label: 'Upload a file', hint: 'PDF, DOCX, XLSX, CSV', group: 'Actions', icon: Upload, run: () => go('/files?upload=1') },
      { id: 'add-task', label: 'Add a task', group: 'Actions', icon: Plus, run: () => go('/tasks?new=1') },
      {
        id: 'accent',
        label: 'Cycle interface accent',
        hint: `Current: ${settings.accent}`,
        group: 'Actions',
        icon: Palette,
        run: () => {
          const next = ACCENTS[(ACCENTS.indexOf(settings.accent) + 1) % ACCENTS.length];
          actions.setSettings({ accent: next });
          toast(`Accent set to ${next}`, { tone: 'success' });
          onClose();
        },
      },
      {
        id: 'runtime',
        label: settings.mode === 'cloud' ? 'Switch to the Local engine' : 'Switch to Global AI',
        hint: runtimeLabel(settings),
        group: 'Actions',
        icon: settings.mode === 'cloud' ? Cpu : Cloud,
        run: () => {
          if (settings.mode === 'local' && !settings.llm.apiKey.trim()) actions.setLlm({ baseUrl: '/api' });
          actions.setSettings({ mode: settings.mode === 'cloud' ? 'local' : 'cloud' });
          toast(settings.mode === 'cloud' ? 'Local engine active' : 'Global runtime active', { tone: 'success' });
          onClose();
        },
      },
      {
        id: 'wake',
        label: settings.wakeWord ? 'Turn off the wake word' : 'Turn on the wake word',
        hint: supportsRecognition() ? 'Say “Hey ECHO” hands-free' : 'Not supported in this browser',
        group: 'Actions',
        icon: Mic,
        run: () => {
          if (!supportsRecognition()) {
            toast('This browser cannot run background speech recognition', { tone: 'error' });
            onClose();
            return;
          }
          actions.setSettings({ wakeWord: !settings.wakeWord });
          toast(settings.wakeWord ? 'Wake word off' : 'Wake word on · say “Hey ECHO”', { tone: 'success' });
          onClose();
        },
      },
      {
        id: 'export',
        label: 'Export workspace data',
        hint: 'Download a JSON backup',
        group: 'Actions',
        icon: Download,
        run: () => {
          download(`echo-backup-${now().slice(0, 10)}.json`, actions.exportState(), 'application/json');
          toast('Workspace exported', { tone: 'success' });
          onClose();
        },
      },
    ],
    [settings.accent, onClose],
  );

  const navItems: Item[] = useMemo(
    () =>
      NAV.map((n) => ({
        id: `nav-${n.to}`,
        label: n.label,
        hint: 'Open screen',
        group: 'Navigate' as const,
        icon: n.icon,
        run: () => go(n.to),
      })),
    [onClose, settings],
  );

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    const all = [...navItems, ...actionsList];
    if (!q) return all;
    return all.filter((i) => `${i.label} ${i.hint ?? ''}`.toLowerCase().includes(q));
  }, [q, navItems, actionsList]);

  const items: Item[] = useMemo(() => {
    const ask: Item[] = q
      ? [
          {
            id: 'ask',
            label: `Ask ECHO: “${query.trim()}”`,
            hint: 'Send to the assistant',
            group: 'Ask ECHO',
            icon: Sparkles,
            run: () => go(`/chat?q=${encodeURIComponent(query.trim())}`),
          },
        ]
      : [];
    return [...ask, ...filtered];
  }, [q, query, filtered]);

  useEffect(() => {
    setSelected(0);
  }, [q]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelected((s) => Math.min(s + 1, items.length - 1));
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelected((s) => Math.max(s - 1, 0));
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        items[selected]?.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, items, selected, onClose]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const groups: Item['group'][] = ['Ask ECHO', 'Actions', 'Navigate'];

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[75] flex items-start justify-center px-4 pt-[12vh]">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-forest-950/40 backdrop-blur-md"
          />
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.985 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="glass-deep relative z-10 w-full max-w-[620px] overflow-hidden shadow-panel"
          >
            <div className="flex items-center gap-3 border-b border-forest-950/[0.06] px-4">
              <Search className="h-4 w-4 shrink-0 text-accent" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search screens, run a command, or ask ECHO anything…"
                className="h-14 flex-1 bg-transparent text-[14px] text-forest-950 placeholder:text-mist-500 focus:outline-none"
              />
              <Kbd>ESC</Kbd>
            </div>
            <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
              {items.length === 0 && (
                <div className="px-4 py-10 text-center text-[12.5px] text-mist-500">
                  No matches. Press <span className="text-mist-300">Enter</span> to ask ECHO directly.
                </div>
              )}
              {groups.map((group) => {
                const groupItems = items.filter((i) => i.group === group);
                if (!groupItems.length) return null;
                return (
                  <div key={group} className="mb-1">
                    <div className="mono-label px-3 pb-1 pt-2 text-[8.5px] text-mist-600">{group}</div>
                    {groupItems.map((item) => {
                      const index = items.indexOf(item);
                      const active = index === selected;
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          data-index={index}
                          onMouseEnter={() => setSelected(index)}
                          onClick={item.run}
                          className={cn(
                            'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors',
                            active ? 'bg-accent/[0.12] text-forest-950' : 'text-mist-300 hover:bg-forest-950/[0.04]',
                          )}
                        >
                          <span
                            className={cn(
                              'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border',
                              active ? 'border-accent/30 bg-accent/15 text-accent' : 'border-forest-950/[0.06] bg-forest-950/[0.03] text-mist-400',
                            )}
                          >
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px]">{item.label}</span>
                            {item.hint && <span className="block truncate text-[10.5px] text-mist-500">{item.hint}</span>}
                          </span>
                          {active && <ArrowRight className="h-3.5 w-3.5 text-accent" />}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between border-t border-forest-950/[0.06] px-4 py-2.5 text-[10.5px] text-mist-500">
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <Kbd>↑</Kbd>
                  <Kbd>↓</Kbd> navigate
                </span>
                <span className="flex items-center gap-1">
                  <CornerDownLeft className="h-3 w-3" /> open
                </span>
              </span>
              <span className="font-mono tracking-wider">ECHO COMMAND</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
