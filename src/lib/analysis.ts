import type { ChartSpec, EchoFile, SheetTable } from '../types';
import { tokenize } from './documents';

export type ColumnType = 'number' | 'date' | 'text' | 'boolean';

export type ColumnStat = {
  name: string;
  index: number;
  type: ColumnType;
  count: number;
  missing: number;
  unique: number;
  sum?: number;
  mean?: number;
  median?: number;
  min?: number;
  max?: number;
  std?: number;
  minDate?: string;
  maxDate?: string;
  topValues: { value: string; count: number }[];
};

export type SheetStats = {
  rows: number;
  cols: number;
  missing: number;
  duplicates: number;
  columns: ColumnStat[];
};

export type DataAnswer = {
  title: string;
  markdown: string;
  chart?: ChartSpec;
  confidence: number;
  source: { file: string; sheet: string; columns: string[] };
};

export type DataInspectionKind = 'missing' | 'duplicates' | 'outliers';

const isBlank = (v: unknown) => v === null || v === undefined || String(v).trim() === '';

const rowKey = (row: (string | number | null)[]) => row.map((v) => (isBlank(v) ? '' : String(v))).join('\u0001');

const markdownCell = (value: unknown) => String(value ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');

function quantile(sorted: number[], fraction: number) {
  if (!sorted.length) return 0;
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

export function getAnalysisWarnings(file: EchoFile, sheet: SheetTable): string[] {
  const warnings: string[] = [];
  const extractionNote = file.extractionNote?.trim();
  if (extractionNote) warnings.push(`File extraction note: ${extractionNote}`);
  if (sheet.truncated) {
    const extracted = sheet.rows.length.toLocaleString();
    const total = Math.max(sheet.totalRows ?? 0, sheet.rows.length).toLocaleString();
    warnings.push(
      `Sheet “${sheet.name}” is truncated: ${extracted} data row${sheet.rows.length === 1 ? '' : 's'} extracted${sheet.totalRows && sheet.totalRows > sheet.rows.length ? ` of ${total} reported` : ''}. Omitted rows or columns are excluded from every calculation and chart.`,
    );
  }
  if ((sheet.uncachedFormulas ?? 0) > 0) {
    warnings.push(
      `${sheet.uncachedFormulas} formula cell${sheet.uncachedFormulas === 1 ? ' has' : 's have'} no cached result and ${sheet.uncachedFormulas === 1 ? 'was' : 'were'} not evaluated. Affected cells may be blank and are excluded from numeric calculations.`,
    );
  }
  return [...new Set(warnings)];
}

function withAnalysisWarnings(file: EchoFile, sheet: SheetTable, markdown: string) {
  const warnings = getAnalysisWarnings(file, sheet);
  return warnings.length ? `${markdown}\n\n> **Analysis limits:** ${warnings.join(' ')}` : markdown;
}

export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s);
  s = s.replace(/[()]/g, '').replace(/[₹$€£,\s]/g, '').replace(/%$/, '');
  if (!/^[-+]?\d*\.?\d+([eE][-+]?\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

const MONTH_RE = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;

export function toDate(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (s.length < 5) return null;
  const hasYear = /\b(19|20)\d{2}\b/.test(s);
  const hasSep = /\d{1,2}[/\-.]\d{1,2}([/\-.]\d{2,4})?/.test(s);
  if (!hasYear && !(hasSep && MONTH_RE.test(s))) return null;
  if (!hasYear && !MONTH_RE.test(s) && !/^\d{4}-\d{2}/.test(s)) return null;
  const d = new Date(s.length === 7 ? `${s}-01` : s);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  if (y < 1970 || y > 2100) return null;
  return d;
}

function detectType(values: unknown[]): ColumnType {
  const sample = values.filter((v) => !isBlank(v)).slice(0, 240);
  if (!sample.length) return 'text';
  const nums = sample.filter((v) => toNumber(v) !== null).length;
  if (nums / sample.length >= 0.8) return 'number';
  const dates = sample.filter((v) => toDate(v) !== null).length;
  if (dates / sample.length >= 0.8) return 'date';
  const bools = sample.filter((v) => /^(true|false|yes|no|y|n)$/i.test(String(v).trim())).length;
  if (bools / sample.length >= 0.9) return 'boolean';
  return 'text';
}

function median(nums: number[]) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function analyzeTable(sheet: SheetTable): SheetStats {
  const { headers, rows } = sheet;
  const columns: ColumnStat[] = headers.map((name, index) => {
    const values = rows.map((r) => r[index]);
    const present = values.filter((v) => !isBlank(v));
    const type = detectType(present);
    const stat: ColumnStat = {
      name,
      index,
      type,
      count: present.length,
      missing: values.length - present.length,
      unique: new Set(present.map((v) => String(v))).size,
      topValues: [],
    };
    if (type === 'number') {
      const nums = present.map(toNumber).filter((n): n is number => n !== null);
      if (nums.length) {
        stat.sum = nums.reduce((a, b) => a + b, 0);
        stat.mean = stat.sum / nums.length;
        stat.median = median(nums);
        stat.min = Math.min(...nums);
        stat.max = Math.max(...nums);
        const variance = nums.reduce((a, b) => a + (b - stat.mean!) ** 2, 0) / nums.length;
        stat.std = Math.sqrt(variance);
      }
    } else if (type === 'date') {
      const dates = present.map(toDate).filter((d): d is Date => d !== null).sort((a, b) => a.getTime() - b.getTime());
      if (dates.length) {
        stat.minDate = dates[0].toISOString().slice(0, 10);
        stat.maxDate = dates[dates.length - 1].toISOString().slice(0, 10);
      }
    }
    const counts = new Map<string, number>();
    present.forEach((v) => {
      const k = String(v);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    });
    stat.topValues = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([value, count]) => ({ value, count }));
    return stat;
  });

  const seen = new Map<string, number>();
  let duplicates = 0;
  for (const r of rows) {
    const key = rowKey(r);
    const c = seen.get(key) ?? 0;
    if (c > 0) duplicates++;
    seen.set(key, c + 1);
  }

  return {
    rows: rows.length,
    cols: headers.length,
    missing: columns.reduce((a, c) => a + c.missing, 0),
    duplicates,
    columns,
  };
}

export function fmtNumber(n: number, digits?: number) {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (digits !== undefined) return n.toLocaleString('en-IN', { maximumFractionDigits: digits });
  if (abs >= 1000) return n.toLocaleString('en-IN', { maximumFractionDigits: abs >= 100000 ? 0 : 2 });
  if (Number.isInteger(n)) return n.toLocaleString('en-IN');
  return n.toLocaleString('en-IN', { maximumFractionDigits: 3 });
}

function matchHeader(query: string, header: string) {
  const q = ` ${query.toLowerCase().replace(/[^a-z0-9\u0900-\u097F\u0B80-\u0BFF]+/g, ' ')} `;
  const h = header.toLowerCase().replace(/[^a-z0-9\u0900-\u097F\u0B80-\u0BFF]+/g, ' ').trim();
  if (!h) return 0;
  if (q.includes(` ${h} `)) return 3;
  const hTokens = h.split(/\s+/).filter((t) => t.length > 2);
  if (hTokens.length && hTokens.every((t) => q.includes(` ${t} `))) return 2;
  const qTokens = new Set(tokenize(query));
  const hStems = tokenize(h);
  const hits = hStems.filter((t) => qTokens.has(t)).length;
  if (hits) return 0.8 + hits / Math.max(hStems.length, 1);
  return 0;
}

const MEASURE_HINT = /(revenue|sales|amount|total|price|cost|profit|salary|income|budget|spend|qty|quantity|count|score|marks|units|value|rate|balance|expense)/i;
const DATE_HINT = /(date|month|year|day|period|time|quarter)/i;

function toMonthKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(key: string) {
  const [y, m] = key.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
}

type Verb = 'sum' | 'mean' | 'max' | 'min' | 'median' | 'count' | 'unique';

function detectVerb(q: string): Verb | null {
  if (/\b(average|avg|mean)\b/i.test(q)) return 'mean';
  if (/\b(median)\b/i.test(q)) return 'median';
  if (/\b(total|sum|add up|combined|overall)\b/i.test(q)) return 'sum';
  if (/\b(highest|maximum|max|top|best|most|largest|peak|leading|winner)\b/i.test(q)) return 'max';
  if (/\b(lowest|minimum|min|least|smallest|worst|bottom)\b/i.test(q)) return 'min';
  if (/\b(how many|count|number of|unique|distinct|duplicates)\b/i.test(q)) return 'count';
  return null;
}

export function detectDataInspection(query: string): DataInspectionKind | null {
  if (/\b(outliers?|anomal(?:y|ies)|unusual values?)\b/i.test(query)) return 'outliers';
  if (/\b(duplicates?|duplicate rows?|repeated rows?)\b/i.test(query)) return 'duplicates';
  if (/\b(missing values?|missing cells?|blank cells?|empty cells?|nulls?)\b/i.test(query)) return 'missing';
  return null;
}

export function inspectMissingValues(file: EchoFile, sheet: SheetTable): DataAnswer {
  const stats = analyzeTable(sheet);
  const missingCols = stats.columns.filter((c) => c.missing > 0);
  const markdown = missingCols.length
    ? `**${stats.missing.toLocaleString()} missing cells** across ${missingCols.length} column${missingCols.length === 1 ? '' : 's'} in **${sheet.name}**:\n\n| Column | Missing | Rows analysed | Missing share |\n| --- | ---: | ---: | ---: |\n${missingCols
        .map(
          (c) =>
            `| ${markdownCell(c.name)} | ${c.missing.toLocaleString()} | ${stats.rows.toLocaleString()} | ${((c.missing / Math.max(stats.rows, 1)) * 100).toFixed(1)}% |`,
        )
        .join('\n')}`
    : `No missing values found in **${sheet.name}** across ${stats.rows.toLocaleString()} analysed row${stats.rows === 1 ? '' : 's'}.`;
  return {
    title: 'Missing values',
    markdown: withAnalysisWarnings(file, sheet, markdown),
    chart: missingCols.length
      ? {
          type: 'bar',
          labels: missingCols.slice(0, 10).map((c) => c.name),
          series: [{ name: 'Missing cells', values: missingCols.slice(0, 10).map((c) => c.missing) }],
        }
      : undefined,
    confidence: 1,
    source: { file: file.name, sheet: sheet.name, columns: missingCols.length ? missingCols.map((c) => c.name) : sheet.headers },
  };
}

export function inspectDuplicateRows(file: EchoFile, sheet: SheetTable): DataAnswer {
  const groups = new Map<string, { rowNumbers: number[]; preview: string }>();
  sheet.rows.forEach((row, index) => {
    const key = rowKey(row);
    const group = groups.get(key);
    if (group) group.rowNumbers.push(index);
    else {
      const preview = sheet.headers
        .map((header, columnIndex) => `${header}: ${isBlank(row[columnIndex]) ? '(blank)' : String(row[columnIndex])}`)
        .join(' · ');
      groups.set(key, { rowNumbers: [index], preview: preview.slice(0, 240) });
    }
  });
  const repeated = [...groups.values()].filter((group) => group.rowNumbers.length > 1);
  const duplicateCount = repeated.reduce((total, group) => total + group.rowNumbers.length - 1, 0);
  const markdown = repeated.length
    ? `**${duplicateCount.toLocaleString()} duplicate row${duplicateCount === 1 ? '' : 's'}** beyond the first occurrence in **${sheet.name}**, across ${repeated.length} repeated group${repeated.length === 1 ? '' : 's'}.\n\n| Sheet rows | Row preview |\n| --- | --- |\n${repeated
        .slice(0, 8)
        .map(
          (group) =>
            `| ${group.rowNumbers.map((index) => index + 2).join(', ')}${group.rowNumbers.length > 8 ? `, … (${group.rowNumbers.length} rows)` : ''} | ${markdownCell(group.preview)} |`,
        )
        .join('\n')}${repeated.length > 8 ? `\n\n_${repeated.length - 8} more repeated groups omitted from this preview._` : ''}`
    : `No duplicate rows found in **${sheet.name}** across ${sheet.rows.length.toLocaleString()} analysed row${sheet.rows.length === 1 ? '' : 's'}.`;
  return {
    title: 'Duplicate rows',
    markdown: withAnalysisWarnings(file, sheet, markdown),
    chart: duplicateCount
      ? {
          type: 'donut',
          labels: ['Unique rows', 'Duplicate rows'],
          series: [{ name: 'Rows', values: [sheet.rows.length - duplicateCount, duplicateCount] }],
        }
      : undefined,
    confidence: 1,
    source: { file: file.name, sheet: sheet.name, columns: sheet.headers },
  };
}

export function inspectOutliers(file: EchoFile, sheet: SheetTable): DataAnswer {
  const stats = analyzeTable(sheet);
  const numericCols = stats.columns.filter((c) => c.type === 'number');
  const outliers: { column: string; rowNumber: number; value: number; lower: number; upper: number }[] = [];
  const counts = new Map<string, number>();
  for (const column of numericCols) {
    const points = sheet.rows
      .map((row, index) => ({ rowNumber: index + 2, value: toNumber(row[column.index]) }))
      .filter((point): point is { rowNumber: number; value: number } => point.value !== null);
    if (points.length < 4) continue;
    const sorted = points.map((point) => point.value).sort((a, b) => a - b);
    const q1 = quantile(sorted, 0.25);
    const q3 = quantile(sorted, 0.75);
    const iqr = q3 - q1;
    const lower = q1 - iqr * 1.5;
    const upper = q3 + iqr * 1.5;
    const found = points.filter((point) => point.value < lower || point.value > upper);
    if (found.length) counts.set(column.name, found.length);
    found.forEach((point) => outliers.push({ column: column.name, ...point, lower, upper }));
  }
  const markdown = outliers.length
    ? `**${outliers.length.toLocaleString()} statistical outlier${outliers.length === 1 ? '' : 's'}** found in **${sheet.name}** using the 1.5 × interquartile-range rule.\n\n| Column | Sheet row | Value | Expected range |\n| --- | ---: | ---: | --- |\n${outliers
        .slice(0, 20)
        .map(
          (outlier) =>
            `| ${markdownCell(outlier.column)} | ${outlier.rowNumber} | ${fmtNumber(outlier.value)} | ${fmtNumber(outlier.lower)} – ${fmtNumber(outlier.upper)} |`,
        )
        .join('\n')}${outliers.length > 20 ? `\n\n_${outliers.length - 20} more outliers omitted from this preview._` : ''}`
    : numericCols.length
      ? `No statistical outliers found in **${sheet.name}**. Columns need at least four numeric values for the interquartile-range check.`
      : `No numeric columns are available for outlier detection in **${sheet.name}**.`;
  return {
    title: 'Outliers',
    markdown: withAnalysisWarnings(file, sheet, markdown),
    chart: counts.size
      ? {
          type: 'bar',
          labels: [...counts.keys()].slice(0, 10),
          series: [{ name: 'Outlier count', values: [...counts.values()].slice(0, 10) }],
        }
      : undefined,
    confidence: 0.9,
    source: { file: file.name, sheet: sheet.name, columns: counts.size ? [...counts.keys()] : numericCols.map((c) => c.name) },
  };
}

export function inspectData(kind: DataInspectionKind, file: EchoFile, sheet: SheetTable): DataAnswer {
  if (kind === 'missing') return inspectMissingValues(file, sheet);
  if (kind === 'duplicates') return inspectDuplicateRows(file, sheet);
  return inspectOutliers(file, sheet);
}

export function inspectDataset(file: EchoFile, sheet: SheetTable): DataAnswer {
  const stats = analyzeTable(sheet);
  const numeric = stats.columns.filter((c) => c.type === 'number').slice(0, 4);
  const table = numeric.length
    ? `| Column | Values | Sum | Average | Range |\n| --- | ---: | ---: | ---: | --- |\n${numeric
        .map(
          (c) =>
            `| ${markdownCell(c.name)} | ${c.count.toLocaleString()} | ${fmtNumber(c.sum ?? 0)} | ${fmtNumber(c.mean ?? 0)} | ${fmtNumber(c.min ?? 0)} – ${fmtNumber(c.max ?? 0)} |`,
        )
        .join('\n')}`
    : '_No numeric columns are available in this sheet._';
  const markdown = `**${stats.rows.toLocaleString()} rows · ${stats.cols} columns · ${stats.missing.toLocaleString()} missing cells · ${stats.duplicates.toLocaleString()} duplicate rows** in **${sheet.name}**.\n\n${table}`;
  return {
    title: 'Dataset overview',
    markdown: withAnalysisWarnings(file, sheet, markdown),
    chart: autoChart(sheet)?.chart,
    confidence: 1,
    source: { file: file.name, sheet: sheet.name, columns: sheet.headers },
  };
}

function normalizeSheetName(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9\u0900-\u097F\u0B80-\u0BFF]+/g, ' ').trim();
}

function pickSheet(file: EchoFile, query: string): SheetTable | null {
  if (!file.sheets?.length) return null;
  const normalizedQuery = ` ${normalizeSheetName(query)} `;
  const mentioned = file.sheets
    .filter((sheet) => sheet.name.trim() && normalizedQuery.includes(` ${normalizeSheetName(sheet.name)} `))
    .sort((a, b) => normalizeSheetName(b.name).length - normalizeSheetName(a.name).length);
  return mentioned[0] ?? file.sheets[0] ?? null;
}

function resolveQuerySheet(file: EchoFile, selectedSheet?: SheetTable | null): SheetTable | null {
  if (!file.sheets?.length) return null;
  if (selectedSheet === undefined) return pickSheet(file, '');
  if (selectedSheet === null) return null;
  return file.sheets.find((sheet) => sheet === selectedSheet) ?? null;
}

export function answerDataQuery(query: string, file: EchoFile, selectedSheet?: SheetTable | null): DataAnswer | null {
  const sheet = selectedSheet === undefined ? pickSheet(file, query) : resolveQuerySheet(file, selectedSheet);
  if (!sheet) return null;
  const inspection = detectDataInspection(query);
  if (inspection) return inspectData(inspection, file, sheet);
  if (!detectVerb(query) && /\b(overview|summary|profile|describe|statistics|stats)\b/i.test(query)) return inspectDataset(file, sheet);
  const unmapped = () => (selectedSheet === undefined ? inspectDataset(file, sheet) : null);
  if (!sheet.rows.length) return unmapped();
  const stats = analyzeTable(sheet);
  const numericCols = stats.columns.filter((c) => c.type === 'number');
  if (!numericCols.length) return unmapped();
  const dateCol = stats.columns.find((c) => c.type === 'date') ?? null;
  const catCols = stats.columns.filter(
    (c) => c.type === 'text' && c.unique > 1 && c.unique <= 60 && c.name !== 'id',
  );

  const columnScores = stats.columns.map((c) => ({ col: c, score: matchHeader(query, c.name) })).sort((a, b) => b.score - a.score);
  const mentioned = columnScores.filter((c) => c.score >= 0.8);
  const mentionedNumeric = mentioned.find((c) => c.col.type === 'number')?.col;
  const mentionedDate = mentioned.find((c) => c.col.type === 'date')?.col;
  const mentionedCat = mentioned.find((c) => c.col.type === 'text')?.col;

  let measure = mentionedNumeric ?? numericCols.find((c) => MEASURE_HINT.test(c.name)) ?? numericCols[0];
  let verb = detectVerb(query);

  const q = query.toLowerCase();
  const wantsMonth = /\b(monthly|month|months)\b/.test(q);
  const wantsYear = /\b(yearly|annual|year|years)\b/.test(q);
  const groupHint = q.match(/\b(?:by|per|each|across)\s+([a-z ]{2,24})/);
  let groupCol: ColumnStat | null = null;
  if (wantsMonth || wantsYear) {
    groupCol = dateCol ?? mentionedDate ?? null;
  } else if (groupHint) {
    const candidate = stats.columns
      .map((c) => ({ c, s: matchHeader(groupHint[1], c.name) }))
      .sort((a, b) => b.s - a.s)[0];
    if (candidate && candidate.s >= 0.8) groupCol = candidate.c;
  }
  if (!groupCol && mentionedCat && mentionedCat !== measure) groupCol = mentionedCat;
  if (!groupCol && /\b(which|highest|lowest|top|best|performs?|perform)/i.test(q) && (dateCol || catCols.length)) {
    groupCol = dateCol ?? catCols[0];
  }
  if (!groupCol && /\b(compare|comparison|breakdown|distribution|share|split|trend|over time|chart|graph)\b/.test(q)) {
    groupCol = dateCol ?? catCols[0] ?? null;
  }

  const measureCol = stats.columns[measure.index];
  const rows = sheet.rows;
  const valuesOf = (r: (string | number | null)[], idx: number) => toNumber(r[idx]);

  const unit = /\b(percent|percentage|share|proportion|rate of|%)/i.test(query) ? '%' : undefined;

  // ---------- grouped analysis ----------
  if (groupCol) {
    if (!verb) verb = 'sum';
    const groups = new Map<string, { label: string; sum: number; count: number; nums: number[]; sortKey: number }>();

    for (const r of rows) {
      const raw = r[groupCol.index];
      if (isBlank(raw)) continue;
      const num = valuesOf(r, measureCol.index);
      if (num === null) continue;
      let key: string;
      let label: string;
      let sortKey = 0;
      if (groupCol.type === 'date') {
        const d = toDate(raw) ?? toDate(`${raw}-01`);
        if (!d) continue;
        if (wantsYear) {
          key = String(d.getFullYear());
          label = key;
          sortKey = d.getFullYear();
        } else {
          key = toMonthKey(d);
          label = monthLabel(key);
          sortKey = d.getFullYear() * 100 + d.getMonth();
        }
      } else {
        key = String(raw).trim();
        label = key;
        sortKey = 0;
      }
      const g = groups.get(key) ?? { label, sum: 0, count: 0, nums: [], sortKey };
      g.sum += num;
      g.count += 1;
      g.nums.push(num);
      groups.set(key, g);
    }

    if (!groups.size) return unmapped();
    const total = [...groups.values()].reduce((a, g) => a + g.sum, 0);
    const aggValue = (g: { sum: number; nums: number[]; count: number }) => {
      switch (verb) {
        case 'mean':
          return g.sum / g.count;
        case 'max':
          return Math.max(...g.nums);
        case 'min':
          return Math.min(...g.nums);
        case 'median':
          return median(g.nums);
        case 'count':
          return g.count;
        case 'unique':
          return new Set(g.nums).size;
        default:
          return g.sum;
      }
    };

    let entries = [...groups.entries()].map(([key, g]) => ({
      key,
      label: g.label,
      value: aggValue(g),
      count: g.count,
      sortKey: g.sortKey,
      share: total ? (g.sum / total) * 100 : 0,
    }));

    const chronological = groupCol.type === 'date' && !['max', 'min'].includes(verb);
    if (chronological) {
      entries.sort((a, b) => a.sortKey - b.sortKey);
    } else {
      entries.sort((a, b) => (verb === 'min' ? a.value - b.value : b.value - a.value));
    }

    const isShare = unit === '%' || /\b(share|split|distribution|proportion|percentage)\b/i.test(q);
    const display = entries.map((e) => ({ ...e, display: isShare ? e.share : e.value }));
    const top = [...display].sort((a, b) => b.value - a.value);
    const winner = top[0];
    const aggLabel: Record<Verb, string> = {
      sum: 'Total',
      mean: 'Average',
      max: 'Highest',
      min: 'Lowest',
      median: 'Median',
      count: 'Count',
      unique: 'Unique',
    };

    const chartEntries = chronological ? display.slice(-10) : display.slice(0, 10);
    const chart: ChartSpec = {
      type: chronological ? 'line' : isShare ? 'donut' : 'bar',
      labels: chartEntries.map((e) => e.label),
      series: [{ name: isShare ? `Share of ${measureCol.name}` : `${aggLabel[verb]} ${measureCol.name}`, values: chartEntries.map((e) => Number(e.display.toFixed(3))) }],
      unit: isShare ? '%' : undefined,
    };

    const tableRows = display.length <= 14 ? display : chronological ? display : display.slice(0, 10);
    const table = [
      `| ${groupCol.name} | ${aggLabel[verb]} ${measureCol.name}${isShare ? ' share' : ''} | Rows |`,
      `| --- | ---: | ---: |`,
      ...tableRows.map(
        (e) =>
          `| ${e.label} | ${isShare ? `${e.display.toFixed(1)}%` : fmtNumber(e.display)} | ${e.count} |`,
      ),
      ...(display.length > tableRows.length ? [`| _… ${display.length - tableRows.length} more groups_ | | |`] : []),
    ].join('\n');

    const winnerLine = isShare
      ? `**${winner.label}** accounts for **${winner.display.toFixed(1)}%** of ${measureCol.name.toLowerCase()} across ${groups.size} ${groupCol.name.toLowerCase()} groups.`
      : `**${aggLabel[verb]}:** ${winner.label} — **${fmtNumber(winner.value)}**${verb === 'sum' ? ` (${((winner.value / (total || 1)) * 100).toFixed(1)}% of the overall ${fmtNumber(total)})` : ''}.`;

    let trend = '';
    if (chronological && display.length > 1) {
      const first = display[0];
      const last = display[display.length - 1];
      const delta = first.value ? ((last.value - first.value) / Math.abs(first.value)) * 100 : 0;
      trend = `\n\nTrend: ${first.label} → ${last.label}, ${delta >= 0 ? 'up' : 'down'} **${Math.abs(delta).toFixed(1)}%**.`;
    }

    const markdown = withAnalysisWarnings(
      file,
      sheet,
      `${winnerLine}\n\n${table}${trend}\n\n_Analysed ${rows.length.toLocaleString()} rows from **${sheet.name}** in ${file.name} — values computed with the local analysis engine, not estimated._`,
    );

    return {
      title: `${aggLabel[verb]} ${measureCol.name} by ${groupCol.name}`,
      markdown,
      chart,
      confidence: 0.9,
      source: { file: file.name, sheet: sheet.name, columns: [groupCol.name, measureCol.name] },
    };
  }

  // ---------- single value ----------
  if (!verb) return unmapped();
  const nums = rows.map((r) => valuesOf(r, measureCol.index)).filter((n): n is number => n !== null);
  if (!nums.length) return unmapped();

  if (verb === 'count' || verb === 'unique') {
    const rawVals = rows.map((r) => r[measureCol.index]).filter((v) => !isBlank(v));
    const unique = new Set(rawVals.map((v) => String(v))).size;
    const markdown = withAnalysisWarnings(
      file,
      sheet,
      `**${unique.toLocaleString()} unique values** across ${rows.length.toLocaleString()} rows in column **${measureCol.name}** (${sheet.name}).\n\n_Computed locally from ${file.name}._`,
    );
    return {
      title: `Unique values in ${measureCol.name}`,
      markdown,
      confidence: 0.9,
      source: { file: file.name, sheet: sheet.name, columns: [measureCol.name] },
    };
  }

  const value =
    verb === 'sum'
      ? measureCol.sum ?? nums.reduce((a, b) => a + b, 0)
      : verb === 'mean'
        ? (measureCol.mean ?? nums.reduce((a, b) => a + b, 0) / nums.length)
        : verb === 'median'
          ? median(nums)
          : verb === 'max'
            ? Math.max(...nums)
            : Math.min(...nums);

  const label: Record<Verb, string> = {
    sum: 'Total',
    mean: 'Average',
    max: 'Highest',
    min: 'Lowest',
    median: 'Median',
    count: 'Count',
    unique: 'Unique',
  };

  let extra = '';
  if (verb === 'max' || verb === 'min') {
    const row = rows.find((candidate) => valuesOf(candidate, measureCol.index) === value);
    if (row) {
      const descriptors = stats.columns
        .filter((c) => (c.type === 'text' || c.type === 'date') && !isBlank(row[c.index]))
        .slice(0, 3)
        .map((c) => `${c.name}: ${String(row[c.index])}`);
      if (descriptors.length) extra = `\n\nFound in the row → ${descriptors.join(' · ')}`;
    }
  }

  const meanNote =
    verb === 'sum' && measureCol.count > 1
      ? `\n\nAcross **${nums.length.toLocaleString()} numeric values**, average **${fmtNumber(measureCol.mean ?? 0)}**, range ${fmtNumber(measureCol.min ?? 0)} – ${fmtNumber(measureCol.max ?? 0)}.`
      : '';

  const markdown = withAnalysisWarnings(
    file,
    sheet,
    `**${label[verb]} ${measureCol.name}:** ${fmtNumber(value)}${extra}${meanNote}\n\n_Analysed ${rows.length.toLocaleString()} rows of **${sheet.name}** in ${file.name} with the local computation engine. Column “${measureCol.name}” has ${measureCol.missing} missing values._`,
  );

  return {
    title: `${label[verb]} ${measureCol.name}`,
    markdown,
    chart:
      measureCol.count > 1
        ? {
            type: 'bar',
            labels: ['Min', 'Average', 'Max'],
            series: [
              {
                name: measureCol.name,
                values: [measureCol.min ?? 0, Number((measureCol.mean ?? 0).toFixed(3)), measureCol.max ?? 0],
              },
            ],
          }
        : undefined,
    confidence: 0.88,
    source: { file: file.name, sheet: sheet.name, columns: [measureCol.name] },
  };
}

export function autoChart(sheet: SheetTable): { chart: ChartSpec; title: string } | null {
  const stats = analyzeTable(sheet);
  const dateCol = stats.columns.find((c) => c.type === 'date');
  const measure = stats.columns.find((c) => c.type === 'number' && MEASURE_HINT.test(c.name)) ?? stats.columns.find((c) => c.type === 'number');
  if (!measure) return null;

  const group =
    dateCol ??
    stats.columns.find((c) => c.type === 'text' && c.unique > 1 && c.unique <= 12) ??
    stats.columns.find((c) => c.type === 'text' && c.unique <= 30);

  if (!group) {
    return {
      chart: {
        type: 'bar',
        labels: ['Min', 'Median', 'Average', 'Max'],
        series: [
          {
            name: measure.name,
            values: [measure.min ?? 0, Number((measure.median ?? 0).toFixed(2)), Number((measure.mean ?? 0).toFixed(2)), measure.max ?? 0],
          },
        ],
      },
      title: measure.name,
    };
  }

  const map = new Map<string, { sum: number; sortKey: number }>();
  for (const r of sheet.rows) {
    const raw = r[group.index];
    if (isBlank(raw)) continue;
    const n = toNumber(r[measure.index]);
    if (n === null) continue;
    let key = String(raw).trim();
    let sortKey = 0;
    if (group.type === 'date') {
      const d = toDate(raw) ?? toDate(`${raw}-01`);
      if (!d) continue;
      key = monthLabel(toMonthKey(d));
      sortKey = d.getFullYear() * 100 + d.getMonth();
    }
    const cur = map.get(key) ?? { sum: 0, sortKey };
    cur.sum += n;
    map.set(key, cur);
  }
  if (!map.size) return null;
  const entries = [...map.entries()].sort((a, b) =>
    group.type === 'date' ? a[1].sortKey - b[1].sortKey : b[1].sum - a[1].sum,
  );
  const isDate = group.type === 'date';
  const sliced = entries.slice(0, isDate ? 12 : 8);
  return {
    chart: {
      type: isDate && sliced.length > 5 ? 'line' : sliced.length <= 6 && !isDate ? 'donut' : 'bar',
      labels: sliced.map(([k]) => k),
      series: [{ name: `Total ${measure.name}`, values: sliced.map(([, v]) => Number(v.sum.toFixed(2))) }],
    },
    title: `${measure.name} by ${group.name}`,
  };
}

export function sheetToCsv(sheet: SheetTable) {
  const esc = (v: string | number | null) => {
    const s = v === null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [sheet.headers.map(esc).join(','), ...sheet.rows.map((r) => r.map(esc).join(','))].join('\n');
}
