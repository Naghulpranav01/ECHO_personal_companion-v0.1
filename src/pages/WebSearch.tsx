import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowUpRight,
  Clock,
  ExternalLink,
  Globe,
  MessageSquare,
  Mic,
  MicOff,
  Search as SearchIcon,
  Settings2,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { SearchResult } from '../lib/search';
import { buildSearchMarkdown, webSearch } from '../lib/search';
import { Markdown } from '../components/MessageBubble';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  InlineError,
  Input,
  Page,
  PageHeader,
  Skeleton,
  Tabs,
  toast,
} from '../components/ui';
import { actions, useEcho } from '../lib/store';
import { useSpeechRecognition } from '../lib/speech';
import { relativeTime } from '../lib/utils';

const TRENDING = [
  'Latest developments in artificial intelligence',
  'ISRO upcoming missions',
  'WebGPU browser support',
  'Renewable energy storage breakthroughs',
  'How large language models work',
  'India semiconductor policy',
];

export default function WebSearch() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const settings = useEcho((s) => s.settings);
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [lastQuery, setLastQuery] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('echo.searches') ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const autoRan = useRef(false);

  const rec = useSpeechRecognition({
    lang: settings.language,
    onInterim: (transcript) => setQuery(transcript),
    onFinal: (transcript) => {
      setQuery(transcript);
      if (transcript.trim()) void run(transcript.trim());
    },
    onError: (msg) => toast(msg, { tone: 'warn' }),
  });

  const run = async (raw: string) => {
    const q = raw.trim();
    if (!q || loading) return;
    setLoading(true);
    setError(null);
    setLastQuery(q);
    setQuery(q);
    setParams({ q }, { replace: true });
    try {
      const res = await webSearch(q, settings.search);
      setResults(res);
      const next = [q, ...recent.filter((r) => r !== q)].slice(0, 6);
      setRecent(next);
      try {
        localStorage.setItem('echo.searches', JSON.stringify(next));
      } catch {
        /* ignore */
      }
      actions.log('search', `Web search · “${q}” · ${res.length} result${res.length === 1 ? '' : 's'}`);
      if (!res.length) toast('No results from the live index', { description: 'Try broader keywords.', tone: 'warn' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The search service could not be reached.');
      setResults(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (autoRan.current) return;
    autoRan.current = true;
    const q = params.get('q');
    if (q) void run(q);
    if (params.get('focus') === '1') inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const summary = results ? buildSearchMarkdown(lastQuery, results) : '';

  return (
    <Page>
      <PageHeader
        eyebrow="LIVE WEB SEARCH"
        title="Ask the internet"
        description="Current information, real sources. ECHO retrieves live results and keeps them clearly separate from anything in your uploaded files."
        actions={
          <Button variant="outline" size="sm" onClick={() => navigate('/settings')} leading={<Settings2 className="h-3.5 w-3.5" />}>
            Search provider
          </Button>
        }
      />

      <Card className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <Tabs
            value={settings.search.provider ?? 'multi'}
            onChange={(v) => actions.setSearch({ provider: v as typeof settings.search.provider })}
            tabs={[
              { id: 'multi', label: 'All Portals' },
              { id: 'web', label: 'Web Index' },
              { id: 'research', label: 'Research' },
              { id: 'wikipedia', label: 'Wikipedia' },
              { id: 'custom', label: 'Custom' },
            ]}
            className="border-0"
          />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mist-500" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && run(query)}
              placeholder="Search for news, research, products, or anything current…"
              className="field h-11 pl-10 text-[13px]"
            />
          </div>
          {rec.supported && (
            <Button
              variant={rec.listening ? 'danger' : 'outline'}
              size="md"
              onClick={() => (rec.listening ? rec.stop() : rec.start())}
              leading={rec.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              className="h-11"
              title="Speak your web search query"
            >
              {rec.listening ? 'Listening…' : 'Voice'}
            </Button>
          )}
          <Button variant="primary" size="md" onClick={() => run(query)} loading={loading} leading={<SearchIcon className="h-4 w-4" />} className="h-11">
            Search web
          </Button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="mono-label text-[8.5px]">TRY</span>
          {TRENDING.slice(0, 4).map((t) => (
            <button
              key={t}
              onClick={() => run(t)}
              className="rounded-full border border-forest-950/[0.07] bg-forest-950/[0.02] px-2.5 py-1 text-[10.5px] text-mist-400 transition-colors hover:border-accent/30 hover:text-accent"
            >
              {t}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-forest-950/[0.06] pt-3 text-[10.5px] text-mist-500">
          <Badge tone={settings.search.provider === 'custom' ? 'accent' : 'neutral'} dot>
            {settings.search.provider === 'custom' ? 'Custom search API' : 'Built-in live index'}
          </Badge>
          <span>
            {settings.search.provider === 'custom'
              ? 'Results come from your configured endpoint.'
              : 'The built-in provider is Wikipedia (CORS-enabled). For general news and web pages, connect a search API in Settings.'}
          </span>
        </div>
      </Card>

      {error && (
        <div className="mt-4">
          <InlineError message={error} />
        </div>
      )}

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.35fr_1fr]">
        <div className="space-y-3">
          {loading ? (
            <Card className="p-5">
              <div className="flex items-center gap-2 text-[12px] text-mist-400">
                <Globe className="h-4 w-4 animate-pulse text-accent" /> Searching live sources for “{lastQuery}”…
              </div>
              <div className="mt-4 space-y-3">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="rounded-xl border border-forest-950/[0.05] p-3.5">
                    <Skeleton lines={3} />
                  </div>
                ))}
              </div>
            </Card>
          ) : results ? (
            results.length ? (
              <>
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11.5px] text-mist-400">
                    <span className="font-semibold text-forest-950">{results.length}</span> live result{results.length === 1 ? '' : 's'} for “{lastQuery}”
                  </span>
                  <Badge tone="success" dot>fetched just now</Badge>
                </div>
                {results.map((r, i) => (
                  <a
                    key={`${r.url}-${i}`}
                    href={r.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group block rounded-xl border border-forest-950/[0.06] bg-forest-950/[0.02] p-4 transition-all hover:border-accent/30 hover:bg-accent/[0.04]"
                  >
                    <div className="flex items-center gap-2 text-[10px] text-mist-500">
                      <span className="font-mono">{String(i + 1).padStart(2, '0')}</span>
                      <span className="h-1 w-1 rounded-full bg-mist-600" />
                      <span>{r.source}</span>
                      <span className="h-1 w-1 rounded-full bg-mist-600" />
                      <span className="truncate">{hostOf(r.url)}</span>
                      <ArrowUpRight className="ml-auto h-3.5 w-3.5 text-mist-600 transition-colors group-hover:text-accent" />
                    </div>
                    <h3 className="mt-1.5 text-[13.5px] font-medium text-forest-950 group-hover:text-accent">{r.title}</h3>
                    <p className="mt-1 line-clamp-3 text-[12px] leading-relaxed text-mist-400">{r.snippet}</p>
                  </a>
                ))}
                <Card className="p-4">
                  <div className="mono-label mb-2">Source links</div>
                  <div className="space-y-1">
                    {results.map((r, i) => (
                      <a key={i} href={r.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11.5px] text-mist-400 hover:bg-forest-950/[0.04] hover:text-forest-950">
                        <ExternalLink className="h-3 w-3 shrink-0 text-accent/70" />
                        <span className="truncate">{r.title}</span>
                        <span className="ml-auto shrink-0 text-[10px] text-mist-600">{r.source}</span>
                      </a>
                    ))}
                  </div>
                </Card>
              </>
            ) : (
              <Card>
                <EmptyState
                  icon={<SearchIcon className="h-6 w-6" />}
                  title="No live results"
                  description={`The index returned nothing for “${lastQuery}”. Try broader keywords, or connect a full search API in Settings.`}
                  action={
                    <Button variant="outline" size="sm" onClick={() => setQuery('')}>
                      Try another search
                    </Button>
                  }
                />
              </Card>
            )
          ) : (
            <Card>
              <EmptyState
                icon={<Globe className="h-6 w-6" />}
                title="Search the live web"
                description="Ask for news, research or anything current. Results are fetched at request time and clearly labelled as external — never mixed with your documents."
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button variant="primary" size="sm" onClick={() => run(TRENDING[0])} leading={<Sparkles className="h-3.5 w-3.5" />}>
                      Latest AI news
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => navigate('/chat?new=1&q=' + encodeURIComponent('Search the web for the latest AI news and summarise it'))}>
                      Ask ECHO instead
                    </Button>
                  </div>
                }
              />
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card className="p-4 sm:p-5">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-forest-950">
                <TrendingUp className="h-4 w-4 text-accent" /> Live summary
              </div>
              {results && <Badge tone="neutral">web only</Badge>}
            </div>
            {results ? (
              <>
                <Markdown content={summary} className="text-[12px]" />
                <div className="mt-3 rounded-lg border border-sky-400/15 bg-sky-400/[0.05] px-2.5 py-2 text-[10.5px] leading-relaxed text-sky-200/80">
                  This information was retrieved from the live web just now. It is not from your uploaded documents.
                </div>
                <Button variant="subtle" size="sm" className="mt-3 w-full justify-center" onClick={() => navigate(`/chat?new=1&q=${encodeURIComponent(`Search the web for ${lastQuery} and summarise it with sources`)}`)} leading={<MessageSquare className="h-3.5 w-3.5" />}>
                  Continue in chat with sources
                </Button>
              </>
            ) : (
              <div className="space-y-2 text-[11.5px] text-mist-500">
                <p>Run a search to see a concise, sourced summary here.</p>
                <p>ECHO always links back to the original pages so you can verify every claim.</p>
              </div>
            )}
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-forest-950">
              <Clock className="h-4 w-4 text-mist-500" /> Recent searches
            </div>
            {recent.length ? (
              <div className="space-y-0.5">
                {recent.map((r) => (
                  <button key={r} onClick={() => run(r)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-mist-300 hover:bg-forest-950/[0.04] hover:text-forest-950">
                    <SearchIcon className="h-3 w-3 shrink-0 text-mist-600" />
                    <span className="truncate">{r}</span>
                  </button>
                ))}
                <button onClick={() => { setRecent([]); localStorage.removeItem('echo.searches'); }} className="mt-1 text-[10px] text-mist-600 hover:text-rose-300">
                  Clear recent searches
                </button>
              </div>
            ) : (
              <p className="text-[11.5px] text-mist-500">Your recent searches will appear here.</p>
            )}
          </Card>

          <Card className="p-4">
            <div className="mono-label mb-1.5 text-[9px]">How this works</div>
            <p className="text-[11px] leading-relaxed text-mist-500">
              ECHO queries the live index at request time, then summarises with links. Switch to a custom endpoint (Bing, Brave, Tavily, SearXNG…) in{' '}
              <button onClick={() => navigate('/settings')} className="text-accent hover:text-forest-950">
                Settings → Web search
              </button>
              . API keys are stored locally in your browser.
            </p>
          </Card>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 text-[10px] text-mist-600">
        <span>Searches are logged in your activity history</span>
        <span>Live · Created by Naghul Pranav K R</span>
      </div>
    </Page>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
