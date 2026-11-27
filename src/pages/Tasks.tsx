import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlarmClock,
  BellRing,
  CalendarClock,
  Check,
  CheckCheck,
  Circle,
  Clock3,
  ListChecks,
  Mic,
  MicOff,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { TaskItem } from '../types';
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
import { actions, getState, useEcho } from '../lib/store';
import { parseWhen, taskTitleFrom } from '../lib/echo-engine';
import { useSpeechRecognition } from '../lib/speech';
import { cn, dayLabel, formatDateTime, isSameDay, relativeTime } from '../lib/utils';

const PRIORITY_TONE = { high: 'danger', medium: 'warn', low: 'neutral' } as const;

type Form = { title: string; notes: string; due: string; priority: TaskItem['priority'] };
const BLANK: Form = { title: '', notes: '', due: '', priority: 'medium' };

const toLocalInput = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export default function Tasks() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tasks = useEcho((s) => s.tasks);
  const settings = useEcho((s) => s.settings);
  const [tab, setTab] = useState('today');
  const [quick, setQuick] = useState('');
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<TaskItem | null>(null);
  const [form, setForm] = useState<Form>(BLANK);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<TaskItem | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);

  useEffect(() => {
    if (params.get('new') === '1') {
      setEditing(null);
      setForm(BLANK);
      setModal(true);
      setParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const now = Date.now();
  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);
  const today = open.filter((t) => t.dueAt && isSameDay(new Date(t.dueAt), new Date()));
  const overdue = open.filter((t) => t.dueAt && new Date(t.dueAt).getTime() < now && !isSameDay(new Date(t.dueAt), new Date()));
  const upcoming = open.filter((t) => t.dueAt && new Date(t.dueAt).getTime() > now && !isSameDay(new Date(t.dueAt), new Date()));
  const someday = open.filter((t) => !t.dueAt);

  const groups = useMemo(() => {
    if (tab === 'today') {
      return [
        { id: 'overdue', label: 'Overdue', items: overdue },
        { id: 'today', label: 'Due today', items: today },
        { id: 'someday', label: 'No date', items: someday },
      ].filter((g) => g.items.length);
    }
    if (tab === 'upcoming') {
      return [{ id: 'upcoming', label: 'Upcoming', items: upcoming }].filter((g) => g.items.length);
    }
    if (tab === 'completed') {
      return [{ id: 'done', label: 'Completed', items: done }].filter((g) => g.items.length);
    }
    return [
      { id: 'overdue', label: 'Overdue', items: overdue },
      { id: 'today', label: 'Today', items: today },
      { id: 'upcoming', label: 'Upcoming', items: upcoming },
      { id: 'someday', label: 'No date', items: someday },
      { id: 'done', label: 'Completed', items: done },
    ].filter((g) => g.items.length);
  }, [tab, overdue, today, upcoming, someday, done]);

  const openCreate = () => {
    setEditing(null);
    setForm(BLANK);
    setModal(true);
  };

  const openEdit = (t: TaskItem) => {
    setEditing(t);
    setForm({ title: t.title, notes: t.notes ?? '', due: toLocalInput(t.dueAt), priority: t.priority });
    setModal(true);
  };

  const save = () => {
    const title = form.title.trim();
    if (!title) {
      toast('Give the task a name first', { tone: 'warn' });
      return;
    }
    const dueAt = form.due ? new Date(form.due).toISOString() : undefined;
    const remindAt = dueAt ? new Date(new Date(dueAt).getTime() - 15 * 60000).toISOString() : undefined;
    if (editing) {
      actions.updateTask(editing.id, { title, notes: form.notes.trim() || undefined, dueAt, priority: form.priority, remindAt, notified: false });
      toast('Task updated', { tone: 'success' });
    } else {
      actions.addTask({ title, notes: form.notes.trim() || undefined, dueAt, priority: form.priority, source: 'manual', remindAt });
      toast('Task created', { tone: 'success' });
    }
    setModal(false);
  };

  const quickAdd = () => {
    const title = quick.trim();
    if (!title) return;
    const when = parseWhen(title);
    const cleanTitle = taskTitleFrom(title);
    actions.addTask({ title: cleanTitle === 'New task' ? title : cleanTitle, dueAt: when?.toISOString(), priority: 'medium', source: 'manual', remindAt: when ? new Date(when.getTime() - 15 * 60000).toISOString() : undefined });
    setQuick('');
    toast(when ? `Added for ${formatDateTime(when.toISOString())}` : 'Task added', { tone: 'success' });
  };

  const rec = useSpeechRecognition({
    lang: settings.language,
    onFinal: (text) => {
      const when = parseWhen(text);
      const title = taskTitleFrom(text);
      actions.addTask({
        title: title === 'New task' ? text : title,
        dueAt: when?.toISOString(),
        priority: /\b(urgent|important|asap|critical)\b/i.test(text) ? 'high' : 'medium',
        source: 'voice',
        remindAt: when ? new Date(when.getTime() - 15 * 60000).toISOString() : undefined,
      });
      toast(when ? `Voice task added · ${formatDateTime(when.toISOString())}` : 'Voice task added', { tone: 'success' });
      setVoiceOpen(false);
      rec.stop();
    },
    onError: (m) => {
      setVoiceOpen(false);
      toast(m, { tone: 'error' });
    },
    onEnd: () => setVoiceOpen(false),
  });

  const toggleVoice = () => {
    if (!rec.supported) {
      rec.start();
      return;
    }
    if (rec.listening) {
      rec.stop();
      setVoiceOpen(false);
    } else {
      setVoiceOpen(true);
      rec.start();
    }
  };

  const notifyPermission = async (on: boolean) => {
    if (!on) {
      actions.setSettings({ notifications: false });
      return;
    }
    if (!('Notification' in window)) {
      toast('Notifications are not supported in this browser', { tone: 'error' });
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      actions.setSettings({ notifications: true });
      new Notification('ECHO reminders enabled', { body: 'ECHO can remind you while this app stays open.' });
      toast('Reminder notifications enabled', { tone: 'success' });
    } else {
      toast('Notification permission was not granted', { tone: 'warn' });
    }
  };

  return (
    <Page>
      <PageHeader
        eyebrow="TASKS & REMINDERS"
        title="Your day, under control"
        description="Create reminders by voice or text. ECHO parses natural dates and checks due times while this browser tab is open."
        actions={
          <>
            <Button
              variant={rec.listening ? 'danger' : 'outline'}
              size="sm"
              onClick={toggleVoice}
              disabled={!rec.supported}
              title={rec.supported ? 'Add a task by voice' : 'Live speech recognition is not supported in this browser. You can still add tasks by text.'}
              leading={rec.listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            >
              {rec.supported ? rec.listening ? 'Stop listening' : 'Voice task' : 'Voice unavailable'}
            </Button>
            <Button variant="primary" size="sm" onClick={openCreate} leading={<Plus className="h-4 w-4" />}>
              New task
            </Button>
          </>
        }
      />

      {voiceOpen && rec.listening && (
        <Card className="mb-3 flex items-center gap-3 border-accent/25 bg-accent/[0.05] p-3.5">
          <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-accent/15 text-accent">
            <Mic className="h-4 w-4" />
            <span className="absolute inset-0 animate-ping rounded-full border border-accent/40" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-medium text-forest-950">Listening for your reminder…</div>
            <div className="text-[10.5px] text-mist-400">Try: “Remind me to submit the report tomorrow at 6 PM”</div>
          </div>
          <Button variant="ghost" size="sm" onClick={() => { rec.stop(); setVoiceOpen(false); }}>
            Cancel
          </Button>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Stat label="Open" value={open.length} icon={<ListChecks className="h-4 w-4" />} accent />
        <Stat label="Due today" value={today.length} icon={<CalendarClock className="h-4 w-4" />} />
        <Stat label="Overdue" value={overdue.length} icon={<AlarmClock className="h-4 w-4" />} />
        <Stat label="Completed" value={done.length} icon={<CheckCheck className="h-4 w-4" />} />
      </div>

      <Card className="mt-4 p-3 sm:p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Plus className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mist-600" />
            <Input
              value={quick}
              onChange={(e) => setQuick(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && quickAdd()}
              placeholder="Quick add — “call home tomorrow at 8pm”"
              className="pl-9"
            />
          </div>
          <Button variant="outline" size="md" onClick={quickAdd} disabled={!quick.trim()}>
            Add task
          </Button>
          <Button variant="ghost" size="md" onClick={() => navigate('/chat?new=1&q=' + encodeURIComponent('What are my tasks?'))} leading={<Sparkles className="h-3.5 w-3.5" />}>
            Ask ECHO
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'today', label: 'Today', count: today.length + overdue.length },
              { id: 'upcoming', label: 'Upcoming', count: upcoming.length },
              { id: 'all', label: 'All', count: open.length },
              { id: 'completed', label: 'Completed', count: done.length },
            ]}
            className="border-0"
          />
          <button
            onClick={() => void notifyPermission(!settings.notifications)}
            className={cn(
              'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] transition-colors',
              settings.notifications ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300' : 'border-forest-950/[0.08] text-mist-400 hover:border-accent/25 hover:text-forest-950',
            )}
          >
            <BellRing className="h-3 w-3" />
            {settings.notifications ? 'Notifications on' : 'Enable notifications'}
          </button>
        </div>
      </Card>

      <div className="mt-4 space-y-5">
        {groups.map((g) => (
          <section key={g.id}>
            <div className="mb-2 flex items-center gap-2 px-1">
              <span className="mono-label text-[9px]">{g.label}</span>
              <span className="rounded-full bg-forest-950/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] text-mist-500">{g.items.length}</span>
            </div>
            <Card className="divide-y divide-forest-950/[0.05] overflow-hidden">
              {g.items.map((t) => {
                const isOverdue = !t.done && t.dueAt && new Date(t.dueAt).getTime() < now;
                return (
                  <div key={t.id} className="group flex items-start gap-3 p-3.5 transition-colors hover:bg-forest-950/[0.02]">
                    <button
                      onClick={() => {
                        actions.toggleTask(t.id);
                        if (!t.done) toast(`Completed · ${t.title}`, { tone: 'success' });
                      }}
                      className={cn(
                        'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all',
                        t.done ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300' : 'border-forest-950/20 text-transparent hover:border-accent/60 hover:text-accent/60',
                      )}
                      aria-label={t.done ? 'Mark incomplete' : 'Mark complete'}
                    >
                      {t.done ? <Check className="h-3 w-3" /> : <Circle className="h-3 w-3" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className={cn('text-[13px] font-medium', t.done ? 'text-mist-500 line-through' : 'text-forest-950')}>{t.title}</div>
                      {t.notes && <div className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-mist-400">{t.notes}</div>}
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {t.dueAt && (
                          <span className={cn('inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px]', isOverdue ? 'border-rose-400/25 bg-rose-400/10 text-rose-300' : 'border-forest-950/[0.07] bg-forest-950/[0.02] text-mist-400')}>
                            <Clock3 className="h-2.5 w-2.5" />
                            {isOverdue ? 'Overdue · ' : ''}
                            {dayLabel(t.dueAt)} {new Date(t.dueAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                        {!t.done && <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority}</Badge>}
                        {t.source !== 'manual' && <Badge tone={t.source === 'voice' ? 'violet' : 'accent'}>{t.source === 'voice' ? 'voice' : 'ECHO'}</Badge>}
                        {t.done && t.completedAt && <span className="text-[10px] text-mist-600">done {relativeTime(t.completedAt)}</span>}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <IconButton label="Edit task" className="h-7 w-7" onClick={() => openEdit(t)}>
                        <Pencil className="h-3 w-3" />
                      </IconButton>
                      <IconButton label="Delete task" className="h-7 w-7 hover:text-rose-300" onClick={() => setConfirmDelete(t)}>
                        <Trash2 className="h-3 w-3" />
                      </IconButton>
                    </div>
                  </div>
                );
              })}
            </Card>
          </section>
        ))}

        {!groups.length && (
          <Card>
            <EmptyState
              icon={tab === 'completed' ? <CheckCheck className="h-6 w-6" /> : <ListChecks className="h-6 w-6" />}
              title={tab === 'completed' ? 'Nothing completed yet' : tab === 'upcoming' ? 'Nothing scheduled ahead' : 'Your day is clear'}
              description="Add a reminder by voice or type one above. ECHO parses times like “tomorrow at 6 PM” automatically."
              action={
                <div className="flex gap-2">
                  <Button variant="primary" size="sm" onClick={openCreate} leading={<Plus className="h-3.5 w-3.5" />}>
                    New task
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => navigate('/chat?new=1&q=' + encodeURIComponent('Remind me to finish my project tomorrow at 6 PM'))}>
                    Try with ECHO
                  </Button>
                </div>
              }
            />
          </Card>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={() => setConfirmClear(true)} disabled={!done.length} leading={<Trash2 className="h-3.5 w-3.5" />}>
          Clear completed
        </Button>
        <span className="text-[10px] text-mist-600">Reminders run only while ECHO is open · background tabs may delay alerts · notifications need permission</span>
      </div>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title={editing ? 'Edit task' : 'New task'}
        description="Schedule a browser reminder for 15 minutes before the due time."
        size="md"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setModal(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={save}>
              {editing ? 'Save changes' : 'Create task'}
            </Button>
          </>
        }
      >
        <Field label="Task">
          <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Submit the project report" autoFocus />
        </Field>
        <Field label="Notes" className="mt-3">
          <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={3} className="field resize-y" placeholder="Optional detail…" />
        </Field>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Due">
            <input type="datetime-local" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} className="field" />
          </Field>
          <Field label="Priority">
            <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as TaskItem['priority'] })}>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </Select>
          </Field>
        </div>
        <div className="mt-3 flex items-center gap-2 text-[10.5px] text-mist-500">
          <BellRing className="h-3 w-3" /> Scheduled 15 minutes before due; browser reminders run only while ECHO is open.
        </div>
      </Modal>

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (!confirmDelete) return;
          actions.deleteTask(confirmDelete.id);
          toast('Task deleted', { tone: 'success' });
        }}
        title="Delete this task?"
        description={confirmDelete ? `“${confirmDelete.title}” will be permanently removed.` : undefined}
        confirmLabel="Delete"
        destructive
      />

      <ConfirmDialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        onConfirm={() => {
          done.forEach((t) => actions.deleteTask(t.id));
          toast('Completed tasks cleared');
        }}
        title="Clear completed tasks?"
        description={`${done.length} completed task${done.length === 1 ? '' : 's'} will be removed.`}
        confirmLabel="Clear"
        destructive
      />
    </Page>
  );
}
