import { useEffect, useState } from 'react';
import type { Conversation, Device, DeviceKind, EchoFile } from '../types';
import { actions, getState } from './store';
import { now, uid } from './utils';

const PRESENCE_KEY = 'echo.presence.v1';
const PAIRED_KEY = 'echo.paired.v1';
const CODES_KEY = 'echo.paircodes.v1';
const BUS_KEY = 'echo.bus.v1';

export type PresenceEntry = {
  sessionId: string;
  deviceId: string;
  name: string;
  kind: DeviceKind;
  os: string;
  browser: string;
  at: number;
  self?: boolean;
};

type BusMessage =
  | { type: 'presence'; mid: string; entry: PresenceEntry }
  | { type: 'offline'; mid: string; deviceId: string }
  | { type: 'paired'; mid: string; device: Device; hostId: string }
  | { type: 'file'; mid: string; to: string; from: Device; file: EchoFile; transferId: string }
  | { type: 'conversation'; mid: string; to: string; from: Device; conversation: Conversation; transferId: string }
  | { type: 'command'; mid: string; to: string; from: Device; command: string; payload?: unknown; requestId: string }
  | { type: 'command-result'; mid: string; to: string; requestId: string; ok: boolean; message: string }
  | { type: 'transfer-result'; mid: string; to: string; transferId: string; ok: boolean; message: string }
  | { type: 'revoked'; mid: string; to: string; from: Device }
  | { type: 'chat'; mid: string; to: string; from: Device; text: string };

export type RemoteCommand = {
  requestId: string;
  command: string;
  payload?: unknown;
  from: Device;
};

type Handlers = {
  onFile?: (file: EchoFile, from: Device) => void;
  onConversation?: (conv: Conversation, from: Device) => void;
  onCommand?: (cmd: RemoteCommand) => void;
  onPaired?: (device: Device) => void;
  onPresence?: (list: PresenceEntry[]) => void;
  onNotice?: (message: string, from?: Device) => void;
  onLock?: (from: Device) => void;
  onChat?: (text: string, from: Device) => void;
};

let handlers: Handlers = {};
let channel: BroadcastChannel | null = null;
let started = false;
let suspended = false;
let startCount = 0;
let heartbeat = 0;
const seen = new Set<string>();
const resultWaiters = new Map<string, {
  resolve: (r: { ok: boolean; message: string }) => void;
  reject: (error: Error) => void;
  timer: number;
}>();
const presenceListeners = new Set<(list: PresenceEntry[]) => void>();

const sessionId = (() => {
  try {
    const existing = sessionStorage.getItem('echo.session');
    if (existing) return existing;
    const made = uid('ses');
    sessionStorage.setItem('echo.session', made);
    return made;
  } catch {
    return uid('ses');
  }
})();

export const myDeviceId = `dev_${sessionId}`;

function detectOs() {
  const ua = navigator.userAgent;
  if (/Windows NT 10/.test(ua)) return 'Windows 11';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Mac OS X/.test(ua)) return 'macOS';
  if (/Android/.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/.test(ua)) return 'iOS';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Unknown OS';
}

function detectBrowser() {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Edge';
  if (/OPR\//.test(ua)) return 'Opera';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'Browser';
}

function detectKind(): DeviceKind {
  const ua = navigator.userAgent;
  if (/Android/.test(ua) && !/Mobile/.test(ua)) return 'tablet';
  if (/iPad|Tablet/.test(ua)) return 'tablet';
  if (/Android|iPhone|iPod|Mobile/.test(ua)) return 'phone';
  return 'laptop';
}

const self = {
  name: `${detectBrowser()} on ${detectOs()}`,
  kind: detectKind(),
  os: detectOs(),
  browser: detectBrowser(),
};

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function readPresence(): PresenceEntry[] {
  const map = readJson<Record<string, PresenceEntry>>(PRESENCE_KEY) ?? {};
  const cutoff = Date.now() - 15000;
  return Object.values(map)
    .filter((e) => e && e.at >= cutoff)
    .map((entry) => ({ ...entry, self: entry.sessionId === sessionId }))
    .sort((a, b) => (b.self ? 1 : 0) - (a.self ? 1 : 0));
}

export function selfEntry(): PresenceEntry {
  const map = readJson<Record<string, PresenceEntry>>(PRESENCE_KEY) ?? {};
  const existing = getState().devices.find((device) => device.id === myDeviceId);
  return (
    map[sessionId] ?? {
      sessionId,
      deviceId: myDeviceId,
      name: existing?.name ?? self.name,
      kind: existing?.kind ?? self.kind,
      os: self.os,
      browser: self.browser,
      at: Date.now(),
      self: true,
    }
  );
}

export function selfDevice(): Device {
  const e = selfEntry();
  return {
    id: myDeviceId,
    name: e.name,
    kind: e.kind,
    os: e.os,
    browser: e.browser,
    online: true,
    lastActive: now(),
    pairedAt: now(),
    sessionId,
    self: true,
    companion: true,
  };
}

function isSelf(sid: string) {
  return sid === sessionId;
}

export function entryToDevice(e: PresenceEntry, pairedAt?: string): Device {
  return {
    id: e.deviceId,
    name: e.name,
    kind: e.kind,
    os: e.os,
    browser: e.browser,
    online: true,
    lastActive: new Date(e.at).toISOString(),
    pairedAt: pairedAt ?? now(),
    sessionId: e.sessionId,
    self: isSelf(e.sessionId),
    companion: true,
  };
}

function normalizeSelfDevices() {
  const devices = getState().devices;
  let changed = false;
  const normalized = devices.map((device) => {
    const isCurrent = device.id === myDeviceId;
    if (device.self === isCurrent) return device;
    changed = true;
    return { ...device, self: isCurrent };
  });
  if (changed) actions.setDevices(normalized);
}

function writeSelfPresence() {
  const map = readJson<Record<string, PresenceEntry>>(PRESENCE_KEY) ?? {};
  const prior = map[sessionId];
  const existing = getState().devices.find((d) => d.id === myDeviceId);
  const entry: PresenceEntry = {
    sessionId,
    deviceId: myDeviceId,
    name: prior?.name ?? existing?.name ?? self.name,
    kind: prior?.kind ?? existing?.kind ?? self.kind,
    os: self.os,
    browser: self.browser,
    at: Date.now(),
    self: true,
  };
  map[sessionId] = entry;
  writeJson(PRESENCE_KEY, map);
  post({ type: 'presence', mid: uid('m'), entry });
  publishPresence();
  if (existing && (!existing.online || existing.name !== entry.name || existing.kind !== entry.kind)) {
    actions.upsertDevice({ ...entryToDevice(entry), pairedAt: existing.pairedAt });
  }
  return entry;
}

function publishPresence() {
  const list = readPresence();
  presenceListeners.forEach((fn) => fn(list));
  handlers.onPresence?.(list);
}

function markPaired(entry: PresenceEntry) {
  const map = readJson<Record<string, { pairedAt: string; name: string; kind: DeviceKind }>>(PAIRED_KEY) ?? {};
  map[entry.deviceId] = { pairedAt: now(), name: entry.name, kind: entry.kind };
  writeJson(PAIRED_KEY, map);
}

function isPaired(deviceId: string) {
  const map = readJson<Record<string, unknown>>(PAIRED_KEY) ?? {};
  return Boolean(map[deviceId]);
}

function post(msg: BusMessage) {
  let delivered = false;
  try {
    channel?.postMessage(msg);
    delivered = Boolean(channel);
  } catch {
    delivered = false;
  }
  const stored = writeJson(BUS_KEY, msg);
  return delivered || stored;
}

function settleResult(msg: BusMessage) {
  if (msg.type !== 'command-result' && msg.type !== 'transfer-result') return;
  const requestId = msg.type === 'command-result' ? msg.requestId : msg.transferId;
  const waiter = resultWaiters.get(requestId);
  if (!waiter) return;
  window.clearTimeout(waiter.timer);
  resultWaiters.delete(requestId);
  waiter.resolve({ ok: msg.ok, message: msg.message });
}

function replyTransfer(msg: Extract<BusMessage, { type: 'file' | 'conversation' }>, ok: boolean, message: string) {
  post({ type: 'transfer-result', mid: uid('m'), to: msg.from.id, transferId: msg.transferId, ok, message });
}

function handle(msg: BusMessage) {
  if (!msg || typeof msg !== 'object' || !('mid' in msg)) return;
  if (seen.has(msg.mid)) return;
  seen.add(msg.mid);
  if (seen.size > 300) {
    const first = seen.values().next().value;
    if (first) seen.delete(first);
  }
  if (msg.type === 'presence') {
    publishPresence();
    return;
  }
  if (suspended && msg.type === 'paired') return;
  if (msg.type === 'offline') {
    publishPresence();
    return;
  }
  if (msg.type === 'paired') {
    const live = msg.hostId === myDeviceId ? findLive(msg.device.id) : undefined;
    if (live && live.sessionId === msg.device.sessionId) {
      markPaired(live);
      const device = { ...entryToDevice(live, msg.device.pairedAt), name: msg.device.name || live.name, kind: msg.device.kind || live.kind };
      actions.upsertDevice(device);
      handlers.onPaired?.(device);
    }
    return;
  }

  const targeted = msg.to === 'all' || msg.to === myDeviceId;
  if (!targeted) {
    settleResult(msg);
    return;
  }

  if (suspended) {
    if (msg.type === 'command-result' || msg.type === 'transfer-result') settleResult(msg);
    else if (msg.type === 'file' || msg.type === 'conversation') replyTransfer(msg, false, 'The receiving ECHO screen is locked. Unlock it and try again.');
    return;
  }

  switch (msg.type) {
    case 'file':
      try {
        actions.importFile({ ...msg.file, previewUrl: undefined, receivedFrom: msg.from.name });
        handlers.onFile?.(msg.file, msg.from);
        replyTransfer(msg, true, 'File received');
      } catch (err) {
        replyTransfer(msg, false, err instanceof Error ? err.message : 'File could not be saved.');
      }
      break;
    case 'conversation':
      try {
        actions.addConversation(msg.conversation);
        handlers.onConversation?.(msg.conversation, msg.from);
        replyTransfer(msg, true, 'Conversation received');
      } catch (err) {
        replyTransfer(msg, false, err instanceof Error ? err.message : 'Conversation could not be saved.');
      }
      break;
    case 'chat':
      handlers.onChat?.(msg.text, msg.from);
      break;
    case 'command':
      handlers.onCommand?.({
        requestId: msg.requestId,
        command: msg.command,
        payload: msg.payload,
        from: msg.from,
      });
      break;
    case 'command-result':
    case 'transfer-result':
      settleResult(msg);
      break;
    case 'revoked':
      actions.removeDevice(msg.from.id);
      handlers.onNotice?.(`${msg.from.name} revoked this pairing.`, msg.from);
      break;
  }
}

export function setDevicesSuspended(value: boolean) {
  suspended = value;
}

export function initDevices(h: Handlers) {
  handlers = h;
  startCount += 1;
  normalizeSelfDevices();
  if (!started) {
    started = true;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('echo.bus.v1');
      channel.onmessage = (ev) => handle(ev.data as BusMessage);
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('focus', refreshOnline);
    writeSelfPresence();
    heartbeat = window.setInterval(() => {
      writeSelfPresence();
      refreshOnline();
    }, 5000);
  } else {
    writeSelfPresence();
  }
  refreshOnline();
  publishPresence();

  return () => {
    startCount -= 1;
    if (startCount <= 0) {
      startCount = 0;
      window.clearInterval(heartbeat);
      heartbeat = 0;
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('focus', refreshOnline);
      onUnload();
      channel?.close();
      channel = null;
      started = false;
      handlers = {};
      for (const waiter of resultWaiters.values()) {
        window.clearTimeout(waiter.timer);
        waiter.reject(new Error('The device connection was closed.'));
      }
      resultWaiters.clear();
      publishPresence();
    }
  };
}

function onStorage(ev: StorageEvent) {
  if (ev.key === BUS_KEY && ev.newValue) {
    try {
      handle(JSON.parse(ev.newValue) as BusMessage);
    } catch {
      /* ignore */
    }
  }
  if (ev.key === PRESENCE_KEY) publishPresence();
}

function onUnload() {
  post({ type: 'offline', mid: uid('m'), deviceId: myDeviceId });
  try {
    const map = readJson<Record<string, PresenceEntry>>(PRESENCE_KEY) ?? {};
    delete map[sessionId];
    writeJson(PRESENCE_KEY, map);
  } catch {
    /* ignore */
  }
}

function refreshOnline() {
  const live = new Set(readPresence().map((e) => e.deviceId));
  const map = readJson<Record<string, PresenceEntry>>(PRESENCE_KEY) ?? {};
  const cutoff = Date.now() - 15000;
  let changed = false;
  for (const key of Object.keys(map)) {
    if (map[key].at < cutoff) {
      delete map[key];
      changed = true;
    }
  }
  if (changed) writeJson(PRESENCE_KEY, map);

  for (const dev of getState().devices) {
    if (dev.self) continue;
    const online = live.has(dev.id);
    if (dev.online !== online) {
      actions.upsertDevice({ ...dev, online, lastActive: online ? now() : dev.lastActive });
    }
  }
}

export function renameSelf(name: string, kind: DeviceKind) {
  const map = readJson<Record<string, PresenceEntry>>(PRESENCE_KEY) ?? {};
  const prior = map[sessionId];
  if (prior) {
    prior.name = name;
    prior.kind = kind;
    prior.at = Date.now();
    map[sessionId] = prior;
    writeJson(PRESENCE_KEY, map);
  }
  markPaired({ ...selfEntry(), name, kind });
  writeSelfPresence();
  actions.upsertDevice({ ...selfDevice(), name, kind });
  post({ type: 'presence', mid: uid('m'), entry: selfEntry() });
  publishPresence();
}

// ---------------- pairing ----------------

export type PairingTicket = { code: string; expiresAt: number; url: string };

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function createPairingCode(): PairingTicket {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const code = Array.from(bytes, (byte) => ALPHABET[byte & 31]).join('');
  const codes = readJson<Record<string, { expiresAt: number; hostId: string; hostName: string }>>(CODES_KEY) ?? {};
  for (const [existing, ticket] of Object.entries(codes)) {
    if (ticket.expiresAt < Date.now()) delete codes[existing];
  }
  const expiresAt = Date.now() + 5 * 60 * 1000;
  codes[code] = { expiresAt, hostId: myDeviceId, hostName: selfEntry().name };
  writeJson(CODES_KEY, codes);
  const url = `${location.origin}${location.pathname}?pair=${code}`;
  return { code, expiresAt, url };
}

export async function redeemCode(code: string, deviceName: string, kind: DeviceKind): Promise<Device> {
  const clean = code.trim().toUpperCase();
  const codes = readJson<Record<string, { expiresAt: number; hostId: string; hostName: string }>>(CODES_KEY) ?? {};
  const ticket = codes[clean];
  if (!ticket) throw new Error('That pairing code was not found. Ask the other device to generate a new one.');
  if (ticket.expiresAt < Date.now()) throw new Error('That code expired. Pairing codes are valid for 5 minutes.');
  if (ticket.hostId === myDeviceId) throw new Error('This is your own pairing code — open it in another tab instead.');
  const host = findLive(ticket.hostId);
  if (!host) throw new Error('The host session is offline. Keep its ECHO tab open and generate a new code.');

  delete codes[clean];
  writeJson(CODES_KEY, codes);
  const entry: PresenceEntry = {
    sessionId,
    deviceId: myDeviceId,
    name: deviceName.trim() || self.name,
    kind,
    os: self.os,
    browser: self.browser,
    at: Date.now(),
    self: true,
  };
  const map = readJson<Record<string, PresenceEntry>>(PRESENCE_KEY) ?? {};
  map[sessionId] = entry;
  writeJson(PRESENCE_KEY, map);
  markPaired(host);
  const device = entryToDevice(entry);
  actions.upsertDevice(entryToDevice(host));
  actions.upsertDevice(device);
  post({ type: 'presence', mid: uid('m'), entry });
  post({ type: 'paired', mid: uid('m'), device, hostId: ticket.hostId });
  publishPresence();
  return device;
}

export function pairRequestNameFor(deviceId: string): string | undefined {
  const map = readJson<Record<string, { name: string }>>(PAIRED_KEY) ?? {};
  return map[deviceId]?.name;
}

export function isDevicePaired(deviceId: string) {
  return isPaired(deviceId) || deviceId === myDeviceId;
}

// ---------------- transfers ----------------

export function findLive(deviceId: string): PresenceEntry | undefined {
  return readPresence().find((e) => e.deviceId === deviceId);
}

function sendWithAcknowledgment(msg: BusMessage, transferId: string, timeout = 10_000): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      resultWaiters.delete(transferId);
      reject(new Error('No delivery acknowledgment from the other session. Keep its ECHO tab open and try again.'));
    }, timeout);
    resultWaiters.set(transferId, { resolve, reject, timer });
    if (!post(msg)) {
      window.clearTimeout(timer);
      resultWaiters.delete(transferId);
      reject(new Error('The local session channel could not carry this transfer.'));
    }
  });
}

export async function transferFile(deviceId: string, file: EchoFile) {
  if (suspended) throw new Error('Unlock this ECHO screen before sending files.');
  const target = findLive(deviceId);
  if (!target) throw new Error('That session is offline. Keep its ECHO tab open and try again.');
  if (!isPaired(deviceId)) throw new Error('Pair that session before sending files.');
  if (target.deviceId === myDeviceId) throw new Error('That is this session.');
  const transferId = uid('transfer');
  const transferable = { ...file, previewUrl: undefined };
  const result = await sendWithAcknowledgment({ type: 'file', mid: uid('m'), to: deviceId, from: selfDevice(), file: transferable, transferId }, transferId);
  if (!result.ok) throw new Error(result.message);
  actions.log('device', `Delivered ${file.name} to ${target.name}`);
}

export async function transferConversation(deviceId: string, conversation: Conversation) {
  if (suspended) throw new Error('Unlock this ECHO screen before sending conversations.');
  const target = findLive(deviceId);
  if (!target) throw new Error('That session is offline. Keep its ECHO tab open and try again.');
  if (!isPaired(deviceId)) throw new Error('Pair that session before sending conversations.');
  const transferId = uid('transfer');
  const result = await sendWithAcknowledgment({ type: 'conversation', mid: uid('m'), to: deviceId, from: selfDevice(), conversation, transferId }, transferId);
  if (!result.ok) throw new Error(result.message);
  actions.log('device', `Delivered “${conversation.title}” to ${target.name}`);
}

export function revokeDevice(deviceId: string) {
  const device = getState().devices.find((item) => item.id === deviceId);
  const paired = readJson<Record<string, unknown>>(PAIRED_KEY) ?? {};
  delete paired[deviceId];
  writeJson(PAIRED_KEY, paired);
  actions.removeDevice(deviceId);
  if (device && findLive(deviceId)) {
    post({ type: 'revoked', mid: uid('m'), to: deviceId, from: selfDevice() });
  }
}

export function sendChatText(deviceId: string, text: string) {
  if (suspended) throw new Error('Unlock this ECHO screen before sending messages.');
  const target = findLive(deviceId);
  if (!target) throw new Error('That device is offline.');
  post({ type: 'chat', mid: uid('m'), to: deviceId, from: selfDevice(), text });
}

export function requestCommand(
  deviceId: string,
  command: string,
  payload?: unknown,
  timeout = 25000,
): Promise<{ ok: boolean; message: string }> {
  if (suspended) return Promise.reject(new Error('Unlock this ECHO screen before sending commands.'));
  const target = findLive(deviceId);
  if (!target) return Promise.reject(new Error('That session is offline — commands need a live ECHO tab.'));
  if (!isPaired(deviceId)) return Promise.reject(new Error('Pair that session before sending commands.'));
  if (target.deviceId === myDeviceId) return Promise.reject(new Error('That is this session.'));
  const requestId = uid('req');
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      resultWaiters.delete(requestId);
      reject(new Error('No response from the device. It may have declined or gone offline.'));
    }, timeout);
    resultWaiters.set(requestId, { resolve, reject, timer });
    if (!post({ type: 'command', mid: uid('m'), to: deviceId, from: selfDevice(), command, payload, requestId })) {
      window.clearTimeout(timer);
      resultWaiters.delete(requestId);
      reject(new Error('The local session channel could not carry this command.'));
    }
  });
}

export function answerCommand(cmd: RemoteCommand, accepted: boolean, note?: string) {
  const send = (ok: boolean, message: string) =>
    post({
      type: 'command-result',
      mid: uid('m'),
      to: cmd.from.id,
      requestId: cmd.requestId,
      ok,
      message,
    });
  if (!accepted) {
    send(false, note ?? 'Declined by the user.');
    return;
  }
  execute(cmd)
    .then((res) => {
      send(res.ok, res.message);
      actions.log('device', `${res.message} (requested by ${cmd.from.name})`);
    })
    .catch((err) => send(false, err instanceof Error ? err.message : 'Execution failed.'));
}

async function execute(cmd: RemoteCommand): Promise<{ ok: boolean; message: string }> {
  switch (cmd.command) {
    case 'lock':
      handlers.onLock?.(cmd.from);
      return { ok: true, message: 'ECHO screen locked in this tab' };
    case 'notify':
      handlers.onNotice?.(String((cmd.payload as any)?.message ?? 'Hello from ECHO.'), cmd.from);
      return { ok: true, message: 'Notification delivered' };
    case 'open-app': {
      const url = String((cmd.payload as any)?.url ?? '');
      if (!url) return { ok: false, message: 'No app or URL was provided.' };
      const win = window.open(url, '_blank', 'noopener,noreferrer');
      if (!win) return { ok: false, message: 'The browser blocked the popup. Allow popups for ECHO and retry.' };
      return { ok: true, message: `Opened ${url}` };
    }
    case 'battery': {
      const nav = navigator as any;
      if (!nav.getBattery) return { ok: true, message: 'Battery API is unavailable on this browser.' };
      const b = await nav.getBattery();
      const pct = Math.round(b.level * 100);
      return { ok: true, message: `Battery ${pct}%${b.charging ? ' · charging' : ''}` };
    }
    case 'status': {
      return {
        ok: true,
        message: `${selfEntry().name} · online · ${document.visibilityState === 'visible' ? 'screen active' : 'backgrounded'}`,
      };
    }
    default:
      return { ok: false, message: `Unsupported command “${cmd.command}”.` };
  }
}

// ---------------- hooks ----------------

export function usePresence() {
  const [list, setList] = useState<PresenceEntry[]>(() => readPresence());
  useEffect(() => {
    presenceListeners.add(setList);
    setList(readPresence());
    const timer = window.setInterval(() => setList(readPresence()), 3000);
    return () => {
      presenceListeners.delete(setList);
      window.clearInterval(timer);
    };
  }, []);
  return list;
}

export function deviceKindLabel(kind: DeviceKind) {
  return { phone: 'Phone', tablet: 'Tablet', laptop: 'Laptop', desktop: 'Desktop', browser: 'Browser' }[kind];
}
