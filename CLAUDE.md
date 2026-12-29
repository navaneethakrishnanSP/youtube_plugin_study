# youtube_plugin_study

Chrome MV3 extension: while studying a YouTube lecture, pause and ask about what's on screen. It sends the paused frame plus the nearby transcript to a model chosen by a local router, and answers in a panel inside the page.

Global preferences in `~/.claude/CLAUDE.md` still apply. This file adds project rules.

## Hard rules

- **No source-specific tuning.** Prompts, router keywords, examples and fixtures must be generic ("a technical lecture"). Never encode MIT / Stanford / Harvard / any channel's names, terms or layout. Real lectures from those sources are fine as *test inputs*, as one source among a varied set.
- **Never touch the user's own local models.** The user has two models on this laptop (location not yet given). Only ever modify or delete models this project pulled, and only after asking. The Lenovo bundled model under `C:\Program Files\Lenovo\` is off limits too.
- **Keys never in git, chat, logs or URLs.**
  - The extension stores keys in `chrome.storage.local`.
  - Dev and spike scripts read them from `.env.local` (gitignored); never echo them.
  - Gemini: send the key in the `x-goog-api-key` header, never as `?key=`.
- **Model IDs and free-tier limits are not facts to recall.** Check them against current docs before changing `config.js`. Last checked 2026-10-22 (OpenRouter list 2026-10-23).
- Commit or push only when the user asks. Work on a branch, not `main`.

## Agreed UX (2026-10-07)

| Step | Behaviour |
|---|---|
| Switch is **per tab** | Toolbar click toggles only the current tab; badge shows "ON" per tab. New YouTube tabs start **off**. Turning one tab off never affects another. |
| Tab **off** | Nothing runs in that tab; YouTube behaves normally (music). |
| Tab **on** | Stays on for every video in that tab (playlists). Captions captured passively as the player loads them. |
| Errors | Never surface on the YouTube page; failures (no captions, all quotas out) are shown inside the panel only. |
| Pause + toggle (hotkey or player button) | In-page panel appears in YouTube's right column, or as an overlay in theatre / fullscreen. Chrome's side panel is not used, because it can't open without a gesture each time. |
| Opening the panel | Pauses the video if it is playing. Starts warming the local model. |
| Each question | Captures the **current** paused frame plus transcript (window before the pause, plus a 60 s look-ahead). Video stays paused. |
| Closing the panel | Video **stays paused**. Model unloads after 5 min idle. |
| Answers | Show which model answered and the input/output tokens used. When the answer draws on upcoming transcript, show "explained at mm:ss" with a jump link. |
| Panel input | Must block YouTube keyboard shortcuts (k, j, l, f, space, etc.) while focused. |

v1 is stateless: no saved history.

## Model router

The router uses local heuristics only and never makes an extra LLM call to decide.

| Tier | Trigger | Chain |
|---|---|---|
| Quick | Short define / acronym / bare-term questions | Local `qwen3-vl:4b-instruct` (if enabled) → Gemini Flash-Lite → Groq → OpenRouter |
| Standard | Default; "explain what's on screen" | Gemini Flash → Groq → OpenRouter → Flash-Lite → local (labelled "local model, check this") |
| Deep | elaborate / derive / compare / why / step-by-step / Ctrl+Enter | Gemini Flash with high thinking → Groq → OpenRouter → Gemini Flash-Lite (labelled "smaller model, double-check") |

- On a 429 or quota error, mark the model exhausted (per model for rate/daily limits, per provider for credit/auth errors), switch to the next model, and show a visible "quota out on X, switched to Y" notice.
- If every model is exhausted, show the quota-out message only.
- **No paid models, ever** (user decision 2026-10-22). Providers: Gemini, Groq, OpenRouter (`:free` models only; the code refuses a non-free fallback), plus optional local Ollama. Each needs only a free, no-card key, entered on the settings page.
- Providers without a saved key are skipped silently. OpenRouter gets a list of free vision models (`models`) and `reasoning: {effort: 'none'}`, since reasoning tokens count against `max_tokens`.
- Host permissions for the providers are declared in the manifest, not requested when a key is added. Playwright can't click Chrome's permission prompt, so the request-later version was untestable.

## Local model (Ollama)

- Ollama 0.40.5 (it auto-updates). **The Ollama app's own Settings → Model location overrides `OLLAMA_MODELS`.** After an update it reverted to `%USERPROFILE%\.ollama\models` and the model "disappeared"; the user set it back in the app. The first call after load takes about 15 s (the Test timeout is 120 s). Other settings are **user** environment variables:
  - `OLLAMA_MODELS=D:\ollama\models`
  - `OLLAMA_ORIGINS=chrome-extension://*`
  - `OLLAMA_MAX_LOADED_MODELS=1`
- Use the `-instruct` tag. The default `qwen3-vl` tags are thinking variants and ignore `think:false`: they return empty content once the token cap is hit.
- Without the one-model cap, Ollama loaded a second copy of the 4B and took GPU memory to 7.8 GB.
- Measured 2026-10-07 (1 slide, 3 questions, seed 42, temperature 0, `num_ctx` 4096, warm runs):

| Model | Speed | Placement | Notes |
|---|---|---|---|
| 4b-instruct (kept) | ~77 tok/s | 100% GPU, ~4.4 GB | Definitions correct; got the potential-function maths **wrong** |
| 8b-instruct (deleted) | ~44 tok/s | 13% CPU spill | Correct on all three |

- GPU is 8 GB. With Chrome open, baseline use was 3.3 GB, leaving about 370 MB of headroom once the model is loaded.
- If Stage 0 shows spill while a video plays: halve `num_ctx` (4096 → 2048), then reduce the frame size.

## Architecture

- **Code style:** plain JS ES modules, no build step; `// @ts-check` + JSDoc.
- **Unit tests:** `node --test`. Pure modules must not touch `chrome.*`.
- **E2E:** Playwright with `launchPersistentContext` and `--load-extension`, using bundled Chromium.
  - YouTube pages are served from local fixtures, and models are faked by a mock LLM server via a `baseUrl` override.
- **Transcripts:**
  - **Primary:** a MAIN-world `document_start` hook intercepts the player's own `/api/timedtext` response. Direct fetches return empty without a PoToken.
  - **Fallbacks:** the DOM transcript panel, then frame-only with a notice.
  - YouTube is a single-page app: re-read the player response on `yt-navigate-finish`.
- **Frame:** video element → canvas → JPEG, sized per tier. Skip ads (`.ad-showing`).
- **Automated browsers get empty captions.** In Playwright Chromium every `/api/timedtext` response is 200 with 0 bytes (YouTube's bot check), even the player's own request (traced 2026-10-20). Real-caption behaviour can only be verified in the user's own Chrome. Do not try to disguise the test browser to get around this. The local fixture's fake player covers the logic.
- **Real player caption API** (traced 2026-10-20): `setOption('captions','track',{languageCode})` triggers a fresh XHR on every call (no caching). `setOption('captions','track',{})` turns captions off. `getOption('captions','track')` returns the current track, and is briefly null right after page load, before YouTube applies default captions.
- **After reloading the extension**, open YouTube tabs keep the old build's scripts and DOM. Switching a tab on tears these down first (`resetStaleInstance` in `sw.js`).
- **Content files are read from disk on every injection; the service worker only at extension load.** Until the user reloads the extension, an old worker injects new files with its old file list (Stage 1's list had no `captions.js`, giving `ns.setCaptureEnabled is not a function`). `main.js` refuses to start on an incomplete namespace. Whenever `sw.js` or the file list changes, tell the user to reload the extension.

## Stages (each must meet its "done" before the next)

0. **Spike.** No extension; DevTools snippets plus API calls on a varied video set.
   - Done when `spike/NOTES.md` records yes/no for: caption capture, frame capture, chapter read, a real Gemini call with frame and transcript (usage tokens recorded), a real 429 body, and local-model GPU memory use while a video plays.
1. **Skeleton.** Toggle, in-page panel, frame and metadata shown.
   - Done when the panel shows the paused frame, title and mm:ss within 1 s, and still works after navigating to the next video.
2. **Transcript.** Done when the correct window (including look-ahead) is shown on every test video; unit tests pass.
3. **Router and providers.** Done when the tiers route as the table says and answers show the model badge and token counts; unit tests pass.
4. **Fallback.** Done when a forced 429 shows the "switched to" notice and everything exhausted shows the quota-out message.
5. **Hardening.** Done when Playwright is green headless, the manual checklist in real Chrome is ticked, and grep finds no key patterns.

## Test video set (keep varied)

Include each of:
- a university lecture (for example Stanford Online)
- a casual tutorial
- a conference talk
- a video with auto-captions only
- a video with no captions
- a non-English video
- a non-lecture video

Record the URLs in `spike/NOTES.md` once chosen.
