# Tably

**Automatically groups your Chrome tabs.** Works great with Chrome's vertical tabs, where
native tab groups give you collapsible sections in the sidebar — but you still have to
make them by hand. Tably does that for you.

- **Offline mode (default)** – groups tabs by site with friendly names and stable colours.
  Zero setup, instant, no network.
- **Local LLM mode** – uses a model running on *your* machine (Ollama, LM Studio, llama.cpp,
  Jan, vLLM…) to group tabs by *task or topic* ("Flight Booking", "React Docs", "Work Email").
  Nothing ever leaves `localhost`.
- Respects your intent: tabs you manually ungroup stay ungrouped until they navigate somewhere new.
- Joins new tabs into existing groups with a matching name instead of creating duplicates.
- Popup with one-click **Group now** / **Ungroup all**, keyboard shortcuts, options page.
- No analytics, no cloud, no accounts. MIT licensed.

## Install (from source)

```bash
git clone https://github.com/hareshgoyal06/tably.git
```

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and pick the `tably` folder
4. Pin the extension and (optionally) open **Settings**

Works in Chrome, Edge, Brave, Arc and any Chromium browser that supports the `tabGroups` API.

## Usage

| Action | How |
| --- | --- |
| Auto-group | On by default. New tabs are grouped ~1.5 s after they finish loading. |
| Group everything now | Click the popup → **Group tabs now**, or `Alt+Shift+G` |
| Ungroup everything | Popup → **Ungroup all**, or `Alt+Shift+U` |
| Keep a tab loose | Drag it out of its group — Tably remembers and leaves it alone. |
| Exclude a site | Settings → *Never group these domains* |

Shortcuts can be changed at `chrome://extensions/shortcuts`.

## Local LLM mode

Three ways to get topic-based grouping, all 100% on-device:

| Provider | Needs a running process? | Setup |
| --- | --- | --- |
| **Chrome built-in AI (Gemini Nano)** | **No** – runs inside Chrome | Chrome 138+, capable hardware; one-time model download |
| **Ollama** | Only while you want smart groups | `ollama pull llama3.2` |
| **OpenAI-compatible** (LM Studio, llama.cpp, Jan, vLLM) | Only while you want smart groups | enable the server + CORS |

> **You don't have to keep a server running.** Before every grouping pass Tably does a ~1 s
> liveness probe. If the model isn't reachable it quietly groups by site instead – no errors,
> no delays. The popup shows `LLM · llama3.2` when the model is live and `LLM offline → by site`
> when it isn't. Launch Ollama when you want it; quit it when you don't.

### Chrome built-in AI (no server)

1. Settings → **Local LLM** → Provider: **Chrome built-in AI** → **Test connection**.
2. The first test triggers Chrome's one-time Gemini Nano download (a few GB). Test again once it reports `available`.
3. Requirements: Chrome 138+, ≈22 GB free disk, 4 GB+ VRAM **or** 16 GB RAM. On older Chrome, enable `chrome://flags/#prompt-api-for-gemini-nano` and `chrome://flags/#optimization-guide-on-device-model`.

### Ollama

1. Install [Ollama](https://ollama.com) and pull a small model:
   ```bash
   ollama pull llama3.2      # ~2 GB, fast
   # or: ollama pull qwen2.5:3b, gemma2:2b, phi3.5 ...
   ```
2. Make sure Ollama is running (`ollama serve`, or the menu-bar app).
3. Open Tably **Settings** → choose **Local LLM (by topic)** → click **Test connection** → **Save**.

Ollama allows `chrome-extension://*` origins out of the box. If you get a CORS error, run:

```bash
OLLAMA_ORIGINS="chrome-extension://*" ollama serve
```

### Other local servers

Pick **OpenAI-compatible** as the provider and point *Base URL* at your server:

| Server | Default base URL |
| --- | --- |
| LM Studio | `http://localhost:1234` |
| llama.cpp (`llama-server`) | `http://localhost:8080` |
| Jan | `http://localhost:1337` |
| vLLM | `http://localhost:8000` |

#### Model on another machine (LAN)

Run the server bound to all interfaces, e.g. `llama-server ... --port 11203 --host 0.0.0.0`, then set
Base URL to `http://<that-machine-ip>:11203`. Tably will ask for permission to contact that host when
you click **Test connection** / **Save** (localhost needs no prompt). Traffic stays on your network.

If the model returns something unusable, Tably automatically falls back to the offline
heuristic so you still get groups.

## How it works

```
src/
├── background.js          # MV3 service worker: events, debounce, group/ungroup logic
├── settings.js            # defaults + chrome.storage.sync helpers
├── grouping/
│   ├── heuristic.js       # pure functions: domain → key → title/colour → group plan
│   └── llm.js             # Ollama / OpenAI-compatible client, prompt, JSON sanitising
├── popup/                 # toolbar popup
└── options/               # settings page
```

1. Tab events (`onCreated`, `onUpdated`, `onAttached`) schedule a debounced pass per window.
2. Ungrouped, unpinned, `http(s)` tabs are collected. Tabs the user manually ungrouped are skipped.
3. **Heuristic**: each tab maps to a registrable domain (`docs.google.com` style subdomains are
   kept separate for Google products). Tabs matching an existing group's title join it; the rest
   are bucketed and any bucket ≥ `minTabsPerGroup` becomes a new group.
4. **LLM**: tab `id / title / url` plus existing group names are sent to the local model, which
   returns strict JSON. Output is validated (known ids only, no duplicates, valid colours).
5. Groups are created/updated via `chrome.tabs.group` + `chrome.tabGroups.update`.

## Development

```bash
npm test            # unit tests (node:test, no deps)
npm run icons       # regenerate PNG icons
npm run zip         # build a zip for the Web Store
```

After editing, hit the ↻ reload button on `chrome://extensions`. Service-worker logs are under
**Inspect views → service worker**.

## Roadmap / ideas

- [ ] In-browser model via WebLLM / Chrome's built-in `window.ai` (no external server)
- [ ] Learn from manual regrouping (remember "this domain belongs to *Work*")
- [ ] Auto-collapse stale groups after N minutes
- [ ] Per-window on/off
- [ ] Chrome Web Store listing

PRs and issues welcome.

## Privacy

Tably reads tab titles and URLs to decide on groups. In offline mode nothing leaves the
browser. In LLM mode titles/URLs are sent **only** to the server URL you configure. `localhost` is allowed by
default; any other host (e.g. a machine on your LAN) requires an explicit permission prompt you approve.

## License

[MIT](LICENSE)
