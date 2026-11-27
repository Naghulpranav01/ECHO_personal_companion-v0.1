import type { PDFPageProxy } from 'pdfjs-dist';
import type { DocPage, EchoFile, EchoFileKind, Settings, SheetTable } from '../types';
import { summarizeText } from './documents';
import { uid } from './utils';
import { getState } from './store';
import { canUseMediaAI, extractImageText, formatDuration, mediaMeta, transcribeMedia } from './media';

const MAX_ROWS = 5000;
const MAX_COLUMNS = 100;
const MAX_SHEET_CELLS = 250_000;
const MAX_PAGES = 400;
const MAX_OCR_PAGES = 12;
const MAX_TEXT = 600_000;
const MAX_ZIP_BYTES = 24 * 1024 * 1024;

const MB = 1024 * 1024;
const LIMITS: Record<EchoFileKind, number> = {
  document: 60 * MB,
  spreadsheet: 40 * MB,
  text: 20 * MB,
  image: 25 * MB,
  audio: 300 * MB,
  video: 500 * MB,
  other: 40 * MB,
};

const AUDIO_EXT = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'aiff', 'aif', 'amr', 'wma', 'mpga']);
const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', '3gp', 'wmv', 'flv', 'ogv']);
const CODE_EXT = new Set([
  'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'java', 'c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'go', 'rs', 'rb', 'php',
  'swift', 'kt', 'kts', 'scala', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'sql', 'css', 'scss', 'less', 'vue', 'svelte',
  'dart', 'lua', 'r', 'pl', 'ex', 'exs', 'erl', 'hs', 'clj', 'fs', 'vb', 'asm', 'dockerfile',
]);
const TEXT_EXT = new Set([
  'txt', 'md', 'markdown', 'json', 'jsonl', 'log', 'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env',
  'srt', 'vtt', 'rtf', 'html', 'htm', 'eml', 'ics', 'ipynb', ...CODE_EXT,
]);
const SPREADSHEET_EXT = new Set(['csv', 'tsv', 'xlsx', 'xls', 'xlsm', 'xlsb', 'ods']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg', 'heic', 'heif', 'tif', 'tiff']);

export function kindFor(name: string, mime = ''): EchoFileKind {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (AUDIO_EXT.has(ext) || mime.startsWith('audio/')) return 'audio';
  if (VIDEO_EXT.has(ext) || mime.startsWith('video/')) return 'video';
  if (SPREADSHEET_EXT.has(ext) || mime.includes('csv') || mime.includes('spreadsheet')) return 'spreadsheet';
  if (IMAGE_EXT.has(ext) || mime.startsWith('image/')) return 'image';
  if (['pdf', 'docx', 'docm', 'pptx', 'pptm', 'odt', 'epub', 'zip'].includes(ext) || /pdf|wordprocessing|presentation|opendocument|epub|zip/i.test(mime)) return 'document';
  if (TEXT_EXT.has(ext) || mime.startsWith('text/') || mime.includes('json') || mime.includes('xml')) return 'text';
  return 'other';
}

const decodeEntities = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

async function unzipBounded(buffer: ArrayBuffer, include: (path: string) => boolean) {
  const { unzipSync } = await import('fflate');
  let entries = 0;
  let expanded = 0;
  const zip = unzipSync(new Uint8Array(buffer), {
    filter: (entry) => {
      if (entry.name.endsWith('/') || !include(entry.name)) return false;
      entries += 1;
      expanded += entry.originalSize;
      return entries <= 1200 && expanded <= MAX_ZIP_BYTES;
    },
  });
  if (!Object.keys(zip).length) throw new Error('This archive has no readable entries within ECHO’s safety limits.');
  return zip;
}

function ensureActive(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
}

function cleanText(text: string) {
  return text
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function htmlToText(raw: string) {
  try {
    const doc = new DOMParser().parseFromString(raw, 'text/html');
    doc.querySelectorAll('script, style, noscript, svg').forEach((el) => el.remove());
    const title = doc.title?.trim();
    const body = cleanText(doc.body?.textContent ?? '');
    return [title, body].filter(Boolean).join('\n\n');
  } catch {
    return cleanText(raw.replace(/<[^>]+>/g, ' '));
  }
}

function rtfToText(raw: string) {
  let text = raw
    .replace(/\\'([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(((Number(n) % 65536) + 65536) % 65536))
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\line/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\{\\\*?[^{}]*\}/g, '')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '');
  text = decodeEntities(text);
  return cleanText(text);
}

function subtitlesToText(raw: string) {
  const text = raw
    .replace(/^WEBVTT.*$/m, '')
    .replace(/\r/g, '')
    .replace(/^\d{1,2}:\d{2}(:\d{2})?[.,]\d{1,3}\s*-->\s*.*$/gm, '')
    .replace(/^\d+$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
  return cleanText(text);
}

function notebookToText(raw: string) {
  try {
    const data = JSON.parse(raw) as { cells?: { cell_type?: string; source?: string[] | string }[] };
    if (!Array.isArray(data.cells)) return cleanText(raw);
    return cleanText(
      data.cells
        .map((cell) => {
          const src = Array.isArray(cell.source) ? cell.source.join('') : String(cell.source ?? '');
          return [`[${cell.cell_type ?? 'cell'}]`, src].join('\n');
        })
        .join('\n\n'),
    );
  } catch {
    return cleanText(raw);
  }
}

async function canvasFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
  if (!blob) throw new Error('The page image could not be created.');
  return new File([blob], name, { type: 'image/jpeg' });
}

async function ocrPdfPage(page: PDFPageProxy, pageNumber: number, settings: Settings, signal?: AbortSignal) {
  const initial = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 1800 / Math.max(initial.width, initial.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  await page.render({ canvasContext: ctx, viewport }).promise;
  const image = await canvasFile(canvas, `pdf-page-${pageNumber}.jpg`);
  const { text } = await extractImageText(image, settings, signal);
  return cleanText(text);
}

async function parsePdf(buffer: ArrayBuffer, settings: Settings, signal?: AbortSignal): Promise<{ pages: DocPage[]; pageCount: number; ocrUsed: boolean; textCapped: boolean }> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise;
  const count = Math.min(doc.numPages, MAX_PAGES);
  const pages: DocPage[] = [];
  let total = 0;
  let textCapped = false;
  let ocrUsed = false;
  let ocrAttempts = 0;
  try {
    for (let i = 1; i <= count; i++) {
      ensureActive(signal);
      const page = await doc.getPage(i);
      try {
        const content = await page.getTextContent();
        let text = '';
        for (const item of content.items) {
          if ('str' in item) {
            text += item.str;
            text += item.hasEOL ? '\n' : ' ';
          }
        }
        text = cleanText(text);
        if (!text && canUseMediaAI(settings) && ocrAttempts < MAX_OCR_PAGES) {
          ocrAttempts += 1;
          try {
            text = await ocrPdfPage(page, i, settings, signal);
            if (text) ocrUsed = true;
          } catch (err) {
            if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
            text = '';
          }
        }
        if (total + text.length > MAX_TEXT) {
          text = text.slice(0, Math.max(0, MAX_TEXT - total));
          textCapped = true;
        }
        total += text.length;
        pages.push({ page: i, text });
        if (textCapped) break;
      } finally {
        page.cleanup();
      }
    }
  } finally {
    await doc.destroy();
  }
  return { pages, pageCount: doc.numPages, ocrUsed, textCapped };
}

async function parseOffice(buffer: ArrayBuffer, ext: 'docx' | 'pptx'): Promise<DocPage[]> {
  const { strFromU8 } = await import('fflate');
  const zip = await unzipBounded(buffer, (path) =>
    ext === 'docx'
      ? /^word\/(document|header\d+|footer\d+|footnotes|endnotes|comments)\.xml$/.test(path)
      : /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/.test(path),
  );
  if (ext === 'docx') {
    const entry = zip['word/document.xml'];
    if (!entry) throw new Error('This .docx file has no readable document body.');
    const readXml = (path: string) => {
      const raw = zip[path];
      if (!raw) return '';
      return cleanText(
        decodeEntities(
          strFromU8(raw)
            .replace(/<w:tab[^>]*\/>/g, '\t')
            .replace(/<w:br[^>]*\/>/g, '\n')
            .replace(/<\/w:tc>/g, '\t')
            .replace(/<\/w:tr>/g, '\n')
            .replace(/<\/w:p>/g, '\n')
            .replace(/<[^>]+>/g, ''),
        ),
      );
    };
    const extras = Object.keys(zip)
      .filter((path) => path !== 'word/document.xml')
      .sort()
      .map((path) => `[${path.replace('word/', '').replace('.xml', '')}]\n${readXml(path)}`)
      .filter((text) => text.length > 2);
    return [{ page: 1, text: cleanText([readXml('word/document.xml'), ...extras].join('\n\n')) }];
  }
  const slides = Object.keys(zip)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
    .sort((a, b) => Number(a.match(/(\d+)/)?.[1] ?? 0) - Number(b.match(/(\d+)/)?.[1] ?? 0));
  if (!slides.length) throw new Error('No readable slides were found in this presentation.');
  return slides.map((key, i) => {
    const number = Number(key.match(/(\d+)/)?.[1] ?? i + 1);
    const xml = strFromU8(zip[key]);
    const text = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeEntities(m[1])).join('\n');
    const notes = zip[`ppt/notesSlides/notesSlide${number}.xml`];
    const notesText = notes
      ? [...strFromU8(notes).matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeEntities(m[1])).join('\n')
      : '';
    return { page: i + 1, text: cleanText([text, notesText ? `[Speaker notes]\n${notesText}` : ''].join('\n\n')) };
  });
}

async function parseOdt(buffer: ArrayBuffer): Promise<DocPage[]> {
  const { strFromU8 } = await import('fflate');
  const zip = await unzipBounded(buffer, (path) => path === 'content.xml');
  const entry = zip['content.xml'];
  if (!entry) throw new Error('This .odt file has no readable content.');
  const xml = decodeEntities(
    strFromU8(entry)
      .replace(/<text:tab[^>]*\/>/g, '\t')
      .replace(/<text:line-break[^>]*\/>/g, '\n')
      .replace(/<\/table:table-cell>/g, '\t')
      .replace(/<\/(text:p|text:h|table:table-row)>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  );
  return [{ page: 1, text: cleanText(xml) }];
}

async function parseEpub(buffer: ArrayBuffer): Promise<{ pages: DocPage[]; total: number }> {
  const { strFromU8 } = await import('fflate');
  const zip = await unzipBounded(
    buffer,
    (path) => path === 'META-INF/container.xml' || /\.(x?html?|opf)$/i.test(path),
  );
  const fallback = Object.keys(zip)
    .filter((key) => /\.(x?html?)$/i.test(key))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  let ordered = fallback;
  const container = zip['META-INF/container.xml'];
  if (container) {
    try {
      const xml = new DOMParser().parseFromString(strFromU8(container), 'application/xml');
      const rootfile = [...xml.getElementsByTagNameNS('*', 'rootfile')].find((node) => node.getAttribute('media-type') === 'application/oebps-package');
      const opfPath = rootfile?.getAttribute('full-path') || '';
      const opf = zip[opfPath];
      if (opf) {
        const manifestXml = new DOMParser().parseFromString(strFromU8(opf), 'application/xml');
        const manifest = new Map<string, string>();
        for (const node of [...manifestXml.getElementsByTagNameNS('*', 'item')]) {
          const id = node.getAttribute('id');
          if (id) manifest.set(id, node.getAttribute('href') || '');
        }
        ordered = [...manifestXml.getElementsByTagNameNS('*', 'itemref')]
          .map((node) => {
            const href = manifest.get(node.getAttribute('idref') || '');
            if (!href) return '';
            try {
              return decodeURIComponent(new URL(href, `https://echo.local/${opfPath}`).pathname.slice(1));
            } catch {
              return '';
            }
          })
          .filter((key) => key && zip[key]);
        if (!ordered.length) ordered = fallback;
      }
    } catch {
      ordered = fallback;
    }
  }
  if (!ordered.length) throw new Error('No readable chapters were found in this EPUB.');
  const total = ordered.length;
  return {
    pages: ordered.slice(0, MAX_PAGES).map((key, i) => ({ page: i + 1, text: cleanText(htmlToText(strFromU8(zip[key]))) })),
    total,
  };
}

async function parseZip(buffer: ArrayBuffer): Promise<{ pages: DocPage[]; note?: string }> {
  const { strFromU8 } = await import('fflate');
  const zip = await unzipBounded(buffer, (path) => TEXT_EXT.has(path.split('.').pop()?.toLowerCase() ?? ''));
  const pages: DocPage[] = [];
  let total = 0;
  let capped = false;
  for (const [entryPath, bytes] of Object.entries(zip)) {
    if (pages.length >= 60 || total >= MAX_TEXT) {
      capped = true;
      break;
    }
    const ext = entryPath.split('.').pop()?.toLowerCase() ?? '';
    const raw = strFromU8(bytes);
    const sliced = raw.slice(0, 200_000);
    if (sliced.length < raw.length) capped = true;
    const text = ext === 'html' || ext === 'htm' ? htmlToText(sliced) : cleanText(sliced);
    if (!text) continue;
    const remaining = MAX_TEXT - total;
    const content = text.length > remaining ? text.slice(0, remaining) : text;
    if (content.length < text.length) capped = true;
    total += content.length;
    pages.push({ page: pages.length + 1, text: `### ${entryPath}\n\n${content}` });
  }
  if (!pages.length) throw new Error('This ZIP contains no readable text files. Upload a document directly, or extract the text first.');
  return { pages, note: capped ? 'ZIP extraction was limited to 60 text entries, 200,000 characters per entry and 600,000 characters total.' : undefined };
}

type RawRow = (string | number | boolean | Date | null | undefined)[];

function normalizeSheet(name: string, raw: RawRow[], totalRows: number, uncachedFormulas: number): SheetTable | null {
  const cleanRows = raw.filter((r) => r && r.some((c) => c !== null && c !== undefined && String(c).trim() !== ''));
  if (!cleanRows.length) return null;
  const first = cleanRows[0];
  const headerCount = first.length;
  const headers: string[] = [];
  for (let c = 0; c < headerCount; c++) {
    let h = first[c] === null || first[c] === undefined ? '' : String(first[c]).trim();
    if (!h) h = `Column ${c + 1}`;
    let unique = h;
    let n = 2;
    while (headers.includes(unique)) unique = `${h} (${n++})`;
    headers.push(unique);
  }
  const rows = cleanRows.slice(1, MAX_ROWS + 1).map((r) => {
    const out: (string | number | null)[] = [];
    for (let c = 0; c < headers.length; c++) {
      const v = r[c];
      if (v === null || v === undefined || v === '') out.push(null);
      else if (v instanceof Date) out.push(v.toISOString().slice(0, 10));
      else if (typeof v === 'number' || typeof v === 'boolean') out.push(typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v);
      else out.push(String(v).trim());
    }
    return out;
  });
  return { name, headers, rows, totalRows, truncated: totalRows > MAX_ROWS, uncachedFormulas };
}

function xmlAttribute(node: Element, localName: string) {
  for (const attribute of Array.from(node.attributes)) {
    if (attribute.localName === localName || attribute.name === localName) return attribute.value;
  }
  return null;
}

function repeatedCount(node: Element, fallback = 1) {
  const value = Number(xmlAttribute(node, 'number-rows-repeated') ?? xmlAttribute(node, 'number-columns-repeated'));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

async function parseOds(buffer: ArrayBuffer): Promise<SheetTable[]> {
  const { strFromU8 } = await import('fflate');
  const zip = await unzipBounded(buffer, (path) => path === 'content.xml');
  const raw = zip['content.xml'];
  if (!raw) throw new Error('This .ods file has no readable spreadsheet content.');
  const doc = new DOMParser().parseFromString(strFromU8(raw), 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('This .ods spreadsheet contains invalid XML.');
  const tables: SheetTable[] = [];
  for (const table of Array.from(doc.getElementsByTagNameNS('*', 'table'))) {
    const name = xmlAttribute(table, 'name') || `Sheet ${tables.length + 1}`;
    const rows: RawRow[] = [];
    let width = 0;
    let totalRows = 0;
    let uncachedFormulas = 0;
    let cellCount = 0;
    let columnsCapped = false;
    for (const rowNode of Array.from(table.getElementsByTagNameNS('*', 'table-row'))) {
      const repeat = repeatedCount(rowNode);
      totalRows += repeat;
      const row: RawRow = [];
      for (const cell of Array.from(rowNode.getElementsByTagNameNS('*', 'table-cell'))) {
        const columnsRepeated = Math.min(repeatedCount(cell), MAX_COLUMNS - row.length);
        if (columnsRepeated <= 0) {
          columnsCapped = true;
          break;
        }
        const type = xmlAttribute(cell, 'value-type');
        const formula = xmlAttribute(cell, 'formula');
        const rawValue = xmlAttribute(cell, 'value') ?? xmlAttribute(cell, 'string-value') ?? xmlAttribute(cell, 'boolean-value') ?? xmlAttribute(cell, 'date-value') ?? xmlAttribute(cell, 'time-value');
        const text = cleanText(cell.textContent ?? '');
        let value: RawRow[number] = null;
        if (type === 'float' || type === 'currency' || type === 'percentage') {
          const numeric = Number(rawValue);
          value = rawValue !== null && Number.isFinite(numeric) ? numeric : text || null;
        } else if (type === 'boolean') {
          value = rawValue === 'true' || text.toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
        } else if (type !== 'void' && (text || rawValue)) {
          value = text || rawValue;
        }
        if (formula && rawValue === null) uncachedFormulas += columnsRepeated;
        for (let i = 0; i < columnsRepeated; i += 1) row.push(value);
        cellCount += columnsRepeated;
        if (cellCount >= MAX_SHEET_CELLS) break;
      }
      width = Math.max(width, row.length);
      if (row.some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== '')) {
        const remaining = MAX_ROWS + 1 - rows.length;
        if (remaining <= 0) break;
        const copies = Math.min(repeat, remaining);
        for (let i = 0; i < copies; i += 1) rows.push([...row]);
      }
      if (cellCount >= MAX_SHEET_CELLS || rows.length > MAX_ROWS) break;
    }
    const normalizedRows = rows.map((row) => [...row, ...Array(Math.max(0, width - row.length)).fill(null)]);
    const tableData = normalizeSheet(name, normalizedRows, totalRows, uncachedFormulas);
    if (tableData) {
      tableData.truncated = Boolean(tableData.truncated || totalRows > MAX_ROWS + 1 || cellCount >= MAX_SHEET_CELLS || columnsCapped);
      tables.push(tableData);
    }
  }
  if (!tables.length) throw new Error('No data rows were found in this .ods spreadsheet.');
  return tables;
}

async function parseSheetFile(buffer: ArrayBuffer, name: string): Promise<SheetTable[]> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(new Uint8Array(buffer), { type: 'array', cellDates: true, sheetRows: MAX_ROWS + 1 });
  const tables: SheetTable[] = [];
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws?.['!ref']) continue;
    const range = XLSX.utils.decode_range(ws['!ref']);
    const columns = Math.max(1, range.e.c - range.s.c + 1);
    const endColumn = Math.min(range.e.c, range.s.c + MAX_COLUMNS - 1);
    const endRow = Math.min(range.e.r, range.s.r + MAX_ROWS, range.s.r + Math.floor(MAX_SHEET_CELLS / Math.min(columns, MAX_COLUMNS)) - 1);
    const raw = XLSX.utils.sheet_to_json<RawRow>(ws, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: false,
      range: { s: { r: range.s.r, c: range.s.c }, e: { r: endRow, c: endColumn } },
    });
    let uncachedFormulas = 0;
    for (const [address, cell] of Object.entries(ws)) {
      if (!/^[A-Z]+\d+$/.test(address) || !cell || typeof cell !== 'object') continue;
      if ('f' in cell && !('v' in cell)) uncachedFormulas += 1;
    }
    const totalRows = Math.max(0, range.e.r - range.s.r);
    const table = normalizeSheet(sheetName, raw, totalRows, uncachedFormulas);
    if (table) {
      table.truncated = Boolean(table.truncated || endRow < range.e.r || columns > MAX_COLUMNS);
      tables.push(table);
    }
  }
  if (!tables.length) throw new Error(`No data rows were found in ${name}.`);
  return tables;
}

async function imageThumb(file: File): Promise<{ thumb?: string; text?: string }> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 420 / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return {};
    ctx.drawImage(bitmap, 0, 0, w, h);
    const thumb = canvas.toDataURL('image/jpeg', 0.72);
    const dims = `${bitmap.width}×${bitmap.height}px`;
    bitmap.close?.();
    return { thumb, text: `Image ${file.name}, ${dims}.` };
  } catch {
    return {};
  }
}

function previewUrlOf(file: File) {
  try {
    return URL.createObjectURL(file);
  } catch {
    return undefined;
  }
}

const mediaSummary = (file: EchoFile) =>
  [
    `${file.kind === 'video' ? 'Video' : 'Audio'} · ${(file.size / MB).toFixed(1)} MB`,
    file.duration ? `${formatDuration(file.duration)} long` : '',
  ]
    .filter(Boolean)
    .join(' · ');

export async function parseFile(file: File, signal?: AbortSignal): Promise<EchoFile> {
  ensureActive(signal);
  const kind = kindFor(file.name, file.type);
  const base: EchoFile = {
    id: uid('file'),
    name: file.name,
    size: file.size,
    mime: file.type,
    kind,
    addedAt: new Date().toISOString(),
    status: 'processing',
    source: 'upload',
  };

  const limit = LIMITS[kind];
  if (file.size > limit) {
    return {
      ...base,
      status: 'error',
      error: `This file is ${(file.size / MB).toFixed(1)} MB. ${kind === 'video' || kind === 'audio' ? 'Media' : 'Files'} are limited to ${Math.round(limit / MB)} MB here.`,
    };
  }

  const settings = getState().settings;

  try {
    if (kind === 'image') {
      const { thumb } = await imageThumb(file);
      const ready: EchoFile = {
        ...base,
        status: 'ready',
        thumb,
        previewUrl: previewUrlOf(file),
        summary: thumb ? 'Image preview ready. Text has not been extracted.' : 'Image stored locally, but this browser could not create a preview.',
        keyPoints: [thumb ? 'Preview generated from your uploaded image.' : 'The image codec may not be supported by this browser.'],
        words: 0,
      };
      if (canUseMediaAI(settings)) {
        try {
          const { text } = await extractImageText(file, settings, signal);
          if (text) {
            const { summary, keyPoints, words } = summarizeText(text, 6);
            return {
              ...ready,
              text,
              pages: [{ page: 1, text }],
              pageCount: 1,
              summary: summary || text.slice(0, 400),
              keyPoints,
              words,
              extractedBy: 'vision',
            };
          }
        } catch (err) {
          if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
          const message = err instanceof Error ? err.message : 'The vision model could not read this image.';
          return {
            ...ready,
            summary: `${thumb ? 'Preview ready' : 'Image stored'}, but text extraction failed. ${message}`,
            keyPoints: ['Switch to Global AI with a working model key and upload again to read the image.'],
          };
        }
      }
      return {
        ...ready,
        summary: `${thumb ? 'Preview ready' : 'Image stored'}. Text recognition (OCR) and visual description run through a vision model — switch Runtime to Global AI and upload again to read this image.`,
        keyPoints: ['No image content leaves this browser in Local mode.'],
      };
    }

    if (kind === 'audio' || kind === 'video') {
      let meta: { duration?: number; thumb?: string } = {};
      try {
        meta = await mediaMeta(file);
      } catch {
        meta = {};
      }
      const mediaFile: EchoFile = {
        ...base,
        status: 'ready',
        duration: meta.duration,
        thumb: meta.thumb,
        previewUrl: previewUrlOf(file),
        summary: `${mediaSummary({ ...base, duration: meta.duration })}. ${meta.duration || meta.thumb ? 'Local metadata/preview available.' : 'This browser could not decode the media metadata.'}`,
        words: 0,
      };

      if (canUseMediaAI(settings)) {
        try {
          const { text } = await transcribeMedia(file, settings, signal);
          const clean = cleanText(text);
          if (!clean) throw new Error('No speech was detected in this file.');
          const pages = [{ page: 1, text: clean }];
          const { summary, keyPoints, words } = summarizeText(clean, 6);
          return {
            ...mediaFile,
            text: clean,
            pages,
            pageCount: 1,
            summary: summary || clean.slice(0, 400),
            keyPoints,
            words,
            extractedBy: 'whisper',
          };
        } catch (err) {
          if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
          const message = err instanceof Error ? err.message : 'The speech model could not transcribe this file.';
          return {
            ...mediaFile,
            summary: `${mediaSummary({ ...base, duration: meta.duration })}. Speech-to-text failed: ${message}`,
            keyPoints: [
              meta.duration || meta.thumb ? 'Available metadata and preview were extracted locally.' : 'The file was stored, but media metadata could not be decoded.',
              'Convert or trim the file, then upload again to transcribe it.',
            ],
          };
        }
      }

      return {
        ...mediaFile,
        summary: `${mediaSummary({ ...base, duration: meta.duration })}. ${
          meta.duration || meta.thumb ? (kind === 'video' ? 'Poster frame' : 'Audio metadata') + ' extracted locally.' : 'Media metadata could not be decoded by this browser.'
        } Speech-to-text needs Global AI.`,
        keyPoints: [
          'Switch Runtime to Global AI with a model key, then upload again to transcribe speech.',
          'Local mode never uploads your recording anywhere.',
        ],
      };
    }

    if (kind === 'spreadsheet') {
      const buffer = await file.arrayBuffer();
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      const sheets = ext === 'ods' || file.type.toLowerCase().includes('opendocument.spreadsheet')
        ? await parseOds(buffer)
        : await parseSheetFile(buffer, file.name);
      const totalRows = sheets.reduce((a, s) => a + s.rows.length, 0);
      const summary = sheets
        .map(
          (s) =>
            `**${s.name}** — ${s.rows.length.toLocaleString()} rows × ${s.headers.length} columns (${s.headers.slice(0, 6).join(', ')}${s.headers.length > 6 ? ', …' : ''})`,
        )
        .join('\n');
      const notes = [
        sheets.some((s) => s.truncated) ? 'Some sheets were limited to 5,000 rows, 100 columns or 250,000 cells.' : '',
        sheets.some((s) => (s.uncachedFormulas ?? 0) > 0) ? 'Some formulas have no cached result. ECHO reads cached values but does not calculate formulas.' : '',
      ].filter(Boolean);
      return {
        ...base,
        status: 'ready',
        sheets,
        summary: `${sheets.length} sheet${sheets.length > 1 ? 's' : ''} · ${totalRows.toLocaleString()} data rows\n\n${summary}`,
        keyPoints: [...sheets.slice(0, 4).map((s) => `${s.name}: ${s.rows.length} rows`), ...notes],
        words: totalRows,
        extractedBy: 'local',
        extractionNote: notes.join(' ') || undefined,
      };
    }

    let pages: DocPage[] = [];
    let pageCount = 0;
    let extractionNote = '';
    let extractedBy: EchoFile['extractedBy'] = 'local';
    const mime = file.type.toLowerCase();
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

    if (ext === 'pdf' || mime.includes('pdf')) {
      const res = await parsePdf(await file.arrayBuffer(), settings, signal);
      pages = res.pages;
      pageCount = res.pageCount;
      if (res.ocrUsed) {
        extractedBy = 'vision';
        extractionNote = 'Selectable PDF text was read locally; up to 12 image-only pages were read with Global vision OCR.';
      }
      if (pages.length < pageCount || res.textCapped) {
        extractionNote = `${extractionNote} Parsed ${pages.length} of ${pageCount} pages, capped at 400 pages or 600,000 characters.`.trim();
      }
    } else if (ext === 'docx' || ext === 'docm' || mime.includes('wordprocessingml')) {
      pages = await parseOffice(await file.arrayBuffer(), 'docx');
      pageCount = pages.length;
    } else if (ext === 'pptx' || ext === 'pptm' || mime.includes('presentationml')) {
      pages = await parseOffice(await file.arrayBuffer(), 'pptx');
      pageCount = pages.length;
    } else if (ext === 'odt' || mime.includes('opendocument.text')) {
      pages = await parseOdt(await file.arrayBuffer());
      pageCount = pages.length;
    } else if (ext === 'epub' || mime.includes('epub')) {
      const res = await parseEpub(await file.arrayBuffer());
      pages = res.pages;
      pageCount = res.total;
      if (pages.length < pageCount) extractionNote = `Parsed ${pages.length} of ${pageCount} chapters; ECHO caps EPUB extraction at 400 chapters.`;
    } else if (ext === 'zip' || mime.includes('zip')) {
      const res = await parseZip(await file.arrayBuffer());
      pages = res.pages;
      pageCount = pages.length;
      extractionNote = res.note ?? '';
    } else if (ext === 'html' || ext === 'htm' || mime.includes('html')) {
      pages = [{ page: 1, text: htmlToText(await file.text()) }];
      pageCount = 1;
    } else if (ext === 'rtf' || mime.includes('rtf')) {
      pages = [{ page: 1, text: rtfToText(await file.text()) }];
      pageCount = 1;
    } else if (ext === 'srt' || ext === 'vtt') {
      pages = [{ page: 1, text: subtitlesToText(await file.text()) }];
      pageCount = 1;
    } else if (ext === 'ipynb') {
      pages = [{ page: 1, text: notebookToText(await file.text()) }];
      pageCount = 1;
    } else if (kind === 'text') {
      const raw = await file.text();
      if (raw.length > MAX_TEXT) extractionNote = 'Text was limited to the first 600,000 characters.';
      pages = [{ page: 1, text: cleanText(raw.slice(0, MAX_TEXT)) }];
      pageCount = 1;
    } else {
      return {
        ...base,
        status: 'error',
        error: `This ${ext ? `.${ext}` : ''} format is not supported by the browser parser. Save it as PDF, DOCX, PPTX, XLSX, ODT, EPUB, TXT or a supported media file and upload again.`,
      };
    }

    let used = 0;
    pages = pages.map((page) => {
      const text = page.text.slice(0, Math.max(0, MAX_TEXT - used));
      if (text.length < page.text.length) extractionNote = `${extractionNote} Extracted text was capped at 600,000 characters.`.trim();
      used += text.length;
      return { ...page, text };
    });
    const fullText = pages.map((p) => p.text).join('\n\n').trim();
    if (!fullText) {
      return {
        ...base,
        status: 'error',
        error:
          kind === 'document'
            ? canUseMediaAI(settings)
              ? 'No selectable text was found, and Global vision OCR could not read the page images. Try a clearer scan or a text-based PDF.'
              : 'No selectable text was found. This looks like a scanned document — switch to Global AI to try vision OCR, or export its pages as images.'
            : 'This file contains no readable text.',
      };
    }
    ensureActive(signal);
    const { summary, keyPoints, words } = summarizeText(fullText, 6);
    return {
      ...base,
      status: 'ready',
      pages,
      pageCount: pageCount || pages.length,
      text: fullText,
      summary: summary || 'Text extracted, but no summary could be generated.',
      keyPoints,
      words,
      extractedBy,
      extractionNote: extractionNote || undefined,
    };
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
    const message = err instanceof Error ? err.message : 'This file could not be processed.';
    return { ...base, status: 'error', error: message };
  }
}

export function acceptString() {
  const exts = [
    'pdf', 'docx', 'docm', 'pptx', 'pptm', 'odt', 'epub',
    'txt', 'md', 'markdown', 'json', 'jsonl', 'log', 'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env',
    'html', 'htm', 'rtf', 'srt', 'vtt', 'eml', 'ics', 'ipynb', 'zip',
    'csv', 'tsv', 'xlsx', 'xls', 'xlsm', 'xlsb', 'ods',
    ...CODE_EXT,
    'mp3', 'mpga', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'aiff', 'aif', 'amr', 'wma',
    'mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', '3gp', 'wmv', 'flv', 'ogv',
    'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg', 'tif', 'tiff', 'heic', 'heif',
  ];
  return Array.from(new Set(exts)).map((e) => `.${e}`).join(',');
}

export const SUPPORTED_TYPES = [
  'PDF', 'DOCX', 'PPTX', 'XLSX', 'XLS', 'ODS', 'CSV', 'TXT', 'MD', 'HTML', 'EPUB', 'ODT', 'ZIP',
  'MP3', 'WAV', 'M4A', 'MP4', 'MOV', 'WEBM', 'PNG', 'JPG',
];
