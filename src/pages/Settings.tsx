import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BellRing,
  Check,
  Cloud,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  Languages,
  Laptop,
  Mic,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  SunMoon,
  Trash2,
  UserRound,
  Volume2,
  Waves,
  Zap,
} from 'lucide-react';
import type { Accent, DeviceKind, RuntimeMode, ThemeMode } from '../types';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Input,
  Kbd,
  Page,
  PageHeader,
  ProgressRing,
  Segmented,
  Select,
  Switch,
  toast,
  InlineError,
} from '../components/ui';
import { EchoMark } from '../components/Logo';
import { actions, useEcho } from '../lib/store';
import { detectProviderFromKey, fetchProviderModels, isProxyEndpoint, llmReady, runtimeLabel, scanLocalModels, testConnection, type LocalModelInfo } from '../lib/llm';
import { loadVoices, speak, stopSpeaking, supportsRecognition, supportsSpeech, voicesFor } from '../lib/speech';
import { webSearch } from '../lib/search';
import { usePresence, deviceKindLabel } from '../lib/devices';
import { download } from '../lib/utils';

const ACCENTS: { id: Accent; label: string; hex: string; second: string }[] = [
  { id: 'forest', label: 'Forest', hex: '#2d7a54', second: '#c1963c' },
  { id: 'meadow', label: 'Meadow', hex: '#56782e', second: '#bf9a3a' },
  { id: 'harvest', label: 'Harvest', hex: '#8f6114', second: '#688446' },
  { id: 'sage', label: 'Sage', hex: '#46715e', second: '#bf9442' },
  { id: 'clay', label: 'Clay', hex: '#924c30', second: '#b78e3a' },
  { id: 'citrus', label: 'Citrus', hex: '#686a1a', second: '#ba942c' },
];

const LANGUAGES = [
  { value: 'en-IN', label: 'English (India)' },
  { value: 'hi-IN', label: 'हिन्दी — Hindi' },
  { value: 'ta-IN', label: 'தமிழ் — Tamil' },
];

function CardHead({
  icon,
  title,
  hint,
  right,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  right?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div className="flex items-start gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/20 bg-accent/[0.07] text-accent">
          {icon}
        </span>
        <div>
          <h2 className="text-[13.5px] font-semibold text-forest-950">{title}</h2>
          {hint && <p className="mt-0.5 text-[11px] leading-relaxed text-mist-500">{hint}</p>}
        </div>
      </div>
      {right}
    </div>
  );
}

export default function SettingsPage() {
  const navigate = useNavigate();
  const settings = useEcho((s) => s.settings);
  const states = useEcho((s) => s);
  const presence = usePresence();

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [reveal, setReveal] = useState(false);
  const [voiceTesting, setVoiceTesting] = useState(false);
  const [llm, setLlmStatus] = useState<{ state: 'idle' | 'testing' | 'ok' | 'error'; message?: string }>({ state: 'idle' });
  const [searchTest, setSearchTest] = useState<{ state: 'idle' | 'testing' | 'ok' | 'error'; message?: string }>({ state: 'idle' });
  const [confirmSeed, setConfirmSeed] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showAdvancedLlm, setShowAdvancedLlm] = useState(false);
  const [providerModels, setProviderModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [scanningLocal, setScanningLocal] = useState(false);
  const [localModels, setLocalModels] = useState<LocalModelInfo[] | null>(null);
  const llmRunRef = useRef(0);
  const searchRunRef = useRef(0);
  const llmConfigRef = useRef('');
  const searchConfigRef = useRef('');
  llmConfigRef.current = JSON.stringify([settings.mode, settings.llm.baseUrl, settings.llm.apiKey, settings.llm.accessToken, settings.llm.model]);
  searchConfigRef.current = JSON.stringify([settings.search.provider, settings.search.endpoint, settings.search.apiKey]);

  useEffect(() => () => {
    llmRunRef.current += 1;
    searchRunRef.current += 1;
  }, []);

  useEffect(() => {
    let alive = true;
    void loadVoices().then(() => {
      if (alive) setVoices(voicesFor(settings.language));
    });
    return () => {
      alive = false;
    };
  }, [settings.language]);

  useEffect(() => {
    setLlmStatus({ state: 'idle' });
  }, [settings.mode, settings.llm.baseUrl, settings.llm.apiKey, settings.llm.accessToken, settings.llm.model]);

  useEffect(() => {
    setSearchTest({ state: 'idle' });
  }, [settings.search.provider, settings.search.endpoint, settings.search.apiKey]);

  const set = actions.setSettings;

  const chooseMode = (mode: RuntimeMode) => {
    if (mode === 'local') {
      actions.setLlm({ localModel: '' });
    } else if (!settings.llm.apiKey.trim() && !settings.llm.localModel && isProxyEndpoint(settings)) {
      actions.setLlm({ baseUrl: '/api', apiKey: '' });
    }
    set({ mode });
    toast(mode === 'cloud' ? 'AI runtime selected' : 'Local engine selected', {
      description:
        mode === 'cloud'
          ? settings.llm.localModel
            ? `Using local laptop model: ${settings.llm.localModel}`
            : 'Paste any API key (OpenAI, Anthropic, Gemini, Grok, Groq) or select a local model below.'
          : 'Everything runs in this browser — no key, no network calls for answers.',
      tone: 'success',
    });
  };

  const handleApiKeyChange = async (rawKey: string) => {
    const detected = detectProviderFromKey(rawKey);
    const targetBase = detected?.baseUrl || (rawKey.trim() && isProxyEndpoint(settings) ? 'https://api.openai.com/v1' : settings.llm.baseUrl);
    actions.setLlm({
      apiKey: rawKey,
      baseUrl: targetBase,
      model: detected?.model ?? '',
      provider: detected?.id ?? 'custom',
      localModel: '',
    });
    if (rawKey.trim().length > 10 && targetBase && !targetBase.startsWith('/api')) {
      setLoadingModels(true);
      const models = await fetchProviderModels(targetBase, rawKey);
      setProviderModels(models);
      if (models.length) {
        actions.setLlm({ model: models[0] });
      }
      setLoadingModels(false);
    } else {
      setProviderModels([]);
    }
  };

  const runLocalScan = async () => {
    setScanningLocal(true);
    try {
      const found = await scanLocalModels();
      setLocalModels(found);
      if (found.length) {
        toast(`Found ${found.length} local model${found.length === 1 ? '' : 's'} on your laptop`, { tone: 'success' });
      } else {
        toast('No running local models found', {
          description: 'Start Ollama (port 11434) or LM Studio (port 1234) and scan again.',
          tone: 'warn',
        });
      }
    } finally {
      setScanningLocal(false);
    }
  };

  const selectLocalModel = (m: LocalModelInfo) => {
    actions.setLlm({
      baseUrl: m.baseUrl,
      model: m.id,
      apiKey: '',
      provider: m.runtime.toLowerCase(),
      localModel: m.name,
    });
    set({ mode: 'cloud' });
    toast(`Using ${m.name} (${m.runtime})`, {
      description: 'ECHO will now route AI requests to your local laptop model.',
      tone: 'success',
    });
  };

  const runVoiceTest = () => {
    if (voiceTesting) {
      stopSpeaking();
      setVoiceTesting(false);
      return;
    }
    if (!supportsSpeech()) {
      toast('This browser does not expose speech synthesis', { tone: 'error' });
      return;
    }
    speak('ECHO online. This is how I will sound on this device.', {
      voiceURI: settings.voiceURI,
      lang: settings.language,
      rate: settings.rate,
      pitch: settings.pitch,
      onStart: () => setVoiceTesting(true),
      onEnd: () => setVoiceTesting(false),
    });
  };

  const runLlmTest = async () => {
    const run = ++llmRunRef.current;
    const config = llmConfigRef.current;
    if (settings.mode !== 'cloud') {
      setLlmStatus({ state: 'error', message: 'Switch Runtime to Global first — the local engine needs no connection.' });
      return;
    }
    if (!isProxyEndpoint(settings) && (!settings.llm.baseUrl.trim() || !settings.llm.apiKey.trim())) {
      setLlmStatus({ state: 'error', message: 'Add a base URL and API key, or use /api for the ECHO server.' });
      return;
    }
    setLlmStatus({ state: 'testing' });
    try {
      const { message: reply, resolvedModel } = await testConnection(settings);
      if (run !== llmRunRef.current || config !== llmConfigRef.current) return;
      if (resolvedModel) actions.setLlm({ model: resolvedModel });
      setLlmStatus({ state: 'ok', message: reply });
      toast('AI model connected', { description: reply, tone: 'success' });
    } catch (err) {
      if (run !== llmRunRef.current || config !== llmConfigRef.current) return;
      const message = err instanceof Error ? err.message : 'Connection failed.';
      setLlmStatus({ state: 'error', message });
      toast('Model connection failed', { description: message, tone: 'error' });
    }
  };

  const runSearchTest = async () => {
    const run = ++searchRunRef.current;
    const config = searchConfigRef.current;
    if (settings.search.provider === 'custom' && !settings.search.endpoint.trim()) {
      setSearchTest({ state: 'error', message: 'Add a search endpoint first.' });
      return;
    }
    setSearchTest({ state: 'testing' });
    try {
      const results = await webSearch('ECHO personal AI assistant', settings.search);
      if (run !== searchRunRef.current || config !== searchConfigRef.current) return;
      setSearchTest({
        state: 'ok',
        message: results.length
          ? `${results.length} results · first: ${results[0].title}`
          : 'The provider responded with no results.',
      });
    } catch (err) {
      if (run !== searchRunRef.current || config !== searchConfigRef.current) return;
      setSearchTest({ state: 'error', message: err instanceof Error ? err.message : 'Search failed.' });
    }
  };

  const toggleNotifications = async (on: boolean) => {
    if (!on) {
      set({ notifications: false });
      return;
    }
    if (!('Notification' in window)) {
      toast('Notifications are not available in this browser', { tone: 'error' });
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      set({ notifications: true });
      new Notification('ECHO reminders enabled', { body: 'You will hear from me when a task is due.' });
      toast('Notifications enabled', { tone: 'success' });
    } else {
      toast('Permission was not granted', { description: 'You can allow notifications in the browser site settings.', tone: 'warn' });
    }
  };

  const exportData = () => {
    download(`echo-workspace-${new Date().toISOString().slice(0, 10)}.json`, actions.exportState(), 'application/json');
    toast('Workspace exported', { description: 'JSON snapshot saved. API keys and server tokens were removed.', tone: 'success' });
  };

  const initials = settings.name ? settings.name.slice(0, 2).toUpperCase() : 'NP';

  return (
    <Page className="max-w-[1180px]">
      <PageHeader
        eyebrow="SETTINGS"
        title="Make ECHO yours"
        description="Profile, runtime, appearance, voice, wake word, model and search connections, and privacy controls. Everything is stored on this device — API keys never ship in the bundle."
        actions={
          <Badge tone="accent" dot>
            Local-first workspace
          </Badge>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Profile */}
        <Card className="p-4 sm:p-5">
          <CardHead icon={<UserRound className="h-4 w-4" />} title="Profile" hint="ECHO greets you by name and pairs it with your workspace." />
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-full border border-accent/30 bg-accent/10 font-display text-[15px] font-semibold text-accent">
              {initials}
            </span>
            <Field label="Your name" className="flex-1">
              <Input
                value={settings.name}
                onChange={(e) => set({ name: e.target.value })}
                placeholder="e.g. Naghul Pranav K R"
                maxLength={48}
              />
            </Field>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Language" hint="Used for voice output and recognition.">
              <Select
                value={settings.language}
                onChange={(e) => set({ language: e.target.value as typeof settings.language, voiceURI: null })}
              >
                {LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="This device">
              <Select value={presence.find((p) => p.self)?.kind ?? 'laptop'} disabled>
                <option value={presence.find((p) => p.self)?.kind ?? 'laptop'}>
                  {deviceKindLabel((presence.find((p) => p.self)?.kind ?? 'laptop') as DeviceKind)} · rename in Devices
                </option>
              </Select>
            </Field>
          </div>
          <div className="mt-3 flex items-center gap-2 text-[10.5px] text-mist-500">
            <Mic className="h-3 w-3" />
            {supportsRecognition()
              ? 'Microphone recognition is supported by this browser.'
              : 'This browser does not support live speech recognition — typed input still works.'}
          </div>
        </Card>

        {/* Runtime mode */}
        <Card className="p-4 sm:p-5 lg:col-span-2">
          <CardHead
            icon={<Server className="h-4 w-4" />}
            title="Runtime — where answers are generated"
            hint="Choose local for zero setup and full privacy, or global for conversational depth through a model."
            right={
              <Badge tone={settings.mode === 'cloud' ? 'accent' : 'success'} dot>
                {runtimeLabel(settings)}
              </Badge>
            }
          />
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                {
                  id: 'local' as RuntimeMode,
                  icon: Cpu,
                  title: 'Local engine',
                  tag: 'No key · offline · private',
                  points: [
                    'Runs fully inside this browser tab — nothing to configure.',
                    'Documents, page-cited answers, spreadsheet math, memory, search and reminders all work.',
                    'No content leaves the device for answer generation.',
                  ],
                },
                {
                  id: 'cloud' as RuntimeMode,
                  icon: Cloud,
                  title: 'Global AI',
                  tag: 'Server proxy or own key',
                  points: [
                    'Open-ended conversation and reasoning with an AI model.',
                    'Use the deployed ECHO server at /api — the provider key stays on the server.',
                    'Or point to any OpenAI-compatible endpoint with your own key.',
                  ],
                },
              ] as const
            ).map((option) => {
              const active = settings.mode === option.id;
              const Icon = option.icon;
              return (
                <button
                  key={option.id}
                  onClick={() => chooseMode(option.id)}
                  className={`relative flex flex-col gap-2 rounded-xl border p-3.5 text-left transition-all ${
                    active
                      ? 'border-accent/40 bg-accent/[0.09] shadow-[inset_0_1px_0_var(--glass-highlight)]'
                      : 'border-forest-950/[0.07] bg-forest-950/[0.02] hover:border-forest-950/[0.15]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`flex h-8 w-8 items-center justify-center rounded-lg border ${
                        active ? 'border-accent/30 bg-accent/15 text-accent' : 'border-forest-950/10 bg-forest-950/[0.03] text-mist-300'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[13px] font-semibold text-forest-950">
                        {option.title}
                        {active && <Check className="h-3.5 w-3.5 text-accent" strokeWidth={3} />}
                      </div>
                      <div className="text-[10.5px] text-mist-500">{option.tag}</div>
                    </div>
                  </div>
                  <ul className="space-y-1 text-[11px] leading-relaxed text-mist-400">
                    {option.points.map((point) => (
                      <li key={point} className="flex gap-1.5">
                        <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent/60" />
                        {point}
                      </li>
                    ))}
                  </ul>
                </button>
              );
            })}
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-3">
              <div className="mono-label text-[8.5px] text-accent/80">To run local</div>
              <ol className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-mist-400">
                <li>1. npm install, then npm run dev</li>
                <li>2. Keep Runtime on Local engine — done</li>
                <li>3. Optional: npm run build &amp;&amp; npm run serve for a production build</li>
              </ol>
            </div>
            <div className="rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-3">
              <div className="mono-label text-[8.5px] text-accent/80">To run global</div>
              <ol className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-mist-400">
                <li>1. Set OPENAI_API_KEY (and optionally TAVILY_API_KEY)</li>
                <li>2. npm start — serves the app and /api together</li>
                <li>3. Deploy that Node server, then pick Global AI here</li>
              </ol>
            </div>
          </div>
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] p-2.5 text-[10.5px] leading-relaxed text-mist-500">
            <Info className="mt-0.5 h-3 w-3 shrink-0 text-mist-400" />
            Local mode is the default so a fresh clone works instantly. On a static host (GitHub Pages, Netlify) there
            is no server, so stay local or enter your own endpoint and key under AI model.
          </div>
        </Card>

        {/* Appearance */}
        <Card className="p-4 sm:p-5">
          <CardHead icon={<Palette className="h-4 w-4" />} title="Appearance" hint="Light, dark, or system theme, accent light, density and motion." />
          <div className="mb-4">
            <div className="mono-label mb-2 text-[9px]">Theme</div>
            <Segmented
              value={settings.theme ?? 'light'}
              onChange={(v) => set({ theme: v as ThemeMode })}
              options={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
                { value: 'system', label: 'System' },
              ]}
            />
          </div>
          <div className="mono-label mb-2 text-[9px]">Accent</div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {ACCENTS.map((a) => {
              const active = settings.accent === a.id;
              return (
                <button
                  key={a.id}
                  onClick={() => set({ accent: a.id })}
                  className={`group flex flex-col items-center gap-1.5 rounded-xl border p-2 transition-all ${
                    active ? 'border-forest-950/25 bg-forest-950/[0.05]' : 'border-forest-950/[0.06] hover:border-forest-950/[0.15]'
                  }`}
                  title={a.label}
                >
                  <span
                    className="relative flex h-8 w-8 items-center justify-center rounded-full"
                    style={{ background: `radial-gradient(circle at 30% 25%, ${a.hex}, ${a.second})` }}
                  >
                    {active && <Check className="h-3.5 w-3.5 text-[rgb(var(--accent-ink))]" strokeWidth={3} />}
                  </span>
                  <span className="text-[9px] leading-tight text-mist-300">{a.label.split(' ')[1] ?? a.label}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[12.5px] font-medium text-forest-950">Density</div>
                <div className="text-[10.5px] text-mist-500">Comfortable for demos, compact for dense dashboards.</div>
              </div>
              <Segmented
                size="sm"
                value={settings.density}
                onChange={(v) => set({ density: v })}
                options={[
                  { value: 'comfortable', label: 'Comfort' },
                  { value: 'compact', label: 'Compact' },
                ]}
              />
            </div>
            <Switch
              checked={settings.reduceMotion}
              onChange={(v) => set({ reduceMotion: v })}
              label="Reduce motion"
              description="Stills the core, waveforms and page transitions for calmer focus."
            />
          </div>
        </Card>

        {/* Voice output */}
        <Card className="p-4 sm:p-5">
          <CardHead
            icon={<Volume2 className="h-4 w-4" />}
            title="Voice output"
            hint="Pick a system voice, tune speed, and hear it immediately."
            right={
              <Button
                variant={voiceTesting ? 'danger' : 'subtle'}
                size="sm"
                onClick={runVoiceTest}
                leading={voiceTesting ? <Square className="h-3 w-3" /> : <Waves className="h-3.5 w-3.5" />}
              >
                {voiceTesting ? 'Stop' : 'Test voice'}
              </Button>
            }
          />
          <Field label="Voice" hint={voices.length ? `${voices.length} voices match ${settings.language}.` : 'Waiting for the browser to list voices.'}>
            <Select value={settings.voiceURI ?? ''} onChange={(e) => set({ voiceURI: e.target.value || null })}>
              <option value="">Automatic (best match)</option>
              {voices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} — {v.lang}
                </option>
              ))}
            </Select>
          </Field>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="text-mist-400">Speed</span>
                <span className="font-mono text-mist-300">{settings.rate.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1.4}
                step={0.05}
                value={settings.rate}
                onChange={(e) => set({ rate: Number(e.target.value) })}
                className="w-full"
              />
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="text-mist-400">Pitch</span>
                <span className="font-mono text-mist-300">{settings.pitch.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.8}
                max={1.3}
                step={0.05}
                value={settings.pitch}
                onChange={(e) => set({ pitch: Number(e.target.value) })}
                className="w-full"
              />
            </div>
          </div>
          <div className="mt-4 space-y-3">
            <Switch
              checked={settings.autoSpeak}
              onChange={(v) => set({ autoSpeak: v })}
              label="Read replies aloud"
              description="Speaks every assistant reply in Chat and Voice."
            />
            <Switch
              checked={settings.autoSendVoice}
              onChange={(v) => set({ autoSendVoice: v })}
              label="Send when I stop speaking"
              description="In the Voice assistant, finish an utterance and ECHO responds without an extra tap."
            />
            <Switch
              checked={settings.wakeWord}
              onChange={(v) => set({ wakeWord: v })}
              disabled={!supportsRecognition()}
              label={'Wake word — “Hey ECHO”'}
              description={
                supportsRecognition()
                  ? 'Keeps a microphone listener open while ECHO is in a tab and responds hands-free. Chrome may prompt for mic access and pauses listening when the tab is in the background.'
                  : 'This browser cannot run background speech recognition. Chrome or Edge on desktop is required.'
              }
            />
          </div>
        </Card>

        {/* AI model */}
        <Card className="p-4 sm:p-5">
          <CardHead
            icon={<Sparkles className="h-4 w-4" />}
            title="AI model connection"
            hint="Paste any API key (OpenAI, Anthropic, Google AI Studio, Grok, Groq, OpenRouter) — ECHO detects the provider and model automatically."
            right={
              <Badge tone={settings.mode === 'cloud' && llmReady(settings) ? 'success' : 'neutral'} dot>
                {settings.mode === 'cloud' ? (llmReady(settings) ? 'Configured' : 'Needs key') : 'Local runtime'}
              </Badge>
            }
          />
          {settings.mode !== 'cloud' ? (
            <div className="rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-3">
              <p className="text-[11.5px] leading-relaxed text-mist-400">
                Your answers are generated by the deterministic local engine — no endpoint, key or network call needed.
                Documents, data, memory, search and reminders stay fully available.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => chooseMode('cloud')}
                leading={<Cloud className="h-3.5 w-3.5" />}
              >
                Switch Runtime to Global AI
              </Button>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                <Field
                  label="API key"
                  hint="Just paste your key (sk-..., sk-ant-..., AIza..., xai-..., gsk_...). Stored only in this browser."
                >
                  <div className="relative">
                    <Input
                      type={reveal ? 'text' : 'password'}
                      value={settings.llm.apiKey}
                      onChange={(e) => handleApiKeyChange(e.target.value)}
                      placeholder="Paste OpenAI, Anthropic, Gemini, Grok, or Groq key…"
                      className="pr-10 font-mono text-[12px]"
                      autoComplete="off"
                    />
                    <button
                      onClick={() => setReveal((r) => !r)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-mist-500 hover:text-forest-950"
                      aria-label={reveal ? 'Hide API key' : 'Show API key'}
                      type="button"
                    >
                      {reveal ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </Field>

                {(() => {
                  const detected = detectProviderFromKey(settings.llm.apiKey);
                  if (settings.llm.localModel) {
                    return (
                      <div className="flex items-center justify-between rounded-lg border border-accent/25 bg-accent/[0.07] px-3 py-2 text-[11px] text-forest-950">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <Laptop className="h-3.5 w-3.5 text-accent" />
                          Active local model: <span className="font-mono">{settings.llm.localModel}</span>
                        </span>
                        <Badge tone="accent">Ollama / Local</Badge>
                      </div>
                    );
                  }
                  if (detected) {
                    return (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between rounded-lg border border-emerald-400/25 bg-emerald-400/[0.08] px-3 py-2 text-[11px] text-emerald-200">
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <Check className="h-3.5 w-3.5" />
                            Auto-detected: <strong>{detected.name}</strong>
                          </span>
                          <span className="font-mono text-[10.5px] opacity-85">
                            {loadingModels ? 'Fetching models…' : settings.llm.model || 'Provider default'}
                          </span>
                        </div>
                        {providerModels.length > 0 && (
                          <Field label="Available models for this key" hint="Fetched directly from your provider — pick any model you prefer.">
                            <Select
                              value={settings.llm.model}
                              onChange={(e) => actions.setLlm({ model: e.target.value })}
                            >
                              {providerModels.map((m) => (
                                <option key={m} value={m}>
                                  {m}
                                </option>
                              ))}
                            </Select>
                          </Field>
                        )}
                      </div>
                    );
                  }
                  return null;
                })()}

                <div>
                  <button
                    type="button"
                    onClick={() => setShowAdvancedLlm((v) => !v)}
                    className="text-[11px] font-medium text-mist-400 underline-offset-2 hover:text-accent hover:underline"
                  >
                    {showAdvancedLlm ? 'Hide advanced options' : 'Advanced / ECHO server (/api) or custom model'}
                  </button>
                </div>

                {showAdvancedLlm && (
                  <div className="space-y-3 rounded-xl border border-forest-950/[0.08] bg-forest-950/[0.02] p-3">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => actions.setLlm({ baseUrl: '/api', apiKey: '', localModel: '' })}
                        className="chip hover:border-accent/30 hover:text-forest-950"
                      >
                        Use ECHO server (/api)
                      </button>
                    </div>
                    <Field label="Base URL (optional override)">
                      <Input
                        value={settings.llm.baseUrl}
                        onChange={(e) => actions.setLlm({ baseUrl: e.target.value, localModel: '' })}
                        placeholder="/api or https://api.openai.com/v1"
                        className="font-mono text-[12px]"
                      />
                    </Field>
                    <Field label="Model (optional override)">
                      <Input
                        value={settings.llm.model}
                        onChange={(e) => actions.setLlm({ model: e.target.value })}
                        placeholder="Auto-selected from key"
                        className="font-mono text-[12px]"
                      />
                    </Field>
                    {isProxyEndpoint(settings) && (
                      <Field label="Server access token">
                        <Input
                          type="password"
                          value={settings.llm.accessToken ?? ''}
                          onChange={(e) => actions.setLlm({ accessToken: e.target.value })}
                          placeholder="Optional server token"
                          className="font-mono text-[12px]"
                          autoComplete="off"
                        />
                      </Field>
                    )}
                  </div>
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => void runLlmTest()} loading={llm.state === 'testing'} leading={<Zap className="h-3.5 w-3.5" />}>
                  Test connection
                </Button>
                <span className="text-[10.5px] text-mist-500">
                  {llm.state === 'ok' ? 'Model replied successfully.' : 'Replies are labelled “AI model” when using Global.'}
                </span>
              </div>
              <div className="mt-2 space-y-2">
                {llm.state === 'ok' && (
                  <div className="flex items-start gap-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.06] px-2.5 py-2 text-[11px] text-emerald-200">
                    <Check className="mt-0.5 h-3 w-3 shrink-0" /> {llm.message}
                  </div>
                )}
                {llm.state === 'error' && <InlineError message={llm.message} />}
              </div>
            </>
          )}
        </Card>

        {/* Local Laptop Models (Ollama / LM Studio) */}
        <Card className="p-4 sm:p-5">
          <CardHead
            icon={<HardDrive className="h-4 w-4" />}
            title="Local models on your laptop"
            hint="Scan your device for installed local models (e.g. Ollama Qwen, Llama, Mistral, or LM Studio) and run ECHO completely offline with full AI intelligence."
            right={
              <Button
                variant="outline"
                size="sm"
                onClick={() => void runLocalScan()}
                loading={scanningLocal}
                leading={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Scan laptop
              </Button>
            }
          />

          {localModels === null ? (
            <div className="rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-3.5 text-[11.5px] leading-relaxed text-mist-400">
              <p className="font-medium text-forest-950">Can I use your local model?</p>
              <p className="mt-1">
                Click <strong>Scan laptop</strong> to check Ollama (<code>localhost:11434</code>) and LM Studio (<code>localhost:1234</code>) for models installed on this device.
              </p>
            </div>
          ) : localModels.length === 0 ? (
            <div className="rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-3.5 text-[11.5px] leading-relaxed text-mist-400">
              No running local models were detected on this laptop. Make sure Ollama or LM Studio is running, then click <strong>Scan laptop</strong> again.
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="text-[11.5px] text-mist-400">
                <strong className="text-forest-950">These are the local models you installed.</strong> Which model do you prefer to use?
              </div>
              <div className="overflow-hidden rounded-xl border border-forest-950/[0.08]">
                <table className="w-full text-left text-[11.5px]">
                  <thead className="border-b border-forest-950/[0.08] bg-forest-950/[0.03] text-[10px] uppercase tracking-wider text-mist-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">Model</th>
                      <th className="px-3 py-2 font-medium">Runtime</th>
                      <th className="px-3 py-2 font-medium">Size</th>
                      <th className="px-3 py-2 text-right font-medium">Select</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-forest-950/[0.06]">
                    {localModels.map((m) => {
                      const active = settings.mode === 'cloud' && settings.llm.localModel === m.name;
                      return (
                        <tr key={`${m.runtime}:${m.id}`} className={active ? 'bg-accent/[0.07]' : 'hover:bg-forest-950/[0.02]'}>
                          <td className="px-3 py-2 font-mono font-medium text-forest-950">{m.name}</td>
                          <td className="px-3 py-2 text-mist-400">{m.runtime}</td>
                          <td className="px-3 py-2 font-mono text-mist-500">{m.size ?? m.parameterSize ?? '—'}</td>
                          <td className="px-3 py-2 text-right">
                            <Button
                              variant={active ? 'primary' : 'outline'}
                              size="sm"
                              onClick={() => selectLocalModel(m)}
                            >
                              {active ? 'Active' : 'Use model'}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Card>

        {/* Search */}
        <Card className="p-4 sm:p-5">
          <CardHead
            icon={<Globe className="h-4 w-4" />}
            title="Web search"
            hint="Choose from multiple live web portals, research indexes, or a custom endpoint."
            right={
              <Badge tone={settings.search.provider === 'custom' ? 'violet' : 'accent'}>
                {settings.search.provider === 'custom'
                  ? 'Custom API'
                  : settings.search.provider === 'multi'
                    ? 'Multi-portal'
                    : settings.search.provider === 'web'
                      ? 'Web index'
                      : settings.search.provider === 'research'
                        ? 'Research index'
                        : 'Wikipedia index'}
              </Badge>
            }
          />
          <Field label="Search portal" className="mb-3">
            <Select
              value={settings.search.provider}
              onChange={(e) => actions.setSearch({ provider: e.target.value as typeof settings.search.provider })}
            >
              <option value="multi">Built-in Multi-Portal Index (Web + Wiki + Tech + Research)</option>
              <option value="web">Web Search Index (DuckDuckGo + Hacker News + Wiki)</option>
              <option value="research">Research &amp; Academic Index (OpenAlex + ArXiv + Wiki)</option>
              <option value="wikipedia">Wikipedia Index</option>
              <option value="custom">Custom Endpoint Index</option>
            </Select>
          </Field>
          {settings.search.provider === 'custom' ? (
            <div className="space-y-3">
              <Field label="Endpoint" hint="POST JSON { query, limit } → { results: [{ title, url, snippet }] }">
                <Input
                  value={settings.search.endpoint}
                  onChange={(e) => actions.setSearch({ endpoint: e.target.value })}
                  placeholder="https://your-search-api.example.com/search"
                  className="font-mono text-[12px]"
                />
              </Field>
              <Field label="Bearer token" hint="Optional. Stored locally and sent only to that endpoint.">
                <Input
                  type="password"
                  value={settings.search.apiKey}
                  onChange={(e) => actions.setSearch({ apiKey: e.target.value })}
                  placeholder="Optional API key"
                  className="font-mono text-[12px]"
                  autoComplete="off"
                />
              </Field>
            </div>
          ) : (
            <p className="rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] p-3 text-[11px] leading-relaxed text-mist-400">
              Queries live public portals directly from your browser with zero keys needed. Results are always labelled as web sources and kept separate from your private files.
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void runSearchTest()} loading={searchTest.state === 'testing'} leading={<Globe className="h-3.5 w-3.5" />}>
              Test search
            </Button>
            <Button variant="ghost" size="sm" onClick={() => navigate('/search')}>
              Open Web Search
            </Button>
          </div>
          {searchTest.state === 'ok' && (
            <div className="mt-2 flex items-start gap-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.06] px-2.5 py-2 text-[11px] text-emerald-200">
              <Check className="mt-0.5 h-3 w-3 shrink-0" /> {searchTest.message}
            </div>
          )}
          {searchTest.state === 'error' && <div className="mt-2"><InlineError message={searchTest.message} /></div>}
        </Card>

        {/* Notifications */}
        <Card className="p-4 sm:p-5">
          <CardHead icon={<BellRing className="h-4 w-4" />} title="Notifications" hint="Task reminders and device messages while ECHO is open." />
          <Switch
            checked={settings.notifications}
            onChange={(v) => void toggleNotifications(v)}
            label="Desktop notifications"
            description="Asks the browser for permission once. Required for reminder pop-ups outside the tab."
          />
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] p-2.5 text-[10.5px] leading-relaxed text-mist-500">
            <Info className="mt-0.5 h-3 w-3 shrink-0 text-mist-400" />
            Browsers pause timers in background tabs, so reminders fire when you return or while ECHO stays open. A
            native companion app is required for guaranteed background alerts.
          </div>
        </Card>

        {/* Data & privacy */}
        <Card className="p-4 sm:p-5">
          <CardHead
            icon={<Database className="h-4 w-4" />}
            title="Your data"
            hint="Everything lives in this browser. You can take it with you or erase it completely."
            right={
              <ProgressRing value={Math.min(1, (states.conversations.length + states.memories.length + states.files.length + states.tasks.length) / 50)} size={44} stroke={3}>
                <span className="text-[9px]">{presence.length}</span>
              </ProgressRing>
            }
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <MiniStat label="Conversations" value={states.conversations.length} />
            <MiniStat label="Memories" value={states.memories.length} />
            <MiniStat label="Files" value={states.files.length} />
            <MiniStat label="Tasks" value={states.tasks.length} />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={exportData} leading={<Download className="h-3.5 w-3.5" />}>
              Export everything
            </Button>
            <Button variant="ghost" size="sm" onClick={() => { actions.clearActivity(); toast('Activity log cleared'); }}>
              Clear activity
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmSeed(true)} leading={<Sparkles className="h-3.5 w-3.5" />}>
              Load demo workspace
            </Button>
          </div>
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-accent/15 bg-accent/[0.04] p-2.5 text-[10.5px] leading-relaxed text-mist-400">
            <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-accent" />
            ECHO asks before using the microphone, files or notifications, never sends your content anywhere except an
            endpoint you configured, and never fabricates document content.
          </div>
        </Card>

        {/* Danger zone */}
        <Card className="border-rose-400/15 p-4 sm:p-5">
          <CardHead
            icon={<RotateCcw className="h-4 w-4" />}
            title="Reset"
            hint="Restore the welcome tour or wipe this workspace."
          />
          <div className="space-y-2">
            <button
              onClick={() => {
                set({ onboarded: false });
                window.dispatchEvent(new Event('echo-replay-welcome'));
                navigate('/home');
              }}
              className="flex w-full items-center gap-3 rounded-xl border border-forest-950/[0.07] bg-forest-950/[0.02] p-3 text-left transition-colors hover:border-accent/30"
            >
              <Sparkles className="h-4 w-4 text-accent" />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-medium text-forest-950">Replay the welcome tour</span>
                <span className="block text-[10.5px] text-mist-500">See the introduction again without losing data.</span>
              </span>
            </button>
            <button
              onClick={() => setConfirmReset(true)}
              className="flex w-full items-center gap-3 rounded-xl border border-rose-400/20 bg-rose-400/[0.04] p-3 text-left transition-colors hover:border-rose-400/40"
            >
              <Trash2 className="h-4 w-4 text-rose-300" />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-medium text-rose-200">Erase this workspace</span>
                <span className="block text-[10.5px] text-mist-500">Deletes conversations, memories, files, tasks, devices and settings.</span>
              </span>
            </button>
          </div>
        </Card>
      </div>

      {/* About */}
      <Card className="mt-4 overflow-hidden">
        <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <div className="flex items-center gap-3">
              <EchoMark size={40} glow />
              <div>
                <div className="font-display text-[18px] font-semibold tracking-tight text-forest-950">ECHO</div>
                <div className="text-[10.5px] uppercase tracking-[0.18em] text-mist-500">Your personal AI · Your voice · Your intelligence</div>
              </div>
              <Badge tone="accent" className="ml-auto">
                v1.0
              </Badge>
            </div>
            <p className="mt-4 text-[12.5px] leading-relaxed text-mist-400">
              One AI across every screen: conversation, documents with page citations, real spreadsheet analysis, live
              web sources, memory, reminders and consent-gated device control. Runs fully local by default, or global
              through the bundled Node server or your own model endpoint.
            </p>
            <div className="mt-3 inline-flex items-center gap-2 rounded-lg border border-forest-950/[0.07] bg-forest-950/[0.02] px-2.5 py-1.5 text-[10.5px] text-mist-400">
              <Server className="h-3 w-3 text-accent" /> Current runtime: <span className="text-mist-200">{runtimeLabel(settings)}</span>
            </div>
            <div className="mt-4 rounded-xl border border-accent/20 bg-accent/[0.04] p-3.5">
              <div className="mono-label text-[8.5px] text-accent/80">Created by</div>
              <div className="mt-0.5 font-display text-[16px] font-semibold text-forest-950">Naghul Pranav K R</div>
              <div className="mt-0.5 text-[10.5px] text-mist-500">Concept, interface, local engine and device framework</div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="mono-label text-[9px]">Keyboard</div>
            <div className="space-y-1.5 text-[11px] text-mist-400">
              {[
                ['Command palette', ['⌘', 'K']],
                ['Send message', ['↵']],
                ['New line in chat', ['⇧', '↵']],
              ].map(([label, keys]) => (
                <div key={label as string} className="flex items-center justify-between rounded-lg border border-forest-950/[0.05] bg-forest-950/[0.02] px-2.5 py-1.5">
                  <span>{label}</span>
                  <span className="flex items-center gap-1">
                    {(keys as string[]).map((k) => (
                      <Kbd key={k}>{k}</Kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
            <div className="mono-label pt-1 text-[9px]">Honest capabilities</div>
            <ul className="space-y-1.5 text-[10.5px] leading-relaxed text-mist-500">
              <li>• The local engine answers without an API; connect a model for open-ended reasoning.</li>
              <li>• Web results come from Wikipedia unless you configure a search API.</li>
              <li>• Device control runs between live browser sessions; native OS control needs a companion app.</li>
              <li>• Nothing destructive runs without confirmation, and no content is fabricated.</li>
            </ul>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-forest-950/[0.06] px-5 py-3 text-[10px] text-mist-600 sm:px-6">
          <span className="inline-flex items-center gap-1.5">
            <Cloud className="h-3 w-3" /> Stored on this device · no account required
          </span>
          <span className="inline-flex items-center gap-1.5">
            <KeyRound className="h-3 w-3" /> API keys stay in localStorage
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Languages className="h-3 w-3" /> English · हिन्दी · தமிழ்
          </span>
        </div>
      </Card>

      <ConfirmDialog
        open={confirmSeed}
        onClose={() => setConfirmSeed(false)}
        onConfirm={() => {
          actions.seedDemo();
          toast('Demo workspace loaded', { description: 'Example conversations, memories and tasks are ready.', tone: 'success' });
          navigate('/home');
        }}
        title="Load the demo workspace?"
        description="This replaces your conversations, memories, tasks and activity with a prepared hackathon demo. Uploaded files and devices are kept."
        confirmLabel="Load demo"
      />

      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={() => {
          actions.resetAll();
          location.assign('/home');
        }}
        title="Erase this workspace?"
        description="Every conversation, memory, file, task, device pairing and setting stored in this browser will be deleted. This cannot be undone."
        confirmLabel="Erase everything"
        destructive
      />
    </Page>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] px-3 py-2">
      <div className="text-[15px] font-semibold tabular-nums text-forest-950">{value}</div>
      <div className="text-[10px] text-mist-500">{label}</div>
    </div>
  );
}
