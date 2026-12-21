# MAXMIND AI — v4
**EN:** A unified AI workspace. You bring your own API keys; MAXMIND validates them against the real provider, discovers the models that key can actually use, health-checks them, and lets **you** decide which models it may use. A router (with your model profiles) picks one model or an AI team and returns one final answer.
**AR:** مساحة عمل موحّدة للذكاء الاصطناعي. تضيف مفاتيح API الخاصة بك، فيتحقق MAXMIND منها لدى المزوّد الحقيقي، ويكتشف النماذج المتاحة فعليًا لهذا المفتاح، ويفحص صحتها، ثم **تقرر أنت** أي النماذج يستخدمها. يختار الموجّه (بحسب ملفات النماذج التي تضبطها) نموذجًا واحدًا أو فريقًا ويعيد لك إجابة نهائية واحدة.

## Get the apps / حمّل البرامج
| | Download | Notes |
|---|---|---|
| Windows 10/11 | [MAXMIND-windows-x64.exe](https://github.com/ym7999150-sudo/maxmind-ai/releases/latest/download/MAXMIND-windows-x64.exe) · [terminal](https://github.com/ym7999150-sudo/maxmind-ai/releases/latest/download/maxmind-terminal-windows-x64.exe) | One file, no install, opens without a password. Not code-signed yet: SmartScreen → *More info* → *Run anyway*. Drop a folder on the icon to work in it. |
| macOS 11+ | [Apple Silicon](https://github.com/ym7999150-sudo/maxmind-ai/releases/latest/download/MAXMIND-macos-arm64.dmg) · [Intel](https://github.com/ym7999150-sudo/maxmind-ai/releases/latest/download/MAXMIND-macos-x64.dmg) | Not notarized yet: first time, right-click → *Open*. |
| Kali Linux | [.deb](https://github.com/ym7999150-sudo/maxmind-ai/releases/latest/download/maxmind-linux-x64.deb) | `sudo apt install ./maxmind-linux-x64.deb` |
| Linux x64 | [.deb](https://github.com/ym7999150-sudo/maxmind-ai/releases/latest/download/maxmind-linux-x64.deb) · [.tar.gz](https://github.com/ym7999150-sudo/maxmind-ai/releases/latest/download/maxmind-linux-x64.tar.gz) | Light (fine on 2 GB RAM). Commands: `maxmind-desktop`, `maxmind`. |

The apps are built by `.github/workflows/release.yml` when a `v*` tag is pushed. Local Windows build: `npm run build:exe` (uses the C# compiler that ships with Windows and Microsoft's WebView2 package).

## What's new in v4.1
- **Local AI**: Qwen2.5-Coder (0.5B / 1.5B / 3B / 7B) runs offline on your computer via llama.cpp. The page recommends a size for your RAM. Light on weak devices: 4-bit weights, memory-mapped loading, *Auto* picks a small size for simple messages and the large one for real coding, speculative decoding with the 0.5B draft, 8-bit KV cache, unload when idle. (Qwen2.5-Coder is a dense model: every answer still runs the whole chosen size; the savings come from picking the size and from these runtime tricks.)
- **MaxCoder is developer-only**: hidden until the developer code is entered in Settings → Developer (default `1374`, change it with `MAXMIND_DEV_CODE`).
- Kali Linux download, Apple-style look (glass, spring animations, iOS switches).

## What's new in v4 / الجديد
- **API Code**: a coding agent on your own API models (like Claude Code). Private workspace or any folder on your computer, file tree, live preview, ZIP download, approvals (*ask / auto-edit / full auto*), commands, MCP **plugins**, **computer control** (screen, mouse, keyboard; Windows), and **GitHub** (link a token; the agent can create repos and push).
- **Terminal (MAXMIND Code)**: a coding agent you talk to in any terminal, like Claude Code. Run `maxmind` in a folder (or `maxmind D:\work\site`) and it reads, writes and runs things there, asking first.
  - Install: run the Windows `maxmind-terminal-windows-x64.exe` (or the app) once and it adds the `maxmind` command to your PATH; on a Mac the app links it into Homebrew's bin. Or, the Linux/Kali `.deb` (`maxmind` command), or from this repo: `npm install` then `npm link` (adds `maxmind` on Windows, macOS and Linux).
  - Inside: type normally to ask; `/` commands (`/cd`, `/model`, `/status`, `/resume`, `/key`, `/zip`…), `!git status` runs a shell command, `@src/app.js` points at a file (Tab completes), Shift+Tab switches ask → accept edits → auto, Esc stops the answer.
  - `/remote` shows a QR code: open the same session on your phone (same Wi-Fi, secret link, ends with the terminal). `/init` writes `MAXMIND.md` (project instructions the agent reads every time). `/engines` connects Ollama, LM Studio, Jan or a llama.cpp server running on this computer.
  - One task and exit: `maxmind -p "add a README" --mode edits`.
- **Output limit up to 1,000,000 tokens** (slider in the composer). If a model's own limit is smaller, the answer is continued automatically.
- **Skills** every model can use (write them or import `SKILL.md`), plus a skill each chat learns by itself so it remembers when you come back.
- **Memory**: "احفظ ان اسمي …" / "remember that …" saves to the Memory page.
- **Voice**: dictation in Arabic or English, and hands-free voice chat (answers read aloud).
- **Desktop window** with its own animated title bar (liquid controls). The desktop app signs in by itself; on the web the login page offers the first-run password with a copy button.

## Quick start / التشغيل السريع
```bash
npm install          # installs express, links the @maxmind-ai/* workspaces / يثبّت الحزم ويربط الـ workspaces
npm start            # creates .env with fresh random secrets on first run, then starts / ينشئ .env بأسرار عشوائية جديدة أول مرة
# open http://localhost:3000
```
- First login / أول دخول: user `admin`, initial password `MaxMind AI 2026` → **you are forced to change it**; afterwards the initial password no longer works. / سيُطلب منك تغييرها فورًا وبعدها لا تعمل.
- Requires **Node.js ≥ 22.13** (uses the built-in `node:sqlite`; Node prints an "experimental" notice — harmless).
- **Back up `.env`**: losing `ENCRYPTION_KEY` makes saved API keys unrecoverable. / احتفظ بنسخة من `.env`.
- Development without real providers / للتطوير بلا مزوّدين حقيقيين: `npm run dev` (adds a clearly-labelled **MOCK** provider; refused when `NODE_ENV=production`; paste the key `mock-valid-key`).
- Tests / الاختبارات: `npm test` (20 tests: unit + integration against local fake provider servers).
- Packages / الحزم: `npm run pack:all` → `dist/*.tgz`. Nothing is published automatically. / لا يُنشر شيء تلقائيًا.

## How it works / كيف يعمل
1. **Providers → Add API key**: paste a key. Auto-detect uses the key *format* only as a hint, then confirms with a real authenticated request — and only contacts known registry providers whose format matches. Unknown? choose a provider, enter a base URL, or use any OpenAI-compatible endpoint (HTTPS only).
2. Models are **discovered** from the provider's API and **health-checked** with a minimal real request. Nothing is enabled automatically.
3. **Model Control Center**: enable/disable each model; edit its **profile** (role, strengths, weaknesses, sliders, flags). Every field is used by the router.
4. **Chat**: Auto / Smart Team / Manual / Team. Simple → 1 model; medium → 1 (+ optional review); complex → specialists + cross-review + synthesis; critical → up to your maximum. Each answer shows *Request details* (models, tokens measured by the provider, cache, latency, why).
5. The router can **only** choose models that are *enabled + healthy + valid key + capable*. If none qualifies you get a clear message. Manual/Team selections are never silently replaced.

## MaxCoder — MAXMIND's own AI / الذكاء الاصطناعي الخاص بـ MAXMIND
**EN:** Page **MaxCoder (my AI)** has two modes:
- **Chat** — an agent team (Router, Memory, Researcher, Verifier, Writer, Calculator, Coder, Learner). It talks in Arabic (incl. Egyptian) and English, answers from what it learned, otherwise searches Arabic/English Wikipedia in parallel and cites the source. It learns from you: say "wrong" (next candidate, remembered), "right" (remembered), "the answer is …" (your correction), "learn that …", "more". Each answer shows how the team thought.
- **Coder** — a family of small GPT models (nanoGPT architecture, UTF-8 byte tokenizer): `maxcoder-5m-code` (code), `maxarabic-5m` (Arabic/English text), `maxcoder-7m`, `maxmind-10m`, `maxmind-20m` (code + Arabic).

**AR:** صفحة **MaxCoder (الذكاء بتاعي)** فيها طورين: **الشات** (فريق إيجنتس بيتكلم عربي وإنجليزي، يجاوب من ذاكرته أو يدوّر في ويكيبيديا ويذكر المصدر، ويتعلم من «غلط» و«صح» و«الصح هو …» و«اتعلم إن …»)، و**الكودر** (عيلة نماذج من 5 لـ20 مليون باراميتر).

- **Training never loads your computer:** GitHub → Actions → *MaxCoder training* → Run workflow trains all five models in parallel (one free GitHub server each, up to ~6 h per run) and publishes them to the `maxcoder-latest` release. Then click **Download models from GitHub**. GitHub Actions trains; it cannot host the models for live chat, so they run locally, only when used (a 20M model answers in well under a second), at low priority on a quarter of the cores, and the service stops itself after 10 idle minutes (`MAXCODER_IDLE_MINUTES`).
- **Use it in Chat:** button **Use in Max Chat** adds the agent team and every trained model as a provider (key `maxcoder-local`).
- Needs Python 3 with `pip install -r trainer/requirements.txt` (`PYTHON_BIN`, `MAXCODER_PORT`, `MAXCODER_REPO`, `MAXCODER_THREADS` in `.env`). The service binds to 127.0.0.1 with a random per-process token; web fetching refuses local/private addresses.
- Terminal: `python trainer/service.py --list` · `python trainer/service.py --train --resume model=maxmind-10m max_minutes=60` · `python trainer/chat_mode.py "مين هو ابن سينا"`.
- Honest limits: at 5–20M parameters the Coder models learn the *style* of code and Arabic text, not reasoning; the agent team makes answers accurate by quoting sources, but it does not reason like a large model. For that, MAXMIND's router uses your connected providers.

### Images and automatic fallback / الصور والبديل التلقائي
- **Local images (Stable Diffusion SD-Turbo):** the image button in Chat always works. If no connected provider can draw, MAXMIND draws locally with SD-Turbo (1–4 steps, 512×512; a few seconds on GPU, ~10–60 s on CPU). Setup once: `pip install diffusers transformers accelerate` then `python trainer/image_gen.py --download` (~2.6 GB into `trainer/models/`). Model license: Stability AI Community License (free for personal/non-commercial use). Prompts work best in English.
- **No working API? MaxCoder answers.** If no model is eligible, or every model fails (Auto/Smart modes), the MaxCoder chat agent team answers locally and the request details say so.
- **الصور:** لو مفيش مزوّد بيرسم، MAXMIND بيرسم محليًا بـ SD-Turbo. **ولو مفيش API شغال**، MaxCoder هو اللي بيرد.

## Security / الأمان
Keys: AES-256-GCM at rest, server-side only, masked in the UI, never in responses/logs/URLs (tested). scrypt password hashing, HTTP-only SameSite=Strict session cookie, CSRF token, rate limiting, per-user isolation, strict CSP, upload content sniffing, audit log. Credentials are sent only over HTTPS (loopback `http` only when `ALLOW_INSECURE_LOCAL=1`, non-production).

## Honest status / الحالة بصدق
Verified here / تم التحقق: backend + adapters against **local fake provider servers** (real HTTP/SSE), and the whole UI in headless Chromium (EN + AR/RTL).
**Not verified / لم يُتحقق منه:** calls to the *live* OpenAI/Anthropic/Gemini/etc. services (no internet in the build environment). Provider APIs change — if one behaves differently from its docs, adjust only that adapter in `packages/providers/src/adapters/`.
Known limits / حدود معروفة:
- Capabilities are only what a provider's API reports; many OpenAI-style `/models` lists report none, so they show **Unknown** (you may *declare* a capability in the model profile; it's labelled "declared").
- The "semantic" cache is **lexical similarity**, not embeddings. Summaries/compression are extractive and local (no extra API calls). Local token counts are estimates; real usage is shown when the provider returns it.
- Health checks run one tiny request per chat model (cap `HEALTHCHECK_MAX_MODELS`, default 40; enabled models are re-checked in the background every `HEALTH_TTL_MINUTES`). Non-chat models (embeddings, audio…) are not chat-tested.
- PDF text extraction needs the optional `pdf-parse` package. Image generation / transcription only work through providers whose models report/declare them; Anthropic and Gemini adapters return `UNSUPPORTED` for them.
- AI Map is a custom SVG graph with zoom/pan/hover (no third-party graph library). One seeded user (`admin`); there is no sign-up screen (the data model is multi-user and isolation is tested).
- SQLite single-file database (`data/maxmind.db`); migrations in `src/db.js`.

## Layout / الهيكل
`server.js` · `src/` (env, db, crypto, services, routes) · `packages/` (core, providers, router, token-engine) · `public/` (UI, i18n EN/AR) · `config/providers/*.json` (add providers without code) · `test/` · `legacy/` (your original v1, untouched).
