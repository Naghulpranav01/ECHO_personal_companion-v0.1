import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowUpRight,
  FileSearch,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  MessageSquare,
  Mic,
  MicOff,
  Music,
  Search,
  Send,
  Table2,
  Trash2,
  UploadCloud,
  Video,
  X,
} from 'lucide-react';
import type { EchoFile, EchoFileKind } from '../types';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Page,
  PageHeader,
  Spinner,
  Stat,
  Tabs,
  toast,
} from '../components/ui';
import { actions, useEcho } from '../lib/store';
import { useSpeechRecognition } from '../lib/speech';
import { hasContent } from '../lib/documents';
import { acceptString, SUPPORTED_TYPES } from '../lib/parse-files';
import { transferFile, findLive } from '../lib/devices';
import { formatDuration } from '../lib/media';
import { bytes, relativeTime } from '../lib/utils';
import { useUploader } from '../hooks/useUploader';

const KIND_ICON: Record<EchoFileKind, typeof FileText> = {
  document: FileText,
  spreadsheet: Table2,
  text: FileText,
  image: ImageIcon,
  audio: Music,
  video: Video,
  other: FileText,
};

const KIND_TONE: Record<EchoFileKind, 'accent' | 'success' | 'violet' | 'neutral' | 'warn'> = {
  document: 'accent',
  spreadsheet: 'success',
  text: 'neutral',
  image: 'violet',
  audio: 'success',
  video: 'warn',
  other: 'neutral',
};

const isDoc = (k: EchoFileKind) => k === 'document' || k === 'text' || k === 'other';
const isMedia = (k: EchoFileKind) => k === 'audio' || k === 'video';

export default function FilesPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const files = useEcho((s) => s.files);
  const devices = useEcho((s) => s.devices);
  const settings = useEcho((s) => s.settings);
  const { uploading, progress, upload } = useUploader();
  const requestedTab = params.get('tab');
  const [tab, setTab] = useState(['all', 'documents', 'sheets', 'media', 'images'].includes(requestedTab ?? '') ? requestedTab! : 'all');
  const [query, setQuery] = useState('');
  const [dragging, setDragging] = useState(false);
  const [sendFile, setSendFile] = useState<EchoFile | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<EchoFile | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files
      .filter((f) =>
        tab === 'all'
          ? true
          : tab === 'documents'
            ? isDoc(f.kind)
            : tab === 'sheets'
              ? f.kind === 'spreadsheet'
              : tab === 'media'
                ? isMedia(f.kind)
                : f.kind === 'image',
      )
      .filter((f) => (q ? f.name.toLowerCase().includes(q) || (f.summary ?? '').toLowerCase().includes(q) : true))
      .sort((a, b) => +new Date(b.addedAt) - +new Date(a.addedAt));
  }, [files, tab, query]);

  const totalSize = files.reduce((a, f) => a + f.size, 0);
  const words = files.reduce((a, f) => a + (f.words ?? 0), 0);
  const onlineDevices = devices.filter((d) => d.online && !d.self);

  const onFiles = (list: File[]) => {
    if (!list.length) return;
    void upload(list);
  };

  const chooseTab = (next: string) => {
    setTab(next);
    const query = new URLSearchParams(params);
    if (next === 'all') query.delete('tab');
    else query.set('tab', next);
    setParams(query, { replace: true });
  };

  useEffect(() => {
    const requested = params.get('tab');
    if (requested && ['all', 'documents', 'sheets', 'media', 'images'].includes(requested)) setTab(requested);
  }, [params]);

  useEffect(() => {
    if (params.get('upload') !== '1') return;
    inputRef.current?.click();
    const query = new URLSearchParams(params);
    query.delete('upload');
    setParams(query, { replace: true });
  }, [params, setParams]);

  const fileVoice = useSpeechRecognition({
    lang: settings.language,
    onInterim: (transcript) => {
      setQuery(transcript.trim().replace(/^(open|show|find|search|analyze|analyse)\s+/i, ''));
    },
    onFinal: (transcript) => {
      const clean = transcript.trim();
      setQuery(clean.replace(/^(open|show|find|search|analyze|analyse)\s+/i, ''));
      if (!clean) return;
      const target = clean.replace(/^(open|show|find|search|analyze|analyse)\s+/i, '').toLowerCase();
      const match = files.find((f) => f.name.toLowerCase().includes(target));
      if (match && /^(open|show|analyze|analyse)\b/i.test(clean)) {
        if (match.kind === 'spreadsheet') navigate(`/data?file=${match.id}`);
        else navigate(`/documents?file=${match.id}`);
        toast(`Opening ${match.name}`, { tone: 'success' });
      }
    },
    onError: (msg) => toast(msg, { tone: 'warn' }),
  });

  return (
    <Page>
      <PageHeader
        eyebrow="MY FILES"
        title="Every file, one library"
        description="Drop in documents, spreadsheets, slides, EPUBs, ZIPs, code, images, audio or video. Text is extracted locally; Global mode adds speech transcription and vision OCR. Only files with extracted content become searchable."
        actions={
          <div className="flex items-center gap-2">
            {fileVoice.supported && (
              <Button
                variant={fileVoice.listening ? 'danger' : 'outline'}
                size="sm"
                onClick={() => (fileVoice.listening ? fileVoice.stop() : fileVoice.start())}
                leading={fileVoice.listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                title="Say 'open [filename]' or search by voice"
              >
                {fileVoice.listening ? 'Listening…' : 'Voice access'}
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={() => inputRef.current?.click()} leading={<UploadCloud className="h-4 w-4" />} loading={uploading}>
              Upload files
            </Button>
          </div>
        }
      />

      <input
        ref={inputRef}
        type="file"
        accept={acceptString()}
        multiple
        className="hidden"
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Stat label="Files" value={files.length} hint={bytes(totalSize)} icon={<FolderOpen className="h-4 w-4" />} accent />
        <Stat label="Documents" value={files.filter((f) => isDoc(f.kind)).length} hint={`${files.filter((f) => f.kind === 'spreadsheet').length} spreadsheets`} icon={<FileText className="h-4 w-4" />} />
        <Stat label="Media" value={files.filter((f) => isMedia(f.kind)).length} hint={`${files.filter((f) => f.kind === 'image').length} images`} icon={<Video className="h-4 w-4" />} />
        <Stat label="Words / cells" value={words.toLocaleString()} hint="Extracted content" icon={<FileSearch className="h-4 w-4" />} />
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          onFiles(Array.from(e.dataTransfer.files ?? []));
        }}
        className={`mt-4 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition-colors sm:py-10 ${dragging ? 'border-accent/60 bg-accent/[0.07]' : 'border-forest-950/[0.09] bg-forest-950/[0.015] hover:border-accent/25'
          }`}
      >
        <div className="relative mb-3">
          <div className="absolute inset-0 rounded-2xl bg-accent/15 blur-2xl" />
          <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-accent/25 bg-accent/10 text-accent">
            {uploading ? <Spinner className="h-5 w-5" /> : <UploadCloud className="h-5 w-5" />}
          </div>
        </div>
        {uploading ? (
          <>
            <div className="text-[13.5px] font-medium text-forest-950">
              Processing {progress.done + 1 > progress.total ? progress.total : progress.done + 1} of {progress.total}…
            </div>
            <div className="mt-2 h-1 w-48 overflow-hidden rounded-full bg-forest-950/10">
              <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${(progress.done / Math.max(progress.total, 1)) * 100}%` }} />
            </div>
          </>
        ) : (
          <>
            <div className="text-[13.5px] font-medium text-forest-950">Drop anything here, or browse</div>
            <div className="mt-1 max-w-md text-[11.5px] leading-relaxed text-mist-500">
              PDF, Office, OpenDocument, EPUB, ZIP, code, subtitles, images, MP3, WAV, MP4, MOV and more. Media up to 300–500 MB;
              speech-to-text and image OCR run in Global mode.
            </div>
            <div className="mt-3 flex flex-wrap justify-center gap-1">
              {SUPPORTED_TYPES.map((t) => (
                <span key={t} className="rounded border border-forest-950/[0.07] bg-forest-950/[0.03] px-1.5 py-0.5 font-mono text-[9px] text-mist-500">
                  {t}
                </span>
              ))}
            </div>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => inputRef.current?.click()}>
              Choose files
            </Button>
          </>
        )}
      </div>

      <Card className="mt-4 p-3 sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mist-600" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your files…" className="pl-9" />
          </div>
          <Button variant="ghost" size="md" onClick={() => setConfirmClear(true)} disabled={!files.length} leading={<Trash2 className="h-3.5 w-3.5" />}>
            Delete all
          </Button>
        </div>
        <Tabs
          className="mt-3"
          value={tab}
          onChange={chooseTab}
          tabs={[
            { id: 'all', label: 'All', count: files.length },
            { id: 'documents', label: 'Documents', count: files.filter((f) => isDoc(f.kind)).length },
            { id: 'sheets', label: 'Spreadsheets', count: files.filter((f) => f.kind === 'spreadsheet').length },
            { id: 'media', label: 'Audio & video', count: files.filter((f) => isMedia(f.kind)).length },
            { id: 'images', label: 'Images', count: files.filter((f) => f.kind === 'image').length },
          ]}
        />
      </Card>

      {filtered.length ? (
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {filtered.map((file) => {
            const Icon = KIND_ICON[file.kind];
            const searchable = hasContent(file);
            const open = () => navigate(file.kind === 'spreadsheet' ? `/data?file=${file.id}` : `/documents?file=${file.id}`);
            return (
              <Card key={file.id} className="group p-4 hover:border-accent/20">
                <div className="flex items-start gap-3">
                  <button onClick={open} aria-label={`Open ${file.name}`} className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-forest-950/[0.08] bg-forest-950/[0.03] text-accent/80">
                    {file.thumb ? <img src={file.thumb} alt="" className="h-full w-full object-cover" /> : <Icon className="h-5 w-5" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <button onClick={open} className="block w-full text-left">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-forest-950">{file.name}</span>
                        {file.source === 'transfer' && <Badge tone="violet">received</Badge>}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-mist-600">
                        <Badge tone={KIND_TONE[file.kind]}>{file.kind}</Badge>
                        <span>{bytes(file.size)}</span>
                        <span>·</span>
                        <span>{relativeTime(file.addedAt)}</span>
                        {file.duration ? (
                          <>
                            <span>·</span>
                            <span>{formatDuration(file.duration)}</span>
                          </>
                        ) : null}
                        {file.pageCount ? (
                          <>
                            <span>·</span>
                            <span>{file.pageCount} pages</span>
                          </>
                        ) : null}
                        {file.sheets?.length ? (
                          <>
                            <span>·</span>
                            <span>{file.sheets.length} sheets</span>
                          </>
                        ) : null}
                        {file.extractedBy === 'whisper' ? <Badge tone="accent">transcribed</Badge> : null}
                        {file.extractedBy === 'vision' ? <Badge tone="violet">OCR</Badge> : null}
                      </div>
                    </button>
                    <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-relaxed text-mist-400">
                      {file.status === 'processing'
                        ? 'Parsing…'
                        : file.status === 'error'
                          ? file.error
                          : (file.summary ?? '').replace(/[*#]/g, '').slice(0, 180) || 'Ready to analyse.'}
                    </p>
                  </div>
                  <button onClick={() => setPendingDelete(file)} className="rounded p-1 text-mist-600 opacity-0 transition-all hover:bg-rose-400/10 hover:text-rose-300 group-hover:opacity-100 focus:opacity-100" aria-label="Delete file">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-forest-950/[0.06] pt-2.5">
                  <Button variant="subtle" size="sm" onClick={open} leading={<ArrowUpRight className="h-3.5 w-3.5" />}>
                    {file.kind === 'spreadsheet' ? 'Open in Data Lab' : 'Open'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      navigate(
                        `/chat?new=1&files=${file.id}&q=${encodeURIComponent(
                          file.kind === 'spreadsheet' ? 'Give me an overview of this dataset' : 'Summarise this file and list the key points',
                        )}`,
                      )
                    }
                    disabled={!searchable}
                    leading={<MessageSquare className="h-3.5 w-3.5" />}
                  >
                    Ask ECHO
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      if (!onlineDevices.length) {
                        toast('No paired device is online', { description: 'Pair a device in Connected Devices first.', tone: 'warn' });
                        return;
                      }
                      setSendFile(file);
                    }}
                    leading={<Send className="h-3.5 w-3.5" />}
                  >
                    Send
                  </Button>
                  <span className="ml-auto text-[10px] text-mist-600">{file.status === 'error' ? <span className="text-rose-300">failed</span> : searchable ? 'indexed' : 'preview'}</span>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card className="mt-4">
          <EmptyState
            icon={<FolderOpen className="h-6 w-6" />}
            title={files.length ? 'No files match that filter' : 'No files yet'}
            description={
              files.length
                ? 'Try another category or clear the search.'
                : 'Upload documents, spreadsheets, code, images, audio or video to unlock grounded answers and analysis.'
            }
            action={
              <Button variant="primary" size="sm" onClick={() => inputRef.current?.click()} leading={<UploadCloud className="h-4 w-4" />}>
                Upload a file
              </Button>
            }
          />
        </Card>
      )}

      <Modal
        open={!!sendFile}
        onClose={() => setSendFile(null)}
        title="Send to a paired browser session"
        description="Transfer the file record and any extracted text over the paired session. Original media binaries are not transferred."
        size="sm"
      >
        <div className="space-y-2">
          {onlineDevices.map((d) => (
            <button
              key={d.id}
              onClick={async () => {
                if (!sendFile || sendingId) return;
                setSendingId(d.id);
                try {
                  await transferFile(d.id, sendFile);
                  toast(`Delivered ${sendFile.name} to ${d.name}`, { tone: 'success' });
                  setSendFile(null);
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Transfer failed', { tone: 'error' });
                } finally {
                  setSendingId(null);
                }
              }}
              disabled={!findLive(d.id) || !!sendingId}
              className="flex w-full items-center gap-3 rounded-xl border border-forest-950/[0.07] bg-forest-950/[0.02] p-3 text-left transition-colors hover:border-accent/30 hover:bg-accent/[0.05] disabled:opacity-40"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-forest-950/[0.07] bg-forest-950/[0.03] text-accent">
                {sendingId === d.id ? <Spinner className="h-4 w-4" /> : <Send className="h-4 w-4" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-forest-950">{d.name}</span>
                <span className="block truncate text-[10.5px] text-mist-500">{sendingId === d.id ? 'Waiting for delivery acknowledgment…' : `${d.os} · ${d.online ? 'online' : 'offline'}`}</span>
              </span>
            </button>
          ))}
          {!onlineDevices.length && (
            <p className="rounded-lg border border-dashed border-forest-950/10 p-4 text-center text-[12px] text-mist-500">
              No paired browser session is online. Open ECHO in another tab in this browser and pair it.
            </p>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          actions.deleteFile(pendingDelete.id);
          setPendingDelete(null);
          toast('File deleted');
        }}
        title={`Delete ${pendingDelete?.name ?? 'this file'}?`}
        description="Its extracted text, preview and analysis will be removed from this browser. This cannot be undone."
        confirmLabel="Delete file"
        destructive
      />

      <ConfirmDialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        onConfirm={() => {
          actions.clearFiles();
          toast('All files deleted');
        }}
        title="Delete every uploaded file?"
        description="Documents and spreadsheets stored in this browser will be removed. Conversations and memories stay."
        confirmLabel="Delete all files"
        destructive
      />
    </Page>
  );
}
