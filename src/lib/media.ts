import type { Settings } from '../types';
import { isProxyEndpoint } from './llm';

const TRANSCRIBE_LIMIT = 24 * 1024 * 1024;
const VISION_LIMIT = 9 * 1024 * 1024;
const MAX_DECODE_BYTES = 80 * 1024 * 1024;
const MAX_AUDIO_SECONDS = 25 * 60;
const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', '3gp', 'wmv', 'flv', 'ogv']);
const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif',
  tif: 'image/tiff', tiff: 'image/tiff', mp3: 'audio/mpeg', mpga: 'audio/mpeg', wav: 'audio/wav',
  m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/opus',
  flac: 'audio/flac', aiff: 'audio/aiff', aif: 'audio/aiff', amr: 'audio/amr', wma: 'audio/x-ms-wma',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
  avi: 'video/x-msvideo', mpg: 'video/mpeg', mpeg: 'video/mpeg', '3gp': 'video/3gpp', wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv', ogv: 'video/ogg',
};

/** Speech-to-text and image reading both need a global model. */
export function canUseMediaAI(settings: Settings) {
  if (settings.mode !== 'cloud') return false;
  if (isProxyEndpoint(settings)) return true;
  return Boolean(settings.llm.baseUrl.trim() && settings.llm.apiKey.trim());
}

function rootOf(baseUrl: string) {
  return (baseUrl.trim().replace(/\/+$/, '') || '/api').replace(/\/chat\/completions$/, '');
}

function authHeader(settings: Settings): Record<string, string> {
  const token = isProxyEndpoint(settings) ? settings.llm.accessToken?.trim() : settings.llm.apiKey.trim();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function mimeFor(file: File) {
  if (file.type) return file.type;
  const ext = extensionOf(file.name);
  return MIME_BY_EXT[ext] || (file.name.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream');
}

async function readError(res: Response) {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text);
      detail = json?.error?.message ?? json?.message ?? text;
    } catch {
      detail = text;
    }
  } catch {
    /* ignore */
  }
  return detail || `Request failed with status ${res.status}.`;
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit, timeout = 120_000) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeout);
  const abort = () => controller.abort();
  init.signal?.addEventListener('abort', abort, { once: true });
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
    init.signal?.removeEventListener('abort', abort);
  }
}

function base64Of(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const DIRECT_AUDIO = new Set(['mp3', 'mpeg', 'mpga', 'm4a', 'wav', 'ogg', 'oga', 'flac', 'aac', 'opus', 'aiff', 'aif']);
const DIRECT_VIDEO = new Set(['mp4', 'mov', 'webm']);

function extensionOf(name: string) {
  return name.split('.').pop()?.toLowerCase() ?? '';
}

function encodeWav(samples: Float32Array, sampleRate: number) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Converts audio the provider may not accept (or an oversized file) to 16 kHz mono WAV.
 * Videos are not decoded here — only their audio-bearing files up to the limit are sent.
 */
async function prepareAudio(file: File) {
  const isVideo = file.type.startsWith('video/') || VIDEO_EXT.has(extensionOf(file.name));
  if (file.size <= TRANSCRIBE_LIMIT && (DIRECT_AUDIO.has(extensionOf(file.name)) || DIRECT_VIDEO.has(extensionOf(file.name)))) {
    const meta = await mediaMeta(file).catch((): MediaMeta => ({}));
    if ((meta.duration ?? 0) > MAX_AUDIO_SECONDS) {
      throw new Error('Audio longer than 25 minutes is too large for one request. Split it into parts.');
    }
    return { blob: file as Blob, filename: file.name };
  }
  if (isVideo) {
    throw new Error(
      `Video transcription accepts an audio-bearing MP4/MOV/WEBM file up to 24 MB. This ${(file.size / 1024 / 1024).toFixed(1)} MB ${extensionOf(file.name).toUpperCase()} file is unsupported or too large; trim it, or export its audio track as MP3/M4A.`,
    );
  }
  if (file.size > MAX_DECODE_BYTES) {
    throw new Error('This audio is too large to decode safely in the browser. Convert or trim it below 80 MB, then upload again.');
  }
  const meta = await mediaMeta(file).catch((): MediaMeta => ({}));
  if ((meta.duration ?? 0) > MAX_AUDIO_SECONDS) {
    throw new Error('Audio longer than 25 minutes is too large for one request. Split it into parts.');
  }

  let ctx: AudioContext | undefined;
  try {
    ctx = new AudioContext();
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    if (decoded.duration > MAX_AUDIO_SECONDS) {
      throw new Error('Audio longer than 25 minutes is too large for one request. Split it into parts.');
    }
    if (decoded.length * decoded.numberOfChannels > 60_000_000) {
      throw new Error('This audio has too many samples to convert safely. Trim it or export a lower-bitrate MP3/M4A.');
    }
    const rate = 16000;
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    const blob = encodeWav(rendered.getChannelData(0), rate);
    if (blob.size > TRANSCRIBE_LIMIT) {
      throw new Error('This audio is still too large after compression. Split it into parts under 24 MB.');
    }
    return { blob, filename: `${file.name.replace(/\.[^.]+$/, '')}.wav` };
  } catch (err) {
    if (err instanceof Error && err.message) throw err;
    throw new Error('This audio format could not be decoded in the browser. Convert it to MP3, M4A or WAV.');
  } finally {
    await ctx?.close().catch(() => undefined);
  }
}

export async function transcribeMedia(file: File, settings: Settings, signal?: AbortSignal) {
  const { blob, filename } = await prepareAudio(file);
  const mime = blob.type || 'audio/mpeg';

  if (isProxyEndpoint(settings)) {
    const res = await fetchWithTimeout(`${rootOf(settings.llm.baseUrl)}/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(settings) },
      body: JSON.stringify({ name: filename, mime, data: base64Of(await blob.arrayBuffer()) }),
      signal,
    });
    if (!res.ok) throw new Error(await readError(res));
    const json = await res.json();
    return { text: String(json?.text ?? '').trim(), model: String(json?.model ?? 'whisper-1') };
  }

  const form = new FormData();
  form.append('file', new File([blob], filename, { type: mime }));
  form.append('model', 'whisper-1');
  const res = await fetchWithTimeout(`${rootOf(settings.llm.baseUrl)}/audio/transcriptions`, {
    method: 'POST',
    headers: authHeader(settings),
    body: form,
    signal,
  });
  if (!res.ok) throw new Error(await readError(res));
  const json = await res.json();
  return { text: String(json?.text ?? '').trim(), model: 'whisper-1' };
}

const IMAGE_PROMPT =
  'You are ECHO, a document reader. Extract every piece of legible text in this image verbatim, in natural reading order. Preserve line breaks and tables as plain text. Then, after a blank line, add a short factual description of the visual content. Never invent text. If the image contains no text, say "No readable text found" and describe the image.';

export async function extractImageText(file: File, settings: Settings, signal?: AbortSignal) {
  if (file.size > VISION_LIMIT) {
    throw new Error(`Images up to 9 MB can be read by the vision model; this one is ${(file.size / 1024 / 1024).toFixed(1)} MB.`);
  }
  const mime = mimeFor(file);
  const data = base64Of(await file.arrayBuffer());

  if (isProxyEndpoint(settings)) {
    const res = await fetchWithTimeout(`${rootOf(settings.llm.baseUrl)}/vision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(settings) },
      body: JSON.stringify({ name: file.name, mime, data, prompt: IMAGE_PROMPT }),
      signal,
    });
    if (!res.ok) throw new Error(await readError(res));
    const json = await res.json();
    return { text: String(json?.text ?? '').trim() };
  }

  const res = await fetchWithTimeout(`${rootOf(settings.llm.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(settings) },
    body: JSON.stringify({
      model: settings.llm.model || 'gpt-4o-mini',
      stream: false,
      max_tokens: 1600,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: IMAGE_PROMPT },
            { type: 'image_url', image_url: { url: `data:${mime};base64,${data}` } },
          ],
        },
      ],
    }),
    signal,
  });
  if (!res.ok) throw new Error(await readError(res));
  const json = await res.json();
  return { text: String(json?.choices?.[0]?.message?.content ?? '').trim() };
}

export type MediaMeta = { duration?: number; thumb?: string; width?: number; height?: number };

/** Reads duration (audio/video) and grabs a video poster frame locally. */
export async function mediaMeta(file: File): Promise<MediaMeta> {
  const isVideo = file.type.startsWith('video/') || VIDEO_EXT.has(extensionOf(file.name));
  const el = document.createElement(isVideo ? 'video' : 'audio');
  el.preload = 'metadata';
  el.muted = true;
  (el as HTMLVideoElement).playsInline = true;
  const url = URL.createObjectURL(file);
  const clean = () => {
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Metadata timed out.')), 10000);
      el.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      el.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('This media file could not be decoded by the browser.'));
      };
      el.src = url;
    });

    const meta: MediaMeta = {
      duration: Number.isFinite(el.duration) ? Math.round(el.duration) : undefined,
    };

    if (isVideo) {
      const video = el as HTMLVideoElement;
      meta.width = video.videoWidth;
      meta.height = video.videoHeight;
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error('Seek timed out.')), 8000);
          video.onseeked = () => {
            window.clearTimeout(timer);
            resolve();
          };
          video.currentTime = Math.min(1, Math.max(0.05, (video.duration || 2) * 0.1));
        });
        const scale = Math.min(1, 480 / Math.max(video.videoWidth || 1, video.videoHeight || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          meta.thumb = canvas.toDataURL('image/jpeg', 0.7);
        }
      } catch {
        /* a poster frame is nice-to-have, not required */
      }
    }
    return meta;
  } finally {
    clean();
  }
}

export function formatDuration(seconds?: number) {
  if (!seconds || !Number.isFinite(seconds)) return '';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}
