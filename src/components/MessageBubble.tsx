import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  ArrowUpRight,
  BookOpen,
  Brain,
  ChartColumn,
  Copy,
  FileText,
  Globe,
  RefreshCw,
  Speaker,
  Square,
  Table2,
  Check,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Citation, Message } from '../types';
import { cn, formatTime } from '../lib/utils';
import { EchoMark } from './Logo';
import { ChartView } from './charts';
import { Badge, Modal } from './ui';

let hooksInstalled = false;
function ensureHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

export function Markdown({ content, className }: { content: string; className?: string }) {
  ensureHooks();
  const html = useMemo(() => {
    const parsed = marked.parse(content, { async: false, gfm: true, breaks: true }) as string;
    return DOMPurify.sanitize(parsed, { ADD_ATTR: ['target'] });
  }, [content]);
  return <div className={cn('markdown', className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

const CITATION_ICON = {
  document: FileText,
  web: Globe,
  data: Table2,
  memory: Brain,
  task: Check,
};

function CitationChip({ c, onClick }: { c: Citation; onClick: () => void }) {
  const Icon = CITATION_ICON[c.kind] ?? BookOpen;
  return (
    <button
      onClick={onClick}
      className="group inline-flex max-w-full items-center gap-2 rounded-lg border border-forest-950/[0.08] bg-forest-950/[0.03] px-2.5 py-1.5 text-left text-[11px] text-mist-300 transition-colors hover:border-accent/30 hover:bg-accent/[0.07] hover:text-forest-950"
    >
      <Icon className="h-3.5 w-3.5 shrink-0 text-accent/80" />
      <span className="truncate">{c.title}</span>
      {c.ref && <span className="shrink-0 text-[10px] text-mist-500">{c.ref}</span>}
      {(c.url || c.fileId) && <ArrowUpRight className="h-3 w-3 shrink-0 text-mist-500 group-hover:text-accent" />}
    </button>
  );
}

function citationDestination(citation: Citation) {
  if (!citation.fileId) return null;
  const query = new URLSearchParams({ file: citation.fileId });
  if (citation.kind === 'data') {
    if (citation.sheet) query.set('sheet', citation.sheet);
    return `/data?${query.toString()}`;
  }
  if (citation.page) query.set('page', String(citation.page));
  query.set('tab', 'reader');
  return `/documents?${query.toString()}`;
}

export function MessageBubble({
  message,
  streaming,
  speaking,
  onFollowUp,
  onRegenerate,
  onSpeak,
  onStopSpeaking,
  isLast,
}: {
  message: Message;
  streaming?: boolean;
  speaking?: boolean;
  onFollowUp?: (text: string) => void;
  onRegenerate?: () => void;
  onSpeak?: (text: string) => void;
  onStopSpeaking?: () => void;
  isLast?: boolean;
}) {
  const navigate = useNavigate();
  const [citation, setCitation] = useState<Citation | null>(null);
  const [copied, setCopied] = useState(false);
  const isUser = message.role === 'user';
  const empty = !message.content.trim();
  const sourcePath = citation ? citationDestination(citation) : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  if (isUser) {
    return (
      <div className="flex justify-end gap-3">
        <div className="flex max-w-[85%] flex-col items-end gap-1.5 sm:max-w-[76%]">
          <div className="rounded-2xl rounded-tr-md border border-accent/20 bg-accent/[0.09] px-4 py-3 shadow-[inset_0_1px_0_rgba(255,253,246,0.75)]">
            <Markdown content={message.content} className="text-[14px] text-mist-100" />
            {!!message.attachments?.length && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {message.attachments.map((a) => (
                  <button
                    key={a.fileId}
                    onClick={() => navigate(a.kind === 'spreadsheet' ? `/data?file=${a.fileId}` : `/documents?file=${a.fileId}`)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-forest-950/10 bg-ink-900/60 px-2 py-1 text-[10.5px] text-mist-300 hover:border-accent/30 hover:text-forest-950"
                  >
                    {a.kind === 'spreadsheet' ? <Table2 className="h-3 w-3" /> : <FileText className="h-3 w-3" />}
                    {a.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 pr-1 text-[10px] text-mist-600">
            {message.voice && <span className="mono-label text-[8.5px]">VOICE</span>}
            <span>{formatTime(message.createdAt)}</span>
          </div>
        </div>
        <div className="mt-0.5 hidden h-8 w-8 shrink-0 items-center justify-center rounded-full border border-forest-950/10 bg-forest-950/[0.04] text-[10px] font-semibold text-mist-300 sm:flex">
          YOU
        </div>
      </div>
    );
  }

  return (
    <div className="flex gap-3 sm:gap-4">
      <div className="relative mt-0.5 hidden shrink-0 sm:block">
        <div className="absolute inset-0 rounded-full bg-accent/20 blur-lg" />
        <div className="relative flex h-8 w-8 items-center justify-center rounded-full border border-accent/25 bg-ink-900">
          <EchoMark size={22} />
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex flex-wrap items-center gap-2">
          <span className="font-display text-[12.5px] font-semibold tracking-wide text-forest-950">ECHO</span>
          {message.engine && (
            <span
              className={cn(
                'rounded border px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-[0.14em]',
                message.engine === 'llm'
                  ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300'
                  : 'border-forest-950/10 bg-forest-950/[0.04] text-mist-500',
              )}
            >
              {message.engine === 'llm' ? 'AI model' : 'Local engine'}
            </span>
          )}
          {message.status === 'error' && <Badge tone="danger">Attention</Badge>}
          <span className="text-[10px] text-mist-600">{formatTime(message.createdAt)}</span>
        </div>

        <div
          className={cn(
            'relative rounded-2xl rounded-tl-md border px-4 py-3.5 sm:px-5',
            message.status === 'error'
              ? 'border-rose-400/25 bg-rose-400/[0.06]'
              : 'border-forest-950/[0.07] bg-forest-950/[0.025]',
          )}
        >
          {empty && streaming ? (
            <div className="flex items-center gap-2.5 py-1 text-[12.5px] text-mist-400">
              <span className="flex gap-1">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="h-1.5 w-1.5 rounded-full bg-accent"
                    style={{ animation: 'bounce-dot 1.2s ease-in-out infinite', animationDelay: `${i * 0.15}s` }}
                  />
                ))}
              </span>
              ECHO is composing…
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Markdown content={message.content} />
              {streaming && <span className="ml-0.5 inline-block h-4 w-[2px] animate-blink bg-accent align-middle" />}
            </div>
          )}

          {message.chart && (
            <div className="mt-4 rounded-xl border border-forest-950/[0.06] bg-ink-900/60 p-3">
              <div className="mb-1 flex items-center gap-2 text-[10.5px] uppercase tracking-wider text-mist-500">
                <ChartColumn className="h-3.5 w-3.5 text-accent" />
                {message.chart.series[0]?.name ?? 'Chart'}
              </div>
              <ChartView spec={message.chart} height={220} />
            </div>
          )}

          {!!message.citations?.length && (
            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-forest-950/[0.06] pt-3">
              <span className="mr-1 py-1 text-[10px] uppercase tracking-wider text-mist-600">Sources</span>
              {message.citations.map((c, i) => (
                <CitationChip key={`${c.id}-${i}`} c={c} onClick={() => setCitation(c)} />
              ))}
            </div>
          )}
        </div>

        {!streaming && (
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <button
              onClick={copy}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-mist-500 transition-colors hover:bg-forest-950/[0.05] hover:text-forest-950"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            {onSpeak && (
              <button
                onClick={() => (speaking ? onStopSpeaking?.() : onSpeak(message.content))}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] transition-colors hover:bg-forest-950/[0.05]',
                  speaking ? 'text-accent' : 'text-mist-500 hover:text-forest-950',
                )}
              >
                {speaking ? <Square className="h-3 w-3" /> : <Speaker className="h-3.5 w-3.5" />}
                {speaking ? 'Stop' : 'Read aloud'}
              </button>
            )}
            {onRegenerate && isLast && (
              <button
                onClick={onRegenerate}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-mist-500 transition-colors hover:bg-forest-950/[0.05] hover:text-forest-950"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Regenerate
              </button>
            )}
          </div>
        )}

        {!streaming && !!message.followUps?.length && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {message.followUps.slice(0, 4).map((f) => (
              <button
                key={f}
                onClick={() => onFollowUp?.(f)}
                className="rounded-full border border-forest-950/[0.07] bg-forest-950/[0.02] px-2.5 py-1 text-[11px] text-mist-400 transition-colors hover:border-accent/30 hover:bg-accent/[0.06] hover:text-accent"
              >
                {f}
              </button>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={!!citation}
        onClose={() => setCitation(null)}
        title={citation?.title}
        description={citation?.ref}
        size="md"
        footer={
          sourcePath ? (
            <button
              onClick={() => {
                navigate(sourcePath);
                setCitation(null);
              }}
              className="btn btn-primary h-9 px-4 text-[13px]"
            >
              {citation?.kind === 'data' ? 'Open sheet' : 'Open source page'} <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          ) : citation?.url ? (
            <a
              href={citation.url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary h-9 px-4 text-[13px]"
            >
              Open source <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          ) : undefined
        }
      >
        {citation?.kind === 'web' ? (
          <p className="text-[13px] leading-relaxed text-mist-300">{citation.snippet}</p>
        ) : (
          <blockquote className="rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-4 text-[13px] leading-relaxed text-mist-300">
            “{citation?.snippet}”
          </blockquote>
        )}
        <p className="mt-3 text-[11px] text-mist-500">
          {citation?.kind === 'web'
            ? 'Retrieved live from the web index. Open the link to read the full page.'
            : citation?.kind === 'memory'
              ? 'This comes from your saved memory.'
              : 'Extracted directly from your uploaded content — no external data was used.'}
        </p>
      </Modal>

      <style>{`@keyframes bounce-dot { 0%,100% { transform: translateY(0); opacity:.4 } 50% { transform: translateY(-4px); opacity:1 } }`}</style>
    </div>
  );
}
