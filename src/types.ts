export type Accent = 'forest' | 'meadow' | 'harvest' | 'sage' | 'clay' | 'citrus';

export type ThemeMode = 'light' | 'dark' | 'system';

/** Local = deterministic in-browser engine. Cloud = an AI model through your own server or key. */
export type RuntimeMode = 'local' | 'cloud';

export type CoreState =
  | 'ready'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'analyzing'
  | 'searching'
  | 'error';

export type Citation = {
  id: string;
  title: string;
  kind: 'document' | 'web' | 'data' | 'memory' | 'task';
  ref?: string;
  url?: string;
  snippet?: string;
  fileId?: string;
  page?: number;
  sheet?: string;
};

export type Attachment = { fileId: string; name: string; kind: EchoFile['kind'] };

export type ChartSpec = {
  type: 'bar' | 'line' | 'donut';
  labels: string[];
  series: { name: string; values: number[] }[];
  unit?: string;
};

export type Message = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  citations?: Citation[];
  attachments?: Attachment[];
  spreadsheetId?: string;
  sheet?: string;
  followUps?: string[];
  status?: 'streaming' | 'done' | 'error' | 'stopped';
  engine?: 'local' | 'llm';
  voice?: boolean;
  chart?: ChartSpec;
};

export type Conversation = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
  channel: 'chat' | 'voice';
  pinned?: boolean;
};

export type MemoryItem = {
  id: string;
  title: string;
  content: string;
  category: 'personal' | 'work' | 'study' | 'preference' | 'date' | 'other';
  tags: string[];
  createdAt: string;
  updatedAt: string;
  pinned?: boolean;
  source?: 'manual' | 'chat';
};

export type TaskItem = {
  id: string;
  title: string;
  notes?: string;
  dueAt?: string;
  priority: 'low' | 'medium' | 'high';
  done: boolean;
  createdAt: string;
  completedAt?: string;
  source: 'manual' | 'voice' | 'echo';
  notified?: boolean;
  remindAt?: string;
};

export type SheetTable = {
  name: string;
  headers: string[];
  rows: (string | number | null)[][];
  totalRows?: number;
  truncated?: boolean;
  uncachedFormulas?: number;
};

export type DocPage = { page: number; text: string };

export type EchoFileKind = 'document' | 'spreadsheet' | 'text' | 'image' | 'audio' | 'video' | 'other';

export type EchoFile = {
  id: string;
  name: string;
  size: number;
  mime: string;
  kind: EchoFileKind;
  addedAt: string;
  status: 'processing' | 'ready' | 'error';
  error?: string;
  pages?: DocPage[];
  text?: string;
  sheets?: SheetTable[];
  pageCount?: number;
  summary?: string;
  keyPoints?: string[];
  words?: number;
  source?: 'upload' | 'transfer';
  receivedFrom?: string;
  thumb?: string;
  /** Session-only playback URL; never persisted or exported. */
  previewUrl?: string;
  /** Seconds, for audio and video. */
  duration?: number;
  /** How readable content was obtained: local parser, speech-to-text or vision OCR. */
  extractedBy?: 'local' | 'whisper' | 'vision';
  /** Discloses page, row, text, formula or persistence limits. */
  extractionNote?: string;
};

export type DeviceKind = 'phone' | 'laptop' | 'tablet' | 'desktop' | 'browser';

export type Device = {
  id: string;
  name: string;
  kind: DeviceKind;
  os: string;
  browser?: string;
  online: boolean;
  lastActive: string;
  pairedAt: string;
  sessionId?: string;
  self?: boolean;
  companion?: boolean;
  code?: string;
};

export type ActivityKind = 'chat' | 'memory' | 'task' | 'file' | 'device' | 'search' | 'system' | 'voice';

export type ActivityEvent = {
  id: string;
  kind: ActivityKind;
  message: string;
  at: string;
};

export type Settings = {
  name: string;
  accent: Accent;
  theme: ThemeMode;
  mode: RuntimeMode;
  wakeWord: boolean;
  language: 'en-IN' | 'hi-IN' | 'ta-IN';
  voiceURI: string | null;
  rate: number;
  pitch: number;
  autoSpeak: boolean;
  autoSendVoice: boolean;
  reduceMotion: boolean;
  density: 'comfortable' | 'compact';
  llm: { baseUrl: string; apiKey: string; accessToken?: string; model: string; provider?: string; localModel?: string };
  search: { provider: 'multi' | 'wikipedia' | 'web' | 'research' | 'custom'; endpoint: string; apiKey: string };
  notifications: boolean;
  onboarded: boolean;
  demoSeeded?: boolean;
};

export type EchoState = {
  version: 1;
  settings: Settings;
  conversations: Conversation[];
  memories: MemoryItem[];
  tasks: TaskItem[];
  files: EchoFile[];
  devices: Device[];
  activity: ActivityEvent[];
  lastFileId?: string;
  lastSpreadsheetId?: string;
};

export type EchoMode =
  | { page: 'master' }
  | { page: 'home' }
  | { page: 'chat'; conversationId?: string }
  | { page: 'voice' }
  | { page: 'memory' }
  | { page: 'history' }
  | { page: 'files' }
  | { page: 'documents'; fileId?: string }
  | { page: 'data'; fileId?: string }
  | { page: 'search'; query?: string }
  | { page: 'tasks' }
  | { page: 'devices' }
  | { page: 'control' }
  | { page: 'settings' };

export type EchoAction =
  | { kind: 'task:add'; task: Omit<TaskItem, 'id' | 'createdAt' | 'done'> }
  | { kind: 'task:complete'; id: string }
  | { kind: 'memory:add'; memory: Omit<MemoryItem, 'id' | 'createdAt' | 'updatedAt'> }
  | { kind: 'file:select'; id: string }
  | { kind: 'navigate'; to: string }
  | { kind: 'device:command'; deviceId: string; command: string; payload?: unknown }
  | { kind: 'device:send-file'; deviceId: string; fileId: string }
  | { kind: 'device:send-conversation'; deviceId: string; conversationId: string };
