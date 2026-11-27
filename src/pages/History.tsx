import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Download,
  History as HistoryIcon,
  MessageSquare,
  Mic,
  MicOff,
  Pin,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ActivityKind, Conversation } from '../types';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Page,
  PageHeader,
  Stat,
  Tabs,
  toast,
} from '../components/ui';
import { actions, useEcho } from '../lib/store';
import { useSpeechRecognition } from '../lib/speech';
import { dayLabel, download, relativeTime, slug, truncate } from '../lib/utils';

const ACTIVITY_TONE: Record<ActivityKind, string> = {
  chat: 'text-sky-300',
  memory: 'text-violet-300',
  task: 'text-amber-300',
  file: 'text-emerald-300',
  device: 'text-accent',
  search: 'text-cyan-300',
  system: 'text-mist-400',
  voice: 'text-rose-300',
};

export default function HistoryPage() {
  const navigate = useNavigate();
  const conversations = useEcho((s) => s.conversations);
  const activity = useEcho((s) => s.activity);
  const settings = useEcho((s) => s.settings);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [tab, setTab] = useState('conversations');
  const [pendingDelete, setPendingDelete] = useState<Conversation | null>(null);
  const [confirmClearActivity, setConfirmClearActivity] = useState(false);

  const histVoice = useSpeechRecognition({
    lang: settings.language,
    onInterim: (transcript) => setQuery(transcript),
    onFinal: (transcript) => setQuery(transcript),
    onError: (msg) => toast(msg, { tone: 'warn' }),
  });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations
      .filter((c) => (filter === 'all' ? true : filter === 'voice' ? c.channel === 'voice' : c.channel === 'chat'))
      .filter((c) => (q ? c.title.toLowerCase().includes(q) || c.messages.some((m) => m.content.toLowerCase().includes(q)) : true))
      .sort((a, b) => {
        if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
        return +new Date(b.updatedAt) - +new Date(a.updatedAt);
      });
  }, [conversations, query, filter]);

  const groups = useMemo(() => {
    const map = new Map<string, typeof filtered>();
    for (const c of filtered) {
      const key = dayLabel(c.updatedAt);
      map.set(key, [...(map.get(key) ?? []), c]);
    }
    return [...map.entries()];
  }, [filtered]);

  const messages = conversations.reduce((a, c) => a + c.messages.length, 0);

  const exportAll = () => {
    const body = conversations
      .map(
        (c) =>
          `# ${c.title}\n\n_${new Date(c.createdAt).toLocaleString('en-GB')} · ${c.channel}_\n\n${c.messages
            .map((m) => `**${m.role === 'user' ? 'You' : 'ECHO'}:** ${m.content}`)
            .join('\n\n')}`,
      )
      .join('\n\n---\n\n');
    download(`echo-conversations-${new Date().toISOString().slice(0, 10)}.md`, `# ECHO conversation archive\n\n${body}`);
    toast('Archive downloaded', { tone: 'success' });
  };

  return (
    <Page>
      <PageHeader
        eyebrow="CONVERSATION HISTORY"
        title="Everything you've explored"
        description="Every thread, kept with context and sources. Search across all messages, pin the important ones, or continue any conversation exactly where it stopped."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={exportAll} disabled={!conversations.length} leading={<Download className="h-3.5 w-3.5" />}>
              Export archive
            </Button>
            <Button variant="primary" size="sm" onClick={() => navigate('/chat?new=1')} leading={<Sparkles className="h-4 w-4" />}>
              New conversation
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Stat label="Conversations" value={conversations.length} icon={<MessageSquare className="h-4 w-4" />} />
        <Stat label="Messages" value={messages} icon={<HistoryIcon className="h-4 w-4" />} />
        <Stat label="Voice sessions" value={conversations.filter((c) => c.channel === 'voice').length} icon={<Mic className="h-4 w-4" />} />
        <Stat label="Pinned" value={conversations.filter((c) => c.pinned).length} icon={<Pin className="h-4 w-4" />} accent />
      </div>

      <Card className="mt-4 p-3 sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mist-600" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search conversation titles and messages…" className="pl-9" />
          </div>
          {histVoice.supported && (
            <Button
              variant={histVoice.listening ? 'danger' : 'outline'}
              size="md"
              onClick={() => (histVoice.listening ? histVoice.stop() : histVoice.start())}
              leading={histVoice.listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            >
              {histVoice.listening ? 'Listening…' : 'Voice search'}
            </Button>
          )}
          <div className="flex items-center gap-2">
            <Tabs
              value={filter}
              onChange={setFilter}
              tabs={[
                { id: 'all', label: 'All' },
                { id: 'chat', label: 'Text' },
                { id: 'voice', label: 'Voice' },
              ]}
              className="border-0"
            />
          </div>
        </div>
        <Tabs
          className="mt-2"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'conversations', label: 'Conversations', count: conversations.length },
            { id: 'activity', label: 'Activity log', count: activity.length },
          ]}
        />
      </Card>

      {tab === 'conversations' ? (
        filtered.length ? (
          <div className="mt-4 space-y-5">
            {groups.map(([day, items]) => (
              <div key={day}>
                <div className="mono-label mb-2 px-1 text-[9px]">{day}</div>
                <Card className="divide-y divide-forest-950/[0.05] overflow-hidden">
                  {items.map((c) => {
                    const last = c.messages[c.messages.length - 1];
                    return (
                      <div key={c.id} className="group flex items-start gap-3 p-3.5 transition-colors hover:bg-forest-950/[0.02] sm:gap-4">
                        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-forest-950/[0.07] bg-forest-950/[0.03] text-accent/80">
                          {c.channel === 'voice' ? <Mic className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}
                        </span>
                        <button onClick={() => navigate(`/chat?c=${c.id}`)} className="min-w-0 flex-1 text-left">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-[13px] font-medium text-forest-950">{c.title}</span>
                            {c.pinned && <Pin className="h-3 w-3 text-accent" />}
                            <Badge tone={c.channel === 'voice' ? 'violet' : 'neutral'}>{c.channel === 'voice' ? 'Voice' : 'Text'}</Badge>
                          </div>
                          <div className="mt-1 line-clamp-1 text-[11.5px] text-mist-400">
                            {last?.content?.replace(/[#*_`>]/g, '').slice(0, 160) || 'No messages yet'}
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[10px] text-mist-600">
                            <span>{c.messages.length} messages</span>
                            <span>·</span>
                            <span>{relativeTime(c.updatedAt)}</span>
                            {last?.citations?.length ? (
                              <>
                                <span>·</span>
                                <span>{last.citations.length} sources</span>
                              </>
                            ) : null}
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            onClick={() => actions.updateConversation(c.id, { pinned: !c.pinned })}
                            className={`rounded p-1.5 transition-colors hover:bg-forest-950/[0.06] ${c.pinned ? 'text-accent' : 'text-mist-600 hover:text-accent'}`}
                            aria-label={c.pinned ? 'Unpin conversation' : 'Pin conversation'}
                          >
                            <Pin className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => {
                              download(
                                `${slug(c.title)}.md`,
                                `# ${c.title}\n\n${c.messages.map((m) => `**${m.role === 'user' ? 'You' : 'ECHO'}:** ${truncate(m.content, 100000)}`).join('\n\n')}`,
                              );
                            }}
                            className="rounded p-1.5 text-mist-600 transition-colors hover:bg-forest-950/[0.06] hover:text-forest-950"
                            aria-label="Export conversation"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => setPendingDelete(c)}
                            className="rounded p-1.5 text-mist-600 transition-colors hover:bg-rose-400/10 hover:text-rose-300"
                            aria-label="Delete conversation"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </Card>
              </div>
            ))}
          </div>
        ) : (
          <Card className="mt-4">
            <EmptyState
              icon={<HistoryIcon className="h-6 w-6" />}
              title={conversations.length ? 'No conversations match that search' : 'Nothing in history yet'}
              description={conversations.length ? 'Try a different keyword or filter.' : 'Start talking to ECHO and every thread will be saved here with full context.'}
              action={<Button variant="primary" size="sm" onClick={() => navigate('/chat?new=1')}>Start a conversation</Button>}
            />
          </Card>
        )
      ) : (
        <Card className="mt-4 overflow-hidden">
          <div className="flex items-center justify-between border-b border-forest-950/[0.06] px-4 py-3">
            <div className="flex items-center gap-2 text-[12.5px] font-medium text-forest-950">
              <Activity className="h-4 w-4 text-accent" /> Activity log
            </div>
            <Button variant="ghost" size="sm" onClick={() => setConfirmClearActivity(true)} disabled={!activity.length}>
              Clear log
            </Button>
          </div>
          {activity.length ? (
            <div className="divide-y divide-forest-950/[0.04]">
              {activity.slice(0, 40).map((a) => (
                <div key={a.id} className="flex items-start gap-3 px-4 py-2.5">
                  <span className={`mono-label w-16 shrink-0 pt-0.5 text-[8.5px] ${ACTIVITY_TONE[a.kind]}`}>{a.kind}</span>
                  <span className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-mist-300">{a.message}</span>
                  <span className="shrink-0 text-[10px] text-mist-600">{relativeTime(a.at)}</span>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={<Activity className="h-6 w-6" />} title="No activity yet" description="File uploads, memories, tasks and device events will be logged here." />
          )}
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          actions.deleteConversation(pendingDelete.id);
          setPendingDelete(null);
          toast('Conversation deleted');
        }}
        title="Delete this conversation?"
        description={`“${pendingDelete?.title ?? 'This conversation'}” and its messages will be permanently deleted from this browser.`}
        confirmLabel="Delete conversation"
        destructive
      />
      <ConfirmDialog
        open={confirmClearActivity}
        onClose={() => setConfirmClearActivity(false)}
        onConfirm={() => {
          actions.clearActivity();
          toast('Activity log cleared');
        }}
        title="Clear the activity log?"
        description="The audit trail of recent ECHO actions will be removed."
        confirmLabel="Clear log"
        destructive
      />
    </Page>
  );
}
