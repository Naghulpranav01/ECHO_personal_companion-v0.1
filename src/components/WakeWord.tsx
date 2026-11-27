import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { runTurn } from '../lib/chat';
import { speak, stopSpeaking, supportsRecognition } from '../lib/speech';
import { actions, getState, useEcho } from '../lib/store';
import { cn } from '../lib/utils';
import { toast } from './ui';
import { useRuntimeSuspended } from './PrivacyContext';

const WAKE = /\b(hey|hi|okay|ok)\s+(echo|eko)\b/i;
const ARM_MS = 9000;

type AnyRec = any;

/**
 * Hands-free "Hey ECHO" listener. Only runs when the user turns on the wake word,
 * never while the Voice workspace already owns the microphone, and pauses while
 * ECHO is speaking to avoid hearing itself.
 */
export function WakeWord() {
  const settings = useEcho((s) => s.settings);
  const suspended = useRuntimeSuspended();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const location = useLocation();
  const [state, setState] = useState<'off' | 'listening' | 'armed' | 'busy'>('off');

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  const recRef = useRef<AnyRec>(null);
  const wantRef = useRef(false);
  const armedUntilRef = useRef(0);
  const busyRef = useRef(false);
  const armTimerRef = useRef<number | undefined>(undefined);
  const restartTimerRef = useRef<number | undefined>(undefined);
  const requestRef = useRef<AbortController | null>(null);
  const speechRef = useRef<AbortController | null>(null);
  const listenerActiveRef = useRef(false);

  const onVoicePage = location.pathname === '/voice';
  const enabled = settings.wakeWord && supportsRecognition() && !onVoicePage && !suspended;

  useEffect(() => {
    if (!enabled) {
      listenerActiveRef.current = false;
      speechRef.current = null;
      wantRef.current = false;
      armedUntilRef.current = 0;
      window.clearTimeout(armTimerRef.current);
      window.clearTimeout(restartTimerRef.current);
      requestRef.current?.abort();
      try {
        recRef.current?.abort();
      } catch {
        /* ignore */
      }
      setState('off');
      return;
    }

    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Ctor) return;

    const rec: AnyRec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = settings.language;
    recRef.current = rec;
    listenerActiveRef.current = true;
    wantRef.current = true;

    const restart = () => {
      if (!wantRef.current) return;
      try {
        rec.start();
      } catch {
        /* already running */
      }
    };

    const arm = () => {
      armedUntilRef.current = Date.now() + ARM_MS;
      setState('armed');
      window.clearTimeout(armTimerRef.current);
      armTimerRef.current = window.setTimeout(() => {
        armedUntilRef.current = 0;
        if (!busyRef.current) setState('listening');
      }, ARM_MS);
    };

    const respondToWake = () => {
      const s = settingsRef.current;
      arm();
      speak('Yes? I am listening.', {
        voiceURI: s.voiceURI,
        lang: s.language,
        rate: s.rate,
        pitch: s.pitch,
      });
    };

    const runCommand = async (text: string) => {
      const clean = text.trim();
      if (!clean || busyRef.current || suspendedRef.current) return;
      busyRef.current = true;
      wantRef.current = false;
      armedUntilRef.current = 0;
      window.clearTimeout(armTimerRef.current);
      setState('busy');
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
      stopSpeaking();

      const controller = new AbortController();
      requestRef.current = controller;
      speechRef.current = null;
      const s = getState().settings;
      const conv = actions.createConversation('voice', 'Hey ECHO session');
      navigateRef.current(`/chat?c=${conv.id}`);

      try {
        await runTurn({
          conversationId: conv.id,
          text: clean,
          voice: true,
          signal: controller.signal,
          notify: (m, tone) => toast(m, { tone }),
          onNavigate: (to) => navigateRef.current(to),
          onAssistantDone: (message) => {
            if (controller.signal.aborted || suspendedRef.current || recRef.current !== rec) return;
            const live = settingsRef.current;
            speechRef.current = controller;
            speak(message.content, {
              voiceURI: live.voiceURI,
              lang: live.language,
              rate: live.rate,
              pitch: live.pitch,
              onEnd: () => {
                if (speechRef.current !== controller) return;
                speechRef.current = null;
                if (controller.signal.aborted || suspendedRef.current || recRef.current !== rec) return;
                busyRef.current = false;
                if (settingsRef.current.wakeWord) {
                  wantRef.current = true;
                  setState('listening');
                  restart();
                } else {
                  setState('off');
                }
              },
            });
          },
        });
      } catch (err) {
        if (!controller.signal.aborted) toast(err instanceof Error ? err.message : 'Wake-word request failed.', { tone: 'error' });
      } finally {
        const currentRequest = requestRef.current === controller;
        if (currentRequest) {
          requestRef.current = null;
          busyRef.current = false;
        }
        if (controller.signal.aborted || suspendedRef.current || !listenerActiveRef.current || recRef.current !== rec) return;
        if (!speechRef.current && !window.speechSynthesis?.speaking && settingsRef.current.wakeWord) {
          wantRef.current = true;
          setState('listening');
          restart();
        }
      }
    };

    rec.onstart = () => {
      if (!wantRef.current) return;
      if (!busyRef.current) setState(armedUntilRef.current > Date.now() ? 'armed' : 'listening');
    };

    rec.onresult = (event: any) => {
      if (!wantRef.current || suspendedRef.current || busyRef.current) return;
      if (typeof window !== 'undefined' && window.speechSynthesis?.speaking) return;

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result.isFinal) continue;
        const text = String(result[0]?.transcript ?? '').trim();
        if (!text) continue;

        if (armedUntilRef.current > Date.now()) {
          void runCommand(text);
          return;
        }

        const match = WAKE.exec(text);
        if (!match) continue;
        const trailing = text
          .slice(match.index + match[0].length)
          .replace(/^[\s,.!?-]+/, '')
          .trim();
        if (trailing.length > 2) {
          void runCommand(trailing);
        } else {
          respondToWake();
        }
        return;
      }
    };

    rec.onerror = (event: any) => {
      if (!wantRef.current || suspendedRef.current) return;
      const code = String(event?.error ?? '');
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        wantRef.current = false;
        setState('off');
        actions.setSettings({ wakeWord: false });
        toast('Wake word turned off', {
          description: 'Microphone access was blocked. Allow it in Chrome site settings, then enable the wake word again.',
          tone: 'error',
        });
      } else if (code === 'audio-capture') {
        wantRef.current = false;
        setState('off');
        actions.setSettings({ wakeWord: false });
        toast('No microphone found', { tone: 'error' });
      } else if (code === 'network') {
        wantRef.current = false;
        setState('off');
        actions.setSettings({ wakeWord: false });
        toast('Wake word turned off', {
          description: 'Chrome’s speech service needs a connection. Re-enable the wake word when you are online.',
          tone: 'error',
        });
      }
    };

    rec.onend = () => {
      if (!wantRef.current) return;
      setState(armedUntilRef.current > Date.now() ? 'armed' : 'listening');
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = undefined;
        restart();
      }, 320);
    };

    restart();

    return () => {
      listenerActiveRef.current = false;
      speechRef.current = null;
      wantRef.current = false;
      window.clearTimeout(armTimerRef.current);
      window.clearTimeout(restartTimerRef.current);
      requestRef.current?.abort();
      try {
        rec.abort();
      } catch {
        /* ignore */
      }
      if (recRef.current === rec) recRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, settings.language, onVoicePage]);

  if (!enabled) return null;

  const label =
    state === 'armed'
      ? 'Listening — go ahead'
      : state === 'busy'
        ? 'Working on it'
        : state === 'listening'
          ? 'Listening for “Hey ECHO”'
          : 'Wake word starting';

  return (
    <button
      onClick={() => navigateRef.current('/settings')}
      className="pointer-events-auto fixed bottom-20 right-4 z-40 flex items-center gap-2 rounded-full border border-accent/25 bg-ink-900/85 px-3 py-2 text-[10.5px] font-medium text-mist-200 shadow-panel backdrop-blur-xl transition-colors hover:border-accent/45 lg:bottom-5 lg:right-5"
      title="Wake word is on · open settings"
    >
      <span className="relative flex h-2 w-2">
        <span
          className={cn(
            'absolute inline-flex h-full w-full rounded-full opacity-60',
            state === 'busy' ? 'animate-ping bg-accent2' : 'animate-ping bg-accent',
          )}
        />
        <span className={cn('relative inline-flex h-2 w-2 rounded-full', state === 'busy' ? 'bg-accent2' : 'bg-accent')} />
      </span>
      {label}
    </button>
  );
}
