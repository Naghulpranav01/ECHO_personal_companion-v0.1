import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BellRing,
  BatteryMedium,
  CheckCircle2,
  ChevronRight,
  Globe,
  Laptop,
  Lock,
  MessageSquare,
  Monitor,
  MonitorSmartphone,
  Send,
  ShieldCheck,
  Smartphone,
  Tablet,
  WifiOff,
} from 'lucide-react';
import type { Device, DeviceKind } from '../types';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dot,
  EmptyState,
  Field,
  Input,
  Page,
  PageHeader,
  Spinner,
  Stat,
  toast,
} from '../components/ui';
import { actions, useEcho } from '../lib/store';
import { deviceKindLabel, requestCommand, sendChatText, usePresence } from '../lib/devices';
import { cn, formatTime, relativeTime } from '../lib/utils';

const KIND_ICON = { phone: Smartphone, laptop: Laptop, tablet: Tablet, desktop: Monitor, browser: Globe } as const;

type Result = { state: 'running' | 'ok' | 'error'; message?: string };

export default function Control() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const devices = useEcho((s) => s.devices);
  const activity = useEcho((s) => s.activity);
  const presence = usePresence();

  const [selectedId, setSelectedId] = useState(params.get('device') ?? '');
  const [results, setResults] = useState<Record<string, Result>>({});
  const [note, setNote] = useState('Hello from ECHO — meeting in 10 minutes.');
  const [url, setUrl] = useState('https://');
  const [chat, setChat] = useState('');
  const [confirmLock, setConfirmLock] = useState(false);
  const [sendingChat, setSendingChat] = useState(false);

  const targets = useMemo(
    () =>
      devices
        .filter((d) => !d.self)
        .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)),
    [devices],
  );
  const isLive = (d: Device) => presence.some((e) => e.deviceId === d.id);
  const liveCount = targets.filter(isLive).length;
  const selected =
    targets.find((d) => d.id === selectedId) ??
    targets.find(isLive) ??
    targets[0];
  const online = selected ? isLive(selected) : false;
  const KindIcon = selected ? KIND_ICON[selected.kind] ?? Globe : MonitorSmartphone;

  const run = async (command: string, payload?: unknown) => {
    if (!selected) return;
    if (!online) {
      toast('That session is offline', { description: 'Commands need a live ECHO tab with the consent prompt.', tone: 'error' });
      return;
    }
    setResults((r) => ({ ...r, [command]: { state: 'running' } }));
    try {
      const res = await requestCommand(selected.id, command, payload);
      setResults((r) => ({ ...r, [command]: { state: res.ok ? 'ok' : 'error', message: res.message } }));
      if (res.ok) {
        actions.log('device', `Command “${command}” completed on ${selected.name}: ${res.message}`);
        toast(res.message, { description: `${selected.name} · ${command}`, tone: 'success' });
      } else {
        toast('Command declined or failed', { description: res.message, tone: 'warn' });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Command failed.';
      setResults((r) => ({ ...r, [command]: { state: 'error', message } }));
      toast(message, { tone: 'error' });
    }
  };

  const sendChat = async () => {
    if (!selected || !chat.trim()) return;
    if (!online) {
      toast('That session is offline', { tone: 'error' });
      return;
    }
    setSendingChat(true);
    try {
      sendChatText(selected.id, chat.trim());
      toast(`Message delivered to ${selected.name}`, { tone: 'success' });
      setChat('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Message failed', { tone: 'error' });
    } finally {
      setSendingChat(false);
    }
  };

  const resultFor = (id: string) => results[id];

  return (
    <Page>
      <PageHeader
        eyebrow="DEVICE CONTROL"
        title="Ask a connected tab to do something"
        description="Actions run only in a live, paired ECHO tab in this browser, after its owner approves. ECHO reports the receiver's actual result; this demo does not control phones or operating systems."
        actions={
          <Button variant="outline" size="sm" onClick={() => navigate('/devices')} leading={<MonitorSmartphone className="h-3.5 w-3.5" />}>
            Manage pairing
          </Button>
        }
      />

      {!targets.length ? (
        <Card>
          <EmptyState
            icon={<MonitorSmartphone className="h-6 w-6" />}
            title="No paired tabs to control"
            description="Pair another ECHO tab in this browser first. Every command shows a consent prompt in that tab."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="primary" size="sm" onClick={() => navigate('/devices')}>
                  Pair a device
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => window.open(`${location.origin}/devices`, '_blank', 'noopener')}
                  leading={<MonitorSmartphone className="h-3.5 w-3.5" />}
                >
                  Open a second tab
                </Button>
              </div>
            }
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <Stat label="Paired" value={targets.length} icon={<MonitorSmartphone className="h-4 w-4" />} accent />
            <Stat label="Online" value={liveCount} icon={<Dot tone="success" />} />
            <Stat label="Commands logged" value={activity.filter((a) => a.kind === 'device').length} icon={<Activity className="h-4 w-4" />} />
          </div>

          <Card className="mt-4 p-3 sm:p-4">
            <div className="mono-label mb-2.5 text-[9px]">Target browser session</div>
            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
              {targets.map((d) => {
                const live = isLive(d);
                const Icon = KIND_ICON[d.kind] ?? Globe;
                const active = selected?.id === d.id;
                return (
                  <button
                    key={d.id}
                    onClick={() => {
                      setSelectedId(d.id);
                      setResults({});
                    }}
                    className={cn(
                      'flex min-w-[190px] shrink-0 items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all',
                      active
                        ? 'border-accent/35 bg-accent/[0.08]'
                        : 'border-forest-950/[0.07] bg-forest-950/[0.02] hover:border-forest-950/[0.15]',
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded-lg border',
                        active ? 'border-accent/30 bg-accent/10 text-accent' : 'border-forest-950/[0.08] bg-forest-950/[0.03] text-mist-400',
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium text-forest-950">{d.name}</span>
                      <span className="flex items-center gap-1 text-[10px] text-mist-500">
                        <span className={cn('dot', live ? 'bg-emerald-400' : 'bg-mist-600')} />
                        {live ? 'Online' : 'Offline'} · {deviceKindLabel(d.kind)}
                      </span>
                    </span>
                    {active && <ChevronRight className="h-3.5 w-3.5 text-accent" />}
                  </button>
                );
              })}
            </div>

            {selected && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-forest-950/[0.06] bg-ink-900/45 px-3 py-2">
                <div className="flex items-center gap-2 text-[11px] text-mist-400">
                  <KindIcon className="h-3.5 w-3.5 text-accent" />
                  <span className="text-mist-200">{selected.name}</span>
                  <span className="text-mist-700">·</span>
                  <span>{selected.os}</span>
                  <span className="text-mist-700">·</span>
                  <span>last seen {relativeTime(selected.lastActive)}</span>
                </div>
                <Badge tone={online ? 'success' : 'warn'} dot>
                  {online ? 'Consent prompt armed' : 'Offline — commands disabled'}
                </Badge>
              </div>
            )}
          </Card>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <div className="space-y-3 lg:col-span-2">
              <div className="mono-label px-1 text-[9px]">Remote actions</div>

              <div className="grid gap-3 sm:grid-cols-2">
                <CommandCard
                  icon={<Activity className="h-4 w-4" />}
                  title="Device status"
                  description="Ask the other session to report visibility and online state."
                  result={resultFor('status')}
                >
                  <Button variant="subtle" size="sm" disabled={!online} onClick={() => void run('status')}>
                    Request status
                  </Button>
                </CommandCard>

                <CommandCard
                  icon={<BatteryMedium className="h-4 w-4" />}
                  title="Battery level"
                  description="Reads the Battery API when the target browser exposes it."
                  result={resultFor('battery')}
                >
                  <Button variant="subtle" size="sm" disabled={!online} onClick={() => void run('battery')}>
                    Read battery
                  </Button>
                </CommandCard>
              </div>

              <CommandCard
                icon={<BellRing className="h-4 w-4" />}
                title="Show a notification"
                description="A toast appears on the other screen after its owner approves."
                result={resultFor('notify')}
              >
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Message to show in the other tab"
                    maxLength={160}
                    className="flex-1"
                  />
                  <Button
                    variant="primary"
                    size="md"
                    disabled={!online || !note.trim()}
                    onClick={() => void run('notify', { message: note.trim() })}
                  >
                    Send notification
                  </Button>
                </div>
              </CommandCard>

              <CommandCard
                icon={<Globe className="h-4 w-4" />}
                title="Open an app link"
                description="Requests a new tab in the paired browser session. The browser may still block the popup after approval."
                result={resultFor('open-app')}
              >
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com"
                    className="flex-1 font-mono text-[12px]"
                  />
                  <Button
                    variant="primary"
                    size="md"
                    disabled={!online || !/^https?:\/\/\S+/i.test(url)}
                    onClick={() => void run('open-app', { url })}
                  >
                    Open link
                  </Button>
                </div>
              </CommandCard>

              <CommandCard
                icon={<Lock className="h-4 w-4" />}
                title="Lock the ECHO tab"
                description="Covers the paired ECHO tab with its lock overlay. This does not lock Windows or the browser."
                result={resultFor('lock')}
                tone="danger"
              >
                <Button variant="danger" size="sm" disabled={!online} onClick={() => setConfirmLock(true)} leading={<Lock className="h-3.5 w-3.5" />}>
                  Lock ECHO tab
                </Button>
              </CommandCard>

              <CommandCard
                icon={<MessageSquare className="h-4 w-4" />}
                title="Send a message"
                description="Delivers text into the other session's chat. It arrives as a normal message and never runs an action."
              >
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    value={chat}
                    onChange={(e) => setChat(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void sendChat()}
                    placeholder="Quick note for the other screen"
                    maxLength={280}
                    className="flex-1"
                  />
                  <Button
                    variant="primary"
                    size="md"
                    loading={sendingChat}
                    disabled={!online || !chat.trim()}
                    onClick={() => void sendChat()}
                    leading={<Send className="h-3.5 w-3.5" />}
                  >
                    Send
                  </Button>
                </div>
              </CommandCard>
            </div>

            <div className="space-y-4">
              <Card className="border-amber-400/15 bg-amber-400/[0.03] p-4">
                <div className="flex gap-2.5">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <div>
                    <div className="text-[12.5px] font-medium text-forest-950">Consent is on the target</div>
                    <p className="mt-1 text-[11px] leading-relaxed text-mist-400">
                      Sensitive commands pause on the other screen until someone taps <span className="text-mist-200">Approve</span>.
                      Declines are returned to this page and logged. Nothing runs silently, and nothing is claimed if it
                      did not happen.
                    </p>
                  </div>
                </div>
              </Card>

              <Card className="p-4">
                <div className="mono-label mb-3 flex items-center gap-2 text-[9px]">
                  <WifiOff className="h-3 w-3" /> Honest limits
                </div>
                <ul className="space-y-2 text-[11px] leading-relaxed text-mist-400">
                  <li className="flex gap-2">
                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                    Works now: toast notifications, opening links, status, battery (where exposed), lock overlay, chat relay.
                  </li>
                  <li className="flex gap-2">
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                    Needs a companion app: launching native apps, true OS lock, filesystem access, background microphones.
                    Browsers sandbox those capabilities, so ECHO does not pretend to have them.
                  </li>
                </ul>
                <Button variant="ghost" size="sm" className="mt-2 px-0" onClick={() => navigate('/settings')}>
                  Read the full capability notes
                </Button>
              </Card>

              <Card className="p-4">
                <div className="mono-label mb-3 flex items-center gap-2 text-[9px]">
                  <Activity className="h-3 w-3 text-accent" /> Device activity
                </div>
                <div className="space-y-2.5">
                  {activity
                    .filter((a) => a.kind === 'device')
                    .slice(0, 8)
                    .map((a) => (
                      <div key={a.id} className="flex gap-2.5">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70" />
                        <div className="min-w-0">
                          <div className="text-[11px] leading-snug text-mist-300">{a.message}</div>
                          <div className="text-[9.5px] text-mist-600">{formatTime(a.at)} · {relativeTime(a.at)}</div>
                        </div>
                      </div>
                    ))}
                  {!activity.some((a) => a.kind === 'device') && (
                    <p className="text-[11px] leading-relaxed text-mist-500">
                      No commands yet. Approve a request on the other session and the result will be logged both sides.
                    </p>
                  )}
                </div>
              </Card>
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmLock}
        onClose={() => setConfirmLock(false)}
        onConfirm={() => void run('lock')}
        title="Lock the other ECHO tab?"
        description={`${selected?.name ?? 'The session'} will show an ECHO overlay after its owner approves. It can be unlocked locally at any time.`}
        confirmLabel="Send lock request"
        destructive
      />
    </Page>
  );
}

function CommandCard({
  icon,
  title,
  description,
  children,
  result,
  tone,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
  result?: Result;
  tone?: 'danger';
}) {
  return (
    <Card className={cn('flex h-full flex-col p-4', tone === 'danger' && 'border-rose-400/15')}>
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
            tone === 'danger'
              ? 'border-rose-400/25 bg-rose-400/10 text-rose-300'
              : 'border-accent/25 bg-accent/[0.08] text-accent',
          )}
        >
          {icon}
        </span>
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-forest-950">{title}</div>
          <p className="mt-0.5 text-[10.5px] leading-relaxed text-mist-500">{description}</p>
        </div>
      </div>
      <div className="mt-3 flex-1">{children}</div>
      {result && (
        <div
          className={cn(
            'mt-3 flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[10.5px] leading-relaxed',
            result?.state === 'running' && 'border-forest-950/[0.08] bg-forest-950/[0.02] text-mist-400',
            result?.state === 'ok' && 'border-emerald-400/20 bg-emerald-400/[0.06] text-emerald-200',
            result?.state === 'error' && 'border-rose-400/20 bg-rose-400/[0.06] text-rose-200',
          )}
        >
          {result?.state === 'running' && <Spinner className="mt-0.5 h-3 w-3" />}
          {result?.state === 'ok' && <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />}
          {result?.state === 'error' && <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />}
          <span>
            {result?.state === 'running' ? 'Waiting for approval on the other device…' : result?.message ?? 'No response.'}
          </span>
        </div>
      )}
    </Card>
  );
}
