import type {
  ChartSpec,
  Citation,
  Conversation,
  CoreState,
  Device,
  EchoAction,
  EchoFile,
  MemoryItem,
  Message,
  Settings,
  TaskItem,
} from '../types';
import { analyzeTable, answerDataQuery, fmtNumber, autoChart } from './analysis';
import {
  chunksOf,
  confidenceOf,
  docMentioned,
  extractAnswer,
  hasContent,
  keywords,
  retrieve,
  splitSentences,
  type ScoredChunk,
  tokenize,
} from './documents';
import { llmReady, streamCompletion, type LlmMessage } from './llm';
import { buildSearchMarkdown, webSearch, type SearchResult } from './search';
import { sleep, truncate } from './utils';

export type EchoRequest = {
  input: string;
  attachments: EchoFile[];
  spreadsheetId?: string;
  sheet?: string;
  settings: Settings;
  files: EchoFile[];
  memories: MemoryItem[];
  tasks: TaskItem[];
  devices: Device[];
  conversations: Conversation[];
  conversationId?: string;
  lastFileId?: string;
  lastSpreadsheetId?: string;
  history: Message[];
  signal?: AbortSignal;
};

export type EchoEvent =
  | { type: 'state'; state: CoreState }
  | { type: 'delta'; text: string }
  | { type: 'citations'; citations: Citation[] }
  | { type: 'followUps'; items: string[] }
  | { type: 'actions'; actions: EchoAction[] }
  | { type: 'chart'; chart: ChartSpec }
  | { type: 'engine'; engine: 'local' | 'llm' }
  | { type: 'error'; message: string }
  | { type: 'done' };

type LocalResult = {
  markdown: string;
  citations?: Citation[];
  followUps?: string[];
  actions?: EchoAction[];
  chart?: ChartSpec;
  state?: CoreState;
  followUpDelay?: number;
};

type Plan =
  | { type: 'local'; result: LocalResult }
  | { type: 'llm'; web?: SearchResult[]; docChunks?: ScoredChunk[]; extraContext?: string };

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const monthIndex = (name: string) => MONTHS.findIndex((m) => name.toLowerCase().startsWith(m));

export function parseWhen(text: string, base = new Date()): Date | null {
  const t = ` ${text.toLowerCase()} `;

  const relative = t.match(/\bin\s+(\d+)\s*(min(?:ute)?s?|hours?|hrs?|days?|weeks?)\b/);
  if (relative) {
    const n = Number(relative[1]);
    const unit = relative[2];
    const d = new Date(base);
    if (unit.startsWith('min')) d.setMinutes(d.getMinutes() + n);
    else if (unit.startsWith('h')) d.setHours(d.getHours() + n);
    else if (unit.startsWith('d')) d.setDate(d.getDate() + n);
    else d.setDate(d.getDate() + n * 7);
    return d;
  }

  let day: Date | null = null;

  const iso = t.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) day = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));

  if (!day) {
    const dmy = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3,9})\b(?:\s*,?\s*(20\d{2}))?/);
    if (dmy && monthIndex(dmy[2]) >= 0) {
      day = new Date(Number(dmy[3] ?? base.getFullYear()), monthIndex(dmy[2]), Number(dmy[1]));
      if (!dmy[3] && day.getTime() < base.getTime() - 86400000) day.setFullYear(day.getFullYear() + 1);
    }
  }
  if (!day) {
    const mdy = t.match(/\b([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:\s*,?\s*(20\d{2}))?/);
    if (mdy && monthIndex(mdy[1]) >= 0) {
      day = new Date(Number(mdy[3] ?? base.getFullYear()), monthIndex(mdy[1]), Number(mdy[2]));
      if (!mdy[3] && day.getTime() < base.getTime() - 86400000) day.setFullYear(day.getFullYear() + 1);
    }
  }
  if (!day) {
    const numeric = t.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/);
    if (numeric) {
      const y = numeric[3] ? Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]) : base.getFullYear();
      day = new Date(y, Number(numeric[2]) - 1, Number(numeric[1]));
      if (!numeric[3] && day.getTime() < base.getTime() - 86400000) day.setFullYear(y + 1);
    }
  }

  if (!day) {
    if (/\bday after tomorrow\b/.test(t)) {
      day = new Date(base);
      day.setDate(day.getDate() + 2);
    } else if (/\btomorrow\b/.test(t)) {
      day = new Date(base);
      day.setDate(day.getDate() + 1);
    } else if (/\b(today|tonight)\b/.test(t)) {
      day = new Date(base);
    } else if (/\bnext week\b/.test(t)) {
      day = new Date(base);
      day.setDate(day.getDate() + 7);
    } else {
      const wd = t.match(/\b(next|this|coming|on)?\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
      if (wd) {
        const target = WEEKDAYS.indexOf(wd[2]);
        const d = new Date(base);
        const delta = (target - d.getDay() + 7) % 7 || 7;
        d.setDate(d.getDate() + delta);
        day = d;
      }
    }
  }

  let hour: number | null = null;
  let minute = 0;
  const timeAmPm = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/);
  if (timeAmPm) {
    hour = Number(timeAmPm[1]) % 12;
    minute = Number(timeAmPm[2] ?? 0);
    if (timeAmPm[3].startsWith('p')) hour += 12;
  } else {
    const atTime = t.match(/\b(?:at|by|around)\s+(\d{1,2})(?::(\d{2}))?\b/);
    if (atTime) {
      hour = Number(atTime[1]);
      minute = Number(atTime[2] ?? 0);
      if (hour >= 1 && hour <= 7) hour += 12;
    } else {
      const colon = t.match(/\b(\d{1,2}):(\d{2})\b/);
      if (colon) {
        hour = Number(colon[1]);
        minute = Number(colon[2]);
      }
    }
  }

  if (!day && hour === null) {
    if (/\btonight\b/.test(t)) {
      day = new Date(base);
      hour = 20;
    } else {
      return null;
    }
  }

  const result = day ?? new Date(base);
  if (hour !== null) {
    result.setHours(hour, minute, 0, 0);
    if (!day && result.getTime() < base.getTime()) result.setDate(result.getDate() + 1);
  } else {
    result.setHours(9, 0, 0, 0);
    if (!day && result.getTime() < base.getTime()) result.setDate(result.getDate() + 1);
  }
  return result;
}

const TIME_PHRASE = [
  /\bin\s+\d+\s*(?:min(?:ute)?s?|hours?|hrs?|days?|weeks?)\b/gi,
  /\b(?:on\s+)?(?:the\s+)?(?:day after tomorrow|tomorrow|today|tonight|next week|next month)\b/gi,
  /\b(?:next|this|coming|on)\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi,
  /\b(?:at|by|around)\s+\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\b/gi,
  /\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/gi,
  /\b(?:on\s+)?\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b(?:\s*,?\s*20\d{2})?/gi,
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?\b/gi,
  /\b20\d{2}-\d{1,2}-\d{1,2}\b/g,
  /\b\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?\b/g,
];

export function taskTitleFrom(text: string) {
  let t = ` ${text} `
    .replace(/^[\s\S]*?\b(remind me|set (?:a )?reminder|create (?:a )?task|add (?:a )?task|new task|to-?do|note to self|make sure i|don'?t let me forget)\b[:\s]*/i, ' ')
    .replace(/\b(please|kindly|for me)\b/gi, ' ');
  for (const re of TIME_PHRASE) t = t.replace(re, ' ');
  t = t.replace(/^\s*(to|that|about|for)\s+/i, '');
  t = t.replace(/\b(as a reminder|reminder|task)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^[-,:.\s]+|[-,:.\s]+$/g, '');
  if (!t) return 'New task';
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function deriveMemoryTitle(content: string) {
  const isMatch = content.match(/^(.{2,60}?)\s+(?:is|are|was)\s+/i);
  if (isMatch) return isMatch[1].replace(/^my\s+/i, '').replace(/^\w/, (c) => c.toUpperCase());
  return truncate(content.replace(/^\W+/, ''), 46).replace(/[.,;]$/, '');
}

function memoryCategory(content: string): MemoryItem['category'] {
  const t = content.toLowerCase();
  if (/\b(deadline|due|submission|exam|birthday|anniversary|on \d|december|november|january|february|march|april|may|june|july|august|september|october)\b/.test(t))
    return 'date';
  if (/\b(prefer|favourite|favorite|like|dislike|always|never|style|tone)\b/.test(t)) return 'preference';
  if (/\b(name|age|live in|from|family|friend|birthday|phone)\b/.test(t)) return 'personal';
  if (/\b(exam|assignment|class|college|semester|study|syllabus|marks)\b/.test(t)) return 'study';
  if (/\b(project|meeting|team|client|work|deadline|standup|office|hackathon)\b/.test(t)) return 'work';
  return 'other';
}

function memoryTags(content: string) {
  return keywords(content, 4).filter((t) => t.length > 3).slice(0, 3);
}

function fmtDue(d: Date) {
  return d.toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function deviceKindMatch(query: string, device: Device) {
  const q = query.toLowerCase();
  const kindWords: Record<string, string[]> = {
    laptop: ['laptop', 'pc', 'computer', 'notebook'],
    phone: ['phone', 'mobile', 'iphone', 'android'],
    tablet: ['tablet', 'ipad'],
    desktop: ['desktop', 'mac mini'],
  };
  const words = kindWords[device.kind] ?? [];
  if (words.some((w) => q.includes(w))) return true;
  const nameTokens = tokenize(device.name);
  return nameTokens.length > 0 && nameTokens.every((t) => q.includes(t));
}

function findDevice(query: string, devices: Device[]) {
  const candidates = devices.filter((d) => !d.self);
  return candidates.find((d) => deviceKindMatch(query, d)) ?? candidates.find((d) => query.toLowerCase().includes(d.name.toLowerCase()));
}

function findFile(query: string, req: EchoRequest) {
  const ready = req.files.filter((f) => f.status === 'ready');
  return (
    docMentioned(query, ready) ??
    ready.find((f) => f.id === req.lastFileId) ??
    ready[0]
  );
}

function pickSpreadsheet(req: EchoRequest) {
  const attachedSheets = req.attachments.filter((f) => f.kind === 'spreadsheet' && f.status === 'ready');
  const sheets = [
    ...attachedSheets,
    ...req.files.filter((f) => f.kind === 'spreadsheet' && f.status === 'ready' && !attachedSheets.some((attached) => attached.id === f.id)),
  ];
  if (!sheets.length) return undefined;
  if (req.spreadsheetId) return sheets.find((f) => f.id === req.spreadsheetId);
  return docMentioned(req.input, sheets) ?? sheets.find((f) => f.id === req.lastSpreadsheetId) ?? sheets[0];
}

function spreadsheetRetrievalScope(req: EchoRequest): EchoFile[] {
  const file = req.spreadsheetId || req.sheet ? pickSpreadsheet(req) : undefined;
  if (!file?.sheets?.length) return [];
  if (!req.sheet?.trim()) return [file];
  const sheet = file.sheets.find((item) => item.name.toLocaleLowerCase() === req.sheet!.trim().toLocaleLowerCase());
  return sheet ? [{ ...file, sheets: [sheet] }] : [];
}

function hasAny(t: string, re: RegExp) {
  return re.test(t);
}

function memorySearch(query: string, memories: MemoryItem[]) {
  const q = new Set(tokenize(query));
  if (!q.size) return [];
  return memories
    .map((m) => {
      const toks = new Set(tokenize(`${m.title} ${m.content} ${m.tags.join(' ')}`));
      let hits = 0;
      for (const t of q) if (toks.has(t)) hits++;
      const titleHit = tokenize(query).some((t) => tokenize(m.title).includes(t));
      return { m, score: hits + (titleHit ? 1 : 0) };
    })
    .filter((x) => x.score >= 1)
    .sort((a, b) => b.score - a.score);
}

function findTask(query: string, tasks: TaskItem[]) {
  const q = tokenize(query);
  if (!q.length) return undefined;
  const scored = tasks
    .filter((t) => !t.done)
    .map((t) => {
      const toks = tokenize(t.title);
      let hits = 0;
      for (const x of q) if (toks.includes(x)) hits++;
      return { t, hits, ratio: hits / Math.max(toks.length, 1) };
    })
    .sort((a, b) => b.hits - a.hits || b.ratio - a.ratio);
  const best = scored[0];
  return best && best.hits >= 1 ? best.t : undefined;
}

function taskListMarkdown(tasks: TaskItem[]) {
  const open = tasks.filter((t) => !t.done);
  if (!open.length) return 'You have no open tasks right now. Say **“remind me to …”** and I’ll add one.';
  const sorted = [...open].sort((a, b) => {
    const da = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    const db = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    return da - db;
  });
  const lines = sorted.slice(0, 8).map((t) => {
    const due = t.dueAt
      ? new Date(t.dueAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      : 'no date';
    const flag = t.priority === 'high' ? ' · **high priority**' : '';
    return `- **${t.title}** — ${due}${flag}`;
  });
  return `**${open.length} open task${open.length === 1 ? '' : 's'}**\n\n${lines.join('\n')}${
    open.length > 8 ? `\n\n_…and ${open.length - 8} more in Tasks._` : ''
  }`;
}

function citationFrom(chunks: ScoredChunk[]): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const c of chunks) {
    const key = `${c.fileId}_${c.page ?? c.sheet ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `${c.fileId}_${c.page ?? c.sheet ?? 0}`,
      kind: c.sheet ? 'data' : 'document',
      title: c.fileName,
      ref: c.page ? `Page ${c.page}` : c.sheet ? `Sheet “${c.sheet}”` : 'Document',
      snippet: truncate(c.text.replace(/\s+/g, ' '), 220),
      fileId: c.fileId,
      page: c.page,
      sheet: c.sheet,
    });
  }
  return out;
}

function compareDocs(a: EchoFile, b: EchoFile): LocalResult {
  const ka = keywords(a.text ?? '', 10);
  const kb = keywords(b.text ?? '', 10);
  const shared = ka.filter((k) => kb.includes(k));
  const onlyA = ka.filter((k) => !kb.includes(k)).slice(0, 5);
  const onlyB = kb.filter((k) => !ka.includes(k)).slice(0, 5);
  const markdown = `## ${a.name} vs ${b.name}\n\n| | ${a.name} | ${b.name} |\n| --- | --- | --- |\n| Pages / parts | ${
    a.pageCount ?? a.pages?.length ?? '—'
  } | ${b.pageCount ?? b.pages?.length ?? '—'} |\n| Words | ${(a.words ?? 0).toLocaleString()} | ${(
    b.words ?? 0
  ).toLocaleString()} |\n| Key topics | ${ka.slice(0, 4).join(', ')} | ${kb.slice(0, 4).join(', ')} |\n\n**Shared themes** — ${
    shared.length ? shared.join(', ') : 'little vocabulary overlap'
  }.\n\n**Only in ${a.name}** — ${onlyA.join(', ') || '—'}\n\n**Only in ${b.name}** — ${
    onlyB.join(', ') || '—'
  }\n\n_This comparison is computed locally from extracted text and keyword overlap. Connect an AI model in Settings for a semantic analysis._`;
  return {
    markdown,
    citations: [
      { id: a.id, kind: 'document', title: a.name, ref: 'Uploaded file', snippet: a.summary?.slice(0, 140), fileId: a.id },
      { id: b.id, kind: 'document', title: b.name, ref: 'Uploaded file', snippet: b.summary?.slice(0, 140), fileId: b.id },
    ],
    followUps: ['Summarise each document in one line', 'Which document is more recent?'],
    state: 'analyzing',
  };
}

/** When a question names a facet (dates, figures, obligations) but shares no vocabulary with the text, quote the matching lines. */
function facetAnswer(query: string, docs: EchoFile[]): LocalResult | null {
  const q = query.toLowerCase();
  const wantsDates = /\b(date|dates|deadline|when|due|schedule|timeline)\b/.test(q);
  const wantsNumbers = /\b(number|numbers|amount|amounts|budget|cost|price|total|totals|figure|figures|percent|percentage|fee|inr|rs)\b/.test(q);
  const wantsActions = /\b(action|actions|requirement|requirements|required|must|needs?|todo|to-do|next steps?|deliverable)\b/.test(q);
  if (!wantsDates && !wantsNumbers && !wantsActions) return null;

  const month = /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\b/i;
  const hits: { text: string; doc: EchoFile; page?: number }[] = [];
  for (const doc of docs) {
    const pages = doc.pages?.length ? doc.pages : [{ page: 1, text: doc.text ?? '' }];
    for (const p of pages) {
      for (const s of splitSentences(p.text)) {
        const isDate = wantsDates && ((month.test(s) && /\d/.test(s)) || /\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/.test(s) || /\b(deadline|due date)\b/i.test(s));
        const isNumber = wantsNumbers && /\d/.test(s) && !/\bpage \d/i.test(s);
        const isAction = wantsActions && /\b(must|should|needs? to|required|shall|ensure|authorised)\b/i.test(s);
        if (isDate || isNumber || isAction) hits.push({ text: s, doc, page: p.page });
      }
    }
  }
  if (!hits.length) return null;

  const seen = new Set<string>();
  const picked = hits
    .filter((h) => {
      const key = h.text.slice(0, 60).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 5);

  const bullets = picked
    .map((h) => `- “${truncate(h.text.replace(/\s+/g, ' '), 300)}”${h.page ? ` — *p. ${h.page}*` : ''}`)
    .join('\n');
  const cites = new Map<string, Citation>();
  for (const h of picked) {
    const key = `${h.doc.id}_${h.page ?? ''}`;
    if (!cites.has(key)) {
      cites.set(key, {
        id: key,
        kind: 'document',
        title: h.doc.name,
        ref: h.page ? `Page ${h.page}` : 'Document',
        snippet: truncate(h.text.replace(/\s+/g, ' '), 180),
        fileId: h.doc.id,
        page: h.page,
      });
    }
  }

  return {
    markdown: `From **${picked[0].doc.name}** — the lines that answer that:\n\n${bullets}\n\n_Quoted directly from your uploaded ${
      docs.length > 1 ? 'files' : 'file'
    } — nothing outside your documents was used._`,
    citations: [...cites.values()],
    followUps: ['Summarise this document', 'Show the surrounding context', 'Which page does this come from?'],
    state: 'analyzing',
  };
}

function docLocalAnswer(query: string, req: EchoRequest): LocalResult | null {
  const requested = req.attachments.length ? req.attachments : req.files.filter((f) => f.status === 'ready');
  const scope = requested.filter(hasContent);
  if (!scope.length) {
    if (!requested.length) return null;
    return {
      markdown: 'This file has a preview or metadata only — no searchable text was extracted. I can’t answer content questions without inventing details. Re-upload it in Global AI for speech transcription or vision OCR.',
      followUps: ['Open Global settings', 'Open file preview'],
      state: 'analyzing',
    };
  }

  const mentioned = docMentioned(query, scope);
  const wantsSummary = /summar|key points|key takeaways|important points|tl;?dr|overview|what is this (doc|file|pdf)|brief me/.test(
    query.toLowerCase(),
  );

  if (wantsSummary) {
    const doc =
      mentioned ??
      scope.find((f) => f.id === req.lastFileId) ??
      [...scope].sort((a, b) => new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime())[0];
    if (!doc) return null;
    const points = (doc.keyPoints?.length ? doc.keyPoints : [doc.summary ?? '']).filter(Boolean);
    const markdown = `## ${doc.name}\n\n${doc.summary ?? '_No summary could be generated._'}\n\n**Key points**\n${points
      .slice(0, 6)
      .map((p) => `- ${p}`)
      .join('\n')}\n\n${
      doc.pageCount && doc.pageCount > 1
        ? `_Extracted from ${doc.pageCount} page${doc.pageCount > 1 ? 's' : ''} · ${(doc.words ?? 0).toLocaleString()} words · summary generated by the local extractive engine._`
        : '_Summary generated by the local extractive engine._'
    }`;
    return {
      markdown,
      citations: [
        {
          id: doc.id,
          kind: 'document',
          title: doc.name,
          ref: doc.pageCount ? `${doc.pageCount} pages` : 'Document',
          snippet: doc.summary?.slice(0, 200),
          fileId: doc.id,
        },
      ],
      followUps: ['What are the key dates in this document?', 'What numbers or totals appear?', 'Compare this with another document'],
      state: 'analyzing',
      actions: [{ kind: 'file:select', id: doc.id }],
    };
  }

  if (/\bcompare\b/.test(query.toLowerCase()) && scope.length >= 2) {
    const docs = mentioned ? [mentioned, scope.find((f) => f.id !== mentioned.id)!] : scope.slice(0, 2);
    if (docs[0] && docs[1]) return compareDocs(docs[0], docs[1]);
  }

  const chunks = retrieve(query, scope, 6);
  const confidence = confidenceOf(chunks);
  if (!chunks.length || confidence < 0.16) {
    const facet = facetAnswer(query, scope);
    if (facet) return facet;
    if (!chunks.length) return null;
  }

  const picked = extractAnswer(query, chunks, 4);
  if (!picked.length) return facetAnswer(query, scope);

  const pages = [...new Set(chunks.filter((c) => c.page).map((c) => c.page!))].slice(0, 4);
  const header =
    confidence < 0.3
      ? `I found related passages in **${chunks[0].fileName}**${pages.length ? ` (p. ${pages.join(', ')})` : ''}, though they may not answer directly:`
      : `From **${chunks[0].fileName}**${pages.length ? `, page${pages.length > 1 ? 's' : ''} ${pages.join(', ')}` : ''}:`;

  const bullets = picked
    .map((p) => `- “${truncate(p.text.replace(/\s+/g, ' '), 320)}”${p.chunk.page ? ` — *p. ${p.chunk.page}*` : ''}`)
    .join('\n');

  return {
    markdown: `${header}\n\n${bullets}\n\n_Quoted directly from your uploaded ${
      scope.length > 1 ? 'files' : 'file'
    } — nothing outside your documents was used._`,
    citations: citationFrom(picked.map((p) => p.chunk).concat(chunks.slice(0, 2))),
    followUps: ['Summarise this document', 'Show more detail on that', 'Which page does this come from?'],
    state: 'analyzing',
  };
}

function missingSheetResult(file: EchoFile, sheetName: string): LocalResult {
  const available = file.sheets?.map((sheet) => sheet.name).join(', ') || 'none';
  return {
    markdown: `I couldn’t find a sheet named **${sheetName}** in **${file.name}**. Available sheets: ${available}. No figures were calculated.`,
    citations: [],
    followUps: [`Open ${file.name}`],
    actions: [{ kind: 'navigate', to: `/data?file=${encodeURIComponent(file.id)}` }],
    state: 'error',
  };
}

function dataLocalAnswer(req: EchoRequest, query: string): LocalResult | null {
  const file = pickSpreadsheet(req);
  if (!file || !file.sheets?.length) return null;

  const requestedSheet = req.sheet?.trim()
    ? file.sheets.find((sheet) => sheet.name.toLocaleLowerCase() === req.sheet!.trim().toLocaleLowerCase())
    : undefined;
  if (req.sheet?.trim() && !requestedSheet) return missingSheetResult(file, req.sheet);

  const answer = answerDataQuery(query, file, requestedSheet);
  if (answer) {
    return {
      markdown: answer.markdown,
      chart: answer.chart,
      citations: [
        {
          id: `${file.id}_${answer.source.sheet}`,
          kind: 'data',
          title: `${file.name} · ${answer.source.sheet}`,
          ref: answer.source.columns.join(' × '),
          snippet: `${answer.title} — computed locally`,
          fileId: file.id,
          sheet: answer.source.sheet,
        },
      ],
      followUps: ['Show this as a full report', 'Which group performed worst?', 'Export the underlying rows'],
      state: 'analyzing',
      actions: [{ kind: 'file:select', id: file.id }],
    };
  }

  const sheet = requestedSheet ?? [...file.sheets].sort((a, b) => b.rows.length - a.rows.length)[0];
  const stats = analyzeTable(sheet);
  const numeric = stats.columns.filter((c) => c.type === 'number').slice(0, 4);
  const table = numeric
    .map((c) => `| ${c.name} | ${c.count} | ${fmtNumber(c.sum ?? 0)} | ${fmtNumber(c.mean ?? 0)} | ${fmtNumber(c.min ?? 0)} – ${fmtNumber(c.max ?? 0)} |`)
    .join('\n');
  const chart = autoChart(sheet);
  return {
    markdown: `## ${file.name}\n\n**${stats.rows.toLocaleString()} rows · ${stats.cols} columns · ${stats.missing} missing cells · ${stats.duplicates} duplicate rows**\n\n| Column | Values | Sum | Average | Range |\n| --- | ---: | ---: | ---: | --- |\n${table}\n\nAsk me things like *“total ${numeric[0]?.name ?? 'sales'} by month”*, *“average ${numeric[0]?.name ?? 'value'}”* or *“which row is highest?”*`,
    chart: chart?.chart,
    citations: [
      { id: `${file.id}_${sheet.name}`, kind: 'data', title: `${file.name} · ${sheet.name}`, ref: `${stats.rows} rows`, snippet: 'Dataset overview computed locally', fileId: file.id, sheet: sheet.name },
    ],
    followUps: [`Total ${numeric[0]?.name ?? 'value'} by month`, 'Find missing values', 'Show the highest values'],
    state: 'analyzing',
    actions: [{ kind: 'file:select', id: file.id }],
  };
}

function devicesMarkdown(devices: Device[]) {
  if (!devices.length) {
    return 'No devices are linked yet. Open **Connected devices** and pair one with a QR code or 6-character code.';
  }
  return `**${devices.filter((d) => d.online).length} online · ${devices.length} linked**\n\n${devices
    .map(
      (d) =>
        `- **${d.name}** — ${d.kind} · ${d.os} · ${d.online ? '**online**' : `last active ${new Date(d.lastActive).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`}${
          d.self ? ' · *this device*' : ''
        }`,
    )
    .join('\n')}`;
}

function localTimeAnswer() {
  const d = new Date();
  return `It’s **${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}** on ${d.toLocaleDateString(
    'en-GB',
    { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  )}.`;
}

function capabilityAnswer(name: string) {
  return `**ECHO online.** I'm your personal AI${name ? `, ${name}` : ''} — one assistant across every device you use.

**Talk or type** — English, Hindi or Tamil, with live transcription and interruption.
**Read documents** — PDF, DOCX, PPTX, TXT. Ask questions and get page-level citations.
**Analyse data** — CSV and Excel with real calculations, charts and downloadable reports.
**Search live** — current information with clickable sources.
**Remember** — “remember that …”, then ask me weeks later.
**Act** — reminders, tasks, file transfer and device control on paired devices.

Try: *“Summarise my uploaded PDF”*, *“Total sales by month”*, or *“Remind me to rehearse tomorrow at 7 PM”*.`;
}

const ROUTES: { re: RegExp; to: string; label: string }[] = [
  { re: /\bhome|dashboard\b/, to: '/home', label: 'Home' },
  { re: /\bchat|conversation\b/, to: '/chat', label: 'AI Chat' },
  { re: /\bvoice\b/, to: '/voice', label: 'Voice Assistant' },
  { re: /\bmemor(y|ies)\b/, to: '/memory', label: 'My Memory' },
  { re: /\bhistory\b/, to: '/history', label: 'Conversation History' },
  { re: /\bfiles?|uploads?\b/, to: '/files', label: 'My Files' },
  { re: /\bdocuments?\b/, to: '/documents', label: 'Document Intelligence' },
  { re: /\bdata|analytics?\b/, to: '/data', label: 'Data Analysis' },
  { re: /\bweb search|search page\b/, to: '/search', label: 'Web Search' },
  { re: /\btasks?|to-?dos?\b/, to: '/tasks', label: 'Tasks & Reminders' },
  { re: /\bdevice control|remote control\b/, to: '/control', label: 'Device Control' },
  { re: /\bdevices?\b/, to: '/devices', label: 'Connected Devices' },
  { re: /\bsettings?|preferences\b/, to: '/settings', label: 'Settings' },
];

function detectRoute(text: string) {
  if (!/^(open|go to|goto|show|take me to|navigate to|switch to)\b/i.test(text.trim())) return null;
  const t = text.toLowerCase();
  return ROUTES.find((r) => r.re.test(t)) ?? null;
}

function recallFromHistory(query: string, conversations: Conversation[]): LocalResult | null {
  const mentionsYesterday = /yesterday|last night|earlier|previously|last time|before/i.test(query);
  const wantsAsk = /what did i (ask|say|tell|mention)|what was i (asking|saying)|my last question/i.test(query);
  if (!wantsAsk && !mentionsYesterday) return null;

  const all = conversations
    .flatMap((c) => c.messages.filter((m) => m.role === 'user').map((m) => ({ m, c })))
    .sort((a, b) => new Date(b.m.createdAt).getTime() - new Date(a.m.createdAt).getTime());
  if (!all.length) {
    return {
      markdown:
        'I don’t have any previous conversations saved yet. Once we talk more, I’ll keep a history you can search and ask me about.',
      followUps: ['What can you do?', 'Remember that my project is due 15 December'],
    };
  }
  const isYesterday = (iso: string) => {
    const d = new Date(iso);
    const y = new Date();
    y.setDate(y.getDate() - 1);
    return d.toDateString() === y.toDateString();
  };
  let relevant = all;
  if (/yesterday/i.test(query)) relevant = all.filter((x) => isYesterday(x.m.createdAt));
  if (!relevant.length) relevant = all;
  const lines = relevant
    .slice(0, 5)
    .map(
      (x) =>
        `- “${truncate(x.m.content.replace(/\s+/g, ' '), 140)}” — *${new Date(x.m.createdAt).toLocaleString('en-GB', {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        })}*`,
    )
    .join('\n');
  return {
    markdown: `Here’s what you asked me recently:\n\n${lines}\n\nOpen **Conversation History** to continue any of them with full context.`,
    citations: relevant.slice(0, 2).map((x) => ({
      id: x.c.id,
      kind: 'memory',
      title: x.c.title,
      ref: 'Conversation',
      snippet: truncate(x.m.content, 160),
    })),
    followUps: ['Continue the most recent conversation', 'Search my history for reminders'],
  };
}

function planLocalTask(text: string, req: EchoRequest): LocalResult | null {
  const t = text.toLowerCase();

  if (/^\s*(what|show|list|any)\b.*\b(tasks?|to-?dos?|reminders?|due)\b|my (tasks|reminders)/.test(t) || /what'?s due/.test(t)) {
    return {
      markdown: taskListMarkdown(req.tasks),
      followUps: ['Add a task for tomorrow', 'Mark the first task done', 'What is due today?'],
      actions: [],
    };
  }

  const complete = t.match(/\b(?:mark|complete|finish|done with|i (?:finished|completed|did))\s+(.+?)(?:\s+(?:as|is)?\s*(?:done|complete|completed|finished))?$/);
  if (/\b(mark|complete|finish|done)\b/.test(t) && complete) {
    const task = findTask(complete[1], req.tasks);
    if (task) {
      return {
        markdown: `Done — **${task.title}** is marked complete. ${req.tasks.filter((x) => !x.done && x.id !== task.id).length} task${
          req.tasks.filter((x) => !x.done && x.id !== task.id).length === 1 ? '' : 's'
        } still open.`,
        actions: [{ kind: 'task:complete', id: task.id }],
        followUps: ['Show my remaining tasks', 'Add a new reminder'],
      };
    }
  }

  const creation =
    /\b(remind me|reminder|create (?:a )?task|add (?:a )?task|new task|to-?do|don'?t let me forget|make sure i)\b/.test(t) &&
    !/remind me (what|when|where|who|how)/.test(t);
  if (!creation) return null;

  const title = taskTitleFrom(text);
  if (!title || title === 'New task') {
    return {
      markdown: 'What should I remind you about? For example: *“remind me to submit the report tomorrow at 6 PM”*.',
      followUps: ['Remind me to call home at 8 PM', 'Show my tasks'],
    };
  }
  const when = parseWhen(text);
  const priority: TaskItem['priority'] = /\b(urgent|important|asap|critical|high priority)\b/.test(t) ? 'high' : 'medium';
  const remindAt = when ? new Date(when.getTime() - 15 * 60000).toISOString() : undefined;

  return {
    markdown: when
      ? `Added **${title}** for **${fmtDue(when)}**.\n\nI’ll surface it on your Tasks dashboard and notify you 15 minutes before. Priority set to ${priority}.`
      : `Added **${title}** to your tasks with ${priority} priority and no date.\n\nTell me a time — “due tomorrow at 6 PM” — and I’ll add a reminder.`,
    actions: [
      {
        kind: 'task:add',
        task: {
          title,
          dueAt: when?.toISOString(),
          priority,
          source: 'echo',
          remindAt,
        },
      },
    ],
    followUps: ['Show my tasks', 'Set another reminder for tomorrow morning'],
  };
}

function planMemory(text: string, req: EchoRequest): LocalResult | null {
  const t = text.toLowerCase();
  const save = t.match(/\b(?:remember|note|keep in mind|save (?:this|that)? ?(?:to|in|as)? ?(?:memory|memories)?|don'?t forget)\b/);
  if (save && !/remember\?|do you remember|what did|when is|what is my/.test(t)) {
    let content = text
      .replace(/^.*?\b(?:remember|note that|note|keep in mind|save (?:this|that)? ?(?:to|in|as)? ?(?:memory|memories)?|don'?t forget)\b[:\s]*/i, '')
      .replace(/^(that|this)\s+/i, '')
      .trim();
    content = content.replace(/[.\s]+$/, '');
    if (content.length < 3) {
      return {
        markdown: 'Of course — what should I remember? For example: *“Remember that my project submission is on 15 December.”*',
        followUps: ['Remember that my exam is on 3 December', 'What do you remember about me?'],
      };
    }
    const title = deriveMemoryTitle(content);
    const category = memoryCategory(content);
    return {
      markdown: `Saved to memory: **${title}**\n\n> ${content}\n\nAsk me about it any time — “what do you remember about ${title.toLowerCase()}?” — or edit it in **My Memory**.`,
      actions: [
        {
          kind: 'memory:add',
          memory: {
            title,
            content,
            category,
            tags: memoryTags(content),
            source: 'chat',
          },
        },
      ],
      followUps: ['What do you remember about me?', 'Show my saved memories'],
    };
  }

  const wantsRecall =
    /what do you (remember|know)|do you remember|when is|what('s| is| was) my|my (deadline|submission|exam|birthday|project)|recall/.test(t);
  if (!wantsRecall) return null;

  const results = memorySearch(text, req.memories);
  if (results.length) {
    const top = results.slice(0, 3);
    return {
      markdown: `${top
        .map((x) => `**${x.m.title}** — ${x.m.content}`)
        .join('\n\n')}\n\n_Saved in your memory on ${new Date(top[0].m.updatedAt).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })}._`,
      citations: top.map((x) => ({
        id: x.m.id,
        kind: 'memory',
        title: x.m.title,
        ref: 'Saved memory',
        snippet: x.m.content,
      })),
      followUps: ['Update that memory', 'Show all memories', 'Remind me about it tomorrow'],
    };
  }

  if (/what do you (remember|know)/.test(t)) {
    return {
      markdown: req.memories.length
        ? `I have **${req.memories.length} memories** saved:\n\n${req.memories
            .slice(0, 6)
            .map((m) => `- **${m.title}** — ${truncate(m.content, 90)}`)
            .join('\n')}\n\nOpen **My Memory** to search, edit or delete them.`
        : 'I don’t have any saved memories yet. Tell me something with *“remember that …”* and I’ll keep it.',
      followUps: ['Remember that my project is due 15 December', 'What can you do?'],
    };
  }
  return null;
}

function planDevices(text: string, req: EchoRequest): LocalResult | null {
  const t = text.toLowerCase();
  const live = req.devices.filter((d) => !d.self);

  if (/\b(show|list|what|which)\b.*\b(devices?|phone|laptop|tablet)\b/.test(t) && !/send|transfer|lock|open/.test(t)) {
    return {
      markdown: devicesMarkdown(req.devices),
      followUps: ['Pair a new device', 'Send my latest file to my laptop', 'Lock my laptop'],
    };
  }

  if (/\b(pair|connect|link)\b.*\b(device|phone|laptop|tablet)\b/.test(t)) {
    return {
      markdown:
        'Open **Connected devices** → **Pair a device**. ECHO will show a QR code and a 6-character code, valid for five minutes. On the second device, open the same ECHO address and enter the code — no passwords to type.',
      actions: [{ kind: 'navigate', to: '/devices' }],
      followUps: ['Show my connected devices'],
    };
  }

  if (/\b(continue|move|switch|resume)\b.*\b(conversation|chat)\b.*\b(on|to)\b/.test(t)) {
    const device = findDevice(t, req.devices);
    if (!device) {
      return {
        markdown: 'Which device should I continue this conversation on? Pair one first in **Connected devices**.',
        followUps: ['Show my connected devices', 'Pair a new device'],
      };
    }
    if (!device.online) {
      return {
        markdown: `**${device.name}** is offline right now. Open ECHO on it, then ask me again and I’ll move the conversation over instantly.`,
        followUps: ['Show my connected devices'],
      };
    }
    return {
      markdown: `Moving this conversation to **${device.name}** — the full thread, with citations, will open there and stay in sync here.`,
      actions: req.conversationId
        ? [{ kind: 'device:send-conversation', deviceId: device.id, conversationId: req.conversationId }]
        : [{ kind: 'navigate', to: '/devices' }],
    };
  }

  if (/\b(send|transfer|share|push)\b/.test(t)) {
    const device = findDevice(t, req.devices);
    if (!device) {
      return {
        markdown:
          'I can send a file or this conversation to a paired device. Right now I don’t see a matching online device — pair one in **Connected devices** and try again.',
        actions: [{ kind: 'navigate', to: '/devices' }],
        followUps: ['Show my connected devices', 'Pair a new device'],
      };
    }
    if (!device.online) {
      return {
        markdown: `**${device.name}** is offline. Keep an ECHO session open on it, then ask me again.`,
        followUps: ['Show my connected devices'],
      };
    }
    if (/\bconversation|chat\b/.test(t) && req.conversationId) {
      return {
        markdown: `Sending this conversation to **${device.name}**. It will appear in that device’s history with the same messages.`,
        actions: [{ kind: 'device:send-conversation', deviceId: device.id, conversationId: req.conversationId }],
      };
    }
    const file = findFile(text, req);
    if (!file) {
      return {
        markdown: `What should I send to **${device.name}**? Upload a file in **My Files** first, or say *“send my latest document to my laptop”* once one is uploaded.`,
        actions: [{ kind: 'navigate', to: '/files' }],
        followUps: ['Open my files'],
      };
    }
    return {
      markdown: `Sending **${file.name}** to **${device.name}** over the paired, authenticated session. You’ll see it in that device’s files within a second.`,
      actions: [{ kind: 'device:send-file', deviceId: device.id, fileId: file.id }],
    };
  }

  if (/\block\b/.test(t) && /\b(laptop|computer|pc|device|screen)\b/.test(t)) {
    const device = findDevice(t, req.devices);
    if (!device) {
      return {
        markdown: 'Which device should I lock? Pair it first in **Connected devices**.',
        actions: [{ kind: 'navigate', to: '/devices' }],
        followUps: ['Show my connected devices'],
      };
    }
    return {
      markdown: `I’ve sent a **lock** request to **${device.name}**. For safety, sensitive commands always ask for approval on the target device before they run — approve it there and the screen locks immediately.`,
      actions: [{ kind: 'device:command', deviceId: device.id, command: 'lock' }],
    };
  }

  const openMatch = t.match(/\bopen\s+(.+?)\s+(?:on|in)\s+(?:my\s+)?([a-z ]+)$/);
  if (openMatch) {
    const device = findDevice(t, req.devices);
    if (!device) {
      return {
        markdown: 'That needs a paired device. Open **Connected devices** to pair one first.',
        actions: [{ kind: 'navigate', to: '/devices' }],
        followUps: ['Show my connected devices'],
      };
    }
    const app = openMatch[1].trim();
    const urls: Record<string, string> = {
      chrome: 'https://www.google.com',
      google: 'https://www.google.com',
      youtube: 'https://www.youtube.com',
      gmail: 'https://mail.google.com',
      github: 'https://github.com',
      maps: 'https://maps.google.com',
      whatsapp: 'https://web.whatsapp.com',
      spotify: 'https://open.spotify.com',
    };
    const url = urls[app] ?? (/^https?:\/\//.test(app) ? app : `https://www.google.com/search?q=${encodeURIComponent(app)}`);
    return {
      markdown: `Sent an **open ${app}** request to **${device.name}**. Approve the prompt on that device and it will launch in a new tab.`,
      actions: [{ kind: 'device:command', deviceId: device.id, command: 'open-app', payload: { url, app } }],
    };
  }

  if (/\b(battery|status)\b/.test(t) && /\b(laptop|phone|device)\b/.test(t)) {
    const device = findDevice(t, req.devices);
    if (!device) return null;
    return {
      markdown: `Checking the status of **${device.name}** — the companion will answer with battery and screen state.`,
      actions: [{ kind: 'device:command', deviceId: device.id, command: 'battery' }],
    };
  }

  return null;
}

function shouldSearch(text: string) {
  return /\b(search (the )?(web|internet|online)|google|look up|latest|news|today'?s|current(ly)?|who won|score|weather|price of|stock|released?|202[5-9])\b/i.test(
    text,
  );
}

function cleanQuery(text: string) {
  return text
    .replace(/^.*?\b(search (the )?(web|internet|online) for|google|look up)\b[:\s]*/i, '')
    .replace(/^(hey\s+)?echo[,\s]*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSystemPrompt(req: EchoRequest, ctx: { docChunks?: ScoredChunk[]; web?: SearchResult[] }) {
  const { settings, memories, tasks, devices } = req;
  const now = new Date();
  const parts: string[] = [];

  parts.push(
    `You are ECHO — a premium personal AI assistant built by Naghul Pranav K R. You are calm, precise and warm; never robotic, never over-familiar. You live across the user's phone, laptop and tablet and you speak like a highly capable chief-of-staff.`,
  );
  parts.push(
    `It is ${now.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}${
      settings.name ? `. The user's name is ${settings.name}` : ''
    }. Preferred language: ${
      settings.language === 'hi-IN' ? 'Hindi' : settings.language === 'ta-IN' ? 'Tamil' : 'English (India)'
    }. Reply in the language the user writes in; default to Indian English spelling.`,
  );
  parts.push(
    `Rules:\n- Ground every claim about the user's files in the DOCUMENT CONTEXT. If the answer is not there, say so plainly. Never invent quotes, page numbers or figures.\n- Cite document sources as (p. N) and web sources as markdown links.\n- Format with short paragraphs, bold labels and tables for structured data. No emoji unless the user uses them.\n- Use Indian digit grouping for large numbers.\n- Deterministic tools in the app handle reminders, tasks, file transfer and live search; do not claim those were done unless the app tells you.\n- Be concise by default: 2–6 sentences or a short list. Expand only when asked.`,
  );

  if (memories.length) {
    parts.push(
      `[USER MEMORY — only reference when relevant]\n${memories
        .slice(0, 15)
        .map((m) => `- ${m.title}: ${truncate(m.content, 240)}`)
        .join('\n')}`,
    );
  }
  if (tasks.filter((t) => !t.done).length) {
    parts.push(
      `[OPEN TASKS]\n${tasks
        .filter((t) => !t.done)
        .slice(0, 10)
        .map((t) => `- ${t.title}${t.dueAt ? ` (due ${new Date(t.dueAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })})` : ''}`)
        .join('\n')}`,
    );
  }
  if (devices.length) {
    parts.push(`[PAIRED DEVICES]\n${devices.map((d) => `- ${d.name} (${d.kind}, ${d.online ? 'online' : 'offline'})`).join('\n')}`);
  }
  if (ctx.docChunks?.length) {
    let budget = 6500;
    const blocks: string[] = [];
    for (const c of ctx.docChunks) {
      if (budget <= 0) break;
      const label = `${c.fileName}${c.page ? ` · page ${c.page}` : c.sheet ? ` · sheet ${c.sheet}` : ''}`;
      const text = c.text.slice(0, Math.min(1600, budget));
      budget -= text.length;
      blocks.push(`--- ${label} ---\n${text}`);
    }
    parts.push(`[DOCUMENT CONTEXT — retrieved from the user's uploaded files]\n${blocks.join('\n\n')}`);
  }
  if (ctx.web?.length) {
    parts.push(
      `[LIVE WEB RESULTS — fetched just now; always link these]\n${ctx.web
        .slice(0, 5)
        .map((r, i) => `${i + 1}. ${r.title} — ${r.url}\n   ${truncate(r.snippet, 300)}`)
        .join('\n')}`,
    );
  }
  const scopedFiles = req.spreadsheetId || req.sheet ? spreadsheetRetrievalScope(req) : [];
  const scopedFile = scopedFiles[0];
  const scopedSheet = scopedFile?.sheets?.[0];
  const sheets = req.spreadsheetId || req.sheet
    ? scopedFiles
    : req.files.filter((f) => f.kind === 'spreadsheet' && f.sheets?.length);
  if (scopedFile) {
    parts.push(`[STRICT FILE SCOPE]\nAnswer only from ${scopedFile.name}${scopedSheet ? `, sheet “${scopedSheet.name}”` : ''}. Do not use other files or sheets, including content in earlier conversation turns.`);
  }
  if (sheets.length) {
    parts.push(
      `[SPREADSHEETS AVAILABLE — refer users to Data Analysis for exact figures]\n${sheets
        .slice(0, 3)
        .map((f) => `- ${f.name}: ${f.sheets!.map((s) => `${s.name} (${s.rows.length} rows: ${s.headers.slice(0, 8).join(', ')})`).join('; ')}`)
        .join('\n')}`,
    );
  }
  return parts.join('\n\n');
}

async function planEcho(req: EchoRequest): Promise<Plan> {
  const text = req.input.trim();
  const t = text.toLowerCase();
  const attached = req.attachments;
  const readyDocs = req.files.filter((f) => hasContent(f) && f.kind !== 'spreadsheet');
  const spreadsheetScoped = Boolean(req.spreadsheetId || req.sheet);
  const retrievalScope = spreadsheetScoped
    ? spreadsheetRetrievalScope(req)
    : attached.length
      ? attached
      : readyDocs;
  const scopedSpreadsheet = spreadsheetScoped ? retrievalScope[0] : undefined;
  if (spreadsheetScoped && !scopedSpreadsheet) {
    const file = pickSpreadsheet(req);
    if (file && req.sheet?.trim()) return { type: 'local', result: missingSheetResult(file, req.sheet) };
    return {
      type: 'local',
      result: {
        markdown: 'The selected spreadsheet is no longer available. Open Data Analysis and choose a workbook before asking again.',
        followUps: ['Open Data Analysis'],
        actions: [{ kind: 'navigate', to: '/data' }],
        state: 'error',
      },
    };
  }
  const spreadsheetScope = req.spreadsheetId
    ? req.files.filter((file) => file.id === req.spreadsheetId)
    : req.attachments.length
      ? req.attachments
      : req.files;
  const readySheets = (spreadsheetScoped ? retrievalScope : spreadsheetScope).filter((f) => hasContent(f) && f.kind === 'spreadsheet');

  if (!text && req.attachments.length) {
    const local = docLocalAnswer('summarise this document', { ...req, input: 'summarise this document', attachments: retrievalScope });
    if (local) return { type: 'local', result: local };
  }

  const route = detectRoute(text);
  if (route && text.length < 90) {
    return {
      type: 'local',
      result: {
        markdown: `Opening **${route.label}**.`,
        actions: [{ kind: 'navigate', to: route.to }],
        followUps: [],
      },
    };
  }

  if (/who (made|created|built|designed) you|who is (your )?(creator|developer|maker)/i.test(t)) {
    return {
      type: 'local',
      result: {
        markdown:
          'I was designed and built by **Naghul Pranav K R** as ECHO — a single AI that follows you across every device. The interface, the local reasoning engine, document retrieval and device pairing are all original work built for this project.',
        followUps: ['What can you do?', 'Show my connected devices'],
      },
    };
  }

  if (/^(hi|hey|hello|yo|namaste|vanakkam)\b/.test(t) && text.length < 40) {
    return {
      type: 'local',
      result: {
        markdown: `**${req.settings.name ? `Hello, ${req.settings.name}.` : 'Hello.'}** ECHO is ready.\n\n${
          req.tasks.filter((x) => !x.done).length
            ? `You have **${req.tasks.filter((x) => !x.done).length} open task${req.tasks.filter((x) => !x.done).length === 1 ? '' : 's'}**. `
            : ''
        }What would you like to do — talk, read a document, analyse data, or search the web?`,
        followUps: ['What can you do?', 'Summarise my latest document', 'What are my tasks?'],
      },
    };
  }

  if (/what can you do|help me get started|how do (i|you) work|your capabilities|features/i.test(t)) {
    return { type: 'local', result: { markdown: capabilityAnswer(req.settings.name), followUps: ['Summarise a document', 'Total sales by month', 'Remind me tomorrow at 6 PM'] } };
  }

  if (/what('s| is) the time|what time is it|today'?s date|what('s| is) the date|what day is it/i.test(t)) {
    return { type: 'local', result: { markdown: localTimeAnswer(), followUps: ['Remind me at 6 PM', 'What are my tasks?'] } };
  }

  const taskPlan = planLocalTask(text, req);
  if (taskPlan) return { type: 'local', result: taskPlan };

  const historyPlan = recallFromHistory(text, req.conversations);
  if (historyPlan) return { type: 'local', result: historyPlan };

  const memPlan = planMemory(text, req);
  if (memPlan) return { type: 'local', result: memPlan };

  const devicePlan = planDevices(text, req);
  if (devicePlan) return { type: 'local', result: devicePlan };

  const hasDocAttachment = attached.some((f) => hasContent(f) && f.kind !== 'spreadsheet');
  const dataIntent =
    /\b(analy[sz]\w*|stats?|statistic|total|sum|average|avg|mean|median|highest|lowest|max|min|trend|compare|missing|duplicate|rows?|columns?|dataset|spreadsheet|excel|csv|sales|revenue|budget|chart|graph|percent)\b/i.test(
      t,
    );
  if (readySheets.length && dataIntent && !hasDocAttachment) {
    const local = dataLocalAnswer(req, text);
    if (local) return { type: 'local', result: local };
  }

  const docIntent = /summar|document|pdf|file|docx|pptx|uploaded|page|notes|report|contract|paper|key points|read/i.test(t);
  if (readyDocs.length || attached.length || scopedSpreadsheet) {
    const chunks = retrieve(text, retrievalScope, 6);
    const conf = confidenceOf(chunks);
    const local = docLocalAnswer(text, { ...req, attachments: spreadsheetScoped ? retrievalScope : attached });
    if (local && (attached.length || scopedSpreadsheet || (docIntent && conf > 0.12))) {
      if (attached.length && !attached.some(hasContent)) return { type: 'local', result: local };
      if (llmReady(req.settings)) {
        const fallbackChunks = scopedSpreadsheet ? retrieve('spreadsheet columns rows', retrievalScope, 5) : attached.length ? retrieve('summary key points', attached, 5) : undefined;
        return { type: 'llm', docChunks: chunks.length ? chunks : fallbackChunks };
      }
      return { type: 'local', result: local };
    }
    if (docIntent && llmReady(req.settings) && (attached.length || scopedSpreadsheet)) {
      const fallbackChunks = scopedSpreadsheet ? retrieve('spreadsheet columns rows', retrievalScope, 5) : retrieve('summary', attached, 5);
      return { type: 'llm', docChunks: chunks.length ? chunks : fallbackChunks };
    }
    if (local && conf >= 0.3) return { type: 'local', result: local };
  }

  if (shouldSearch(text)) {
    try {
      const results = await webSearch(cleanQuery(text), req.settings.search, req.signal);
      if (llmReady(req.settings)) return { type: 'llm', web: results };
      return {
        type: 'local',
        result: {
          markdown: buildSearchMarkdown(cleanQuery(text), results),
          citations: results.slice(0, 4).map((r, i) => ({
            id: `web_${i}`,
            kind: 'web',
            title: r.title,
            url: r.url,
            ref: r.source,
            snippet: truncate(r.snippet, 180),
          })),
          followUps: ['Summarise the top result', 'Compare these sources', 'Search for related news'],
          state: 'searching',
        },
      };
    } catch (err) {
      if (req.signal?.aborted || (err as { name?: string })?.name === 'AbortError') throw err;
      const message = err instanceof Error ? err.message : 'Live search is unavailable right now.';
      return {
        type: 'local',
        result: {
          markdown: `I couldn’t reach the live search index.\n\n**${message}**\n\nYou can retry, or add a full web-search endpoint in **Settings → Web search**. I won’t guess at current information without a verified source.`,
          citations: [],
          followUps: ['Try the search again', 'Open settings'],
          state: 'error',
        },
      };
    }
  }

  if (llmReady(req.settings)) {
    const docChunks = retrieve(text, retrievalScope, 5);
    const fallbackChunks = scopedSpreadsheet ? retrieve('spreadsheet columns rows', retrievalScope, 5) : undefined;
    return { type: 'llm', docChunks: docChunks.length ? docChunks : fallbackChunks };
  }

  // ---------- local fallback: answer from live index when possible ----------
  const capable =
    req.files.length || req.memories.length || req.tasks.length
      ? `\n\n**In your workspace:** ${req.files.length} file${req.files.length === 1 ? '' : 's'} · ${req.memories.length} memory${
          req.memories.length === 1 ? '' : 'ies'
        } · ${req.tasks.filter((x) => !x.done).length} open task${req.tasks.filter((x) => !x.done).length === 1 ? '' : 's'}`
      : '';

  return {
    type: 'local',
    result: {
      markdown: `I’m answering with the **local engine** — the offline, deterministic mode. It reads your files, computes spreadsheets, sets reminders, searches the web and remembers details, but it won’t guess on open-ended questions.

Switch the **Local / Global** control in the header (or **Settings → Runtime**) to route conversation through an AI model — the deployed ECHO server at \`/api\`, or your own OpenAI-compatible endpoint.${capable}`,
      followUps: ['Search the web for this', 'What can you do?', 'Open settings'],
      state: 'error',
    },
  };
}

export const SUGGESTIONS = [
  { label: 'Summarise a document', prompt: 'Summarise my latest uploaded document', icon: 'file' },
  { label: 'Analyse my spreadsheet', prompt: 'Total sales by month', icon: 'chart' },
  { label: 'Search the latest AI news', prompt: 'Search the web for the latest AI news', icon: 'search' },
  { label: 'Plan my day', prompt: 'What are my tasks for today?', icon: 'check' },
  { label: 'Save a memory', prompt: 'Remember that my project submission is on 15 December', icon: 'brain' },
  { label: 'Send a file to my laptop', prompt: 'Send my latest document to my laptop', icon: 'send' },
];

export async function* runEcho(req: EchoRequest): AsyncGenerator<EchoEvent> {
  const text = req.input.trim();
  if (!text && !req.attachments.length) {
    yield { type: 'done' };
    return;
  }

  yield { type: 'state', state: 'thinking' };

  let plan: Plan;
  try {
    plan = await planEcho(req);
  } catch (err) {
    if (req.signal?.aborted || (err as { name?: string })?.name === 'AbortError') {
      yield { type: 'done' };
      return;
    }
    yield { type: 'error', message: err instanceof Error ? err.message : 'Something went wrong while planning that request.' };
    yield { type: 'done' };
    return;
  }

  if (plan.type === 'local') {
    const res = plan.result;
    const isError = res.state === 'error';
    yield { type: 'engine', engine: 'local' };
    if (res.state) yield { type: 'state', state: res.state };
    await sleep(220);
    yield* streamText(res.markdown, res.followUpDelay);
    if (res.chart) yield { type: 'chart', chart: res.chart };
    if (res.citations?.length) yield { type: 'citations', citations: res.citations };
    if (res.followUps?.length) yield { type: 'followUps', items: res.followUps };
    if (res.actions?.length) yield { type: 'actions', actions: res.actions };
    if (isError) yield { type: 'error', message: res.markdown };
    yield { type: 'done' };
    return;
  }

  // ---------- LLM path ----------
  yield { type: 'engine', engine: 'llm' };
  const webChunks = plan.web ?? [];
  const citations: Citation[] = [];
  if (webChunks.length) {
    citations.push(
      ...webChunks.slice(0, 4).map((r, i) => ({
        id: `web_${i}`,
        kind: 'web' as const,
        title: r.title,
        url: r.url,
        ref: r.source,
        snippet: truncate(r.snippet, 180),
      })),
    );
  }
  if (plan.docChunks?.length) citations.push(...citationFrom(plan.docChunks));

  if (webChunks.length) {
    yield { type: 'state', state: 'searching' };
  } else if (plan.docChunks?.length) {
    yield { type: 'state', state: 'analyzing' };
  }

  const scopedHistory = req.spreadsheetId || req.sheet
    ? req.history.filter(
        (message) =>
          message.spreadsheetId === req.spreadsheetId &&
          (!req.sheet || message.sheet?.toLocaleLowerCase() === req.sheet.toLocaleLowerCase()),
      )
    : req.history;
  const history: LlmMessage[] = scopedHistory
    .slice(-12)
    .filter((m) => m.content.trim())
    .map((m) => ({ role: m.role, content: truncate(m.content, 4000) }));

  const messages: LlmMessage[] = [
    { role: 'system', content: buildSystemPrompt(req, { docChunks: plan.docChunks, web: plan.web }) },
    ...history,
    { role: 'user', content: text || 'Summarise the attached file.' },
  ];

  let wrote = false;
  try {
    for await (const delta of streamCompletion({ messages, settings: req.settings, signal: req.signal })) {
      wrote = true;
      yield { type: 'delta', text: delta };
    }
    if (!wrote) yield { type: 'error', message: 'The model returned an empty response. Check the model name in Settings → AI model.' };
    if (citations.length) yield { type: 'citations', citations };
    yield { type: 'followUps', items: ['Explain that in more detail', 'Save the key points to memory', 'What should I do next?'] };
  } catch (err) {
    if ((err as any)?.name === 'AbortError') {
      yield { type: 'done' };
      return;
    }
    const message = err instanceof Error ? err.message : 'The AI model could not be reached.';

    // A cloud outage should never take ECHO down — answer with the local engine and say so.
    let fallback: Plan | null = null;
    try {
      fallback = await planEcho({ ...req, settings: { ...req.settings, mode: 'local' } });
    } catch {
      fallback = null;
    }
    if (fallback && fallback.type === 'local') {
      yield { type: 'engine', engine: 'local' };
      yield { type: 'state', state: 'ready' };
      yield {
        type: 'delta',
        text: `**Global model unreachable — the local engine answered instead.**\n\n_${message}_\n\n`,
      };
      if (fallback.result.state !== 'error') {
        yield* streamText(fallback.result.markdown, fallback.result.followUpDelay);
        if (fallback.result.chart) yield { type: 'chart', chart: fallback.result.chart };
        if (fallback.result.citations?.length) yield { type: 'citations', citations: fallback.result.citations };
        if (fallback.result.followUps?.length) yield { type: 'followUps', items: fallback.result.followUps };
        if (fallback.result.actions?.length) yield { type: 'actions', actions: fallback.result.actions };
      } else {
        yield* streamText(
          'This question needs a model, and the global endpoint is not answering right now. I can still work with your **files, spreadsheets, memory, tasks and live web search** — and every tool keeps running offline.\n\nTo restore conversational answers, add `OPENAI_API_KEY` on the server (or enter your own endpoint and key in **Settings → AI model**), then retry.',
        );
        yield { type: 'followUps', items: ['What can you do?', 'Summarise my latest document', 'Open settings'] };
      }
      yield { type: 'done' };
      return;
    }

    yield {
      type: 'error',
      message: `${message}\n\nECHO could not reach the global model. Use the **Local / Global** selector in the header (or **Settings → Runtime**) to switch to the offline engine — documents, data, reminders, memory and search still work.`,
    };
  }
  yield { type: 'done' };
}

async function* streamText(markdown: string, delay = 8): AsyncGenerator<EchoEvent> {
  const size = Math.max(14, Math.ceil(markdown.length / 90));
  for (let i = 0; i < markdown.length; i += size) {
    yield { type: 'delta', text: markdown.slice(i, i + size) };
    await sleep(delay);
  }
}

/** Deterministic overview used by the Document Intelligence workspace. */
export function documentInsight(file: EchoFile) {
  if (file.kind === 'spreadsheet' && file.sheets?.length) {
    const sheet = file.sheets[0];
    const stats = analyzeTable(sheet);
    return { title: file.name, stats, chunks: chunksOf(file).length };
  }
  return { title: file.name, chunks: chunksOf(file).length };
}
