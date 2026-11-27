import { useEffect, useReducer, useRef } from 'react';
import type {
  ActivityEvent,
  ActivityKind,
  Conversation,
  Device,
  EchoFile,
  EchoState,
  MemoryItem,
  Message,
  Settings,
  TaskItem,
} from '../types';
import { now, titleFromPrompt, uid } from './utils';

const STORAGE_KEY = 'echo.state.v1';

export const defaultSettings: Settings = {
  name: '',
  accent: 'forest',
  theme: 'light',
  mode: 'local',
  wakeWord: false,
  language: 'en-IN',
  voiceURI: null,
  rate: 1,
  pitch: 1,
  autoSpeak: false,
  autoSendVoice: true,
  reduceMotion: false,
  density: 'comfortable',
  llm: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini', provider: 'auto', localModel: '' },
  search: { provider: 'multi', endpoint: '', apiKey: '' },
  notifications: false,
  onboarded: false,
};

const emptyState = (): EchoState => ({
  version: 1,
  settings: { ...defaultSettings },
  conversations: [],
  memories: [],
  tasks: [],
  files: [],
  devices: [],
  activity: [],
});

function hydrate(raw: unknown): EchoState {
  const base = emptyState();
  if (!raw || typeof raw !== 'object') return base;
  const s = raw as Partial<EchoState>;
  const rawSettings = (s.settings ?? {}) as Partial<Settings>;
  const preRuntime = !('mode' in rawSettings);
  const settings: Settings = {
    ...base.settings,
    ...rawSettings,
    llm: { ...base.settings.llm, ...(rawSettings.llm ?? {}) },
    search: { ...base.settings.search, ...(rawSettings.search ?? {}) },
  };
  const modernAccents: Settings['accent'][] = ['forest', 'meadow', 'harvest', 'sage', 'clay', 'citrus'];
  if (preRuntime || !modernAccents.includes(settings.accent)) {
    settings.accent = 'forest';
    settings.mode = preRuntime ? 'local' : settings.mode;
  }
  return {
    version: 1,
    settings,
    conversations: Array.isArray(s.conversations) ? s.conversations : [],
    memories: Array.isArray(s.memories) ? s.memories : [],
    tasks: Array.isArray(s.tasks) ? s.tasks : [],
    files: Array.isArray(s.files) ? s.files : [],
    devices: Array.isArray(s.devices) ? s.devices : [],
    activity: Array.isArray(s.activity) ? s.activity : [],
    lastFileId: s.lastFileId,
    lastSpreadsheetId: s.lastSpreadsheetId,
  };
}

function load(): EchoState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    return hydrate(JSON.parse(raw));
  } catch {
    return emptyState();
  }
}

let state: EchoState = load();
const listeners = new Set<() => void>();
let persistTimer: number | undefined;
let storageWarningShown = false;
const RESET_CHANNEL = 'echo.workspace-reset';
let resetChannel: BroadcastChannel | null = null;

function clearStoredWorkspace() {
  window.clearTimeout(persistTimer);
  persistTimer = undefined;
  for (const storage of [window.localStorage, window.sessionStorage]) {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith('echo.')) keys.push(key);
    }
    keys.forEach((key) => storage.removeItem(key));
  }
}

function applyWorkspaceReset() {
  state.files.forEach((file) => file.previewUrl && URL.revokeObjectURL(file.previewUrl));
  commit(emptyState());
  clearStoredWorkspace();
}

try {
  resetChannel = new BroadcastChannel(RESET_CHANNEL);
  resetChannel.onmessage = (event) => {
    if (event.data?.type === 'reset') applyWorkspaceReset();
  };
} catch {
  resetChannel = null;
}

function persist() {
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state, (key, value) => (key === 'previewUrl' ? undefined : value)));
    } catch {
      if (!storageWarningShown) {
        storageWarningShown = true;
        window.dispatchEvent(new CustomEvent('echo-storage-error'));
      }
    }
  }, 350);
}

function commit(next: EchoState) {
  state = next;
  listeners.forEach((l) => l());
  persist();
}

export const getState = () => state;

export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useEcho<T>(select: (s: EchoState) => T): T {
  const value = select(getState());
  const ref = useRef(value);
  ref.current = value;
  const selectRef = useRef(select);
  selectRef.current = select;
  const [, force] = useReducer((x: number) => x + 1, 0);

  useEffect(() => {
    const check = () => {
      const next = selectRef.current(getState());
      if (!Object.is(next, ref.current)) force();
    };
    const unsub = subscribe(check);
    check();
    return unsub;
  }, []);

  return value;
}

function patchState(patch: Partial<EchoState>) {
  commit({ ...state, ...patch });
}

function log(kind: ActivityKind, message: string) {
  const entry: ActivityEvent = { id: uid('act'), kind, message, at: now() };
  commit({ ...state, activity: [entry, ...state.activity].slice(0, 80) });
}

const sortConvs = (list: Conversation[]) =>
  [...list].sort((a, b) => {
    if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });

export const actions = {
  setSettings(patch: Partial<Settings>) {
    patchState({ settings: { ...state.settings, ...patch } });
  },
  setLlm(patch: Partial<Settings['llm']>) {
    const llm = { ...state.settings.llm, ...patch };
    const base = llm.baseUrl.trim();
    if (!base || base === '/api' || base.startsWith('/api/')) llm.apiKey = '';
    patchState({ settings: { ...state.settings, llm } });
  },
  setSearch(patch: Partial<Settings['search']>) {
    patchState({ settings: { ...state.settings, search: { ...state.settings.search, ...patch } } });
  },

  createConversation(channel: 'chat' | 'voice' = 'chat', title = 'New conversation'): Conversation {
    const conv: Conversation = {
      id: uid('conv'),
      title,
      createdAt: now(),
      updatedAt: now(),
      messages: [],
      channel,
    };
    patchState({ conversations: [conv, ...state.conversations] });
    return conv;
  },
  updateConversation(id: string, patch: Partial<Conversation>) {
    patchState({
      conversations: sortConvs(
        state.conversations.map((c) => (c.id === id ? { ...c, ...patch, updatedAt: now() } : c)),
      ),
    });
  },
  deleteConversation(id: string) {
    patchState({ conversations: state.conversations.filter((c) => c.id !== id) });
  },
  clearConversations() {
    patchState({ conversations: [] });
    log('system', 'Cleared all conversations');
  },
  addConversation(conv: Conversation) {
    if (state.conversations.some((c) => c.id === conv.id)) {
      patchState({
        conversations: sortConvs(state.conversations.map((c) => (c.id === conv.id ? conv : c))),
      });
    } else {
      patchState({ conversations: sortConvs([conv, ...state.conversations]) });
    }
  },
  addMessage(conversationId: string, msg: Omit<Message, 'id' | 'createdAt'>): Message {
    const message: Message = { ...msg, id: uid('msg'), createdAt: now() };
    const conv = state.conversations.find((c) => c.id === conversationId);
    if (!conv) return message;
    const isFirstUser = !conv.messages.some((m) => m.role === 'user') && msg.role === 'user';
    const autoTitle = isFirstUser && (!conv.title.trim() || conv.title === 'New conversation');
    patchState({
      conversations: sortConvs(
        state.conversations.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                title: autoTitle ? titleFromPrompt(msg.content || 'Attachment') : c.title,
                messages: [...c.messages, message],
                updatedAt: now(),
              }
            : c,
        ),
      ),
    });
    return message;
  },
  updateMessage(conversationId: string, messageId: string, patch: Partial<Message>) {
    patchState({
      conversations: state.conversations.map((c) =>
        c.id === conversationId
          ? { ...c, messages: c.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)), updatedAt: now() }
          : c,
      ),
    });
  },
  deleteMessage(conversationId: string, messageId: string) {
    patchState({
      conversations: state.conversations.map((c) =>
        c.id === conversationId ? { ...c, messages: c.messages.filter((m) => m.id !== messageId) } : c,
      ),
    });
  },
  appendToMessage(conversationId: string, messageId: string, delta: string) {
    patchState({
      conversations: state.conversations.map((c) =>
        c.id === conversationId
          ? {
              ...c,
              messages: c.messages.map((m) => (m.id === messageId ? { ...m, content: m.content + delta } : m)),
              updatedAt: now(),
            }
          : c,
      ),
    });
  },

  addMemory(input: Partial<MemoryItem> & { title: string; content: string }): MemoryItem {
    const memory: MemoryItem = {
      id: uid('mem'),
      category: 'other',
      tags: [],
      source: 'manual',
      createdAt: now(),
      updatedAt: now(),
      ...input,
    } as MemoryItem;
    patchState({ memories: [memory, ...state.memories] });
    log('memory', `Saved memory “${memory.title}”`);
    return memory;
  },
  updateMemory(id: string, patch: Partial<MemoryItem>) {
    patchState({
      memories: state.memories.map((m) => (m.id === id ? { ...m, ...patch, updatedAt: now() } : m)),
    });
  },
  deleteMemory(id: string) {
    patchState({ memories: state.memories.filter((m) => m.id !== id) });
  },
  clearMemories() {
    patchState({ memories: [] });
    log('system', 'Cleared all saved memories');
  },

  addTask(input: {
    title: string;
    notes?: string;
    dueAt?: string;
    priority?: TaskItem['priority'];
    source?: TaskItem['source'];
    remindAt?: string;
  }): TaskItem {
    const task: TaskItem = {
      id: uid('task'),
      title: input.title,
      notes: input.notes,
      dueAt: input.dueAt,
      remindAt: input.remindAt,
      priority: input.priority ?? 'medium',
      done: false,
      createdAt: now(),
      source: input.source ?? 'manual',
    };
    patchState({ tasks: [task, ...state.tasks].sort(sortTasks) });
    log('task', `Added task “${task.title}”${input.dueAt ? ` · due ${new Date(input.dueAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}`);
    return task;
  },
  updateTask(id: string, patch: Partial<TaskItem>) {
    patchState({
      tasks: state.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)).sort(sortTasks),
    });
  },
  toggleTask(id: string) {
    patchState({
      tasks: state.tasks
        .map((t) =>
          t.id === id
            ? { ...t, done: !t.done, completedAt: !t.done ? now() : undefined }
            : t,
        )
        .sort(sortTasks),
    });
  },
  deleteTask(id: string) {
    patchState({ tasks: state.tasks.filter((t) => t.id !== id) });
  },
  markNotified(id: string) {
    patchState({ tasks: state.tasks.map((t) => (t.id === id ? { ...t, notified: true } : t)) });
  },
  clearTasks() {
    patchState({ tasks: [] });
  },

  addFile(file: EchoFile) {
    patchState({
      files: [file, ...state.files],
      lastFileId: file.id,
      lastSpreadsheetId: file.kind === 'spreadsheet' ? file.id : state.lastSpreadsheetId,
    });
    log('file', `Uploaded ${file.name}`);
  },
  importFile(file: EchoFile) {
    patchState({ files: [file, ...state.files.filter((f) => f.id !== file.id)] });
    log('file', `Received ${file.name}${file.receivedFrom ? ` from ${file.receivedFrom}` : ''}`);
  },
  updateFile(id: string, patch: Partial<EchoFile>) {
    patchState({ files: state.files.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  },
  deleteFile(id: string) {
    const file = state.files.find((item) => item.id === id);
    if (file?.previewUrl) URL.revokeObjectURL(file.previewUrl);
    patchState({ files: state.files.filter((f) => f.id !== id) });
  },
  clearFiles() {
    state.files.forEach((file) => file.previewUrl && URL.revokeObjectURL(file.previewUrl));
    patchState({ files: [], lastFileId: undefined, lastSpreadsheetId: undefined });
    log('system', 'Deleted all uploaded files');
  },
  selectFile(id: string) {
    const file = state.files.find((item) => item.id === id);
    patchState({ lastFileId: id, lastSpreadsheetId: file?.kind === 'spreadsheet' ? id : state.lastSpreadsheetId });
  },

  upsertDevice(device: Device) {
    const exists = state.devices.some((d) => d.id === device.id);
    patchState({
      devices: exists
        ? state.devices.map((d) => (d.id === device.id ? { ...d, ...device } : d))
        : [...state.devices, device],
    });
  },
  removeDevice(id: string) {
    const dev = state.devices.find((d) => d.id === id);
    patchState({ devices: state.devices.filter((d) => d.id !== id) });
    if (dev) log('device', `Revoked access for ${dev.name}`);
  },
  setDevices(devices: Device[]) {
    patchState({ devices });
  },

  log,
  clearActivity() {
    patchState({ activity: [] });
  },

  seedDemo() {
    const t = new Date();
    const at = (h: number, m = 0, dayOffset = 0) => {
      const d = new Date(t);
      d.setDate(d.getDate() + dayOffset);
      d.setHours(h, m, 0, 0);
      return d.toISOString();
    };
    const c1: Conversation = {
      id: uid('conv'),
      title: 'Hackathon demo plan',
      createdAt: now(),
      updatedAt: now(),
      channel: 'chat',
      messages: [
        {
          id: uid('msg'),
          role: 'user',
          content: 'ECHO, help me plan my hackathon demo for this weekend.',
          createdAt: now(),
        },
        {
          id: uid('msg'),
          role: 'assistant',
          content:
            'Here is a tight 4-minute demo arc that shows ECHO as a system, not a chatbot.\n\n**1 · Cold open (30s)** — Say “Hey ECHO, good morning.” The core wakes, your reminders and devices appear.\n\n**2 · One command, three capabilities (90s)** — Upload a PDF and say *“Summarise this and pull the key dates.”* Then ask *“Compare that with the budget sheet.”* ECHO routes across documents and data, with page citations.\n\n**3 · Live voice + memory (60s)** — *“Remember my submission is 15 December.”* Ask for it back by voice. Show the memory card it created.\n\n**4 · Everywhere (60s)** — Pair a phone with the QR code, send the summary to it, then ask it to lock the laptop.\n\nClose on the line: *ONE AI. EVERY DEVICE. EVERYWHERE.*',
          createdAt: now(),
          citations: [],
          followUps: ['Draft a 30-second pitch for judges', 'Create the rehearsal checklist', 'What should I demo if Wi-Fi fails?'],
          engine: 'local',
          status: 'done',
        },
        {
          id: uid('msg'),
          role: 'user',
          content: 'Remind me to rehearse the demo tomorrow at 7 PM.',
          createdAt: now(),
        },
        {
          id: uid('msg'),
          role: 'assistant',
          content:
            'Done. **Rehearse the demo** is scheduled for tomorrow at 7:00 PM with a reminder 15 minutes before. It is pinned to your Tasks dashboard — say “mark rehearsal done” whenever you finish.',
          createdAt: now(),
          engine: 'local',
          status: 'done',
        },
      ],
    };
    const c2: Conversation = {
      id: uid('conv'),
      title: 'Explain transformers simply',
      createdAt: at(9, 12, -1),
      updatedAt: at(9, 20, -1),
      channel: 'voice',
      messages: [
        {
          id: uid('msg'),
          role: 'user',
          content: 'Explain how transformers work, simply.',
          createdAt: at(9, 12, -1),
        },
        {
          id: uid('msg'),
          role: 'assistant',
          content:
            'Think of a sentence as a group of people in a room. Every word looks around and decides **who matters most to it** — that is *attention*. Stack that conversation 12 times and the words build a shared understanding of context. Position markers keep the order, and prediction is simply “given everything so far, what comes next?”',
          createdAt: at(9, 20, -1),
          engine: 'local',
          status: 'done',
        },
      ],
    };
    const memories: MemoryItem[] = [
      {
        id: uid('mem'),
        title: 'Project submission',
        content: 'Project submission deadline is 15 December. Ship the final build and report by 23:59.',
        category: 'date',
        tags: ['deadline', 'project'],
        createdAt: at(8, 0, -2),
        updatedAt: at(8, 0, -2),
        source: 'chat',
        pinned: true,
      },
      {
        id: uid('mem'),
        title: 'Answer style',
        content: 'Prefers concise answers with sources. Show numbers in tables. Tamil + English are both fine.',
        category: 'preference',
        tags: ['style', 'language'],
        createdAt: at(9, 0, -3),
        updatedAt: at(9, 0, -3),
        source: 'manual',
      },
      {
        id: uid('mem'),
        title: 'Hackathon',
        content: 'Judging starts at 10:00 AM on 29 November. Demo slot is 4 minutes, then 2 minutes of questions.',
        category: 'work',
        tags: ['hackathon', 'demo'],
        createdAt: at(10, 30, -1),
        updatedAt: at(10, 30, -1),
        source: 'manual',
      },
      {
        id: uid('mem'),
        title: 'Team',
        content: 'Teammates: Aravind (backend), Meera (design). Standups at 9 PM on call.',
        category: 'work',
        tags: ['team'],
        createdAt: at(21, 10, -1),
        updatedAt: at(21, 10, -1),
        source: 'chat',
      },
    ];
    const tasks: TaskItem[] = [
      {
        id: uid('task'),
        title: 'Rehearse the demo',
        notes: 'Run the full 4-minute arc twice, once with the phone paired.',
        dueAt: at(19, 0, 1),
        priority: 'high',
        done: false,
        createdAt: now(),
        source: 'echo',
        remindAt: at(18, 45, 1),
      },
      {
        id: uid('task'),
        title: 'Check documents & dataset',
        notes: 'Upload the PDF and the budget sheet before the demo.',
        dueAt: at(17, 30, 0),
        priority: 'high',
        done: false,
        createdAt: now(),
        source: 'manual',
      },
      {
        id: uid('task'),
        title: 'Draft the 30-second pitch',
        priority: 'medium',
        done: false,
        createdAt: now(),
        source: 'manual',
      },
      {
        id: uid('task'),
        title: 'Set up hackathon workspace',
        dueAt: at(12, 0, -1),
        priority: 'low',
        done: true,
        completedAt: at(12, 40, -1),
        createdAt: at(9, 0, -1),
        source: 'manual',
      },
    ];
    patchState({
      conversations: [c1, c2],
      memories,
      tasks,
      settings: { ...state.settings, demoSeeded: true },
      activity: [
        { id: uid('act'), kind: 'memory', message: 'Saved memory “Project submission”', at: at(8, 0, -2) },
        { id: uid('act'), kind: 'task', message: 'Added task “Rehearse the demo”', at: at(21, 15, -1) },
        { id: uid('act'), kind: 'chat', message: 'Conversation “Hackathon demo plan” updated', at: at(21, 18, -1) },
        { id: uid('act'), kind: 'voice', message: 'Voice session · English (India)', at: at(9, 12, -1) },
        { id: uid('act'), kind: 'system', message: 'Demo workspace loaded', at: now() },
      ],
    });
    log('system', 'Demo workspace loaded');
  },

  resetAll() {
    applyWorkspaceReset();
    resetChannel?.postMessage({ type: 'reset', at: Date.now() });
  },

  exportState() {
    const snapshot = {
      ...state,
      settings: {
        ...state.settings,
        llm: { ...state.settings.llm, apiKey: '', accessToken: '' },
        search: { ...state.settings.search, apiKey: '' },
      },
    };
    return JSON.stringify(snapshot, (key, value) => (key === 'previewUrl' ? undefined : value), 2);
  },
};

function sortTasks(a: TaskItem, b: TaskItem) {
  if (a.done !== b.done) return a.done ? 1 : -1;
  const da = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
  const db = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
  if (da !== db) return da - db;
  const rank = { high: 0, medium: 1, low: 2 };
  return rank[a.priority] - rank[b.priority];
}
