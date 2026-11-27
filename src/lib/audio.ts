import { useEffect, useRef, useState } from 'react';

/** Real microphone spectrum meter (Web Audio). Silent 0.08 baseline when inactive. */
export function useMicLevels(active: boolean, bars = 32) {
  const [levels, setLevels] = useState<number[]>(() => Array(bars).fill(0.06));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let ctx: AudioContext | null = null;
    let stream: MediaStream | null = null;
    let raf = 0;
    let cancelled = false;

    if (!active || !navigator.mediaDevices?.getUserMedia) {
      setLevels(Array(bars).fill(0.06));
      return;
    }

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          analyser.getByteFrequencyData(data);
          const out: number[] = [];
          const step = Math.floor(data.length / bars);
          for (let i = 0; i < bars; i++) {
            let sum = 0;
            for (let j = 0; j < step; j++) sum += data[i * step + j] ?? 0;
            const v = sum / Math.max(step, 1) / 255;
            out.push(Math.min(1, Math.pow(v, 0.72) * 1.9));
          }
          setLevels(out);
          raf = requestAnimationFrame(tick);
        };
        tick();
        setError(null);
      } catch {
        setError('Microphone unavailable. Allow mic access in your browser settings.');
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => undefined);
    };
  }, [active, bars]);

  return { levels, error };
}

/** Smooth synthetic envelope for the speaking state — a visual meter, not audio data. */
export function useMotionWave(active: boolean, bars = 32, tempo = 1) {
  const [levels, setLevels] = useState<number[]>(() => Array(bars).fill(0.1));
  const phase = useRef(0);

  useEffect(() => {
    if (!active) {
      setLevels(Array(bars).fill(0.1));
      return;
    }
    let raf = 0;
    let last = performance.now();
    const tick = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      phase.current += dt * tempo;
      const p = phase.current;
      const out: number[] = [];
      for (let i = 0; i < bars; i++) {
        const x = i / bars;
        const env = 0.34 + 0.66 * Math.sin(Math.PI * x) ** 0.6;
        const speech = Math.sin(p * 9 + i * 0.62) * 0.34 + Math.sin(p * 21 + i * 1.37) * 0.22;
        out.push(Math.max(0.08, Math.min(1, (0.46 + speech) * env)));
      }
      setLevels(out);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, bars, tempo]);

  return levels;
}

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const handler = () => setReduced(mq.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return reduced;
}
