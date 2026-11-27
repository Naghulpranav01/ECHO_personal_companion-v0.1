import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Brain,
  CalendarClock,
  Edit3,
  GraduationCap,
  Heart,
  MessageSquare,
  Mic,
  MicOff,
  Pin,
  Plus,
  Search,
  Settings2,
  Star,
  Tag,
  Trash2,
  Briefcase,
} from 'lucide-react';
import type { MemoryItem } from '../types';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Modal,
  Page,
  PageHeader,
  Select,
  Stat,
  Tabs,
  toast,
} from '../components/ui';
import { actions, useEcho } from '../lib/store';
import { useSpeechRecognition } from '../lib/speech';
import { relativeTime, truncate } from '../lib/utils';

const CATEGORIES: { id: MemoryItem['category']; label: string; icon: typeof Brain }[] = [
  { id: 'personal', label: 'Personal', icon: Heart },
  { id: 'work', label: 'Work', icon: Briefcase },
  { id: 'study', label: 'Study', icon: GraduationCap },
  { id: 'preference', label: 'Preferences', icon: Settings2 },
  { id: 'date', label: 'Dates', icon: CalendarClock },
  { id: 'other', label: 'Other', icon: Star },
];

type Form = { title: string; content: string; category: MemoryItem['category']; tags: string; pinned: boolean };
const BLANK: Form = { title: '', content: '', category: 'other', tags: '', pinned: false };

export default function MemoryPage() {
  const navigate = useNavigate();
  const memories = useEcho((s) => s.memories);
  const settings = useEcho((s) => s.settings);
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<MemoryItem | null>(null);
  const [form, setForm] = useState<Form>(BLANK);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const memVoice = useSpeechRecognition({
    lang: settings.language,
    onFinal: (transcript) => {
      if (!transcript.trim()) return;
      const content = transcript.trim().replace(/^(remember|save|note)\s+(that\s+)?/i, '');
      const title = truncate(content, 44).replace(/[.,;]$/, '');
      actions.addMemory({ title, content, category: 'personal', tags: ['voice'], pinned: false, source: 'chat' });
      toast('Saved memory by voice', { description: title, tone: 'success' });
    },
    onError: (msg) => toast(msg, { tone: 'warn' }),
  });

  const searchVoice = useSpeechRecognition({
    lang: settings.language,
    onInterim: (transcript) => setQuery(transcript),
    onFinal: (transcript) => setQuery(transcript),
    onError: (msg) => toast(msg, { tone: 'warn' }),
  });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return memories
      .filter((m) => (tab === 'all' ? true : m.category === tab))
      .filter((m) =>
        q ? `${m.title} ${m.content} ${m.tags.join(' ')}`.toLowerCase().includes(q) : true,
      )
      .sort((a, b) => {
        if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
        return +new Date(b.updatedAt) - +new Date(a.updatedAt);
      });
  }, [memories, tab, query]);

  const openCreate = () => {
    setEditing(null);
    setForm(BLANK);
    setModal(true);
  };
  const openEdit = (m: MemoryItem) => {
    setEditing(m);
    setForm({ title: m.title, content: m.content, category: m.category, tags: m.tags.join(', '), pinned: !!m.pinned });
    setModal(true);
  };

  const save = () => {
    const title = form.title.trim();
    const content = form.content.trim();
    if (!title || !content) {
      toast('Add a title and some detail first', { tone: 'warn' });
      return;
    }
    const tags = form.tags.split(',').map((t) => t.trim()).filter(Boolean);
    if (editing) {
      actions.updateMemory(editing.id, { title, content, category: form.category, tags, pinned: form.pinned });
      toast('Memory updated', { tone: 'success' });
    } else {
      actions.addMemory({ title, content, category: form.category, tags, pinned: form.pinned, source: 'manual' });
      toast('Saved to memory', { tone: 'success' });
    }
    setModal(false);
  };

  const counts = useMemo(() => Object.fromEntries(CATEGORIES.map((c) => [c.id, memories.filter((m) => m.category === c.id).length])), [memories]);

  return (
    <Page>
      <PageHeader
        eyebrow="PERSONAL AI MEMORY"
        title="What ECHO remembers"
        description="Save the details that matter — deadlines, preferences, people, project facts. ECHO uses them across every conversation and device."
        actions={
          <>
            {memVoice.supported && (
              <Button
                variant={memVoice.listening ? 'danger' : 'outline'}
                size="sm"
                onClick={() => (memVoice.listening ? memVoice.stop() : memVoice.start())}
                leading={memVoice.listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              >
                {memVoice.listening ? 'Listening…' : 'Add by voice'}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => navigate('/chat?new=1&q=' + encodeURIComponent('What do you remember about me?'))} leading={<MessageSquare className="h-3.5 w-3.5" />}>
              Ask ECHO
            </Button>
            <Button variant="primary" size="sm" onClick={openCreate} leading={<Plus className="h-4 w-4" />}>
              Add memory
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Stat label="Total memories" value={memories.length} icon={<Brain className="h-4 w-4" />} />
        <Stat label="Pinned" value={memories.filter((m) => m.pinned).length} icon={<Pin className="h-4 w-4" />} />
        <Stat label="Saved from chat" value={memories.filter((m) => m.source === 'chat').length} icon={<MessageSquare className="h-4 w-4" />} />
        <Stat label="Categories" value={new Set(memories.map((m) => m.category)).size} icon={<Tag className="h-4 w-4" />} accent />
      </div>

      <Card className="mt-4 p-3 sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mist-600" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search titles, facts, tags…" className="pl-9" />
          </div>
          {searchVoice.supported && (
            <Button
              variant={searchVoice.listening ? 'danger' : 'outline'}
              size="md"
              onClick={() => (searchVoice.listening ? searchVoice.stop() : searchVoice.start())}
              leading={searchVoice.listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            >
              {searchVoice.listening ? 'Listening…' : 'Voice search'}
            </Button>
          )}
          <Button variant="outline" size="md" onClick={() => setConfirmClear(true)} leading={<Trash2 className="h-3.5 w-3.5" />} disabled={!memories.length}>
            Clear all
          </Button>
        </div>
        <Tabs
          className="mt-3"
          value={tab}
          onChange={setTab}
          tabs={[{ id: 'all', label: 'All', count: memories.length }, ...CATEGORIES.map((c) => ({ id: c.id, label: c.label, count: counts[c.id] ?? 0 }))]}
        />
      </Card>

      {filtered.length ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((m) => {
            const cat = CATEGORIES.find((c) => c.id === m.category);
            return (
              <Card key={m.id} className="group flex flex-col p-4 hover:border-accent/20">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-forest-950/[0.07] bg-forest-950/[0.03] text-accent/80">
                      {cat ? <cat.icon className="h-3.5 w-3.5" /> : <Brain className="h-3.5 w-3.5" />}
                    </span>
                    <Badge tone={m.source === 'chat' ? 'accent' : 'neutral'}>{cat?.label ?? 'Other'}</Badge>
                    {m.pinned && <Pin className="h-3 w-3 text-accent" />}
                  </div>
                  <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    <button onClick={() => actions.updateMemory(m.id, { pinned: !m.pinned })} className="rounded p-1 text-mist-500 hover:bg-forest-950/[0.06] hover:text-accent" aria-label="Pin memory">
                      <Pin className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => openEdit(m)} className="rounded p-1 text-mist-500 hover:bg-forest-950/[0.06] hover:text-forest-950" aria-label="Edit memory">
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => setConfirmDelete(m.id)} className="rounded p-1 text-mist-500 hover:bg-rose-400/10 hover:text-rose-300" aria-label="Delete memory">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <h3 className="mt-3 text-[13.5px] font-semibold text-forest-950">{m.title}</h3>
                <p className="mt-1 line-clamp-4 text-[12px] leading-relaxed text-mist-400">{m.content}</p>
                {!!m.tags.length && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {m.tags.slice(0, 4).map((t) => (
                      <span key={t} className="rounded border border-forest-950/[0.06] bg-forest-950/[0.02] px-1.5 py-0.5 text-[10px] text-mist-500">
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
                <div className="mt-auto flex items-center justify-between pt-3 text-[10px] text-mist-600">
                  <span>{m.source === 'chat' ? 'From a conversation' : 'Added manually'}</span>
                  <span>{relativeTime(m.updatedAt)}</span>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card className="mt-4">
          <EmptyState
            icon={<Brain className="h-6 w-6" />}
            title={memories.length ? 'No memories match that filter' : 'Nothing saved yet'}
            description={
              memories.length
                ? 'Try a different category or clear the search.'
                : 'Say “Remember that my project submission is on 15 December” in chat — or add one here manually.'
            }
            action={
              <div className="flex gap-2">
                <Button variant="primary" size="sm" onClick={openCreate} leading={<Plus className="h-3.5 w-3.5" />}>
                  Add memory
                </Button>
                <Button variant="outline" size="sm" onClick={() => navigate('/chat?new=1')}>
                  Open chat
                </Button>
              </div>
            }
          />
        </Card>
      )}

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title={editing ? 'Edit memory' : 'Add a memory'}
        description="Only save what you're comfortable storing in this browser."
        size="md"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setModal(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={save}>
              {editing ? 'Save changes' : 'Save memory'}
            </Button>
          </>
        }
      >
        <Field label="Title">
          <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Project submission" autoFocus />
        </Field>
        <Field label="Detail" className="mt-3">
          <textarea
            value={form.content}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
            rows={4}
            placeholder="The exact information ECHO should remember…"
            className="field resize-y"
          />
        </Field>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Category">
            <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as MemoryItem['category'] })}>
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Tags" hint="Comma separated">
            <Input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="deadline, project" />
          </Field>
        </div>
        <label className="mt-3 flex items-center gap-2 text-[12px] text-mist-300">
          <input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} className="accent-[rgb(var(--accent))]" />
          Pin this memory to the top
        </label>
      </Modal>

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) actions.deleteMemory(confirmDelete);
          toast('Memory deleted');
        }}
        title="Delete this memory?"
        description="ECHO will no longer use this information in conversations."
        confirmLabel="Delete"
        destructive
      />
      <ConfirmDialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        onConfirm={() => {
          actions.clearMemories();
          toast('All memories cleared');
        }}
        title="Clear every memory?"
        description="This removes all saved personal information from this browser. It cannot be undone."
        confirmLabel="Clear all"
        destructive
      />
    </Page>
  );
}
