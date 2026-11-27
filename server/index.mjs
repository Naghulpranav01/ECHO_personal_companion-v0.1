/**
 * ECHO Global server.
 * Serves the built app and proxies AI + search requests so provider keys never reach the browser.
 *
 *   OPENAI_API_KEY=sk-... node server/index.mjs
 *
 * Optional env:
 *   HOST=127.0.0.1  PORT=8787  ECHO_ACCESS_TOKEN=...
 *   OPENAI_BASE_URL=https://api.openai.com/v1  ECHO_MODEL=gpt-4o-mini
 *   ECHO_TRANSCRIBE_MODEL=whisper-1  ECHO_VISION_MODEL=gpt-4o-mini
 *   ALLOWED_ORIGIN=http://localhost:5183,http://127.0.0.1:5183
 *   TAVILY_API_KEY=tvly-...   (enables the richer search proxy)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const PORT = Number(process.env.PORT?.trim() || '8787');
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  throw new Error('PORT must be an integer between 0 and 65535.');
}

const HOST = (process.env.HOST?.trim() || '127.0.0.1').replace(/^\[|\]$/g, '');
const ACCESS_TOKEN = (process.env.ECHO_ACCESS_TOKEN || '').trim();
const ALLOW_UNAUTHENTICATED_REMOTE = process.env.ECHO_ALLOW_UNAUTHENTICATED_REMOTE === '1';

function isLoopbackHost(host) {
  const value = host.toLowerCase();
  if (value === 'localhost' || value === 'localhost.' || value === '::1') return true;
  if (value.startsWith('::ffff:')) return isLoopbackHost(value.slice(7));
  if (net.isIP(value) !== 4) return false;
  const parts = value.split('.').map(Number);
  return parts[0] === 127 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255);
}

if (!isLoopbackHost(HOST)) {
  if (!ACCESS_TOKEN && !ALLOW_UNAUTHENTICATED_REMOTE) {
    console.error(
      `Refusing to listen on non-loopback HOST=${HOST} without ECHO_ACCESS_TOKEN. ` +
        'Set ECHO_ACCESS_TOKEN, or explicitly set ECHO_ALLOW_UNAUTHENTICATED_REMOTE=1 to accept the risk.',
    );
    process.exit(1);
  }
  if (ALLOW_UNAUTHENTICATED_REMOTE) {
    console.warn('\n*** SECURITY WARNING: UNAUTHENTICATED REMOTE BINDING ENABLED ***');
    console.warn(`HOST=${HOST} is non-loopback and ECHO_ALLOW_UNAUTHENTICATED_REMOTE=1 is set.`);
    console.warn(
      ACCESS_TOKEN
        ? 'ECHO_ACCESS_TOKEN is configured, but the remote-binding escape hatch is explicitly enabled.'
        : 'Every /api route except /api/health is accessible without authentication. Do not expose this server to untrusted networks.',
    );
    console.warn('*** END SECURITY WARNING ***\n');
  } else {
    console.warn(`[SECURITY] Listening on non-loopback HOST=${HOST}; ECHO_ACCESS_TOKEN authentication is enabled.`);
  }
}

const PROVIDER = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
const providerUrl = new URL(PROVIDER);
if (providerUrl.protocol !== 'http:' && providerUrl.protocol !== 'https:') {
  throw new Error('OPENAI_BASE_URL must use http or https.');
}
const MODEL = process.env.ECHO_MODEL || 'gpt-4o-mini';
const TRANSCRIBE_MODEL = process.env.ECHO_TRANSCRIBE_MODEL || 'whisper-1';
const VISION_MODEL = process.env.ECHO_VISION_MODEL || MODEL;
const SERVER_KEY = (process.env.OPENAI_API_KEY || '').trim();
const TAVILY = (process.env.TAVILY_API_KEY || '').trim();

function defaultAllowedOrigins(port) {
  return new Set([
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    'http://localhost:5183',
    'http://127.0.0.1:5183',
  ]);
}

function parseAllowedOrigins(raw, port) {
  if (!raw?.trim()) return defaultAllowedOrigins(port);
  const origins = new Set();
  for (const entry of raw.split(',')) {
    const value = entry.trim();
    if (!value) continue;
    if (value === '*') throw new Error('ALLOWED_ORIGIN must be an explicit origin allowlist, not "*".');
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error(`Invalid ALLOWED_ORIGIN entry: ${value}`);
    }
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash
    ) {
      throw new Error(`ALLOWED_ORIGIN entries must be bare http(s) origins: ${value}`);
    }
    origins.add(parsed.origin);
  }
  return origins;
}

let ALLOWED_ORIGINS = parseAllowedOrigins(process.env.ALLOWED_ORIGIN, PORT);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const MAX_CHAT_TOKENS = 2000;
const MAX_CHAT_MESSAGES = 100;
const MAX_CHAT_CONTENT_BYTES = 500_000;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_AUDIO_BASE64_LENGTH = Math.ceil(MAX_AUDIO_BYTES / 3) * 4;
const MAX_IMAGE_BYTES = 9 * 1024 * 1024;
const MAX_IMAGE_BASE64_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const CHAT_ROLES = new Set(['system', 'developer', 'user', 'assistant', 'tool', 'function']);
const CORS_METHODS = 'GET, POST, OPTIONS';
const CORS_HEADERS = 'Content-Type, Authorization';
const ALLOWED_CORS_HEADERS = new Set(['content-type', 'authorization']);

const CHAT_TIMEOUT_MS = 120_000;
const MEDIA_TIMEOUT_MS = 180_000;
const SEARCH_TIMEOUT_MS = 15_000;

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 60;
const MAX_CONCURRENT_PER_IP = 4;
const MAX_CONCURRENT_MEDIA_PER_IP = 2;
const MAX_CONCURRENT_TOTAL = 8;
const MAX_CONCURRENT_MEDIA_TOTAL = 4;
const MAX_RATE_ENTRIES = 10_000;
const rateLimits = new Map();
let activeRequests = 0;
let activeMediaRequests = 0;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

class ProviderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (!origin) {
    res.setHeader('Access-Control-Allow-Methods', CORS_METHODS);
    res.setHeader('Access-Control-Allow-Headers', CORS_HEADERS);
    res.setHeader('Access-Control-Max-Age', '86400');
    return true;
  }
  if (typeof origin !== 'string' || !ALLOWED_ORIGINS.has(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', CORS_METHODS);
  res.setHeader('Access-Control-Allow-Headers', CORS_HEADERS);
  res.setHeader('Access-Control-Max-Age', '86400');
  return true;
}

function handleOptions(req, res) {
  const method = req.headers['access-control-request-method'];
  if (method && (typeof method !== 'string' || !['GET', 'POST', 'OPTIONS'].includes(method.toUpperCase()))) {
    return json(res, 403, { error: { message: 'CORS preflight method is not allowed.' } });
  }
  const requestedHeaders = req.headers['access-control-request-headers'];
  if (requestedHeaders) {
    if (typeof requestedHeaders !== 'string') {
      return json(res, 403, { error: { message: 'CORS preflight headers are not allowed.' } });
    }
    const headers = requestedHeaders.split(',').map((header) => header.trim().toLowerCase()).filter(Boolean);
    if (headers.some((header) => !ALLOWED_CORS_HEADERS.has(header))) {
      return json(res, 403, { error: { message: 'CORS preflight headers are not allowed.' } });
    }
  }
  res.writeHead(204, { 'Cache-Control': 'no-store', 'Content-Length': '0' });
  res.end();
}

function json(res, status, body, headers = {}) {
  if (res.headersSent || res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function bodyError(res, err) {
  const status = err instanceof HttpError ? err.status : 400;
  const message = err instanceof HttpError ? err.message : 'Could not read the request body.';
  const headers = status === 413 ? { Connection: 'close' } : {};
  if (status === 413) res.shouldKeepAlive = false;
  return json(res, status, { error: { message } }, headers);
}

function readBody(req, limit = 2_000_000) {
  return new Promise((resolve, reject) => {
    if (req.readableEnded) {
      resolve({});
      return;
    }

    const chunks = [];
    let size = 0;
    let settled = false;

    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('aborted', onAborted);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > limit) {
        req.pause();
        fail(new HttpError(413, 'Request body too large.'));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('not an object');
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'Request body must be valid JSON.'));
      }
    };
    const onError = () => fail(new HttpError(400, 'Could not read the request body.'));
    const onAborted = () => fail(new HttpError(400, 'Request was aborted.'));

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);

    const declaredLength = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > limit) {
      req.pause();
      fail(new HttpError(413, 'Request body too large.'));
      return;
    }
    req.resume();
  });
}

function bearer(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return '';
  const match = /^Bearer[ \t]+(\S+)$/i.exec(header);
  return match ? match[1] : '';
}

function authorized(req) {
  if (!ACCESS_TOKEN) return true;
  const supplied = bearer(req);
  if (!supplied) return false;
  const actual = Buffer.from(supplied);
  const expected = Buffer.from(ACCESS_TOKEN);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function pruneRateLimits(now = Date.now()) {
  for (const [ip, entry] of rateLimits) {
    if (entry.active === 0 && now - entry.lastSeen > RATE_WINDOW_MS * 2) rateLimits.delete(ip);
  }
}

function clientIp(req) {
  const address = req.socket.remoteAddress || 'unknown';
  return address.startsWith('::ffff:') ? address.slice(7) : address;
}

function admitRequest(req, scope) {
  const now = Date.now();
  pruneRateLimits(now);
  const ip = clientIp(req);
  let entry = rateLimits.get(ip);
  if (!entry) {
    if (rateLimits.size >= MAX_RATE_ENTRIES) return { retryAfter: RATE_WINDOW_MS / 1000 };
    entry = { windowStarted: now, count: 0, active: 0, mediaActive: 0, lastSeen: now };
    rateLimits.set(ip, entry);
  }
  if (now - entry.windowStarted >= RATE_WINDOW_MS) {
    entry.windowStarted = now;
    entry.count = 0;
  }
  entry.count += 1;
  entry.lastSeen = now;

  if (entry.count > RATE_LIMIT) {
    return { retryAfter: Math.max(1, Math.ceil((entry.windowStarted + RATE_WINDOW_MS - now) / 1000)) };
  }
  if (entry.active >= MAX_CONCURRENT_PER_IP) return { retryAfter: 1 };
  if (scope === 'media' && entry.mediaActive >= MAX_CONCURRENT_MEDIA_PER_IP) return { retryAfter: 1 };
  if (activeRequests >= MAX_CONCURRENT_TOTAL) return { retryAfter: 1 };
  if (scope === 'media' && activeMediaRequests >= MAX_CONCURRENT_MEDIA_TOTAL) return { retryAfter: 1 };

  entry.active += 1;
  activeRequests += 1;
  if (scope === 'media') {
    entry.mediaActive += 1;
    activeMediaRequests += 1;
  }

  return {
    release: () => {
      entry.active = Math.max(0, entry.active - 1);
      activeRequests = Math.max(0, activeRequests - 1);
      if (scope === 'media') {
        entry.mediaActive = Math.max(0, entry.mediaActive - 1);
        activeMediaRequests = Math.max(0, activeMediaRequests - 1);
      }
      entry.lastSeen = Date.now();
    },
  };
}

function rateLimited(res, retryAfter) {
  return json(
    res,
    429,
    { error: { message: `Too many requests. Try again in ${retryAfter} second${retryAfter === 1 ? '' : 's'}.` } },
    { 'Retry-After': String(retryAfter) },
  );
}

function validateChatMessages(messages) {
  if (!Array.isArray(messages) || !messages.length) {
    throw new HttpError(400, 'messages[] is required.');
  }
  if (messages.length > MAX_CHAT_MESSAGES) {
    throw new HttpError(400, `messages[] may contain at most ${MAX_CHAT_MESSAGES} messages.`);
  }

  for (const message of messages) {
    if (!message || typeof message !== 'object' || Array.isArray(message) || !CHAT_ROLES.has(message.role)) {
      throw new HttpError(400, 'Each message must have a valid role.');
    }
    if (message.name !== undefined && (typeof message.name !== 'string' || message.name.length > 64)) {
      throw new HttpError(400, 'Message names must be strings of at most 64 characters.');
    }
    if (message.tool_call_id !== undefined && typeof message.tool_call_id !== 'string') {
      throw new HttpError(400, 'Message tool_call_id must be a string.');
    }
    if (message.tool_calls !== undefined && !Array.isArray(message.tool_calls)) {
      throw new HttpError(400, 'Message tool_calls must be an array.');
    }
    if (typeof message.content === 'string') continue;
    if (message.content === null && message.role === 'assistant' && Array.isArray(message.tool_calls)) continue;
    if (!Array.isArray(message.content) || !message.content.length) {
      throw new HttpError(400, 'Message content must be a string or a non-empty content array.');
    }
    for (const part of message.content) {
      if (!part || typeof part !== 'object' || Array.isArray(part)) {
        throw new HttpError(400, 'Message content parts must be objects.');
      }
      if (part.type === 'text' && typeof part.text === 'string') continue;
      if (part.type === 'image_url' && typeof part.image_url?.url === 'string' && part.image_url.url) continue;
      throw new HttpError(400, 'Unsupported or invalid message content part.');
    }
  }

  if (Buffer.byteLength(JSON.stringify(messages), 'utf8') > MAX_CHAT_CONTENT_BYTES) {
    throw new HttpError(413, 'messages[] exceeds the total content size limit.');
  }
}

function chatMaxTokens(value) {
  if (value === undefined || value === null) return MAX_CHAT_TOKENS;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
    throw new HttpError(400, 'max_tokens must be a positive number.');
  }
  return Math.min(MAX_CHAT_TOKENS, Math.max(1, Math.floor(value)));
}

function decodeBase64(data, label) {
  if (typeof data !== 'string' || !data) throw new HttpError(400, `${label} (base64) is required.`);
  const compact = data.replace(/\s/g, '');
  if (!compact) throw new HttpError(400, `${label} payload was empty.`);
  if (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw new HttpError(400, `${label} must be valid base64.`);
  }
  const buffer = Buffer.from(compact, 'base64');
  if (!buffer.length) throw new HttpError(400, `${label} payload was empty.`);
  return buffer;
}

function normalizeAudioMime(value) {
  const mime = String(value || 'audio/mpeg').trim().toLowerCase();
  if (mime.length > 80 || !/^(?:audio|video)\/[a-z0-9][a-z0-9.+-]*$/.test(mime)) {
    throw new HttpError(400, 'mime must be a valid audio or video MIME type.');
  }
  return mime;
}

function detectImageMime(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 6 && ['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString('ascii'))) return 'image/gif';
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return '';
}

function normalizeImageMime(value, buffer) {
  const mime = String(value || 'image/jpeg').trim().toLowerCase();
  if (!IMAGE_MIMES.has(mime)) {
    throw new HttpError(400, 'mime must be image/jpeg, image/png, image/webp, or image/gif.');
  }
  const detected = detectImageMime(buffer);
  if (!detected) throw new HttpError(400, 'Image payload is not a supported JPEG, PNG, WebP, or GIF image.');
  if (detected !== mime) throw new HttpError(400, 'Image MIME type does not match the image payload.');
  return mime;
}

async function withProvider(url, options, req, res, timeoutMs, consume) {
  const controller = new AbortController();
  let timedOut = false;
  let response;
  const onAborted = () => controller.abort();
  const onClose = () => {
    if (!res.writableFinished) controller.abort();
  };

  req.once('aborted', onAborted);
  res.once('close', onClose);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  timer.unref();

  try {
    response = await fetch(url, { ...options, signal: controller.signal });
    return await consume(response);
  } catch (err) {
    if (timedOut) {
      throw new ProviderError(504, `Provider request timed out after ${Math.ceil(timeoutMs / 1000)} seconds.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    req.off('aborted', onAborted);
    res.off('close', onClose);
    if (response?.body && !response.body.locked) {
      try {
        await response.body.cancel();
      } catch {
        /* already consumed, cancelled, or aborted */
      }
    }
  }
}

function providerFailure(res, err, label) {
  if (res.destroyed || res.writableEnded || res.headersSent) return;
  if (err instanceof ProviderError) {
    return json(res, err.status, { error: { message: err.message } });
  }
  return json(res, 502, { error: { message: `${label}: ${err?.message || 'unknown error'}` } });
}

function waitForDrain(res) {
  if (res.destroyed || res.writableEnded) return Promise.resolve();
  return new Promise((resolve) => {
    const cleanup = () => {
      res.off('drain', done);
      res.off('close', done);
      res.off('error', done);
    };
    const done = () => {
      cleanup();
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
    res.once('error', done);
  });
}

async function relayProviderStream(upstream, res) {
  let reader;
  try {
    if (!upstream.body) {
      const text = await upstream.text();
      if (!res.writableEnded && !res.destroyed) res.end(text);
      return;
    }
    reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done || res.destroyed) break;
      if (!res.write(value)) await waitForDrain(res);
    }
  } catch {
    /* client disconnected, provider timed out, or upstream ended */
  } finally {
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        /* stream already closed */
      }
      reader.releaseLock();
    }
    if (!res.writableEnded && !res.destroyed) res.end();
  }
}

function missingServerKey(res, message) {
  return json(res, 503, { error: { message } });
}

async function handleChat(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    return bodyError(res, err);
  }

  let maxTokens;
  try {
    validateChatMessages(body?.messages);
    maxTokens = chatMaxTokens(body.max_tokens);
  } catch (err) {
    return bodyError(res, err);
  }

  if (!SERVER_KEY) {
    return missingServerKey(
      res,
      'The ECHO server has no model key. Set OPENAI_API_KEY on the ECHO server and restart it.',
    );
  }

  const temperature =
    typeof body.temperature === 'number' && Number.isFinite(body.temperature)
      ? Math.max(0, Math.min(2, body.temperature))
      : 0.6;

  try {
    return await withProvider(
      `${PROVIDER}/chat/completions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVER_KEY}` },
        body: JSON.stringify({
          model: MODEL,
          messages: body.messages,
          stream: body.stream !== false,
          temperature,
          max_tokens: maxTokens,
        }),
      },
      req,
      res,
      CHAT_TIMEOUT_MS,
      async (upstream) => {
        if (res.destroyed || res.writableEnded) return;
        res.writeHead(upstream.status, {
          'Content-Type': upstream.headers.get('content-type') || 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-transform',
        });
        await relayProviderStream(upstream, res);
      },
    );
  } catch (err) {
    return providerFailure(res, err, 'Could not reach the model provider');
  }
}

function stripHtml(text = '') {
  return String(text)
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function wikipedia(query, limit, req, res) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query,
  )}&srlimit=${limit}&format=json&origin=*`;
  return withProvider(
    url,
    { headers: { 'User-Agent': 'ECHO-Assistant/1.0' } },
    req,
    res,
    SEARCH_TIMEOUT_MS,
    async (upstream) => {
      const raw = await upstream.text();
      if (!upstream.ok) throw new Error(`Wikipedia responded ${upstream.status}.`);
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error('Wikipedia returned invalid JSON.');
      }
      return (data?.query?.search ?? []).map((item) => ({
        title: item.title,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`,
        snippet: stripHtml(item.snippet),
        source: 'Wikipedia',
      }));
    },
  );
}

async function tavily(query, limit, req, res) {
  return withProvider(
    'https://api.tavily.com/search',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: TAVILY, query, max_results: limit, search_depth: 'basic' }),
    },
    req,
    res,
    SEARCH_TIMEOUT_MS,
    async (upstream) => {
      const raw = await upstream.text();
      if (!upstream.ok) throw new Error(`Search provider responded ${upstream.status}.`);
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error('Search provider returned invalid JSON.');
      }
      return (data?.results ?? []).map((result) => {
        let source = 'Tavily';
        try {
          source = new URL(result.url).hostname.replace(/^www\./, '');
        } catch {
          /* keep a safe source label for malformed provider URLs */
        }
        return {
          title: result.title,
          url: result.url,
          snippet: result.content || '',
          source,
        };
      });
    },
  );
}

async function handleSearch(req, res, url) {
  let query = url.searchParams.get('q') || '';
  let limit = Number(url.searchParams.get('limit') || 6);
  if (req.method === 'POST') {
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      return bodyError(res, err);
    }
    query = body.query || query;
    limit = Number(body.limit || limit);
  }
  query = String(query).trim();
  if (!query) return json(res, 400, { error: { message: 'A search query is required.' } });
  if (query.length > 4000) return json(res, 400, { error: { message: 'Search query is too long.' } });
  const numericLimit = Number(limit);
  limit = Number.isFinite(numericLimit) ? Math.max(1, Math.min(10, Math.trunc(numericLimit) || 6)) : 6;

  try {
    const results = TAVILY ? await tavily(query, limit, req, res) : await wikipedia(query, limit, req, res);
    json(res, 200, { results, provider: TAVILY ? 'tavily' : 'wikipedia' });
  } catch (err) {
    return providerFailure(res, err, 'Search provider request failed');
  }
}

async function handleTranscribe(req, res) {
  let body;
  try {
    body = await readBody(req, 36_000_000);
  } catch (err) {
    return bodyError(res, err);
  }
  if (!SERVER_KEY) {
    return missingServerKey(
      res,
      'Speech-to-text needs a model key. Set OPENAI_API_KEY on the ECHO server and restart it.',
    );
  }

  const data = body?.data;
  if (typeof data !== 'string' || !data) {
    return json(res, 400, { error: { message: 'data (base64 audio) is required.' } });
  }
  if (data.length > MAX_AUDIO_BASE64_LENGTH) {
    return json(res, 413, { error: { message: 'Audio is over the 25 MB provider limit. Trim it or split it into parts.' } });
  }

  let buffer;
  let mime;
  try {
    buffer = decodeBase64(data, 'data');
    if (buffer.length > MAX_AUDIO_BYTES) {
      throw new HttpError(413, 'Audio is over the 25 MB provider limit. Trim it or split it into parts.');
    }
    mime = normalizeAudioMime(body.mime);
  } catch (err) {
    return bodyError(res, err);
  }

  const name = String(body?.name || 'audio.mp3')
    .replace(/[^\w.\-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 180) || 'audio.mp3';

  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mime }), name);
  form.append('model', TRANSCRIBE_MODEL);
  form.append('response_format', 'json');

  try {
    return await withProvider(
      `${PROVIDER}/audio/transcriptions`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${SERVER_KEY}` },
        body: form,
      },
      req,
      res,
      MEDIA_TIMEOUT_MS,
      async (upstream) => {
        const raw = await upstream.text();
        let payload = null;
        try {
          payload = JSON.parse(raw);
        } catch {
          payload = null;
        }
        if (!upstream.ok) {
          return json(res, upstream.status, {
            error: { message: payload?.error?.message || raw.slice(0, 400) || `Provider responded ${upstream.status}.` },
          });
        }
        return json(res, 200, { text: String(payload?.text ?? '').trim(), model: TRANSCRIBE_MODEL });
      },
    );
  } catch (err) {
    return providerFailure(res, err, 'Could not reach the speech provider');
  }
}

async function handleVision(req, res) {
  let body;
  try {
    body = await readBody(req, 16_000_000);
  } catch (err) {
    return bodyError(res, err);
  }
  if (!SERVER_KEY) {
    return missingServerKey(
      res,
      'Image reading needs a vision model key. Set OPENAI_API_KEY on the ECHO server and restart it.',
    );
  }

  const data = body?.data;
  if (typeof data !== 'string' || !data) {
    return json(res, 400, { error: { message: 'data (base64 image) is required.' } });
  }
  if (data.length > MAX_IMAGE_BASE64_LENGTH) {
    return json(res, 413, { error: { message: 'Image is too large for the vision model. Use an image under 9 MB.' } });
  }

  let buffer;
  let mime;
  try {
    buffer = decodeBase64(data, 'data');
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new HttpError(413, 'Image is too large for the vision model. Use an image under 9 MB.');
    }
    mime = normalizeImageMime(body.mime, buffer);
  } catch (err) {
    return bodyError(res, err);
  }

  const prompt =
    body?.prompt ||
    'Extract every piece of legible text in this image verbatim, in reading order. Then briefly describe the visual content. Never invent text.';
  if (typeof prompt !== 'string') return json(res, 400, { error: { message: 'prompt must be a string.' } });
  if (prompt.length > 20_000) return json(res, 413, { error: { message: 'prompt is too long.' } });

  try {
    return await withProvider(
      `${PROVIDER}/chat/completions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVER_KEY}` },
        body: JSON.stringify({
          model: VISION_MODEL,
          stream: false,
          max_tokens: 1600,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:${mime};base64,${data}` } },
              ],
            },
          ],
        }),
      },
      req,
      res,
      MEDIA_TIMEOUT_MS,
      async (upstream) => {
        const raw = await upstream.text();
        let payload = null;
        try {
          payload = JSON.parse(raw);
        } catch {
          payload = null;
        }
        if (!upstream.ok) {
          return json(res, upstream.status, {
            error: { message: payload?.error?.message || raw.slice(0, 400) || `Provider responded ${upstream.status}.` },
          });
        }
        const content = payload?.choices?.[0]?.message?.content;
        const text = Array.isArray(content)
          ? content.map((part) => (typeof part === 'string' ? part : part?.text ?? '')).join('\n')
          : String(content ?? '');
        return json(res, 200, { text: text.trim(), model: VISION_MODEL });
      },
    );
  } catch (err) {
    return providerFailure(res, err, 'Could not reach the vision provider');
  }
}

function serveStatic(req, res, pathname) {
  let safe;
  try {
    safe = decodeURIComponent(pathname).replace(/^[/\\]+/, '');
    if (safe.includes('\0')) throw new Error('null byte');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Bad request');
    return;
  }

  let file = path.resolve(DIST, safe);
  if (file !== DIST && !file.startsWith(DIST + path.sep)) {
    return json(res, 403, { error: { message: 'Forbidden' } });
  }

  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    stat = null;
  }
  if (!stat || stat.isDirectory()) {
    if (path.extname(safe)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Not found');
      return;
    }
    file = path.join(DIST, 'index.html');
    try {
      stat = fs.statSync(file);
    } catch {
      stat = null;
    }
  }
  if (!stat || !stat.isFile()) {
    res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('<h1>ECHO is not built yet</h1><p>Run <code>npm run build</code>, then start the server again.</p>');
    return;
  }

  const ext = path.extname(file).toLowerCase();
  const immutable = /[/\\]assets[/\\]/.test(file);
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'Content-Length': String(stat.size),
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(file);
  res.once('close', () => {
    if (!res.writableFinished) stream.destroy();
  });
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Not found');
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}

const rateLimitSweep = setInterval(() => pruneRateLimits(), RATE_WINDOW_MS);
rateLimitSweep.unref();

const server = http.createServer(async (req, res) => {
  setSecurityHeaders(res);

  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    return json(res, 400, { error: { message: 'Bad request URL.' } });
  }
  const pathname = url.pathname;
  const isApi = pathname === '/api' || pathname.startsWith('/api/');

  if (isApi) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    if (!applyCors(req, res)) {
      return json(res, 403, { error: { message: 'Origin is not allowed.' } });
    }
    if (req.method === 'OPTIONS') return handleOptions(req, res);

    if (pathname === '/api/health') {
      return json(res, 200, {
        ok: true,
        service: 'echo-global',
        mode: 'global',
        model: MODEL,
        transcribe: TRANSCRIBE_MODEL,
        vision: VISION_MODEL,
        keyed: Boolean(SERVER_KEY),
        search: TAVILY ? 'tavily' : 'wikipedia',
        provider: providerUrl.host,
        time: new Date().toISOString(),
      });
    }

    const scope = pathname === '/api/transcribe' || pathname === '/api/vision' ? 'media' : 'standard';
    const admission = admitRequest(req, scope);
    if (admission.retryAfter) return rateLimited(res, admission.retryAfter);

    try {
      if (!authorized(req)) {
        return json(
          res,
          401,
          { error: { message: 'Unauthorized. Provide Authorization: Bearer <ECHO_ACCESS_TOKEN>.' } },
          { 'WWW-Authenticate': 'Bearer realm="echo"' },
        );
      }

      if (pathname === '/api/chat/completions') {
        if (req.method !== 'POST') return json(res, 405, { error: { message: 'Use POST.' } }, { Allow: 'POST' });
        return await handleChat(req, res);
      }

      if (pathname === '/api/search') {
        if (req.method !== 'GET' && req.method !== 'POST') {
          return json(res, 405, { error: { message: 'Use GET or POST.' } }, { Allow: 'GET, POST' });
        }
        return await handleSearch(req, res, url);
      }

      if (pathname === '/api/transcribe') {
        if (req.method !== 'POST') return json(res, 405, { error: { message: 'Use POST.' } }, { Allow: 'POST' });
        return await handleTranscribe(req, res);
      }

      if (pathname === '/api/vision') {
        if (req.method !== 'POST') return json(res, 405, { error: { message: 'Use POST.' } }, { Allow: 'POST' });
        return await handleVision(req, res);
      }

      return json(res, 404, { error: { message: `Unknown API route ${pathname}` } });
    } catch (err) {
      if (err instanceof HttpError) return bodyError(res, err);
      console.error('API request failed:', err);
      if (res.headersSent) return res.destroy();
      return json(res, 500, { error: { message: 'Internal server error.' } });
    } finally {
      admission.release();
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', Allow: 'GET, HEAD' });
    res.end('Method not allowed');
    return;
  }

  try {
    serveStatic(req, res, pathname);
  } catch (err) {
    console.error('Static request failed:', err);
    if (res.headersSent) return res.destroy();
    return json(res, 500, { error: { message: 'Internal server error.' } });
  }
});

server.on('error', (err) => {
  console.error(`ECHO server failed: ${err.message}`);
  process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : PORT;
  if (!process.env.ALLOWED_ORIGIN?.trim()) ALLOWED_ORIGINS = defaultAllowedOrigins(actualPort);
  const displayHost = HOST.includes(':') ? `[${HOST}]` : HOST;
  console.log(`\n  ECHO global server → http://${displayHost}:${actualPort}`);
  console.log(`  model: ${MODEL} · provider: ${providerUrl.host} · key: ${SERVER_KEY ? 'configured' : 'missing'}`);
  console.log(`  access token: ${ACCESS_TOKEN ? 'configured' : 'not required'} · host: ${HOST}`);
  console.log(`  search: ${TAVILY ? 'Tavily' : 'Wikipedia (built-in)'} · transcribe: ${TRANSCRIBE_MODEL} · vision: ${VISION_MODEL}`);
  console.log(`  serving: ${DIST}\n`);
});
