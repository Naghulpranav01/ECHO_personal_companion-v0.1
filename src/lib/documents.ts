import type { EchoFile } from '../types';
import { truncate } from './utils';

const STOPWORDS = new Set(
  `a an the and or but if then than that this these those of to in on at by for with from as is are was were be been being
  it its it's do does did done have has had i you he she they we me my your our their what which who whom whose when where why how
  can could should would will shall may might must about into over under again more most some such no nor not only own same so
  too very s t just also very please tell show give find get make let me us echo`.split(/\s+/),
);

export function stem(t: string) {
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith('ies')) return `${t.slice(0, -3)}y`;
  if (t.length > 4 && t.endsWith('es')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('ed')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

export function tokenize(text: string) {
  const raw = text.toLowerCase().match(/[a-z0-9\u0900-\u097F\u0B80-\u0BFF]+/g) ?? [];
  return raw.filter((t) => t.length > 1 && !STOPWORDS.has(t)).map(stem);
}

export type Chunk = {
  id: string;
  fileId: string;
  fileName: string;
  page?: number;
  sheet?: string;
  text: string;
};

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9“‘"(])|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);
}

export function summarizeText(text: string, maxSentences = 5) {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const words = cleaned ? cleaned.split(/\s+/).length : 0;
  const sentences = splitSentences(text);
  if (!sentences.length) return { summary: '', keyPoints: [] as string[], words };

  const freq = new Map<string, number>();
  for (const t of tokenize(cleaned)) freq.set(t, (freq.get(t) ?? 0) + 1);
  const maxFreq = Math.max(1, ...freq.values());

  const scored = sentences.map((s, i) => {
    const toks = tokenize(s);
    if (!toks.length) return { s, score: 0, i };
    let score = 0;
    for (const t of toks) score += (freq.get(t) ?? 0) / maxFreq;
    score /= Math.sqrt(toks.length);
    score += Math.max(0, 0.28 - i * 0.015);
    if (/\d/.test(s)) score += 0.08;
    if (s.length > 220) score -= 0.15;
    return { s, score, i };
  });

  const top = [...scored].sort((a, b) => b.score - a.score).slice(0, maxSentences);
  const summary = top
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const keyPoints = top
    .slice(0, 4)
    .sort((a, b) => b.score - a.score)
    .map((x) => truncate(x.s.replace(/\s+/g, ' ').trim(), 190));

  return { summary: truncate(summary, 720), keyPoints, words };
}

export function keywords(text: string, n = 10) {
  const freq = new Map<string, number>();
  for (const t of tokenize(text)) freq.set(t, (freq.get(t) ?? 0) + 1);
  return [...freq.entries()]
    .filter(([t]) => t.length > 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([t]) => t);
}

function chunkText(text: string, maxLen = 1100, overlap = 140) {
  const out: string[] = [];
  const clean = text.replace(/\r/g, '').trim();
  if (!clean) return out;
  if (clean.length <= maxLen) return [clean];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxLen);
    if (end < clean.length) {
      const breakAt = Math.max(clean.lastIndexOf('. ', end), clean.lastIndexOf('\n', end));
      if (breakAt > start + maxLen * 0.5) end = breakAt + 1;
    }
    out.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return out;
}

export function hasContent(file: EchoFile): boolean {
  if (file.status !== 'ready') return false;
  if (file.kind === 'spreadsheet') return Boolean(file.sheets?.some((sheet) => sheet.rows.length > 0));
  return Boolean(file.text?.trim() || file.pages?.some((page) => page.text.trim()));
}

export function chunksOf(file: EchoFile): Chunk[] {
  if (!hasContent(file)) return [];
  if (file.kind !== 'spreadsheet' && file.pages?.length) {
    return file.pages.flatMap((p) =>
      chunkText(p.text).map((text, i) => ({
        id: `${file.id}_p${p.page}_${i}`,
        fileId: file.id,
        fileName: file.name,
        page: p.page,
        text,
      })),
    );
  }
  if (file.kind === 'spreadsheet' && file.sheets?.length) {
    return file.sheets.map((s, i) => ({
      id: `${file.id}_s${i}`,
      fileId: file.id,
      fileName: file.name,
      sheet: s.name,
      text: [
        `Spreadsheet ${file.name}, sheet "${s.name}".`,
        `Columns: ${s.headers.join(', ')}.`,
        `Rows: ${s.rows.length}.`,
        ...s.rows.slice(0, 12).map((r) => s.headers.map((h, c) => `${h}: ${r[c] ?? ''}`).join(', ')),
      ].join('\n'),
    }));
  }
  if (file.text) {
    return chunkText(file.text).map((text, i) => ({
      id: `${file.id}_t${i}`,
      fileId: file.id,
      fileName: file.name,
      text,
    }));
  }
  return [];
}

export type ScoredChunk = Chunk & { score: number };

export function retrieve(query: string, files: EchoFile[], topK = 5): ScoredChunk[] {
  const all = files.filter(hasContent).flatMap(chunksOf);
  if (!all.length) return [];
  const qTokens = [...new Set(tokenize(query))];
  if (!qTokens.length) return [];

  const tokenized = all.map((c) => tokenize(c.text));
  const df = new Map<string, number>();
  tokenized.forEach((toks) => {
    new Set(toks).forEach((t) => df.set(t, (df.get(t) ?? 0) + 1));
  });
  const N = all.length;
  const avgLen = tokenized.reduce((a, t) => a + t.length, 0) / Math.max(N, 1);

  const scored = all.map((chunk, i) => {
    const toks = tokenized[i];
    const tf = new Map<string, number>();
    toks.forEach((t) => tf.set(t, (tf.get(t) ?? 0) + 1));
    let score = 0;
    for (const q of qTokens) {
      const f = tf.get(q);
      if (!f) continue;
      const idf = Math.log(1 + N / (1 + (df.get(q) ?? 0)));
      const denom = f + 1.2 * (0.25 + (0.75 * toks.length) / Math.max(avgLen, 1));
      score += idf * ((f * 2.2) / denom);
    }
    return { ...chunk, score };
  });

  return scored
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

export function docMentioned(query: string, files: EchoFile[]): EchoFile | undefined {
  const q = query.toLowerCase();
  return files.find((f) => {
    const base = f.name.toLowerCase();
    if (q.includes(base)) return true;
    const stemName = base.replace(/\.[a-z0-9]+$/, '');
    if (stemName.length > 3 && q.includes(stemName)) return true;
    return false;
  });
}

/** Extract the sentences that best answer the query from retrieved chunks. */
export function extractAnswer(query: string, chunks: ScoredChunk[], maxSentences = 4) {
  const terms = [...new Set(tokenize(query))];
  const wantsNumbers = /how (many|much)|total|percentage|when|date|amount|cost|price|revenue/i.test(query);
  const scored: { text: string; chunk: ScoredChunk; score: number }[] = [];

  for (const chunk of chunks) {
    for (const sentence of splitSentences(chunk.text)) {
      if (sentence.length < 20) continue;
      const toks = tokenize(sentence);
      if (!toks.length) continue;
      let hits = 0;
      for (const t of terms) if (toks.includes(t)) hits++;
      if (!hits) continue;
      let score = hits / Math.sqrt(toks.length) + chunk.score * 0.12;
      if (wantsNumbers && /\d/.test(sentence)) score += 0.32;
      scored.push({ text: sentence, chunk, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const picked: typeof scored = [];
  for (const s of scored) {
    const key = s.text.slice(0, 70).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(s);
    if (picked.length >= maxSentences) break;
  }
  return picked;
}

export function confidenceOf(chunks: ScoredChunk[]) {
  const top = chunks[0]?.score ?? 0;
  return Math.max(0, Math.min(1, top / (top + 5)));
}
