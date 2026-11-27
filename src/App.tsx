import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { initDevices, setDevicesSuspended } from './lib/devices';
import { stopSpeaking } from './lib/speech';
import type { RemoteCommand } from './lib/devices';
import { actions, useEcho } from './lib/store';
import { Shell } from './components/Shell';
import { CommandPalette } from './components/CommandPalette';
import { RuntimePrivacyProvider } from './components/PrivacyContext';
import { WakeWord } from './components/WakeWord';
import { BootSplash, CommandConsent, LockOverlay, Welcome, useReminderEngine } from './components/Overlays';
import { Button, ToastHost, toast } from './components/ui';
import { answerCommand } from './lib/devices';
import Home from './pages/Home';
import VoiceMaster from './pages/VoiceMaster';
import Chat from './pages/Chat';
import Voice from './pages/Voice';
import MemoryPage from './pages/Memory';
import HistoryPage from './pages/History';
import FilesPage from './pages/Files';
import Documents from './pages/Documents';
import DataLab from './pages/DataLab';
import WebSearch from './pages/WebSearch';
import Tasks from './pages/Tasks';
import Devices from './pages/Devices';
import Control from './pages/Control';
import SettingsPage from './pages/Settings';

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="app-bg flex min-h-[100dvh] items-center justify-center p-6">
          <div className="glass-deep max-w-md p-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-rose-400/25 bg-rose-400/10 text-rose-300">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h1 className="mt-4 font-display text-xl font-semibold text-forest-950">ECHO hit a snag</h1>
            <p className="mt-2 text-[12.5px] leading-relaxed text-mist-400">
              {this.state.error.message || 'An unexpected interface error occurred.'}
            </p>
            <Button
              variant="primary"
              className="mt-5"
              leading={<RotateCcw className="h-4 w-4" />}
              onClick={() => {
                this.setState({ error: null });
                location.assign('/home');
              }}
            >
              Reload ECHO
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppShell() {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const location = useLocation();
  const settings = useEcho((s) => s.settings);
  const [booted, setBooted] = useState(() => {
    try {
      return sessionStorage.getItem('echo.booted') === '1';
    } catch {
      return false;
    }
  });
  const [palette, setPalette] = useState(false);
  const [consent, setConsent] = useState<RemoteCommand | null>(null);
  const [locked, setLocked] = useState(false);
  const [lockFrom, setLockFrom] = useState<string | undefined>();
  const [welcomeDone, setWelcomeDone] = useState(settings.onboarded);

  useEffect(() => {
    if (!settings.onboarded) setWelcomeDone(false);
  }, [settings.onboarded]);

  useReminderEngine(locked);

  useEffect(() => {
    setDevicesSuspended(locked);
    if (locked) {
      setPalette(false);
      setConsent(null);
      stopSpeaking();
    }
  }, [locked]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.accent = settings.accent;
    root.dataset.density = settings.density;
    root.dataset.motion = settings.reduceMotion ? 'reduced' : 'full';
    const applyTheme = () => {
      const mode = settings.theme ?? 'light';
      const resolved =
        mode === 'system'
          ? window.matchMedia('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light'
          : mode;
      root.dataset.theme = resolved;
    };
    applyTheme();
    if ((settings.theme ?? 'light') === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', applyTheme);
      return () => mq.removeEventListener('change', applyTheme);
    }
  }, [settings.accent, settings.density, settings.reduceMotion, settings.theme]);

  useEffect(() => {
    const replay = () => setWelcomeDone(false);
    window.addEventListener('echo-replay-welcome', replay);
    return () => window.removeEventListener('echo-replay-welcome', replay);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!locked) setPalette((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const stop = initDevices({
      onFile: (file, from) => toast(`${from.name} sent a file`, { description: file.name, tone: 'success' }),
      onConversation: (_conv, from) => toast(`Conversation received from ${from.name}`, { tone: 'success' }),
      onPaired: (device) => toast(`${device.name} paired`, { description: 'It can now receive files and approved commands.', tone: 'success' }),
      onNotice: (message, from) => toast(message, { description: from ? `From ${from.name}` : undefined, tone: 'info' }),
      onChat: (text, from) => {
        const conv = actions.createConversation('chat', `Message from ${from.name}`);
        actions.addMessage(conv.id, { role: 'user', content: text });
        toast(`${from.name} sent a message`, { tone: 'info' });
        navigateRef.current(`/chat?c=${conv.id}`);
      },
      onCommand: (cmd) => setConsent(cmd),
      onLock: (from) => {
        setLockFrom(from.name);
        setLocked(true);
        actions.log('device', `Screen locked remotely by ${from.name}`);
      },
    });
    return stop;
  }, []);

  useEffect(() => {
    const code = new URLSearchParams(location.search).get('pair');
    if (code && location.pathname !== '/devices') {
      navigate(`/devices?pair=${encodeURIComponent(code)}`, { replace: true });
    }
    // only on first mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const routes = useMemo(
    () => (
      <Routes>
        <Route element={<Shell onPalette={() => setPalette(true)} />}>
          <Route path="/" element={<Home />} />
          <Route path="/master" element={<VoiceMaster />} />
          <Route path="/home" element={<Home />} />
          <Route path="/chat" element={<Chat />} />
          <Route path="/voice" element={<Voice />} />
          <Route path="/memory" element={<MemoryPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/files" element={<FilesPage />} />
          <Route path="/documents" element={<Documents />} />
          <Route path="/data" element={<DataLab />} />
          <Route path="/search" element={<WebSearch />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/devices" element={<Devices />} />
          <Route path="/control" element={<Control />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Home />} />
        </Route>
      </Routes>
    ),
    [],
  );

  return (
    <RuntimePrivacyProvider suspended={locked}>
      <ToastHost />
      {routes}
      <WakeWord />

      <CommandPalette open={palette} onClose={() => setPalette(false)} />

      {!booted && (
        <BootSplash
          onDone={() => {
            setBooted(true);
            try {
              sessionStorage.setItem('echo.booted', '1');
            } catch {
              /* ignore */
            }
          }}
        />
      )}

      <Welcome open={booted && !welcomeDone} onDone={() => setWelcomeDone(true)} />

      <LockOverlay
        locked={locked}
        from={lockFrom}
        onUnlock={() => {
          setLocked(false);
          toast('Screen unlocked', { tone: 'success' });
        }}
      />

      <CommandConsent
        cmd={consent}
        onRespond={(accepted) => {
          if (consent) answerCommand(consent, accepted);
          if (accepted) toast(`Approved · ${consent?.command ?? 'command'}`, { tone: 'success' });
          setConsent(null);
        }}
      />
    </RuntimePrivacyProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
