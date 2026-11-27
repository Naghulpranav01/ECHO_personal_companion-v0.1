import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Columns2,
  Copy,
  Download,
  FileSearch,
  FileText,
  MessageSquare,
  Mic,
  MicOff,
  Microscope,
  Play,
  Search,
  Send,
  Settings2,
  Share2,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { CoreState, EchoFile, Message } from '../types';
import { Markdown, MessageBubble } from '../components/MessageBubble';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Page,
  PageHeader,
  Select,
  Spinner,
  Tabs,
  toast,
} from '../components/ui';
import { actions, getState, useEcho } from '../lib/store';
import { filesFromAttachments, runTurn } from '../lib/chat';
import { chunksOf, hasContent, keywords } from '../lib/documents';
import { formatDuration } from '../lib/media';
import { speak, stopSpeaking, supportsSpeech, useSpeechRecognition } from '../lib/speech';
import { transferFile } from '../lib/devices';
import { bytes, download, relativeTime, slug } from '../lib/utils';
import { SUGGESTIONS } from '../lib/echo-engine';
import { useUploader } from '../hooks/useUploader';
import { acceptString } from '../lib/parse-files';
import { useRuntimeSuspended } from '../components/PrivacyContext';

export default function Documents() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const files = useEcho((s) => s.files);
  const conversations = useEcho((s) => s.conversations);
  const settings = useEcho((s) => s.settings);
  const devices = useEcho((s) => s.devices);
  const suspended = useRuntimeSuspended();
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const { uploading, upload } = useUploader();

  const docs = useMemo(
    () => files.filter((f) => f.status === 'ready' && f.kind !== 'spreadsheet').sort((a, b) => +new Date(b.addedAt) - +new Date(a.addedAt)),
    [files],
  );

  const paramId = params.get('file');
  const paramTab = params.get('tab');
  const paramPage = Number(params.get('page'));
  const [selectedId, setSelectedId] = useState<string | null>(paramId ?? docs[0]?.id ?? null);
  const file = (paramId ? docs.find((d) => d.id === paramId) : null) ?? docs.find((d) => d.id === selectedId) ?? docs[0] ?? null;

  const [tab, setTab] = useState(paramTab === 'reader' || paramTab === 'ask' ? paramTab : 'overview');
  const [page, setPage] = useState(Number.isInteger(paramPage) && paramPage > 0 ? paramPage : 1);
  const [pageQuery, setPageQuery] = useState('');
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<CoreState>('ready');
  const [compareWith, setCompareWith] = useState<string>('');
  const [compareOpen, setCompareOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const convRef = useRef<Record<string, string>>({});
  const endRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const docVoice = useSpeechRecognition({
    lang: settings.language,
    onInterim: (transcript) => setAsk(transcript),
    onFinal: (transcript) => {
      setAsk(transcript);
      if (transcript.trim() && file && hasContent(file)) {
        void askQuestion(transcript.trim(), [file]);
      }
    },
    onError: (msg) => toast(msg, { tone: 'warn' }),
  });

  useEffect(() => {
    if (paramId && docs.some((d) => d.id === paramId)) setSelectedId(paramId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramId, docs.length]);

  useEffect(() => {
    setPageQuery('');
    setCompareWith('');
    if (!file) {
      setPage(1);
      setTab('overview');
      return;
    }
    const availablePages = (file.pages ?? []).map((item) => item.page);
    const fallbackPage = availablePages.includes(1) ? 1 : availablePages[0] ?? 1;
    setPage(availablePages.includes(paramPage) ? paramPage : fallbackPage);
    setTab(paramTab === 'reader' || (paramTab === 'ask' && hasContent(file)) ? paramTab : 'overview');
  }, [file, paramPage, paramTab]);

  const qaTitle = file ? `Doc Q&A · ${file.name}` : '';
  const qaConversation = conversations.find((c) => c.title === qaTitle) ?? null;
  const messages = qaConversation?.messages ?? [];
  const lastLen = messages[messages.length - 1]?.content.length ?? 0;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages.length, lastLen]);

  useEffect(() => () => {
    mountedRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    busyRef.current = false;
    stopSpeaking();
  }, []);

  useEffect(() => {
    if (!suspended) return;
    abortRef.current?.abort();
    abortRef.current = null;
    busyRef.current = false;
    stopSpeaking();
    setBusy(false);
    setState('ready');
  }, [suspended]);

  const ensureConversation = (f: EchoFile) => {
    if (convRef.current[f.id]) return convRef.current[f.id];
    const existing = conversations.find((c) => c.title === `Doc Q&A · ${f.name}`);
    if (existing) {
      convRef.current[f.id] = existing.id;
      return existing.id;
    }
    const c = actions.createConversation('chat', `Doc Q&A · ${f.name}`);
    convRef.current[f.id] = c.id;
    return c.id;
  };

  const askQuestion = async (text: string, attachments: EchoFile[]) => {
    if (!file || !hasContent(file) || busyRef.current || suspendedRef.current || !text.trim() || attachments.some((item) => !hasContent(item))) return;
    busyRef.current = true;
    setBusy(true);
    setAsk('');
    const cid = ensureConversation(file);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await runTurn({
        conversationId: cid,
        text,
        attachments,
        signal: controller.signal,
        onState: setState,
        notify: (m, tone) => toast(m, { tone }),
        onNavigate: (to) => navigate(to),
        onAssistantDone: (message) => {
          if (!mountedRef.current || controller.signal.aborted || suspendedRef.current) return;
          if (getState().settings.autoSpeak) speak(message.content, { lang: getState().settings.language, rate: getState().settings.rate, pitch: getState().settings.pitch, voiceURI: getState().settings.voiceURI });
        },
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        busyRef.current = false;
        if (mountedRef.current) {
          setBusy(false);
          if (controller.signal.aborted && !suspendedRef.current) setState('ready');
        }
      }
    }
  };

  const regenerate = async (assistantId: string) => {
    if (!file || !qaConversation || busy) return;
    const targetIndex = messages.findIndex((message) => message.id === assistantId && message.role === 'assistant');
    if (targetIndex < 0) return;
    const user = [...messages.slice(0, targetIndex)].reverse().find((message) => message.role === 'user');
    if (!user) return;
    const tail = messages.slice(targetIndex + 1);
    actions.deleteMessage(qaConversation.id, assistantId);
    actions.deleteMessage(qaConversation.id, user.id);
    const attachments = filesFromAttachments(user);
    if (!attachments.some((item) => item.id === file.id)) attachments.push(file);
    await askQuestion(user.content, attachments);
    if (!mountedRef.current || suspendedRef.current) return;
    const latest = getState().conversations.find((conversation) => conversation.id === qaConversation.id);
    if (!latest) return;
    const replacement = latest.messages.slice(-2);
    actions.updateConversation(latest.id, { messages: [...latest.messages.slice(0, -2), ...replacement, ...tail] });
  };

  const compare = async () => {
    const other = docs.find((d) => d.id === compareWith);
    if (!file || !other || !hasContent(file) || !hasContent(other)) return;
    setCompareOpen(false);
    setTab('ask');
    await askQuestion(`Compare ${file.name} with ${other.name}. What are the key differences?`, [file, other]);
  };

  const readerText = file?.pages?.find((p) => p.page === page)?.text ?? (page === 1 ? file?.text ?? '' : '');
  const matchPages = useMemo(() => {
    if (!file || !pageQuery.trim()) return [];
    const q = pageQuery.trim().toLowerCase();
    return (file.pages ?? []).filter((p) => p.text.toLowerCase().includes(q)).map((p) => p.page);
  }, [file, pageQuery]);

  if (!file) {
    return (
      <Page>
        <PageHeader
          eyebrow="DOCUMENT INTELLIGENCE"
          title="Read, understand, question"
          description="Upload documents, eBooks, transcripts, recordings or images. ECHO extracts the text — locally, or with speech-to-text and vision in Global mode — then answers with page-level citations."
        />
        <input ref={fileInput} type="file" accept={acceptString()} multiple className="hidden" onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        <Card>
          <EmptyState
            icon={<FileSearch className="h-6 w-6" />}
            title={uploading ? 'Parsing your document…' : 'No documents yet'}
            description="Add a PDF, slides, eBook, recording or image to get a structured summary, key points and a searchable reader — or ask questions grounded strictly in the file."
            action={
              <Button variant="primary" size="sm" onClick={() => fileInput.current?.click()} loading={uploading} leading={<FileText className="h-4 w-4" />}>
                Upload a document
              </Button>
            }
          />
        </Card>
      </Page>
    );
  }

  const topics = keywords(file.text ?? '', 10);
  const indexed = chunksOf(file).length;
  const canAsk = hasContent(file);
  const parsedPages = Math.max(1, file.pages?.length ?? 1);
  const speakSummary = () => {
    if (!supportsSpeech()) {
      toast('Speech synthesis is not available in this browser', { tone: 'error' });
      return;
    }
    speak(`${file.summary ?? ''} ${(file.keyPoints ?? []).join('. ')}`, { lang: settings.language, rate: settings.rate, pitch: settings.pitch, voiceURI: settings.voiceURI });
  };

  return (
    <Page>
      <PageHeader
        eyebrow="DOCUMENT INTELLIGENCE"
        title="Your documents, understood"
        description="Every answer is grounded in the file's actual text. Citations point to the exact page — nothing is invented."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()} loading={uploading} leading={<FileText className="h-3.5 w-3.5" />}>
              Upload
            </Button>
            <Button variant="primary" size="sm" disabled={!canAsk} onClick={() => navigate(`/chat?new=1&files=${file.id}&q=${encodeURIComponent('Summarise this document')}`)} leading={<MessageSquare className="h-4 w-4" />}>
              Ask in chat
            </Button>
          </>
        }
      />
      <input ref={fileInput} type="file" accept={acceptString()} multiple className="hidden" onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ''; }} />

      <div className="grid gap-4 lg:grid-cols-[252px_1fr]">
        <aside className="space-y-2">
          <div className="mono-label px-1 text-[9px]">Documents · {docs.length}</div>
          <div className="no-scrollbar max-h-[420px] space-y-1 overflow-y-auto pr-1 lg:max-h-none">
            {docs.map((d) => (
              <button
                key={d.id}
                onClick={() => {
                  setSelectedId(d.id);
                  setParams({ file: d.id }, { replace: true });
                }}
                className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors ${d.id === file.id ? 'border-accent/25 bg-accent/[0.08]' : 'border-transparent hover:border-forest-950/[0.07] hover:bg-forest-950/[0.03]'
                  }`}
              >
                <div className="flex items-center gap-2">
                  <FileText className={`h-3.5 w-3.5 shrink-0 ${d.id === file.id ? 'text-accent' : 'text-mist-500'}`} />
                  <span className={`truncate text-[12px] font-medium ${d.id === file.id ? 'text-forest-950' : 'text-mist-200'}`}>{d.name}</span>
                </div>
                <div className="mt-0.5 pl-5 text-[10px] text-mist-600">
                  {d.duration ? formatDuration(d.duration) : d.pageCount ? `${d.pageCount} page${d.pageCount === 1 ? '' : 's'}` : 'preview'} · {relativeTime(d.addedAt)}
                </div>
              </button>
            ))}
          </div>
          <Card className="p-3">
            <div className="mono-label mb-2 text-[9px]">Document actions</div>
            <div className="space-y-1">
              <ActionRow icon={Volume2} label="Read summary aloud" onClick={speakSummary} />
              <ActionRow
                icon={Download}
                label="Export summary"
                onClick={() => {
                  download(`${slug(file.name)}-summary.md`, `# ${file.name}\n\n${file.summary ?? ''}\n\n## Key points\n${(file.keyPoints ?? []).map((p) => `- ${p}`).join('\n')}\n\n_${file.extractedBy === 'whisper' ? 'Transcribed with Whisper and summarised from the transcript.' : file.extractedBy === 'vision' ? 'Read with vision OCR; check the source for OCR errors.' : canAsk ? 'Extracted locally by ECHO.' : 'Preview/metadata only — no searchable text was extracted.'}_`);
                  toast('Summary downloaded', { tone: 'success' });
                }}
              />
              <ActionRow icon={Columns2} label="Compare with another" onClick={() => (!canAsk ? toast('Transcribe or extract text before comparing', { tone: 'warn' }) : docs.filter((d) => hasContent(d)).length < 2 ? toast('Upload a second searchable document to compare', { tone: 'warn' }) : setCompareOpen(true))} />
              <ActionRow icon={Share2} label="Send to a device" onClick={() => setSendOpen(true)} />
            </div>
          </Card>
        </aside>

        <section className="min-w-0">
          <Card className="overflow-hidden">
            <div className="border-b border-forest-950/[0.06] p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mono-label text-accent/80">{file.kind.toUpperCase()}</span>
                    <Badge tone={canAsk ? 'success' : 'neutral'} dot>{canAsk ? 'indexed' : 'preview only'}</Badge>
                    {canAsk && <Badge tone="neutral">{indexed} passages</Badge>}
                    {file.extractedBy === 'whisper' ? <Badge tone="accent">speech-to-text</Badge> : null}
                    {file.extractedBy === 'vision' ? <Badge tone="violet">OCR</Badge> : null}
                  </div>
                  <h2 className="mt-1.5 break-words font-display text-[19px] font-semibold text-forest-950">{file.name}</h2>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-mist-500">
                    <span>
                      {file.duration
                        ? formatDuration(file.duration)
                        : file.pageCount
                          ? `${parsedPages} of ${file.pageCount} page${file.pageCount === 1 ? '' : 's'} parsed`
                          : '1 section'}
                    </span>
                    <span>·</span>
                    <span>{(file.words ?? 0).toLocaleString()} words</span>
                    <span>·</span>
                    <span>{bytes(file.size)}</span>
                    <span>·</span>
                    <span>added {relativeTime(file.addedAt)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button variant="outline" size="sm" onClick={speakSummary} leading={<Volume2 className="h-3.5 w-3.5" />}>
                    Listen
                  </Button>
                  <Button variant="outline" size="sm" disabled={!canAsk || docs.filter((d) => hasContent(d)).length < 2} onClick={() => setCompareOpen(true)} leading={<Columns2 className="h-3.5 w-3.5" />}>
                    Compare
                  </Button>
                </div>
              </div>
            </div>

            <Tabs
              className="px-4 sm:px-5"
              value={tab}
              onChange={setTab}
              tabs={[
                { id: 'overview', label: 'Overview' },
                { id: 'reader', label: !canAsk ? 'Preview' : file.extractedBy === 'whisper' ? 'Transcript' : file.kind === 'image' ? 'Preview text' : 'Read pages' },
                { id: 'ask', label: 'Ask about this file', count: messages.length || undefined, disabled: !canAsk },
              ]}
            />

            <div className="p-4 sm:p-5">
              {tab === 'overview' && (
                <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
                  <div>
                    <div className="mono-label mb-2">{canAsk ? 'Extractive summary' : 'Preview & metadata'}</div>
                    {(file.kind === 'audio' || file.kind === 'video' || file.kind === 'image') && <FilePreview file={file} />}
                    <Markdown content={file.summary ?? '_No summary available._'} className="text-[13px]" />
                    {canAsk ? (
                      <div className="mt-3 flex items-center gap-1.5 rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] px-3 py-2 text-[10.5px] text-mist-500">
                        <Microscope className="h-3.5 w-3.5 shrink-0 text-accent/70" />
                        {file.extractedBy === 'whisper'
                          ? 'Speech was transcribed with a Whisper model, then summarised from the transcript’s own sentences.'
                          : file.extractedBy === 'vision'
                            ? 'Text was read with a vision model. Captions and notes can contain OCR errors — check the source.'
                            : "Generated by the local extractive engine from the document's own sentences. Connect an AI model for semantic summaries."}
                      </div>
                    ) : (
                      <div className="mt-3 rounded-lg border border-accent/15 bg-accent/[0.04] p-3 text-[11px] leading-relaxed text-mist-400">
                        No searchable text was extracted, so grounded Q&A is disabled. Switch to Global AI and upload this file again for {file.kind === 'image' ? 'vision OCR' : 'speech-to-text'}.
                        <Button variant="outline" size="sm" className="mt-2" onClick={() => navigate('/settings')} leading={<Settings2 className="h-3.5 w-3.5" />}>
                          Open Global settings
                        </Button>
                      </div>
                    )}
                    {file.extractionNote && <p className="mt-2 text-[10.5px] leading-relaxed text-mist-500">{file.extractionNote}</p>}
                  </div>
                  <div>
                    <div className="mono-label mb-2">Key points</div>
                    <ol className="space-y-1.5">
                      {(file.keyPoints ?? []).map((p, i) => (
                        <li key={i} className="flex gap-2 rounded-lg border border-forest-950/[0.05] bg-forest-950/[0.02] px-2.5 py-2 text-[11.5px] leading-relaxed text-mist-300">
                          <span className="mt-0.5 font-mono text-[10px] text-accent/70">{String(i + 1).padStart(2, '0')}</span>
                          {p}
                        </li>
                      ))}
                      {!file.keyPoints?.length && <p className="text-[11.5px] text-mist-500">No key points extracted.</p>}
                    </ol>
                    {!!topics.length && (
                      <>
                        <div className="mono-label mb-2 mt-4">Topics</div>
                        <div className="flex flex-wrap gap-1">
                          {topics.map((t) => (
                            <button
                              key={t}
                              onClick={() => {
                                setTab('ask');
                                void askQuestion(`What does this document say about ${t}?`, [file]);
                              }}
                              className="rounded-full border border-forest-950/[0.07] bg-forest-950/[0.02] px-2 py-0.5 text-[10.5px] text-mist-400 transition-colors hover:border-accent/30 hover:text-accent"
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {tab === 'reader' && (
                <div>
                  {!canAsk ? (
                    <div>
                      <FilePreview file={file} />
                      <div className="mt-3 rounded-lg border border-accent/15 bg-accent/[0.04] p-3 text-[11px] leading-relaxed text-mist-400">
                        This is a local preview, not searchable content. Re-upload in Global AI to extract {file.kind === 'image' ? 'text with vision OCR' : 'a speech transcript'}.
                        <Button variant="outline" size="sm" className="mt-2" onClick={() => navigate('/settings')} leading={<Settings2 className="h-3.5 w-3.5" />}>
                          Global settings
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                        <div className="relative flex-1">
                          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mist-600" />
                          <Input
                            value={pageQuery}
                            onChange={(e) => setPageQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && matchPages.length) setPage(matchPages[0]);
                            }}
                            placeholder="Search inside this document…"
                            className="h-9 pl-8 text-[12px]"
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button variant="subtle" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} leading={<ArrowLeft className="h-3.5 w-3.5" />}>
                            Prev
                          </Button>
                          <span className="px-1 font-mono text-[11px] text-mist-400">
                            {page} / {parsedPages}
                          </span>
                          <Button variant="subtle" size="sm" onClick={() => setPage((p) => Math.min(parsedPages, p + 1))} disabled={page >= parsedPages} trailing={<ArrowRight className="h-3.5 w-3.5" />}>
                            Next
                          </Button>
                        </div>
                      </div>
                      {pageQuery.trim() && (
                        <div className="mb-2 text-[11px] text-mist-500">
                          {matchPages.length ? `Found on page${matchPages.length > 1 ? 's' : ''} ${matchPages.join(', ')}` : 'No matches in this document.'}
                        </div>
                      )}
                      <div className="rounded-xl border border-forest-950/[0.07] bg-ink-900/45 p-4 sm:p-5">
                        <div className="mono-label mb-2 text-[9px]">{file.extractedBy === 'whisper' ? 'TRANSCRIPT' : `PAGE ${page}`}</div>
                        <p className="whitespace-pre-wrap text-[12.5px] leading-[1.75] text-mist-300">{readerText || 'This page has no extractable text.'}</p>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[10px] text-mist-600">
                        <span>Page {page} of {parsedPages}</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(readerText);
                              toast('Page text copied', { tone: 'success' });
                            } catch {
                              toast('Clipboard access was not available', { tone: 'error' });
                            }
                          }}
                          leading={<Copy className="h-3 w-3" />}
                        >
                          Copy page
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {tab === 'ask' && (
                <div>
                  <div className="rounded-xl border border-accent/15 bg-accent/[0.04] px-3 py-2 text-[11px] text-mist-400">
                    <Sparkles className="mr-1.5 inline h-3.5 w-3.5 text-accent" />
                    Answers come only from <span className="text-mist-200">{file.name}</span>. Citations open the exact source page.
                  </div>

                  <div className="mt-4 max-h-[420px] space-y-4 overflow-y-auto pr-1">
                    {messages.length ? (
                      messages.map((m, i) => (
                        <MessageBubble
                          key={m.id}
                          message={m}
                          streaming={busy && i === messages.length - 1 && m.role === 'assistant'}
                          onFollowUp={(text) => void askQuestion(text, [file])}
                          onRegenerate={m.role === 'assistant' && !busy ? () => void regenerate(m.id) : undefined}
                          onSpeak={(text) => {
                            if (!supportsSpeech()) return toast('Speech synthesis is not available in this browser', { tone: 'error' });
                            speak(text, { lang: settings.language, rate: settings.rate, pitch: settings.pitch, voiceURI: settings.voiceURI });
                          }}
                          onStopSpeaking={stopSpeaking}
                          isLast={i === messages.length - 1}
                        />
                      ))
                    ) : (
                      <div className="py-6 text-center">
                        <BookOpen className="mx-auto h-7 w-7 text-mist-600" />
                        <p className="mt-2 text-[12.5px] text-mist-400">Ask anything about this document — ECHO will quote the page it came from.</p>
                        <div className="mx-auto mt-3 grid max-w-lg gap-1.5 sm:grid-cols-2">
                          {['Summarise the key points', 'What dates are mentioned?', 'What numbers or totals appear?', 'What actions are required?'].map((q) => (
                            <button
                              key={q}
                              onClick={() => void askQuestion(q, [file])}
                              className="rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] px-2.5 py-1.5 text-[11px] text-mist-400 transition-colors hover:border-accent/30 hover:text-forest-950"
                            >
                              {q}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div ref={endRef} />
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    <Input
                      value={ask}
                      onChange={(e) => setAsk(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && ask.trim()) void askQuestion(ask, [file]);
                      }}
                      placeholder={`Ask anything about ${file.name}…`}
                      className="h-10 flex-1"
                      disabled={busy}
                    />
                    {docVoice.supported && (
                      <Button
                        variant={docVoice.listening ? 'danger' : 'outline'}
                        size="md"
                        disabled={busy}
                        onClick={() => (docVoice.listening ? docVoice.stop() : docVoice.start())}
                        leading={docVoice.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                        title="Ask by voice"
                      >
                        {docVoice.listening ? 'Stop' : 'Voice'}
                      </Button>
                    )}
                    <Button variant="primary" size="md" disabled={!ask.trim() || busy} onClick={() => void askQuestion(ask, [file])} loading={busy} trailing={<Send className="h-4 w-4" />}>
                      Ask
                    </Button>
                  </div>
                  {busy && (
                    <div className="mt-1.5 flex items-center gap-2 text-[10.5px] text-mist-500">
                      <Spinner className="h-3 w-3" />
                      {state === 'analyzing' ? 'Retrieving the most relevant passages…' : 'ECHO is working through the document…'}
                    </div>
                  )}
                </div>
              )}
            </div>
          </Card>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-forest-950/[0.05] bg-forest-950/[0.015] px-3 py-2 text-[10px] text-mist-600">
            <span>{canAsk ? file.extractedBy === 'whisper' ? 'Transcript sent to the configured speech model · summary grounded in the transcript' : file.extractedBy === 'vision' ? 'Image or scanned page sent to the configured vision model · verify OCR against the source' : 'Parsed in-browser · content stays on this device in Local mode' : 'Preview only · no retrieval chunks until text is extracted'}</span>
            {canAsk && <span className="flex items-center gap-1"><FileSearch className="h-3 w-3" /> {indexed} retrieval chunks · BM25 ranked</span>}
          </div>
        </section>
      </div>

      <Modal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="Compare documents"
        description="ECHO will analyse both files and explain the differences, with citations from each."
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setCompareOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" disabled={!compareWith} onClick={compare} leading={<Columns2 className="h-3.5 w-3.5" />}>
              Compare
            </Button>
          </>
        }
      >
        <Field label="Compare with">
          <Select value={compareWith} onChange={(e) => setCompareWith(e.target.value)}>
            <option value="">Select a document…</option>
            {docs.filter((d) => d.id !== file.id && hasContent(d)).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="mt-3 rounded-lg border border-forest-950/[0.06] bg-forest-950/[0.02] p-3 text-[11px] text-mist-400">
          <span className="mono-label text-[8.5px]">CURRENT</span>
          <div className="mt-1 text-mist-200">{file.name}</div>
        </div>
      </Modal>

      <Modal open={sendOpen} onClose={() => setSendOpen(false)} title="Send this file" description="Transfer the file record and extracted text to a paired, online browser session. Original media binaries are not transferred." size="sm">
        <div className="space-y-2">
          {devices.filter((d) => d.online && !d.self).map((d) => (
            <button
              key={d.id}
              onClick={async () => {
                if (sending) return;
                setSending(d.id);
                try {
                  await transferFile(d.id, file);
                  toast(`Delivered ${file.name} to ${d.name}`, { tone: 'success' });
                  setSendOpen(false);
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Transfer failed', { tone: 'error' });
                } finally {
                  setSending(null);
                }
              }}
              disabled={!!sending}
              className="flex w-full items-center gap-2.5 rounded-xl border border-forest-950/[0.07] bg-forest-950/[0.02] p-3 text-left hover:border-accent/30 disabled:opacity-50"
            >
              {sending === d.id ? <Spinner className="h-4 w-4 text-accent" /> : <Send className="h-4 w-4 text-accent" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] text-forest-950">{d.name}</span>
                <span className="block text-[10.5px] text-mist-500">{sending === d.id ? 'Waiting for delivery acknowledgment…' : d.os}</span>
              </span>
            </button>
          ))}
          {!devices.filter((d) => d.online && !d.self).length && (
            <div className="rounded-lg border border-dashed border-forest-950/10 p-4 text-center text-[12px] text-mist-500">
              No paired browser session online.{' '}
              <button onClick={() => navigate('/devices')} className="text-accent hover:text-forest-950">
                Pair a session
              </button>
            </div>
          )}
        </div>
      </Modal>

      {canAsk && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="mono-label text-[8.5px] text-mist-600">Try</span>
          {SUGGESTIONS.slice(0, 3).map((s) => (
            <button key={s.prompt} onClick={() => void askQuestion(s.prompt, [file])} className="rounded-full border border-forest-950/[0.06] px-2.5 py-1 text-[10.5px] text-mist-500 hover:border-accent/25 hover:text-forest-950">
              {s.label}
            </button>
          ))}
        </div>
      )}
    </Page>
  );
}

function FilePreview({ file }: { file: EchoFile }) {
  if (file.previewUrl && file.kind === 'audio') {
    return <audio controls preload="metadata" src={file.previewUrl} className="mb-3 w-full" aria-label={`Preview ${file.name}`} />;
  }
  if (file.previewUrl && file.kind === 'video') {
    return <video controls preload="metadata" poster={file.thumb} src={file.previewUrl} className="mb-3 max-h-72 w-full rounded-xl border border-forest-950/[0.07] bg-forest-950" aria-label={`Preview ${file.name}`} />;
  }
  const src = file.previewUrl || file.thumb;
  if (src) return <img src={src} alt={file.name} className="mb-3 max-h-64 w-full rounded-xl border border-forest-950/[0.07] object-contain" />;
  return (
    <div className="mb-3 flex items-center gap-2 rounded-xl border border-dashed border-forest-950/10 p-5 text-[11.5px] text-mist-500">
      <Play className="h-4 w-4 text-accent" /> Preview is unavailable after reload or for this codec. Re-upload to enable playback.
    </div>
  );
}

function ActionRow({ icon: Icon, label, onClick }: { icon: typeof Volume2; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-mist-300 transition-colors hover:bg-forest-950/[0.04] hover:text-forest-950">
      <Icon className="h-3.5 w-3.5 text-mist-500" />
      {label}
    </button>
  );
}
