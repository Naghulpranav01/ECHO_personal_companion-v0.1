import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  Cpu,
  FileSearch,
  Globe,
  HardDrive,
  ListChecks,
  Mic,
  MicOff,
  Moon,
  Radio,
  Send,
  Smartphone,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { Accent, CoreState, ThemeMode } from '../types';
import { AICore, STATE_META } from '../components/AICore';
import { Markdown } from '../components/MessageBubble';
import { Badge, Button, Card, Input, Page, PageHeader, toast } from '../components/ui';
import { useMicLevels, useMotionWave } from '../lib/audio';
import { runTurn } from '../lib/chat';
import { scanLocalModels } from '../lib/llm';
import { speak, stopSpeaking, supportsRecognition, supportsSpeech, useSpeechRecognition } from '../lib/speech';
import { actions, getState, useEcho } from '../lib/store';
import { relativeTime, truncate } from '../lib/utils';

type CommandLog = {
  id: string;
  heard: string;
  category: string;
  result: string;
  at: string;
};

const QUICK_COMMANDS = [
  { label: 'Switch to dark mode', icon: Moon },
  { label: 'Open my files', icon: FileSearch },
  { label: 'Show my tasks', icon: ListChecks },
  { label: 'Search web for AI news', icon: Globe },
  { label: 'Scan local models', icon: HardDrive },
  { label: 'Open settings', icon: Cpu },
  { label: 'Open connected devices', icon: Smartphone },
  { label: 'Remember that my project review is tomorrow', icon: Sparkles },
];

const NAV_ROUTES: { patterns: RegExp[]; to: string; label: string }[] = [
  { patterns: [/\b(home|dashboard)\b/i], to: '/home', label: 'Home' },
  { patterns: [/\b(ai\s*chat|chat)\b/i], to: '/chat', label: 'AI Chat' },
  { patterns: [/\b(voice\s*assistant|voice\s*chat)\b/i], to: '/voice', label: 'Voice Assistant' },
  { patterns: [/\b(memory|memories)\b/i], to: '/memory', label: 'My Memory' },
  { patterns: [/\b(history|conversations|archive)\b/i], to: '/history', label: 'Conversation History' },
  { patterns: [/\b(my\s*files|files|library)\b/i], to: '/files', label: 'My Files' },
  { patterns: [/\b(document|documents|doc\s*intelligence)\b/i], to: '/documents', label: 'Document Intelligence' },
  { patterns: [/\b(data\s*lab|data\s*analysis|spreadsheet|csv|excel)\b/i], to: '/data', label: 'Data Analysis' },
  { patterns: [/\b(web\s*search|search\s*page)\b/i], to: '/search', label: 'Web Search' },
  { patterns: [/\b(task|tasks|reminder|reminders|to-?do)\b/i], to: '/tasks', label: 'Tasks & Reminders' },
  { patterns: [/\b(connected\s*devices|devices|pairing)\b/i], to: '/devices', label: 'Connected Devices' },
  { patterns: [/\b(device\s*control|control)\b/i], to: '/control', label: 'Device Control' },
  { patterns: [/\b(settings|preferences|config)\b/i], to: '/settings', label: 'Settings' },
];

const ACCENTS: Accent[] = ['forest', 'meadow', 'harvest', 'sage', 'clay', 'citrus'];

export default function VoiceMaster() {
  const navigate = useNavigate();
  const settings = useEcho((s) => s.settings);
  const files = useEcho((s) => s.files);

  const [state, setState] = useState<CoreState>('ready');
  const [interim, setInterim] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<CommandLog[]>([]);
  const [lastReply, setLastReply] = useState<string>('');
  const mountedRef = useRef(true);

  useEffect(() => () => {
    mountedRef.current = false;
    stopSpeaking();
  }, []);

  const say = (text: string) => {
    if (!supportsSpeech() || !getState().settings.autoSpeak && false) return;
    stopSpeaking();
    setState('speaking');
    speak(text, {
      lang: settings.language,
      rate: settings.rate,
      pitch: settings.pitch,
      voiceURI: settings.voiceURI,
      onStart: () => mountedRef.current && setState('speaking'),
      onEnd: () => mountedRef.current && setState('ready'),
    });
  };

  const pushLog = (heard: string, category: string, result: string) => {
    setLogs((prev) => [
      { id: `${Date.now()}_${Math.random()}`, heard, category, result, at: new Date().toISOString() },
      ...prev.slice(0, 14),
    ]);
  };

  const executeMasterCommand = async (raw: string) => {
    const cmd = raw.trim();
    if (!cmd || busy) return;
    setBusy(true);
    setState('thinking');
    setInterim('');

    try {
      const lower = cmd.toLowerCase();

      // 1. Theme / Appearance commands
      if (/\b(dark\s*mode|dark\s*theme|night\s*mode)\b/i.test(lower)) {
        actions.setSettings({ theme: 'dark' as ThemeMode });
        const msg = 'Switched interface to Dark mode.';
        setLastReply(msg);
        pushLog(cmd, 'Appearance', msg);
        toast(msg, { tone: 'success' });
        say(msg);
        return;
      }
      if (/\b(light\s*mode|light\s*theme|day\s*mode)\b/i.test(lower)) {
        actions.setSettings({ theme: 'light' as ThemeMode });
        const msg = 'Switched interface to Light mode.';
        setLastReply(msg);
        pushLog(cmd, 'Appearance', msg);
        toast(msg, { tone: 'success' });
        say(msg);
        return;
      }
      if (/\b(system\s*theme|system\s*mode|auto\s*theme)\b/i.test(lower)) {
        actions.setSettings({ theme: 'system' as ThemeMode });
        const msg = 'Switched appearance to follow System theme.';
        setLastReply(msg);
        pushLog(cmd, 'Appearance', msg);
        toast(msg, { tone: 'success' });
        say(msg);
        return;
      }
      const accentMatch = ACCENTS.find((a) => new RegExp(`\\b${a}\\b`, 'i').test(lower) && /\b(accent|color|colour|theme)\b/i.test(lower));
      if (accentMatch) {
        actions.setSettings({ accent: accentMatch });
        const msg = `Accent color updated to ${accentMatch}.`;
        setLastReply(msg);
        pushLog(cmd, 'Appearance', msg);
        toast(msg, { tone: 'success' });
        say(msg);
        return;
      }

      // 2. Scan local laptop models
      if (/\b(scan|find|check|detect)\b.*\b(local\s*models?|ollama|lm\s*studio|laptop\s*models?)\b/i.test(lower)) {
        setState('searching');
        const found = await scanLocalModels();
        if (found.length) {
          const names = found.map((m) => `${m.name} (${m.runtime})`).join(', ');
          const msg = `Found ${found.length} local model${found.length === 1 ? '' : 's'} on your laptop: ${names}. Opening Settings so you can select one.`;
          setLastReply(msg);
          pushLog(cmd, 'Local Models', msg);
          toast(`Found ${found.length} local models`, { description: names, tone: 'success' });
          say(msg);
          navigate('/settings');
        } else {
          const msg = 'No running local models detected on Ollama or LM Studio. Start Ollama and try again.';
          setLastReply(msg);
          pushLog(cmd, 'Local Models', msg);
          toast(msg, { tone: 'warn' });
          say(msg);
        }
        return;
      }

      // 3. Switch runtime
      if (/\b(switch|use|enable)\b.*\b(local\s*engine|offline\s*mode)\b/i.test(lower)) {
        actions.setSettings({ mode: 'local' });
        const msg = 'Switched to the offline Local engine.';
        setLastReply(msg);
        pushLog(cmd, 'Runtime', msg);
        say(msg);
        return;
      }
      if (/\b(switch|use|enable)\b.*\b(global\s*ai|cloud\s*ai)\b/i.test(lower)) {
        actions.setSettings({ mode: 'cloud' });
        const msg = 'Switched to Global AI runtime.';
        setLastReply(msg);
        pushLog(cmd, 'Runtime', msg);
        say(msg);
        return;
      }

      // 4. Web search command
      const webMatch = cmd.match(/^(?:search\s+(?:the\s+)?web\s+(?:for\s+)?|google\s+|look\s+up\s+)(.+)$/i);
      if (webMatch && webMatch[1].trim()) {
        const q = webMatch[1].trim();
        const msg = `Searching live web portals for "${q}".`;
        setLastReply(msg);
        pushLog(cmd, 'Web Search', msg);
        say(msg);
        navigate(`/search?q=${encodeURIComponent(q)}`);
        return;
      }

      // 5. Direct file open / analyze command
      const fileMatch = cmd.match(/^(?:open|show|read|analyze|analyse)\s+(?:file\s+|document\s+|spreadsheet\s+)?(.+)$/i);
      if (fileMatch) {
        const target = fileMatch[1].trim().toLowerCase();
        const foundFile = files.find((f) => f.name.toLowerCase().includes(target));
        if (foundFile) {
          const dest = foundFile.kind === 'spreadsheet' ? `/data?file=${foundFile.id}` : `/documents?file=${foundFile.id}`;
          const msg = `Opening ${foundFile.name}.`;
          setLastReply(msg);
          pushLog(cmd, 'Files', msg);
          say(msg);
          navigate(dest);
          return;
        }
      }

      // 6. Memory add command
      const memMatch = cmd.match(/^(?:remember\s+(?:that\s+)?|add\s+(?:to\s+)?memory\s*[:\-]?\s*|save\s+(?:to\s+)?memory\s*[:\-]?\s*)(.+)$/i);
      if (memMatch && memMatch[1].trim()) {
        const content = memMatch[1].trim();
        const title = truncate(content, 44).replace(/[.,;]$/, '');
        actions.addMemory({ title, content, category: 'personal', tags: ['voice-master'], pinned: false, source: 'chat' });
        const msg = `Saved to your memory: "${title}".`;
        setLastReply(msg);
        pushLog(cmd, 'My Memory', msg);
        toast('Saved to memory', { description: title, tone: 'success' });
        say(msg);
        return;
      }

      // 7. Workspace navigation commands
      if (/^(?:open|go\s+to|show|launch|navigate\s+to|switch\s+to)\s+/i.test(lower)) {
        const nav = NAV_ROUTES.find((r) => r.patterns.some((p) => p.test(lower)));
        if (nav) {
          const msg = `Opening ${nav.label}.`;
          setLastReply(msg);
          pushLog(cmd, 'Navigation', msg);
          say(msg);
          navigate(nav.to);
          return;
        }
      }

      // 8. General AI / Tasks / Document Q&A fallback via unified ECHO engine
      const conv = actions.createConversation('voice', `Voice Master · ${truncate(cmd, 28)}`);
      await runTurn({
        conversationId: conv.id,
        text: cmd,
        voice: true,
        onState: (s) => mountedRef.current && setState(s),
        notify: (m, tone) => toast(m, { tone }),
        onNavigate: (to) => navigate(to),
        onAssistantDone: (message) => {
          if (!mountedRef.current) return;
          setLastReply(message.content);
          pushLog(cmd, message.engine === 'llm' ? 'AI Model' : 'Local Engine', truncate(message.content, 120));
          say(message.content);
        },
      });
    } finally {
      if (mountedRef.current) {
        setBusy(false);
        if (state !== 'speaking') setState('ready');
      }
    }
  };

  const rec = useSpeechRecognition({
    lang: settings.language,
    onInterim: (transcript) => setInterim(transcript),
    onFinal: (transcript) => {
      setInterim(transcript);
      if (transcript.trim()) {
        rec.stop();
        void executeMasterCommand(transcript.trim());
      }
    },
    onError: (msg) => {
      toast(msg, { tone: 'warn' });
      setState('ready');
    },
  });

  const mic = useMicLevels(rec.listening);
  const waveLevels = useMotionWave(state === 'speaking' || state === 'thinking');
  const levels = rec.listening ? mic.levels : waveLevels;

  const toggleCore = () => {
    if (state === 'speaking') {
      stopSpeaking();
      setState('ready');
      return;
    }
    if (rec.listening) {
      rec.stop();
      setState('ready');
      return;
    }
    if (!supportsRecognition()) {
      toast('Voice recognition requires Chrome or Edge', { tone: 'warn' });
      return;
    }
    stopSpeaking();
    setState('listening');
    rec.start();
  };

  return (
    <Page className="max-w-[1160px]">
      <PageHeader
        eyebrow="MASTER VOICE CONTROL"
        title="One tap to command all of ECHO"
        description="Tap the core once and speak any command — open any workspace, switch dark/light mode, add memories, open files, analyze spreadsheets, search the web, or scan local laptop models."
        actions={
          <div className="flex items-center gap-2">
            <Badge tone={rec.listening ? 'success' : 'accent'} dot>
              {rec.listening ? 'Listening' : STATE_META[state].label}
            </Badge>
            <Button
              variant="outline"
              size="sm"
              onClick={() => stopSpeaking()}
              leading={<VolumeX className="h-3.5 w-3.5" />}
            >
              Mute
            </Button>
          </div>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        {/* Central One-Tap Core */}
        <Card className="glass-deep flex flex-col items-center justify-between p-6 text-center">
          <div className="flex w-full items-center justify-between text-[11px] text-mist-500">
            <span className="inline-flex items-center gap-1.5 font-mono uppercase tracking-wider text-accent">
              <Radio className="h-3.5 w-3.5" /> AI Voice Master
            </span>
            <span>{settings.language}</span>
          </div>

          <div className="my-4">
            <AICore
              state={rec.listening ? 'listening' : state}
              size={250}
              levels={levels}
              onClick={toggleCore}
              label={rec.listening ? 'Stop listening' : 'Tap to speak command'}
              hint={rec.listening ? 'Listening — speak your command now' : 'Tap the core to command ECHO'}
            />
          </div>

          {interim && (
            <div className="mb-3 w-full rounded-xl border border-accent/25 bg-accent/[0.06] px-4 py-2.5 text-[13px] text-forest-950">
              “{interim}”
            </div>
          )}

          <div className="flex w-full items-center gap-2">
            <Button
              variant={rec.listening ? 'danger' : 'primary'}
              size="md"
              onClick={toggleCore}
              leading={rec.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            >
              {rec.listening ? 'Stop' : 'Tap & Speak'}
            </Button>
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && typed.trim()) {
                  void executeMasterCommand(typed);
                  setTyped('');
                }
              }}
              placeholder="Or type any master command…"
              className="h-10 flex-1"
              disabled={busy}
            />
            <Button
              variant="outline"
              size="md"
              disabled={!typed.trim() || busy}
              onClick={() => {
                void executeMasterCommand(typed);
                setTyped('');
              }}
              leading={<Send className="h-4 w-4" />}
            >
              Run
            </Button>
          </div>

          {lastReply && (
            <div className="mt-4 w-full rounded-xl border border-forest-950/[0.08] bg-forest-950/[0.025] p-3.5 text-left">
              <div className="mb-1 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-mist-500">
                <span>ECHO Response</span>
                <button
                  type="button"
                  onClick={() => say(lastReply)}
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  <Volume2 className="h-3 w-3" /> Speak again
                </button>
              </div>
              <Markdown content={lastReply} className="text-[12.5px]" />
            </div>
          )}
        </Card>

        {/* Quick Voice Commands & Execution Log */}
        <div className="space-y-4">
          <Card className="p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[13.5px] font-semibold text-forest-950">One-tap voice commands</h2>
              <span className="text-[10.5px] text-mist-500">Tap to test or say aloud</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {QUICK_COMMANDS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    onClick={() => void executeMasterCommand(item.label)}
                    disabled={busy}
                    className="flex items-center gap-2 rounded-xl border border-forest-950/[0.08] bg-forest-950/[0.02] px-3 py-2 text-left text-[11.5px] text-mist-300 transition-colors hover:border-accent/35 hover:bg-accent/[0.06] hover:text-forest-950"
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 text-accent" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[13.5px] font-semibold text-forest-950">Command log</h2>
              <span className="text-[10.5px] text-mist-500">{logs.length} executed</span>
            </div>
            {!logs.length ? (
              <div className="rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-4 text-center text-[11.5px] text-mist-500">
                No commands run yet. Tap the core above and say any command!
              </div>
            ) : (
              <div className="max-h-[300px] space-y-2 overflow-y-auto pr-1">
                {logs.map((l) => (
                  <div key={l.id} className="rounded-xl border border-forest-950/[0.07] bg-forest-950/[0.02] p-2.5 text-[11.5px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium text-forest-950">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        “{l.heard}”
                      </span>
                      <Badge tone="accent">{l.category}</Badge>
                    </div>
                    <p className="mt-1 text-mist-400">{l.result}</p>
                    <div className="mt-1 text-[9.5px] text-mist-600">{relativeTime(l.at)}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </Page>
  );
}
