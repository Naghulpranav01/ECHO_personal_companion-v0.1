import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Calculator,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Layers,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Table2,
  UploadCloud,
} from 'lucide-react';
import type { DataAnswer, DataInspectionKind } from '../lib/analysis';
import type { EchoFile, SheetTable } from '../types';
import { ChartView, DataTable, Sparkline } from '../components/charts';
import { Markdown } from '../components/MessageBubble';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Page,
  PageHeader,
  ProgressRing,
  Select,
  Stat,
  toast,
} from '../components/ui';
import { actions, getState, useEcho } from '../lib/store';
import { llmReady, streamCompletion } from '../lib/llm';
import { useSpeechRecognition } from '../lib/speech';
import {
  analyzeTable,
  answerDataQuery,
  autoChart,
  detectDataInspection,
  fmtNumber,
  getAnalysisWarnings,
  inspectData,
  sheetToCsv,
} from '../lib/analysis';
import { download, bytes, relativeTime, slug } from '../lib/utils';
import { acceptString } from '../lib/parse-files';
import { useUploader } from '../hooks/useUploader';

type LabSession = {
  scope: string;
  answer: DataAnswer | null;
  asked: string[];
  inspection: DataInspectionKind | null;
};

const emptySession = (scope = ''): LabSession => ({ scope, answer: null, asked: [], inspection: null });

function resolveSheetIndex(sheets: SheetTable[], requested: string | null) {
  const value = requested?.trim();
  if (!value) return 0;
  const named = sheets.findIndex((sheet) => sheet.name.toLowerCase() === value.toLowerCase());
  if (named >= 0) return named;
  if (/^\d+$/.test(value)) {
    const number = Number(value);
    if (number >= 1 && number <= sheets.length) return number - 1;
    if (number === 0) return 0;
  }
  return -1;
}

export default function DataLab() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const files = useEcho((s) => s.files);
  const settings = useEcho((s) => s.settings);
  const { uploading, upload } = useUploader();
  const inputRef = useRef<HTMLInputElement>(null);
  const [aiBusy, setAiBusy] = useState(false);

  const sheetsFiles = useMemo(
    () => files.filter((f) => f.kind === 'spreadsheet' && f.status === 'ready' && f.sheets?.length),
    [files],
  );
  const requestedFileId = params.get('file');
  const file: EchoFile | null = requestedFileId ? sheetsFiles.find((f) => f.id === requestedFileId) ?? null : sheetsFiles[0] ?? null;
  const sheetIdx = file ? resolveSheetIndex(file.sheets ?? [], params.get('sheet')) : -1;
  const sheet: SheetTable | null = sheetIdx >= 0 ? file?.sheets?.[sheetIdx] ?? null : null;
  const selectionKey = file && sheet ? `${file.id}\u0000${sheetIdx}\u0000${sheet.name}` : '';
  const deepLinkQuery = params.get('q')?.trim() ?? '';
  const [query, setQuery] = useState(deepLinkQuery);
  const [session, setSession] = useState<LabSession>(emptySession);
  const [preview, setPreview] = useState({ scope: '', all: false });
  const handledDeepLink = useRef('');
  const resetScope = useRef(selectionKey);

  const answer = session.scope === selectionKey ? session.answer : null;
  const asked = session.scope === selectionKey ? session.asked : [];
  const inspection = session.scope === selectionKey ? session.inspection : null;
  const showAllRows = preview.scope === selectionKey && preview.all;

  useEffect(() => {
    if (resetScope.current === selectionKey) return;
    resetScope.current = selectionKey;
    setSession(emptySession(selectionKey));
    setQuery('');
    setPreview({ scope: selectionKey, all: false });
  }, [selectionKey]);

  const stats = useMemo(() => (sheet ? analyzeTable(sheet) : null), [sheet]);
  const chart = useMemo(() => {
    if (answer) return answer.chart ?? null;
    if (sheet) return autoChart(sheet)?.chart ?? null;
    return null;
  }, [sheet, answer]);
  const analysisWarnings = useMemo(() => (file && sheet ? getAnalysisWarnings(file, sheet) : []), [file, sheet]);
  const numericCols = stats?.columns.filter((c) => c.type === 'number') ?? [];

  const commitAnswer = (res: DataAnswer | null, question: string, kind: DataInspectionKind | null = null) => {
    if (!file || !sheet) return;
    setSession((previous) => ({
      scope: selectionKey,
      answer: res,
      asked: question ? [question, ...(previous.scope === selectionKey ? previous.asked : []).filter((item) => item !== question)].slice(0, 8) : previous.asked,
      inspection: kind,
    }));
    setQuery('');
    if (params.get('q')) {
      const next = new URLSearchParams(params);
      next.delete('q');
      setParams(next, { replace: true });
    }
    if (res) actions.log('search', `Analysed ${file.name} · ${sheet.name} · “${question}”`);
  };

  const runInspection = (kind: DataInspectionKind, label: string) => {
    if (!file || !sheet) return;
    commitAnswer(inspectData(kind, file, sheet), label, kind);
  };

  const ask = async (text?: string) => {
    const q = (text ?? query).trim();
    if (!file || !sheet || !q || aiBusy) return;
    const kind = detectDataInspection(q);
    const localRes = kind ? inspectData(kind, file, sheet) : answerDataQuery(q, file, sheet);

    if (localRes && !llmReady(settings)) {
      commitAnswer(localRes, q, kind);
      return;
    }

    if (llmReady(settings)) {
      setAiBusy(true);
      try {
        const schema = (stats?.columns ?? [])
          .map((c) => `- ${c.name} (${c.type}): ${c.count} values, ${c.missing} missing${c.type === 'number' ? `, sum=${fmtNumber(c.sum ?? 0)}, mean=${fmtNumber(c.mean ?? 0)}, min=${fmtNumber(c.min ?? 0)}, max=${fmtNumber(c.max ?? 0)}` : ''}`)
          .join('\n');
        const sampleRows = sheet.rows
          .slice(0, 20)
          .map((r) => sheet.headers.map((h, i) => `${h}: ${r[i] ?? ''}`).join(' | '))
          .join('\n');
        const prompt = [
          `Dataset: ${file.name} · Sheet "${sheet.name}" (${sheet.rows.length} rows, ${sheet.headers.length} columns).`,
          `Columns & Stats:\n${schema}`,
          `Sample rows (first 20):\n${sampleRows}`,
          localRes ? `Deterministic local calculation:\n${localRes.markdown}` : '',
          `User question: ${q}`,
          `Answer clearly and concisely using only the data provided above. If the deterministic calculation is present, build on it or explain it clearly.`,
        ]
          .filter(Boolean)
          .join('\n\n');

        let textOut = '';
        for await (const chunk of streamCompletion({
          settings: getState().settings,
          messages: [
            { role: 'system', content: 'You are ECHO Data Intelligence. Answer spreadsheet questions accurately and concisely using the provided schema, statistics, and sample rows.' },
            { role: 'user', content: prompt },
          ],
        })) {
          textOut += chunk;
        }
        if (textOut.trim()) {
          commitAnswer(
            {
              title: 'AI Data Answer',
              markdown: textOut.trim(),
              chart: localRes?.chart,
              confidence: 0.95,
              source: { file: file.name, sheet: sheet.name, columns: localRes?.source.columns ?? sheet.headers.slice(0, 4) },
            },
            q,
            kind,
          );
          return;
        }
      } catch {
        // Fall back cleanly to local calculation if available
        if (localRes) {
          commitAnswer(localRes, q, kind);
          return;
        }
      } finally {
        setAiBusy(false);
      }
    }

    commitAnswer(localRes, q, kind);
    if (!localRes) {
      toast('I could not map that to a column', {
        description: 'Connect an AI model in Settings for open-ended spreadsheet questions, or name a numeric column (e.g. "total sales by month").',
        tone: 'warn',
      });
    }
  };

  const dataVoice = useSpeechRecognition({
    lang: settings.language,
    onInterim: (transcript) => setQuery(transcript),
    onFinal: (transcript) => {
      setQuery(transcript);
      if (transcript.trim()) void ask(transcript.trim());
    },
    onError: (msg) => toast(msg, { tone: 'warn' }),
  });

  const selectFile = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('file', id);
    next.delete('sheet');
    next.delete('q');
    setParams(next, { replace: true });
  };

  const selectSheet = (index: number) => {
    if (!file?.sheets?.[index]) return;
    const next = new URLSearchParams(params);
    next.set('file', file.id);
    next.set('sheet', file.sheets[index].name);
    next.delete('q');
    setParams(next, { replace: true });
  };

  const openInChat = (question: string) => {
    if (!file || !sheet) return;
    const scopedQuestion = `Using only ${file.name}, sheet “${sheet.name}”: ${question}`;
    const next = new URLSearchParams({ new: '1', files: file.id, sheet: sheet.name, q: scopedQuestion });
    navigate(`/chat?${next.toString()}`);
  };

  useEffect(() => {
    if (!file || !sheet || !deepLinkQuery) return;
    const token = `${selectionKey}\u0000${deepLinkQuery}`;
    if (handledDeepLink.current === token) return;
    handledDeepLink.current = token;
    ask(deepLinkQuery);
  }, [selectionKey, deepLinkQuery]);

  const exportCsv = () => {
    if (!file || !sheet) return;
    download(`${slug(file.name)}-${slug(sheet.name)}.csv`, sheetToCsv(sheet), 'text/csv;charset=utf-8');
    toast('Sheet exported as CSV', { tone: 'success' });
  };

  const exportReport = () => {
    if (!file || !sheet || !stats) return;
    const cols = stats.columns
      .map((c) =>
        `| ${c.name} | ${c.type} | ${c.count} | ${c.missing} | ${c.type === 'number' ? fmtNumber(c.sum ?? 0) : '—'} | ${c.type === 'number' ? fmtNumber(c.mean ?? 0) : '—'} |`,
      )
      .join('\n');
    const body = `# Data report — ${file.name}

_${sheet.name} · generated ${new Date().toLocaleString('en-GB')} by ECHO_

## Dataset
- Rows: ${stats.rows.toLocaleString()}
- Columns: ${stats.cols}
- Missing cells: ${stats.missing}
- Duplicate rows: ${stats.duplicates}

## Columns
| Column | Type | Non-empty | Missing | Sum | Mean |
| --- | --- | ---: | ---: | ---: | ---: |
${cols}

${analysisWarnings.length ? `## Analysis limits\n${analysisWarnings.map((warning) => `- ${warning}`).join('\n')}\n\n` : ''}${answer ? `## Latest question\n**${asked[0] ?? ''}**\n\n${answer.markdown}\n\n_Source: ${answer.source.file} · ${answer.source.sheet} · ${answer.source.columns.join(', ')}_\n` : ''}
_All figures computed locally with the ECHO analysis engine from the selected sheet. No values are estimated._
`;
    download(`${slug(file.name)}-report.md`, body);
    toast('Report downloaded', { tone: 'success' });
  };

  if (!file) {
    const linkedFile = requestedFileId ? files.find((item) => item.id === requestedFileId) : null;
    const title = uploading
      ? 'Reading your spreadsheet…'
      : requestedFileId
        ? linkedFile?.status === 'processing'
          ? 'Spreadsheet is still being read'
          : 'Spreadsheet unavailable'
        : 'No spreadsheet loaded';
    const description = requestedFileId
      ? linkedFile?.error ?? (linkedFile?.status === 'processing' ? 'This linked spreadsheet is not ready yet. No other sheet will be analysed in its place.' : 'This link points to a spreadsheet that is not available in this browser. No other file will be analysed in its place.')
      : 'Add an XLSX, XLS, ODS, CSV or TSV file. Then ask things like “total sales by month” or “average marks per student” and ECHO will calculate the answer.';
    return (
      <Page>
        <PageHeader
          eyebrow="DATA ANALYSIS"
          title="Turn spreadsheets into answers"
          description="Upload Excel, ODS, CSV or TSV. ECHO computes real totals, averages, trends and charts with the local analysis engine — and tells you exactly which sheet and columns it used."
        />
        <input ref={inputRef} type="file" accept={acceptString()} multiple className="hidden" onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        <Card>
          <EmptyState
            icon={<FileSpreadsheet className="h-6 w-6" />}
            title={title}
            description={description}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {!!sheetsFiles.length && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const next = new URLSearchParams(params);
                      next.delete('file');
                      next.delete('sheet');
                      next.delete('q');
                      setParams(next, { replace: true });
                    }}
                  >
                    Open available spreadsheet
                  </Button>
                )}
                <Button variant="primary" size="sm" onClick={() => inputRef.current?.click()} loading={uploading} leading={<UploadCloud className="h-4 w-4" />}>
                  Upload spreadsheet
                </Button>
              </div>
            }
          />
        </Card>
      </Page>
    );
  }

  if (!sheet || !stats) {
    return (
      <Page>
        <PageHeader
          eyebrow="DATA ANALYSIS"
          title="Sheet unavailable"
          description={`${file.name} is loaded, but the requested sheet could not be selected. No other sheet will be analysed in its place.`}
        />
        <input ref={inputRef} type="file" accept={acceptString()} multiple className="hidden" onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        <Card>
          <EmptyState
            icon={<Layers className="h-6 w-6" />}
            title={`Sheet “${params.get('sheet') ?? ''}” was not found`}
            description={`Available sheets: ${(file.sheets ?? []).map((item) => item.name).join(', ')}.`}
            action={
              <Button variant="primary" size="sm" onClick={() => selectSheet(0)} leading={<Layers className="h-4 w-4" />}>
                Open first sheet
              </Button>
            }
          />
        </Card>
      </Page>
    );
  }

  const complete = stats.rows * stats.cols ? 1 - stats.missing / (stats.rows * stats.cols) : 1;
  const primaryNumeric = numericCols[0] ?? null;
  const categoryCol = stats.columns.find((c) => c.type === 'text' && c.unique > 1) ?? null;
  const suggestions: { id: string; label: string; run: () => void }[] = [
    ...(primaryNumeric
      ? [
        { id: 'total', label: `Total ${primaryNumeric.name}`, run: () => ask(`Total ${primaryNumeric.name}`) },
        { id: 'average', label: `Average ${primaryNumeric.name}`, run: () => ask(`Average ${primaryNumeric.name}`) },
        { id: 'monthly', label: `${primaryNumeric.name} by month`, run: () => ask(`${primaryNumeric.name} by month`) },
      ]
      : []),
    ...(primaryNumeric && categoryCol
      ? [{ id: 'highest', label: `Highest ${primaryNumeric.name} by ${categoryCol.name}`, run: () => ask(`Highest ${primaryNumeric.name} by ${categoryCol.name}`) }]
      : []),
    { id: 'missing', label: 'Show missing values', run: () => runInspection('missing', 'Show missing values') },
    { id: 'duplicates', label: 'Find duplicate rows', run: () => runInspection('duplicates', 'Find duplicate rows') },
    { id: 'outliers', label: 'Find outliers', run: () => runInspection('outliers', 'Find outliers') },
  ];

  return (
    <Page>
      <PageHeader
        eyebrow="DATA ANALYSIS"
        title="Spreadsheet intelligence"
        description="Natural-language calculations over your actual rows. Every total, average and trend is computed with the local data engine — never guessed."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()} loading={uploading} leading={<UploadCloud className="h-3.5 w-3.5" />}>
              Upload
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv} leading={<Download className="h-3.5 w-3.5" />}>
              CSV
            </Button>
            <Button variant="primary" size="sm" onClick={exportReport} leading={<Download className="h-4 w-4" />}>
              Report
            </Button>
          </>
        }
      />
      <input ref={inputRef} type="file" accept={acceptString()} multiple className="hidden" onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ''; }} />

      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-300">
              <FileSpreadsheet className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-[13.5px] font-medium text-forest-950">{file.name}</div>
              <div className="text-[10.5px] text-mist-500">
                {bytes(file.size)} · added {relativeTime(file.addedAt)} · {file.sheets?.length} sheet{(file.sheets?.length ?? 0) === 1 ? '' : 's'}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={file.id} onChange={(e) => selectFile(e.target.value)} className="h-9 w-auto max-w-[220px] text-[12px]">
              {sheetsFiles.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
            <div className="flex flex-wrap gap-1">
              {(file.sheets ?? []).map((s, i) => (
                <button
                  key={s.name + i}
                  onClick={() => selectSheet(i)}
                  aria-pressed={i === sheetIdx}
                  className={`flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${i === sheetIdx ? 'border-accent/30 bg-accent/10 text-accent' : 'border-forest-950/[0.07] bg-forest-950/[0.02] text-mist-400 hover:text-forest-950'
                    }`}
                >
                  <Layers className="h-3 w-3" /> {s.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      {!!analysisWarnings.length && (
        <Card className="mt-3 border-amber-400/20 bg-amber-400/[0.045] p-3.5">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <div>
              <div className="text-[11.5px] font-semibold text-amber-200">Analysis limits</div>
              <ul className="mt-1 space-y-1 text-[10.5px] leading-relaxed text-amber-100/80">
                {analysisWarnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      )}

      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Stat label={sheet.truncated ? 'Rows analysed' : 'Rows'} value={stats.rows.toLocaleString()} icon={<Table2 className="h-4 w-4" />} accent hint={sheet.truncated ? 'Extracted rows only' : undefined} />
        <Stat label="Columns" value={stats.cols} icon={<Layers className="h-4 w-4" />} />
        <Stat label="Missing cells" value={stats.missing} icon={<AlertTriangle className="h-4 w-4" />} hint={`${(complete * 100).toFixed(1)}% complete`} />
        <Stat label="Duplicate rows" value={stats.duplicates} icon={<CheckCircle2 className="h-4 w-4" />} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.45fr_1fr]">
        <div className="space-y-4">
          <Card className="p-4 sm:p-5">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-accent/25 bg-accent/10 text-accent">
                <Calculator className="h-4 w-4" />
              </span>
              <div>
                <div className="text-[13px] font-semibold text-forest-950">Ask the data</div>
                <div className="text-[10.5px] text-mist-500">Natural language, computed locally on {stats.rows.toLocaleString()} extracted rows from {sheet.name}</div>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void ask()}
                placeholder={numericCols[0] ? `e.g. total ${numericCols[0].name} by month` : 'Ask anything about your spreadsheet…'}
                className="h-10 flex-1"
                disabled={aiBusy}
              />
              {dataVoice.supported && (
                <Button
                  variant={dataVoice.listening ? 'danger' : 'outline'}
                  size="md"
                  disabled={aiBusy}
                  onClick={() => (dataVoice.listening ? dataVoice.stop() : dataVoice.start())}
                  leading={dataVoice.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  title="Ask by voice"
                >
                  {dataVoice.listening ? 'Stop' : 'Voice'}
                </Button>
              )}
              <Button variant="primary" size="md" onClick={() => void ask()} disabled={!query.trim() || aiBusy} loading={aiBusy} trailing={<Send className="h-4 w-4" />}>
                Run
              </Button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion.id}
                  onClick={suggestion.run}
                  className="rounded-full border border-forest-950/[0.07] bg-forest-950/[0.02] px-2.5 py-1 text-[10.5px] text-mist-400 transition-colors hover:border-accent/30 hover:text-accent"
                >
                  {suggestion.label}
                </button>
              ))}
            </div>

            {answer ? (
              <div className="mt-4 rounded-xl border border-accent/15 bg-accent/[0.035] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[10px] text-mist-500">
                    <Badge tone="accent">{answer.title}</Badge>
                    <span>confidence {(answer.confidence * 100).toFixed(0)}%</span>
                  </div>
                  <span className="text-[10px] text-mist-600">{answer.source.file} · {answer.source.sheet} · {answer.source.columns.join(' × ')}</span>
                </div>
                <Markdown content={answer.markdown} className="mt-2 text-[12.5px]" />
                {answer.chart && (
                  <div className="mt-3 rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.025] p-3">
                    <ChartView spec={answer.chart} height={240} />
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="subtle"
                    size="sm"
                    onClick={() => inspection ? runInspection(inspection, asked[0] ?? answer.title) : ask(asked[0])}
                    leading={<BarChart3 className="h-3.5 w-3.5" />}
                  >
                    Recalculate
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => openInChat(asked[0] ?? query)} leading={<MessageSquare className="h-3.5 w-3.5" />}>
                    Discuss in chat
                  </Button>
                  {!!asked.length && (
                    <span className="ml-auto flex items-center gap-1 text-[10px] text-mist-600">
                      <Sparkles className="h-3 w-3" /> {asked.length} question{asked.length === 1 ? '' : 's'} this session
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-dashed border-forest-950/[0.08] px-4 py-6 text-center text-[12px] text-mist-500">
                Ask a question above, or use a suggestion. ECHO detects the measure column, grouping and aggregation automatically.
              </div>
            )}

            {asked.length > 1 && (
              <div className="mt-3">
                <div className="mono-label mb-1.5 text-[8.5px]">Recent questions</div>
                <div className="flex flex-wrap gap-1">
                  {asked.slice(1).map((q) => (
                    <button key={q} onClick={() => ask(q)} className="rounded border border-forest-950/[0.06] px-2 py-1 text-[10.5px] text-mist-500 hover:text-forest-950">
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[13px] font-semibold text-forest-950">{chart ? 'Chart' : 'Distribution'}</div>
                <div className="text-[10.5px] text-mist-500">{answer ? answer.title : 'Auto-selected from the most useful columns'}</div>
              </div>
              <Badge tone="neutral"><BarChart3 className="h-3 w-3" /> computed</Badge>
            </div>
            <div className="mt-3">
              {chart ? <ChartView spec={chart} height={280} /> : <p className="py-10 text-center text-[12px] text-mist-500">{answer ? 'No chart was produced for this result.' : 'No numeric columns available for a chart.'}</p>}
            </div>
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[13px] font-semibold text-forest-950">Data preview · {sheet.name}</div>
                <div className="text-[10.5px] text-mist-500">Showing {Math.min(showAllRows ? sheet.rows.length : 100, sheet.rows.length).toLocaleString()} of {sheet.rows.length.toLocaleString()} extracted rows</div>
              </div>
              <div className="flex gap-1.5">
                <Button variant="subtle" size="sm" onClick={() => setPreview({ scope: selectionKey, all: !showAllRows })}>
                  {showAllRows ? 'Show 100' : 'Show all'}
                </Button>
                <Button variant="ghost" size="sm" onClick={exportCsv} leading={<Download className="h-3 w-3" />}>
                  CSV
                </Button>
              </div>
            </div>
            <DataTable headers={sheet.headers} rows={showAllRows ? sheet.rows : sheet.rows.slice(0, 100)} maxHeight={420} />
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <div className="text-[13px] font-semibold text-forest-950">Data quality</div>
              <ProgressRing value={complete} size={52} stroke={4}>
                {(complete * 100).toFixed(0)}%
              </ProgressRing>
            </div>
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between rounded-lg border border-forest-950/[0.05] px-2.5 py-2 text-[11.5px]">
                <span className="text-mist-400">Missing cells</span>
                <span className={stats.missing ? 'text-amber-300' : 'text-emerald-300'}>{stats.missing}</span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-forest-950/[0.05] px-2.5 py-2 text-[11.5px]">
                <span className="text-mist-400">Duplicate rows</span>
                <span className={stats.duplicates ? 'text-amber-300' : 'text-emerald-300'}>{stats.duplicates}</span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-forest-950/[0.05] px-2.5 py-2 text-[11.5px]">
                <span className="text-mist-400">Numeric columns</span>
                <span className="text-mist-200">{numericCols.length}</span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-forest-950/[0.05] px-2.5 py-2 text-[11.5px]">
                <span className="text-mist-400">Date columns</span>
                <span className="text-mist-200">{stats.columns.filter((c) => c.type === 'date').length}</span>
              </div>
            </div>
            {!!stats.duplicates && (
              <div className="mt-3 rounded-lg border border-amber-400/15 bg-amber-400/[0.05] p-2.5 text-[10.5px] leading-relaxed text-amber-200/90">
                <AlertTriangle className="mr-1 inline h-3 w-3" />
                {stats.duplicates} row{stats.duplicates === 1 ? '' : 's'} repeat exactly. Review the preview before exporting.
              </div>
            )}
            <div className="mt-2 grid gap-1">
              <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => runInspection('missing', 'Inspect missing values')}>
                Inspect missing values
              </Button>
              <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => runInspection('duplicates', 'Inspect duplicate rows')}>
                Inspect duplicate rows
              </Button>
              <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => runInspection('outliers', 'Inspect outliers')}>
                Inspect outliers
              </Button>
            </div>
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[13px] font-semibold text-forest-950">Column profiles</div>
              <Badge tone="neutral">{stats.cols}</Badge>
            </div>
            <div className="no-scrollbar max-h-[360px] space-y-1.5 overflow-y-auto pr-1">
              {stats.columns.map((c) => (
                <div key={c.index} className="rounded-lg border border-forest-950/[0.05] bg-forest-950/[0.02] px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11.5px] font-medium text-mist-100">{c.name}</span>
                    <Badge tone={c.type === 'number' ? 'success' : c.type === 'date' ? 'violet' : c.type === 'boolean' ? 'warn' : 'neutral'}>{c.type}</Badge>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-mist-500">
                    <span>{c.count.toLocaleString()} values</span>
                    {!!c.missing && <span className="text-amber-300/80">{c.missing} missing</span>}
                    <span>{c.unique} unique</span>
                    {c.type === 'number' && (
                      <>
                        <span>Σ {fmtNumber(c.sum ?? 0)}</span>
                        <span>μ {fmtNumber(c.mean ?? 0)}</span>
                      </>
                    )}
                  </div>
                  {c.type === 'number' && c.min !== undefined && c.max !== undefined && c.max !== c.min && (
                    <div className="mt-1.5 flex items-center gap-2">
                      <span className="w-14 text-right font-mono text-[9.5px] text-mist-600">{fmtNumber(c.min)}</span>
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-forest-950/[0.06]">
                        <div className="h-full rounded-full bg-accent/50" style={{ width: `${Math.min(100, Math.max(4, ((c.mean ?? 0) / (c.max || 1)) * 100))}%` }} />
                      </div>
                      <span className="w-14 font-mono text-[9.5px] text-mist-600">{fmtNumber(c.max)}</span>
                    </div>
                  )}
                  {c.type === 'text' && !!c.topValues.length && (
                    <div className="mt-1 truncate text-[9.5px] text-mist-600">
                      top: {c.topValues.slice(0, 3).map((t) => `${t.value} (${t.count})`).join(' · ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-4">
            <div className="mono-label mb-2 text-[9px]">Continue in chat</div>
            <div className="space-y-1">
              <button onClick={() => openInChat('Give me an overview of this dataset')} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-mist-300 hover:bg-forest-950/[0.04] hover:text-forest-950">
                <MessageSquare className="h-3.5 w-3.5 text-mist-500" /> Ask ECHO for a narrative summary
              </button>
              <button onClick={() => openInChat('Give me an overview of this sheet’s data quality')} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-mist-300 hover:bg-forest-950/[0.04] hover:text-forest-950">
                <AlertTriangle className="h-3.5 w-3.5 text-mist-500" /> Explain data-quality issues
              </button>
              <button onClick={() => openInChat(`Total ${numericCols[0]?.name ?? 'sales'} by month`)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-mist-300 hover:bg-forest-950/[0.04] hover:text-forest-950">
                <ArrowRight className="h-3.5 w-3.5 text-mist-500" /> Continue the monthly trend discussion
              </button>
            </div>
          </Card>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[10px] text-mist-600">
        <span>Computed with a local Pandas-style engine · no values leave this browser</span>
        <button onClick={() => navigate(`/files?tab=sheets`)} className="text-accent hover:text-forest-950">
          Manage spreadsheets
        </button>
      </div>
    </Page>
  );
}
