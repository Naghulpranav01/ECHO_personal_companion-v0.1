import type { Settings } from '../types';
import { truncate } from './utils';

export type SearchResult = {
  title: string;
  url: string;
  snippet: string;
  source: string;
};

const WIKI = 'https://en.wikipedia.org/w/api.php';
const DDG = 'https://api.duckduckgo.com/';
const HN = 'https://hn.algolia.com/api/v1/search';
const OPENALEX = 'https://api.openalex.org/works';

async function fetchJson(url: string, init?: RequestInit, timeout = 12000, signal?: AbortSignal) {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeout);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`Search provider responded with ${res.status}.`);
    return await res.json();
  } catch (err) {
    if (signal?.aborted) throw err;
    if (timedOut || (err as { name?: string })?.name === 'AbortError') {
      throw new Error('Web search timed out. Check your connection and try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function stripHtml(s: string) {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#\d+;/g, '')
    .trim();
}

async function wikipediaSearch(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
  const searchUrl = `${WIKI}?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&origin=*&srlimit=5`;
  const data = await fetchJson(searchUrl, undefined, 12000, signal);
  const hits = data?.query?.search ?? [];
  if (!hits.length) return [];
  const ids = hits.map((h: any) => h.pageid).join('|');
  const extractUrl = `${WIKI}?action=query&prop=extracts&explaintext=1&exsectionformat=plain&pageids=${ids}&format=json&origin=*`;
  let extracts: Record<string, any> = {};
  try {
    const ext = await fetchJson(extractUrl, undefined, 12000, signal);
    extracts = ext?.query?.pages ?? {};
  } catch (err) {
    if (signal?.aborted) throw err;
    extracts = {};
  }
  return hits.map((h: any) => {
    const page = extracts[String(h.pageid)];
    const extract = stripHtml(page?.extract ?? '');
    return {
      title: h.title,
      url: `https://en.wikipedia.org/?curid=${h.pageid}`,
      snippet: truncate(extract || stripHtml(h.snippet ?? ''), 380),
      source: 'Wikipedia',
    };
  });
}

async function duckDuckGoSearch(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
  const url = `${DDG}?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const data = await fetchJson(url, undefined, 10000, signal);
  const results: SearchResult[] = [];
  if (data?.AbstractText && data?.AbstractURL) {
    results.push({
      title: String(data.Heading || query),
      url: String(data.AbstractURL),
      snippet: truncate(stripHtml(String(data.AbstractText)), 380),
      source: String(data.AbstractSource || 'DuckDuckGo'),
    });
  }
  const related = Array.isArray(data?.RelatedTopics) ? data.RelatedTopics : [];
  for (const item of related) {
    if (item?.Text && item?.FirstURL) {
      results.push({
        title: truncate(stripHtml(String(item.Text)).split(' - ')[0] || query, 80),
        url: String(item.FirstURL),
        snippet: truncate(stripHtml(String(item.Text)), 320),
        source: 'DuckDuckGo Web',
      });
    }
    if (results.length >= 4) break;
  }
  return results;
}

async function hackerNewsSearch(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
  const url = `${HN}?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=4`;
  const data = await fetchJson(url, undefined, 10000, signal);
  const hits = Array.isArray(data?.hits) ? data.hits : [];
  return hits
    .filter((h: any) => h?.title && (h?.url || h?.objectID))
    .map((h: any) => ({
      title: String(h.title),
      url: String(h.url || `https://news.ycombinator.com/item?id=${h.objectID}`),
      snippet: `${h.points ?? 0} points · ${h.num_comments ?? 0} comments${h.author ? ` · by ${h.author}` : ''}`,
      source: 'Hacker News',
    }));
}

async function openAlexSearch(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
  const url = `${OPENALEX}?search=${encodeURIComponent(query)}&per-page=4`;
  const data = await fetchJson(url, undefined, 12000, signal);
  const works = Array.isArray(data?.results) ? data.results : [];
  return works
    .filter((w: any) => w?.title)
    .map((w: any) => {
      const authors = Array.isArray(w.authorships)
        ? w.authorships
            .slice(0, 3)
            .map((a: any) => a?.author?.display_name)
            .filter(Boolean)
            .join(', ')
        : '';
      const year = w.publication_year ? ` (${w.publication_year})` : '';
      const venue = w.primary_location?.source?.display_name ? ` · ${w.primary_location.source.display_name}` : '';
      return {
        title: String(w.title),
        url: String(w.doi || w.id || 'https://openalex.org'),
        snippet: truncate(`${authors ? `${authors}${year}` : `Research paper${year}`}${venue} · Cited by ${w.cited_by_count ?? 0}`, 320),
        source: 'OpenAlex Research',
      };
    });
}

async function customSearch(query: string, settings: Settings['search'], signal?: AbortSignal): Promise<SearchResult[]> {
  const data = await fetchJson(
    settings.endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
      },
      body: JSON.stringify({ query, limit: 8 }),
    },
    15000,
    signal,
  );
  const list = Array.isArray(data?.results) ? data.results : Array.isArray(data) ? data : [];
  if (!list.length) return [];
  return list.slice(0, 8).map((r: any, i: number) => ({
    title: String(r.title ?? r.name ?? `Result ${i + 1}`),
    url: String(r.url ?? r.link ?? ''),
    snippet: stripHtml(String(r.snippet ?? r.content ?? r.description ?? '')),
    source: String(r.source ?? 'Custom Index'),
  }));
}

function dedupeResults(groups: SearchResult[][], limit = 10): SearchResult[] {
  const seen = new Set<string>();
  const merged: SearchResult[] = [];
  const maxLen = Math.max(0, ...groups.map((g) => g.length));
  for (let i = 0; i < maxLen; i += 1) {
    for (const g of groups) {
      const item = g[i];
      if (!item) continue;
      const key = `${item.url.toLowerCase()}|${item.title.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      if (merged.length >= limit) return merged;
    }
  }
  return merged;
}

export async function webSearch(query: string, settings: Settings['search'], signal?: AbortSignal): Promise<SearchResult[]> {
  if (!query.trim()) return [];
  const provider = settings.provider ?? 'multi';

  if (provider === 'custom') {
    if (!settings.endpoint) {
      throw new Error('No search endpoint configured. Add one in Settings → Web search, or switch to a built-in portal.');
    }
    return customSearch(query, settings, signal);
  }

  if (provider === 'wikipedia') {
    return wikipediaSearch(query, signal);
  }

  const safe = async (fn: () => Promise<SearchResult[]>) => {
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted) throw err;
      return [];
    }
  };

  if (provider === 'research') {
    const [oa, wiki] = await Promise.all([safe(() => openAlexSearch(query, signal)), safe(() => wikipediaSearch(query, signal))]);
    return dedupeResults([oa, wiki], 8);
  }

  if (provider === 'web') {
    const [ddg, hn, wiki] = await Promise.all([
      safe(() => duckDuckGoSearch(query, signal)),
      safe(() => hackerNewsSearch(query, signal)),
      safe(() => wikipediaSearch(query, signal)),
    ]);
    return dedupeResults([ddg, hn, wiki], 9);
  }

  // Default: 'multi' (Built-in Multi-Portal Index)
  const [ddg, wiki, hn, oa] = await Promise.all([
    safe(() => duckDuckGoSearch(query, signal)),
    safe(() => wikipediaSearch(query, signal)),
    safe(() => hackerNewsSearch(query, signal)),
    safe(() => openAlexSearch(query, signal)),
  ]);
  return dedupeResults([ddg, wiki, hn, oa], 10);
}

export function buildSearchMarkdown(query: string, results: SearchResult[]) {
  const stamp = new Date().toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  if (!results.length) {
    return `The live index returned **no results** for “${query}”. Try different keywords, or switch search portals.`;
  }
  const bullets = results
    .slice(0, 6)
    .map((r, i) => `${i + 1}. **[${r.title}](${r.url})** _(${r.source})_ — ${truncate(r.snippet, 220)}`)
    .join('\n');
  const sources = [...new Set(results.map((r) => r.source))].join(', ');
  return `Here is what the live portals returned for **“${query}”** (${stamp}):\n\n${bullets}\n\n_Results come from live public portals (${sources}) — they are not from your uploaded files._`;
}
