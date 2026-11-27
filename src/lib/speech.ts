import { useEffect, useRef, useState } from 'react';

type AnyRec = any;

export const supportsSpeech = () =>
  typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

export const supportsRecognition = () => {
  if (typeof window === 'undefined') return false;
  const w = window as any;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
};

function recognitionCtor(): (new () => AnyRec) | null {
  const w = window as any;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function stripForSpeech(md: string) {
  return md
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\|/g, ' ')
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, '. ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function chunkText(text: string, max = 190) {
  const sentences = text.split(/(?<=[.!?;:])\s+/);
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + ' ' + s).trim().length > max && cur) {
      out.push(cur.trim());
      cur = s;
    } else {
      cur = `${cur} ${s}`.trim();
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.flatMap((c) => (c.length > max * 2 ? c.match(new RegExp(`.{1,${max}}`, 'g')) ?? [c] : [c]));
}

let voicesCache: SpeechSynthesisVoice[] = [];

export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    if (!supportsSpeech()) return resolve([]);
    const synth = window.speechSynthesis;
    const got = synth.getVoices();
    if (got.length) {
      voicesCache = got;
      return resolve(got);
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      voicesCache = synth.getVoices();
      resolve(voicesCache);
    };
    synth.onvoiceschanged = finish;
    setTimeout(finish, 1200);
  });
}

export function voicesFor(lang: string) {
  const list = voicesCache.length ? voicesCache : supportsSpeech() ? window.speechSynthesis.getVoices() : [];
  const prefix = lang.split('-')[0];
  const exact = list.filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(lang.toLowerCase()));
  const loose = list.filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(prefix));
  return [...exact, ...loose.filter((v) => !exact.includes(v))];
}

export type SpeakOptions = {
  voiceURI?: string | null;
  lang?: string;
  rate?: number;
  pitch?: number;
  onStart?: () => void;
  onEnd?: (completed: boolean) => void;
};

export function speak(text: string, opts: SpeakOptions = {}) {
  const plain = stripForSpeech(text);
  if (!plain || !supportsSpeech()) {
    opts.onEnd?.(false);
    return { cancel: () => undefined };
  }
  const synth = window.speechSynthesis;
  synth.cancel();
  const chunks = chunkText(plain);
  const voice = opts.voiceURI ? synth.getVoices().find((v) => v.voiceURI === opts.voiceURI) : undefined;
  let cancelled = false;
  let ended = false;
  let started = false;

  const finish = (completed: boolean) => {
    if (ended) return;
    ended = true;
    opts.onEnd?.(completed);
  };

  try {
    synth.resume();
  } catch {
    /* ignore */
  }

  chunks.forEach((chunk, idx) => {
    const u = new SpeechSynthesisUtterance(chunk);
    if (voice) u.voice = voice;
    u.lang = voice?.lang || opts.lang || 'en-IN';
    u.rate = opts.rate ?? 1;
    u.pitch = opts.pitch ?? 1;
    u.volume = 1;
    u.onstart = () => {
      if (!started) {
        started = true;
        opts.onStart?.();
      }
    };
    u.onerror = () => {
      if (cancelled) finish(false);
      else if (idx === chunks.length - 1) finish(false);
    };
    if (idx === chunks.length - 1) u.onend = () => finish(true);
    synth.speak(u);
  });
  if (!chunks.length) finish(true);

  return {
    cancel: () => {
      cancelled = true;
      synth.cancel();
      finish(false);
    },
  };
}

export function stopSpeaking() {
  if (supportsSpeech()) window.speechSynthesis.cancel();
}

type RecOptions = {
  lang: string;
  onFinal: (text: string) => void;
  onInterim?: (text: string) => void;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
};

export function useSpeechRecognition(opts: RecOptions) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [supported] = useState(() => supportsRecognition());
  const recRef = useRef<AnyRec>(null);
  const wantRef = useRef(false);
  const activeRef = useRef(false);
  const endNotifiedRef = useRef(false);
  const restartTimerRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const pendingInterimRef = useRef('');
  const lastCommittedRef = useRef('');
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const clearSilence = () => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  };

  const commitText = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (clean === lastCommittedRef.current) return;
    lastCommittedRef.current = clean;
    pendingInterimRef.current = '';
    clearSilence();
    optsRef.current.onFinal(clean);
  };

  const notifyEnd = () => {
    if (endNotifiedRef.current) return;
    endNotifiedRef.current = true;
    optsRef.current.onEnd?.();
  };

  const fail = (message: string) => {
    wantRef.current = false;
    setListening(false);
    setError(message);
    optsRef.current.onError?.(message);
    notifyEnd();
  };

  const clearRestart = () => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      wantRef.current = false;
      clearRestart();
      clearSilence();
      try {
        recRef.current?.abort();
      } catch {
        /* ignore */
      }
    };
  }, []);

  const build = () => {
    const Ctor = recognitionCtor();
    if (!Ctor) return null;
    let rec: AnyRec;
    try {
      rec = new Ctor();
    } catch {
      return null;
    }
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = optsRef.current.lang;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      activeRef.current = true;
      endNotifiedRef.current = false;
      pendingInterimRef.current = '';
      lastCommittedRef.current = '';
      setListening(true);
      setError(null);
      optsRef.current.onStart?.();
    };
    rec.onresult = (event: any) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res[0]?.transcript ?? '';
        if (res.isFinal) {
          commitText(transcript);
        } else {
          interim += transcript;
        }
      }
      const cleanInterim = interim.trim();
      pendingInterimRef.current = cleanInterim;
      optsRef.current.onInterim?.(cleanInterim);

      clearSilence();
      if (cleanInterim) {
        silenceTimerRef.current = window.setTimeout(() => {
          silenceTimerRef.current = null;
          if (pendingInterimRef.current) {
            commitText(pendingInterimRef.current);
          }
        }, 650);
      }
    };
    rec.onerror = (event: any) => {
      const code = event?.error as string;
      if (code === 'no-speech' || code === 'aborted') return;
      const message =
        code === 'not-allowed' || code === 'service-not-allowed'
          ? 'Microphone permission was blocked. Allow microphone access and try again.'
          : code === 'audio-capture'
            ? 'No microphone was found on this device.'
            : code === 'network'
              ? 'Speech recognition needs an internet connection in this browser.'
              : `Speech recognition failed${code ? ` (${code})` : ''}. Please try again.`;
      fail(message);
    };
    rec.onend = () => {
      activeRef.current = false;
      setListening(false);
      clearRestart();
      clearSilence();
      if (pendingInterimRef.current) {
        commitText(pendingInterimRef.current);
      }
      if (wantRef.current) {
        restartTimerRef.current = window.setTimeout(() => {
          restartTimerRef.current = null;
          if (!wantRef.current) return;
          try {
            rec.start();
          } catch {
            fail('Speech recognition could not restart. Tap the microphone to try again.');
          }
        }, 50);
      } else {
        notifyEnd();
      }
    };
    return rec;
  };

  const start = () => {
    if (!supportsRecognition()) {
      fail('Live speech recognition is not supported in this browser. Chrome or Edge on desktop/Android works best.');
      return;
    }
    wantRef.current = true;
    if (!recRef.current) recRef.current = build();
    if (!recRef.current) {
      fail('Live speech recognition could not start in this browser. Try Chrome or Edge.');
      return;
    }
    if (activeRef.current) return;
    setError(null);
    try {
      recRef.current.start();
      setListening(true);
    } catch {
      fail('Speech recognition could not start. Check microphone permissions and try again.');
    }
  };

  const stop = () => {
    wantRef.current = false;
    clearRestart();
    try {
      recRef.current?.stop();
    } catch {
      /* ignore */
    }
    setListening(false);
  };

  const abort = () => {
    wantRef.current = false;
    clearRestart();
    try {
      recRef.current?.abort();
    } catch {
      /* ignore */
    }
    setListening(false);
  };

  const setLang = (lang: string) => {
    if (recRef.current) {
      try {
        recRef.current.lang = lang;
      } catch {
        /* ignore */
      }
    }
    if (listening) {
      try {
        recRef.current?.stop();
      } catch {
        /* ignore */
      }
    }
  };

  return { listening, error, supported, start, stop, abort, setLang, clearError: () => setError(null) };
}

export const LANGUAGES = [
  { code: 'en-IN', label: 'English (India)', short: 'EN', flag: 'EN' },
  { code: 'hi-IN', label: 'हिन्दी · Hindi', short: 'HI', flag: 'HI' },
  { code: 'ta-IN', label: 'தமிழ் · Tamil', short: 'TA', flag: 'TA' },
] as const;
