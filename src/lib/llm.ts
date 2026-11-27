import type { Settings } from '../types';

export type LlmMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export type DetectedProvider = {
  id: 'openai' | 'anthropic' | 'google' | 'xai' | 'groq' | 'openrouter' | 'ollama' | 'lmstudio' | 'proxy' | 'custom';
  name: string;
  baseUrl: string;
  model: string;
};

export type LocalModelInfo = {
  id: string;
  name: string;
  runtime: 'Ollama' | 'LM Studio';
  baseUrl: string;
  size?: string;
  parameterSize?: string;
};

export function detectProviderFromKey(rawKey: string): DetectedProvider | null {
  const key = rawKey.trim();
  if (!key) return null;
  if (key.startsWith('sk-ant-')) {
    return { id: 'anthropic', name: 'Anthropic Claude', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-20250514' };
  }
  if (key.startsWith('AIza')) {
    return {
      id: 'google',
      name: 'Google AI Studio (Gemini)',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
    };
  }
  if (key.startsWith('xai-')) {
    return { id: 'xai', name: 'xAI (Grok)', baseUrl: 'https://api.x.ai/v1', model: 'grok-3-mini' };
  }
  if (key.startsWith('gsk_')) {
    return { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: '' };
  }
  if (key.startsWith('sk-or-v1-')) {
    return { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: '' };
  }
  if (key.startsWith('sk-')) {
    return { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: '' };
  }
  return null;
}

const NON_CHAT_MODEL_RE = /(whisper|tts|dall-e|embedding|moderation|guard|transcribe|audio|realtime|image|sora|flux|sdxl)/i;

/**
 * Queries the provider's /models endpoint using the user's API key so we never force
 * a hardcoded model the key does not have access to.
 */
export async function fetchProviderModels(baseUrl: string, apiKey: string): Promise<string[]> {
  const key = apiKey.trim();
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base || base === '/api' || base.startsWith('/api/')) return [];
  if (base.includes('anthropic.com') || key.startsWith('sk-ant-')) {
    return ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'];
  }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(`${base}/models`, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (!res.ok) return [];
    const json = await res.json();
    const list: string[] = Array.isArray(json?.data)
      ? json.data.map((m: any) => String(m?.id ?? '')).filter(Boolean)
      : Array.isArray(json?.models)
        ? json.models.map((m: any) => String(m?.name ?? m?.id ?? '')).filter(Boolean)
        : [];
    const chatModels = list.filter((id) => !NON_CHAT_MODEL_RE.test(id));
    return chatModels.length ? chatModels : list;
  } catch {
    return [];
  }
}

export const isLocalModelUrl = (baseUrl: string) => {
  const b = baseUrl.trim().toLowerCase();
  return b.includes('127.0.0.1:11434') || b.includes('localhost:11434') || b.includes('127.0.0.1:1234') || b.includes('localhost:1234');
};

/** Only the explicit same-origin /api path goes through the ECHO server. */
export const isProxyEndpoint = (s: Settings) => {
  const base = s.llm.baseUrl.trim();
  return !base || base === '/api' || base.startsWith('/api/');
};

export const llmReady = (s: Settings) => {
  if (s.mode !== 'cloud') return false;
  if (isProxyEndpoint(s)) return true;
  if (isLocalModelUrl(s.llm.baseUrl)) return Boolean(s.llm.model.trim());
  return Boolean(s.llm.baseUrl.trim() && s.llm.apiKey.trim());
};

export const runtimeLabel = (s: Settings) => {
  if (s.mode !== 'cloud') return 'Local engine';
  if (s.llm.localModel) return `Local AI · ${s.llm.localModel}`;
  if (isProxyEndpoint(s)) return 'Global · ECHO server';
  const detected = detectProviderFromKey(s.llm.apiKey);
  if (detected) return s.llm.model ? `${detected.name} · ${s.llm.model}` : detected.name;
  try {
    return `Global · ${new URL(s.llm.baseUrl).host}`;
  } catch {
    return 'Global endpoint';
  }
};

function baseOf(base: string) {
  const trimmed = base.trim().replace(/\/+$/, '');
  return trimmed || '/api';
}

function isAnthropic(s: Settings) {
  return s.llm.baseUrl.includes('anthropic.com') || s.llm.apiKey.trim().startsWith('sk-ant-');
}

function endpoint(s: Settings) {
  if (isAnthropic(s)) {
    const trimmed = baseOf(s.llm.baseUrl);
    return /\/messages$/.test(trimmed) ? trimmed : `${trimmed}/messages`;
  }
  const trimmed = baseOf(s.llm.baseUrl);
  return /\/chat\/completions$/.test(trimmed) ? trimmed : `${trimmed}/chat/completions`;
}

function authHeaders(s: Settings): Record<string, string> {
  if (isAnthropic(s)) {
    return {
      'x-api-key': s.llm.apiKey.trim(),
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  }
  if (isLocalModelUrl(s.llm.baseUrl)) {
    return {};
  }
  const token = isProxyEndpoint(s) ? s.llm.accessToken?.trim() : s.llm.apiKey.trim();
  return token ? { Authorization: `Bearer ${token}` } : {};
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

export async function* streamCompletion(opts: {
  messages: LlmMessage[];
  settings: Settings;
  signal?: AbortSignal;
  temperature?: number;
}): AsyncGenerator<string> {
  const { settings } = opts;
  const anthropic = isAnthropic(settings);

  const body = anthropic
    ? {
        model: settings.llm.model || 'claude-sonnet-4-20250514',
        max_tokens: 2048,
        system: opts.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n') || undefined,
        messages: opts.messages.filter((m) => m.role !== 'system'),
        stream: true,
        temperature: opts.temperature ?? 0.6,
      }
    : {
        model: isProxyEndpoint(settings) ? undefined : settings.llm.model || undefined,
        messages: opts.messages,
        stream: true,
        temperature: opts.temperature ?? 0.6,
      };

  const res = await fetch(endpoint(settings), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(settings),
    },
    signal: opts.signal,
    body: JSON.stringify(body),
  });

  if (!res.ok) throw new Error(await readError(res));
  if (!res.body) throw new Error('The model endpoint returned an empty response body.');

  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const json = await res.json();
    const text = anthropic ? json?.content?.[0]?.text : json?.choices?.[0]?.message?.content;
    if (typeof text === 'string' && text) {
      yield text;
      return;
    }
    throw new Error('The model returned no content.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || !line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') return;
        try {
          const json = JSON.parse(payload);
          if (anthropic) {
            if (json?.type === 'content_block_delta' && json?.delta?.text) {
              yield json.delta.text as string;
            }
          } else {
            const delta = json?.choices?.[0]?.delta?.content ?? json?.choices?.[0]?.text ?? '';
            if (delta) yield delta as string;
          }
        } catch {
          /* partial JSON across chunks — ignore */
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function testConnection(settings: Settings): Promise<{ message: string; resolvedModel?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  const anthropic = isAnthropic(settings);

  const tryPing = async (modelToUse: string) => {
    const body = anthropic
      ? {
          model: modelToUse || 'claude-sonnet-4-20250514',
          max_tokens: 16,
          system: 'Reply with exactly: ECHO online.',
          messages: [{ role: 'user', content: 'ping' }],
          stream: false,
        }
      : {
          model: isProxyEndpoint(settings) ? undefined : modelToUse || undefined,
          messages: [
            { role: 'system', content: 'Reply with exactly: ECHO online.' },
            { role: 'user', content: 'ping' },
          ],
          max_tokens: 16,
          stream: false,
        };

    return fetch(endpoint(settings), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(settings),
      },
      signal: controller.signal,
      body: JSON.stringify(body),
    });
  };

  try {
    let activeModel = settings.llm.model?.trim() || '';
    if (!activeModel && !isProxyEndpoint(settings)) {
      const available = await fetchProviderModels(settings.llm.baseUrl, settings.llm.apiKey);
      if (available.length) activeModel = available[0];
    }

    let res = await tryPing(activeModel);
    if (!res.ok && !isProxyEndpoint(settings)) {
      const errText = await readError(res);
      if (/model|exist|access|not found/i.test(errText)) {
        const available = await fetchProviderModels(settings.llm.baseUrl, settings.llm.apiKey);
        const fallback = available.find((m) => m !== activeModel);
        if (fallback) {
          activeModel = fallback;
          res = await tryPing(activeModel);
        } else {
          throw new Error(errText);
        }
      } else {
        throw new Error(errText);
      }
    }

    if (!res.ok) throw new Error(await readError(res));
    const json = await res.json();
    const text = anthropic ? json?.content?.[0]?.text : json?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) {
      throw new Error('The endpoint responded, but the model returned no text. Check the model configuration.');
    }
    return {
      message: `${isProxyEndpoint(settings) ? 'ECHO server' : activeModel || settings.llm.localModel || 'Model'} replied · ${text.trim().slice(0, 100)}`,
      resolvedModel: activeModel && activeModel !== settings.llm.model ? activeModel : undefined,
    };
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      throw new Error('Connection timed out after 20 seconds.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function formatBytes(n?: number) {
  if (!n || !Number.isFinite(n)) return undefined;
  const gb = n / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`;
}

/**
 * Scans the user's laptop/device for locally installed AI models (Ollama on :11434, LM Studio on :1234).
 */
export async function scanLocalModels(): Promise<LocalModelInfo[]> {
  const found: LocalModelInfo[] = [];
  const seen = new Set<string>();

  const tryFetch = async (url: string, ms = 2500) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      if (!r.ok) return null;
      return await r.json();
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  };

  const [ollamaA, ollamaB, lmStudio] = await Promise.all([
    tryFetch('http://127.0.0.1:11434/api/tags'),
    tryFetch('http://localhost:11434/api/tags'),
    tryFetch('http://127.0.0.1:1234/v1/models'),
  ]);

  const ollamaData = ollamaA ?? ollamaB;
  if (Array.isArray(ollamaData?.models)) {
    for (const m of ollamaData.models) {
      const name = String(m.name ?? m.model ?? '');
      if (!name || seen.has(`ollama:${name}`)) continue;
      seen.add(`ollama:${name}`);
      found.push({
        id: name,
        name,
        runtime: 'Ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        size: formatBytes(m.size),
        parameterSize: m.details?.parameter_size,
      });
    }
  }

  if (Array.isArray(lmStudio?.data)) {
    for (const m of lmStudio.data) {
      const name = String(m.id ?? '');
      if (!name || seen.has(`lm:${name}`)) continue;
      seen.add(`lm:${name}`);
      found.push({
        id: name,
        name,
        runtime: 'LM Studio',
        baseUrl: 'http://127.0.0.1:1234/v1',
      });
    }
  }

  return found;
}
