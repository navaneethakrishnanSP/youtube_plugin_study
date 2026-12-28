# Study Assistant for YouTube

Pause a lecture and ask about what is on screen. This Chrome extension sends the paused frame and
the nearby transcript to an AI model you choose, and answers in a panel beside the video.

It uses your own free API keys, or a local model through Ollama. There is no account and no server
in between.

![The study panel answering a question about a paused slide](docs/panel.png)

## What it does

- Reads the slide and the transcript together, including the minute after you paused
- Links to the moment in the video where something is explained
- Moves to the next provider when one is busy or out of free quota, and tells you it did
- Picks a quick, standard or deep answer from how you phrase the question
- Shows which model answered and how many tokens it used
- Stays off until you switch it on, one tab at a time

## Install

1. Download this repository (Code > Download ZIP) and unzip it, or clone it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Right-click the extension's icon, choose **Options**, and add at least one key.

| Provider | Cost | Where to get it |
|---|---|---|
| Google Gemini | Free tier | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| Groq | Free tier | [console.groq.com/keys](https://console.groq.com/keys) |
| OpenRouter | Free models only | [openrouter.ai/keys](https://openrouter.ai/keys) |
| Ollama | Free, runs on your computer | [ollama.com/download](https://ollama.com/download) |

For Ollama, run `ollama pull qwen3-vl:4b-instruct` and set the environment variable
`OLLAMA_ORIGINS=chrome-extension://*` before starting it. Ollama answers quick questions first and
backs up standard ones. Deep questions always need a cloud provider.

## Use

1. Open a YouTube video and click the extension's icon. The badge shows **ON** for that tab.
2. Press **Alt+Q**, or the button in the player, to pause and open the panel.
3. Type a question and press **Enter**. **Ctrl+Enter** asks for a deeper answer.

## Privacy

- Each question sends the paused frame, nearby transcript lines, the video title and chapter, and
  your question to the provider that answers it. If one fails, the next one gets the same data.
- Nothing is sent until you ask, and nothing goes to the developer. There is no analytics.
- Keys are stored unencrypted in Chrome's local extension storage. They are not synced, and scripts
  on YouTube pages cannot read them.
- With only Ollama enabled, questions stay on your computer.

## Limitations

- YouTube has no public API for this, so a change to its player can break transcripts or the panel.
- Without captions, answers use the frame only.
- Questions are independent. The panel does not remember earlier ones.
- AI answers can be wrong, especially on maths and from small local models.

This project is not affiliated with or endorsed by YouTube or Google.

## Development

Plain JavaScript modules with no build step.

```bash
npm ci
npm test                          # unit tests
npx playwright install chromium
npm run test:e2e                  # browser tests against a local copy of the watch page
npm run package                   # builds study-assistant.zip from the last commit
```

`LIVE=1 npm run test:e2e` also runs the tests that open real YouTube pages. Those that call a model
read keys from `.env.local`; see `.env.example`.

## License

[MIT](LICENSE)
