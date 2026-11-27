import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  BellPlus,
  Brain,
  FileSearch,
  FileText,
  Globe,
  MessageSquare,
  Mic,
  Send,
  ShieldCheck,
  Sparkles,
  Table2,
  Zap,
} from 'lucide-react';
import type { ActivityKind } from '../types';
import { AICore } from '../components/AICore';
import { Composer } from '../components/Composer';
import { Dot, Page, SectionTitle, Stat, toast } from '../components/ui';
import { useEcho } from '../lib/store';
import { llmReady, runtimeLabel } from '../lib/llm';
import { SUGGESTIONS } from '../lib/echo-engine';
import { greeting, relativeTime, dayLabel } from '../lib/utils';
import { usePresence } from '../lib/devices';
import { useUploader } from '../hooks/useUploader';

const QUICK = [
  { label: 'Ask ECHO', hint: 'Open a new conversation', icon: Sparkles, to: '/chat?new=1', accent: true },
  { label: 'Understand files', hint: 'Docs, eBooks, media & images', icon: FileSearch, to: '/documents' },
  { label: 'Analyse data', hint: 'Excel, ODS & CSV with charts', icon: BarChart3, to: '/data' },
  { label: 'Create reminder', hint: 'Natural language or voice', icon: BellPlus, to: '/tasks?new=1' },
  { label: 'Search web', hint: 'Live results with sources', icon: Globe, to: '/search?focus=1' },
  { label: 'My memory', hint: 'What ECHO remembers', icon: Brain, to: '/memory' },
];

const ACTIVITY_ICON: Record<ActivityKind, typeof Zap> = {
  chat: MessageSquare,
  memory: Brain,
  task: BellPlus,
  file: FileText,
  device: ShieldCheck,
  search: Globe,
  system: Zap,
  voice: Mic,
};

export default function Home() {
  const navigate = useNavigate();
  const settings = useEcho((s) => s.settings);
  const conversations = useEcho((s) => s.conversations);
  const memories = useEcho((s) => s.memories);
  const tasks = useEcho((s) => s.tasks);
  const files = useEcho((s) => s.files);
  const devices = useEcho((s) => s.devices);
  const activity = useEcho((s) => s.activity);

  const [value, setValue] = useState('');
  const [attached, setAttached] = useState<string[]>([]);
  const { uploading, upload, cancel } = useUploader();
  const presence = usePresence();

  const openTasks = tasks.filter((t) => !t.done).length;
  const online = presence.length;

  const recent = useMemo(
    () => [...conversations].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)).slice(0, 4),
    [conversations],
  );

  const send = (text?: string) => {
    const q = (text ?? value).trim();
    if (!q && !attached.length) {
      toast('Say something or attach a file first', { tone: 'warn' });
      return;
    }
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (attached.length) params.set('files', attached.join(','));
    params.set('new', '1');
    setValue('');
    setAttached([]);
    navigate(`/chat?${params.toString()}`);
  };

  return (
    <Page>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="mono-label text-accent/80">ONE AI · EVERY DEVICE · EVERYWHERE</div>
          <h1 className="mt-1.5 font-display text-[27px] font-semibold tracking-tight text-forest-950 sm:text-[34px]">
            {greeting()}
            {settings.name ? `, ${settings.name.split(' ')[0]}` : ''}.
          </h1>
          <p className="mt-1 text-[13px] text-mist-400">
            {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} ·{' '}
            {openTasks ? `${openTasks} task${openTasks === 1 ? '' : 's'} open` : 'all tasks clear'}
            {devices.length ? ` · ${online} device${online === 1 ? '' : 's'} online` : ''}
          </p>
        </div>
        <button
          onClick={() => navigate('/voice')}
          className="flex items-center gap-2 rounded-full border border-accent/25 bg-accent/[0.08] px-4 py-2 text-[12px] font-medium text-accent transition-colors hover:border-accent/45 hover:bg-accent/15"
        >
          <Mic className="h-3.5 w-3.5" />
          Talk to ECHO
        </button>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
        <section className="glass-deep sheen relative overflow-hidden p-5 sm:p-6">
          <div className="pointer-events-none absolute inset-0 bg-radial-accent opacity-70" />
          <div className="relative flex flex-col items-center gap-5 lg:flex-row lg:items-center lg:gap-7">
            <div className="relative flex shrink-0 items-center justify-center">
              <AICore
                state="ready"
                size={244}
                onClick={() => navigate('/voice')}
                label="Open voice assistant"
                hint="Tap the core to talk"
              />
            </div>
            <div className="w-full min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/[0.08] px-2.5 py-1 text-[10.5px] font-medium text-emerald-300">
                  <Dot tone="success" /> CONNECTED
                </span>
                <span className="mono-label text-[9px]">
                  {llmReady(settings) ? `${runtimeLabel(settings).toUpperCase()} · MODEL` : 'LOCAL ENGINE · DOCS · DATA · MEMORY'}
                </span>
              </div>
              <h2 className="mt-3 font-display text-[21px] font-semibold leading-tight text-forest-950 sm:text-[24px]">
                What should we get done{settings.name ? `, ${settings.name.split(' ')[0]}` : ''}?
              </h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-mist-400">
                Speak naturally, upload a document, or ask about your data. ECHO picks the right capability and shows its sources.
              </p>

              <div className="mt-4">
                <Composer
                  value={value}
                  onChange={setValue}
                  onSend={() => send()}
                  busy={uploading}
                  onStop={cancel}
                  files={files}
                  attached={attached}
                  onToggleAttach={(id) =>
                    setAttached((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]))
                  }
                  onUpload={async (list) => {
                    const added = await upload(list);
                    setAttached((a) => [...new Set([...a, ...added.filter((f) => f.status === 'ready').map((f) => f.id)])]);
                  }}
                  placeholder="Ask ECHO anything…"
                  compact
                />
              </div>

              <div className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto pb-1">
                {SUGGESTIONS.slice(0, 4).map((s) => (
                  <button
                    key={s.label}
                    onClick={() => send(s.prompt)}
                    className="shrink-0 rounded-full border border-forest-950/[0.07] bg-forest-950/[0.03] px-2.5 py-1 text-[11px] text-mist-400 transition-colors hover:border-accent/30 hover:text-forest-950"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="glass flex flex-col p-5">
          <SectionTitle
            title="Live system"
            hint="This device and your paired devices"
            action={<BadgeLive online={online} linked={devices.length} />}
          />
          <div className="space-y-2">
            {(presence.length ? presence : []).slice(0, 3).map((p) => (
              <div key={p.sessionId} className="flex items-center gap-2.5 rounded-xl border border-forest-950/[0.05] bg-forest-950/[0.02] px-3 py-2">
                <Dot tone="success" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-medium text-mist-100">{p.name}</div>
                  <div className="truncate text-[10px] text-mist-500">{p.os} · {p.browser}</div>
                </div>
                {p.self && <span className="mono-label text-[8px] text-accent/80">THIS</span>}
              </div>
            ))}
            {!presence.length && (
              <div className="rounded-xl border border-dashed border-forest-950/10 px-3 py-4 text-center text-[11.5px] text-mist-500">
                No live session detected yet.
              </div>
            )}
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <MiniStat label="Tasks" value={openTasks} onClick={() => navigate('/tasks')} />
            <MiniStat label="Files" value={files.length} onClick={() => navigate('/files')} />
            <MiniStat label="Memory" value={memories.length} onClick={() => navigate('/memory')} />
          </div>

          <button
            onClick={() => navigate('/devices')}
            className="mt-3 flex items-center justify-between rounded-xl border border-forest-950/[0.06] px-3 py-2 text-[11.5px] text-mist-300 transition-colors hover:border-accent/25 hover:text-forest-950"
          >
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 text-accent/80" /> Device bridge & pairing
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </section>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
        {QUICK.map((q) => (
          <button
            key={q.label}
            onClick={() => navigate(q.to)}
            className={`group relative flex flex-col items-start gap-2 overflow-hidden rounded-2xl border p-3.5 text-left transition-all hover:-translate-y-0.5 ${
              q.accent
                ? 'border-accent/25 bg-accent/[0.07] hover:border-accent/45 hover:bg-accent/[0.1]'
                : 'border-forest-950/[0.06] bg-forest-950/[0.02] hover:border-accent/25 hover:bg-forest-950/[0.04]'
            }`}
          >
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-xl border ${
                q.accent ? 'border-accent/30 bg-accent/15 text-accent' : 'border-forest-950/[0.07] bg-forest-950/[0.04] text-mist-300'
              }`}
            >
              <q.icon className="h-4 w-4" />
            </span>
            <span>
              <span className="block text-[12.5px] font-medium text-forest-950">{q.label}</span>
              <span className="mt-0.5 block text-[10.5px] leading-snug text-mist-500">{q.hint}</span>
            </span>
            <ArrowRight className="absolute right-3 top-3 h-3.5 w-3.5 text-mist-600 transition-all group-hover:translate-x-0.5 group-hover:text-accent" />
          </button>
        ))}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-[1.25fr_1fr]">
        <section className="glass p-5">
          <SectionTitle
            title="Recent conversations"
            hint="Context is preserved — pick up where you left off"
            action={
              <button onClick={() => navigate('/history')} className="text-[11.5px] font-medium text-accent hover:text-forest-950">
                View all
              </button>
            }
          />
          {recent.length ? (
            <div className="space-y-1.5">
              {recent.map((c) => {
                const last = c.messages[c.messages.length - 1];
                return (
                  <button
                    key={c.id}
                    onClick={() => navigate(`/chat?c=${c.id}`)}
                    className="group flex w-full items-start gap-3 rounded-xl border border-transparent px-2.5 py-2 text-left transition-colors hover:border-forest-950/[0.06] hover:bg-forest-950/[0.03]"
                  >
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-forest-950/[0.07] bg-forest-950/[0.03] text-accent/80">
                      {c.channel === 'voice' ? <Mic className="h-3.5 w-3.5" /> : <MessageSquare className="h-3.5 w-3.5" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[12.5px] font-medium text-forest-950">{c.title}</span>
                        <span className="shrink-0 text-[10px] text-mist-600">{relativeTime(c.updatedAt)}</span>
                      </span>
                      <span className="mt-0.5 line-clamp-1 block text-[11px] text-mist-500">
                        {last?.content?.replace(/[#*_`>]/g, '').slice(0, 120) || 'Empty conversation'}
                      </span>
                    </span>
                    <ArrowRight className="mt-2 h-3.5 w-3.5 shrink-0 text-mist-600 opacity-0 transition-opacity group-hover:opacity-100" />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-forest-950/10 py-8 text-center">
              <p className="text-[12px] text-mist-500">No conversations yet.</p>
              <button onClick={() => navigate('/chat?new=1')} className="mt-2 text-[12px] font-medium text-accent hover:text-forest-950">
                Start your first conversation
              </button>
            </div>
          )}
        </section>

        <section className="glass p-5">
          <SectionTitle
            title="Activity"
            hint="Everything ECHO did recently"
            action={
              <button onClick={() => navigate('/history')} className="text-[11.5px] font-medium text-accent hover:text-forest-950">
                History
              </button>
            }
          />
          <div className="space-y-0.5">
            {activity.slice(0, 6).map((a, i) => {
              const Icon = ACTIVITY_ICON[a.kind] ?? Zap;
              return (
                <div key={a.id} className="relative flex items-start gap-2.5 py-1.5">
                  {i < Math.min(activity.length, 6) - 1 && <span className="absolute left-[13px] top-8 h-full w-px bg-forest-950/[0.06]" />}
                  <span className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-forest-950/[0.07] bg-ink-800 text-mist-400">
                    <Icon className="h-3 w-3" />
                  </span>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <div className="text-[11.5px] leading-snug text-mist-200">{a.message}</div>
                    <div className="mt-0.5 text-[10px] text-mist-600">{dayLabel(a.at)} · {relativeTime(a.at)}</div>
                  </div>
                </div>
              );
            })}
            {!activity.length && <p className="py-6 text-center text-[11.5px] text-mist-500">Activity will appear here as you use ECHO.</p>}
          </div>
        </section>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Stat label="Open tasks" value={openTasks} hint={`${tasks.filter((t) => t.done).length} completed`} icon={<BellPlus className="h-4 w-4" />} />
        <Stat label="Documents" value={files.filter((f) => f.kind !== 'spreadsheet').length} hint={`${files.filter((f) => f.kind === 'spreadsheet').length} spreadsheets`} icon={<FileText className="h-4 w-4" />} />
        <Stat label="Memories" value={memories.length} hint="Saved across conversations" icon={<Brain className="h-4 w-4" />} />
        <Stat label="Devices" value={online} hint={`${devices.length} linked`} icon={<Table2 className="h-4 w-4" />} accent />
      </div>

      <div className="mt-6 flex flex-col items-center justify-between gap-2 border-t border-forest-950/[0.06] pt-5 text-[10.5px] text-mist-600 sm:flex-row">
        <span>ECHO · Your Personal AI. Your Voice. Your Intelligence.</span>
        <span>Created by Naghul Pranav K R</span>
      </div>
    </Page>
  );
}

function BadgeLive({ online, linked }: { online: number; linked: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-forest-950/[0.08] bg-forest-950/[0.03] px-2 py-1 text-[10px] text-mist-400">
      <Dot tone={online ? 'success' : 'muted'} />
      {online} online · {linked} linked
    </span>
  );
}

function MiniStat({ label, value, onClick }: { label: string; value: number; onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] px-2.5 py-2 text-left transition-colors hover:border-accent/25">
      <div className="font-display text-lg font-semibold tabular-nums text-forest-950">{value}</div>
      <div className="truncate text-[9.5px] uppercase tracking-wider text-mist-500">{label}</div>
    </button>
  );
}
