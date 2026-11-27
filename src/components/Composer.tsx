import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUp,
  FileText,
  Loader2,
  Mic,
  Paperclip,
  Square,
  Table2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { EchoFile } from '../types';
import { supportsRecognition, useSpeechRecognition } from '../lib/speech';
import { cn, bytes } from '../lib/utils';
import { useEcho } from '../lib/store';
import { acceptString } from '../lib/parse-files';
import { toast } from './ui';
import { useRuntimeSuspended } from './PrivacyContext';

export function Composer({
  value,
  onChange,
  onSend,
  busy,
  onStop,
  files,
  attached,
  onToggleAttach,
  onUpload,
  placeholder = 'Ask ECHO anything — type, speak, or attach a file…',
  compact,
  autoFocus,
  hint,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy?: boolean;
  onStop?: () => void;
  files: EchoFile[];
  attached: string[];
  onToggleAttach: (id: string) => void;
  onUpload: (files: File[]) => void;
  placeholder?: string;
  compact?: boolean;
  autoFocus?: boolean;
  hint?: React.ReactNode;
  className?: string;
}) {
  const language = useEcho((s) => s.settings.language);
  const suspended = useRuntimeSuspended();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const [interim, setInterim] = useState('');
  const [attachOpen, setAttachOpen] = useState(false);
  const [dragging, setDragging] = useState(false);

  const rec = useSpeechRecognition({
    lang: language,
    onFinal: (text) => {
      const base = valueRef.current.trimEnd();
      onChange(base ? `${base} ${text}` : text);
      setInterim('');
    },
    onInterim: setInterim,
    onError: (m) => toast(m, { tone: 'error' }),
  });

  useEffect(() => {
    rec.setLang(language);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  useEffect(() => {
    if (!suspended) return;
    rec.abort();
    setInterim('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suspended]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(compact ? 120 : 200, Math.max(compact ? 24 : 28, el.scrollHeight))}px`;
  }, [value, compact]);

  useEffect(() => {
    if (autoFocus) textareaRef.current?.focus();
  }, [autoFocus]);

  const attachedFiles = files.filter((f) => attached.includes(f.id));
  const canSend = (value.trim().length > 0 || attachedFiles.length > 0) && !busy;

  const submit = () => {
    if (busy || suspended) return;
    if (!canSend) return;
    if (rec.listening) rec.stop();
    setInterim('');
    onSend();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const toggleMic = () => {
    if (suspended) return;
    if (!supportsRecognition()) {
      toast('Live speech isn’t available in this browser', {
        description: 'Chrome or Edge supports on-device dictation. You can still type or use the Voice screen with audio playback.',
        tone: 'warn',
      });
      return;
    }
    if (rec.listening) {
      rec.stop();
      setInterim('');
    } else {
      rec.start();
    }
  };

  return (
    <div
      className={cn('relative', className)}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const dropped = Array.from(e.dataTransfer.files ?? []);
        if (dropped.length) onUpload(dropped);
      }}
    >
      <div
        className={cn(
          'relative rounded-2xl border bg-ink-900/70 backdrop-blur-xl transition-all duration-300',
          'border-forest-950/[0.09] focus-within:border-accent/45 focus-within:shadow-[0_0_0_3px_rgb(var(--accent)/0.08),0_18px_50px_-30px_rgb(var(--accent)/0.55)]',
          dragging && 'border-accent/60 bg-accent/[0.05]',
          compact && 'rounded-xl',
        )}
      >
        {!!attachedFiles.length && (
          <div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
            {attachedFiles.map((f) => (
              <span
                key={f.id}
                className="inline-flex max-w-[220px] items-center gap-1.5 rounded-lg border border-accent/20 bg-accent/[0.07] px-2 py-1 text-[10.5px] text-accent"
              >
                {f.kind === 'spreadsheet' ? <Table2 className="h-3 w-3 shrink-0" /> : <FileText className="h-3 w-3 shrink-0" />}
                <span className="truncate">{f.name}</span>
                <button
                  onClick={() => onToggleAttach(f.id)}
                  className="rounded p-0.5 hover:bg-forest-950/10"
                  aria-label={`Remove ${f.name}`}
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          placeholder={placeholder}
          className={cn(
            'w-full resize-none bg-transparent px-4 pt-3.5 text-[13.5px] leading-relaxed text-forest-950 placeholder:text-mist-500 focus:outline-none',
            compact ? 'pb-2' : 'pb-3',
          )}
          style={{ maxHeight: compact ? 120 : 200 }}
        />

        {interim && (
          <div className="flex items-center gap-1.5 px-4 pb-1 text-[11px] italic text-mist-400" aria-live="polite">
            <Mic className="h-3 w-3 shrink-0" />
            <span className="truncate">{interim}</span>
          </div>
        )}

        <div className="flex items-center gap-1 px-2 pb-2">
          <div className="relative">
            <button
              onClick={() => setAttachOpen((o) => !o)}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-lg transition-colors',
                attachOpen ? 'bg-accent/15 text-accent' : 'text-mist-400 hover:bg-forest-950/[0.06] hover:text-forest-950',
              )}
              aria-label="Attach a file"
              title="Attach a file"
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <AnimatePresence>
              {attachOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setAttachOpen(false)} />
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.98 }}
                    transition={{ duration: 0.18 }}
                    className="glass-deep absolute bottom-11 left-0 z-40 w-[290px] p-2 shadow-panel"
                  >
                    <button
                      onClick={() => {
                        setAttachOpen(false);
                        fileRef.current?.click();
                      }}
                      className="mb-1 flex w-full items-center gap-2.5 rounded-lg border border-accent/25 bg-accent/[0.08] px-2.5 py-2 text-[12px] font-medium text-accent transition-colors hover:bg-accent/[0.14]"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Upload from this device
                    </button>
                    <div className="mono-label px-2 pb-1 pt-2 text-[8.5px]">Recent files</div>
                    {files.length ? (
                      <div className="max-h-52 overflow-y-auto">
                        {files.slice(0, 8).map((f) => {
                          const on = attached.includes(f.id);
                          return (
                            <button
                              key={f.id}
                              onClick={() => onToggleAttach(f.id)}
                              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-forest-950/[0.05]"
                            >
                              {f.kind === 'spreadsheet' ? (
                                <Table2 className="h-3.5 w-3.5 shrink-0 text-mist-400" />
                              ) : (
                                <FileText className="h-3.5 w-3.5 shrink-0 text-mist-400" />
                              )}
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[11.5px] text-mist-200">{f.name}</span>
                                <span className="block text-[9.5px] text-mist-600">
                                  {bytes(f.size)} · {f.status}
                                </span>
                              </span>
                              <span
                                className={cn(
                                  'h-3.5 w-3.5 shrink-0 rounded border',
                                  on ? 'border-accent bg-accent' : 'border-forest-950/20',
                                )}
                              />
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="px-2 py-3 text-[11px] leading-relaxed text-mist-500">
                        No files yet. Upload a PDF, DOCX or spreadsheet and attach it to your question.
                      </p>
                    )}
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>

          <button
            onClick={toggleMic}
            className={cn(
              'relative flex h-8 w-8 items-center justify-center rounded-lg transition-colors',
              rec.listening ? 'bg-rose-500/15 text-rose-300' : 'text-mist-400 hover:bg-forest-950/[0.06] hover:text-forest-950',
            )}
            aria-label={rec.listening ? 'Stop dictation' : 'Dictate with your voice'}
            title={rec.listening ? 'Stop dictation' : 'Voice input'}
          >
            <Mic className="h-4 w-4" />
            {rec.listening && <span className="absolute inset-0 animate-ping rounded-lg bg-rose-500/20" />}
          </button>

          {rec.listening && (
            <span className="mono-label flex items-center gap-1.5 text-[8.5px] text-rose-300">
              <span className="dot animate-pulse bg-rose-400" /> listening
            </span>
          )}

          <div className="ml-auto hidden items-center gap-2 pr-1 text-[10px] text-mist-600 sm:flex">{hint}</div>

          {busy ? (
            <button
              onClick={onStop}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-rose-400/30 bg-rose-400/10 px-2.5 text-[11.5px] font-medium text-rose-200 transition-colors hover:bg-rose-400/20"
            >
              <Square className="h-3 w-3" />
              Stop
            </button>
          ) : (
            <button
              onClick={submit}
              disabled={!canSend}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-lg transition-all',
                canSend
                  ? 'bg-accent text-[rgb(var(--accent-ink))] shadow-[0_0_18px_rgb(var(--accent)/0.4)] hover:brightness-110'
                  : 'bg-forest-950/[0.05] text-mist-600',
              )}
              aria-label="Send message"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        multiple
        className="hidden"
        accept={acceptString()}
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          if (list.length) onUpload(list);
          e.target.value = '';
        }}
      />
    </div>
  );
}
