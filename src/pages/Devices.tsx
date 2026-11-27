import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import * as QRCode from 'qrcode';
import {
  ArrowRightLeft,
  Check,
  FileText,
  Globe,
  KeyRound,
  Laptop,
  MessageSquareShare,
  Monitor,
  MonitorSmartphone,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Tablet,
  Wifi,
  WifiOff,
  ExternalLink,
  UserRoundPen,
} from 'lucide-react';
import type { Conversation, Device, DeviceKind, EchoFile } from '../types';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CopyButton,
  Dot,
  EmptyState,
  Field,
  IconButton,
  InlineError,
  Input,
  Modal,
  Page,
  PageHeader,
  Select,
  Stat,
  Tabs,
  toast,
} from '../components/ui';
import { useEcho } from '../lib/store';
import {
  createPairingCode,
  deviceKindLabel,
  findLive,
  isDevicePaired,
  myDeviceId,
  redeemCode,
  renameSelf,
  revokeDevice as revokePairedDevice,
  selfEntry,
  transferConversation,
  transferFile,
  usePresence,
  type PairingTicket,
} from '../lib/devices';
import { cn, bytes, relativeTime, truncate } from '../lib/utils';

const KIND_ICON = { phone: Smartphone, laptop: Laptop, tablet: Tablet, desktop: Monitor, browser: Globe } as const;

const KINDS: DeviceKind[] = ['phone', 'laptop', 'tablet', 'desktop', 'browser'];

function KindIcon({ kind, className }: { kind: DeviceKind; className?: string }) {
  const Icon = KIND_ICON[kind] ?? Globe;
  return <Icon className={className} />;
}

export default function Devices() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const devices = useEcho((s) => s.devices);
  const files = useEcho((s) => s.files);
  const conversations = useEcho((s) => s.conversations);
  const activity = useEcho((s) => s.activity);
  const presence = usePresence();

  const [pairOpen, setPairOpen] = useState(false);
  const [pairTab, setPairTab] = useState<'show' | 'enter'>('show');
  const [ticket, setTicket] = useState<PairingTicket | null>(null);
  const [qr, setQr] = useState('');
  const [tick, setTick] = useState(Date.now());
  const [code, setCode] = useState('');
  const [codeName, setCodeName] = useState('');
  const [codeKind, setCodeKind] = useState<DeviceKind>('phone');
  const [pairError, setPairError] = useState<string | null>(null);
  const [pairing, setPairing] = useState(false);

  const [sendFileFor, setSendFileFor] = useState<Device | null>(null);
  const [sendConvFor, setSendConvFor] = useState<Device | null>(null);
  const [revoke, setRevoke] = useState<Device | null>(null);
  const [sending, setSending] = useState<'file' | 'conversation' | null>(null);

  const [renameOpen, setRenameOpen] = useState(false);
  const [selfName, setSelfName] = useState('');
  const [selfKind, setSelfKind] = useState<DeviceKind>('laptop');

  const me = presence.find((e) => e.self) ?? selfEntry();
  const isLive = (d: Device) => Boolean(d.self) || presence.some((e) => e.deviceId === d.id);
  const list = useMemo(
    () =>
      [...devices].sort((a, b) => {
        if (!!a.self !== !!b.self) return a.self ? -1 : 1;
        if (a.online !== b.online) return a.online ? -1 : 1;
        return a.name.localeCompare(b.name);
      }),
    [devices],
  );
  const others = list.filter((d) => !d.self);
  const online = others.filter(isLive).length;
  const transfers = activity.filter((a) => a.kind === 'device').length;
  const unpaired = presence.filter((e) => !e.self && !devices.some((d) => d.id === e.deviceId));

  useEffect(() => {
    const incoming = params.get('pair');
    if (!incoming) return;
    setCode(incoming.trim().toUpperCase());
    setPairTab('enter');
    setPairOpen(true);
    setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!pairOpen || pairTab !== 'show' || ticket) return;
    const t = createPairingCode();
    setTicket(t);
    QRCode.toDataURL(t.url, {
      margin: 1,
      width: 280,
      color: { dark: '#122a1e', light: '#fffdf6' },
    })
      .then(setQr)
      .catch(() => setQr(''));
  }, [pairOpen, pairTab, ticket]);

  useEffect(() => {
    if (!ticket) return;
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticket]);

  const remaining = ticket ? Math.max(0, Math.ceil((ticket.expiresAt - tick) / 1000)) : 0;
  const expired = Boolean(ticket) && remaining <= 0;

  const openPair = (tab: 'show' | 'enter') => {
    setPairTab(tab);
    setPairError(null);
    setPairOpen(true);
  };

  const closePair = () => {
    setPairOpen(false);
    setTicket(null);
    setQr('');
    setPairError(null);
    setPairing(false);
  };

  const regenerate = () => {
    setTicket(null);
    setQr('');
    setTick(Date.now());
  };

  const submitCode = async () => {
    setPairError(null);
    const clean = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (clean.length < 6) {
      setPairError('Enter the 6-character code shown on the other device.');
      return;
    }
    setPairing(true);
    try {
      const device = await redeemCode(clean, codeName.trim() || `${deviceKindLabel(codeKind)} session`, codeKind);
      toast(`${device.name} paired`, { description: 'This browser session can now receive confirmed transfers.', tone: 'success' });
      setCode('');
      setCodeName('');
      closePair();
      navigate('/devices', { replace: true });
    } catch (err) {
      setPairError(err instanceof Error ? err.message : 'Pairing failed.');
    } finally {
      setPairing(false);
    }
  };

  const openRename = () => {
    setSelfName(me.name);
    setSelfKind(me.kind);
    setRenameOpen(true);
  };

  const saveRename = () => {
    const name = selfName.trim();
    if (!name) {
      toast('Give this device a name', { tone: 'warn' });
      return;
    }
    renameSelf(name, selfKind);
    setRenameOpen(false);
    toast('Device renamed', { tone: 'success' });
  };

  const doSendFile = async (file: EchoFile) => {
    if (!sendFileFor || sending) return;
    setSending('file');
    try {
      await transferFile(sendFileFor.id, file);
      toast(`Delivered to ${sendFileFor.name}`, { description: file.name, tone: 'success' });
      setSendFileFor(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Transfer failed', { tone: 'error' });
    } finally {
      setSending(null);
    }
  };

  const doSendConversation = async (conv: Conversation) => {
    if (!sendConvFor || sending) return;
    setSending('conversation');
    try {
      await transferConversation(sendConvFor.id, conv);
      toast(`“${conv.title}” delivered to ${sendConvFor.name}`, { tone: 'success' });
      setSendConvFor(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Transfer failed', { tone: 'error' });
    } finally {
      setSending(null);
    }
  };

  return (
    <Page>
      <PageHeader
        eyebrow="CONNECTED DEVICES"
        title="One ECHO. Connected sessions."
        description="Pair another ECHO tab in this browser and hand off files, conversations and approved commands with delivery confirmation. Phone or cross-device sync requires a companion service."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.open(`${location.origin}${location.pathname}`, '_blank', 'noopener')}
              leading={<ExternalLink className="h-3.5 w-3.5" />}
            >
              Open second tab
            </Button>
            <Button variant="primary" size="sm" onClick={() => openPair('show')} leading={<QrCode className="h-4 w-4" />}>
              Pair a device
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Stat label="Paired sessions" value={others.length} icon={<Smartphone className="h-4 w-4" />} accent />
        <Stat label="Online now" value={online} icon={<Wifi className="h-4 w-4" />} />
        <Stat label="Live sessions" value={presence.length} icon={<MonitorSmartphone className="h-4 w-4" />} hint="Including this screen" />
        <Stat label="Transfers & commands" value={transfers} icon={<ArrowRightLeft className="h-4 w-4" />} hint="Logged in activity" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <section>
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="mono-label text-[9px]">Your devices</span>
              <span className="text-[10px] text-mist-600">Presence updates every few seconds</span>
            </div>
            <Card className="divide-y divide-forest-950/[0.05] overflow-hidden">
              {list.map((d) => {
                const live = isLive(d);
                const paired = isDevicePaired(d.id);
                return (
                  <div key={d.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
                    <div
                      className={cn(
                        'relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border',
                        live ? 'border-accent/25 bg-accent/[0.08] text-accent' : 'border-forest-950/[0.08] bg-forest-950/[0.03] text-mist-400',
                      )}
                    >
                      <KindIcon kind={d.kind} className="h-5 w-5" />
                      {d.self && (
                        <span className="absolute -right-1 -top-1 rounded-full border border-accent/40 bg-ink-900 px-1 py-0.5 font-mono text-[8px] uppercase tracking-wide text-accent">
                          you
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[13.5px] font-semibold text-forest-950">{d.name}</span>
                        <Badge tone={live ? 'success' : 'neutral'} dot>
                          {live ? 'Online' : 'Offline'}
                        </Badge>
                        <Badge tone="neutral">{deviceKindLabel(d.kind)}</Badge>
                        {!paired && !d.self && <Badge tone="warn">Not paired</Badge>}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-mist-500">
                        <span>{d.os}</span>
                        {d.browser && <span>{d.browser}</span>}
                        <span className="font-mono text-mist-600">{d.id.replace('dev_', '').slice(0, 10)}</span>
                        <span>{d.self ? 'This session' : `Last active ${relativeTime(d.lastActive)}`}</span>
                        {d.pairedAt && !d.self && <span>Paired {relativeTime(d.pairedAt)}</span>}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:pt-0.5">
                      {d.self ? (
                        <Button variant="subtle" size="sm" onClick={openRename} leading={<UserRoundPen className="h-3.5 w-3.5" />}>
                          Rename
                        </Button>
                      ) : (
                        <>
                          <Button
                            variant="subtle"
                            size="sm"
                            onClick={() => setSendFileFor(d)}
                            disabled={!live || !paired}
                            leading={<Send className="h-3.5 w-3.5" />}
                          >
                            Send file
                          </Button>
                          <IconButton label="Send conversation" className="h-8 w-8" disabled={!live || !paired} onClick={() => setSendConvFor(d)}>
                            <MessageSquareShare className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton label="Control this browser session" className="h-8 w-8" disabled={!live || !paired} onClick={() => navigate(`/control?device=${d.id}`)}>
                            <MonitorSmartphone className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton
                            label="Revoke access"
                            className="h-8 w-8 hover:text-rose-300"
                            onClick={() => setRevoke(d)}
                          >
                            <ShieldOff className="h-3.5 w-3.5" />
                          </IconButton>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </Card>

            {!others.length && (
              <Card className="mt-3">
                <EmptyState
                  icon={<Smartphone className="h-6 w-6" />}
                  title="No paired devices yet"
                  description="Open ECHO in a second tab in this browser, then pair with a QR code or a 6-character code. This demo cannot discover phones or other devices."
                  action={
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button variant="primary" size="sm" onClick={() => openPair('show')} leading={<QrCode className="h-4 w-4" />}>
                        Show pairing code
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => openPair('enter')} leading={<KeyRound className="h-4 w-4" />}>
                        Enter a code
                      </Button>
                    </div>
                  }
                />
              </Card>
            )}
          </section>

          {!!unpaired.length && (
            <section>
              <div className="mb-2 flex items-center gap-2 px-1">
                <span className="mono-label text-[9px]">Live sessions not paired</span>
                <span className="rounded-full bg-forest-950/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] text-mist-500">{unpaired.length}</span>
              </div>
              <Card className="divide-y divide-forest-950/[0.05] overflow-hidden">
                {unpaired.map((e) => (
                  <div key={e.sessionId} className="flex items-center gap-3 p-3.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-forest-950/[0.08] bg-forest-950/[0.03] text-mist-300">
                      <KindIcon kind={e.kind} className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] text-mist-200">{e.name}</div>
                      <div className="text-[10px] text-mist-600">
                        Active now · {e.os} · {deviceKindLabel(e.kind)}
                      </div>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => openPair('enter')}>
                      Pair with code
                    </Button>
                  </div>
                ))}
              </Card>
            </section>
          )}

          <Card className="border-amber-400/15 bg-amber-400/[0.03] p-4">
            <div className="flex gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div className="text-[11.5px] leading-relaxed text-mist-400">
                <span className="font-medium text-mist-200">Browser-session demo.</span> Tabs in this browser
                talk over <span className="font-mono text-mist-300">BroadcastChannel</span> with a localStorage
                fallback. Codes are single-use and expire after 5 minutes; transfers wait for receiver acknowledgment,
                and commands require consent in the target tab. This is not phone access or cross-device synchronization.
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="p-4">
            <div className="mono-label mb-3 text-[9px]">This session</div>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/25 bg-accent/[0.08] text-accent">
                <KindIcon kind={me.kind} className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-forest-950">{me.name}</div>
                <div className="text-[10.5px] text-mist-500">
                  {me.os} · {me.browser}
                </div>
              </div>
            </div>
            <div className="mt-3 space-y-1.5 rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] p-2.5 text-[10.5px]">
              <div className="flex items-center justify-between">
                <span className="text-mist-500">Device ID</span>
                <span className="font-mono text-mist-300">{myDeviceId.replace('dev_', '').slice(0, 12)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-mist-500">Session</span>
                <span className="font-mono text-mist-300">{me.sessionId.replace('ses_', '').slice(0, 10)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-mist-500">Transport</span>
                <span className="text-mist-300">BroadcastChannel</span>
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <Button variant="outline" size="sm" className="flex-1" onClick={openRename} leading={<UserRoundPen className="h-3.5 w-3.5" />}>
                Rename
              </Button>
              <Button variant="ghost" size="sm" className="flex-1" onClick={() => navigate('/control')} leading={<MonitorSmartphone className="h-3.5 w-3.5" />}>
                Control
              </Button>
            </div>
          </Card>

          <Card className="p-4">
            <div className="mono-label mb-3 text-[9px]">Pair quickly</div>
            <div className="space-y-2">
              <button
                onClick={() => openPair('show')}
                className="flex w-full items-center gap-3 rounded-xl border border-accent/20 bg-accent/[0.05] p-3 text-left transition-colors hover:border-accent/40"
              >
                <QrCode className="h-5 w-5 text-accent" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] font-medium text-forest-950">Show a QR code</span>
                  <span className="block text-[10.5px] text-mist-500">Open in another tab of this browser</span>
                </span>
              </button>
              <button
                onClick={() => openPair('enter')}
                className="flex w-full items-center gap-3 rounded-xl border border-forest-950/[0.07] bg-forest-950/[0.02] p-3 text-left transition-colors hover:border-accent/30"
              >
                <KeyRound className="h-5 w-5 text-mist-300" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] font-medium text-forest-950">Enter a code</span>
                  <span className="block text-[10.5px] text-mist-500">Use the 6 characters from the host</span>
                </span>
              </button>
            </div>
            <p className="mt-3 text-[10.5px] leading-relaxed text-mist-600">
              Tip: use <span className="text-mist-400">Open second tab</span> to test pairing side by side.
              QR links only work where this browser profile can reach the host tab.
            </p>
          </Card>

          <Card className="p-4">
            <div className="mono-label mb-2 flex items-center gap-2 text-[9px]">
              <Dot tone="accent" /> Recent device activity
            </div>
            <div className="space-y-2.5">
              {activity
                .filter((a) => a.kind === 'device')
                .slice(0, 6)
                .map((a) => (
                  <div key={a.id} className="flex gap-2 text-[11px]">
                    <ArrowRightLeft className="mt-0.5 h-3 w-3 shrink-0 text-accent/70" />
                    <div className="min-w-0">
                      <div className="text-mist-300">{a.message}</div>
                      <div className="text-[9.5px] text-mist-600">{relativeTime(a.at)}</div>
                    </div>
                  </div>
                ))}
              {!activity.some((a) => a.kind === 'device') && (
                <p className="text-[11px] leading-relaxed text-mist-500">
                  Nothing yet. Pair a device, send a file or run a command and it will appear here.
                </p>
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* Pairing modal */}
      <Modal
        open={pairOpen}
        onClose={closePair}
        title="Pair a device"
        description="Pair two live ECHO tabs in this browser. Codes are single-use and expire after 5 minutes."
        size="md"
        footer={
          pairTab === 'enter' ? (
            <>
              <Button variant="ghost" size="sm" onClick={closePair}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={() => void submitCode()} loading={pairing} disabled={code.replace(/\W/g, '').length < 6}>
                Pair this device
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" onClick={closePair}>
              Done
            </Button>
          )
        }
      >
        <Tabs
          value={pairTab}
          onChange={(id) => setPairTab(id as 'show' | 'enter')}
          tabs={[
            { id: 'show', label: 'Show a code' },
            { id: 'enter', label: 'Enter a code' },
          ]}
          className="mb-5"
        />

        {pairTab === 'show' ? (
          <div className="flex flex-col items-center text-center">
            {expired ? (
              <div className="flex flex-col items-center py-6">
                <WifiOff className="h-8 w-8 text-amber-300" />
                <p className="mt-3 text-[13px] font-medium text-forest-950">This code expired</p>
                <p className="mt-1 text-[11.5px] text-mist-400">Codes are valid for 5 minutes for safety.</p>
                <Button variant="primary" size="sm" className="mt-4" onClick={regenerate} leading={<RefreshCw className="h-3.5 w-3.5" />}>
                  Generate a new code
                </Button>
              </div>
            ) : ticket ? (
              <>
                <div className="relative rounded-2xl border border-forest-950/10 bg-white p-2.5 shadow-glow-sm">
                  {qr ? (
                    <img src={qr} alt={`Pairing QR code for ${ticket.code}`} className="h-44 w-44" />
                  ) : (
                    <div className="flex h-44 w-44 items-center justify-center text-forest-950">
                      <QrCode className="h-10 w-10" />
                    </div>
                  )}
                </div>
                <div className="mt-4 font-mono text-[26px] font-semibold tracking-[0.32em] text-forest-950">
                  {ticket.code.slice(0, 3)} {ticket.code.slice(3)}
                </div>
                <div className="mt-1 flex items-center gap-2 text-[11px] text-mist-500">
                  <span className={cn('dot', expired ? 'bg-rose-400' : 'bg-emerald-400')} />
                  {expired ? 'Expired' : `Expires in ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`}
                  <span className="text-mist-700">·</span>
                  <span>{me.name}</span>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <CopyButton text={ticket.code} label="Copy code" className="border border-forest-950/[0.07] px-3 py-1.5" />
                  <CopyButton text={ticket.url} label="Copy link" className="border border-forest-950/[0.07] px-3 py-1.5" />
                  <Button variant="ghost" size="sm" onClick={regenerate} leading={<RefreshCw className="h-3.5 w-3.5" />}>
                    New code
                  </Button>
                </div>
                <p className="mt-4 max-w-sm text-[11px] leading-relaxed text-mist-500">
                  Open <span className="font-mono text-mist-300">?pair={ticket.code}</span> in another tab of this
                  browser, or type the code under <span className="text-mist-300">Enter a code</span>. A phone or
                  another browser profile cannot reach this local channel.
                </p>
              </>
            ) : (
              <div className="py-8 text-mist-400">
                <RefreshCw className="mx-auto h-5 w-5 animate-spin" />
                <p className="mt-2 text-[11.5px]">Generating a secure code…</p>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="Pairing code" hint="Six characters, not case sensitive. Codes expire 5 minutes after they are created.">
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                onKeyDown={(e) => e.key === 'Enter' && void submitCode()}
                placeholder="ABC123"
                autoFocus
                className="text-center font-mono text-[20px] tracking-[0.4em]"
                maxLength={6}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name this device">
                <Input value={codeName} onChange={(e) => setCodeName(e.target.value)} placeholder="e.g. Naghul's phone" maxLength={40} />
              </Field>
              <Field label="Device type">
                <Select value={codeKind} onChange={(e) => setCodeKind(e.target.value as DeviceKind)}>
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {deviceKindLabel(k)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <InlineError message={pairError} />
            <div className="flex items-start gap-2 rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] p-3 text-[10.5px] leading-relaxed text-mist-500">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
              Pairing never grants silent control. Files arrive as ECHO uploads and commands must be approved on this
              screen every time.
            </div>
          </div>
        )}
      </Modal>

      {/* Rename self */}
      <Modal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="This device"
        description="The name other paired screens will see."
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={saveRename} leading={<Check className="h-3.5 w-3.5" />}>
              Save
            </Button>
          </>
        }
      >
        <Field label="Device name">
          <Input value={selfName} onChange={(e) => setSelfName(e.target.value)} maxLength={40} autoFocus />
        </Field>
        <Field label="Device type" className="mt-3">
          <Select value={selfKind} onChange={(e) => setSelfKind(e.target.value as DeviceKind)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {deviceKindLabel(k)}
              </option>
            ))}
          </Select>
        </Field>
      </Modal>

      {/* Send file */}
      <Modal
        open={!!sendFileFor}
        onClose={() => setSendFileFor(null)}
        title={`Send a file to ${sendFileFor?.name ?? ''}`}
        description="The extracted file record and text are copied after the receiving tab confirms delivery. Original media binaries are not transferred."
        size="md"
      >
        {files.length ? (
          <div className="space-y-1.5">
            {files.map((f) => (
              <button
                key={f.id}
                onClick={() => void doSendFile(f)}
                disabled={Boolean(sending)}
                className="flex w-full items-center gap-3 rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] p-2.5 text-left transition-colors hover:border-accent/30 hover:bg-accent/[0.04] disabled:cursor-wait disabled:opacity-50"
              >
                <FileText className="h-4 w-4 shrink-0 text-accent" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-forest-950">{f.name}</span>
                  <span className="block text-[10px] text-mist-500">
                    {bytes(f.size)} · {f.kind} · {f.status}
                  </span>
                </span>
                <Send className="h-3.5 w-3.5 text-mist-500" />
              </button>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<FileText className="h-6 w-6" />}
            title="No files to send"
            description="Upload a document or spreadsheet first, then send it to a paired device."
            action={
              <Button variant="primary" size="sm" onClick={() => navigate('/files')}>
                Open My Files
              </Button>
            }
          />
        )}
      </Modal>

      {/* Send conversation */}
      <Modal
        open={!!sendConvFor}
        onClose={() => setSendConvFor(null)}
        title={`Continue a chat on ${sendConvFor?.name ?? ''}`}
        description="The full transcript is copied to the other session, ready to continue."
        size="md"
      >
        {conversations.length ? (
          <div className="space-y-1.5">
            {conversations.map((c) => (
              <button
                key={c.id}
                onClick={() => void doSendConversation(c)}
                disabled={Boolean(sending)}
                className="flex w-full items-center gap-3 rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] p-2.5 text-left transition-colors hover:border-accent/30 hover:bg-accent/[0.04] disabled:cursor-wait disabled:opacity-50"
              >
                <MessageSquareShare className="h-4 w-4 shrink-0 text-accent" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-forest-950">{truncate(c.title, 60)}</span>
                  <span className="block text-[10px] text-mist-500">
                    {c.messages.length} messages · {c.channel === 'voice' ? 'voice' : 'chat'} · {relativeTime(c.updatedAt)}
                  </span>
                </span>
                <Send className="h-3.5 w-3.5 text-mist-500" />
              </button>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<MessageSquareShare className="h-6 w-6" />}
            title="No conversations yet"
            description="Start a conversation with ECHO and you can hand it to another screen."
            action={
              <Button variant="primary" size="sm" onClick={() => navigate('/chat')}>
                Start chatting
              </Button>
            }
          />
        )}
      </Modal>

      <ConfirmDialog
        open={!!revoke}
        onClose={() => setRevoke(null)}
        onConfirm={() => {
          if (revoke) {
            revokePairedDevice(revoke.id);
            toast(`${revoke.name} revoked`, { description: 'Removed from this browser workspace. Its live tab must pair again before receiving transfers.', tone: 'success' });
          }
        }}
        title="Revoke this device?"
        description={`${revoke?.name ?? 'This device'} will be removed from your paired list. You can pair it again with a new code.`}
        confirmLabel="Revoke access"
        destructive
      />
    </Page>
  );
}
