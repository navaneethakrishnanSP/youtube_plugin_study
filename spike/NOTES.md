# Stage 0 spike notes

Started 2026-10-07. Each item: result, evidence, what it changes in the plan.

## Video set

| Kind | Video | Tested |
|---|---|---|
| University lecture | Stanford CME295 Transformers & LLMs, Autumn 2025, Lecture 1 — https://www.youtube.com/watch?v=Ub3GoFaUcds (101:59, manual en-US + 11 ASR tracks) | Yes |
| Casual tutorial | — | Not yet |
| Conference talk | — | Not yet |
| Auto-captions only | — | Not yet |
| No captions | — | Not yet |
| Non-English | — | Not yet |
| Non-lecture (music) | — | Not yet |

## Results

| # | Item | Result | Evidence |
|---|---|---|---|
| a | Caption track list via `#movie_player.getPlayerResponse()` | **Yes** | 12 tracks: 1 manual (`en-US`), 11 `asr`. All `baseUrl`s contain `exp=xpe`. |
| b | Direct fetch of `baseUrl&fmt=json3` | **No (empty)** | HTTP 200, 0 bytes. Confirms the PoToken block; direct fetch cannot be primary. |
| c | Intercept the player's own `/api/timedtext` | **Yes** | XHR patch (page world) + `setOption('captions','track',{languageCode})` → 1 XHR captured, 234 KB json3. `fetch` patch saw nothing; the player uses XHR. |
| c2 | Transcript covers the whole video (needed for look-ahead) | **Yes** | 1,685 segments, 0:05 → 101:49 of 101:59. |
| c3 | Window size | Measured | t−150 s … t+60 s = 53–69 segments, ~2,500 chars (~600 tokens). |
| d | Player API calls that turn captions on | **Yes** | `loadModule('captions')` + `setOption('captions','track',{languageCode})` turned CC on (button `aria-pressed=true`). Restoring the user's CC state is still to be built. |
| e | Frame capture: `<video>` → canvas → JPEG | **Yes, not tainted** | 1920×1080 source. 512 px: 21 KB, 768 px: 41 KB, 1024 px: 72 KB. Average brightness 218, so a real slide, not a black frame. |
| e2 | Pitfall: capture before the first frame decodes | Observed | `videoWidth` = 0 right after seek/load → `getImageData` IndexSizeError. Capture must check `videoWidth > 0 && readyState >= 2`. |
| e3 | Pitfall: `querySelector('video')` | Use `#movie_player video` | Only one video element here, but scope to the main player anyway (hover previews). |
| f | Chapter title | **Yes** | `.ytp-chapter-title-content` → "NLP overview" at 10:00, "Word representation" at 45:02. |
| f2 | Ad detection | Not exercised | No ad showed. `#movie_player.ad-showing` still to be tested. |
| g | Gemini call with frame + transcript window | **Yes** | See the token table below. Both answers were correct and grounded in the slide (cited `[0.8, 0.4]` and "teddy bear"). |
| g2 | Thinking parameter name | `generationConfig.thinkingConfig.thinkingLevel` accepted (`minimal`, `low`) | `thoughtsTokenCount` absent, so 0 thinking tokens at these levels. |
| h | Real Gemini 429 body | **Captured** | `captures/gemini-429-rpm.json` (gitignored). Details below. |
| h2 | xAI error body | Not done | No xAI key. |
| i | Local model GPU memory while a video plays | **Yes, fits**; user confirmed no stutter | User played the lecture in their own tab, which the automation can't see. GPU went 3,411 MiB before load → 7,730 MiB loaded, 100% GPU, ~110 tok/s, quick answer 1.2 s warm. ~420 MiB headroom of 8,151. |
| j | Free-model fallback across per-model quotas | **Yes** | 40-request burst through 3.5-flash-lite → 3.1-flash-lite → 3.5-flash → 3.6-flash: 40/40 answered, 0 failures (20 first model, 18 second, 2 third). |

### Gemini token use (frame 768×388 JPEG q70, 25 KB; transcript window above)

| Tier / model | Wall | Prompt tokens | Of which image | Output | Thinking |
|---|---|---|---|---|---|
| Quick, `gemini-3.5-flash-lite`, `thinkingLevel=minimal` | 2.46 s | 1,895 | 1,081 | 52 | 0 |
| Standard, `gemini-3.8-flash`, `thinkingLevel=low` | 6.23 s | 1,906 | 1,081 | 280 | 0 |

**The image is ~57% of the input.** Dropping it on Quick questions roughly halves their cost. Keep the rule "Quick sends no frame unless the question refers to the screen".

The Standard answer used markdown and LaTeX (`$d=2$`, `**bold**`). Either the renderer handles a small subset, or the prompt says "no LaTeX". Decide in Stage 3.

### Gemini 429 shape (verified)

- **Status:** HTTP 429, `error.status = "RESOURCE_EXHAUSTED"`.
- **Which limit:** `details[].QuotaFailure.violations[].quotaId`, e.g. `GenerateRequestsPerMinutePerProjectPerModel-FreeTier`. A per-day limit should contain `PerDay`; not yet observed.
- **Scope:** `quotaDimensions.model` names the model. Quotas are per model, so the fallback chain can skip just that one.
- **Retry timing:** `RetryInfo.retryDelay = "52s"` in the body. **There is no `Retry-After` header**; parse the body.
- **Free limit:** 15 requests/min on `gemini-3.5-flash-lite` (`quotaValue: "15"`). A 25-request burst got 18 × 200 and 7 × 429.

### Models available on this key (2026-10-07, `GET /v1beta/models`)

- **Flash:** `gemini-3.8-flash`, `3.7-flash`, `3.6-flash`, `3.5-flash`
- **Flash-Lite:** `gemini-3.5-flash-lite`, `3.1-flash-lite`
- **Pro:** `gemini-3.1-pro-preview` (paid)
- **Aliases:** `gemini-flash-latest`, `gemini-flash-lite-latest`. Use these only as the last fallback; they move silently.

## Decided by the spike

- **Transcript:** the primary method is the XHR intercept plus a player-API caption toggle. Direct fetch is dead while `exp=xpe` is present.
- **Frame capture:** must wait for a decoded frame.
- **429 classifier:** keys on `QuotaFailure.quotaId` and `RetryInfo.retryDelay`.

## Scripts

- `bench.ps1`: local Ollama model benchmark. Needs `slide.png` beside it.
- `gemini-probe.ps1`: one Gemini call with frame + transcript. Needs `frame768.jpg` and `window.txt` beside it; these are not committed because the transcript is the lecture's content.
