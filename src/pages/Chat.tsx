import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  MessageSquare,
  Mic,
  Plus,
  Search,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import type { CoreState, EchoFile, Message } from '../types';
import { AICore } from '../components/AICore';
import { Composer } from '../components/Composer';
import { MessageBubble } from '../components/MessageBubble';
import { Badge, Button, ConfirmDialog, IconButton, Input, Select, Spinner, toast } from '../components/ui';
import { actions, getState, useEcho } from '../lib/store';
import { filesFromAttachments, lastUserMessage, runTurn } from '../lib/chat';
import { speak, stopSpeaking } from '../lib/speech';
import { llmReady, runtimeLabel } from '../lib/llm';
import { SUGGESTIONS } from '../lib/echo-engine';
import { cn, download, relativeTime, slug } from '../lib/utils';
import { useUploader } from '../hooks/useUploader';
import { useRuntimeSuspended } from '../components/PrivacyContext';

export default function Chat() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const conversations = useEcho((s) => s.conversations);
  const files = useEcho((s) => s.files);
  const settings = useEcho((s) => s.settings);
  const suspended = useRuntimeSuspended();

  const convId = params.get('c');
  const conversation = conversations.find((c) => c.id === convId) ?? null;

  const [value, setValue] = useState('');
  const [attached, setAttached] = useState<string[]>(() => (params.get('files') ?? '').split(',').filter(Boolean));
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<CoreState>('ready');
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);
  const bootRef = useRef(false);

  const { uploading, upload, cancel } = useUploader();

  const sorted = [...conversations].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  const filtered = query.trim()
    ? sorted.filter((c) => {
        const q = query.toLowerCase();
        return c.title.toLowerCase().includes(q) || c.messages.some((m) => m.content.toLowerCase().includes(q));
      })
    : sorted;

  const speakMessage = useCallback((message: Message) => {
    const s = getState().settings;
    stopSpeaking();
    setSpeakingId(message.id);
    speak(message.content, {
      voiceURI: s.voiceURI,
      lang: s.language,
      rate: s.rate,
      pitch: s.pitch,
      onStart: () => setState('speaking'),
      onEnd: () => {
        setSpeakingId(null);
        setState('ready');
      },
    });
  }, []);

  const sendTo = useCallback(
    async (cid: string, text: string, attachIds: string[], scope?: { spreadsheetId?: string; sheet?: string }) => {
      if (busyRef.current || suspended) return;
      busyRef.current = true;
      setBusy(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const attach = getState().files.filter((f) => attachIds.includes(f.id));
      try {
        await runTurn({
          conversationId: cid,
          text,
          attachments: attach,
          spreadsheetId: scope?.spreadsheetId,
          sheet: scope?.sheet,
          signal: controller.signal,
          onState: setState,
          notify: (m, tone) => toast(m, { tone }),
          onNavigate: (to) => navigate(to),
          onAssistantDone: (message) => {
            if (!controller.signal.aborted && !suspended && getState().settings.autoSpeak) speakMessage(message);
          },
        });
      } finally {
        if (abortRef.current === controller) {
          busyRef.current = false;
          setBusy(false);
          abortRef.current = null;
        }
      }
    },
    [navigate, speakMessage, suspended],
  );

  // Handle ?q= (from Home / deep links) once per mount
  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    const q = params.get('q') ?? '';
    const ids = (params.get('files') ?? '').split(',').filter(Boolean);
    if (!q && !ids.length) return;
    let cid = params.get('c');
    if (!cid) cid = actions.createConversation('chat').id;
    navigate(`/chat?c=${cid}`, { replace: true });
    void sendTo(cid, q, ids, { sheet: params.get('sheet') ?? undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastLen = conversation?.messages[conversation.messages.length - 1]?.content.length ?? 0;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: busy ? 'auto' : 'smooth' });
  }, [conversation?.messages.length, lastLen, busy]);

  useEffect(() => {
    if (!busy && !speakingId) setState('ready');
  }, [busy, speakingId]);

  const submit = () => {
    const text = value.trim();
    if (!text && !attached.length) return;
    if (busy || suspended) return;
    let cid = convId;
    if (!cid || !conversation) {
      cid = actions.createConversation('chat').id;
      navigate(`/chat?c=${cid}`, { replace: true });
    }
    const ids = attached;
    setValue('');
    setAttached([]);
    void sendTo(cid, text, ids);
  };

  const stop = () => {
    abortRef.current?.abort();
    cancel();
    stopSpeaking();
    busyRef.current = false;
    setBusy(false);
    setState('ready');
    setSpeakingId(null);
  };

  useEffect(() => {
    if (suspended) stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suspended]);

  useEffect(() => () => {
    abortRef.current?.abort();
    abortRef.current = null;
    busyRef.current = false;
    stopSpeaking();
  }, []);

  const regenerate = () => {
    if (!conversation || busy) return;
    const user = lastUserMessage(conversation.id);
    if (!user) return;
    const last = conversation.messages[conversation.messages.length - 1];
    if (last && last.role === 'assistant') actions.deleteMessage(conversation.id, last.id);
    const userMsg = [...conversation.messages].reverse().find((m) => m.role === 'user');
    if (!userMsg) return;
    actions.deleteMessage(conversation.id, userMsg.id);
    const attach = filesFromAttachments(userMsg);
    void sendTo(conversation.id, userMsg.content, attach.map((f) => f.id), {
      spreadsheetId: userMsg.spreadsheetId,
      sheet: userMsg.sheet,
    });
  };

  const exportChat = () => {
    if (!conversation) return;
    const body = conversation.messages
      .map(
        (m) =>
          `### ${m.role === 'user' ? 'You' : 'ECHO'} · ${new Date(m.createdAt).toLocaleString('en-GB')}\n\n${m.content}${
            m.citations?.length ? `\n\nSources: ${m.citations.map((c) => c.title).join(', ')}` : ''
          }`,
      )
      .join('\n\n---\n\n');
    download(`${slug(conversation.title)}.md`, `# ${conversation.title}\n\n_Exported from ECHO · ${new Date().toLocaleString('en-GB')}_\n\n${body}`);
    toast('Conversation exported', { tone: 'success' });
  };

  const newChat = () => {
    setValue('');
    setAttached([]);
    navigate('/chat?new=1');
  };

  const initialFiles = params.get('files');
  useEffect(() => {
    if (initialFiles) setAttached(initialFiles.split(',').filter(Boolean));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFiles]);

  return (
    <div className="flex h-full min-h-0">
      <aside className="hidden w-[272px] shrink-0 flex-col border-r border-forest-950/[0.06] lg:flex">
        <div className="flex items-center justify-between gap-2 border-b border-forest-950/[0.06] px-3 py-3">
          <div className="mono-label text-[9px]">Conversations</div>
          <button
            onClick={newChat}
            className="flex items-center gap-1 rounded-lg border border-accent/25 bg-accent/10 px-2 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-accent/15"
          >
            <Plus className="h-3 w-3" /> New
          </button>
        </div>
        <div className="relative px-3 py-2.5">
          <Search className="pointer-events-none absolute left-5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mist-600" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search conversations" className="h-9 pl-8 text-[12px]" />
        </div>
        <div className="no-scrollbar flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
          {filtered.map((c) => {
            const active = c.id === convId;
            const last = c.messages[c.messages.length - 1];
            return (
              <div
                key={c.id}
                className={cn(
                  'group relative rounded-xl border px-2.5 py-2 transition-colors',
                  active ? 'border-accent/20 bg-accent/[0.08]' : 'border-transparent hover:border-forest-950/[0.06] hover:bg-forest-950/[0.03]',
                )}
              >
                <button onClick={() => navigate(`/chat?c=${c.id}`)} className="block w-full text-left">
                  <div className="flex items-center gap-1.5">
                    {c.channel === 'voice' ? <Mic className="h-3 w-3 shrink-0 text-accent/70" /> : <MessageSquare className="h-3 w-3 shrink-0 text-mist-500" />}
                    <span className={cn('truncate text-[12px] font-medium', active ? 'text-forest-950' : 'text-mist-200')}>{c.title}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-mist-600">
                    <span>{relativeTime(c.updatedAt)}</span>
                    <span>·</span>
                    <span>{c.messages.length} msg</span>
                  </div>
                  {last && <div className="mt-0.5 line-clamp-1 text-[10.5px] text-mist-500">{last.content.replace(/[#*_`>]/g, '').slice(0, 80)}</div>}
                </button>
                <button
                  onClick={() => setConfirmDelete(c.id)}
                  className="absolute right-1.5 top-1.5 rounded p-1 text-mist-600 opacity-0 transition-opacity hover:bg-rose-400/10 hover:text-rose-300 group-hover:opacity-100"
                  aria-label="Delete conversation"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          {!filtered.length && (
            <p className="px-3 py-8 text-center text-[11.5px] text-mist-600">
              {query ? 'No conversations match that search.' : 'No conversations yet.'}
            </p>
          )}
        </div>
        <div className="border-t border-forest-950/[0.06] p-3">
          <button
            onClick={() => setConfirmClear(true)}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] text-mist-500 transition-colors hover:bg-forest-950/[0.04] hover:text-rose-300"
          >
            <Trash2 className="h-3 w-3" /> Clear all history
          </button>
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-forest-950/[0.06] px-3 sm:px-4">
          <button onClick={() => navigate('/home')} className="icon-btn h-8 w-8 lg:hidden" aria-label="Back to home">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium text-forest-950">{conversation?.title ?? 'New conversation'}</div>
            <div className="flex items-center gap-1.5 text-[10px] text-mist-500">
              {busy ? (
                <>
                  <Spinner className="h-3 w-3" />
                  <span>{state === 'searching' ? 'Searching the web…' : state === 'analyzing' ? 'Analysing your files…' : 'ECHO is thinking…'}</span>
                </>
              ) : (
                <>
                  <span>{conversation ? `${conversation.messages.length} messages` : 'Ask anything'}</span>
                  <span>·</span>
                  <span className={llmReady(settings) ? 'text-emerald-300/80' : 'text-accent/70'}>{runtimeLabel(settings)}</span>
                </>
              )}
            </div>
          </div>

          {conversations.length > 0 && (
            <Select
              value={convId ?? ''}
              onChange={(e) => navigate(e.target.value ? `/chat?c=${e.target.value}` : '/chat?new=1')}
              className="h-8 max-w-[150px] text-[11px] lg:hidden"
              aria-label="Switch conversation"
            >
              <option value="">New conversation</option>
              {sorted.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </Select>
          )}

          <IconButton label="New conversation" onClick={newChat} className="h-8 w-8">
            <SquarePen className="h-4 w-4" />
          </IconButton>
          {conversation && (
            <IconButton label="Export conversation" onClick={exportChat} className="h-8 w-8">
              <Download className="h-4 w-4" />
            </IconButton>
          )}
          {speakingId && (
            <Button variant="ghost" size="sm" onClick={stop} className="h-8 px-2 text-accent">
              <X className="h-3.5 w-3.5" /> Stop voice
            </Button>
          )}
        </header>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-4 sm:px-6">
          {!conversation || !conversation.messages.length ? (
            <div className="mx-auto flex max-w-2xl flex-col items-center pt-4 text-center sm:pt-10">
              <AICore state={busy ? state : 'ready'} size={170} showStatus={false} onClick={() => navigate('/voice')} label="Open voice assistant" />
              <h2 className="mt-6 font-display text-xl font-semibold text-forest-950 sm:text-2xl">
                {settings.name ? `Hey ${settings.name.split(' ')[0]}, what's on your mind?` : 'What would you like to do?'}
              </h2>
              <p className="mt-1.5 max-w-md text-[12.5px] leading-relaxed text-mist-400">
                Ask a question, upload a document, analyse a spreadsheet, search the web, or set a reminder. ECHO routes to the right tool automatically.
              </p>
              <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s.label}
                    onClick={() => {
                      if (!convId) {
                        const c = actions.createConversation('chat');
                        navigate(`/chat?c=${c.id}`, { replace: true });
                        void sendTo(c.id, s.prompt, []);
                      } else {
                        void sendTo(convId, s.prompt, []);
                      }
                    }}
                    className="group flex items-center gap-3 rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] px-3.5 py-3 text-left transition-all hover:border-accent/30 hover:bg-accent/[0.05]"
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-forest-950/[0.07] bg-forest-950/[0.03] text-accent/80">
                      <MessageSquare className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-medium text-forest-950">{s.label}</span>
                      <span className="block truncate text-[10.5px] text-mist-500">{s.prompt}</span>
                    </span>
                  </button>
                ))}
              </div>
              <div className="mt-5 flex items-center gap-2 text-[10.5px] text-mist-600">
                <Mic className="h-3 w-3" /> Use the mic in the composer to talk instead of typing
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6">
              {conversation.messages.map((m, i) => (
                <MessageBubble
                  key={m.id}
                  message={m}
                  streaming={busy && i === conversation.messages.length - 1 && m.role === 'assistant'}
                  speaking={speakingId === m.id}
                  isLast={i === conversation.messages.length - 1}
                  onFollowUp={(text) => {
                    if (busy) return;
                    void sendTo(conversation.id, text, []);
                  }}
                  onRegenerate={m.role === 'assistant' ? regenerate : undefined}
                  onSpeak={() => speakMessage(m)}
                  onStopSpeaking={stop}
                />
              ))}
              <div ref={endRef} />
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-forest-950/[0.06] bg-ink-900/45 px-3 pb-16 pt-3 backdrop-blur-xl sm:px-6 lg:pb-4">
          <div className="mx-auto max-w-3xl">
            <Composer
              value={value}
              onChange={setValue}
              onSend={submit}
              busy={busy || uploading}
              onStop={stop}
              files={files}
              attached={attached}
              onToggleAttach={(id) => setAttached((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]))}
              onUpload={async (list) => {
                const added = await upload(list);
                setAttached((a) => [...new Set([...a, ...added.filter((f) => f.status === 'ready').map((f) => f.id)])]);
              }}
              autoFocus
            />
            <div className="mt-1.5 flex items-center justify-between px-1 text-[10px] text-mist-600">
              <span>Enter to send · Shift+Enter for a new line</span>
              <span>{llmReady(settings) ? 'Answers grounded in your files with an AI model' : 'Local engine · documents, data, memory & search'}</span>
            </div>
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) {
            actions.deleteConversation(confirmDelete);
            if (confirmDelete === convId) navigate('/chat?new=1', { replace: true });
            toast('Conversation deleted');
          }
        }}
        title="Delete this conversation?"
        description="The messages will be removed from this browser. This cannot be undone."
        confirmLabel="Delete"
        destructive
      />
      <ConfirmDialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        onConfirm={() => {
          actions.clearConversations();
          navigate('/chat?new=1', { replace: true });
          toast('Conversation history cleared');
        }}
        title="Clear all conversations?"
        description="Every conversation in this workspace will be permanently deleted."
        confirmLabel="Clear all"
        destructive
      />
    </div>
  );
}
