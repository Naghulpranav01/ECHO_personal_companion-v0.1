import { AnimatePresence, motion } from 'framer-motion';
import {
  AudioLines,
  BarChart3,
  Brain,
  Check,
  ChevronsLeft,
  ChevronsRight,
  Cloud,
  Command,
  Cpu,
  FileSearch,
  FolderOpen,
  Globe,
  History,
  Home,
  LayoutGrid,
  ListChecks,
  Menu,
  MessageSquare,
  Mic,
  MonitorSmartphone,
  Radio,
  Search,
  Server,
  Settings,
  Smartphone,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { isProxyEndpoint, llmReady, runtimeLabel } from '../lib/llm';
import { actions, useEcho } from '../lib/store';
import { supportsRecognition } from '../lib/speech';
import { cn } from '../lib/utils';
import { EchoLogo, EchoMark } from './Logo';
import { Badge, Button, Dot, Kbd, Modal, Switch, toast } from './ui';

export type NavItem = {
  to: string;
  label: string;
  short: string;
  icon: typeof Home;
  group: 'core' | 'knowledge' | 'control';
};

export const NAV: NavItem[] = [
  { to: '/master', label: 'Master Voice Control', short: 'Voice Master', icon: Radio, group: 'core' },
  { to: '/home', label: 'Home', short: 'Home', icon: Home, group: 'core' },
  { to: '/chat', label: 'AI Chat', short: 'Chat', icon: MessageSquare, group: 'core' },
  { to: '/voice', label: 'Voice Assistant', short: 'Voice', icon: AudioLines, group: 'core' },
  { to: '/memory', label: 'My Memory', short: 'Memory', icon: Brain, group: 'knowledge' },
  { to: '/history', label: 'Conversation History', short: 'History', icon: History, group: 'knowledge' },
  { to: '/files', label: 'My Files', short: 'Files', icon: FolderOpen, group: 'knowledge' },
  { to: '/documents', label: 'Document Intelligence', short: 'Documents', icon: FileSearch, group: 'knowledge' },
  { to: '/data', label: 'Data Analysis', short: 'Data Lab', icon: BarChart3, group: 'knowledge' },
  { to: '/search', label: 'Web Search', short: 'Web Search', icon: Globe, group: 'knowledge' },
  { to: '/tasks', label: 'Tasks & Reminders', short: 'Tasks', icon: ListChecks, group: 'control' },
  { to: '/devices', label: 'Connected Devices', short: 'Devices', icon: Smartphone, group: 'control' },
  { to: '/control', label: 'Device Control', short: 'Control', icon: MonitorSmartphone, group: 'control' },
  { to: '/settings', label: 'Settings', short: 'Settings', icon: Settings, group: 'control' },
];

const GROUPS: { id: NavItem['group']; label: string }[] = [
  { id: 'core', label: 'Assistant' },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'control', label: 'Control' },
];

const TITLES: Record<string, string> = Object.fromEntries(NAV.map((n) => [n.to, n.label]));

function useCounts() {
  const tasks = useEcho((s) => s.tasks);
  const files = useEcho((s) => s.files);
  const devices = useEcho((s) => s.devices);
  return {
    tasks: tasks.filter((t) => !t.done).length,
    files: files.length,
    devices: devices.filter((d) => d.online).length,
  };
}

function badgeFor(item: NavItem, counts: ReturnType<typeof useCounts>) {
  if (item.to === '/tasks' && counts.tasks) return counts.tasks;
  if (item.to === '/files' && counts.files) return counts.files;
  if (item.to === '/devices' && counts.devices) return counts.devices;
  return undefined;
}

function NavRow({ item, collapsed, onClick }: { item: NavItem; collapsed: boolean; onClick?: () => void }) {
  const counts = useCounts();
  const badge = badgeFor(item, counts);
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      onClick={onClick}
      data-active={undefined}
      className={({ isActive }) => cn('nav-item', collapsed && 'justify-center px-0')}
      style={({ isActive }) =>
        isActive
          ? {
              color: 'var(--nav-active-ink)',
              background: 'linear-gradient(90deg, rgb(var(--accent) / 0.14), rgb(var(--accent) / 0.02))',
              boxShadow: 'inset 0 0 0 1px rgb(var(--accent) / 0.16)',
            }
          : undefined
      }
    >
      {({ isActive }) => (
        <>
          <span className={cn('relative flex h-5 w-5 shrink-0 items-center justify-center', isActive ? 'text-accent' : 'text-mist-400')}>
            <Icon className="h-[17px] w-[17px]" strokeWidth={1.8} />
            {isActive && <span className="absolute -inset-1.5 rounded-lg bg-accent/10 blur-[6px]" />}
          </span>
          {!collapsed && (
            <>
              <span className="truncate">{item.label}</span>
              {badge !== undefined && (
                <span className="ml-auto rounded-full border border-forest-950/[0.08] bg-forest-950/[0.05] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-mist-300">
                  {badge}
                </span>
              )}
              {isActive && <span className="ml-auto h-1 w-1 rounded-full bg-accent shadow-[0_0_8px_rgb(var(--accent))]" />}
            </>
          )}
          {collapsed && isActive && (
            <span className="absolute right-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-accent shadow-[0_0_10px_rgb(var(--accent))]" />
          )}
        </>
      )}
    </NavLink>
  );
}

function Sidebar({ collapsed, toggle }: { collapsed: boolean; toggle: () => void }) {
  const navigate = useNavigate();
  const settings = useEcho((s) => s.settings);
  const counts = useCounts();
  const connected = llmReady(settings);

  return (
    <aside
      className="relative z-20 hidden shrink-0 border-r border-forest-950/[0.06] bg-ink-900/45 backdrop-blur-2xl transition-[width] duration-300 lg:flex lg:flex-col"
      style={{ width: collapsed ? 80 : 268 }}
    >
      <div className={cn('flex items-center gap-2 px-4 pb-3 pt-5', collapsed && 'justify-center px-0')}>
        {collapsed ? <EchoMark size={30} glow /> : <EchoLogo size={32} />}
      </div>

      <div className={cn('px-3 pb-2', collapsed && 'px-2')}>
        <button
          onClick={() => navigate('/chat')}
          className={cn(
            'group flex w-full items-center gap-2 rounded-xl border border-accent/25 bg-accent/10 px-3 py-2.5 text-[13px] font-medium text-accent transition-all hover:border-accent/40 hover:bg-accent/15',
            collapsed && 'justify-center px-0 py-2.5',
          )}
          title="New conversation"
        >
          <Sparkles className="h-4 w-4" />
          {!collapsed && <span>New conversation</span>}
          {!collapsed && (
            <span className="ml-auto flex items-center gap-1 opacity-60">
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
            </span>
          )}
        </button>
      </div>

      <nav className="no-scrollbar flex-1 overflow-y-auto px-3 pb-2 pt-1">
        {GROUPS.map((group) => (
          <div key={group.id} className="mb-4">
            {!collapsed && <div className="mono-label mb-1.5 px-3 text-[9px] text-mist-600">{group.label}</div>}
            <div className="space-y-0.5">
              {NAV.filter((n) => n.group === group.id).map((item) => (
                <NavRow key={item.to} item={item} collapsed={collapsed} />
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-forest-950/[0.06] p-3">
        {collapsed ? (
          <div className="flex flex-col items-center gap-2 py-1">
            <span className="flex items-center gap-1.5" title={runtimeLabel(settings)}>
              <Dot tone={connected ? 'success' : 'accent'} />
            </span>
            <button onClick={toggle} className="icon-btn h-8 w-8" aria-label="Expand sidebar">
              <ChevronsRight className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <>
            <div className="mb-3 rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-3">
              <div className="flex items-center justify-between">
                <span className="mono-label text-[9px]">System</span>
                <span className="inline-flex items-center gap-1.5 text-[10.5px] text-mist-400">
                  <Dot tone="success" /> Online
                </span>
              </div>
              <div className="mt-2 space-y-1.5 text-[11px] text-mist-400">
                <div className="flex items-center justify-between gap-2">
                  <span>Runtime</span>
                  <span className={cn('max-w-[132px] truncate text-right', connected ? 'text-emerald-300' : 'text-accent')} title={runtimeLabel(settings)}>
                    {settings.mode === 'cloud' ? (isProxyEndpoint(settings) ? 'Global · server' : 'Global · model') : 'Local engine'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Devices</span>
                  <span className="text-mist-200">{counts.devices}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Files</span>
                  <span className="text-mist-200">{counts.files}</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-xl px-1 py-1">
              <button
                onClick={() => navigate('/settings')}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-forest-950/[0.04]"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent/10 font-display text-[12px] font-semibold text-accent">
                  {settings.name ? settings.name.slice(0, 2).toUpperCase() : 'NP'}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[12.5px] font-medium text-forest-950">{settings.name || 'Your workspace'}</span>
                  <span className="block truncate text-[10px] text-mist-500">Created by Naghul Pranav K R</span>
                </span>
              </button>
              <button onClick={toggle} className="icon-btn h-8 w-8 shrink-0" aria-label="Collapse sidebar">
                <ChevronsLeft className="h-4 w-4" />
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}

export function Topbar({ onMenu, onPalette }: { onMenu: () => void; onPalette: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const settings = useEcho((s) => s.settings);
  const devices = useEcho((s) => s.devices);
  const [profile, setProfile] = useState(false);
  const [runtimeOpen, setRuntimeOpen] = useState(false);
  const connected = llmReady(settings);
  const online = devices.filter((d) => d.online).length;
  const title = TITLES[location.pathname] ?? 'ECHO';

  const chooseMode = (mode: 'local' | 'cloud') => {
    const useProxy = mode === 'cloud' && (!settings.llm.apiKey.trim() || isProxyEndpoint(settings));
    if (useProxy) actions.setLlm({ baseUrl: '/api', apiKey: '' });
    actions.setSettings({ mode });
    toast(mode === 'cloud' ? 'Global runtime active' : 'Local engine active', {
      description:
        mode === 'cloud'
          ? useProxy
            ? 'Answers route through the ECHO server at /api — test the connection in Settings.'
            : 'Answers route through your configured model endpoint.'
          : 'Answers are generated in this browser — no key needed.',
      tone: 'success',
    });
    setRuntimeOpen(false);
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-forest-950/[0.06] bg-ink-900/75 px-4 backdrop-blur-2xl sm:px-6">
      <button onClick={onMenu} className="icon-btn lg:hidden" aria-label="Open navigation">
        <Menu className="h-4.5 w-4.5" />
      </button>
      <div className="hidden items-center gap-2 text-[11px] sm:flex">
        <span className="mono-label text-[9px] text-mist-600">ECHO</span>
        <span className="text-mist-700">/</span>
        <span className="text-mist-300">{title}</span>
      </div>
      <div className="flex flex-1 items-center lg:hidden">
        <EchoLogo compact size={26} className="ml-1" />
      </div>

      <div className="ml-auto flex items-center gap-2">
        <button
          onClick={() => setRuntimeOpen(true)}
          className="hidden items-center gap-2 rounded-full border border-forest-950/[0.07] bg-forest-950/[0.02] px-3 py-1.5 text-[11px] text-mist-400 transition-colors hover:border-accent/25 hover:text-mist-200 md:flex"
          title="Choose Local or Global runtime"
        >
          <Dot tone={connected ? 'success' : 'accent'} />
          <span className="max-w-[142px] truncate">{runtimeLabel(settings)}</span>
          <span className="text-mist-600">·</span>
          <Smartphone className="h-3 w-3" />
          {online} online
        </button>
        <button
          onClick={() => setRuntimeOpen(true)}
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-forest-950/[0.07] bg-forest-950/[0.02] text-mist-400 transition-colors hover:border-accent/30 hover:text-mist-200 md:hidden"
          aria-label="Choose runtime"
          title={runtimeLabel(settings)}
        >
          <Server className="h-4 w-4" />
        </button>

        <button
          onClick={onPalette}
          className="flex h-9 items-center gap-2 rounded-xl border border-forest-950/[0.07] bg-forest-950/[0.02] px-2.5 text-[11.5px] text-mist-400 transition-colors hover:border-accent/30 hover:text-mist-200 sm:min-w-[190px]"
          aria-label="Open command palette"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Search or run a command</span>
          <span className="ml-auto hidden items-center gap-1 sm:flex">
            <Kbd>⌘</Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>

        <div className="relative">
          <button
            onClick={() => setProfile((p) => !p)}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-accent/30 bg-accent/10 font-display text-[12px] font-semibold text-accent transition-all hover:border-accent/50"
            aria-label="Account menu"
          >
            {settings.name ? settings.name.slice(0, 2).toUpperCase() : <User className="h-4 w-4" />}
          </button>
          <AnimatePresence>
            {profile && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setProfile(false)} />
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.98 }}
                  transition={{ duration: 0.18 }}
                  className="glass-deep absolute right-0 top-11 z-50 w-64 overflow-hidden p-2 shadow-panel"
                >
                  <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full border border-accent/30 bg-accent/10 font-display text-[12px] font-semibold text-accent">
                      {settings.name ? settings.name.slice(0, 2).toUpperCase() : 'NP'}
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-forest-950">{settings.name || 'Guest workspace'}</div>
                      <div className="truncate text-[10.5px] text-mist-500">{settings.language === 'hi-IN' ? 'हिन्दी' : settings.language === 'ta-IN' ? 'தமிழ்' : 'English (India)'}</div>
                    </div>
                  </div>
                  <div className="my-1.5 hairline" />
                  {[
                    { label: 'Profile & settings', icon: Settings, to: '/settings' },
                    { label: 'My memory', icon: Brain, to: '/memory' },
                    { label: 'Connected devices', icon: Smartphone, to: '/devices' },
                  ].map((item) => (
                    <button
                      key={item.to}
                      onClick={() => {
                        setProfile(false);
                        navigate(item.to);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-[12.5px] text-mist-300 transition-colors hover:bg-forest-950/[0.05] hover:text-forest-950"
                    >
                      <item.icon className="h-4 w-4 text-mist-500" />
                      {item.label}
                    </button>
                  ))}
                  <div className="my-1.5 hairline" />
                  <div className="px-2 py-1.5">
                    <div className="mono-label text-[8.5px] text-mist-600">Created by</div>
                    <div className="mt-0.5 text-[11.5px] text-mist-300">Naghul Pranav K R</div>
                  </div>
                  <button
                    onClick={() => {
                      actions.setSettings({ onboarded: false });
                      window.dispatchEvent(new Event('echo-replay-welcome'));
                      setProfile(false);
                    }}
                    className="mt-1 w-full rounded-lg px-2 py-1.5 text-left text-[11px] text-mist-500 hover:bg-forest-950/[0.04] hover:text-mist-300"
                  >
                    Replay welcome tour
                  </button>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </div>

      <Modal
        open={runtimeOpen}
        onClose={() => setRuntimeOpen(false)}
        title="Runtime"
        description="Choose where answers are generated. You can switch at any time."
        size="lg"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setRuntimeOpen(false)}>
              Close
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setRuntimeOpen(false);
                navigate('/settings');
              }}
            >
              Full settings
            </Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              {
                id: 'local' as const,
                icon: Cpu,
                title: 'Local engine',
                tag: 'No key · private · offline',
                body: 'Deterministic answers in this browser. Documents with page citations, spreadsheet math, memory, live search and reminders all work with zero setup.',
              },
              {
                id: 'cloud' as const,
                icon: Cloud,
                title: 'Global AI',
                tag: settings.mode === 'cloud' && isProxyEndpoint(settings) ? '/api ECHO server' : 'Model endpoint',
                body: 'Conversational depth from an AI model. Route through the deployed ECHO server so the key stays server-side, or use your own OpenAI-compatible endpoint.',
              },
            ] as const
          ).map((option) => {
            const active = settings.mode === option.id;
            const Icon = option.icon;
            return (
              <button
                key={option.id}
                onClick={() => chooseMode(option.id)}
                className={cn(
                  'flex flex-col gap-2 rounded-xl border p-3.5 text-left transition-all',
                  active
                    ? 'border-accent/40 bg-accent/[0.07]'
                    : 'border-forest-950/[0.07] bg-forest-950/[0.02] hover:border-forest-950/[0.15]',
                )}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      'flex h-8 w-8 items-center justify-center rounded-lg border',
                      active ? 'border-accent/30 bg-accent/15 text-accent' : 'border-forest-950/10 bg-forest-950/[0.03] text-mist-300',
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-forest-950">
                      {option.title}
                      {active && <Check className="h-3.5 w-3.5 text-accent" strokeWidth={3} />}
                    </div>
                    <div className="truncate text-[10.5px] text-mist-500">{option.tag}</div>
                  </div>
                </div>
                <p className="text-[11px] leading-relaxed text-mist-400">{option.body}</p>
              </button>
            );
          })}
        </div>

        <div className="mt-4 rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-3.5">
          <Switch
            checked={settings.wakeWord}
            onChange={(v) => actions.setSettings({ wakeWord: v })}
            disabled={!supportsRecognition()}
            label={'Wake word — “Hey ECHO”'}
            description={
              supportsRecognition()
                ? 'Hands-free: say “Hey ECHO” to open a conversation and hear the answer. Chrome may ask for microphone access and pauses listening in background tabs.'
                : 'Background speech recognition is not available in this browser.'
            }
          />
        </div>

        <div className="mt-3 rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-3 text-[10.5px] leading-relaxed text-mist-500">
          <span className="text-mist-300">Local:</span> npm install · npm run dev — nothing else. &nbsp;
          <span className="text-mist-300">Global:</span> set OPENAI_API_KEY and run npm start, deploy that Node server,
          then choose Global AI. Details live in Settings → Runtime.
        </div>
      </Modal>
    </header>
  );
}

function MobileDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const settings = useEcho((s) => s.settings);
  const counts = useCounts();

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] lg:hidden">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-forest-950/40 backdrop-blur-sm"
          />
          <motion.aside
            initial={{ x: -320 }}
            animate={{ x: 0 }}
            exit={{ x: -320 }}
            transition={{ type: 'spring', stiffness: 420, damping: 38 }}
            className="glass-deep absolute inset-y-0 left-0 flex w-[286px] flex-col rounded-none border-y-0 border-l-0"
          >
            <div className="flex items-center justify-between px-4 pb-2 pt-5">
              <EchoLogo size={30} />
              <button onClick={onClose} className="icon-btn" aria-label="Close navigation">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="px-3 pt-2">
              <button
                onClick={() => {
                  onClose();
                  navigate('/chat');
                }}
                className="flex w-full items-center gap-2 rounded-xl border border-accent/25 bg-accent/10 px-3 py-2.5 text-[13px] font-medium text-accent"
              >
                <Sparkles className="h-4 w-4" />
                New conversation
              </button>
            </div>
            <nav className="no-scrollbar flex-1 overflow-y-auto px-3 py-3">
              {GROUPS.map((group) => (
                <div key={group.id} className="mb-4">
                  <div className="mono-label mb-1.5 px-3 text-[9px] text-mist-600">{group.label}</div>
                  <div className="space-y-0.5">
                    {NAV.filter((n) => n.group === group.id).map((item) => (
                      <NavRow key={item.to} item={item} collapsed={false} onClick={onClose} />
                    ))}
                  </div>
                </div>
              ))}
            </nav>
            <div className="safe-bottom border-t border-forest-950/[0.06] p-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-full border border-accent/30 bg-accent/10 font-display text-[12px] font-semibold text-accent">
                  {settings.name ? settings.name.slice(0, 2).toUpperCase() : 'NP'}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[12.5px] font-medium text-forest-950">{settings.name || 'Your workspace'}</div>
                  <div className="text-[10px] text-mist-500">Created by Naghul Pranav K R</div>
                </div>
                <Badge tone="accent" className="ml-auto">
                  {counts.devices} live
                </Badge>
              </div>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

function BottomNav({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) {
  const location = useLocation();
  const items = [
    { to: '/home', icon: Home, label: 'Home' },
    { to: '/chat', icon: MessageSquare, label: 'Chat' },
    { to: '/voice', icon: Mic, label: 'Voice', center: true },
    { to: '/tasks', icon: ListChecks, label: 'Tasks' },
    { to: '', icon: LayoutGrid, label: 'More' },
  ];

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-forest-950/[0.07] bg-ink-900/90 backdrop-blur-2xl lg:hidden">
      <div className="safe-bottom grid grid-cols-5 items-end px-2 pt-1.5">
        {items.map((item) => {
          const active = item.to ? location.pathname === item.to : moreOpen;
          const Icon = item.icon;
          if (!item.to) {
            return (
              <button
                key="more"
                onClick={onMore}
                className={cn('flex flex-col items-center gap-1 pb-2 pt-1.5 text-[9.5px] font-medium transition-colors', active ? 'text-accent' : 'text-mist-500')}
              >
                <Icon className="h-[18px] w-[18px]" strokeWidth={active ? 2.2 : 1.8} />
                {item.label}
              </button>
            );
          }
          if (item.center) {
            return (
              <NavLink key={item.to} to={item.to} className="flex flex-col items-center gap-0.5 pb-1">
                <span
                  className={cn(
                    '-mt-6 flex h-12 w-12 items-center justify-center rounded-full border transition-all',
                    active
                      ? 'border-accent/60 bg-accent text-[rgb(var(--accent-ink))] shadow-[0_0_28px_rgb(var(--accent)/0.55)]'
                      : 'border-accent/30 bg-accent/15 text-accent',
                  )}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <span className={cn('text-[9.5px] font-medium', active ? 'text-accent' : 'text-mist-500')}>{item.label}</span>
              </NavLink>
            );
          }
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={cn('flex flex-col items-center gap-1 pb-2 pt-1.5 text-[9.5px] font-medium transition-colors', active ? 'text-accent' : 'text-mist-500')}
            >
              <Icon className="h-[18px] w-[18px]" strokeWidth={active ? 2.2 : 1.8} />
              {item.label}
            </NavLink>
          );
        })}
      </div>
    </div>
  );
}

export function Shell({ onPalette }: { onPalette: () => void }) {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('echo.sidebar') === 'collapsed';
    } catch {
      return false;
    }
  });
  const [drawer, setDrawer] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem('echo.sidebar', collapsed ? 'collapsed' : 'expanded');
    } catch {
      /* ignore */
    }
  }, [collapsed]);

  useEffect(() => {
    setDrawer(false);
    mainRef.current?.scrollTo({ top: 0 });
  }, [location.pathname]);

  useEffect(() => {
    const warn = () => toast('Browser storage is full', { description: 'New changes are memory-only. Export a backup and remove large files before closing this tab.', tone: 'error' });
    window.addEventListener('echo-storage-error', warn);
    return () => window.removeEventListener('echo-storage-error', warn);
  }, []);

  return (
    <div className="relative flex h-[100dvh] overflow-hidden">
      <div className="app-bg" />
      <div className="noise" />
      <Sidebar collapsed={collapsed} toggle={() => setCollapsed((c) => !c)} />
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        <Topbar onMenu={() => setDrawer(true)} onPalette={onPalette} />
        <main ref={mainRef} className="min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
      <BottomNav onMore={() => setDrawer(true)} moreOpen={drawer} />
      <MobileDrawer open={drawer} onClose={() => setDrawer(false)} />
    </div>
  );
}
