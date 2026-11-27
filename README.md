# ECHO — Your Personal AI. Your Voice. Your Intelligence.

One AI. Every device. Everywhere.

A JARVIS-inspired personal AI assistant built as a single responsive web app. Every visible control is wired to real behaviour: documents are parsed in your browser, answers are quoted with page citations, spreadsheets are computed, reminders are scheduled, and devices pair over a live channel.

**Created by Naghul Pranav K R**

---

## Run it — local or global

ECHO has two runtimes, switchable at any time from the **Runtime** pill in the header or **Settings → Runtime**.

### Local (default, zero setup)

```bash
npm install
npm run dev      # http://localhost:5183
```

No keys or server are required for answers. Documents, spreadsheet maths, memory and reminders run inside the browser tab; live web search still uses its selected provider. Local mode extracts document text and media metadata, but speech transcription and image OCR require Global AI.

Production build of the same local app:

```bash
npm run build && npm run preview
```

### Global (AI model through a server)

The repo includes a dependency-free Node server (`server/index.mjs`) that serves the built app and proxies model + search requests, so provider keys never reach the browser.

```bash
npm install
OPENAI_API_KEY=sk-... npm start       # build + serve on http://localhost:8787
```

Environment variables:

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port (default `8787`) |
| `OPENAI_API_KEY` | Model key held on the server (never shipped to the client) |
| `OPENAI_BASE_URL` | Any OpenAI-compatible provider (default `https://api.openai.com/v1`) |
| `ECHO_MODEL` | Default chat model (default `gpt-4o-mini`) |
| `ECHO_TRANSCRIBE_MODEL` | Speech-to-text model (default `whisper-1`) |
| `ECHO_VISION_MODEL` | Vision/OCR model (defaults to `ECHO_MODEL`) |
| `TAVILY_API_KEY` | Optional richer web search (falls back to Wikipedia) |
| `ALLOWED_ORIGIN` | CORS origin for the API (default `*`) |

Then open the app, click the **Local engine** pill in the header, choose **Global AI**, and press **Test connection** in **Settings → AI model**. Routes:

- `GET /api/health` — server status, chat/transcription/vision models, whether a key is configured
- `POST /api/chat/completions` — streaming (SSE) chat model proxy
- `POST /api/transcribe` — audio/video speech-to-text proxy; JSON `{ name, mime, data }` with base64 audio, up to 25 MB
- `POST /api/vision` — image OCR/description proxy; JSON `{ name, mime, data, prompt? }`, up to 9 MB
- `GET|POST /api/search` — Tavily or Wikipedia search proxy

During `npm run dev`, Vite proxies `/api` to `http://localhost:8787` (override with `ECHO_API`), so you can run `npm run server` in a second terminal and use Global in development too.

**Deploying:** push to GitHub, then deploy the same repo to any Node host (Render, Railway, Fly.io, a VPS). Build command `npm install && npm run build`, start command `node server/index.mjs`, and set `OPENAI_API_KEY` in the host's environment. On static-only hosts (GitHub Pages, plain Netlify) there is no `/api`; keep Local, or enter your own OpenAI-compatible URL and key in Settings.

If the global endpoint is unreachable, ECHO shows a short notice and falls back to the local engine instead of failing the message.

## The 13 workspaces

| Area | What actually works |
| --- | --- |
| **Home** | Universal dashboard: AI core, live status, next task, recent files, workspace stats |
| **AI Chat** | Streaming replies, follow-ups, regenerate, export to Markdown, attachments, conversation search |
| **Voice Assistant** | Web Speech recognition + speech synthesis, live transcript, interruption, English / Hindi / Tamil voices |
| **Wake word** | Optional hands-free "Hey ECHO" listener in Chrome/Edge — responds aloud, then stays armed for a follow-up command |
| **My Memory** | Add / edit / pin / delete / search memories; ECHO cites them in answers |
| **Conversation History** | Search titles and message bodies, pin, export, delete, activity log |
| **My Files** | Broad upload library for documents, spreadsheets, code, subtitles, images, audio and video, with local previews and honest Local/Global extraction states |
| **Document Intelligence** | Extractive summary, key points, topics, page/chapter/transcript reader, grounded Q&A with citations, compare, send to device |
| **Data Analysis** | Excel/ODS/CSV/TSV support, column profiles, missing/duplicate audit, natural-language calculations, auto charts, CSV/Markdown report export |
| **Web Search** | Live Wikipedia (or your own search API) results with clickable sources, clearly separated from your files |
| **Tasks & Reminders** | Natural-language dates ("call home tomorrow at 8pm"), priorities, completion, browser notifications |
| **Connected Devices** | QR + 6-character pairing, presence, file and conversation transfer over BroadcastChannel |
| **Device Control** | Status, battery, notification, open URL, lock — all consent-gated on the target device |
| **Settings** | Local / Global runtime selector, accent themes, voice and language, wake word, AI model and search connection tests, data export / reset, tour restart |

## File ingestion

ECHO accepts a broad range of formats and tells you exactly what was extracted:

| Kind | Formats | Local mode | Global AI addition |
| --- | --- | --- | --- |
| Documents & eBooks | PDF, DOCX, DOCM, PPTX, PPTM, ODT, EPUB, RTF, HTML/HTM | Text, summaries, key points, page/chapter reader | Semantic model answers when connected |
| Text, notes & code | TXT, MD, JSON/JSONL, XML, YAML, TOML, INI/CFG, LOG, EML, ICS, IPYNB, SRT/VTT and common source-code extensions | Cleaned text and grounded Q&A | Semantic model answers when connected |
| Spreadsheets | CSV, TSV, XLSX, XLS, XLSM, XLSB, ODS | Real row/column parsing, aggregates, profiles and charts | Semantic explanations when connected |
| Archives | ZIP | Reads supported text/code entries, up to 60 entries | — |
| Images | PNG, JPG/JPEG, WEBP, GIF, BMP, AVIF, SVG, HEIC/HEIF, TIFF/TIF | Local thumbnail/metadata when the browser can decode it | Vision OCR and factual description |
| Audio | MP3, WAV, M4A, AAC, OGG/OGA, OPUS, FLAC, AIFF/AIF, AMR, WMA | Duration/metadata; no upload | Whisper speech-to-text |
| Video | MP4, M4V, MOV, WEBM, MKV, AVI, MPG/MPEG, 3GP, WMV, FLV, OGV | Duration and poster frame when the browser can decode it | Whisper speech-to-text for supported audio-bearing files |

Upload limits are 60 MB for documents, 40 MB for spreadsheets/other files, 20 MB for text, 25 MB for images, 300 MB for audio and 500 MB for video. Parsing is capped at 400 PDF pages, 5,000 data rows per sheet, 60 ZIP text entries and 600,000 characters of plain text. Transcription accepts up to 25 MB and 25 minutes; supported audio is converted to 16 kHz mono WAV when needed. Vision OCR accepts images up to 9 MB.

Legacy proprietary binaries such as `.doc` and `.ppt`, encrypted files, unsupported codecs and scanned PDFs without selectable text are not silently fabricated: ECHO shows conversion or Global-OCR guidance instead.

## How the intelligence works

- **Local engine (default).** Intent routing, BM25-style document retrieval, extractive summarisation, spreadsheet maths with real aggregates, natural-language date parsing, and templated grounded answers. Nothing leaves the browser.
- **Global AI.** Either the bundled server at `/api` (key stays on the server) or any OpenAI-compatible endpoint with a key stored in this browser's `localStorage`. Streamed replies are labelled **AI model**; local answers are labelled **Local engine**. Global mode also enables Whisper transcription and vision OCR. If the endpoint fails, chat is re-planned locally with a visible fallback notice; media extraction keeps the local preview and shows the failure.
- **Search.** Wikipedia works out of the box. The global server can use Tavily when `TAVILY_API_KEY` is set; a custom JSON search endpoint can also be configured in Settings.

## Wake word

Turn on **Settings → Voice output → Wake word** (or the Runtime dialog). ECHO uses Chrome's built-in speech recogniser to listen for "Hey ECHO" / "Hi Echo" / "Okay Echo":

- Say **"Hey ECHO, what are my tasks today?"** — it runs the trailing command.
- Say **"Hey ECHO"** alone — it replies "Yes? I am listening." and stays armed for about nine seconds.

It pauses while ECHO is speaking, is disabled on the Voice page (which owns the mic), and stops if you deny microphone permission. Normal web pages cannot listen in the background — keep the ECHO tab in the foreground. This is a browser limitation, not a stub.

## Demo script (4 minutes)

1. **Home** — let the AI core settle, point out live presence and the workspace stats.
2. **Documents** — open `echo-project-notes.txt`, show the summary and key points, then ask *"What is the submission deadline and the approved budget?"* and expand the citation to page 1.
3. **Data Lab** — open `echo-sales.csv`, show the missing-cell audit, then ask *"Sales by month"* and show the computed table and chart.
4. **Web Search** — search "latest AI news" and click a source.
5. **Tasks** — type *"remind me to rehearse at 7pm tomorrow"* and show the scheduled reminder.
6. **Devices** — open the pairing QR, pair a second browser session with the 6-character code, send a file, then run a consent-gated command.
7. **Runtime** — click the runtime pill, show the Local vs Global cards, then run the connection test in Settings (or demo Local with no key at all).
8. **Wake word** — enable it in Settings, say "Hey ECHO, what are my tasks today?", and let it answer aloud.
9. **Settings** — export the workspace and show the credits.

## Security & privacy

- Documents and spreadsheets are parsed with `pdfjs-dist`, SheetJS and an in-browser ZIP/XML reader. File contents never leave the device in Local mode; Global transcription/vision uploads only the media you explicitly submitted.
- Microphone, notifications and clipboard access are only requested after you press the relevant control.
- Destructive actions (clear history, delete memory, reset workspace, remote lock) require explicit confirmation.
- ECHO never claims to control an operating system. Remote commands only run inside another ECHO session that has accepted the pairing, and every command shows a consent step on the target.
- No secret keys are committed to the repo.

## Honest limits

- Speech recognition depends on the browser (Chrome / Edge desktop and Android work best).
- True background microphone access is not possible in a normal web page. The wake word is opt-in, runs only while the ECHO tab is open and foregrounded, and the Voice page owns the mic when active.
- The bundled search uses Wikipedia's public API. A production search provider needs its own key in Settings.
- Device pairing works between two ECHO sessions in the same browser profile via `BroadcastChannel`; real phone ↔ laptop control requires a native companion app and explicit OS permissions, which are outside this web build.
- The local engine is extractive and deterministic by design. For conversational depth, speech transcription or image OCR, connect an AI model.
- Audio/video decoding and poster frames depend on browser codec support. A ready media preview is not a transcript; ECHO labels untranscribed media and does not invent its contents.
- No browser parser can read every proprietary or encrypted format. Unsupported files return actionable conversion guidance instead of fake extracted text.

---

**ECHO v1.0** · Designed and built by **Naghul Pranav K R**
