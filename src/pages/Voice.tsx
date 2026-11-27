import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AudioLines,
  Ear,
  Keyboard,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import type { CoreState, Message } from '../types';
import { AICore, STATE_META } from '../components/AICore';
import { Badge, Button, Field, InlineError, Page, Select, Switch, toast } from '../components/ui';
import { actions, getState, useEcho } from '../lib/store';
import { runTurn } from '../lib/chat';
import { LANGUAGES, loadVoices, speak, stopSpeaking, supportsRecognition, supportsSpeech, useSpeechRecognition, voicesFor } from '../lib/speech';
import { useMicLevels, useMotionWave } from '../lib/audio';
import { relativeTime } from '../lib/utils';
import { useRuntimeSuspended } from '../components/PrivacyContext';

export default function Voice() {
  const navigate = useNavigate();
  const settings = useEcho((s) => s.settings);
  const conversations = useEcho((s) => s.conversations);
  const suspended = useRuntimeSuspended();
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;

  const [convId, setConvId] = useState<string | null>(null);
  const convRef = useRef<string | null>(null);
  const conversation = conversations.find((c) => c.id === convId) ?? null;

  const [interim, setInterim] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [state, setState] = useState<CoreState>('ready');
  const [speaking, setSpeaking] = useState(false);
  const [typed, setTyped] = useState('');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const resumeTimerRef = useRef<number | null>(null);

  const supported = supportsRecognition();
  const speechOk = supportsSpeech();
  const muted = !settings.autoSpeak;

  const setAutoSpeak = (on: boolean) => {
    actions.setSettings({ autoSpeak: on });
    if (!on) {
      stopSpeaking();
      setSpeaking(false);
      setState('ready');
    }
  };

  useEffect(() => {
    void loadVoices().then((list) => {
      if (mountedRef.current) setVoices(list);
    });
  }, []);

  const langVoices = voicesFor(settings.language);

  function resumeListening() {
    if (!mountedRef.current || suspendedRef.current || !getState().settings.autoSendVoice || !rec.supported) return;
    if (resumeTimerRef.current !== null) window.clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = window.setTimeout(() => {
      resumeTimerRef.current = null;
      if (mountedRef.current && !suspendedRef.current && getState().settings.autoSendVoice && rec.supported) rec.start();
    }, 0);
  }

  function speakReply(text: string) {
    const s = getState().settings;
    if (!mountedRef.current || suspendedRef.current || !s.autoSpeak) return;
    if (!supportsSpeech()) {
      resumeListening();
      return;
    }
    stopSpeaking();
    setSpeaking(true);
    setState('speaking');
    speak(text, {
      voiceURI: s.voiceURI,
      lang: s.language,
      rate: s.rate,
      pitch: s.pitch,
      onStart: () => {
        if (mountedRef.current && !suspendedRef.current) setState('speaking');
      },
      onEnd: () => {
        if (!mountedRef.current || suspendedRef.current) return;
        setSpeaking(false);
        setState('ready');
        resumeListening();
      },
    });
  }

  async function sendUtterance(text: string) {
    const clean = text.trim();
    if (!clean || busyRef.current || !mountedRef.current || suspended) return;
    busyRef.current = true;
    setBusy(true);
    setInterim('');
    rec.stop();
    let cid = convRef.current;
    if (!cid) {
      const c = actions.createConversation('voice');
      cid = c.id;
      convRef.current = c.id;
      setConvId(c.id);
    }
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await runTurn({
        conversationId: cid,
        text: clean,
        voice: true,
        signal: controller.signal,
        onState: setState,
        notify: (m, tone) => toast(m, { tone }),
        onNavigate: (to) => navigate(to),
        onAssistantDone: (message) => {
          if (!mountedRef.current || controller.signal.aborted || suspendedRef.current) return;
          if (getState().settings.autoSpeak) speakReply(message.content);
          else resumeListening();
        },
      });
    } finally {
      if (abortRef.current === controller) {
        busyRef.current = false;
        abortRef.current = null;
        if (mountedRef.current) {
          setBusy(false);
          if (controller.signal.aborted && !suspendedRef.current) setState('ready');
        }
      }
    }
  }

  const rec = useSpeechRecognition({
    lang: settings.language,
    onFinal: (text) => {
      if (!mountedRef.current || suspended) return;
      const clean = text.trim();
      if (!clean) return;
      setInterim('');
      if (getState().settings.autoSendVoice) void sendUtterance(clean);
      else setTyped((current) => [current.trim(), clean].filter(Boolean).join(' '));
    },
    onInterim: (text) => {
      if (mountedRef.current) setInterim(text);
    },
    onError: (message) => {
      if (mountedRef.current) toast(message, { tone: 'error' });
    },
  });

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      busyRef.current = false;
      if (resumeTimerRef.current !== null) window.clearTimeout(resumeTimerRef.current);
      rec.abort();
      stopSpeaking();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!suspended) return;
    abortRef.current?.abort();
    abortRef.current = null;
    busyRef.current = false;
    if (resumeTimerRef.current !== null) window.clearTimeout(resumeTimerRef.current);
    rec.abort();
    stopSpeaking();
    setInterim('');
    setSpeaking(false);
    setBusy(false);
    setState('ready');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suspended]);

  useEffect(() => {
    rec.setLang(settings.language);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.language]);

  const toggleMic = () => {
    if (!mountedRef.current || suspended || !supported) return;
    if (rec.listening) {
      rec.stop();
      return;
    }
    stopSpeaking();
    setSpeaking(false);
    rec.start();
  };

  const interrupt = () => {
    if (!mountedRef.current || suspended) return;
    stopSpeaking();
    setSpeaking(false);
    setState('ready');
    if (getState().settings.autoSendVoice && supported) rec.start();
  };

  const micLevels = useMicLevels(rec.listening, 48);
  const speakLevels = useMotionWave(speaking, 48, 1.15);
  const levels = rec.listening ? micLevels.levels : speaking ? speakLevels : [];

  const coreState: CoreState = rec.listening ? 'listening' : speaking ? 'speaking' : busy ? state : 'ready';
  const meta = STATE_META[coreState];

  const recent = conversations.filter((c) => c.channel === 'voice').slice(0, 5);
  const sessionMessages = conversation?.messages ?? [];
  const lastExchange = sessionMessages.slice(-4);

  return (
    <Page>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mono-label text-accent/80">VOICE ASSISTANT</div>
          <h1 className="mt-1 font-display text-[26px] font-semibold tracking-tight text-forest-950 sm:text-[30px]">Talk to ECHO</h1>
          <p className="mt-1 text-[13px] text-mist-400">Speak naturally — ECHO listens, thinks and answers out loud. Tap the core any time to interrupt.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={supported ? 'accent' : 'warn'} dot>
            {supported ? 'Speech recognition ready' : 'Recognition unavailable'}
          </Badge>
          <Button variant="outline" size="sm" onClick={() => navigate('/chat')} leading={<Keyboard className="h-3.5 w-3.5" />}>
            Switch to text
          </Button>
        </div>
      </div>

      {!supported && (
        <InlineError message="Live speech recognition is not available in this browser. Chrome or Edge on desktop/Android works best. You can still type below and ECHO will answer out loud." />
      )}
      {micLevels.error && <InlineError message={micLevels.error} />}

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.45fr_1fr]">
        <section className="glass-deep relative flex flex-col items-center overflow-hidden px-4 py-6 sm:px-8">
          <div className="pointer-events-none absolute inset-0 bg-radial-accent opacity-80" />
          <div className="relative flex w-full items-center justify-center">
            <AICore
              state={coreState}
              size={292}
              levels={levels}
              onClick={speaking ? interrupt : rec.listening ? () => rec.stop() : toggleMic}
              label={speaking ? 'Interrupt ECHO' : rec.listening ? 'Stop listening' : 'Start listening'}
              hint={meta.hint}
              showStatus={false}
            />
          </div>

          <div className="relative mt-3 flex min-h-[44px] max-w-xl items-center justify-center px-2 text-center">
            <div>
              <div className="mono-label" style={{ color: meta.color }}>
                {meta.label}
              </div>
              <div className="mt-1 text-[13.5px] leading-relaxed text-mist-200">
                {interim || (rec.listening ? settings.autoSendVoice ? 'Listening… speak naturally' : 'Listening… finish speaking, then edit or tap Send' : speaking ? 'Speaking — tap the core to interrupt' : busy ? 'Working on it…' : 'Tap the microphone and start talking')}
              </div>
            </div>
          </div>

          <div className="relative mt-4 flex items-center gap-3">
            <Button
              variant={rec.listening ? 'danger' : 'primary'}
              size="lg"
              onClick={toggleMic}
              disabled={!supported}
              leading={rec.listening ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              className="min-w-[140px]"
            >
              {rec.listening ? 'Stop listening' : 'Start listening'}
            </Button>
            <Button
              variant="outline"
              size="lg"
              onClick={() => setAutoSpeak(!settings.autoSpeak)}
              leading={muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            >
              {muted ? 'Voice muted' : 'Voice on'}
            </Button>
            {speaking && (
              <Button variant="ghost" size="lg" onClick={interrupt} leading={<Square className="h-4 w-4" />}>
                Interrupt
              </Button>
            )}
          </div>

          <div className="relative mt-4 flex w-full max-w-md items-center gap-2">
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && typed.trim() && !busyRef.current) {
                  const text = typed;
                  setTyped('');
                  void sendUtterance(text);
                }
              }}
              placeholder="Type instead if the mic isn't convenient…"
              className="field h-10 flex-1"
            />
            <Button
              variant="outline"
              size="md"
              disabled={!typed.trim() || busy}
              onClick={() => {
                if (busyRef.current) return;
                const text = typed;
                setTyped('');
                void sendUtterance(text);
              }}
              leading={<Send className="h-4 w-4" />}
            >
              Send
            </Button>
          </div>

          <div className="relative mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[10px] text-mist-600">
            <span className="flex items-center gap-1"><Ear className="h-3 w-3" /> Type: “Summarise my latest PDF”</span>
            <span className="flex items-center gap-1"><Waves className="h-3 w-3" /> Or: “Total sales by month”</span>
            <span className="flex items-center gap-1"><ShieldCheck className="h-3 w-3" /> Mic access is requested only when you tap</span>
          </div>
        </section>

        <div className="space-y-4">
          <section className="glass p-5">
            <div className="mono-label mb-3">Voice settings</div>
            <Field label="Language">
              <div className="grid grid-cols-3 gap-1.5">
                {LANGUAGES.map((l) => (
                  <button
                    key={l.code}
                    onClick={() => actions.setSettings({ language: l.code, voiceURI: null })}
                    className={`rounded-lg border px-2 py-2 text-[11.5px] font-medium transition-colors ${
                      settings.language === l.code
                        ? 'border-accent/35 bg-accent/10 text-accent'
                        : 'border-forest-950/[0.07] bg-forest-950/[0.02] text-mist-400 hover:text-forest-950'
                    }`}
                  >
                    {l.short}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Voice" className="mt-3" hint={speechOk ? `${langVoices.length} voices available for this language` : 'Speech synthesis is not available in this browser'}>
              <Select
                value={settings.voiceURI ?? ''}
                onChange={(e) => actions.setSettings({ voiceURI: e.target.value || null })}
                disabled={!langVoices.length}
              >
                <option value="">System default</option>
                {langVoices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={`Speaking rate · ${settings.rate.toFixed(2)}×`} className="mt-3">
              <input
                type="range"
                min={0.6}
                max={1.6}
                step={0.05}
                value={settings.rate}
                onChange={(e) => actions.setSettings({ rate: Number(e.target.value) })}
                className="w-full accent-[rgb(var(--accent))]"
              />
            </Field>
            <div className="mt-4 space-y-3 border-t border-forest-950/[0.06] pt-3">
              <Switch checked={settings.autoSpeak} onChange={setAutoSpeak} label="Read replies aloud" description="Uses your shared voice preference across ECHO." />
              <Switch checked={settings.autoSendVoice} onChange={(v) => actions.setSettings({ autoSendVoice: v })} label="Send when I stop speaking" description="Send each utterance automatically and keep listening for follow-ups." />
            </div>
            <div className="mt-3 rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] p-2.5 text-[10.5px] leading-relaxed text-mist-500">
              Browsers stop microphone access when ECHO is backgrounded or the tab is closed. Background voice needs a companion app with OS-level permission.
            </div>
          </section>

          {!!lastExchange.length && (
            <section className="glass p-5">
              <div className="mb-2 flex items-center justify-between">
                <div className="mono-label">This session</div>
                {conversation && (
                  <button onClick={() => navigate(`/chat?c=${conversation.id}`)} className="text-[10.5px] font-medium text-accent hover:text-forest-950">
                    Open full chat
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {lastExchange.map((m) => (
                  <TranscriptLine key={m.id} message={m} />
                ))}
              </div>
            </section>
          )}

          <section className="glass p-5">
            <div className="mono-label mb-2.5">Recent voice sessions</div>
            {recent.length ? (
              <div className="space-y-1">
                {recent.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => navigate(`/chat?c=${c.id}`)}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-forest-950/[0.04]"
                  >
                    <AudioLines className="h-3.5 w-3.5 shrink-0 text-accent/70" />
                    <span className="min-w-0 flex-1 truncate text-[11.5px] text-mist-200">{c.title}</span>
                    <span className="shrink-0 text-[10px] text-mist-600">{relativeTime(c.updatedAt)}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[11.5px] text-mist-500">Your voice conversations will be listed here.</p>
            )}
          </section>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between gap-2 text-[10px] text-mist-600">
        <span className="flex items-center gap-1.5"><MicOff className="h-3 w-3" /> ECHO never listens without an active session.</span>
        <span>Created by Naghul Pranav K R</span>
      </div>
    </Page>
  );
}

function TranscriptLine({ message }: { message: Message }) {
  const isUser = message.role === 'user';
  const text = message.content.replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim();
  return (
    <div className="flex items-start gap-2">
      <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[8.5px] font-semibold tracking-wider ${isUser ? 'bg-forest-950/[0.05] text-mist-400' : 'bg-accent/10 text-accent'}`}>
        {isUser ? 'YOU' : 'ECHO'}
      </span>
      <span className="line-clamp-2 text-[11.5px] leading-relaxed text-mist-300">{text}</span>
    </div>
  );
}
